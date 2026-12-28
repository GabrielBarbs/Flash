const { collectSmartOLTCorrelation, getCorrelationIncidents } = require("../services/smartoltCorrelation.service");

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function clean(value) {
  return value == null ? "" : String(value).trim();
}

function authorized(req) {
  const expected = clean(process.env.DUDE_WEBHOOK_TOKEN);
  const received = clean(req.headers["x-dude-token"] || req.headers.authorization?.replace(/^Bearer\s+/i, ""));
  if (expected && received === expected) return true;
  const host = clean(req.headers.host);
  const origin = clean(req.headers.origin);
  const referer = clean(req.headers.referer);
  const sameOrigin = (origin && new URL(origin).host === host)
    || (referer && new URL(referer).host === host)
    || req.headers["sec-fetch-site"] === "same-origin";
  return Boolean(sameOrigin);
}

async function handleSmartOLTCorrelationRoutes(req, res) {
  const url = new URL(req.url, "http://localhost");
  const isRead = url.pathname === "/api/integrations/smartolt/correlation";
  const isCollect = url.pathname === "/api/integrations/smartolt/correlation/collect";
  if (!isRead && !isCollect) return false;
  if (!authorized(req)) {
    send(res, process.env.DUDE_WEBHOOK_TOKEN ? 401 : 503, { error: "unauthorized" });
    return true;
  }
  try {
    if (req.method === "GET" && isRead) {
      send(res, 200, await getCorrelationIncidents());
      return true;
    }
    if (req.method === "POST" && isCollect) {
      send(res, 200, await collectSmartOLTCorrelation());
      return true;
    }
    send(res, 405, { error: "method_not_allowed" });
  } catch (error) {
    send(res, 500, { error: "smartolt_correlation_failed", detail: error.message });
  }
  return true;
}

module.exports = { handleSmartOLTCorrelationRoutes };
