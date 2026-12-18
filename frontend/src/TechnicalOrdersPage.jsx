import { useEffect, useMemo, useState } from "react";
import { AlertCircle, RefreshCw, Search, UserCheck, Wifi } from "lucide-react";
import {
  assignTechnicalOrder,
  getMyTechnicalOrders,
  getOpenTechnicalOrders,
  getTechnicalProfilesForAssignment,
} from "./api";

function isFiberInstallation(order) {
  const value = `${order.tipo || ""} ${order.mensagem || ""}`.toLowerCase();
  return value.includes("instala") && value.includes("fibra");
}

function normalizeSearch(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function clientLabel(order) {
  const id = order.clienteId || "?";
  const name = order.clienteNome || "Nome não informado";
  return `${id} - ${name}`;
}

function matchesOrder(order, query) {
  const normalized = normalizeSearch(query);
  if (!normalized) return true;

  return [
    order.ixcOsId,
    order.clienteId,
    order.clienteNome,
  ].some((value) => normalizeSearch(value).includes(normalized));
}

function OrderSearch({ value, onChange }) {
  return (
    <label className="technical-orders-search">
      <Search size={16} />
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Pesquisar por O.S., ID do cliente ou nome"
        aria-label="Pesquisar ordens"
      />
      {value && <button type="button" onClick={() => onChange("")} aria-label="Limpar pesquisa">×</button>}
    </label>
  );
}

function WorkOrderCard({ order }) {
  return (
    <article className="technical-order-card">
      <div className="technical-order-card__heading">
        <div>
          <span className="panel-kicker">O.S. #{order.ixcOsId}</span>
          <h3>{clientLabel(order)}</h3>
        </div>
        <span className={`technical-order-badge ${isFiberInstallation(order) ? "is-fiber" : ""}`}>
          {isFiberInstallation(order) ? "Instalação fibra" : "O.S. técnica"}
        </span>
      </div>
      <div className="technical-order-meta">
        <span><strong>Tipo:</strong> {order.tipo || "Não informado"}</span>
        <span><strong>Endereço:</strong> {order.endereco || "Não informado"}</span>
        <span><strong>Agenda:</strong> {order.dataAgenda || "Sem agenda"}</span>
      </div>
      {order.mensagem && <p className="technical-order-description">{order.mensagem}</p>}
      {isFiberInstallation(order) && <div className="technical-order-note"><Wifi size={15} /> Formulário de instalação será aberto na próxima etapa.</div>}
    </article>
  );
}

export function TechnicianOrdersPage() {
  const [state, setState] = useState({ loading: true, error: "", ordens: [] });
  const [search, setSearch] = useState("");

  async function load() {
    setState((current) => ({ ...current, loading: true, error: "" }));
    try {
      const data = await getMyTechnicalOrders();
      setState({ loading: false, error: "", ordens: data.ordens || [] });
    } catch (error) {
      setState((current) => ({ ...current, loading: false, error: error.message }));
    }
  }

  useEffect(() => {
    load();
  }, []);

  const visibleOrders = useMemo(
    () => state.ordens.filter((order) => matchesOrder(order, search)),
    [state.ordens, search]
  );

  return (
    <section className="technical-orders-page">
      <div className="technical-orders-heading">
        <div><span className="panel-kicker">Minhas atividades</span><h1>Ordens de serviço atribuídas</h1><p>Estas são as O.S. vinculadas ao seu ID do ponto eletrônico.</p></div>
        <button className="icon-button" type="button" onClick={load} aria-label="Atualizar"><RefreshCw size={17} /></button>
      </div>
      <OrderSearch value={search} onChange={setSearch} />
      {state.error && <div className="error-banner"><AlertCircle size={17} />{state.error}</div>}
      {state.loading ? <div className="center-state"><span>Consultando O.S...</span></div> : visibleOrders.length ? <div className="technical-orders-list">{visibleOrders.map((order) => <WorkOrderCard key={order.id} order={order} />)}</div> : <div className="panel technical-orders-empty">{search ? "Nenhuma O.S. encontrada para essa pesquisa." : "Nenhuma O.S foi vinculada ao seu ID."}</div>}
    </section>
  );
}

export function ManagerOrdersPage() {
  const [state, setState] = useState({ loading: true, saving: "", error: "", ordens: [], tecnicos: [] });
  const [search, setSearch] = useState("");

  async function load() {
    setState((current) => ({ ...current, loading: true, error: "" }));
    try {
      const [orders, technicians] = await Promise.all([getOpenTechnicalOrders(), getTechnicalProfilesForAssignment()]);
      setState({ loading: false, saving: "", error: "", ordens: orders.ordens || [], tecnicos: technicians.tecnicos || [] });
    } catch (error) {
      setState((current) => ({ ...current, loading: false, error: error.message }));
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function assign(order, tecnicoId) {
    if (!tecnicoId) return;
    setState((current) => ({ ...current, saving: order.ixcOsId, error: "" }));
    try {
      const data = await assignTechnicalOrder(order.ixcOsId, tecnicoId);
      setState((current) => ({
        ...current,
        saving: "",
        ordens: current.ordens.map((item) => item.ixcOsId === order.ixcOsId ? data.ordem : item),
      }));
    } catch (error) {
      setState((current) => ({ ...current, saving: "", error: error.message }));
    }
  }

  const visibleOrders = useMemo(
    () => state.ordens.filter((order) => matchesOrder(order, search)),
    [state.ordens, search]
  );

  return (
    <section className="technical-orders-page">
      <div className="technical-orders-heading">
        <div><span className="panel-kicker">Gestão operacional</span><h1>O.S. abertas do IXC</h1><p>Pesquise por número da O.S., ID do cliente ou nome completo.</p></div>
        <button className="icon-button" type="button" onClick={load} aria-label="Atualizar"><RefreshCw size={17} /></button>
      </div>
      <OrderSearch value={search} onChange={setSearch} />
      {state.error && <div className="error-banner"><AlertCircle size={17} />{state.error}</div>}
      {state.loading ? <div className="center-state"><span>Consultando O.S. abertas no IXC...</span></div> : (
        <div className="technical-orders-list">
          {visibleOrders.length ? visibleOrders.map((order) => (
            <article className="technical-order-card" key={order.ixcOsId}>
              <div className="technical-order-card__heading">
                <div><span className="panel-kicker">O.S. #{order.ixcOsId}</span><h3>{clientLabel(order)}</h3></div>
                <span className={`technical-order-badge ${order.tecnicoId ? "is-assigned" : ""}`}>{order.tecnicoId ? "Atribuída" : "Sem técnico"}</span>
              </div>
              <div className="technical-order-meta">
                <span><strong>Tipo:</strong> {order.tipo || "Não informado"}</span>
                <span><strong>Endereço:</strong> {order.endereco || "Não informado"}</span>
                <span><strong>Agenda:</strong> {order.dataAgenda || "Sem agenda"}</span>
              </div>
              {order.mensagem && <p className="technical-order-description">{order.mensagem}</p>}
              <div className="technical-order-assign">
                <UserCheck size={16} />
                <select value={order.tecnicoId || ""} disabled={state.saving === order.ixcOsId} onChange={(event) => assign(order, event.target.value)}>
                  <option value="">Vincular ao técnico...</option>
                  {state.tecnicos.map((tecnico) => <option key={tecnico.pontoId} value={tecnico.pontoId}>{tecnico.nome} • ID {tecnico.pontoId}</option>)}
                </select>
                {state.saving === order.ixcOsId && <span>Salvando...</span>}
              </div>
            </article>
          )) : <div className="panel technical-orders-empty">{search ? "Nenhuma O.S. encontrada para essa pesquisa." : "Nenhuma O.S. aberta encontrada no IXC."}</div>}
        </div>
      )}
    </section>
  );
}
