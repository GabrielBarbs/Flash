const API_URL = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
const DUDE_TOKEN = import.meta.env.VITE_DUDE_TOKEN || "";

function technicalToken() {
  return typeof window === "undefined" ? "" : window.localStorage.getItem("flash_tecnico_token") || "";
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 20000) {
  if (typeof AbortController === "undefined") return fetch(url, options);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new Error("O servidor demorou demais para responder. Recarregue a página e tente novamente.");
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function request(path) {
  const url = API_URL ? `${API_URL}${path}` : path;
  const headers = {
    Accept: "application/json",
  };

  if (path.startsWith("/api/monitoring/dude/metrics") || path.startsWith("/api/monitoring/dude/events") || path.startsWith("/api/monitoring/dude/interfaces") || path.startsWith("/api/integrations/smartolt/")) {
    headers["X-Dude-Token"] = DUDE_TOKEN;
  }

  if (path.startsWith("/api/auth/") || path.startsWith("/api/tecnico/")) {
    const token = technicalToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetchWithTimeout(url, { headers });

  let data = null;

  try {
    data = await response.json();
  } catch {
    throw new Error("O backend retornou uma resposta inválida");
  }

  if (!response.ok) {
    throw new Error(data?.error || `Erro HTTP ${response.status}`);
  }

  return data;
}

export function searchCustomers(query) {
  return request(`/api/clientes/busca?q=${encodeURIComponent(query)}`);
}

export function getFinancialDiscountReport({ clienteId, inicio, fim, valorPlano = "", diasCiclo = 30 }) {
  const params = new URLSearchParams({
    clienteId: String(clienteId),
    inicio,
    fim,
    diasCiclo: String(diasCiclo || 30),
  });
  if (valorPlano !== "" && valorPlano != null) params.set("valorPlano", String(valorPlano));
  return request(`/api/financeiro/desconto?${params.toString()}`);
}

export function getConsumptionReport({ clienteId, inicio, fim, diasCiclo = 30 }) {
  const params = new URLSearchParams({
    clienteId: String(clienteId),
    inicio,
    fim,
    diasCiclo: String(diasCiclo || 30),
  });
  return request(`/api/financeiro/desconto?${params.toString()}`);
}

export async function runSpeedTestDownload(bytes = 8 * 1024 * 1024) {
  const base = API_URL ? `${API_URL}/api/clientes/velocidade/download` : "/api/clientes/velocidade/download";
  const response = await fetch(`${base}?bytes=${encodeURIComponent(bytes)}&t=${Date.now()}`, {
    cache: "no-store",
    headers: { Accept: "application/octet-stream" },
  });
  if (!response.ok) throw new Error("Não foi possível medir o download.");
  const blob = await response.blob();
  return { bytes: blob.size };
}

export async function runSpeedTestUpload(payload) {
  const url = API_URL ? `${API_URL}/api/clientes/velocidade/upload` : "/api/clientes/velocidade/upload";
  const response = await fetch(`${url}?t=${Date.now()}`, {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/octet-stream", Accept: "application/json" },
    body: payload,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || "Não foi possível medir o upload.");
  return data;
}

export function getCustomerDashboard(id) {
  return request(`/api/clientes/${encodeURIComponent(id)}/dashboard`);
}

export function getOfflineMetrics() {
  return request("/api/metricas/offs");
}

export function getOfflineCustomers() {
  return request("/api/clientes/offline");
}

export function getOfflineHistory() {
  return request("/api/clientes/offline/historico");
}

export function getDudeMetrics(limit = 100, latest = false, deviceIp = "") {
  const params = new URLSearchParams({ limit: String(limit) });
  if (latest) params.set("latest", "1");
  if (deviceIp) params.set("deviceIp", deviceIp);
  return request(`/api/monitoring/dude/metrics?${params.toString()}`);
}

export function getDudeEvents(limit = 200) {
  return request(`/api/monitoring/dude/events?limit=${encodeURIComponent(limit)}`);
}

async function requestWithBody(path, method, body) {
  const url = API_URL ? `${API_URL}${path}` : path;
  const response = await fetchWithTimeout(url, {
    method,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      ...(technicalToken() ? { Authorization: `Bearer ${technicalToken()}` } : {}),
    },
    body: JSON.stringify(body),
  });

  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || `Erro HTTP ${response.status}`);
  return data;
}

export function loginTechnical(pontoId) {
  return requestWithBody("/api/auth/login", "POST", { pontoId });
}

export function getTechnicalProfiles() {
  return request("/api/auth/perfis");
}

export function createTechnicalProfile(payload) {
  return requestWithBody("/api/auth/perfis", "POST", payload);
}

export function updateTechnicalProfile(id, payload) {
  return requestWithBody(`/api/auth/perfis/${encodeURIComponent(id)}`, "PATCH", payload);
}

export function getOpenTechnicalOrders() {
  return request("/api/tecnico/gestao/ordens-abertas");
}

export function getTechnicalProfilesForAssignment() {
  return request("/api/tecnico/gestao/tecnicos");
}

export function assignTechnicalOrder(ixcOsId, tecnicoId) {
  return requestWithBody(`/api/tecnico/gestao/ordens/${encodeURIComponent(ixcOsId)}/atribuir`, "POST", { tecnicoId });
}

export function getMyTechnicalOrders() {
  return request("/api/tecnico/minhas-ordens");
}

export function getTechnicalExecution(ixcOsId) {
  return request(`/api/tecnico/ordens/${encodeURIComponent(ixcOsId)}/execucao`);
}

export function getOrderSignalValidation(ixcOsId) {
  return request(`/api/tecnico/ordens/${encodeURIComponent(ixcOsId)}/validacao-sinal`);
}

export function startTechnicalOrder(ixcOsId) {
  return requestWithBody(`/api/tecnico/ordens/${encodeURIComponent(ixcOsId)}/iniciar`, "POST", {});
}

export function saveTechnicalStage(ixcOsId, etapa, payload) {
  return requestWithBody(`/api/tecnico/ordens/${encodeURIComponent(ixcOsId)}/etapas/${encodeURIComponent(etapa)}`, "POST", payload);
}

export function finishTechnicalOrder(ixcOsId) {
  return requestWithBody(`/api/tecnico/ordens/${encodeURIComponent(ixcOsId)}/finalizar`, "POST", {});
}

export function getCustomerRequests(status = "todos") {
  return request(`/api/tecnico/solicitacoes?status=${encodeURIComponent(status)}`);
}

export function linkCustomerRequest(requestId, ixcOsId) {
  return requestWithBody(
    `/api/tecnico/solicitacoes/${encodeURIComponent(requestId)}/vincular-os`,
    "POST",
    { ixcOsId }
  );
}

export function sendCustomerChat(clienteId, payload) {
  return requestWithBody(
    `/api/clientes/${encodeURIComponent(clienteId)}/chat`,
    "POST",
    payload
  );
}

export function getCustomerAppAccountStatus(clienteId, cpfCnpj) {
  return request(
    `/api/clientes/${encodeURIComponent(clienteId)}/conta/status?cpfCnpj=${encodeURIComponent(cpfCnpj)}`
  );
}

export function setCustomerAppPassword(clienteId, payload) {
  return requestWithBody(
    `/api/clientes/${encodeURIComponent(clienteId)}/conta/senha`,
    "POST",
    payload
  );
}

export function verifyCustomerAppPassword(clienteId, payload) {
  return requestWithBody(
    `/api/clientes/${encodeURIComponent(clienteId)}/conta/validar`,
    "POST",
    payload
  );
}

export function createWifiChangeRequest(clienteId, payload) {
  return requestWithBody(
    `/api/clientes/${encodeURIComponent(clienteId)}/solicitacoes/rede-wifi`,
    "POST",
    payload
  );
}

export function createPlanChangeRequest(clienteId, payload) {
  return requestWithBody(
    `/api/clientes/${encodeURIComponent(clienteId)}/solicitacoes/troca-plano`,
    "POST",
    payload
  );
}

export function getPlanChangeRequest(clienteId, payload) {
  return requestWithBody(
    `/api/clientes/${encodeURIComponent(clienteId)}/solicitacoes/troca-plano/status`,
    "POST",
    payload
  );
}

export function getWifiChangeRequest(clienteId, payload) {
  return requestWithBody(
    `/api/clientes/${encodeURIComponent(clienteId)}/solicitacoes/rede-wifi/status`,
    "POST",
    payload
  );
}

export function getInstallationOrders(limit = 50) {
  return request(`/api/tecnico/ordens?limit=${encodeURIComponent(limit)}`);
}

export function createInstallationOrder(payload) {
  return requestWithBody("/api/tecnico/ordens", "POST", payload);
}

export function updateInstallationOrder(id, payload) {
  return requestWithBody(`/api/tecnico/ordens/${encodeURIComponent(id)}`, "PATCH", payload);
}

export function getSmartOLTOnus(query = "") {
  const suffix = query ? `?q=${encodeURIComponent(query)}` : "";
  return request(`/api/integrations/smartolt/onus${suffix}`);
}

export function getSmartOLTHealth() {
  return request("/api/integrations/smartolt/health");
}

export function getSmartOLTStatusProblems() {
  return request("/api/integrations/smartolt/statuses/test");
}

export function getSmartOLTEvents(limit = 100) {
  return request(`/api/integrations/smartolt/events?limit=${encodeURIComponent(limit)}`);
}

export function getSmartOLTMappings() {
  return request("/api/integrations/smartolt/mappings");
}

export function getDudeInterfaces(deviceIp, limit = 100, history = false) {
  const suffix = history ? "&history=1" : "";
  return request(`/api/monitoring/dude/interfaces?deviceIp=${encodeURIComponent(deviceIp)}&limit=${encodeURIComponent(limit)}${suffix}`);
}

export function getDudeLinks(deviceIp = "", limit = 500) {
  const params = new URLSearchParams({ limit: String(limit) });
  if (deviceIp) params.set("deviceIp", deviceIp);
  return request(`/api/monitoring/dude/links?${params.toString()}`);
}


export function getCustomerByCpf(cpf) {
  return request(`/api/clientes/consulta-cpf?cpf=${encodeURIComponent(cpf)}`);
}

export function getCustomerProtocols(clienteId, status = "todos", page = 1, limit = 50) {
  const params = new URLSearchParams({
    status,
    page: String(page),
    limit: String(limit),
  });
  return request(`/api/clientes/${encodeURIComponent(clienteId)}/protocolos?${params.toString()}`);
}

export function getInvoicePix(invoiceId, clienteId) {
  return requestWithBody(
    `/api/clientes/faturas/${encodeURIComponent(invoiceId)}/pix?clienteId=${encodeURIComponent(clienteId)}`,
    "POST",
    {}
  );
}

export function getInvoiceBoleto(invoiceId, clienteId) {
  return requestWithBody(
    `/api/clientes/faturas/${encodeURIComponent(invoiceId)}/boleto?clienteId=${encodeURIComponent(clienteId)}`,
    "POST",
    {}
  );
}


export function getCustomerFiscalNotes(clienteId) {
  return request(`/api/clientes/${encodeURIComponent(clienteId)}/notas-fiscais`);
}


// Comercial CRM
function commercialToken() {
  return typeof window === "undefined" ? "" : window.localStorage.getItem("flash_comercial_token") || "";
}

async function commercialRequest(path) {
  const url = API_URL ? API_URL + path : path;
  const headers = { Accept: "application/json" };
  const token = commercialToken();
  if (token) headers.Authorization = "Bearer " + token;
  const response = await fetchWithTimeout(url, { headers });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || `Erro HTTP ${response.status}`);
  return data;
}

