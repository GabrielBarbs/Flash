const crypto = require("crypto");

function clean(value) {
  return value == null ? "" : String(value).trim();
}

function escapeHtml(value) {
  return clean(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function commercialAppUrl() {
  return clean(process.env.COMMERCIAL_APP_URL) || "https://monitoramento.flashbarretos.com.br/index.html?area=comercial";
}

function buildInviteUrl(token) {
  const base = commercialAppUrl();
  try {
    const url = new URL(base);
    url.searchParams.set("convite", token);
    return url.toString();
  } catch {
    return base + (base.includes("?") ? "&" : "?") + "convite=" + encodeURIComponent(token);
  }
}

function inviteError(message, statusCode = 503) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

async function sendCommercialInviteEmail({ email, nome, token, idempotencyKey }) {
  const apiKey = clean(process.env.RESEND_API_KEY);
  const from = clean(process.env.RESEND_FROM_EMAIL);

  if (!apiKey || !from) {
    throw inviteError("Resend não configurado: informe RESEND_API_KEY e RESEND_FROM_EMAIL.");
  }

  const recipient = clean(email);
  const displayName = clean(nome) || "usuário comercial";
  const inviteUrl = buildInviteUrl(token);
  const safeName = escapeHtml(displayName);
  const safeUrl = escapeHtml(inviteUrl);

  const html = `<!doctype html>
<html lang="pt-BR">
  <body style="margin:0;background:#f6f8fb;color:#0f172a;font-family:Arial,sans-serif">
    <div style="max-width:560px;margin:32px auto;padding:32px;background:#fff;border:1px solid #e2e8f0;border-radius:16px">
      <div style="color:#2563eb;font-weight:800;font-size:13px;letter-spacing:.08em">FLASH COMERCIAL</div>
      <h1 style="margin:18px 0 10px;font-size:25px">Seu acesso ao CRM está pronto</h1>
      <p style="color:#475569;line-height:1.6">Olá, ${safeName}. Você foi convidado para acessar o ambiente Comercial da Flash.</p>
      <p style="color:#475569;line-height:1.6">Clique no botão abaixo para criar sua senha e ativar seu acesso.</p>
      <p style="margin:26px 0"><a href="${safeUrl}" style="display:inline-block;padding:13px 18px;border-radius:8px;background:#2563eb;color:#fff;text-decoration:none;font-weight:700">Criar minha senha</a></p>
      <p style="color:#64748b;font-size:12px;line-height:1.5">Este convite é pessoal e expira em ${escapeHtml(process.env.COMMERCIAL_INVITE_TTL_HOURS || "48")} horas.</p>
      <p style="color:#94a3b8;font-size:11px;line-height:1.5;word-break:break-all">Se o botão não abrir, copie este endereço:<br>${safeUrl}</p>
    </div>
  </body>
</html>`;

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    body: JSON.stringify({
      from,
      to: [recipient],
      subject: "Convite para o Flash Comercial",
      html,
      text: `Olá, ${displayName}. Crie sua senha para acessar o Flash Comercial: ${inviteUrl}`,
    }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = inviteError(data?.message || data?.error || `Resend retornou HTTP ${response.status}`, response.status >= 400 && response.status < 500 ? 502 : 503);
    error.resend = data;
    throw error;
  }

  return { id: data?.id || "", inviteUrl };
}

module.exports = { buildInviteUrl, sendCommercialInviteEmail };
