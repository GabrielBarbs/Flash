import { useEffect, useState } from "react";
import { ClipboardList, Link2, MapPin, RefreshCw, ShieldCheck } from "lucide-react";
import { getCustomerRequests, linkCustomerRequest } from "./api";

const STATUS_LABELS = {
  solicitada: "Aguardando O.S.",
  os_vinculada: "O.S. vinculada",
  em_execucao: "Em execução",
  concluida: "Concluída",
  cancelada: "Cancelada",
};

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("pt-BR");
}

function statusClass(status) {
  return "customer-request-status customer-request-status--" + String(status || "solicitada").replace(/_/g, "-");
}

export default function CustomerRequestsPage() {
  const [filter, setFilter] = useState("todos");
  const [requests, setRequests] = useState([]);
  const [osInputs, setOsInputs] = useState({});
  const [state, setState] = useState({ loading: true, saving: "", error: "" });

  async function load(showLoading = false) {
    setState((current) => ({ ...current, loading: showLoading || current.loading, error: "" }));
    try {
      const data = await getCustomerRequests(filter);
      setRequests(data.solicitacoes || []);
      setState((current) => ({ ...current, loading: false }));
    } catch (error) {
      setState({ loading: false, saving: "", error: error.message || "Não foi possível carregar as solicitações." });
    }
  }

  useEffect(() => {
    load(true);
    const timer = window.setInterval(() => load(false), 20000);
    return () => window.clearInterval(timer);
  }, [filter]);

  async function handleLink(request) {
    const ixcOsId = String(osInputs[request.id] || "").trim();
    if (!ixcOsId) {
      setState((current) => ({ ...current, error: "Informe o ID da O.S. antes de vincular." }));
      return;
    }

    setState((current) => ({ ...current, saving: request.id, error: "" }));
    try {
      await linkCustomerRequest(request.id, ixcOsId);
      setOsInputs((current) => ({ ...current, [request.id]: "" }));
      await load(false);
      setState((current) => ({ ...current, saving: "" }));
    } catch (error) {
      setState((current) => ({ ...current, saving: "", error: error.message || "Não foi possível vincular a O.S." }));
    }
  }

  return (
    <div className="technical-admin-page customer-requests-page">
      <div className="technical-admin-heading">
        <div>
          <span className="panel-kicker">Área técnica</span>
          <h1>Solicitações de clientes</h1>
          <p>Gerencie solicitações de clientes que precisam de uma O.S. aberta manualmente no IXC.</p>
        </div>
        <button className="icon-button" type="button" onClick={() => load(true)} aria-label="Atualizar">
          <RefreshCw size={18} />
        </button>
      </div>

      <div className="customer-request-filters" role="tablist" aria-label="Filtrar solicitações">
        {[
          ["todos", "Todas"],
          ["solicitada", "Aguardando O.S."],
          ["os_vinculada", "O.S. vinculada"],
          ["em_execucao", "Em execução"],
          ["concluida", "Concluídas"],
        ].map(([value, label]) => (
          <button
            type="button"
            role="tab"
            aria-selected={filter === value}
            className={filter === value ? "is-active" : ""}
            key={value}
            onClick={() => setFilter(value)}
          >
            {label}
          </button>
        ))}
      </div>

      {state.error && <div className="error-banner">{state.error}</div>}

      <div className="customer-request-list">
        {state.loading ? (
          <div className="center-state"><span>Carregando solicitações...</span></div>
        ) : requests.length ? (
          requests.map((request) => (
            <article className="panel customer-request-card" key={request.id}>
              <div className="customer-request-card__header">
                <div>
                  <span className="panel-kicker">{request.tipo === "troca_plano" ? "Troca de plano" : "Alteração de rede Wi‑Fi"} #{request.id}</span>
                  <h2>{request.clienteNome || "Cliente não identificado"}</h2>
                </div>
                <span className={statusClass(request.status)}>{STATUS_LABELS[request.status] || request.status}</span>
              </div>

              <div className="customer-request-card__grid">
                <div><small>CPF/CNPJ</small><strong>{request.cpfCnpj || "Não informado"}</strong></div>
                {request.tipo === "troca_plano" ? (
                  <>
                    <div><small>Modelo de serviço</small><strong>{request.modeloServico || "Não informado"}</strong></div>
                    <div><small>Banda solicitada</small><strong>{request.banda || "Não informada"}</strong></div>
                  </>
                ) : (
                  <div><small>Novo nome da rede</small><strong>{request.novoNome}</strong></div>
                )}
                <div className="customer-request-card__wide"><small>Endereço</small><strong><MapPin size={14} /> {request.endereco || "Não informado"}</strong></div>
                <div><small>Solicitada em</small><strong>{formatDate(request.solicitadoEm)}</strong></div>
                <div><small>O.S. vinculada</small><strong>{request.ixcOsId || "Ainda não vinculada"}</strong></div>
              </div>

              {request.status === "solicitada" && (
                <div className="customer-request-link">
                  <label>
                    <span>ID da O.S. aberta no IXC</span>
                    <input
                      inputMode="numeric"
                      value={osInputs[request.id] || ""}
                      onChange={(event) => setOsInputs((current) => ({ ...current, [request.id]: event.target.value }))}
                      placeholder="Digite o ID da O.S."
                    />
                  </label>
                  <button type="button" className="primary-button" disabled={state.saving === request.id} onClick={() => handleLink(request)}>
                    <Link2 size={16} />
                    {state.saving === request.id ? "Vinculando..." : "Vincular O.S."}
                  </button>
                </div>
              )}

              {request.status === "concluida" && (
                <div className="customer-request-release">
                  <ShieldCheck size={17} />
                  <span>O.S. finalizada. A solicitação foi concluída e o cliente será atualizado conforme o serviço executado.</span>
                </div>
              )}
            </article>
          ))
        ) : (
          <div className="center-state customer-request-empty">
            <ClipboardList size={26} />
            <strong>Nenhuma solicitação encontrada</strong>
            <span>As novas solicitações de alteração de rede ou troca de plano aparecerão aqui.</span>
          </div>
        )}
      </div>
    </div>
  );
}
