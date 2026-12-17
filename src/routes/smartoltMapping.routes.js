const { Client } = require("pg");
const { db } = require("../config/env");

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function authorized(req) {
  const expected = String(process.env.DUDE_WEBHOOK_TOKEN || "").trim();
  const received = String(req.headers["x-dude-token"] || "").trim();
  return expected && received && expected === received;
}

function normalize(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
}onst { Client } = require("pg");
const { db } = require("../config/env");

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function authorized(req) {
  const expected = String(process.env.DUDE_WEBHOOK_TOKEN || "").trim();
  const received = String(req.headers["x-dude-token"] || "").trim();
  return expected && received && expected === received;
}

function normalize(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function nameTokens(value) {
  return new Set(normalize(value).split(" ").filter((token) => token.length >= 2));
}

function findNameMatch(name, onus, exactMap) {
  const normalized = normalize(name);
  if (!normalized) return null;
  const exact = exactMap.get(normalized);
  if (exact) return { onu: exact, method: "normalized_name", confidence: 1 };
  const tokens = nameTokens(name);
  if (tokens.size < 2) return null;
  let best = null;
  for (const onu of onus) {
    const candidate = nameTokens(onu.name);
    if (candidate.size < 2) continue;
    let common = 0;
    for (const token of tokens) if (candidate.has(token)) common += 1;
    const score = common / new Set([...tokens, ...candidate]).size;
    if (score >= 0.75 && (!best || score > best.confidence)) {
      best = { onu, method: "similar_name", confidence: Number(score.toFixed(3)) };
    }
  }
  return best;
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

async function handleSmartOLTMappingRoutes(req, res) {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname !== "/api/integrations/smartolt/sync" && url.pathname !== "/api/integrations/smartolt/mappings") return false;

  if (!authorized(req)) {
    send(res, process.env.DUDE_WEBHOOK_TOKEN ? 401 : 503, { error: "unauthorized" });
    return true;
  }

  if (url.pathname === "/api/integrations/smartolt/mappings") {
    try {
      const result = await withDb(async (client) => {
        await client.query(`CREATE TABLE IF NOT EXISTS smartolt_ixc_mapping (id BIGSERIAL PRIMARY KEY, ixc_cliente_id TEXT NOT NULL UNIQUE, ixc_nome TEXT, smartolt_external_id TEXT, smartolt_serial TEXT, smartolt_name TEXT, smartolt_status TEXT, olt_id TEXT, board TEXT, pon_port TEXT, onu_number TEXT, match_method TEXT, confidence NUMERIC, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
        const status = String(url.searchParams.get("status") || "").trim();
        const params = [];
        let where = "";
        if (status) { params.push(status); where = "WHERE smartolt_status = $1"; }
        const rows = await client.query(`SELECT ixc_cliente_id, ixc_nome, smartolt_external_id, smartolt_serial, smartolt_name, smartolt_status, olt_id, board, pon_port, onu_number, match_method, confidence, updated_at FROM smartolt_ixc_mapping ${where} ORDER BY updated_at DESC`, params);
        return rows.rows;
      });
      send(res, 200, { ok: true, mappings: result });
    } catch (error) {
      send(res, 502, { error: "smartolt_mapping_read_failed", detail: error.message });
    }
    return true;
  }

  const baseUrl = String(process.env.SMARTOLT_BASE_URL || "").replace(/\/$/, "");
  const apiKey = String(process.env.SMARTOLT_API_KEY || "").trim();
  if (!baseUrl || !apiKey) {
    send(res, 503, { error: "smartolt_not_configured" });
    return true;
  }

  try {
    const response = await fetch(`${baseUrl}/api/onu/get_onus_statuses`, {
      headers: { "X-Token": apiKey, Accept: "application/json" }
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.status === false) {
      send(res, 502, { error: "smartolt_api_error", statusCode: response.status, detail: body.error || null });
      return true;
    }

    const onus = Array.isArray(body.response) ? body.response : [];
    const result = await withDb(async (client) => {
      await client.query(`
        CREATE TABLE IF NOT EXISTS smartolt_ixc_mapping (
          id BIGSERIAL PRIMARY KEY,
          ixc_cliente_id TEXT NOT NULL UNIQUE,
          ixc_nome TEXT,
          smartolt_external_id TEXT,
          smartolt_serial TEXT,
          smartolt_name TEXT,
          smartolt_status TEXT,
          olt_id TEXT,
          board TEXT,
          pon_port TEXT,
          onu_number TEXT,
          match_method TEXT,
          confidence NUMERIC,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);

      const ixcs = await client.query(`
        SELECT DISTINCT ON (cliente_id)
          cliente_id, cliente_nome, login, mac
        FROM cliente_rede_snapshot
        WHERE cliente_id IS NOT NULL
        ORDER BY cliente_id, ultima_observacao DESC
      `);
      const byName = new Map();
      for (const onu of onus) {
        const key = normalize(onu.name);
        if (key && !byName.has(key)) byName.set(key, onu);
      }

      let matched = 0;
      for (const item of ixcs.rows) {
        const match = findNameMatch(item.cliente_nome, onus, byName);
        const onu = match?.onu || null;
        if (onu) matched += 1;
        await client.query(`
          INSERT INTO smartolt_ixc_mapping
            (ixc_cliente_id, ixc_nome, smartolt_external_id, smartolt_serial, smartolt_name, smartolt_status, olt_id, board, pon_port, onu_number, match_method, confidence, updated_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NOW())
          ON CONFLICT (ixc_cliente_id) DO UPDATE SET
            ixc_nome=EXCLUDED.ixc_nome,
            smartolt_external_id=EXCLUDED.smartolt_external_id,
            smartolt_serial=EXCLUDED.smartolt_serial,
            smartolt_name=EXCLUDED.smartolt_name,
            smartolt_status=EXCLUDED.smartolt_status,
            olt_id=EXCLUDED.olt_id,
            board=EXCLUDED.board,
            pon_port=EXCLUDED.pon_port,
            onu_number=EXCLUDED.onu_number,
            match_method=EXCLUDED.match_method,
            confidence=EXCLUDED.confidence,
            updated_at=NOW()
        `, [
          String(item.cliente_id), item.cliente_nome || null,
          onu?.unique_external_id || null, onu?.sn || null, onu?.name || null, onu?.status || null,
          onu?.olt_id || null, onu?.board || null, onu?.port || null, onu?.onu || null,
          match?.method || "unmatched", match?.confidence || 0
        ]);
      }

      return { ixc: ixcs.rows.length, smartolt: onus.length, matched, unmatched: Math.max(0, ixcs.rows.length - matched) };
    });

    send(res, 200, { ok: true, ...result });
  } catch (error) {
    console.error("SmartOLT mapping:", error.message);
    send(res, 502, { error: "smartolt_mapping_failed", detail: error.message });
  }
  return true;
}

module.exports = { handleSmartOLTMappingRoutes };
