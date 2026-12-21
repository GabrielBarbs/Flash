const { Client } = require("pg");
const { db } = require("../config/env");
const { requestIXC } = require("./ixc.service");
const {
  resolveConcentradorForLogin,
  resolveConcentradoresForItems
} = require("./popDirectory.service");
const { formatCustomerAddress } = require("../utils/address");

let invalidDurationRepairDone = false;
let offlineCauseBackfillRunning = false;
let lastOfflineCauseBackfill = { at: null, pending: 0, queried: 0, updated: 0, failed: 0, responsesWithRows: 0, sample: null, lastError: "" };

async function withDb(fn) {
  const client = new Client(db);
  try {
    await client.connect();
    return await fn(client);
  } finally {
    await client.end().catch(() => {});
  }
}

async function ensureTables(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS cliente_rede_snapshot (
      cliente_id TEXT PRIMARY KEY,
      cliente_nome TEXT,
      login_id TEXT,
      login TEXT,
      online BOOLEAN,
      ip TEXT,
      mac TEXT,
      concentrador TEXT,
      inicio_sessao TIMESTAMPTZ,
      fim_sessao TIMESTAMPTZ,
      tempo_conectado_seg BIGINT,
      motivo TEXT,
      os_aberta_id TEXT,
      os_mensagem TEXT,
      ultima_observacao TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await client.query(`
    CREATE TABLE IF NOT EXISTS cliente_offline_eventos (
      id BIGSERIAL PRIMARY KEY,
      cliente_id TEXT NOT NULL,
      cliente_nome TEXT,
      cliente_endereco TEXT,
      login_id TEXT,
      inicio_offline TIMESTAMPTZ NOT NULL,
      fim_offline TIMESTAMPTZ,
      inicio_estimado BOOLEAN NOT NULL DEFAULT TRUE,
      motivo TEXT,
      os_aberta_id TEXT,
      os_mensagem TEXT,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_offline_eventos_cliente_aberto
      ON cliente_offline_eventos (cliente_id, fim_offline)
  `);

  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_snapshot_online
      ON cliente_rede_snapshot (online)
  `);

  await client.query(`
    ALTER TABLE cliente_offline_eventos
      ADD COLUMN IF NOT EXISTS cliente_endereco TEXT,
      ADD COLUMN IF NOT EXISTS login TEXT,
      ADD COLUMN IF NOT EXISTS concentrador TEXT,
      ADD COLUMN IF NOT EXISTS ultima_conexao_final TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS fim_estimado BOOLEAN NOT NULL DEFAULT TRUE
  `);

  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_offline_eventos_login_aberto
      ON cliente_offline_eventos (login_id, fim_offline)
  `);

  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_offline_eventos_inicio
      ON cliente_offline_eventos (inicio_offline DESC)
  `);

  if (!invalidDurationRepairDone) {
    await client.query(`
      DELETE FROM cliente_offline_eventos
      WHERE fim_offline IS NOT NULL
        AND fim_offline < inicio_offline
    `);
    invalidDurationRepairDone = true;
  }
}

function parseDate(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;

  const raw = String(value).trim();
  const brazilian = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}:\d{2}:\d{2}))?$/);
  if (brazilian) {
    const [, day, month, year, time = "00:00:00"] = brazilian;
    const parsedBrazilian = new Date(`${year}-${month}-${day}T${time}-03:00`);
    return Number.isNaN(parsedBrazilian.getTime()) ? null : parsedBrazilian;
  }
  const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw);
  const normalized = raw.replace(" ", "T");
  const input = hasTimezone ? normalized : `${normalized}-03:00`;
  const d = new Date(input);

  return Number.isNaN(d.getTime()) ? null : d;
}

function normalizePhysicalCause(value) {
  const raw = String(value || "").trim();
  const key = raw.toLowerCase().replace(/[\s_]+/g, "-");
  if (!raw || /^(nao|não)-confirmad[ao]$|^unknown$|^não-informad[ao]$|^nao-informad[ao]$/.test(key)) {
    return { code: "UNKNOWN", label: "Não confirmada", raw: "" };
  }
  if (/lost-?carrier|lost-?service|(^|-)los($|-)|loss|signal|portadora/.test(key)) {
    return { code: "LOS", label: "LOS / perda de sinal", raw };
  }
  if (/power|energia/.test(key)) {
    return { code: "POWER", label: "Power fail / falha de energia", raw };
  }
  return { code: "OTHER", label: raw, raw };
}

function extractRadiusCause(row) {
  return String(
    row?.acctterminatecause ||
    row?.acct_terminate_cause ||
    row?.terminate_cause ||
    row?.terminateCause ||
    row?.motivo_desconexao ||
    row?.motivo ||
    ""
  ).trim();
}

function findCauseForOfflineEvent(event, sessions) {
  const start = parseDate(event.inicio_offline);
  if (!start || !Array.isArray(sessions)) return "";

  const candidates = sessions
    .map((session) => ({
      cause: extractRadiusCause(session),
      stop: parseDate(session.acctstoptime || session.stop || session.fim),
    }))
    .filter((item) => item.cause && item.stop);

  if (!candidates.length) return "";

  const before = candidates
    .filter((item) => item.stop.getTime() <= start.getTime() + 5 * 60 * 1000)
    .sort((a, b) => Math.abs(a.stop - start) - Math.abs(b.stop - start));

  return before[0]?.cause || "";
}

// Polling events predate the radacct monitor and therefore may not have a
// cause_radius saved. Reconcile them in small batches using the IXC session
// history, keeping the work bounded so the IXC is not overloaded.
async function backfillOfflineCauses(batchSize = 80) {
  if (offlineCauseBackfillRunning) return { skipped: true };
  offlineCauseBackfillRunning = true;

  try {
    const result = await withDb(async (client) => {
      await ensureTables(client);
      const pending = await client.query(`
        SELECT id, login, inicio_offline
        FROM cliente_offline_eventos
        WHERE NULLIF(TRIM(causa_radius), '') IS NULL
          AND NULLIF(TRIM(login), '') IS NOT NULL
        ORDER BY inicio_offline DESC
        LIMIT $1
      `, [Math.max(1, Math.min(5000, Number(batchSize) || 5000))]);

      const byLogin = new Map();
      for (const event of pending.rows) {
        const login = String(event.login || "").trim();
        if (!login) continue;
        if (!byLogin.has(login)) byLogin.set(login, []);
        byLogin.get(login).push(event);
      }

      const jobs = [...byLogin.entries()];
      let updated = 0;
      let queried = 0;
      let failed = 0;
      let lastError = "";
      let responsesWithRows = 0;
      let sample = null;
      let cursor = 0;
      const workers = Math.min(10, jobs.length);

      async function worker() {
        while (cursor < jobs.length) {
          const index = cursor;
          cursor += 1;
          const [login, events] = jobs[index];
          try {
            const response = await requestIXC("radacct", {
              qtype: "radacct.username",
              query: login,
              oper: "=",
              page: "1",
              rp: "100",
              sortname: "radacct.acctstarttime",
              sortorder: "desc"
            });
            queried += 1;
            const sessions = response.registros || [];
            if (sessions.length) responsesWithRows += 1;
            for (const event of events) {
              const cause = findCauseForOfflineEvent(event, sessions);
              if (!cause) continue;
              const result = await client.query(`
                UPDATE cliente_offline_eventos
                SET causa_radius = $2
                WHERE id = $1
                  AND NULLIF(TRIM(causa_radius), '') IS NULL
              `, [event.id, cause]);
              updated += result.rowCount;
            }
            if (!sample && sessions.length) {
              sample = {
                login,
                eventStart: events[0]?.inicio_offline || null,
                rows: sessions.length,
                first: sessions.slice(0, 3).map((row) => ({
                  start: row.acctstarttime || null,
                  stop: row.acctstoptime || null,
                  cause: extractRadiusCause(row)
                }))
              };
            }
          } catch (error) {
            failed += 1;
            lastError = error.message;
            console.warn(`Backfill de causa IXC (${login}):`, error.message);
          }
        }
      }

      await Promise.all(Array.from({ length: workers }, () => worker()));
      return { pending: pending.rows.length, queried, updated, failed, responsesWithRows, sample, lastError };
    });
    lastOfflineCauseBackfill = { ...result, at: new Date().toISOString() };
    return result;
  } finally {
    offlineCauseBackfillRunning = false;
  }
}

function getOfflineCauseBackfillStatus() {
  return { ...lastOfflineCauseBackfill, running: offlineCauseBackfillRunning };
}

async function recordNetworkSnapshot({ cliente, rede, equipamentos, ordensServico }) {
  const login = rede?.principal || null;
  if (!cliente?.id || !login) return;

  const onu = equipamentos?.principal || null;
  const os = ordensServico?.principalAberta || null;
  const online = login.online === "S";
  const motivo = onu?.causaUltimaQueda || os?.mensagem || null;
  const fimSessao = parseDate(login.fimSessao);
  const inicioSessao = parseDate(login.inicioSessao);
  const tempoConectado = Number(login.tempoConectado);
  const endereco = formatCustomerAddress(cliente);

  await withDb(async (client) => {
    await ensureTables(client);

    const previous = await client.query(
      "SELECT online FROM cliente_rede_snapshot WHERE cliente_id = $1",
      [cliente.id]
    );

    const previousOnline = previous.rows.length ? previous.rows[0].online : null;

    await client.query(
      `
      INSERT INTO cliente_rede_snapshot (
        cliente_id, cliente_nome, login_id, login, online, ip, mac, concentrador,
        inicio_sessao, fim_sessao, tempo_conectado_seg, motivo, os_aberta_id,
        os_mensagem, ultima_observacao
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,NOW())
      ON CONFLICT (cliente_id) DO UPDATE SET
        cliente_nome = EXCLUDED.cliente_nome,
        login_id = EXCLUDED.login_id,
        login = EXCLUDED.login,
        online = EXCLUDED.online,
        ip = EXCLUDED.ip,
        mac = EXCLUDED.mac,
        concentrador = EXCLUDED.concentrador,
        inicio_sessao = EXCLUDED.inicio_sessao,
        fim_sessao = EXCLUDED.fim_sessao,
        tempo_conectado_seg = EXCLUDED.tempo_conectado_seg,
        motivo = EXCLUDED.motivo,
        os_aberta_id = EXCLUDED.os_aberta_id,
        os_mensagem = EXCLUDED.os_mensagem,
        ultima_observacao = NOW()
      `,
      [
        cliente.id,
        cliente.nome,
        login.id,
        login.login,
        online,
        login.ip || null,
        login.mac || null,
        login.concentrador || login.concentradorId || null,
        inicioSessao,
        fimSessao,
        Number.isFinite(tempoConectado) ? tempoConectado : null,
        motivo,
        os?.id || null,
        os?.mensagem || null
      ]
    );

    const openEvent = await client.query(
      `
      SELECT id
      FROM cliente_offline_eventos
      WHERE cliente_id = $1 AND fim_offline IS NULL
      ORDER BY id DESC
      LIMIT 1
      `,
      [cliente.id]
    );

    if (!online && !openEvent.rows.length) {
      const inicioOffline = fimSessao || new Date();
      await client.query(
        `
        INSERT INTO cliente_offline_eventos (
          cliente_id, cliente_nome, cliente_endereco, login_id, inicio_offline, inicio_estimado,
          motivo, os_aberta_id, os_mensagem
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
        `,
        [
          cliente.id,
          cliente.nome,
          endereco || null,
          login.id,
          inicioOffline,
          !fimSessao,
          motivo,
          os?.id || null,
          os?.mensagem || null
        ]
      );
    }

    if (online && openEvent.rows.length) {
      const fimReal = inicioSessao || new Date();
      await client.query(
        `
        UPDATE cliente_offline_eventos
        SET fim_offline = $2,
            fim_estimado = $3
        WHERE id = $1
        `,
        [openEvent.rows[0].id, fimReal, !inicioSessao]
      );
    }

    // Keeps first observation from creating fake transitions while still preserving current state.
    if (previousOnline === null) return;
  });
}

async function getOfflineMetrics() {
  return withDb(async (client) => {
    await ensureTables(client);

    const summary = await client.query(`
      SELECT
        COUNT(*)::int AS observados,
        COUNT(*) FILTER (WHERE online = TRUE)::int AS online,
        COUNT(*) FILTER (WHERE online = FALSE)::int AS offline,
        COUNT(*) FILTER (WHERE online = FALSE AND os_aberta_id IS NOT NULL)::int AS offline_com_os
      FROM cliente_rede_snapshot
    `);

    const offlineNow = await client.query(`
      SELECT
        cliente_id,
        cliente_nome,
        login,
        ip,
        mac,
        concentrador,
        fim_sessao,
        motivo,
        os_aberta_id,
        os_mensagem,
        ultima_observacao
      FROM cliente_rede_snapshot
      WHERE online = FALSE
      ORDER BY COALESCE(fim_sessao, ultima_observacao) ASC
      LIMIT 100
    `);

    const recentEvents = await client.query(`
      SELECT
        id,
        cliente_id,
        cliente_nome,
        inicio_offline,
        fim_offline,
        inicio_estimado,
        motivo,
        os_aberta_id,
        os_mensagem
      FROM cliente_offline_eventos
      ORDER BY inicio_offline DESC
      LIMIT 100
    `);

    return {
      resumo: summary.rows[0],
      offlineAgora: offlineNow.rows,
      eventosRecentes: recentEvents.rows
    };
  });
}

module.exports = {
  recordNetworkSnapshot,
  getOfflineMetrics,
  syncCurrentOffline,
  getOfflineHistory,
  getOpenOfflineEvents,
  getRecentEstimatedRecoveries,
  correctRecoveredEvent,
  backfillOfflineCauses,
  getOfflineCauseBackfillStatus
};


async function syncCurrentOffline(logins, recuperacoes = {}) {
  return withDb(async (client) => {
    await ensureTables(client);

    const agora = new Date();
    const idsAtuais = new Set(
      (logins || []).map((item) => String(item.loginId || item.id || "")).filter(Boolean)
    );

    const abertos = await client.query(`
      SELECT id, login_id, cliente_id, inicio_offline
      FROM cliente_offline_eventos
      WHERE fim_offline IS NULL
    `);

    const abertosPorLogin = new Map(
      abertos.rows.map((row) => [String(row.login_id || ""), row])
    );

    for (const item of logins || []) {
      const loginId = String(item.loginId || item.id || "");
      const clienteId = String(item.clienteId || item.idCliente || "");
      if (!loginId || !clienteId) continue;

      if (!abertosPorLogin.has(loginId)) {
        const inicio = parseDate(item.fimSessao || item.ultimaConexaoFinal) || agora;

        await client.query(
          `
          INSERT INTO cliente_offline_eventos (
            cliente_id, cliente_nome, cliente_endereco, login_id, login, concentrador,
            inicio_offline, inicio_estimado, ultima_conexao_final
          )
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
          `,
          [
            clienteId,
            item.clienteNome || null,
            item.clienteEndereco || null,
            loginId,
            item.login || null,
            item.concentrador || null,
            inicio,
            !(item.fimSessao || item.ultimaConexaoFinal),
            parseDate(item.fimSessao || item.ultimaConexaoFinal)
          ]
        );
      } else if (item.clienteNome || item.clienteEndereco) {
        await client.query(
          `
          UPDATE cliente_offline_eventos
          SET cliente_nome = COALESCE(NULLIF($2,''), cliente_nome),
              cliente_endereco = COALESCE(NULLIF($3,''), cliente_endereco),
              login = COALESCE(NULLIF($4,''), login),
              concentrador = COALESCE(NULLIF($5,''), concentrador),
              ultima_conexao_final = COALESCE($6, ultima_conexao_final)
          WHERE id = $1
          `,
          [
            abertosPorLogin.get(loginId).id,
            item.clienteNome,
            item.clienteEndereco || "",
            item.login || "",
            item.concentrador || "",
            parseDate(item.fimSessao || item.ultimaConexaoFinal)
          ]
        );
      }
    }

    for (const aberto of abertos.rows) {
      const loginId = String(aberto.login_id || "");
      if (!loginId || idsAtuais.has(loginId)) continue;

      const recuperacao = recuperacoes[loginId] || null;
      const inicioEvento = parseDate(aberto.inicio_offline);
      const inicioSessao = parseDate(recuperacao?.inicioSessao);

      if (inicioEvento && inicioSessao && inicioSessao <= inicioEvento) {
        await client.query(
          "DELETE FROM cliente_offline_eventos WHERE id = $1",
          [aberto.id]
        );
        continue;
      }

      let fimReal = inicioSessao || agora;
      let estimado = !inicioSessao;

      if (inicioEvento && fimReal <= inicioEvento) {
        fimReal = inicioEvento;
        estimado = true;
      }

      await client.query(
        `
        UPDATE cliente_offline_eventos
        SET fim_offline = $2,
            fim_estimado = $3
        WHERE id = $1
        `,
        [aberto.id, fimReal, estimado]
      );
    }

    return {
      offlineAgora: idsAtuais.size,
      eventosAbertosAntes: abertos.rows.length
    };
  });
}

async function getOfflineHistory() {
  return withDb(async (client) => {
    await ensureTables(client);

    const resumo = await client.query(`
      SELECT
        COUNT(*)::int AS total_eventos,
        COUNT(*) FILTER (WHERE fim_offline IS NOT NULL)::int AS normalizados,
        COUNT(*) FILTER (WHERE fim_offline IS NULL)::int AS ainda_offline,
        COUNT(*) FILTER (WHERE origem = 'radacct')::int AS via_radacct,
        COUNT(*) FILTER (
          WHERE origem = 'radacct'
            AND fim_offline IS NOT NULL
            AND EXTRACT(EPOCH FROM (fim_offline - inicio_offline)) < 60
        )::int AS quedas_curtas,
        COALESCE(AVG(GREATEST(0, EXTRACT(EPOCH FROM (fim_offline - inicio_offline))))
          FILTER (WHERE fim_offline IS NOT NULL), 0)::bigint AS duracao_media_seg
      FROM cliente_offline_eventos
    `);

    const eventos = await client.query(`
      SELECT
        id,
        cliente_id,
        cliente_nome,
        cliente_endereco,
        login_id,
        login,
        concentrador,
        inicio_offline,
        fim_offline,
        inicio_estimado,
        ultima_conexao_final,
        fim_estimado,
        origem,
        radacct_anterior_id,
        radacct_atual_id,
        causa_radius,
        motivo,
        os_aberta_id,
        os_mensagem,
        GREATEST(0, EXTRACT(EPOCH FROM (COALESCE(fim_offline, NOW()) - inicio_offline)))::bigint AS duracao_seg
      FROM cliente_offline_eventos
      ORDER BY inicio_offline DESC
      LIMIT 5000
    `);

    await resolveConcentradoresForItems(eventos.rows, {
      valueKey: "concentrador",
      loginKey: "login_id",
      concurrency: 5
    });

    for (const evento of eventos.rows) {
      const causa = normalizePhysicalCause(evento.causa_radius || evento.motivo);
      evento.causa_fisica = causa.label;
      evento.causa_fisica_codigo = causa.code;
      evento.causa_fisica_detalhe = causa.raw || "";
      evento.causa_fisica_origem = causa.raw ? "IXC" : "";
    }

    return {
      resumo: resumo.rows[0],
      eventos: eventos.rows,
      backfill: getOfflineCauseBackfillStatus()
    };
  });
}


async function getOpenOfflineEvents() {
  return withDb(async (client) => {
    await ensureTables(client);
    const result = await client.query(`
      SELECT id, login_id, cliente_id, inicio_offline
      FROM cliente_offline_eventos
      WHERE fim_offline IS NULL
    `);
    return result.rows;
  });
}

async function getRecentEstimatedRecoveries(hours = 48) {
  return withDb(async (client) => {
    await ensureTables(client);
    const result = await client.query(`
      SELECT DISTINCT ON (login_id)
        id, login_id, cliente_id, inicio_offline, fim_offline, fim_estimado
      FROM cliente_offline_eventos
      WHERE fim_offline IS NOT NULL
        AND login_id IS NOT NULL
        AND fim_offline >= NOW() - ($1::text || ' hours')::interval
      ORDER BY login_id, fim_offline DESC
      LIMIT 200
    `, [String(Math.max(1, Number(hours) || 48))]);
    return result.rows;
  });
}

async function correctRecoveredEvent(eventId, recoveredAt) {
  const fim = parseDate(recoveredAt);
  if (!fim) return false;

  return withDb(async (client) => {
    await ensureTables(client);
    const result = await client.query(`
      UPDATE cliente_offline_eventos
      SET fim_offline = $2,
          fim_estimado = FALSE
      WHERE id = $1
        AND inicio_offline <= $2
      RETURNING id
    `, [eventId, fim]);
    return result.rowCount > 0;
  });
}
