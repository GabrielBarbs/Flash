const { Client } = require("pg");
const { db } = require("../config/env");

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
}

function parseDate(value) {
  if (!value) return null;
  const d = new Date(String(value).replace(" ", "T"));
  return Number.isNaN(d.getTime()) ? null : d;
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
          cliente_id, cliente_nome, login_id, inicio_offline, inicio_estimado,
          motivo, os_aberta_id, os_mensagem
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        `,
        [
          cliente.id,
          cliente.nome,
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
      await client.query(
        "UPDATE cliente_offline_eventos SET fim_offline = NOW() WHERE id = $1",
        [openEvent.rows[0].id]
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
  getOfflineMetrics
};
