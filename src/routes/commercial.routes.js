const { URL } = require("url");
const { webhookSecretConfigured, verifyOpaWebhookSignature } = require("../services/opa.service");
const { authCommercial, loginCommercial, listCommercialUsers, createCommercialUser, resendCommercialInvite, getCommercialInvite, activateCommercialInvite, boardData, createLead, createDeal, createActivity, createFunnel, createStage, updateStage, moveDeal, registerOpaEvent, linkOpaLeadByPhone, getCommercialOpaAction } = require("../services/commercial.service");

function send(res, status, body) { res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" }); res.end(JSON.stringify(body)); }
function parseRequestBody(rawBody, contentType = "") {
  const body = String(rawBody || "").replace(/^\\uFEFF/, "").trim();
  if (!body) return {};

  try {
    const parsed = JSON.parse(body);
    if (typeof parsed === "string") {
      try {
        return JSON.parse(parsed);
      } catch {
        return parsed;
      }
    }
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    // Mantém compatibilidade com proxies/clientes que encaminham o POST como formulário.
    if (/application\\/x-www-form-urlencoded/i.test(contentType) || (!body.startsWith("{") && !body.startsWith("["))) {
      const form = Object.fromEntries(new URLSearchParams(body).entries());
      if (Object.keys(form).length) return form;
    }
    throw new Error("invalid_json");
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;

    req.on("data", (chunk) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      size += buffer.length;
      if (size > 1024 * 1024) {
        reject(new Error("payload_too_large"));
        req.destroy();
        return;
      }
      chunks.push(buffer);
    });

    req.on("end", () => {
      try {
        resolve(parseRequestBody(Buffer.concat(chunks).toString("utf8"), req.headers["content-type"] || ""));
      } catch (error) {
        reject(error);
      }
    });

    req.on("error", reject);
  });
}
function requireCommercial(req, res) { return authCommercial(req).then((user) => { if (!user) send(res, 401, { error: "autenticacao_comercial_necessaria" }); return user; }); }
function developerToken(req) { const expected = String(process.env.DUDE_WEBHOOK_TOKEN || "").trim(); return expected && String(req.headers["x-dude-token"] || "").trim() === expected; }

async function handleCommercialRoutes(req, res) {
  const url = new URL(req.url, "http://localhost");
  if (!url.pathname.startsWith("/api/comercial/")) return false;
  try {
    if (req.method === "POST" && url.pathname === "/api/comercial/login") { const body = await readJsonBody(req); send(res, 200, { ok: true, ...(await loginCommercial(body.identifier || body.email || body.pontoId || body.id, body.senha)) }); return true; }
    if (req.method === "GET" && url.pathname === "/api/comercial/convite") { const convite = await getCommercialInvite(url.searchParams.get("token")); if (!convite) { send(res, 404, { error: "convite_invalido_ou_expirado" }); return true; } send(res, 200, { convite }); return true; }
    if (req.method === "POST" && url.pathname === "/api/comercial/convite/ativar") { const body = await readJsonBody(req); send(res, 200, { ok: true, usuario: await activateCommercialInvite(body.token, body.senha) }); return true; }
    if (req.method === "POST" && url.pathname === "/api/comercial/opa/webhook") { if (!webhookSecretConfigured()) { send(res, 503, { error: "opa_webhook_nao_configurado" }); return true; } if (!verifyOpaWebhookSignature(req.headers["x-signature-sha256"])) { send(res, 401, { error: "assinatura_opa_invalida" }); return true; } send(res, 200, { ok: true, ...(await linkOpaLeadByPhone(await readJsonBody(req))) }); return true; }
    if (req.method === "POST" && url.pathname === "/api/comercial/opa/eventos") { if (!developerToken(req) && !(await authCommercial(req))) { send(res, 401, { error: "webhook_comercial_nao_autorizado" }); return true; } send(res, 200, { ok: true, ...(await registerOpaEvent(await readJsonBody(req))) }); return true; }
    const user = await requireCommercial(req, res); if (!user) return true;
    const opaAction = url.pathname.match(/^\/api\/comercial\/leads\/(\d+)\/opa$/);
    if (opaAction && req.method === "GET") { send(res, 200, { acao: await getCommercialOpaAction(opaAction[1], url.searchParams.get("canal") || "whatsapp") }); return true; }
    if (req.method === "GET" && url.pathname === "/api/comercial/board") { send(res, 200, await boardData({ funilId: url.searchParams.get("funilId"), scope: url.searchParams.get("scope") })); return true; }
    if (req.method === "GET" && url.pathname === "/api/comercial/usuarios") { send(res, 200, { usuarios: await listCommercialUsers() }); return true; }
    if (req.method === "POST" && url.pathname === "/api/comercial/usuarios") { if (user.perfil === "vendedor") { send(res, 403, { error: "permissao_insuficiente" }); return true; } send(res, 201, { usuario: await createCommercialUser(await readJsonBody(req)) }); return true; }
    const resendInvite = url.pathname.match(/^\/api\/comercial\/usuarios\/(\d+)\/convite$/);
    if (resendInvite && req.method === "POST") { if (user.perfil === "vendedor") { send(res, 403, { error: "permissao_insuficiente" }); return true; } send(res, 200, { usuario: await resendCommercialInvite(resendInvite[1]) }); return true; }
    if (req.method === "POST" && url.pathname === "/api/comercial/funis") { if (user.perfil === "vendedor") { send(res, 403, { error: "permissao_insuficiente" }); return true; } send(res, 201, { funil: await createFunnel(await readJsonBody(req), user) }); return true; }
    if (req.method === "POST" && url.pathname === "/api/comercial/leads") { send(res, 201, { lead: await createLead(await readJsonBody(req), user) }); return true; }
    if (req.method === "POST" && url.pathname === "/api/comercial/negocios") { send(res, 201, { negocio: await createDeal(await readJsonBody(req), user) }); return true; }
    if (req.method === "POST" && url.pathname === "/api/comercial/atividades") { send(res, 201, { atividade: await createActivity(await readJsonBody(req), user) }); return true; }
    if (req.method === "POST" && url.pathname === "/api/comercial/etapas") { if (user.perfil === "vendedor") { send(res, 403, { error: "permissao_insuficiente" }); return true; } send(res, 201, { etapa: await createStage(await readJsonBody(req), user) }); return true; }
    const editStage = url.pathname.match(/^\/api\/comercial\/etapas\/(\d+)$/);
    if (editStage && req.method === "PATCH") { if (user.perfil === "vendedor") { send(res, 403, { error: "permissao_insuficiente" }); return true; } send(res, 200, { etapa: await updateStage(editStage[1], await readJsonBody(req), user) }); return true; }
    const move = url.pathname.match(/^\/api\/comercial\/negocios\/(\d+)\/etapa$/);
    if (move && req.method === "PATCH") { send(res, 200, { negocio: await moveDeal(move[1], (await readJsonBody(req)).etapaId, user) }); return true; }
    send(res, 404, { error: "rota_comercial_nao_encontrada" }); return true;
  } catch (error) { console.error("Comercial:", error.message); const status = error.statusCode || (error.message === "invalid_json" ? 400 : error.message === "payload_too_large" ? 413 : 500); send(res, status, { error: status === 400 ? "JSON inválido" : status === 413 ? "Payload muito grande" : error.message || "falha_no_comercial" }); return true; }
}

module.exports = { handleCommercialRoutes };

