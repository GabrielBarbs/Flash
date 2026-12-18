import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ClipboardCheck,
  FilePlus2,
  History,
  LoaderCircle,
  RefreshCw,
  Search,
  ShieldCheck,
  Smartphone,
  Wifi,
  XCircle,
} from "lucide-react";
import {
  createInstallationOrder,
  getInstallationOrders,
  getSmartOLTOnus,
  updateInstallationOrder,
} from "./api";

function normalize(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function text(value, fallback = "Não informado") {
  const result = String(value ?? "").trim();
  return result || fallback;
}

function getStatus(onu) {
  return text(onu?.status, "Desconhecido").toLowerCase();
}

function statusLabel(status) {
  const value = String(status || "").toLowerCase();
  if (value.includes("online") || value.includes("up")) return "Online";
  if (value.includes("los")) return "LOS / sem sinal";
  if (value.includes("offline") || value.includes("down")) return "Offline";
  return text(status, "Desconhecido");
}

function statusTone(status) {
  const value = String(status || "").toLowerCase();
  if (value.includes("online") || value.includes("up")) return "success";
  if (value.includes("los") || value.includes("offline") || value.includes("down")) return "danger";
  return "warning";
}

function locationLabel(onu) {
  const olt = onu?.oltName || onu?.olt_name || onu?.oltId;
  const board = onu?.board;
  const port = onu?.port || onu?.ponPort;
  const onuNumber = onu?.onu || onu?.onuNumber;
  const parts = [
    olt ? `OLT ${olt}` : "",
    board || port || onuNumber ? `PON ${[board, port, onuNumber].filter(Boolean).join("/")}` : "",
  ].filter(Boolean);
  return parts.join(" • ") || "Localização não informada";
}

function signalValue(onu) {
  return onu?.signalRx ?? onu?.sinalRx ?? onu?.rxPower ?? onu?.rx ?? null;
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString("pt-BR");
}

function SmartStatus({ status }) {
  const tone = statusTone(status);
  const Icon = tone === "success" ? CheckCircle2 : tone === "danger" ? XCircle : AlertCircle;
  return (
    <span className={`technician-status technician-status--${tone}`}>
      <Icon size={15} />
      {statusLabel(status)}
    </span>
  );
}

function CheckRow({ label, value, detail }) {
  return (
    <div className={`technician-check technician-check--${value ? "ok" : "pending"}`}>
      {value ? <CheckCircle2 size={17} /> : <AlertCircle size={17} />}
      <div>
        <strong>{label}</strong>
        <span>{detail}</span>
      </div>
    </div>
  );
}

function OrderStatus({ status }) {
  const labels = {
    rascunho: "Rascunho",
    em_validacao: "Em validação",
    aguardando_gestor: "Aguardando gestor",
    aprovada: "Aprovada",
    bloqueada: "Bloqueada",
  };
  return <span className={`technician-order-status technician-order-status--${status || "rascunho"}`}>{labels[status] || text(status)}</span>;
}

export default function TechnicianPage({ onNavigate }) {
  const [mode, setMode] = useState("consulta");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(null);
  const [activeOrder, setActiveOrder] = useState(null);
  const [message, setMessage] = useState("");
  const [orderForm, setOrderForm] = useState({
    clienteNome: "",
    clienteId: "",
    contratoId: "",
    endereco: "",
    tecnicoNome: "",
    observacoes: "",
  });
  const [state, setState] = useState({
    loading: true,
    saving: false,
    error: "",
    onus: [],
    ordens: [],
    collectedAt: "",
  });

  async function loadOnus(nextQuery = query) {
    setState((current) => ({ ...current, loading: true, error: "" }));
    try {
      const data = await getSmartOLTOnus(nextQuery);
      setState((current) => ({
        ...current,
        loading: false,
        error: "",
        onus: data.onus || [],
        collectedAt: data.collectedAt || new Date().toISOString(),
      }));
    } catch (error) {
      setState((current) => ({
        ...current,
        loading: false,
        error: error.message || "Não foi possível consultar a SmartOLT.",
      }));
    }
  }

  async function loadOrders() {
    try {
      const data = await getInstallationOrders(50);
      setState((current) => ({ ...current, ordens: data.ordens || [] }));
    } catch (error) {
      setState((current) => ({ ...current, error: error.message || "Não foi possível consultar o histórico." }));
    }
  }

  useEffect(() => {
    loadOnus("");
    loadOrders();
  }, []);

  const results = useMemo(() => {
    const value = normalize(query);
    if (!value) return state.onus;
    return state.onus.filter((onu) => normalize([
      onu.serial,
      onu.name,
      onu.uniqueExternalId,
      onu.oltId,
      onu.board,
      onu.port,
      onu.onu,
    ].join(" ")).includes(value));
  }, [query, state.onus]);

  function selectOnu(onu) {
    setSelected(onu);
    setMode("validacao");
    setMessage("");
  }

  function startOrder(onu = selected) {
    setOrderForm((current) => ({
      ...current,
      clienteNome: onu?.name || current.clienteNome,
      observacoes: onu ? `ONU ${onu.serial || onu.uniqueExternalId || "selecionada"} • ${locationLabel(onu)}` : current.observacoes,
    }));
    setActiveOrder(null);
    setMode("ordem");
    setMessage("");
  }

  function updateForm(field, value) {
    setOrderForm((current) => ({ ...current, [field]: value }));
  }

  async function submitOrder(event) {
    event.preventDefault();
    setState((current) => ({ ...current, saving: true, error: "" }));
    try {
      const data = await createInstallationOrder({
        clienteNome: orderForm.clienteNome,
        clienteId: orderForm.clienteId,
        contratoId: orderForm.contratoId,
        endereco: orderForm.endereco,
        tecnicoNome: orderForm.tecnicoNome,
        dados: {
          observacoes: orderForm.observacoes,
          onu: selected ? {
            serial: selected.serial,
            nome: selected.name,
            status: selected.status,
            localizacao: locationLabel(selected),
          } : null,
        },
      });
      setActiveOrder(data.ordem);
      setState((current) => ({
        ...current,
        saving: false,
        ordens: [data.ordem, ...current.ordens.filter((item) => item.id !== data.ordem.id)],
      }));
      setMessage("Rascunho salvo no histórico. O gestor ainda precisa revisar.");
      setMode("historico");
    } catch (error) {
      setState((current) => ({ ...current, saving: false, error: error.message || "Não foi possível salvar o rascunho." }));
    }
  }

  async function changeOrderStatus(order, status) {
    try {
      const data = await updateInstallationOrder(order.id, { status, etapaAtual: status === "em_validacao" ? "validacao" : order.etapaAtual });
      setActiveOrder(data.ordem);
      setState((current) => ({
        ...current,
        ordens: current.ordens.map((item) => item.id === data.ordem.id ? data.ordem : item),
      }));
      setMessage("Status da ordem atualizado.");
    } catch (error) {
      setState((current) => ({ ...current, error: error.message || "Não foi possível atualizar a ordem." }));
    }
  }

  const selectedStatus = getStatus(selected);
  const selectedSignal = signalValue(selected);
  const hasPosition = Boolean(selected && (selected.oltId || selected.board || selected.port || selected.onu));
  const isOnline = selectedStatus.includes("online") || selectedStatus.includes("up");

  return (
    <div className="technician-shell">
      <header className="technician-topbar">
        <button type="button" className="technician-back" onClick={() => onNavigate?.("clientes")}>
          <ArrowLeft size={17} />
          Dashboard
        </button>
        <div className="technician-brand">
          <Smartphone size={18} />
          <div>
            <strong>Área do técnico</strong>
            <span>Consultas, validações e ordens em campo</span>
          </div>
        </div>
        <span className="technician-readonly"><ShieldCheck size={14} /> Histórico protegido</span>
      </header>

      <main className="technician-content">
        <section className="technician-hero">
          <div>
            <span className="panel-kicker">Fase 2 • histórico operacional</span>
            <h1>Ferramentas do técnico</h1>
            <p>Consulte a ONU, faça a pré-validação e salve a ordem como rascunho para o gestor revisar.</p>
          </div>
          <ClipboardCheck size={34} />
        </section>

        <nav className="technician-tabs" aria-label="Ferramentas do técnico">
          <button type="button" className={mode === "consulta" ? "is-active" : ""} onClick={() => setMode("consulta")}>
            <Search size={16} /> Consultar ONU
          </button>
          <button type="button" className={mode === "validacao" ? "is-active" : ""} onClick={() => setMode("validacao")}>
            <ClipboardCheck size={16} /> Validar ONU
          </button>
          <button type="button" className={mode === "ordem" ? "is-active" : ""} onClick={() => startOrder()}>
            <FilePlus2 size={16} /> Nova ordem
          </button>
          <button type="button" className={mode === "historico" ? "is-active" : ""} onClick={() => { setMode("historico"); loadOrders(); }}>
            <History size={16} /> Histórico
          </button>
        </nav>

        <section className="technician-panel">
          {(mode === "consulta" || mode === "validacao") && (
            <>
              <div className="technician-panel-heading">
                <div>
                  <span className="panel-kicker">{mode === "consulta" ? "SmartOLT" : "Pré-validação"}</span>
                  <h2>{mode === "consulta" ? "Encontre a ONU pelo serial ou cliente" : "Confira os requisitos da ONU"}</h2>
                </div>
                <button type="button" className="technician-refresh" onClick={() => loadOnus(query)} disabled={state.loading}>
                  {state.loading ? <LoaderCircle className="technician-spin" size={16} /> : <RefreshCw size={16} />}
                  Atualizar
                </button>
              </div>

              <div className="technician-search">
                <Search size={18} />
                <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Serial, nome do cliente ou identificador" aria-label="Buscar ONU" />
              </div>

              {state.error && <div className="technician-error"><AlertCircle size={18} />{state.error}</div>}

              {mode === "consulta" && (
                <div className="technician-onu-list">
                  {state.loading && !state.onus.length ? (
                    <div className="technician-empty"><LoaderCircle className="technician-spin" size={22} /><span>Consultando ONUs na SmartOLT...</span></div>
                  ) : results.length ? results.slice(0, 80).map((onu, index) => (
                    <button type="button" className="technician-onu-card" key={onu.uniqueExternalId || onu.serial || onu.id || index} onClick={() => selectOnu(onu)}>
                      <div className="technician-onu-card__main">
                        <strong>{text(onu.name, "ONU sem cliente")}</strong>
                        <span>SN: {text(onu.serial)}</span>
                        <small>{locationLabel(onu)}</small>
                      </div>
                      <SmartStatus status={onu.status} />
                    </button>
                  )) : (
                    <div className="technician-empty"><Search size={22} /><span>Nenhuma ONU encontrada para essa busca.</span></div>
                  )}
                </div>
              )}

              {mode === "validacao" && (
                <div className="technician-validation">
                  {!selected ? (
                    <div className="technician-empty">
                      <ClipboardCheck size={22} />
                      <span>Selecione uma ONU na aba “Consultar ONU” para iniciar a validação.</span>
                      <button type="button" className="technician-action" onClick={() => setMode("consulta")}>Consultar ONU</button>
                    </div>
                  ) : (
                    <>
                      <div className="technician-selected">
                        <div>
                          <span className="panel-kicker">ONU selecionada</span>
                          <h3>{text(selected.name, "ONU sem cliente")}</h3>
                          <p>SN: <strong>{text(selected.serial)}</strong></p>
                        </div>
                        <SmartStatus status={selected.status} />
                      </div>
                      <div className="technician-check-list">
                        <CheckRow label="ONU localizada na SmartOLT" value={Boolean(selected.serial || selected.uniqueExternalId)} detail={text(selected.uniqueExternalId || selected.serial)} />
                        <CheckRow label="Status operacional" value={isOnline} detail={isOnline ? "A ONU está online." : `Status atual: ${statusLabel(selected.status)}`} />
                        <CheckRow label="Posição de rede identificada" value={hasPosition} detail={locationLabel(selected)} />
                        <CheckRow label="Sinal disponível" value={selectedSignal !== null && selectedSignal !== ""} detail={selectedSignal !== null && selectedSignal !== "" ? `${selectedSignal} dBm` : "A SmartOLT não retornou o sinal nesta consulta."} />
                      </div>
                      <div className="technician-note">
                        <AlertCircle size={16} />
                        Esta é uma pré-validação somente leitura. O técnico pode salvar um rascunho, mas a instalação ainda depende da revisão do gestor.
                      </div>
                      <button type="button" className="technician-action" onClick={() => startOrder(selected)}>Criar rascunho desta ONU</button>
                    </>
                  )}
                </div>
              )}
            </>
          )}

          {mode === "ordem" && (
            <>
              <div className="technician-panel-heading">
                <div>
                  <span className="panel-kicker">Rascunho</span>
                  <h2>Registrar ordem de instalação</h2>
                </div>
              </div>
              {state.error && <div className="technician-error"><AlertCircle size={18} />{state.error}</div>}
              <form className="technician-order-form" onSubmit={submitOrder}>
                <label><span>Nome do cliente</span><input required value={orderForm.clienteNome} onChange={(event) => updateForm("clienteNome", event.target.value)} placeholder="Nome completo ou razão social" /></label>
                <label><span>ID do cliente</span><input value={orderForm.clienteId} onChange={(event) => updateForm("clienteId", event.target.value)} placeholder="Opcional" /></label>
                <label><span>Número do contrato</span><input value={orderForm.contratoId} onChange={(event) => updateForm("contratoId", event.target.value)} placeholder="Opcional" /></label>
                <label className="technician-order-form__wide"><span>Endereço da instalação</span><input value={orderForm.endereco} onChange={(event) => updateForm("endereco", event.target.value)} placeholder="Rua, número, bairro e referência" /></label>
                <label><span>Técnico responsável</span><input value={orderForm.tecnicoNome} onChange={(event) => updateForm("tecnicoNome", event.target.value)} placeholder="Nome do técnico" /></label>
                <label className="technician-order-form__wide"><span>Observações iniciais</span><textarea value={orderForm.observacoes} onChange={(event) => updateForm("observacoes", event.target.value)} placeholder="Informações observadas antes da instalação" rows="4" /></label>
                {selected && <div className="technician-order-context"><strong>ONU vinculada:</strong> {text(selected.serial)} • {locationLabel(selected)}</div>}
                <div className="technician-order-actions">
                  <button type="button" className="technician-action technician-action--secondary" onClick={() => setMode("consulta")}>Cancelar</button>
                  <button type="submit" className="technician-action" disabled={state.saving}>{state.saving ? <LoaderCircle className="technician-spin" size={16} /> : <FilePlus2 size={16} />} Salvar rascunho</button>
                </div>
              </form>
            </>
          )}

          {mode === "historico" && (
            <>
              <div className="technician-panel-heading">
                <div>
                  <span className="panel-kicker">PostgreSQL</span>
                  <h2>Ordens salvas pelo técnico</h2>
                </div>
                <button type="button" className="technician-refresh" onClick={loadOrders}><RefreshCw size={16} /> Atualizar</button>
              </div>
              {message && <div className="technician-success"><CheckCircle2 size={18} />{message}</div>}
              <div className="technician-orders">
                {state.ordens.length ? state.ordens.map((order) => (
                  <article className="technician-order-card" key={order.id}>
                    <div className="technician-order-card__heading">
                      <div><span>Ordem #{order.id}</span><strong>{text(order.clienteNome, "Cliente não informado")}</strong></div>
                      <OrderStatus status={order.status} />
                    </div>
                    <div className="technician-order-card__details">
                      <span>{order.endereco || "Endereço pendente"}</span>
                      <span>{order.tecnicoNome || "Técnico pendente"}</span>
                      <span>Atualizada {formatDate(order.atualizadoEm)}</span>
                    </div>
                    <div className="technician-order-card__actions">
                      <button type="button" className="technician-action technician-action--secondary" onClick={() => { setActiveOrder(order); setMessage(""); }}>Ver resumo</button>
                      {order.status === "rascunho" && <button type="button" className="technician-action" onClick={() => changeOrderStatus(order, "em_validacao")}>Enviar para validação</button>}
                    </div>
                    {activeOrder?.id === order.id && (
                      <div className="technician-order-summary">
                        <strong>Dados registrados</strong>
                        <span>Cliente: {text(order.clienteNome)}</span>
                        <span>Contrato: {text(order.contratoId)}</span>
                        <span>Observações: {text(order.dados?.observacoes)}</span>
                        <small>Fotos e análise de latência entram na próxima etapa.</small>
                      </div>
                    )}
                  </article>
                )) : <div className="technician-empty"><History size={22} /><span>Nenhuma ordem salva ainda.</span><button type="button" className="technician-action" onClick={() => setMode("ordem")}>Criar primeira ordem</button></div>}
              </div>
            </>
          )}

          <footer className="technician-footer">
            <span>{mode === "historico" ? `${state.ordens.length} ordem(ns) no histórico` : `${state.onus.length} ONU(s) carregada(s)`}</span>
            {state.collectedAt && mode !== "historico" && <span>SmartOLT atualizado em {formatDate(state.collectedAt)}</span>}
          </footer>
        </section>
      </main>
    </div>
  );
}
