const { Client } = require("pg");
const { db } = require("../config/env");

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function clean(value) {
  return value == null ? "" : String(value).trim();
}

function readBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (Buffer.byteLength(raw) > maxBytes) {
        reject(new Error("payload_too_large"));
        req.destroy();
      }
    });
    req.on("end", () => resolve(raw));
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
    CREATE TABLE IF NOT EXISTS dude_monitor_events (
      id BIGSERIAL PRIMARY KEY,
      source TEXT NOT NULL DEFAULT 'the-dude',
      device_name TEXT,
      device_ip INET,
      service_name TEXT,
      status TEXT NOT NULL,
      metric TEXT,
      value NUMERIC,
      threshold NUMERIC,
      message TEXT,
      occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      incident_key TEXT NOT NULL,
      raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb
    )
  `);
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_dude_events_occurred
      ON dude_monitor_events (occurred_at DESC)
  `);
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_dude_events_incident
      ON dude_monitor_events (incident_key, occurred_at DESC)
  `);
}

function normalizeStatus(value) {
  const status = clean(value).toLowerCase();
  if (["up", "online", "ok", "available", "restored"].includes(status)) return "up";
  if (["down", "offline", "unavailable", "outside_range", "out_of_range", "warning", "alert"].includes(status)) return "down";
  return status || "unknown";
}

async function handleDudeRoutes(req, res) {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname !== "/api/monitoring/dude/event") return false;

  if (req.method !== "POST") {
    send(res, 405, { error: "method_not_allowed" });
    return true;
  }

  const expectedToken = clean(process.env.DUDE_WEBHOOK_TOKEN);
  const receivedToken = clean(req.headers["x-dude-token"] || req.headers.authorization?.replace(/^Bearer\\s+/i, ""));
  if (!expectedToken) {
    send(res, 503, { error: "DUDE_WEBHOOK_TOKEN não configurado" });
    return true;
  }
  if (!receivedToken || receivedToken !== expectedToken) {
    send(res, 401, { error: "unauthorized" });
    return true;
  }

  try {
    const raw = await readBody(req);
    const payload = JSON.parse(raw || "{}");
    const status = normalizeStatus(payload.status || payload.serviceStatus);
    const deviceName = clean(payload.deviceName || payload.device || payload.name);
    const deviceIp = clean(payload.ip || payload.address || payload.deviceIp);
    const serviceName = clean(payload.service || payload.serviceName);
    const occurredAt = clean(payload.occurredAt || payload.timestamp || payload.time) || new Date().toISOString();
    const incidentKey = [deviceIp || deviceName || "unknown", serviceName || "device", payload.metric || "status"].join("|");
    const metric = clean(payload.metric);
    const value = payload.value == null ? null : Number(payload.value);
    const threshold = payload.threshold == null ? null : Number(payload.threshold);

    if (!deviceName && !deviceIp) {
      send(res, 400, { error: "deviceName ou ip é obrigatório" });
      return true;
    }

    const result = await withDb(async (client) => {
      await ensureTable(client);
      const inserted = await client.query(`
        INSERT INTO dude_monitor_events
          (device_name, device_ip, service_name, status, metric, value, threshold, message, occurred_at, incident_key, raw_payload)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        RETURNING id, received_at
      `, [
        deviceName || null, deviceIp || null, serviceName || null, status,
        metric || null, Number.isFinite(value) ? value : null,
        Number.isFinite(threshold) ? threshold : null,
        clean(payload.message) || null, occurredAt, incidentKey, payload
      ]);
      return inserted.rows[0];
    });

    send(res, 202, {
      accepted: true,
      eventId: result.id,
      status,
      incidentKey,
      receivedAt: result.received_at
    });
  } catch (error) {
    console.error("The Dude webhook:", error.message);
    send(res, error.message === "payload_too_large" ? 413 : 400, {
      error: error.message === "payload_too_large" ? "payload_too_large" : "invalid_payload"
    });
  }

  return true;
}

module.exports = { handleDudeRoutes };
