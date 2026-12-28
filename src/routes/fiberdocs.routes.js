const {
  importKml,
  getLatestTopology,
  getTopologyQuality
} = require("../services/fiberdocsTopology.service");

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

function readBody(req, maxBytes = 25 * 1024 * 1024) {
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

async function handleFiberdocsRoutes(req, res) {
  const url = new URL(req.url, "http://localhost");
  const isImport = url.pathname === "/api/integrations/fiberdocs/import-kml";
  const isQuality = url.pathname === "/api/integrations/fiberdocs/quality";
  const isTopology = url.pathname === "/api/integrations/fiberdocs/topology";
  if (!isImport && !isQuality && !isTopology) return false;

  if (!authorized(req)) {
    send(res, process.env.DUDE_WEBHOOK_TOKEN ? 401 : 503, { error: "unauthorized" });
    return true;
  }

  try {
    if (req.method === "GET" && isQuality) {
      send(res, 200, await getTopologyQuality());
      return true;
    }

    if (req.method === "GET" && isTopology) {
      send(res, 200, await getLatestTopology());
      return true;
    }

    if (req.method !== "POST" || !isImport) {
      send(res, 405, { error: "method_not_allowed" });
      return true;
    }

    const kml = await readBody(req);
    if (!/<Placemark\b/i.test(kml)) {
      send(res, 400, { error: "invalid_kml" });
      return true;
    }

    const result = await importKml({
      kml,
      fileName: clean(url.searchParams.get("fileName")) || "fiberdocs.kml",
      projectName: clean(url.searchParams.get("project")),
      toleranceMeters: Number(url.searchParams.get("toleranceMeters") || 80)
    });
    send(res, 201, { ok: true, ...result });
  } catch (error) {
    console.error("FiberDocs topology:", error.message);
    send(res, error.message === "payload_too_large" ? 413 : 400, {
      error: error.message === "payload_too_large" ? "payload_too_large" : "fiberdocs_import_failed",
      detail: error.message
    });
  }
  return true;
}

module.exports = { handleFiberdocsRoutes };
