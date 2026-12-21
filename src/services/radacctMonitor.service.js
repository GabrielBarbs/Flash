const { requestIXC } = require("./ixc.service");
const {
  resolveConcentradorForLogin
} = require("./popDirectory.service");
const { formatCustomerAddress } = require("../utils/address");
const { Client } = require("pg");
const { db } = require("../config/env");

const PAGE_SIZE = Math.max(50, Math.min(500, Number(process.env.RADACCT_BATCH_SIZE || 200)));

function clean(value) {
  return value == null ? "" : String(value);
}

function parseIXCDate(value) {
  if (!value) return null;
  const raw = String(value).trim();
  const brazilian = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}:\d{2}:\d{2}))?$/);
  if (brazilian) {
    const [, day, month, year, time = "00:00:00"] = brazilian;
    const parsedBrazilian = new Date(`${year}-${month}-${day}T${time}-03:00`);
    return Number.isNaN(parsedBrazilian.getTime()) ? null : parsedBrazilian;
  }
  const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw);
  const normalized = raw.replace(" ", "T");
  const d = new Date(hasTimezone ? normalized : `${normalized}-03:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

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
    CREATE TABLE IF NOT EXISTS radacct_monitor_state (
      id SMALLINT PRIMARY KEY DEFAULT 1,
      last_radacct_id BIGINT NOT NULL DEFAULT 0,
      initialized_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await client.query(`
    INSERT INTO radacct_monitor_state (id, last_radacct_id)
    VALUES (1, 0)
    ON CONFLICT (id) DO NOTHING
  `);

  await client.query(`
    CREATE TABLE IF NOT EXISTS radacct_processed_sessions (
      radacct_id BIGINT PRIMARY KEY,
      username TEXT NOT NULL,
      acct_start TIMESTAMPTZ,
      processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await client.query(`
    ALTER TABLE cliente_offline_eventos
      ADD COLUMN IF NOT EXISTS origem TEXT NOT NULL DEFAULT 'polling',
      ADD COLUMN IF NOT EXISTS cliente_endereco TEXT,
      ADD COLUMN IF NOT EXISTS radacct_anterior_id BIGINT,
      ADD COLUMN IF NOT EXISTS radacct_atual_id BIGINT,
      ADD COLUMN IF NOT EXISTS causa_radius TEXT
  `);

  await client.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_offline_radacct_pair
      ON cliente_offline_eventos (radacct_anterior_id, radacct_atual_id)
      WHERE radacct_anterior_id IS NOT NULL AND radacct_atual_id IS NOT NULL
  `);
}

async function getCurrentMaxRadacctId() {
  const response = await requestIXC("radacct", {
    qtype: "radacct.radacctid",
    query: "1",
    oper: ">=",
    page: "1",
    rp: "1",
    sortname: "radacct.radacctid",
    sortorder: "desc"
  });

  const row = (response.registros || [])[0];
  return Number(row?.radacctid || 0);
}

async function fetchNewRadacctRows(afterId) {
  const response = await requestIXC("radacct", {
    qtype: "radacct.radacctid",
    query: String(afterId),
    oper: ">",
    page: "1",
    rp: String(PAGE_SIZE),
    sortname: "radacct.radacctid",
    sortorder: "asc"
  });

  return (response.registros || []).map((row) => ({
    id: Number(row.radacctid || 0),
    username: clean(row.username),
    start: clean(row.acctstarttime),
    stop: clean(row.acctstoptime),
    sessionTime: clean(row.acctsessiontime),
    terminateCause: clean(row.acctterminatecause),
    nasIp: clean(row.nasipaddress),
    framedIp: clean(row.framedipaddress)
  })).filter((row) => row.id > 0 && row.username);
}

async function fetchPreviousSession(username, currentId) {
  const response = await requestIXC("radacct", {
    page: "1",
    rp: "2",
    sortname: "radacct.radacctid",
    sortorder: "desc",
    grid_param: JSON.stringify([
      { TB: "radacct.username", OP: "=", P: username },
      { TB: "radacct.radacctid", OP: "<", P: String(currentId) }
    ])
  });

  return (response.registros || [])
    .map((row) => ({
      id: Number(row.radacctid || 0),
      username: clean(row.username),
      start: clean(row.acctstarttime),
      stop: clean(row.acctstoptime),
      terminateCause: clean(row.acctterminatecause),
      nasIp: clean(row.nasipaddress)
    }))
    .find((row) => row.id > 0) || null;
}

async function resolveLogin(username) {
  const response = await requestIXC("radusuarios", {
    qtype: "radusuarios.login",
    query: username,
    oper: "=",
    page: "1",
    rp: "1",
    sortname: "radusuarios.id",
    sortorder: "desc"
  });

  const row = (response.registros || [])[0] || null;
  if (!row) return null;

  return {
    clienteId: clean(row.id_cliente),
    loginId: clean(row.id),
    login: clean(row.login),
    concentrador: clean(row.concentrador || row.id_concentrador)
  };
}

async function resolveCustomer(clienteId) {
  if (!clienteId) return { nome: "", endereco: "" };
  const response = await requestIXC("cliente", {
    qtype: "cliente.id",
    query: clienteId,
    oper: "=",
    page: "1",
    rp: "1",
    sortname: "cliente.id",
    sortorder: "asc"
  });
  const row = (response.registros || [])[0] || null;
  return {
    nome: clean(row?.razao || row?.fantasia),
    endereco: formatCustomerAddress(row)
  };
}

async function saveGapEvent(current, previous) {
  const startOffline = parseIXCDate(previous.stop);
  const recoveredAt = parseIXCDate(current.start);

  if (!startOffline || !recoveredAt || recoveredAt <= startOffline) {
    return { saved: false, reason: "sem_intervalo_valido" };
  }

  const durationSec = Math.floor((recoveredAt - startOffline) / 1000);
  if (durationSec < 1) {
    return { saved: false, reason: "intervalo_zero" };
  }

  const loginInfo = await resolveLogin(current.username);
  if (!loginInfo?.clienteId) {
    return { saved: false, reason: "login_nao_resolvido" };
  }

  const customer = await resolveCustomer(loginInfo.clienteId);
  const concentrador = await resolveConcentradorForLogin(
    loginInfo.concentrador || current.nasIp || previous.nasIp || "",
    loginInfo.loginId
  );

  return withDb(async (client) => {
    await ensureTables(client);

    const existing = await client.query(
      `
      SELECT id
      FROM cliente_offline_eventos
      WHERE radacct_anterior_id = $1 AND radacct_atual_id = $2
      LIMIT 1
      `,
      [previous.id, current.id]
    );

    if (existing.rows.length) {
      return { saved: false, reason: "duplicado" };
    }

    // O monitor por polling pode ter criado o mesmo intervalo antes de o
    // radacct incremental chegar. Reaproveita esse evento e grava a causa do
    // IXC nele, evitando uma segunda queda duplicada no histórico.
    const pollingEvent = await client.query(
      `
      SELECT id
      FROM cliente_offline_eventos
      WHERE login_id = $1
        AND origem = 'polling'
        AND inicio_offline BETWEEN $2::timestamptz - INTERVAL '5 minutes'
                               AND $2::timestamptz + INTERVAL '5 minutes'
      ORDER BY ABS(EXTRACT(EPOCH FROM (inicio_offline - $2::timestamptz)))
      LIMIT 1
      `,
      [loginInfo.loginId, startOffline]
    );

    if (pollingEvent.rows.length) {
      await client.query(
        `
        UPDATE cliente_offline_eventos
        SET origem = 'radacct',
            fim_offline = $2,
            fim_estimado = FALSE,
            radacct_anterior_id = $3,
            radacct_atual_id = $4,
            causa_radius = COALESCE(NULLIF($5, ''), causa_radius)
        WHERE id = $1
        `,
        [
          pollingEvent.rows[0].id,
          recoveredAt,
          previous.id,
          current.id,
          previous.terminateCause || ""
        ]
      );
      return { saved: false, reconciled: true, durationSec };
    }

    await client.query(
      `
      INSERT INTO cliente_offline_eventos (
        cliente_id,
        cliente_nome,
        cliente_endereco,
        login_id,
        login,
        concentrador,
        inicio_offline,
        fim_offline,
        inicio_estimado,
        fim_estimado,
        origem,
        radacct_anterior_id,
        radacct_atual_id,
        causa_radius
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,FALSE,FALSE,'radacct',$9,$10,$11)
      ON CONFLICT DO NOTHING
      `,
      [
        loginInfo.clienteId,
        customer.nome || null,
        customer.endereco || null,
        loginInfo.loginId || null,
        loginInfo.login || current.username,
        concentrador || null,
        startOffline,
        recoveredAt,
        previous.id,
        current.id,
        previous.terminateCause || null
      ]
    );

    return { saved: true, durationSec };
  });
}

async function initializeCheckpoint() {
  const maxId = await getCurrentMaxRadacctId();

  await withDb(async (client) => {
    await ensureTables(client);
    const state = await client.query(
      "SELECT last_radacct_id FROM radacct_monitor_state WHERE id = 1"
    );

    const current = Number(state.rows[0]?.last_radacct_id || 0);
    if (current === 0 && maxId > 0) {
      await client.query(
        "UPDATE radacct_monitor_state SET last_radacct_id = $1, updated_at = NOW() WHERE id = 1",
        [maxId]
      );
    }
  });

  return maxId;
}

async function processRadacctIncremental() {
  return withDb(async (client) => {
    await ensureTables(client);
    const state = await client.query(
      "SELECT last_radacct_id FROM radacct_monitor_state WHERE id = 1"
    );
    let checkpoint = Number(state.rows[0]?.last_radacct_id || 0);

    if (checkpoint === 0) {
      const maxId = await getCurrentMaxRadacctId();
      await client.query(
        "UPDATE radacct_monitor_state SET last_radacct_id = $1, updated_at = NOW() WHERE id = 1",
        [maxId]
      );
      return { initialized: true, checkpoint: maxId, processed: 0, gaps: 0 };
    }

    let processed = 0;
    let gaps = 0;
    let keepGoing = true;

    while (keepGoing) {
      const rows = await fetchNewRadacctRows(checkpoint);
      if (!rows.length) break;

      for (const current of rows) {
        const seen = await client.query(
          "SELECT 1 FROM radacct_processed_sessions WHERE radacct_id = $1",
          [current.id]
        );

        if (!seen.rows.length) {
          const previous = await fetchPreviousSession(current.username, current.id);
          if (previous?.stop) {
            const result = await saveGapEvent(current, previous);
            if (result.saved) gaps += 1;
          }

          await client.query(
            `
            INSERT INTO radacct_processed_sessions (radacct_id, username, acct_start)
            VALUES ($1,$2,$3)
            ON CONFLICT (radacct_id) DO NOTHING
            `,
            [current.id, current.username, parseIXCDate(current.start)]
          );
        }

        checkpoint = Math.max(checkpoint, current.id);
        processed += 1;
      }

      await client.query(
        "UPDATE radacct_monitor_state SET last_radacct_id = $1, updated_at = NOW() WHERE id = 1",
        [checkpoint]
      );

      keepGoing = rows.length >= PAGE_SIZE;
    }

    return { initialized: false, checkpoint, processed, gaps };
  });
}

module.exports = {
  initializeCheckpoint,
  processRadacctIncremental
};
