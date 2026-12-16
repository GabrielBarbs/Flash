const { getOfflineHistory } = require("../services/networkMetrics.service");

function send(res, status, body) {
  res.writeHead(status);
  res.end(JSON.stringify(body));
}

async function handleOfflineHistoryRoutes(req, res) {
  const url = new URL(req.url, "http://localhost");

  if (req.method === "GET" && url.pathname === "/api/clientes/offline/historico") {
    try {
      send(res, 200, await getOfflineHistory());
    } catch (error) {
      console.error("Histórico offline:", error.message);
      send(res, 500, { error: "Falha ao consultar histórico de indisponibilidades" });
    }

    return true;
  }

  return false;
}

module.exports = { handleOfflineHistoryRoutes };
