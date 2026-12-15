const http = require("http");
const { validateEnv, port } = require("./config/env");
const { handleHealthRoutes } = require("./routes/health.routes");
const { handleIXCRoutes } = require("./routes/ixc.routes");

validateEnv();

const server = http.createServer(async (req, res) => {
  res.setHeader("Content-Type", "application/json; charset=utf-8");

  try {
    if (await handleHealthRoutes(req, res)) return;
    if (await handleIXCRoutes(req, res)) return;

    res.writeHead(404);
    res.end(JSON.stringify({ error: "Not found" }));
  } catch (error) {
    console.error("Unhandled request error:", error);

    if (!res.headersSent) {
      res.writeHead(500);
    }

    res.end(JSON.stringify({ error: "Internal server error" }));
  }
});

server.listen(port, "0.0.0.0", () => {
  console.log(`Flash Dashboard API rodando na porta ${port}`);
});