async function commercialRequestWithBody(path, method, body) {
  const url = API_URL ? API_URL + path : path;
  const token = commercialToken();
  const response = await fetchWithTimeout(url, {
    method,
    headers: { Accept: "application/json", "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || `Erro HTTP ${response.status}`);
  return data;
}

export function loginCommercial(identifier, senha = "") { return requestWithBody("/api/comercial/login", "POST", { identifier, senha }); }
export function getCommercialInvite(token) { return commercialRequest("/api/comercial/convite?token=" + encodeURIComponent(token)); }
export async function activateCommercialInvite(token, senha) {
  try {
    return await requestWithBody("/api/comercial/convite/ativar", "POST", { token, senha });
  } catch (error) {
    if (error.message !== "JSON inválido") throw error;

    const url = API_URL ? API_URL + "/api/comercial/convite/ativar" : "/api/comercial/convite/ativar";
    const response = await fetchWithTimeout(url, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
      },
      body: new URLSearchParams({
        token: String(token || ""),
        senha: String(senha || ""),
      }).toString(),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(data?.error || `Erro HTTP ${response.status}`);
    return data;
  }
}
export function getCommercialBoard({ funilId = "", scope = "funnel" } = {}) { const params = new URLSearchParams(); if (funilId) params.set("funilId", String(funilId)); if (scope) params.set("scope", scope); const query = params.toString(); return commercialRequest("/api/comercial/board" + (query ? "?" + query : "")); }
export function createCommercialFunnel(payload) { return commercialRequestWithBody("/api/comercial/funis", "POST", payload); }
export function createCommercialLead(payload) { return commercialRequestWithBody("/api/comercial/leads", "POST", payload); }
export function createCommercialDeal(payload) { return commercialRequestWithBody("/api/comercial/negocios", "POST", payload); }
export function createCommercialActivity(payload) { return commercialRequestWithBody("/api/comercial/atividades", "POST", payload); }
export function createCommercialStage(payload) { return commercialRequestWithBody("/api/comercial/etapas", "POST", payload); }
export function updateCommercialStage(id, payload) { return commercialRequestWithBody("/api/comercial/etapas/" + encodeURIComponent(id), "PATCH", payload); }
export function createCommercialUser(payload) { return commercialRequestWithBody("/api/comercial/usuarios", "POST", payload); }
export function resendCommercialInvite(id) { return commercialRequestWithBody("/api/comercial/usuarios/" + encodeURIComponent(id) + "/convite", "POST", {}); }
export function moveCommercialDeal(id, etapaId) { return commercialRequestWithBody("/api/comercial/negocios/" + encodeURIComponent(id) + "/etapa", "PATCH", { etapaId }); }

export function getCommercialOpaAction(leadId, channel = "whatsapp") { return commercialRequest("/api/comercial/leads/" + encodeURIComponent(leadId) + "/opa?canal=" + encodeURIComponent(channel)); }
