const { checkDatabase } = require("../services/database.service");
const { checkIXC } = require("../services/ixc.service");

async function handleHealthRoutes(req, res) {
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200);
    res.end(JSON.stringify({ status: "ok" }));
    return true;
  }

  if (req.method === "GET" && req.url === "/db-health") {
    try {
      const result = await checkDatabase();

      res.writeHead(200);
      res.end(JSON.stringify({
        status: "connected",
        database: result.database,
        user: result.user
      }));
    } catch (error) {
      console.error("Database health:", error.message);
      res.writeHead(503);
      res.end(JSON.stringify({ status: "error", service: "database" }));
    }

    return true;
  }

  if (req.method === "GET" && req.url === "/ixc-health") {
    try {
      const result = await checkIXC();

      res.writeHead(200);
      res.end(JSON.stringify({
        status: "connected",
        service: "ixc",
        totalClientes: result.totalClientes
      }));
    } catch (error) {
      console.error("IXC health:", error.message);
      res.writeHead(503);
      res.end(JSON.stringify({ status: "error", service: "ixc" }));
    }

    return true;
  }

  return false;
}

module.exports = { handleHealthRoutes };
