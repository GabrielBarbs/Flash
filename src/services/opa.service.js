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

function requireConfiguration() {
  if (!enabled()) {
    throw errorWithCode("opa_integracao_desativada", "A integração com o OPA ainda está desativada.");
  }
  if (!clean(process.env.OPA_API_TOKEN)) {
    throw errorWithCode("opa_api_token_ausente", "A integração com o OPA está sem token de API.");
  }
  if (!clean(process.env.OPA_ATTENDANCE_URL_TEMPLATE)) {
    throw errorWithCode("opa_rota_atendimento_ausente", "A rota direta do atendimento no OPA ainda não foi configurada.");
  }
}

function attendanceUrl(id) {
  const template = clean(process.env.OPA_ATTENDANCE_URL_TEMPLATE);
  const encodedId = encodeURIComponent(String(id));
  return template
    .replace(/\{id\}/g, encodedId)
    .replace(/\{attendanceId\}/g, encodedId);
}

async function getOpaAttendance(id) {
  requireConfiguration();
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
  requireConfiguration();
  const campos = lead?.campos && typeof lead.campos === "object" ? lead.campos : {};
  const attendanceId = clean(
    lead?.opaAtendimentoId ||
    campos.opaAtendimentoId ||
    campos.customerServiceId ||
    campos.atendimentoOpaId
  );

  await getOpaAttendance(attendanceId);

  return {
    channel: clean(channel) || "whatsapp",
    atendimentoId,
    url: attendanceUrl(attendanceId),
  };
}

module.exports = { enabled, openOpaAction };
