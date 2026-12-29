const http = require("http");
const fs = require("fs");
const path = require("path");
const { validateEnv, port } = require("./config/env");
const { handleHealthRoutes } = require("./routes/health.routes");
const { handleIXCRoutes } = require("./routes/ixc.routes");
const { handleDudeRoutes } = require("./routes/dude.routes");
const { handleDudeMetricsRoutes } = require("./routes/dudeMetrics.routes");
const { handleDudeInterfaceRoutes } = require("./routes/dudeInterface.routes");
const { handleDudeLinkRoutes } = require("./routes/dudeLink.routes");
const { handleSmartOLTRoutes } = require("./routes/smartolt.routes");
const { handleSmartOLTMappingRoutes } = require("./routes/smartoltMapping.routes");
const { handleSmartOLTEventRoutes } = require("./routes/smartoltEvents.routes");
const { handleSmartOLTCorrelationRoutes } = require("./routes/smartoltCorrelation.routes");
const { handlePonTopologyRoutes } = require("./routes/ponTopology.routes");
const { handleFiberdocsRoutes } = require("./routes/fiberdocs.routes");
const { handleOfflineHistoryRoutes } = require("./routes/offlineHistory.routes");
const { handleFinanceRoutes } = require("./routes/finance.routes");
const { handleSpeedTestRoutes } = require("./routes/speedTest.routes");
const { handleAuthRoutes } = require("./routes/auth.routes");
const { handleCommercialRoutes } = require("./routes/commercial.routes");
const { handleTechnicalOrderRoutes } = require("./routes/technicalOrder.routes");
const { handleCustomerRequestRoutes } = require("./routes/customerRequest.routes");
const { handleCustomerChatRoutes } = require("./routes/customerChat.routes");
const { handleInstallationRoutes } = require("./routes/installation.routes");
const { ensureInstallationSchema } = require("./services/installation.service");
const { ensureAuthSchema } = require("./services/auth.service");
const { ensureCommercialSchema } = require("./services/commercial.service");
const { ensureWorkOrderSchema } = require("./services/workOrder.service");
const { ensureCustomerRequestSchema } = require("./services/customerRequest.service");
const { startOfflineMonitor } = require("./services/offlineMonitor.service");
const { processRadacctIncremental } = require("./services/radacctMonitor.service");
const { backfillOfflineCauses } = require("./services/networkMetrics.service");
const { startSmartOLTEventStream } = require("./services/smartoltEventStream.service");
const { startSmartOLTCorrelation } = require("./services/smartoltCorrelation.service");

validateEnv();

const publicDir = path.join(__dirname, "..", "public");
const allowedOrigins = (process.env.CORS_ORIGINS || "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

function applyCors(req, res) {
  const origin = req.headers.origin;
  if (!origin || allowedOrigins.length === 0) return;
  if (allowedOrigins.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept, X-Dude-Token, Authorization");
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
    if (await handleAuthRoutes(req, res)) return;
    if (await handleCommercialRoutes(req, res)) return;
    if (await handleTechnicalOrderRoutes(req, res)) return;
    if (await handleCustomerRequestRoutes(req, res)) return;
    if (await handleCustomerChatRoutes(req, res)) return;
    if (await handleDudeRoutes(req, res)) return;
    if (await handleDudeMetricsRoutes(req, res)) return;
    if (await handleDudeInterfaceRoutes(req, res)) return;
    if (await handleDudeLinkRoutes(req, res)) return;
    if (await handleSmartOLTRoutes(req, res)) return;
    if (await handleSmartOLTMappingRoutes(req, res)) return;
    if (await handleSmartOLTEventRoutes(req, res)) return;
    if (await handleSmartOLTCorrelationRoutes(req, res)) return;
    if (await handlePonTopologyRoutes(req, res)) return;
    if (await handleFiberdocsRoutes(req, res)) return;
    if (await handleIXCRoutes(req, res)) return;
    if (await handleOfflineHistoryRoutes(req, res)) return;
    if (await handleFinanceRoutes(req, res)) return;
    if (await handleSpeedTestRoutes(req, res)) return;
    if (await handleInstallationRoutes(req, res)) return;

    res.writeHead(404);
    res.end(JSON.stringify({ error: "Not found" }));
  } catch (error) {
    console.error("Unhandled request error:", error);
    if (!res.headersSent) res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "Internal server error" }));
  }
});

server.listen(port, "0.0.0.0", async () => {
  console.log(`Flash Dashboard rodando na porta ${port}`);
  try {
    await ensureInstallationSchema();
    console.log("Schema de ordens de instalação verificado");
    await ensureAuthSchema();
    console.log("Schema de usuários técnicos verificado");
    await ensureCommercialSchema();
    console.log("Schema do Comercial verificado");
    await ensureWorkOrderSchema();
    console.log("Schema de ordens técnicas verificado");
    await ensureCustomerRequestSchema();
    console.log("Schema de solicitações de clientes verificado");
  } catch (error) {
    console.error("Schema de ordens de instalação:", error.message);
  }
  startOfflineMonitor();
  startSmartOLTEventStream();
  startSmartOLTCorrelation();

  const runRadacct = async () => {
    try {
      const result = await processRadacctIncremental();
      console.log(`Radacct monitor: ${result.processed || 0} sessao(oes), ${result.gaps || 0} queda(s), checkpoint ${result.checkpoint || 0}`);
    } catch (error) {
      console.error("Radacct monitor:", error.message);
    }
  };

  runRadacct();
  const radacctTimer = setInterval(runRadacct, 30000);
  radacctTimer.unref?.();

  // Eventos antigos foram coletados pelo polling e podem não ter a causa do
  // IXC salva. Fazemos uma reconciliação pequena em segundo plano, sem travar
  // o servidor nem sobrecarregar o IXC.
  const runOfflineCauseBackfill = async () => {
    try {
      const result = await backfillOfflineCauses(5000);
      if (!result?.skipped) {
        console.log(`Backfill de causas IXC: ${result?.updated || 0} atualizado(s)`);
      }
    } catch (error) {
      console.error("Backfill de causas IXC:", error.message);
    }
  };

  runOfflineCauseBackfill();
  const offlineCauseTimer = setInterval(runOfflineCauseBackfill, 3 * 60 * 1000);
  offlineCauseTimer.unref?.();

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
