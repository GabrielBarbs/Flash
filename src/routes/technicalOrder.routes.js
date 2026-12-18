const { URL } = require("url");
const { authUser, listUsers } = require("../services/auth.service");
const {
  listOpenOrders,
  listAssignedOrders,
  assignOrder,
  getOrderExecution,
  startOrderExecution,
  saveOrderStage,
  finishOrderExecution,
  createTestOrder,
  deleteTestOrder,
  validateOrderSignal,
} = require("../services/workOrder.service");

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}


function readJsonBody(req, maxSize = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let body = "";
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxSize) {
        reject(new Error("payload_muito_grande"));
        req.destroy();
        return;
      }
      body += chunk;
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(body || "{}"));
      } catch {
        reject(new Error("payload_invalido"));
      }
    });
    req.on("error", reject);
  });
}

function technician(req, res) {
  const user = authUser(req);
  if (!user) {
    send(res, 401, { error: "autenticacao_necessaria" });
    return null;
  }
  return user;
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


  const executionMatch = url.pathname.match(/^\/api\/tecnico\/ordens\/([^/]+)\/execucao$/);
  if (req.method === "GET" && executionMatch) {
    const user = technician(req, res);
    if (!user) return true;
    try {
      const execution = await getOrderExecution(executionMatch[1]);
      if (!execution) {
        send(res, 404, { error: "os_nao_encontrada" });
        return true;
      }
      const allowed = ["desenvolvedor", "gestor"].includes(user.perfil)
        || execution.ordem.tecnicoId === user.pontoId;
      if (!allowed) {
        send(res, 403, { error: "os_nao_atribuida_ao_usuario" });
        return true;
      }
      send(res, 200, { ok: true, ...execution });
    } catch (error) {
      console.error("Execução da O.S.:", error.message);
      send(res, 500, { error: "falha_ao_consultar_execucao" });
    }
    return true;
  }

  const signalValidationMatch = url.pathname.match(/^\/api\/tecnico\/ordens\/([^/]+)\/validacao-sinal$/);
  if (req.method === "GET" && signalValidationMatch) {
    const user = manager(req, res);
    if (!user) return true;
    try {
      send(res, 200, await validateOrderSignal(signalValidationMatch[1]));
    } catch (error) {
      console.error("Validação de sinal da O.S.:", error.message);
      send(res, 500, { error: error.code || "falha_ao_validar_sinal" });
    }
    return true;
  }

  const startMatch = url.pathname.match(/^\/api\/tecnico\/ordens\/([^/]+)\/iniciar$/);
  if (req.method === "POST" && startMatch) {
    const user = technician(req, res);
    if (!user) return true;
    try {
      const ordem = await startOrderExecution(startMatch[1], user.pontoId);
      send(res, 200, { ok: true, ordem });
    } catch (error) {
      const status = error.code === "ordem_nao_atribuida" ? 403 : 500;
      send(res, status, { error: error.code || "falha_ao_iniciar_os" });
    }
    return true;
  }

  const stageMatch = url.pathname.match(/^\/api\/tecnico\/ordens\/([^/]+)\/etapas\/(\d+)$/);
  if (req.method === "POST" && stageMatch) {
    const user = technician(req, res);
    if (!user) return true;
    try {
      const payload = await readJsonBody(req);
      const result = await saveOrderStage(stageMatch[1], user.pontoId, stageMatch[2], payload);
      send(res, 200, { ok: true, ...result });
    } catch (error) {
      const status = ["ordem_nao_atribuida"].includes(error.code) ? 403 : ["etapa_invalida", "foto_obrigatoria", "wifi_dados_obrigatorios", "payload_invalido"].includes(error.code) ? 400 : error.code === "payload_muito_grande" ? 413 : 500;
      send(res, status, { error: error.code || "falha_ao_salvar_etapa" });
    }
    return true;
  }

  const finishMatch = url.pathname.match(/^\/api\/tecnico\/ordens\/([^/]+)\/finalizar$/);
  if (req.method === "POST" && finishMatch) {
    const user = technician(req, res);
    if (!user) return true;
    try {
      const ordem = await finishOrderExecution(finishMatch[1], user.pontoId);
      send(res, 200, { ok: true, ordem });
    } catch (error) {
      const status = error.code === "ordem_nao_atribuida" ? 403 : error.code === "etapas_incompletas" ? 400 : 500;
      send(res, status, { error: error.code || "falha_ao_finalizar_os", missing: error.missing || [] });
    }
    return true;
  }


  if (req.method === "POST" && url.pathname === "/api/tecnico/gestao/ordens-teste") {
    const user = manager(req, res);
    if (!user) return true;
    if (user.perfil !== "desenvolvedor") {
      send(res, 403, { error: "somente_desenvolvedor" });
      return true;
    }
    try {
      send(res, 201, { ok: true, ordem: await createTestOrder() });
    } catch (error) {
      console.error("Criação de O.S. de teste:", error.message);
      send(res, 500, { error: "falha_ao_criar_os_teste" });
    }
    return true;
  }

  const deleteTestMatch = url.pathname.match(/^\/api\/tecnico\/gestao\/ordens-teste\/([^/]+)$/);
  if (req.method === "DELETE" && deleteTestMatch) {
    const user = manager(req, res);
    if (!user) return true;
    if (user.perfil !== "desenvolvedor") {
      send(res, 403, { error: "somente_desenvolvedor" });
      return true;
    }
    try {
      const removed = await deleteTestOrder(deleteTestMatch[1]);
      send(res, removed ? 200 : 404, { ok: removed });
    } catch (error) {
      send(res, 500, { error: "falha_ao_remover_os_teste" });
    }
    return true;
  }

  return false;
}

module.exports = { handleTechnicalOrderRoutes };
