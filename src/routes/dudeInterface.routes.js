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

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (Buffer.byteLength(body) > 262144) {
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
    CREATE TABLE IF NOT EXISTS dude_interface_metrics (
      id BIGSERIAL PRIMARY KEY,
      device_name TEXT NOT NULL,
      device_ip INET NOT NULL,
      interface_index INTEGER NOT NULL,
      interface_name TEXT NOT NULL,
      status INTEGER,
      speed_bps BIGINT,
      rx_bytes NUMERIC,
      tx_bytes NUMERIC,
      rx_mbps NUMERIC,
      tx_mbps NUMERIC,
      rx_utilization NUMERIC,
      tx_utilization NUMERIC,
      input_errors BIGINT DEFAULT 0,
      output_errors BIGINT DEFAULT 0,
      collected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb
    )
  `);
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_dude_interface_metrics_device_time
    ON dude_interface_metrics (device_ip, interface_index, collected_at DESC)
  `);
}

async function handleDudeInterfaceRoutes(req, res) {
  const url = new URL(req.url, "http://localhost");
  if (!url.pathname.startsWith("/api/monitoring/dude/interfaces")) return false;

  if (!authorized(req)) {
    send(res, process.env.DUDE_WEBHOOK_TOKEN ? 401 : 503, { error: "unauthorized" });
    return true;
  }

  try {
    await withDb(async (client) => ensureTable(client));

    if (req.method === "GET") {
      const limit = Math.min(5000, Math.max(1, Number(url.searchParams.get("limit") || 500)));
      const deviceIp = url.searchParams.get("deviceIp");
      const rows = await withDb(async (client) => {
        const result = await client.query(
          deviceIp
            ? "SELECT * FROM dude_interface_metrics WHERE device_ip=$1 ORDER BY collected_at DESC LIMIT $2"
            : "SELECT * FROM dude_interface_metrics ORDER BY collected_at DESC LIMIT $1",
          deviceIp ? [deviceIp, limit] : [limit]
        );
        return result.rows;
      });
      send(res, 200, { interfaces: rows });
      return true;
    }

    if (req.method !== "POST") {
      send(res, 405, { error: "method_not_allowed" });
      return true;
    }

    const payload = JSON.parse(await readBody(req) || "{}");
    const deviceName = String(payload.deviceName || "").trim();
    const deviceIp = String(payload.deviceIp || payload.ip || "").trim();
    const interfaces = Array.isArray(payload.interfaces) ? payload.interfaces : [];

    if (!deviceName || !deviceIp || !interfaces.length) {
      send(res, 400, { error: "deviceName, deviceIp e interfaces são obrigatórios" });
      return true;
    }

    const inserted = await withDb(async (client) => {
      await client.query("BEGIN");
      try {
        for (const item of interfaces) {
          await client.query(
            `INSERT INTO dude_interface_metrics
            (device_name, device_ip, interface_index, interface_name, status, speed_bps, rx_bytes, tx_bytes, rx_mbps, tx_mbps, rx_utilization, tx_utilization, input_errors, output_errors, collected_at, raw_payload)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
            [
              deviceName, deviceIp, Number(item.index), String(item.name || ""), Number(item.status || 0),
              Number(item.speedBps || 0), Number(item.rxBytes || 0), Number(item.txBytes || 0),
              Number(item.rxMbps || 0), Number(item.txMbps || 0),
              Number(item.rxUtilization || 0), Number(item.txUtilization || 0),
              Number(item.inputErrors || 0), Number(item.outputErrors || 0),
              item.collectedAt || new Date().toISOString(), item
            ]
          );
        }
        await client.query("COMMIT");
        return interfaces.length;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    });

    send(res, 202, { accepted: true, interfaces: inserted });
  } catch (error) {
    send(res, error.message === "payload_too_large" ? 413 : 400, { error: error.message === "payload_too_large" ? "payload_too_large" : "invalid_payload" });
  }

  return true;
}

module.exports = { handleDudeInterfaceRoutes };
