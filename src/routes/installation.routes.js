const { URL } = require("url");
const {
  createInstallationOrder,
  listInstallationOrders,
  getInstallationOrder,
  updateInstallationOrder
} = require("../services/installation.service");
const { authUser } = require("../services/auth.service");

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    let size = 0;
    const maxSize = 1024 * 1024;

    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxSize) {
        reject(new Error("payload_too_large"));
        req.destroy();
        return;
      }
      body += chunk;
    });

    req.on("end", () => {
      if (!body.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error("invalid_json"));
      }
    });

    req.on("error", reject);
  });
}

function orderIdFromPath(pathname) {
  const match = pathname.match(/^\/api\/tecnico\/ordens\/(\d+)$/);
  return match ? match[1] : null;
}

async function handleInstallationRoutes(req, res) {
  const url = new URL(req.url, "http://localhost");
  const basePath = "/api/tecnico/ordens";
  if (url.pathname !== basePath && !orderIdFromPath(url.pathname)) return false;

  if (!authUser(req)) {
    send(res, 401, { error: "autenticacao_necessaria" });
    return true;
  }

  if (req.method === "GET" && url.pathname === basePath) {
    try {
      send(res, 200, {
        ok: true,
        ordens: await listInstallationOrders(url.searchParams.get("limit"))
      });
    } catch (error) {
      console.error("Listagem de ordens:", error.message);
      send(res, 500, { error: "Falha ao consultar histórico de ordens" });
    }
    return true;
  }

  if (req.method === "POST" && url.pathname === basePath) {
    try {
      const body = await readJsonBody(req);
      const order = await createInstallationOrder(body);
      send(res, 201, { ok: true, ordem: order });
    } catch (error) {
      console.error("Criação de ordem:", error.message);
      const status = error.message === "invalid_json" ? 400 : error.message === "payload_too_large" ? 413 : 500;
      send(res, status, { error: status === 400 ? "JSON inválido" : status === 413 ? "Payload muito grande" : "Falha ao criar ordem" });
    }
    return true;
  }

  const id = orderIdFromPath(url.pathname);
  if (!id) {
    send(res, 405, { error: "Método não permitido" });
    return true;
  }

  if (req.method === "GET") {
    try {
      const order = await getInstallationOrder(id);
      if (!order) {
        send(res, 404, { error: "Ordem não encontrada" });
        return true;
      }
      send(res, 200, { ok: true, ordem: order });
    } catch (error) {
      console.error("Detalhe de ordem:", error.message);
      send(res, 500, { error: "Falha ao consultar ordem" });
    }
    return true;
  }

  if (req.method === "PATCH") {
    try {
      const body = await readJsonBody(req);
      const order = await updateInstallationOrder(id, body);
      if (!order) {
        send(res, 404, { error: "Ordem não encontrada" });
        return true;
      }
      send(res, 200, { ok: true, ordem: order });
    } catch (error) {
      console.error("Atualização de ordem:", error.message);
      const status = error.message === "invalid_json" ? 400 : error.message === "payload_too_large" ? 413 : 500;
      send(res, status, { error: status === 400 ? "JSON inválido" : status === 413 ? "Payload muito grande" : "Falha ao atualizar ordem" });
    }
    return true;
  }

  send(res, 405, { error: "Método não permitido" });
  return true;
}

module.exports = { handleInstallationRoutes };
