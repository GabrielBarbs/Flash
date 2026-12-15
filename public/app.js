const search = document.getElementById("search");
const results = document.getElementById("results");
const searchStatus = document.getElementById("search-status");
const dashboard = document.getElementById("dashboard");
const emptyState = document.getElementById("empty-state");
const newSearch = document.getElementById("new-search");

let timer;

function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function money(value) {
  const n = Number(String(value || "0").replace(",", "."));
  return Number.isFinite(n)
    ? n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
    : "—";
}

function dateBR(value) {
  if (!value || value === "0000-00-00") return "—";
  const [d] = String(value).split(" ");
  const parts = d.split("-");
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : value;
}

function kv(label, value) {
  return `<div class="kv"><span>${esc(label)}</span><strong>${esc(value || "—")}</strong></div>`;
}

function flattenTitles(financeiro) {
  return (financeiro || []).flatMap((grupo) =>
    (grupo.titulos || []).map((titulo) => ({ ...titulo, contratoId: grupo.contratoId }))
  );
}

async function doSearch(q) {
  searchStatus.textContent = "Buscando...";
  try {
    const response = await fetch(`/api/clientes/busca?q=${encodeURIComponent(q)}`);
    const data = await response.json();

    if (!response.ok) throw new Error(data.error || "Falha na busca");

    searchStatus.textContent = `${data.total} encontrado(s)`;
    results.innerHTML = data.clientes.map((c) => `
      <div class="result-item" data-id="${esc(c.id)}">
        <div>
          <div class="result-name">${esc(c.nome)}</div>
          <div class="result-meta">ID ${esc(c.id)} • ${esc(c.telefone || "sem telefone")}</div>
        </div>
        <div class="result-status">${c.ativo === "S" ? "ATIVO" : "INATIVO"}</div>
      </div>
    `).join("") || '<div class="empty-row">Nenhum cliente encontrado</div>';

    results.classList.remove("hidden");

    results.querySelectorAll(".result-item").forEach((item) => {
      item.addEventListener("click", () => loadDashboard(item.dataset.id));
    });
  } catch (error) {
    searchStatus.textContent = "";
    results.innerHTML = `<div class="error-box">${esc(error.message)}</div>`;
    results.classList.remove("hidden");
  }
}

search.addEventListener("input", () => {
  clearTimeout(timer);
  const q = search.value.trim();

  if (q.length < 2) {
    results.classList.add("hidden");
    searchStatus.textContent = "";
    return;
  }

  timer = setTimeout(() => doSearch(q), 350);
});

newSearch.addEventListener("click", () => {
  dashboard.classList.add("hidden");
  emptyState.classList.remove("hidden");
  search.value = "";
  search.focus();
});

async function loadDashboard(id) {
  results.classList.add("hidden");
  searchStatus.textContent = "Carregando cliente...";
  dashboard.classList.add("loading");

  try {
    const response = await fetch(`/api/clientes/${encodeURIComponent(id)}/dashboard`);
    const data = await response.json();

    if (!response.ok) throw new Error(data.error || "Falha ao carregar cliente");

    renderDashboard(data);
    emptyState.classList.add("hidden");
    dashboard.classList.remove("hidden");
  } catch (error) {
    alert(error.message);
  } finally {
    dashboard.classList.remove("loading");
    searchStatus.textContent = "";
  }
}

