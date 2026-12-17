const { Client } = require("pg");
const { db } = require("../config/env");

let reconnectTimer = null;
let running = false;

async function storeEvent(eventId, eventType, payload) {
  const client = new Client(db);
  try {
    await client.connect();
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
    await client.query(`
      INSERT INTO smartolt_events (webhook_id, event_type, event_timestamp, payload)
      VALUES ($1,$2,$3,$4::jsonb)
      ON CONFLICT (webhook_id) DO NOTHING
    `, [
      `sse:${eventId || require("crypto").createHash("sha256").update(JSON.stringify(payload)).digest("hex")}`,
      eventType || payload?.type || "unknown",
      payload?.timestamp ? new Date(payload.timestamp) : null,
      JSON.stringify(payload)
    ]);
  } finally {
    await client.end().catch(() => {});
  }
}

async function connectStream() {
  if (running) return;
  const baseUrl = String(process.env.SMARTOLT_BASE_URL || "").replace(/\/$/, "");
  const apiKey = String(process.env.SMARTOLT_API_KEY || "").trim();
  if (!baseUrl || !apiKey) return;

  running = true;
  try {
    const ticketResponse = await fetch(`${baseUrl}/api/onu/get_event_stream?events=onu.status_changed,onu.signal_changed,pon.outage_started,pon.outage_ended,olt.outage_started,olt.outage_ended`, {
      headers: { "X-Token": apiKey, Accept: "application/json" }
    });
    const ticket = await ticketResponse.json().catch(() => ({}));
    if (!ticketResponse.ok || ticket.status === false || !ticket.url) {
      throw new Error(ticket.error || `event_stream_ticket_${ticketResponse.status}`);
    }

    const response = await fetch(ticket.url, { headers: { Accept: "text/event-stream" } });
    if (!response.ok || !response.body) throw new Error(`event_stream_${response.status}`);

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let eventId = "";
    let eventType = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || "";

      for (const line of lines) {
        if (line.startsWith("id:")) eventId = line.slice(3).trim();
        else if (line.startsWith("event:")) eventType = line.slice(6).trim();
        else if (line.startsWith("data:")) {
          const raw = line.slice(5).trim();
          if (!raw) continue;
          const payload = JSON.parse(raw);
          if (eventType !== "resync" && eventType !== "expired" && eventType !== "disabled") {
            await storeEvent(eventId, eventType, payload);
          }
          eventId = "";
          eventType = "";
        }
      }
    }
  } catch (error) {
    console.error("SmartOLT event stream:", error.message);
  } finally {
    running = false;
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connectStream, 10000);
    reconnectTimer.unref?.();
  }
}

function startSmartOLTEventStream() {
  connectStream();
}

module.exports = { startSmartOLTEventStream };
