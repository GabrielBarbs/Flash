const CHAT_MESSAGE_LIMIT = 1200;
const CHAT_TIMEOUT_MS = 15000;

function clean(value, maxLength = 200) {
  return String(value ?? "").trim().slice(0, maxLength);
}

function numericId(value, fieldName) {
  const normalized = clean(value, 40).replace(/\D/g, "");
  if (!normalized) {
    const error = new Error(`${fieldName}_obrigatorio`);
    error.code = `${fieldName}_obrigatorio`;
    throw error;
  }
  return normalized;
}

function normalizeWebhookUrl(value) {
  const raw = clean(value, 1000);
  if (!raw) return "";
  try {
    const url = new URL(raw);
    if (!["http:", "https:"].includes(url.protocol)) return "";
    return url.toString();
  } catch {
    return "";
  }
}

function firstObject(value) {
  if (Array.isArray(value)) return value[0] && typeof value[0] === "object" ? value[0] : {};
  return value && typeof value === "object" ? value : {};
}

function normalizeWebhookResponse(payload) {
  const root = firstObject(payload);
  const data = firstObject(root.data || root.result || root.output || root.body || root);
  const resposta = clean(
    data.resposta ||
    data.response ||
    data.message ||
    data.mensagem ||
    data.text ||
    data.output_text ||
    "",
    4000
  );

  return {
    ok: data.ok !== false && root.ok !== false,
    resposta,
    intent: clean(data.intent || data.intencao || root.intent || root.intencao || "", 80),
    handoff: Boolean(data.handoff || data.encaminharAtendente || root.handoff),
    conversationId: clean(
      data.conversationId ||
      data.conversation_id ||
      root.conversationId ||
      root.conversation_id ||
      "",
      160
    ),
    protocolo: data.protocolo || data.protocol || null,
  };
}

async function sendCustomerChat({ clienteId, contratoId, conversationId, message }) {
  const normalizedMessage = clean(message, CHAT_MESSAGE_LIMIT);
  if (!normalizedMessage) {
    const error = new Error("mensagem_obrigatoria");
    error.code = "mensagem_obrigatoria";
    throw error;
  }

  const webhookUrl = normalizeWebhookUrl(process.env.N8N_CLIENT_CHAT_WEBHOOK_URL);
  if (!webhookUrl) {
    const error = new Error("chat_indisponivel");
    error.code = "chat_indisponivel";
    throw error;
  }

  const customerId = numericId(clienteId, "cliente_id");
  const contractId = clean(contratoId, 40).replace(/\D/g, "");
  const threadId = clean(conversationId, 160);
  const token = clean(process.env.N8N_CLIENT_CHAT_TOKEN, 500);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), CHAT_TIMEOUT_MS);

  try {
    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        ...(token ? { "X-Flash-Chat-Token": token } : {}),
      },
      body: JSON.stringify({
        event: "customer_chat_message",
        source: "flash_cliente",
        clienteId: customerId,
        contratoId: contractId || null,
        conversationId: threadId || null,
        message: normalizedMessage,
      }),
      signal: controller.signal,
    });

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error("falha_no_atendimento_automatizado");
      error.code = "falha_no_atendimento_automatizado";
      error.status = response.status;
      throw error;
    }

    const result = normalizeWebhookResponse(payload);
    return {
      ok: result.ok,
      resposta: result.resposta || "Vou encaminhar sua mensagem para um atendente.",
      intent: result.intent,
      handoff: result.handoff || !result.resposta,
      conversationId: result.conversationId || threadId || null,
      protocolo: result.protocolo,
    };
  } catch (error) {
    if (error.name === "AbortError") {
      const timeoutError = new Error("tempo_de_atendimento_excedido");
      timeoutError.code = "tempo_de_atendimento_excedido";
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = {
  CHAT_MESSAGE_LIMIT,
  sendCustomerChat,
};
