let healthCache = { at: 0, body: null };
const { URL } = require("url");

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function authorized(req) {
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

async function handleSmartOLTRoutes(req, res) {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname !== "/api/integrations/smartolt/test" && url.pathname !== "/api/integrations/smartolt/statuses/test" && url.pathname !== "/api/integrations/smartolt/health") return false;

  if (!authorized(req)) {
    send(res, process.env.DUDE_WEBHOOK_TOKEN ? 401 : 503, { error: "unauthorized" });
    return true;
  }

  const baseUrl = String(process.env.SMARTOLT_BASE_URL || "").replace(/\/$/, "");
  const apiKey = String(process.env.SMARTOLT_API_KEY || "").trim();

  if (!baseUrl || !apiKey) {
    send(res, 503, { error: "smartolt_not_configured" });
    return true;
  }

  try {
    if (url.pathname === "/api/integrations/smartolt/health") {
      if (healthCache.body && Date.now() - healthCache.at < 120000) {
        send(res, 200, healthCache.body);
        return true;
      }
      const oltsResponse = await fetch(`${baseUrl}/api/system/get_olts`, { headers: { "X-Token": apiKey, Accept: "application/json" } });
      const oltsBody = await oltsResponse.json().catch(() => ({}));
      const olts = Array.isArray(oltsBody.response) ? oltsBody.response : Array.isArray(oltsBody.olts) ? oltsBody.olts : [];
      const ponResults = await Promise.all(olts.map(async (olt) => {
        const id = olt.id || olt.olt_id;
        const name = olt.name || olt.olt_name || `OLT ${id || "?"}`;
        try {
          const response = await fetch(`${baseUrl}/api/system/get_olt_pon_ports_details/${encodeURIComponent(id)}`, { headers: { "X-Token": apiKey, Accept: "application/json" } });
          const body = await response.json().catch(() => ({}));
          const pons = Array.isArray(body.response) ? body.response : Array.isArray(body.pons) ? body.pons : [];
          const down = pons.filter((pon) => !String(pon.status || pon.operational_status || "").toLowerCase().includes("up")).length;
          return { id, name, status: down ? "alerta" : "saudavel", totalPons: pons.length, downPons: down, pons };
        } catch (error) {
          return { id, name, status: "indisponivel", totalPons: 0, downPons: 0, pons: [], error: error.message };
        }
      }));
      const body = { ok: true, olts: ponResults, summary: { totalOlts: ponResults.length, healthyOlts: ponResults.filter((item) => item.status === "saudavel").length, alertOlts: ponResults.filter((item) => item.status === "alerta").length, unavailableOlts: ponResults.filter((item) => item.status === "indisponivel").length }, collectedAt: new Date().toISOString() };
      healthCache = { at: Date.now(), body };
      send(res, 200, body);
      return true;
    }

    if (url.pathname === "/api/integrations/smartolt/statuses/test") {
      const response = await fetch(`${baseUrl}/api/onu/get_onus_statuses`, {
        headers: { "X-Token": apiKey, Accept: "application/json" }
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || body.status === false) {
        send(res, 502, { error: "smartolt_api_error", statusCode: response.status, detail: body.error || null });
        return true;
      }
      const onus = Array.isArray(body.response) ? body.response : Array.isArray(body.onus) ? body.onus : [];
      const counts = onus.reduce((acc, onu) => {
        const status = String(onu.status || "Unknown");
        acc[status] = (acc[status] || 0) + 1;
        return acc;
      }, {});
      const summarize = (onu) => ({ uniqueExternalId: onu.unique_external_id || null, serial: onu.sn || null, name: onu.name || null, status: onu.status || "Unknown", oltId: onu.olt_id || null, board: onu.board || null, port: onu.port || null, onu: onu.onu || null });
      send(res, 200, { ok: true, provider: "smartolt", onus: onus.length, counts, sample: onus.slice(0, 5).map(summarize), problems: onus.filter((onu) => String(onu.status || "").toLowerCase() !== "online").map(summarize) });
      return true;
    }

    const response = await fetch(`${baseUrl}/api/system/get_olts`, {
      headers: { "X-Token": apiKey, Accept: "application/json" }
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.status === false) {
      send(res, 502, { error: "smartolt_api_error", statusCode: response.status, detail: body.error || null });
      return true;
    }

    const olts = Array.isArray(body.response) ? body.response : Array.isArray(body.olts) ? body.olts : [];
    send(res, 200, {
      ok: true,
      provider: "smartolt",
      baseUrl,
      olts: olts.length,
      sample: olts.slice(0, 3).map((olt) => ({
        id: olt.id || olt.olt_id || null,
        name: olt.name || olt.olt_name || null,
        ip: olt.ip || olt.olt_ip || null
      }))
    });
  } catch (error) {
    send(res, 502, { error: "smartolt_connection_error", detail: error.message });
  }

  return true;
}

module.exports = { handleSmartOLTRoutes };
