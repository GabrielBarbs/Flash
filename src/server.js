const http = require("http");
const fs = require("fs");
const path = require("path");
const { validateEnv, port } = require("./config/env");
const { handleHealthRoutes } = require("./routes/health.routes");
const { handleIXCRoutes } = require("./routes/ixc.routes");
const { handleDudeRoutes } = require("./routes/dude.routes");
const { handleDudeMetricsRoutes } = require("./routes/dudeMetrics.routes");
const { handleDudeInterfaceRoutes } = require("./routes/dudeInterface.routes");
const { handleSmartOLTRoutes } = require("./routes/smartolt.routes");
const { handleSmartOLTMappingRoutes } = require("./routes/smartoltMapping.routes");
const { handleSmartOLTEventRoutes } = require("./routes/smartoltEvents.routes");
const { handleOfflineHistoryRoutes } = require("./routes/offlineHistory.routes");
const { startOfflineMonitor } = require("./services/offlineMonitor.service");
const { processRadacctIncremental } = require("./services/radacctMonitor.service");
const { startSmartOLTEventStream } = require("./services/smartoltEventStream.service");

validateEnv();

const publicDir = path.join(__dirname, "..", "public");
const allowedOrigins = (process.env.CORS_ORIGINS || "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

function applyCors(req, res) {
  const origin = req.headers.origin;

  if (!origin || allowedOrigins.length === 0) {
    return;
  }

  if (allowedOrigins.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept, X-Dude-Token");
  }
}

function serveStatic(req, res) {
  const url = new URL(req.url, "http://localhost");
  const files = {
    "/": ["index.html", "text/html; charset=utf-8"],
    "/index.html": ["index.html", "text/html; charset=utf-8"],
    "/styles.css": ["styles.css", "text/css; charset=utf-8"],
    "/app.js": ["app.js", "application/javascript; charset=utf-8"]
  };

  let fileName = files[url.pathname]?.[0] || null;
  let contentType = files[url.pathname]?.[1] || null;

  if (!fileName && url.pathname.startsWith("/assets/") && !url.pathname.includes("..")) {
    fileName = url.pathname.slice(1);
    const extension = path.extname(fileName).toLowerCase();
    contentType = {
      ".js": "application/javascript; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".svg": "image/svg+xml",
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".webp": "image/webp",
      ".woff": "font/woff",
      ".woff2": "font/woff2"
    }[extension] || "application/octet-stream";
  }

  if (!fileName) return false;

  const filePath = path.join(publicDir, fileName);

  try {
    const content = fs.readFileSync(filePath);
    res.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": fileName.startsWith("assets/") ? "public, max-age=31536000, immutable" : "no-store"
    });
    res.end(content);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Arquivo não encontrado");
  }

  return true;
}onst http = require("http");
const fs = require("fs");
const path = require("path");
const { validateEnv, port } = require("./config/env");
const { handleHealthRoutes } = require("./routes/health.routes");
const { handleIXCRoutes } = require("./routes/ixc.routes");
const { handleDudeRoutes } = require("./routes/dude.routes");
const { handleDudeMetricsRoutes } = require("./routes/dudeMetrics.routes");
const { handleDudeInterfaceRoutes } = require("./routes/dudeInterface.routes");
const { handleSmartOLTRoutes } = require("./routes/smartolt.routes");
const { handleSmartOLTMappingRoutes } = require("./routes/smartoltMapping.routes");
const { handleSmartOLTEventRoutes } = require("./routes/smartoltEvents.routes");
const { handleOfflineHistoryRoutes } = require("./routes/offlineHistory.routes");
const { startOfflineMonitor } = require("./services/offlineMonitor.service");
const { processRadacctIncremental } = require("./services/radacctMonitor.service");
const { startSmartOLTEventStream } = require("./services/smartoltEventStream.service");

validateEnv();

const publicDir = path.join(__dirname, "..", "public");
const allowedOrigins = (process.env.CORS_ORIGINS || "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

function applyCors(req, res) {
  const origin = req.headers.origin;

  if (!origin || allowedOrigins.length === 0) {
    return;
  }

  if (allowedOrigins.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept, X-Dude-Token");
  }
}

function serveStatic(req, res) {
  const url = new URL(req.url, "http://localhost");
  const files = {
    "/": ["index.html", "text/html; charset=utf-8"],
    "/index.html": ["index.html", "text/html; charset=utf-8"],
    "/styles.css": ["styles.css", "text/css; charset=utf-8"],
    "/app.js": ["app.js", "application/javascript; charset=utf-8"]
  };

  const target = files[url.pathname];
  if (!target) return false;

  const [fileName, contentType] = target;
  const filePath = path.join(publicDir, fileName);

  try {
    const fileContent = fs.readFileSync(filePath);
    res.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": "no-store"
    });
    res.end(fileContent);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Arquivo não encontrado");
  }

  return true;
}

const server = http.createServer(async (req, res) => {
  try {
    applyCors(req, res);

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    if (serveStatic(req, res)) return;

    res.setHeader("Content-Type", "application/json; charset=utf-8");

    if (await handleHealthRoutes(req, res)) return;
    if (await handleDudeRoutes(req, res)) return;
    if (await handleDudeMetricsRoutes(req, res)) return;
    if (await handleDudeInterfaceRoutes(req, res)) return;
    if (await handleSmartOLTRoutes(req, res)) return;
    if (await handleSmartOLTMappingRoutes(req, res)) return;
    if (await handleSmartOLTEventRoutes(req, res)) return;
    if (await handleIXCRoutes(req, res)) return;
    if (await handleOfflineHistoryRoutes(req, res)) return;

    res.writeHead(404);
    res.end(JSON.stringify({ error: "Not found" }));
  } catch (error) {
    console.error("Unhandled request error:", error);

    if (!res.headersSent) {
      res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
    }

    res.end(JSON.stringify({ error: "Internal server error" }));
  }
});

server.listen(port, "0.0.0.0", () => {
  console.log(`Flash Dashboard rodando na porta ${port}`);
  startOfflineMonitor();
  startSmartOLTEventStream();

  const runRadacct = async () => {
    try {
      const result = await processRadacctIncremental();
      console.log(
        `Radacct monitor: ${result.processed || 0} sessao(oes), ${result.gaps || 0} queda(s), checkpoint ${result.checkpoint || 0}`
      );
    } catch (error) {
      console.error("Radacct monitor:", error.message);
    }
  };

  runRadacct();
  const radacctTimer = setInterval(runRadacct, 30000);
  radacctTimer.unref?.();

  const runSmartOLTSync = async () => {
    const token = String(process.env.DUDE_WEBHOOK_TOKEN || "").trim();
    if (!token) return;
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/integrations/smartolt/sync`, { headers: { "X-Dude-Token": token } });
      const result = await response.json().catch(() => ({}));
      console.log(`SmartOLT sync: ${result.matched || 0} associado(s), ${result.unmatched || 0} sem vínculo`);
    } catch (error) {
      console.error("SmartOLT sync:", error.message);
    }
  };

  runSmartOLTSync();
  const smartoltTimer = setInterval(runSmartOLTSync, 300000);
  smartoltTimer.unref?.();
});
