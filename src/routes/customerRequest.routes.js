const { URL } = require("url");
const { authUser } = require("../services/auth.service");
const {
  createWifiRequest,
  createPlanChangeRequest,
  listCustomerRequests,
  getCustomerRequest,
  getCustomerPlanRequest,
  linkCustomerRequest,
  syncCustomerRequestStatuses,
  customerAppAccountConfigured,
  setCustomerAppPassword,
  verifyCustomerAppPassword,
} = require("../services/customerRequest.service");

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (Buffer.byteLength(body) > 65536) {
        reject(new Error("payload_too_large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      try { resolve(JSON.parse(body || "{}")); } catch { reject(new Error("invalid_json")); }
    });
    req.on("error", reject);
  });
}

function technicalUser(req, res) {
  const user = authUser(req);
  if (!user) {
    send(res, 401, { error: "autenticacao_necessaria" });
    return null;
  }
  return user;
}

function manager(req, res) {
  const user = technicalUser(req, res);
  if (!user) return null;
  if (!["desenvolvedor", "gestor", "tecnico"].includes(user.perfil)) {
    send(res, 403, { error: "acesso_negado" });
    return null;
  }
  return user;
}

async function handleCustomerRequestRoutes(req, res) {
  const url = new URL(req.url, "http://localhost");

  if (req.method === "GET" && url.pathname === "/api/tecnico/solicitacoes") {
    if (!manager(req, res)) return true;
    try {
      await syncCustomerRequestStatuses();
      send(res, 200, {
        ok: true,
        solicitacoes: await listCustomerRequests(url.searchParams.get("status") || ""),
      });
    } catch (error) {
      send(res, 500, { error: "falha_ao_listar_solicitacoes" });
    }
    return true;
  }

  const linkMatch = url.pathname.match(/^\/api\/tecnico\/solicitacoes\/(\d+)\/vincular-os$/);
  if (req.method === "POST" && linkMatch) {
    const user = manager(req, res);
    if (!user) return true;
    try {
      const payload = await readJsonBody(req);
      const request = await linkCustomerRequest(linkMatch[1], payload.ixcOsId, user);
      if (!request) {
        send(res, 404, { error: "solicitacao_nao_encontrada" });
        return true;
      }
      send(res, 200, { ok: true, solicitacao: request });
    } catch (error) {
      send(res, 400, { error: error.message || "falha_ao_vincular_os" });
    }
    return true;
  }

  const accountStatusMatch = url.pathname.match(/^\/api\/clientes\/(\d+)\/conta\/status$/);
  if (req.method === "GET" && accountStatusMatch) {
    try {
      const cpfCnpj = url.searchParams.get("cpfCnpj") || "";
      send(res, 200, {
        ok: true,
        configurada: await customerAppAccountConfigured(accountStatusMatch[1], cpfCnpj),
      });
    } catch (error) {
      send(res, 500, { error: "falha_ao_consultar_conta" });
    }
    return true;
  }

  const accountPasswordMatch = url.pathname.match(/^\/api\/clientes\/(\d+)\/conta\/senha$/);
  if (req.method === "POST" && accountPasswordMatch) {
    try {
      const payload = await readJsonBody(req);
      if (String(payload.senhaApp || "") !== String(payload.confirmaSenha || "")) {
        send(res, 400, { error: "senhas_nao_coincidem" });
        return true;
      }
      await setCustomerAppPassword(accountPasswordMatch[1], payload.cpfCnpj, payload.senhaApp);
      send(res, 201, { ok: true });
    } catch (error) {
      const status = ["credenciais_obrigatorias", "credenciais_invalidas"].includes(error.message) ? 401 : 400;
      send(res, status, { error: error.message || "falha_ao_configurar_senha" });
    }
    return true;
  }

  const accountVerifyMatch = url.pathname.match(/^\/api\/clientes\/(\d+)\/conta\/validar$/);
  if (req.method === "POST" && accountVerifyMatch) {
    try {
      const payload = await readJsonBody(req);
      await verifyCustomerAppPassword(accountVerifyMatch[1], payload.cpfCnpj, payload.senhaApp);
      send(res, 200, { ok: true });
    } catch (error) {
      const status = ["credenciais_obrigatorias", "credenciais_invalidas"].includes(error.message) ? 401 : 400;
      send(res, status, { error: error.message || "falha_ao_validar_conta" });
    }
    return true;
  }

  const planStatusMatch = url.pathname.match(/^\/api\/clientes\/(\d+)\/solicitacoes\/troca-plano\/status$/);
  if (req.method === "POST" && planStatusMatch) {
    try {
      const payload = await readJsonBody(req);
      await syncCustomerRequestStatuses(planStatusMatch[1]);
      const request = await getCustomerPlanRequest(planStatusMatch[1], payload.cpfCnpj);
      send(res, 200, { ok: true, solicitacao: request });
    } catch (error) {
      const status = error.message === "credenciais_invalidas" ? 401 : 500;
      send(res, status, { error: error.message || "falha_ao_consultar_troca_plano" });
    }
    return true;
  }

  const planCreateMatch = url.pathname.match(/^\/api\/clientes\/(\d+)\/solicitacoes\/troca-plano$/);
  if (req.method === "POST" && planCreateMatch) {
    try {
      const payload = await readJsonBody(req);
      const request = await createPlanChangeRequest({
        ...payload,
        clienteId: planCreateMatch[1],
      });
      send(res, 201, { ok: true, solicitacao: request });
    } catch (error) {
      const status = error.message === "solicitacao_plano_em_andamento" ? 409 : 400;
      send(res, status, { error: error.message || "falha_ao_criar_troca_plano" });
    }
    return true;
  }

  const customerStatusMatch = url.pathname.match(/^\/api\/clientes\/(\d+)\/solicitacoes\/rede-wifi\/status$/);
  if (req.method === "POST" && customerStatusMatch) {
    try {
      const payload = await readJsonBody(req);
      await syncCustomerRequestStatuses(customerStatusMatch[1]);
      const request = await getCustomerRequest(
        customerStatusMatch[1],
        payload.cpfCnpj,
        payload.senhaApp
      );
      send(res, 200, { ok: true, solicitacao: request });
    } catch (error) {
      const status = ["credenciais_obrigatorias", "credenciais_invalidas"].includes(error.message) ? 401 : 500;
      send(res, status, { error: error.message || "falha_ao_consultar_solicitacao" });
    }
    return true;
  }

  const customerCreateMatch = url.pathname.match(/^\/api\/clientes\/(\d+)\/solicitacoes\/rede-wifi$/);
  if (req.method === "POST" && customerCreateMatch) {
    try {
      const payload = await readJsonBody(req);
      const request = await createWifiRequest({
        ...payload,
        clienteId: customerCreateMatch[1],
      });
      send(res, 201, { ok: true, solicitacao: request });
    } catch (error) {
      const status = ["credenciais_obrigatorias", "credenciais_invalidas"].includes(error.message)
        ? 401
        : error.message === "alteracao_rede_bloqueada" ? 429 : 400;
      send(res, status, { error: error.message || "falha_ao_criar_solicitacao", bloqueioAte: error.bloqueioAte || null });
    }
    return true;
  }

  return false;
}

module.exports = { handleCustomerRequestRoutes };
