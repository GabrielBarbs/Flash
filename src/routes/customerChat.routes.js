const { URL } = require("url");
const { sendCustomerChat, CHAT_MESSAGE_LIMIT } = require("../services/customerChat.service");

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
      try {
        resolve(JSON.parse(body || "{}"));
      } catch {
        reject(new Error("invalid_json"));
      }
    });
    req.on("error", reject);
  });
}

async function handleCustomerChatRoutes(req, res) {
  const url = new URL(req.url, "http://localhost");
  const match = url.pathname.match(/^\/api\/clientes\/(\d+)\/chat$/);

  if (req.method !== "POST" || !match) return false;

  try {
    const payload = await readJsonBody(req);
    const message = String(payload.message || "").trim();
    if (!message) {
      send(res, 400, { error: "mensagem_obrigatoria" });
      return true;
    }
    if (message.length > CHAT_MESSAGE_LIMIT) {
      send(res, 413, { error: "mensagem_muito_longa", limite: CHAT_MESSAGE_LIMIT });
      return true;
    }

    const result = await sendCustomerChat({
      clienteId: match[1],
      contratoId: payload.contratoId,
      conversationId: payload.conversationId,
      message,
    });

    send(res, 200, result);
  } catch (error) {
    const knownErrors = new Set([
      "mensagem_obrigatoria",
      "mensagem_muito_longa",
      "chat_indisponivel",
      "falha_no_atendimento_automatizado",
      "tempo_de_atendimento_excedido",
      "cliente_id_obrigatorio",
    ]);
    const status = error.code === "mensagem_obrigatoria"
      ? 400
      : error.code === "mensagem_muito_longa"
        ? 413
        : knownErrors.has(error.code)
          ? 503
          : 500;

    send(res, status, { error: error.code || "falha_no_chat" });
  }

  return true;
}

module.exports = { handleCustomerChatRoutes };
