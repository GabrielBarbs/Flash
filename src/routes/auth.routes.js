const { URL } = require("url");
const {
  getUserByPointId,
  listUsers,
  createUser,
  updateUser,
  createToken,
  authUser,
} = require("../services/auth.service");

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
      if (!body.trim()) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error("invalid_json"));
      }
    });
    req.on("error", reject);
  });
}

function developerOnly(req, res) {
  const user = authUser(req);
  if (!user) {
    send(res, 401, { error: "autenticacao_necessaria" });
    return null;
  }
  if (user.perfil !== "desenvolvedor") {
    send(res, 403, { error: "somente_desenvolvedor" });
    return null;
  }
  return user;
}

async function handleAuthRoutes(req, res) {
  const url = new URL(req.url, "http://localhost");
  if (!url.pathname.startsWith("/api/auth/")) return false;

  if (req.method === "POST" && url.pathname === "/api/auth/login") {
    try {
      const body = await readJsonBody(req);
      const user = await getUserByPointId(body.pontoId || body.id);
      if (!user) {
        send(res, 401, { error: "id_nao_cadastrado" });
        return true;
      }
      send(res, 200, { ok: true, user, token: createToken(user) });
    } catch (error) {
      send(res, error.message === "invalid_json" ? 400 : 500, {
        error: error.message === "invalid_json" ? "JSON inválido" : "falha_no_login",
      });
    }
    return true;
  }

  if (req.method === "GET" && url.pathname === "/api/auth/me") {
    const user = authUser(req);
    if (!user) {
      send(res, 401, { error: "autenticacao_necessaria" });
      return true;
    }
    send(res, 200, { ok: true, user });
    return true;
  }

  if (url.pathname === "/api/auth/perfis" && req.method === "GET") {
    if (!developerOnly(req, res)) return true;
    try {
      send(res, 200, { ok: true, perfis: await listUsers() });
    } catch (error) {
      console.error("Lista de perfis:", error.message);
      send(res, 500, { error: "falha_ao_listar_perfis" });
    }
    return true;
  }

  if (url.pathname === "/api/auth/perfis" && req.method === "POST") {
    if (!developerOnly(req, res)) return true;
    try {
      const body = await readJsonBody(req);
      send(res, 201, { ok: true, perfil: await createUser(body) });
    } catch (error) {
      send(res, error.statusCode || (error.message === "invalid_json" ? 400 : 500), {
        error: error.message === "invalid_json" ? "JSON inválido" : error.message,
      });
    }
    return true;
  }

  const match = url.pathname.match(/^\/api\/auth\/perfis\/(\d+)$/);
  if (match && req.method === "PATCH") {
    if (!developerOnly(req, res)) return true;
    try {
      const body = await readJsonBody(req);
      const perfil = await updateUser(match[1], body);
      if (!perfil) {
        send(res, 404, { error: "perfil_nao_encontrado" });
        return true;
      }
      send(res, 200, { ok: true, perfil });
    } catch (error) {
      send(res, error.message === "invalid_json" ? 400 : 500, {
        error: error.message === "invalid_json" ? "JSON inválido" : "falha_ao_atualizar_perfil",
      });
    }
    return true;
  }

  send(res, 404, { error: "rota_de_autenticacao_nao_encontrada" });
  return true;
}

module.exports = { handleAuthRoutes };
