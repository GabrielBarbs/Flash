const { Client } = require("../config/env").db ? require("pg") : require("pg");
const { db } = require("../config/env");

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function clean(value) {
  return value == null ? "" : String(value).trim();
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

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (Buffer.byteLength(body) > 131072) {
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
  await client.query("CREATE TABLE IF NOT EXISTS dude_interface_links (id BIGSERIAL PRIMARY KEY, local_device_name TEXT NOT NULL, local_device_ip INET NOT NULL, local_interface_index INTEGER NOT NULL, local_interface_name TEXT NOT NULL, remote_device_name TEXT, remote_device_ip INET, remote_interface_index INTEGER, remote_interface_name TEXT, protocol TEXT NOT NULL DEFAULT 'lldp', collected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb)");
  await client.query("CREATE INDEX IF NOT EXISTS idx_dude_interface_links_local_time ON dude_interface_links (local_device_ip, local_interface_index, collected_at DESC)");
}

async function handleDudeLinkRoutes(req, res) {
  const url = new URL(req.url, "http://localhost");
  if (!url.pathname.startsWith("/api/monitoring/dude/links")) return false;

  if (!authorized(req)) {
    send(res, process.env.DUDE_WEBHOOK_TOKEN ? 401 : 503, { error: "unauthorized" });
    return true;
  }

  try {
    await withDb(async (client) => ensureTable(client));

    if (req.method === "GET") {
      const limit = Math.min(2000, Math.max(1, Number(url.searchParams.get("limit") || 500)));
      const deviceIp = clean(url.searchParams.get("deviceIp"));
      const rows = await withDb(async (client) => {
        const query = deviceIp
          ? "SELECT DISTINCT ON (local_interface_index) * FROM dude_interface_links WHERE local_device_ip = $1::inet ORDER BY local_interface_index, collected_at DESC, id DESC"
          : "SELECT DISTINCT ON (local_device_ip, local_interface_index) * FROM dude_interface_links ORDER BY local_device_ip, local_interface_index, collected_at DESC, id DESC";
        const result = await client.query(query, deviceIp ? [deviceIp] : []);
        return result.rows.slice(0, limit);
      });
      send(res, 200, { links: rows });
      return true;
    }

    if (req.method !== "POST") {
      send(res, 405, { error: "method_not_allowed" });
      return true;
    }

    const payload = JSON.parse(await readBody(req) || "{}");
    const localDeviceName = clean(payload.deviceName || payload.localDeviceName);
    const localDeviceIp = clean(payload.deviceIp || payload.localDeviceIp);
    const protocol = clean(payload.protocol || "lldp").toLowerCase();
    const links = Array.isArray(payload.links) ? payload.links : [];

    if (!localDeviceName || !localDeviceIp || !links.length) {
      send(res, 400, { error: "deviceName, deviceIp e links são obrigatórios" });
      return true;
    }

    const inserted = await withDb(async (client) => {
      await client.query("BEGIN");
      try {
        for (const link of links) {
          await client.query(
            "INSERT INTO dude_interface_links (local_device_name, local_device_ip, local_interface_index, local_interface_name, remote_device_name, remote_device_ip, remote_interface_index, remote_interface_name, protocol, collected_at, raw_payload) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
            [
              localDeviceName,
              localDeviceIp,
              Number(link.localIndex ?? link.index),
              clean(link.localName ?? link.name),
              clean(link.remoteName ?? link.remoteDeviceName) || null,
              clean(link.remoteIp ?? link.remoteDeviceIp) || null,
              link.remoteIndex == null ? null : Number(link.remoteIndex),
              clean(link.remoteInterfaceName ?? link.remotePort) || null,
              clean(link.protocol || protocol) || "lldp",
              link.collectedAt || new Date().toISOString(),
              link
            ]
          );
        }
        await client.query("COMMIT");
        return links.length;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    });

    send(res, 202, { accepted: true, links: inserted });
  } catch (error) {
    send(res, error.message === "payload_too_large" ? 413 : 400, {
      error: error.message === "payload_too_large" ? "payload_too_large" : "invalid_payload"
    });
  }

  return true;
}

module.exports = { handleDudeLinkRoutes };
