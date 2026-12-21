const { Client } = require("pg");
const { db } = require("../config/env");

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function clean(value) {
  return value == null ? "" : String(value).trim();
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (Buffer.byteLength(body) > 65536) {
        reject(new Error("payload_too_large"));
        req.destroy();
      }
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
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

async function ensureTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS dude_monitor_metrics (
      id BIGSERIAL PRIMARY KEY,
      device_name TEXT,
      device_ip INET,
      status TEXT,
      latency_ms NUMERIC,
      packet_loss_percent NUMERIC,
      jitter_ms NUMERIC,
      collected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb
    )
  `);
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_dude_metrics_device_time
    ON dude_monitor_metrics (device_ip, collected_at DESC)
  `);
}

function authorized(req) {
  const expected = clean(process.env.DUDE_WEBHOOK_TOKEN);
  const received = clean(req.headers["x-dude-token"] || "");
  if (expected && received === expected) return true;
  const host = clean(req.headers.host);
  const origin = clean(req.headers.origin);
  const referer = clean(req.headers.referer);
  const sameOrigin = (origin && new URL(origin).host === host)
    || (referer && new URL(referer).host === host)
    || req.headers["sec-fetch-site"] === "same-origin";
  return Boolean(sameOrigin);
}

async function handleDudeMetricsRoutes(req, res) {
  const url = new URL(req.url, "http://localhost");
  if (!url.pathname.startsWith("/api/monitoring/dude/metrics")) return false;

  if (!authorized(req)) {
    send(res, process.env.DUDE_WEBHOOK_TOKEN ? 401 : 503, {
      error: process.env.DUDE_WEBHOOK_TOKEN ? "unauthorized" : "DUDE_WEBHOOK_TOKEN não configurado"
    });
    return true;
  }

  if (req.method === "GET") {
    try {
      const requestedLimit = Number(url.searchParams.get("limit") || 100);
      const limit = Math.min(20000, Math.max(1, Number.isFinite(requestedLimit) ? requestedLimit : 100));
      const latestOnly = url.searchParams.get("latest") === "1";
      const deviceIp = clean(url.searchParams.get("deviceIp"));
      const deviceName = clean(url.searchParams.get("deviceName"));
      const rows = await withDb(async (client) => {
        await ensureTable(client);

        // O painel geral usa as últimas amostras globais. O detalhe de um equipamento
        // precisa consultar o histórico daquele equipamento, sem competir pelo limite
        // com centenas de outros dispositivos.
        let query;
        let params;
        if (deviceIp) {
          query = `
            SELECT *
            FROM dude_monitor_metrics
            WHERE device_ip = $1::inet
            ORDER BY collected_at DESC, id DESC
            LIMIT $2
          `;
          params = [deviceIp, limit];
        } else if (deviceName) {
          query = `
            SELECT *
            FROM dude_monitor_metrics
            WHERE device_name = $1
            ORDER BY collected_at DESC, id DESC
            LIMIT $2
          `;
          params = [deviceName, limit];
        } else {
          query = latestOnly
            ? `
              SELECT *
              FROM (
                SELECT DISTINCT ON (COALESCE(device_ip::text, device_name))
                  *
                FROM dude_monitor_metrics
                ORDER BY COALESCE(device_ip::text, device_name), collected_at DESC, id DESC
              ) latest
              ORDER BY collected_at DESC
              LIMIT $1
            `
            : "SELECT * FROM dude_monitor_metrics ORDER BY collected_at DESC, id DESC LIMIT $1";
          params = [limit];
        }

        const result = await client.query(query, params);
        return result.rows;
      });
      send(res, 200, { metricas: rows });
    } catch {
      send(res, 500, { error: "database_error" });
    }
    return true;
  }

  if (req.method !== "POST") {
    send(res, 405, { error: "method_not_allowed" });
    return true;
  }

  try {
    const payload = JSON.parse(await readBody(req) || "{}");
    const deviceName = clean(payload.deviceName || payload.device || payload.name);
    const deviceIp = clean(payload.ip || payload.address || payload.deviceIp);
    const status = clean(payload.status || "up").toLowerCase();
    const latency = Number(payload.latencyMs ?? payload.latency ?? payload.rttMs);
    const packetLoss = Number(payload.packetLossPercent ?? payload.packetLoss ?? payload.lossPercent);
    const jitter = Number(payload.jitterMs ?? payload.jitter);
    const collectedAt = clean(payload.collectedAt || payload.occurredAt || payload.timestamp) || new Date().toISOString();

    if (!deviceName && !deviceIp) {
      send(res, 400, { error: "deviceName ou ip é obrigatório" });
      return true;
    }

    const row = await withDb(async (client) => {
      await ensureTable(client);
      const result = await client.query(
        "INSERT INTO dude_monitor_metrics (device_name, device_ip, status, latency_ms, packet_loss_percent, jitter_ms, collected_at, raw_payload) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, received_at",
        [
          deviceName || null,
          deviceIp || null,
          status,
          Number.isFinite(latency) ? latency : null,
          Number.isFinite(packetLoss) ? packetLoss : null,
          Number.isFinite(jitter) ? jitter : null,
          collectedAt,
          payload
        ]
      );
      return result.rows[0];
    });

    send(res, 202, { accepted: true, metricId: row.id, receivedAt: row.received_at });
  } catch (error) {
    send(res, error.message === "payload_too_large" ? 413 : 400, {
      error: error.message === "payload_too_large" ? "payload_too_large" : "invalid_payload"
    });
  }

  return true;
}

module.exports = { handleDudeMetricsRoutes };
