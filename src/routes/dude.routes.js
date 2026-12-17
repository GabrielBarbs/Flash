const { Client } = require("pg");
const { db } = require("../config/env");

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}
function clean(value) { return value == null ? "" : String(value).trim(); }
function readBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (Buffer.byteLength(raw) > maxBytes) { reject(new Error("payload_too_large")); req.destroy(); }
    });
    req.on("end", () => resolve(raw));
    req.on("error", reject);
  });
}
async function withDb(fn) {
  const client = new Client(db);
  try { await client.connect(); return await fn(client); }
  finally { await client.end().catch(() => {}); }
}
async function ensureTables(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS dude_monitor_events (
      id BIGSERIAL PRIMARY KEY, source TEXT NOT NULL DEFAULT 'the-dude',
      device_name TEXT, device_ip INET, service_name TEXT, status TEXT NOT NULL,
      metric TEXT, value NUMERIC, threshold NUMERIC, message TEXT,
      occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      incident_key TEXT NOT NULL, raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb
    )`);
  await client.query(`
    CREATE TABLE IF NOT EXISTS dude_monitor_incidents (
      id BIGSERIAL PRIMARY KEY, incident_key TEXT NOT NULL, device_name TEXT,
      device_ip INET, service_name TEXT, metric TEXT, status TEXT NOT NULL DEFAULT 'open',
      started_at TIMESTAMPTZ NOT NULL, ended_at TIMESTAMPTZ,
      duration_seconds BIGINT, last_value NUMERIC, threshold NUMERIC, last_message TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  await client.query("CREATE INDEX IF NOT EXISTS idx_dude_events_occurred ON dude_monitor_events (occurred_at DESC)");
  await client.query("CREATE INDEX IF NOT EXISTS idx_dude_events_incident ON dude_monitor_events (incident_key, occurred_at DESC)");
  await client.query("CREATE INDEX IF NOT EXISTS idx_dude_incidents_started ON dude_monitor_incidents (started_at DESC)");
  await client.query("CREATE INDEX IF NOT EXISTS idx_dude_incidents_key_status ON dude_monitor_incidents (incident_key, status)");
}
function normalizeStatus(value) {
  const status = clean(value).toLowerCase();
  if (["up","online","ok","available","restored"].includes(status)) return "up";
  if (["down","offline","unavailable","outside_range","out_of_range","warning","alert"].includes(status)) return "down";
  return status || "unknown";
}
function authorized(req) {
  const expected = clean(process.env.DUDE_WEBHOOK_TOKEN);
  const received = clean(req.headers["x-dude-token"] || req.headers.authorization?.replace(/^Bearer\\s+/i, ""));
  if (expected && received === expected) return true;
  const host = clean(req.headers.host);
  const origin = clean(req.headers.origin);
  const referer = clean(req.headers.referer);
  const sameOrigin = (origin && new URL(origin).host === host)
    || (referer && new URL(referer).host === host)
    || req.headers["sec-fetch-site"] === "same-origin";
  return Boolean(sameOrigin);
}
async function handleDudeRoutes(req, res) {
  const url = new URL(req.url, "http://localhost");
  const protectedPath = url.pathname === "/api/monitoring/dude/event" || url.pathname === "/api/monitoring/dude/events";
  if (!protectedPath) return false;
  if (!authorized(req)) {
    send(res, process.env.DUDE_WEBHOOK_TOKEN ? 401 : 503, { error: process.env.DUDE_WEBHOOK_TOKEN ? "unauthorized" : "DUDE_WEBHOOK_TOKEN não configurado" });
    return true;
  }

  if (req.method === "GET" && url.pathname.endsWith("/events")) {
    try {
      const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit") || 100)));
      const data = await withDb(async (client) => {
        await ensureTables(client);
        const [events, incidents] = await Promise.all([
          client.query("SELECT * FROM dude_monitor_events ORDER BY occurred_at DESC LIMIT $1", [limit]),
          client.query("SELECT * FROM dude_monitor_incidents ORDER BY started_at DESC LIMIT $1", [limit])
        ]);
        return { eventos: events.rows, incidentes: incidents.rows };
      });
      send(res, 200, data);
    } catch (error) { send(res, 500, { error: "database_error" }); }
    return true;
  }

  if (req.method !== "POST" || !url.pathname.endsWith("/event")) {
    send(res, 405, { error: "method_not_allowed" });
    return true;
  }

  try {
    const payload = JSON.parse(await readBody(req) || "{}");
    const status = normalizeStatus(payload.status || payload.serviceStatus);
    const deviceName = clean(payload.deviceName || payload.device || payload.name);
    const deviceIp = clean(payload.ip || payload.address || payload.deviceIp);
    const serviceName = clean(payload.service || payload.serviceName);
    const metric = clean(payload.metric) || "status";
    const occurredAt = clean(payload.occurredAt || payload.timestamp || payload.time) || new Date().toISOString();
    const incidentKey = [deviceIp || deviceName || "unknown", serviceName || "device", metric].join("|");
    const value = payload.value == null ? null : Number(payload.value);
    const threshold = payload.threshold == null ? null : Number(payload.threshold);
    if (!deviceName && !deviceIp) { send(res, 400, { error: "deviceName ou ip é obrigatório" }); return true; }

    const result = await withDb(async (client) => {
      await ensureTables(client);
      const recent = await client.query(`
        SELECT id, received_at
        FROM dude_monitor_events
        WHERE incident_key = $1
          AND status = $2
          AND received_at >= NOW() - INTERVAL '10 seconds'
        ORDER BY id DESC
        LIMIT 1
      `, [incidentKey, status]);

      if (recent.rows.length) {
        return {
          duplicate: true,
          event: recent.rows[0],
          incident: null
        };
      }

      const event = await client.query(`
        INSERT INTO dude_monitor_events
          (device_name, device_ip, service_name, status, metric, value, threshold, message, occurred_at, incident_key, raw_payload)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        RETURNING id, received_at
      `, [deviceName || null, deviceIp || null, serviceName || null, status, metric,
        Number.isFinite(value) ? value : null, Number.isFinite(threshold) ? threshold : null,
        clean(payload.message) || null, occurredAt, incidentKey, payload]);

      let incident = null;
      if (status === "down") {
        const open = await client.query("SELECT id FROM dude_monitor_incidents WHERE incident_key=$1 AND status='open' ORDER BY id DESC LIMIT 1", [incidentKey]);
        if (!open.rows.length) {
          const created = await client.query(`
            INSERT INTO dude_monitor_incidents
              (incident_key, device_name, device_ip, service_name, metric, status, started_at, last_value, threshold, last_message)
            VALUES ($1,$2,$3,$4,$5,'open',$6,$7,$8,$9) RETURNING id, started_at
          `, [incidentKey, deviceName || null, deviceIp || null, serviceName || null, metric, occurredAt,
            Number.isFinite(value) ? value : null, Number.isFinite(threshold) ? threshold : null, clean(payload.message) || null]);
          incident = { id: created.rows[0].id, action: "opened" };
        } else {
          await client.query("UPDATE dude_monitor_incidents SET last_value=$2, threshold=$3, last_message=$4, updated_at=NOW() WHERE id=$1", [open.rows[0].id, Number.isFinite(value) ? value : null, Number.isFinite(threshold) ? threshold : null, clean(payload.message) || null]);
          incident = { id: open.rows[0].id, action: "updated" };
        }
      } else if (status === "up") {
        const open = await client.query("SELECT id, started_at FROM dude_monitor_incidents WHERE incident_key=$1 AND status='open' ORDER BY id DESC LIMIT 1", [incidentKey]);
        if (open.rows.length) {
          const endedAt = new Date(occurredAt);
          const startedAt = new Date(open.rows[0].started_at);
          const duration = Math.max(0, Math.floor((endedAt - startedAt) / 1000));
          await client.query("UPDATE dude_monitor_incidents SET status='closed', ended_at=$2, duration_seconds=$3, updated_at=NOW() WHERE id=$1", [open.rows[0].id, occurredAt, duration]);
          incident = { id: open.rows[0].id, action: "closed", durationSeconds: duration };
        }
      }
      return { duplicate: false, event: event.rows[0], incident };
    });
    send(res, 202, { accepted: true, duplicate: result.duplicate, eventId: result.event.id, status, incident: result.incident });
  } catch (error) {
    console.error("The Dude webhook:", error.message);
    send(res, error.message === "payload_too_large" ? 413 : 400, { error: error.message === "payload_too_large" ? "payload_too_large" : "invalid_payload" });
  }
  return true;
}
module.exports = { handleDudeRoutes };
