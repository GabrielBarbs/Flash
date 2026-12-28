const {
  listPonTopologyLinks,
  savePonTopologyLink,
  tracePonTopology
} = require("../services/ponTopology.service");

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

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      body += chunk;
      if (Buffer.byteLength(body) > 1024 * 1024) reject(new Error("payload_too_large"));
    });
    req.on("end", () => {
      try { resolve(body ? JSON.parse(body) : {}); } catch { reject(new Error("invalid_json")); }
    });
    req.on("error", reject);
  });
}

async function handlePonTopologyRoutes(req, res) {
  const url = new URL(req.url, "http://localhost");
  const isLinks = url.pathname === "/api/integrations/fiberdocs/pon-links";
  const isTrace = url.pathname === "/api/integrations/fiberdocs/pon-trace";
  if (!isLinks && !isTrace) return false;
  if (!authorized(req)) {
    send(res, process.env.DUDE_WEBHOOK_TOKEN ? 401 : 503, { error: "unauthorized" });
    return true;
  }
  try {
    if (req.method === "GET" && isLinks) {
      send(res, 200, await listPonTopologyLinks());
      return true;
    }
    if (req.method === "POST" && isLinks) {
      send(res, 201, await savePonTopologyLink(await readJson(req)));
      return true;
    }
    if (req.method === "GET" && isTrace) {
      send(res, 200, await tracePonTopology({
        oltId: url.searchParams.get("oltId"),
        board: url.searchParams.get("board"),
        ponPort: url.searchParams.get("ponPort") || url.searchParams.get("port")
      }));
      return true;
    }
    send(res, 405, { error: "method_not_allowed" });
  } catch (error) {
    const status = ["invalid_json", "payload_too_large", "oltId_board_ponPort_required", "oltId_board_ponPort_nodeId_required"].includes(error.message) ? 400 : 500;
    send(res, status, { error: "pon_topology_failed", detail: error.message });
  }
  return true;
}

module.exports = { handlePonTopologyRoutes };
