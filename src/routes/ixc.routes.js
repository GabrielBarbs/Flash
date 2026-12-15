const { requestIXC } = require("../services/ixc.service");

async function handleIXCRoutes(req, res) {
  if (req.method === "GET" && req.url === "/api/ixc/clientes/resumo") {
    try {
      const response = await requestIXC("cliente", {
        qtype: "cliente.id",
        query: "1",
        oper: ">=",
        page: "1",
        rp: "1",
        sortname: "cliente.id",
        sortorder: "desc"
      });

      res.writeHead(200);
      res.end(JSON.stringify({
        total: Number(response.total || 0)
      }));
    } catch (error) {
      console.error("IXC clientes resumo:", error.message);
      res.writeHead(502);
      res.end(JSON.stringify({ error: "Falha ao consultar IXC" }));
    }

    return true;
  }

  return false;
}

module.exports = { handleIXCRoutes };
