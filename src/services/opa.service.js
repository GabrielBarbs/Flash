const crypto = require("crypto");

function clean(value) {
  return value == null ? "" : String(value).trim();
}

function enabled() {
  return ["1", "true", "yes", "on"].includes(clean(process.env.OPA_INTEGRATION_ENABLED).toLowerCase());
}

function baseUrl() {
  return (clean(process.env.OPA_BASE_URL) || "https://opa.flashbarretos.com.br").replace(/\/$/, "");
}

function errorWithCode(code, message, statusCode = 503) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

function urlTemplate() {
  return clean(process.env.OPA_ATTENDANCE_URL_TEMPLATE);
}

function requireBaseConfiguration() {
  if (!enabled()) {
    throw errorWithCode("opa_integracao_desativada", "A integração com o OPA ainda está desativada.");
  }
  if (!urlTemplate()) {
    throw errorWithCode("opa_rota_ausente", "A rota direta no OPA ainda não foi configurada.");
  }
}

function requireAttendanceConfiguration() {
  requireBaseConfiguration();
  if (!clean(process.env.OPA_API_TOKEN)) {
    throw errorWithCode("opa_api_token_ausente", "A integração com o OPA está sem token de API.");
  }
}

function webhookSecretConfigured() {
  return Boolean(clean(process.env.OPA_WEBHOOK_SECRET));
}

function verifyOpaWebhookSignature(signature) {
  const secret = clean(process.env.OPA_WEBHOOK_SECRET);
  const received = clean(signature).toLowerCase();
  if (!secret || !received) return false;
  const expected = crypto.createHash("sha256").update(secret, "utf8").digest("hex");
  const expectedBuffer = Buffer.from(expected, "utf8");
  const receivedBuffer = Buffer.from(received, "utf8");
  return expectedBuffer.length === receivedBuffer.length && crypto.timingSafeEqual(expectedBuffer, receivedBuffer);
}

function usesCustomerIdTemplate() {
  return urlTemplate().includes("{customerId}");
}

function directUrl({ attendanceId, customerId }) {
  const template = urlTemplate();
  const usesCustomerId = usesCustomerIdTemplate();
  const encodedAttendanceId = attendanceId ? encodeURIComponent(String(attendanceId)) : "";
  const encodedCustomerId = customerId ? encodeURIComponent(String(customerId)) : "";
  const genericId = usesCustomerId ? encodedCustomerId : encodedAttendanceId;

  return template
    .replace(/\{customerId\}/g, encodedCustomerId)
    .replace(/\{attendanceId\}/g, encodedAttendanceId)
    .replace(/\{id\}/g, genericId);
}

async function getOpaAttendance(id) {
  requireAttendanceConfiguration();
  const attendanceId = clean(id);
  if (!attendanceId) {
    throw errorWithCode("opa_atendimento_ausente", "Este lead ainda não possui um atendimento vinculado no OPA.", 404);
  }

  const response = await fetch(`${baseUrl()}/api/v1/atendimento/${encodeURIComponent(attendanceId)}`, {
    method: "GET",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      Authorization: `Bearer ${clean(process.env.OPA_API_TOKEN)}`,
    },
  });
  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const error = errorWithCode("opa_atendimento_nao_localizado", data?.message || "Não foi possível localizar o atendimento no OPA.", response.status === 404 ? 404 : 502);
    error.opa = data;
    throw error;
  }

  return data?.data || data;
}

async function openOpaAction({ lead, channel }) {
  requireBaseConfiguration();
  const campos = lead?.campos && typeof lead.campos === "object" ? lead.campos : {};
  const attendanceId = clean(
    lead?.opaAtendimentoId ||
    campos.opaAtendimentoId ||
    campos.customerServiceId ||
    campos.atendimentoOpaId
  );
  const customerId = clean(
    lead?.opaClienteId ||
    campos.opaClienteId ||
    campos.clienteId ||
    campos.customerId
  );

  if (usesCustomerIdTemplate()) {
    if (!customerId) {
      throw errorWithCode("opa_cliente_ausente", "Este lead ainda não possui um cliente vinculado no OPA.", 404);
    }
  } else {
    await getOpaAttendance(attendanceId);
  }

  return {
    channel: clean(channel) || "whatsapp",
    atendimentoId: attendanceId,
    clienteId: customerId,
    url: directUrl({ attendanceId, customerId }),
  };
}

module.exports = { enabled, openOpaAction, webhookSecretConfigured, verifyOpaWebhookSignature };
