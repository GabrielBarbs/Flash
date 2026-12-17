const crypto = require("crypto");
const { Client } = require("pg");
const { db } = require("../config/env");

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function readBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let body = "";
    let size = 0;
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      size += Buffer.byteLength(chunk);
      if (size > maxBytes) {
        reject(new Error("payload_too_large"));
        req.destroy();
        return;
      }
      body += chunk;
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

function verifySignature(req, rawBody) {
  const secret = String(process.env.SMARTOLT_WEBHOOK_SECRET || "").trim();
  if (!secret) return false;
  const webhookId = String(req.headers["webhook-id"] || "");
  const timestamp = String(req.headers["webhook-timestamp"] || "");
  const signature = String(req.headers["webhook-signature"] || "");
  if (!webhookId || !timestamp || !signature) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const signed = `${webhookId}.${timestamp}.${rawBody}`;
  const expected = `v1,${crypto.createHmac("sha256", key).update(signed).digest("base64")}`;
  return signature.split(" ").some((value) => value === expected || value === `v1,${expected.replace(/^v1,/, "")}`);
}

function authorizedRead(req) {
  const expected = String(process.env.DUDE_WEBHOOK_TOKEN || "").trim();
  const received = String(req.headers["x-dude-token"] || "").trim();
  if (expected && received === expected) return true;
  const host = String(req.headers.host || "").trim();
  const origin = String(req.headers.origin || "").trim();
  const referer = String(req.headers.referer || "").trim();
  const sameOrigin = (origin && new URL(origin).host === host)
    || (referer && new URL(referer).host === host)
    || req.headers["sec-fetch-site"] === "same-origin";
  return Boolean(sameOrigin);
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

async function handleSmartOLTEventRoutes(req, res) {
  const url = new URL(req.url, "http://localhost");
  const isWebhook = url.pathname === "/api/integrations/smartolt/webhook";
  const isEvents = url.pathname === "/api/integrations/smartolt/events";
  if (!isWebhook && !isEvents) return false;

  if (isEvents) {
    if (!authorizedRead(req)) {
      send(res, process.env.DUDE_WEBHOOK_TOKEN ? 401 : 503, { error: "unauthorized" });
      return true;
    }
    try {
      const rows = await withDb(async (client) => {
        await client.query(`
          CREATE TABLE IF NOT EXISTS smartolt_events (
            id BIGSERIAL PRIMARY KEY,
            webhook_id TEXT UNIQUE,
            event_type TEXT NOT NULL,
            event_timestamp TIMESTAMPTZ,
            payload JSONB NOT NULL,
            received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `);
        const result = await client.query(`
          SELECT id, webhook_id, event_type, event_timestamp, payload, received_at
          FROM smartolt_events
          ORDER BY received_at DESC
          LIMIT $1
        `, [Math.min(500, Math.max(1, Number(url.searchParams.get("limit") || 100)))]);
        return result.rows;
      });
      send(res, 200, { ok: true, events: rows });
    } catch (error) {
      send(res, 502, { error: "smartolt_events_read_failed", detail: error.message });
    }
    return true;
  }

  if (req.method !== "POST") {
    send(res, 405, { error: "method_not_allowed" });
    return true;
  }

  try {
    const rawBody = await readBody(req);
    if (!verifySignature(req, rawBody)) {
      send(res, process.env.SMARTOLT_WEBHOOK_SECRET ? 401 : 503, { error: "invalid_webhook_signature" });
      return true;
    }

    const body = JSON.parse(rawBody || "{}");
    const webhookId = String(req.headers["webhook-id"] || body.id || crypto.createHash("sha256").update(rawBody).digest("hex"));
    const eventType = String(body.type || body.event || "unknown");
    const timestamp = body.timestamp ? new Date(body.timestamp) : null;

    const inserted = await withDb(async (client) => {
      await client.query(`
        CREATE TABLE IF NOT EXISTS smartolt_events (
          id BIGSERIAL PRIMARY KEY,
          webhook_id TEXT UNIQUE,
          event_type TEXT NOT NULL,
          event_timestamp TIMESTAMPTZ,
          payload JSONB NOT NULL,
          received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      const result = await client.query(`
        INSERT INTO smartolt_events (webhook_id, event_type, event_timestamp, payload)
        VALUES ($1,$2,$3,$4::jsonb)
        ON CONFLICT (webhook_id) DO NOTHING
        RETURNING id
      `, [webhookId, eventType, Number.isNaN(timestamp?.getTime?.()) ? null : timestamp, rawBody]);
      return result.rowCount > 0;
    });

    send(res, 200, { accepted: true, duplicate: !inserted, webhookId, eventType });
  } catch (error) {
    send(res, error.message === "payload_too_large" ? 413 : 400, { error: error.message });
  }
  return true;
}

module.exports = { handleSmartOLTEventRoutes };