function renderDashboard(data) {
  const c = data.cliente;
  document.getElementById("customer-name").textContent = c.nome || "Cliente";
  document.getElementById("customer-id").textContent = `ID ${c.id}`;

  const status = document.getElementById("customer-status");
  status.textContent = c.ativo === "S" ? "ATIVO" : "INATIVO";
  status.className = `badge ${c.ativo === "S" ? "" : "off"}`;

  const endereco = [
    c.endereco?.logradouro,
    c.endereco?.numero,
    c.endereco?.complemento,
    c.endereco?.bairro,
    c.endereco?.cep
  ].filter(Boolean).join(", ");

  document.getElementById("personal-data").innerHTML =
    kv("CPF/CNPJ", c.cpfCnpj) +
    kv("Telefone", c.telefone) +
    kv("WhatsApp", c.whatsapp) +
    kv("E-mail", c.email) +
    kv("Endereço", endereco) +
    kv("Cadastro", dateBR(c.dataCadastro)) +
    kv("Última atualização", c.ultimaAtualizacao);

  const contratos = data.contratos || [];
  const principal = contratos[0];

  document.getElementById("network-data").innerHTML = principal ? `
    <div class="network-stat"><span>Status internet</span><strong>${esc(principal.statusInternet || principal.status || "—")}</strong></div>
    <div class="network-stat"><span>Plano</span><strong>${esc(principal.plano || "—")}</strong></div>
    <div class="network-stat"><span>Ativação</span><strong>${esc(dateBR(principal.dataAtivacao))}</strong></div>
    <div class="network-stat"><span>Contrato</span><strong>#${esc(principal.id)}</strong></div>
    <div class="network-placeholder">Uptime, IP, PPPoE, MAC, sinal e equipamentos serão adicionados quando validarmos as rotas de rede do IXC em modo somente leitura.</div>
  ` : '<div class="empty-row">Nenhum contrato encontrado</div>';

  const titles = flattenTitles(data.financeiro);
  const hoje = new Date();
  hoje.setHours(0,0,0,0);

  const vencidos = titles.filter((t) => {
    if (!t.vencimento) return false;
    const [y,m,d] = t.vencimento.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    return dt < hoje && !t.pagamento;
  });

  const aberto = titles.reduce((acc, t) => {
    const v = Number(String(t.valor || "0").replace(",", "."));
    return acc + (Number.isFinite(v) ? v : 0);
  }, 0);

  document.getElementById("finance-summary").innerHTML = `
    <div class="metric"><span>Títulos</span><strong>${titles.length}</strong></div>
    <div class="metric"><span>Vencidos</span><strong>${vencidos.length}</strong></div>
    <div class="metric"><span>Valor listado</span><strong>${money(aberto)}</strong></div>
    <div class="metric"><span>Contratos</span><strong>${contratos.length}</strong></div>
  `;

  document.getElementById("contracts-count").textContent = `${contratos.length} encontrado(s)`;
  document.getElementById("contracts").innerHTML = contratos.length ? `
    <table class="data-table">
      <thead><tr><th>ID</th><th>Status</th><th>Internet</th><th>Plano</th><th>Ativação</th></tr></thead>
      <tbody>${contratos.map((x) => `
        <tr>
          <td>#${esc(x.id)}</td>
          <td>${esc(x.status || "—")}</td>
          <td>${esc(x.statusInternet || "—")}</td>
          <td>${esc(x.plano || "—")}</td>
          <td>${esc(dateBR(x.dataAtivacao))}</td>
        </tr>
      `).join("")}</tbody>
    </table>
  ` : '<div class="empty-row">Nenhum contrato encontrado</div>';

  document.getElementById("titles-count").textContent = `${titles.length} encontrado(s)`;
  document.getElementById("titles").innerHTML = titles.length ? `
    <table class="data-table">
      <thead><tr><th>Contrato</th><th>Status</th><th>Vencimento</th><th>Valor</th><th>Pagamento</th></tr></thead>
      <tbody>${titles.map((t) => `
        <tr>
          <td>#${esc(t.contratoId)}</td>
          <td>${esc(t.status || "—")}</td>
          <td>${esc(dateBR(t.vencimento))}</td>
          <td>${esc(money(t.valor))}</td>
          <td>${esc(dateBR(t.pagamento))}</td>
        </tr>
      `).join("")}</tbody>
    </table>
  ` : '<div class="empty-row">Nenhum título encontrado</div>';
}
