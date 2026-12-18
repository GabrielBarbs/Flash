const { URL } = require("url");
const { authUser, listUsers } = require("../services/auth.service");
const {
  listOpenOrders,
  listAssignedOrders,
  assignOrder,
} = require("../services/workOrder.service");

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function manager(req, res) {
  const user = authUser(req);
  if (!user) {
    send(res, 401, { error: "autenticacao_necessaria" });
    return null;
  }
  if (!["desenvolvedor", "gestor"].includes(user.perfil)) {
    send(res, 403, { error: "somente_gestor_ou_desenvolvedor" });
    return null;
  }
  return user;
}

async function handleTechnicalOrderRoutes(req, res) {
  const url = new URL(req.url, "http://localhost");

  if (req.method === "GET" && url.pathname === "/api/tecnico/gestao/ordens-abertas") {
    if (!manager(req, res)) return true;
    try {
      send(res, 200, { ok: true, ordens: await listOpenOrders() });
    } catch (error) {
      console.error("O.S. abertas IXC:", error.message);
      send(res, 502, { error: "falha_ao_consultar_os_abertas" });
    }
    return true;
  }

  if (req.method === "GET" && url.pathname === "/api/tecnico/gestao/tecnicos") {
    if (!manager(req, res)) return true;
    try {
      const perfis = await listUsers();
      send(res, 200, {
        ok: true,
        tecnicos: perfis.filter((item) => item.ativo && item.perfil === "tecnico"),
      });
    } catch (error) {
      send(res, 500, { error: "falha_ao_listar_tecnicos" });
    }
    return true;
  }

  const assignMatch = url.pathname.match(/^\/api\/tecnico\/gestao\/ordens\/([^/]+)\/atribuir$/);
  if (req.method === "POST" && assignMatch) {
    const user = manager(req, res);
    if (!user) return true;

    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", async () => {
      try {
        const payload = JSON.parse(body || "{}");
        const profiles = await listUsers();
        const technician = profiles.find((item) => item.ativo && item.pontoId === String(payload.tecnicoId));
        if (!technician || technician.perfil !== "tecnico") {
          send(res, 400, { error: "tecnico_nao_encontrado" });
          return;
        }
        const order = await assignOrder(assignMatch[1], technician, user.pontoId);
        if (!order) {
          send(res, 404, { error: "os_nao_encontrada" });
          return;
        }
        send(res, 200, { ok: true, ordem: order });
      } catch (error) {
        send(res, 400, { error: "payload_invalido" });
      }
    });
    return true;
  }

  if (req.method === "GET" && url.pathname === "/api/tecnico/minhas-ordens") {
    const user = authUser(req);
    if (!user) {
      send(res, 401, { error: "autenticacao_necessaria" });
      return true;
    }
    try {
      send(res, 200, { ok: true, ordens: await listAssignedOrders(user.pontoId) });
    } catch (error) {
      send(res, 500, { error: "falha_ao_consultar_ordens" });
    }
    return true;
  }

  return false;
}

module.exports = { handleTechnicalOrderRoutes };
