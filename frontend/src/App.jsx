import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  BadgeCheck,
  CalendarDays,
  CircleDollarSign,
  CreditCard,
  FileText,
  Gauge,
  HardDrive,
  Mail,
  MapPin,
  Network,
  Phone,
  Search,
  ShieldCheck,
  UserRound,
  Wifi,
  WifiOff,
  Users,
  Wrench,
  Boxes,
  X,
} from "lucide-react";
import { getCustomerDashboard, getOfflineCustomers, getOfflineHistory, searchCustomers } from "./api";

function parseMoney(value) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0;
  }

  const raw = String(value ?? "0").trim();

  if (!raw) return 0;

  // IXC normalmente retorna decimal com ponto, ex.: "300.00".
  // Também aceita formato brasileiro, ex.: "1.234,56".
  let normalized = raw;

  if (raw.includes(",") && raw.includes(".")) {
    normalized = raw.replace(/\./g, "").replace(",", ".");
  } else if (raw.includes(",")) {
    normalized = raw.replace(",", ".");
  }

  const number = Number(normalized);
  return Number.isFinite(number) ? number : 0;
}

function formatMoney(value) {
  const number = typeof value === "number" ? value : parseMoney(value);

  return number.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function formatDate(value) {
  if (!value || value === "0000-00-00") return "—";

  const date = String(value).split(" ")[0];
  const parts = date.split("-");

  if (parts.length !== 3) return value;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function formatDuration(value) {
  const numericValue = Number(value);

  if (!Number.isFinite(numericValue)) {
    return value || "—";
  }

  const seconds = Math.max(0, Math.floor(numericValue));
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = seconds % 60;

  if (seconds < 60) {
    return `${remainingSeconds}s`;
  }

  const parts = [];
  if (days) parts.push(`${days}d`);
  if (hours || days) parts.push(`${hours}h`);
  parts.push(`${minutes}min`);
  if (!days && !hours && remainingSeconds) parts.push(`${remainingSeconds}s`);

  return parts.join(" ");
}

function parseIXCDateTime(value) {
  if (!value) return null;
  const normalized = String(value).replace(" ", "T");
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatOfflineDuration(lastDisconnect) {
  const start = parseIXCDateTime(lastDisconnect);
  if (!start) return "Tempo indisponível";

  const seconds = Math.max(0, Math.floor((Date.now() - start.getTime()) / 1000));
  return formatDuration(seconds);
}

function truncateText(value, max = 180) {
  const text = String(value || "").trim();
  if (!text) return "Sem descrição";
  return text.length > max ? `${text.slice(0, max).trim()}…` : text;
}

function classNames(...values) {
  return values.filter(Boolean).join(" ");
}

let alertAudioContext = null;

function getAlertAudioContext() {
  if (typeof window === "undefined") return null;
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return null;

  if (!alertAudioContext) {
    try {
      alertAudioContext = new AudioContextClass();
    } catch {
      return null;
    }
  }

  return alertAudioContext;
}

function unlockAlertAudio() {
  const context = getAlertAudioContext();
  if (context?.state === "suspended") {
    context.resume().catch(() => {});
  }
}

function playOfflineAlertSound() {
  const context = getAlertAudioContext();
  if (!context) return;

  if (context.state === "suspended") {
    context.resume().catch(() => {});
  }

  const start = context.currentTime + 0.02;
  const notes = [
    { frequency: 980, offset: 0, duration: 0.14 },
    { frequency: 740, offset: 0.18, duration: 0.2 },
  ];

  for (const note of notes) {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(note.frequency, start + note.offset);
    gain.gain.setValueAtTime(0.0001, start + note.offset);
    gain.gain.exponentialRampToValueAtTime(0.24, start + note.offset + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + note.offset + note.duration);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(start + note.offset);
    oscillator.stop(start + note.offset + note.duration + 0.03);
  }
}

function getUptimeTone(value, online) {
  if (!online) return "danger";

  const seconds = Number(value);
  if (!Number.isFinite(seconds)) return "neutral";
  if (seconds < 3600) return "danger";
  if (seconds < 86400) return "warning";
  return "success";
}

function getConnectionLabel(loginRede, principal) {
  if (loginRede) return loginRede.online === "S" ? "Online" : "Offline";
  return principal?.statusInternet || principal?.status || "—";
}

function translateRadiusCause(value) {
  const raw = String(value || "").trim();
  if (!raw) return "Não informado";

  const key = raw.toLowerCase().replace(/[_\\s]+/g, "-");
  const map = {
    "user-request": "Encerrado pelo cliente",
    "lost-carrier": "Perda de sinal / portadora",
    "lost-service": "Perda de serviço",
    "idle-timeout": "Timeout por inatividade",
    "session-timeout": "Tempo limite da sessão",
    "admin-reset": "Reset administrativo",
    "admin-reboot": "Reinício administrativo",
    "port-error": "Erro de porta",
    "nas-error": "Erro no concentrador",
    "nas-request": "Encerrado pelo concentrador",
    "nas-reboot": "Reinício do concentrador",
    "port-unneeded": "Porta não necessária",
    "service-unavailable": "Serviço indisponível",
    "callback": "Callback",
    "user-error": "Erro do usuário",
    "host-request": "Solicitação do host"
  };

  return map[key] || raw;
}

function translateStatus(value) {
  const map = {
    A: "Ativo",
    I: "Inativo",
    S: "Sim",
    N: "Não"
  };
  return map[value] || value || "—";
}

function OperationalKpi({ icon: Icon, label, value, tone = "neutral", helper }) {
  return (
    <div className={classNames("operational-kpi", `tone-${tone}`)}>
      <div className="operational-kpi__icon"><Icon size={17} /></div>
      <div className="operational-kpi__body">
        <span>{label}</span>
        <strong>{value}</strong>
        {helper && <small>{helper}</small>}
      </div>
    </div>
  );
}

function DiagnosticGroup({ title, icon: Icon, children, tone = "neutral" }) {
  return (
    <section className={classNames("diagnostic-group", `tone-${tone}`)}>
      <header className="diagnostic-group__header">
        <div>
          <span>{title}</span>
        </div>
        <Icon size={16} />
      </header>
      <div className="diagnostic-group__body">
        {children}
      </div>
    </section>
  );
}

function InfoItem({ icon: Icon, label, value, wide = false }) {
  return (
    <div className={classNames("info-item", wide && "info-item--wide")}>
      <div className="info-icon"><Icon size={16} /></div>
      <div>
        <span>{label}</span>
        <strong>{value || "—"}</strong>
      </div>
    </div>
  );
}

function StatusBadge({ active, children }) {
  return (
    <span className={classNames("status-badge", active ? "is-active" : "is-muted")}>
      <span className="status-dot" />
      {children}
    </span>
  );
}

function Sidebar({ activeModule = "clientes", onModuleChange }) {
  const items = [
    { key: "clientes", label: "Clientes", icon: Users, enabled: true },
    { key: "financeiro", label: "Financeiro", icon: CircleDollarSign, enabled: false },
    { key: "rede", label: "Clientes offline", icon: Network, enabled: true },
    { key: "historico", label: "Histórico de quedas", icon: Activity, enabled: true },
    { key: "chamados", label: "Chamados", icon: Wrench, enabled: false },
    { key: "equipamentos", label: "Equipamentos", icon: Boxes, enabled: false },
  ];

  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <div className="brand-mark brand-mark--small">F</div>
        <div>
          <strong>Flash</strong>
          <span>Operação interna</span>
        </div>
      </div>

      <nav className="sidebar-nav">
        {items.map(({ key, label, icon: Icon, enabled }) => (
          <button
            key={key}
            className={classNames("sidebar-item", activeModule === key && "is-active")}
            type="button"
            disabled={!enabled}
            onClick={() => enabled && onModuleChange?.(key)}
          >
            <Icon size={16} />
            <span>{label}</span>
            {!enabled && <small>em breve</small>}
          </button>
        ))}
      </nav>

      <div className="sidebar-footer">
        <ShieldCheck size={14} />
        <span>IXC • somente leitura</span>
      </div>
    </aside>
  );
}

function SearchScreen({ onSelect, hideSidebar = false }) {
  const [query, setQuery] = useState("");
  const [state, setState] = useState({ loading: false, error: "", results: [], total: 0 });

  useEffect(() => {
    const value = query.trim();

    if (value.length < 2) {
      setState({ loading: false, error: "", results: [], total: 0 });
      return;
    }

    const timer = setTimeout(async () => {
      setState((current) => ({ ...current, loading: true, error: "" }));

      try {
        const data = await searchCustomers(value);
        setState({
          loading: false,
          error: "",
          results: data.clientes || [],
          total: Number(data.total || 0),
        });
      } catch (error) {
        setState({
          loading: false,
          error: error.message,
          results: [],
          total: 0,
        });
      }
    }, 320);

    return () => clearTimeout(timer);
  }, [query]);

  const content = (
      <main className="search-page">
      <section className="hero">
        <div className="brand-mark">F</div>
        <p className="eyebrow">Flash • Operação</p>
        <h1>Cliente 360</h1>
        <p className="hero-copy">
          Encontre qualquer cliente e visualize cadastro, contratos,
          financeiro e conectividade em um único painel.
        </p>

        <div className="search-box">
          <Search size={21} />
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Pesquise pelo nome do cliente..."
          />
          <span>{state.loading ? "Buscando..." : query.trim().length >= 2 ? `${state.total} encontrados` : "Digite 2+ caracteres"}</span>
        </div>

        {state.error && (
          <div className="error-banner">
            <AlertCircle size={18} />
            {state.error}
          </div>
        )}

        {state.results.length > 0 && (
          <div className="search-results">
            {state.results.map((customer) => (
              <button
                className="result-row"
                key={customer.id}
                onClick={() => onSelect(customer.id)}
              >
                <div className="result-avatar">
                  {customer.nome?.trim()?.charAt(0) || "?"}
                </div>
                <div className="result-main">
                  <strong>{customer.nome}</strong>
                  <span>
                    ID {customer.id}
                    {customer.telefone ? ` • ${customer.telefone}` : ""}
                  </span>
                </div>
                <StatusBadge active={customer.ativo === "S"}>
                  {customer.ativo === "S" ? "Ativo" : "Inativo"}
                </StatusBadge>
              </button>
            ))}
          </div>
        )}
      </section>

      </main>
  );

  if (hideSidebar) return content;

  return (
    <div className="app-layout">
      <Sidebar activeModule="clientes" />
      {content}
    </div>
  );
}

function Metric({ label, value, icon: Icon, accent = false }) {
  return (
    <div className={classNames("metric-card", accent && "metric-card--accent")}>
      <div className="metric-icon"><Icon size={18} /></div>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function OfflineCustomersPage({ onBackToClients, onSelect, onNavigate }) {
  const [state, setState] = useState({ loading: true, error: "", data: null });
  const [period, setPeriod] = useState("today");
  const [sort, setSort] = useState({ key: null, direction: "asc" });

  useEffect(() => {
    let active = true;

    async function load() {
      try {
        const data = await getOfflineCustomers();
        if (active) setState({ loading: false, error: "", data });
      } catch (error) {
        if (active) setState({ loading: false, error: error.message, data: null });
      }
    }

    load();
    return () => { active = false; };
  }, []);

  const clientes = state.data?.clientes || [];

  const clientesVisiveis = useMemo(() => {
    const now = Date.now();
    const inicioHoje = new Date();
    inicioHoje.setHours(0, 0, 0, 0);

    const inicioPorPeriodo = {
      today: inicioHoje.getTime(),
      day: now - (24 * 60 * 60 * 1000),
      week: now - (7 * 24 * 60 * 60 * 1000),
      all: null,
    };

    const inicio = inicioPorPeriodo[period];

    const filtrados = clientes.filter((item) => {
      if (!inicio) return true;
      const data = parseIXCDateTime(item.fimSessao);
      return data && data.getTime() >= inicio;
    });

    if (!sort.key) return filtrados;

    const valor = (item) => {
      if (sort.key === "offline") {
        const inicioOffline = parseIXCDateTime(item.fimSessao);
        return inicioOffline ? Math.max(0, now - inicioOffline.getTime()) : -1;
      }
      if (sort.key === "lastSession") {
        return parseIXCDateTime(item.fimSessao)?.getTime() || 0;
      }
      return String(item[sort.key] || "").toLocaleLowerCase("pt-BR");
    };

    return [...filtrados].sort((a, b) => {
      const primeiro = valor(a);
      const segundo = valor(b);
      const resultado = typeof primeiro === "number"
        ? primeiro - segundo
        : primeiro.localeCompare(segundo, "pt-BR");

      return sort.direction === "asc" ? resultado : -resultado;
    });
  }, [clientes, period, sort]);

  function ordenar(key) {
    setSort((atual) => ({
      key,
      direction: atual.key === key && atual.direction === "asc" ? "desc" : "asc",
    }));
  }

  function cabecalhoOrdenavel(key, label) {
    const ativo = sort.key === key;
    const indicador = ativo ? (sort.direction === "asc" ? "↑" : "↓") : "↕";

    return (
      <th>
        <button
          type="button"
          className={classNames("table-sort-button", ativo && "is-active")}
          onClick={() => ordenar(key)}
          title={ativo ? "Clique para inverter a ordem" : "Clique para ordenar"}
        >
          {label}<span>{indicador}</span>
        </button>
      </th>
    );
  }

  if (state.loading) {
    return (
      <div className="app-layout">
        <Sidebar activeModule="rede" onModuleChange={(module) => module === "clientes" ? onBackToClients() : onNavigate?.(module)} />
        <div className="center-state">
          <div className="loader" />
          <strong>Consultando clientes offline no IXC...</strong>
          <span>Leitura paginada de sessões PPPoE ativas.</span>
        </div>
      </div>
    );
  }

  return (
    <div className="app-layout">
      <Sidebar activeModule="rede" onModuleChange={(module) => module === "clientes" ? onBackToClients() : onNavigate?.(module)} />
      <main className="dashboard-page">
        <header className="dashboard-topbar">
          <button className="back-button" onClick={onBackToClients}>
            <ArrowLeft size={17} />
            Clientes
          </button>
          <div className="brand-inline">
            <div className="brand-mark brand-mark--small">F</div>
            <span>Clientes offline</span>
          </div>
          <div className="secure-label">
            <ShieldCheck size={16} />
            IXC • somente leitura
          </div>
        </header>

        <section className="customer-header">
          <div>
            <p className="eyebrow">Monitoramento de rede</p>
            <h1>Clientes offline</h1>
            <div className="customer-tags">
              <span className="id-chip">Sessões PPPoE ativas</span>
              <span className="id-chip">Atualização sob demanda</span>
            </div>
          </div>
          <div className="header-summary">
            <span>Última consulta</span>
            <strong>{state.data?.consultadoEm ? new Date(state.data.consultadoEm).toLocaleString("pt-BR") : "—"}</strong>
          </div>
        </section>

        {state.error ? (
          <div className="error-banner"><AlertCircle size={18} />{state.error}</div>
        ) : (
          <>
            <section className="operational-strip">
              <OperationalKpi icon={AlertCircle} label="Offline agora" value={state.data?.total || 0} tone={(state.data?.total || 0) ? "danger" : "success"} />
              <OperationalKpi icon={Users} label="No filtro" value={clientesVisiveis.length} />
              <OperationalKpi icon={Wifi} label="Filtro" value="PPPoE ativo" tone="neutral" />
              <OperationalKpi icon={ShieldCheck} label="Consulta" value="Somente leitura" tone="success" />
            </section>

            {state.data?.limitado && (
              <div className="error-banner">
                <AlertCircle size={18} />
                A lista foi limitada a 5.000 registros para proteger o IXC.
              </div>
            )}

            <article className="panel table-panel">
              <div className="panel-heading">
                <div>
                  <span className="panel-kicker">Tempo real</span>
                  <h2>Lista de clientes sem sessão</h2>
                </div>
                <span className="counter">{clientesVisiveis.length}</span>
              </div>

              <div className="offline-filters" aria-label="Filtrar por tempo offline">
                <button className={classNames("offline-filter", period === "today" && "is-active")} type="button" onClick={() => setPeriod("today")}>
                  Hoje <small>a partir de 00:00</small>
                </button>
                <button className={classNames("offline-filter", period === "day" && "is-active")} type="button" onClick={() => setPeriod("day")}>
                  24 horas
                </button>
                <button className={classNames("offline-filter", period === "week" && "is-active")} type="button" onClick={() => setPeriod("week")}>
                  7 dias
                </button>
                <button className={classNames("offline-filter", period === "all" && "is-active")} type="button" onClick={() => setPeriod("all")}>
                  Tempo todo
                </button>
              </div>

              <p className="offline-list-help">
                Clique no cabeçalho para ordenar. Clique no cliente para abrir o diagnóstico completo: tempo offline, ONU, motivo e ordem de serviço.
              </p>

              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      {cabecalhoOrdenavel("clienteNome", "Cliente")}
                      {cabecalhoOrdenavel("login", "Login")}
                      {cabecalhoOrdenavel("offline", "Tempo offline")}
                      {cabecalhoOrdenavel("lastSession", "Última sessão")}
                      {cabecalhoOrdenavel("concentrador", "PoP")}
                      {cabecalhoOrdenavel("ip", "IP anterior")}
                    </tr>
                  </thead>
                  <tbody>
                    {clientesVisiveis.map((item) => (
                      <tr
                        className="offline-row"
                        key={item.loginId || item.clienteId}
                        onClick={() => item.clienteId && onSelect(item.clienteId)}
                        title="Abrir diagnóstico do cliente"
                      >
                        <td>
                          <strong>{item.clienteNome || `Cliente #${item.clienteId}`}</strong>
                          <small className="table-secondary">ID {item.clienteId}</small>
                        </td>
                        <td>{item.login || "—"}</td>
                        <td><span className="offline-duration">{item.fimSessao ? formatOfflineDuration(item.fimSessao) : "Sem horário"}</span></td>
                        <td>{item.fimSessao || "Não informado"}</td>
                        <td>{item.concentrador || "—"}</td>
                        <td>{item.ip || "—"}</td>
                      </tr>
                    ))}
                    {!clientesVisiveis.length && (
                      <tr><td colSpan="6">Nenhum cliente se encaixa no período selecionado.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </article>
          </>
        )}
      </main>
    </div>
  );
}

function OfflineHistoryPage({ onBackToClients, onSelect, onNavigate }) {
  const [state, setState] = useState({ loading: true, error: "", data: null });
  const [period, setPeriod] = useState("today");
  const [sort, setSort] = useState({ key: "inicio", direction: "desc" });

  useEffect(() => {
    let active = true;

    async function load() {
      try {
        const data = await getOfflineHistory();
        if (active) setState({ loading: false, error: "", data });
      } catch (error) {
        if (active) setState({ loading: false, error: error.message, data: null });
      }
    }

    load();
    return () => { active = false; };
  }, []);

  const eventos = state.data?.eventos || [];

  const eventosVisiveis = useMemo(() => {
    const now = Date.now();
    const inicioHoje = new Date();
    inicioHoje.setHours(0, 0, 0, 0);

    const inicioPorPeriodo = {
      today: inicioHoje.getTime(),
      day: now - (24 * 60 * 60 * 1000),
      week: now - (7 * 24 * 60 * 60 * 1000),
      all: null,
    };

    const limite = inicioPorPeriodo[period];

    const filtrados = eventos.filter((evento) => {
      if (!evento.fim_offline) return false;
      if (!limite) return true;
      const inicio = new Date(evento.inicio_offline).getTime();
      return Number.isFinite(inicio) && inicio >= limite;
    });

    const valor = (evento) => {
      if (sort.key === "inicio") return new Date(evento.inicio_offline).getTime() || 0;
      if (sort.key === "fim") return new Date(evento.fim_offline).getTime() || 0;
      if (sort.key === "duracao") return Number(evento.duracao_seg || 0);
      return String(evento[sort.key] || "").toLocaleLowerCase("pt-BR");
    };

    return [...filtrados].sort((a, b) => {
      const av = valor(a);
      const bv = valor(b);
      const result = typeof av === "number" ? av - bv : av.localeCompare(bv, "pt-BR");
      return sort.direction === "asc" ? result : -result;
    });
  }, [eventos, period, sort]);

  function ordenar(key) {
    setSort((atual) => ({
      key,
      direction: atual.key === key && atual.direction === "asc" ? "desc" : "asc",
    }));
  }

  function cabecalho(key, label) {
    const ativo = sort.key === key;
    const indicador = ativo ? (sort.direction === "asc" ? "↑" : "↓") : "↕";
    return (
      <th>
        <button type="button" className={classNames("table-sort-button", ativo && "is-active")} onClick={() => ordenar(key)}>
          {label}<span>{indicador}</span>
        </button>
      </th>
    );
  }

  if (state.loading) {
    return (
      <div className="app-layout">
        <Sidebar activeModule="historico" onModuleChange={(module) => module === "clientes" ? onBackToClients() : onNavigate?.(module)} />
        <div className="center-state">
          <div className="loader" />
          <strong>Carregando histórico de quedas...</strong>
        </div>
      </div>
    );
  }

  const resumo = state.data?.resumo || {};

  return (
    <div className="app-layout">
      <Sidebar
        activeModule="historico"
        onModuleChange={(module) => module === "clientes" ? onBackToClients() : onNavigate?.(module)}
      />
      <main className="dashboard-page">
        <header className="dashboard-topbar">
          <button className="back-button" onClick={onBackToClients}>
            <ArrowLeft size={17} />
            Clientes
          </button>
          <div className="brand-inline">
            <div className="brand-mark brand-mark--small">F</div>
            <span>Histórico de quedas</span>
          </div>
          <div className="secure-label">
            <ShieldCheck size={16} />
            PostgreSQL local
          </div>
        </header>

        <section className="customer-header">
          <div>
            <p className="eyebrow">Monitoramento persistente</p>
            <h1>Clientes que caíram e voltaram</h1>
            <div className="customer-tags">
              <span className="id-chip">Radacct a cada 30s</span>
              <span className="id-chip">Polling a cada 60s</span>
              <span className="id-chip">Histórico local</span>
            </div>
          </div>
          <div className="header-summary">
            <span>Total de eventos</span>
            <strong>{resumo.total_eventos || 0}</strong>
          </div>
        </section>

        {state.error ? (
          <div className="error-banner"><AlertCircle size={18} />{state.error}</div>
        ) : (
          <>
            <section className="operational-strip">
              <OperationalKpi icon={Activity} label="Normalizados" value={resumo.normalizados || 0} tone="success" />
              <OperationalKpi icon={AlertCircle} label="Ainda offline" value={resumo.ainda_offline || 0} tone={(resumo.ainda_offline || 0) ? "danger" : "success"} />
              <OperationalKpi icon={Network} label="Via Radacct" value={resumo.via_radacct || 0} tone="neutral" helper="Sessões Radius" />
              <OperationalKpi icon={Activity} label="Quedas < 1 min" value={resumo.quedas_curtas || 0} tone={(resumo.quedas_curtas || 0) ? "warning" : "neutral"} />
              <OperationalKpi icon={CalendarDays} label="Duração média" value={formatDuration(resumo.duracao_media_seg || 0)} />
            </section>

            <article className="panel table-panel">
              <div className="panel-heading">
                <div>
                  <span className="panel-kicker">Histórico</span>
                  <h2>Quedas normalizadas</h2>
                </div>
                <span className="counter">{eventosVisiveis.length}</span>
              </div>

              <div className="offline-filters">
                <button className={classNames("offline-filter", period === "today" && "is-active")} onClick={() => setPeriod("today")}>Hoje <small>a partir de 00:00</small></button>
                <button className={classNames("offline-filter", period === "day" && "is-active")} onClick={() => setPeriod("day")}>24 horas</button>
                <button className={classNames("offline-filter", period === "week" && "is-active")} onClick={() => setPeriod("week")}>7 dias</button>
                <button className={classNames("offline-filter", period === "all" && "is-active")} onClick={() => setPeriod("all")}>Tempo todo</button>
              </div>

              <p className="offline-list-help">
                Cada linha representa uma indisponibilidade detectada e posteriormente normalizada.
              </p>

              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      {cabecalho("cliente_nome", "Cliente")}
                      {cabecalho("login", "Login")}
                      {cabecalho("inicio", "Caiu em")}
                      {cabecalho("fim", "Voltou em")}
                      {cabecalho("duracao", "Tempo offline")}
                      {cabecalho("causa_radius", "Causa Radius")}
                      {cabecalho("origem", "Origem")}
                      {cabecalho("concentrador", "PoP")}
                    </tr>
                  </thead>
                  <tbody>
                    {eventosVisiveis.map((evento) => (
                      <tr
                        className="offline-row"
                        key={evento.id}
                        onClick={() => evento.cliente_id && onSelect(evento.cliente_id)}
                      >
                        <td>
                          <strong>{evento.cliente_nome || `Cliente #${evento.cliente_id}`}</strong>
                          <small className="table-secondary">ID {evento.cliente_id}</small>
                        </td>
                        <td>{evento.login || "—"}</td>
                        <td>{evento.inicio_offline ? new Date(evento.inicio_offline).toLocaleString("pt-BR") : "—"}</td>
                        <td>{evento.fim_offline ? new Date(evento.fim_offline).toLocaleString("pt-BR") : "—"}</td>
                        <td>
                          <span className={classNames("offline-duration", Number(evento.duracao_seg || 0) < 60 && "is-short")}>
                            {formatDuration(evento.duracao_seg || 0)}
                          </span>
                        </td>
                        <td>
                          <strong>{translateRadiusCause(evento.causa_radius)}</strong>
                          {evento.causa_radius && <small className="table-secondary">{evento.causa_radius}</small>}
                        </td>
                        <td>
                          <span className={classNames("source-badge", evento.origem === "radacct" ? "is-radacct" : "is-polling")}>
                            {evento.origem === "radacct" ? "Radacct" : "Monitor"}
                          </span>
                          {evento.origem === "radacct" && evento.radacct_anterior_id && evento.radacct_atual_id && (
                            <small className="table-secondary">
                              #{evento.radacct_anterior_id} → #{evento.radacct_atual_id}
                            </small>
                          )}
                        </td>
                        <td>{evento.concentrador || "—"}</td>
                      </tr>
                    ))}
                    {!eventosVisiveis.length && (
                      <tr><td colSpan="8">Nenhuma queda normalizada no período selecionado.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </article>
          </>
        )}
      </main>
    </div>
  );
}

function Dashboard({ customerId, onBack, onOpenOffline }) {
  const [state, setState] = useState({ loading: true, error: "", data: null });

  useEffect(() => {
    let active = true;

    async function load() {
      try {
        const data = await getCustomerDashboard(customerId);
        if (active) setState({ loading: false, error: "", data });
      } catch (error) {
        if (active) setState({ loading: false, error: error.message, data: null });
      }
    }

    load();
    return () => {
      active = false;
    };
  }, [customerId]);

  const titles = useMemo(() => {
    if (!state.data) return [];
    return (state.data.financeiro || []).flatMap((group) =>
      (group.titulos || []).map((title) => ({
        ...title,
        contratoId: group.contratoId,
      }))
    );
  }, [state.data]);

  const overdue = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    return titles.filter((title) => {
      if (!title.vencimento || title.pagamento) return false;
      const [year, month, day] = title.vencimento.split("-").map(Number);
      if (!year || !month || !day) return false;
      return new Date(year, month - 1, day) < today;
    });
  }, [titles]);

  const totalListed = useMemo(
    () => titles.reduce((sum, title) => sum + parseMoney(title.valor), 0),
    [titles]
  );

  const overdueTotal = useMemo(
    () => overdue.reduce((sum, title) => sum + parseMoney(title.valor), 0),
    [overdue]
  );

  const nextDue = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    return titles
      .filter((title) => {
        if (!title.vencimento || title.pagamento) return false;
        const [year, month, day] = title.vencimento.split("-").map(Number);
        if (!year || !month || !day) return false;
        return new Date(year, month - 1, day) >= today;
      })
      .sort((a, b) => a.vencimento.localeCompare(b.vencimento))[0] || null;
  }, [titles]);

  const dueNext30Days = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const limit = new Date(today);
    limit.setDate(limit.getDate() + 30);

    return titles
      .filter((title) => {
        if (!title.vencimento || title.pagamento) return false;
        const [year, month, day] = title.vencimento.split("-").map(Number);
        if (!year || !month || !day) return false;
        const due = new Date(year, month - 1, day);
        return due >= today && due <= limit;
      })
      .reduce((sum, title) => sum + parseMoney(title.valor), 0);
  }, [titles]);

  const futurePending = Math.max(0, totalListed - overdueTotal);

  if (state.loading) {
    return (
      <div className="center-state">
        <div className="loader" />
        <strong>Montando visão 360º...</strong>
        <span>Consultando cadastro, contratos e financeiro.</span>
      </div>
    );
  }

  if (state.error) {
    return (
      <div className="center-state">
        <AlertCircle size={34} />
        <strong>Não foi possível carregar o cliente</strong>
        <span>{state.error}</span>
        <button className="primary-button" onClick={onBack}>Voltar</button>
      </div>
    );
  }

  const { cliente, contratos = [], rede, equipamentos, comodatos, ordensServico } = state.data;
  const principal = contratos[0] || null;
  const loginRede = rede?.principal || null;
  const onu = equipamentos?.principal || null;
  const connectionLabel = getConnectionLabel(loginRede, principal);
  const isOnline = loginRede ? loginRede.online === "S" : false;
  const uptimeTone = getUptimeTone(loginRede?.tempoConectado, isOnline);
  const signalRx = Number(onu?.sinalRx);
  const signalTone = Number.isFinite(signalRx)
    ? (signalRx >= -24 ? "success" : signalRx >= -27 ? "warning" : "danger")
    : "neutral";

  const operationalAlerts = [
    !isOnline && loginRede ? { tone: "danger", text: "Cliente offline" } : null,
    overdue.length > 0 ? { tone: "danger", text: `${overdue.length} título(s) vencido(s)` } : null,
    isOnline ? { tone: "success", text: "Sessão PPPoE online" } : null,
    Number.isFinite(signalRx) ? { tone: signalTone, text: `RX ${onu.sinalRx} dBm` } : null,
    principal?.plano ? { tone: "neutral", text: principal.plano } : null
  ].filter(Boolean);

  const osAberta = ordensServico?.principalAberta || null;
  const tempoOffline = !isOnline ? formatOfflineDuration(loginRede?.fimSessao) : null;
  const motivoOffline =
    onu?.causaUltimaQueda ||
    osAberta?.mensagem ||
    "Motivo ainda não identificado";

  const address = [
    cliente.endereco?.logradouro,
    cliente.endereco?.numero,
    cliente.endereco?.complemento,
    cliente.endereco?.bairro,
    cliente.endereco?.cep,
  ].filter(Boolean).join(", ");

  return (
    <div className="app-layout">
      <Sidebar activeModule="clientes" onModuleChange={(module) => module === "rede" && onOpenOffline?.()} />
      <main className="dashboard-page">
      <header className="dashboard-topbar">
        <button className="back-button" onClick={onBack}>
          <ArrowLeft size={17} />
          Nova busca
        </button>
        <div className="brand-inline">
          <div className="brand-mark brand-mark--small">F</div>
          <span>Flash Cliente 360</span>
        </div>
        <div className="secure-label">
          <ShieldCheck size={16} />
          Somente leitura
        </div>
      </header>

      <section className="customer-header">
        <div>
          <p className="eyebrow">Cliente selecionado</p>
          <h1>{cliente.nome}</h1>
          <div className="customer-tags">
            <StatusBadge active={cliente.ativo === "S"}>
              {cliente.ativo === "S" ? "Cliente ativo" : "Cliente inativo"}
            </StatusBadge>
            <span className="id-chip">ID {cliente.id}</span>
          </div>
        </div>

        <div className="header-summary">
          <span>Última atualização</span>
          <strong>{cliente.ultimaAtualizacao || "—"}</strong>
        </div>
      </section>

      <section className="operational-strip">
        <OperationalKpi
          icon={Wifi}
          label="Conexão"
          value={connectionLabel}
          tone={isOnline ? "success" : loginRede ? "danger" : "neutral"}
          helper={loginRede?.login || "PPPoE"}
        />
        <OperationalKpi
          icon={Activity}
          label={isOnline ? "Uptime" : "Tempo offline"}
          value={isOnline ? formatDuration(loginRede?.tempoConectado) : tempoOffline}
          tone={isOnline ? uptimeTone : "danger"}
          helper={
            isOnline
              ? (loginRede?.inicioSessao ? `desde ${loginRede.inicioSessao}` : undefined)
              : (loginRede?.fimSessao ? `desde ${loginRede.fimSessao}` : "última desconexão indisponível")
          }
        />
        <OperationalKpi
          icon={Gauge}
          label="Plano"
          value={principal?.plano || "—"}
          tone="neutral"
        />
        <OperationalKpi
          icon={Wifi}
          label="Sinal RX"
          value={onu?.sinalRx ? `${onu.sinalRx} dBm` : "—"}
          tone={signalTone}
          helper={onu?.dataSinal || undefined}
        />
        <OperationalKpi
          icon={AlertCircle}
          label="Financeiro"
          value={overdue.length ? `${overdue.length} vencido(s)` : "Em dia"}
          tone={overdue.length ? "danger" : "success"}
          helper={overdue.length ? formatMoney(overdueTotal) : `Próx. 30 dias: ${formatMoney(dueNext30Days)}`}
        />
      </section>

      <section className="operational-alerts">
        {operationalAlerts.map((alert, index) => (
          <span key={index} className={classNames("operational-alert", `tone-${alert.tone}`)}>
            <span className="operational-alert__dot" />
            {alert.text}
          </span>
        ))}
      </section>

      <section className="diagnostic-conclusion">
        <span>Resumo operacional</span>
        <strong>
          {loginRede
            ? (isOnline
                ? `Cliente online há ${formatDuration(loginRede.tempoConectado)}`
                : "Cliente offline no momento")
            : "Status de sessão não disponível"}
        </strong>
        <small>
          {overdue.length
            ? `Financeiro com ${overdue.length} título(s) vencido(s)`
            : "Sem títulos vencidos"}
          {Number.isFinite(signalRx) ? ` • RX ${onu.sinalRx} dBm` : ""}
        </small>
      </section>

      {!isOnline && loginRede && (
        <section className="offline-diagnostic-panel">
          <div className="offline-diagnostic-panel__header">
            <div>
              <span className="panel-kicker">Diagnóstico de indisponibilidade</span>
              <h2>Cliente offline</h2>
            </div>
            <AlertCircle size={20} />
          </div>

          <div className="offline-diagnostic-grid">
            <div className="offline-diagnostic-card danger">
              <span>Tempo offline</span>
              <strong>{tempoOffline}</strong>
              <small>{loginRede?.fimSessao ? `Última desconexão: ${loginRede.fimSessao}` : "Sem horário de desconexão"}</small>
            </div>

            <div className="offline-diagnostic-card">
              <span>Motivo provável</span>
              <strong>{truncateText(motivoOffline, 90)}</strong>
              <small>{onu?.causaUltimaQueda ? "Origem: ONU" : osAberta ? "Origem: ordem de serviço" : "Sem causa técnica registrada"}</small>
            </div>

            <div className={classNames("offline-diagnostic-card", osAberta ? "warning" : "success")}>
              <span>Ordem de serviço</span>
              <strong>{osAberta ? `OS #${osAberta.id}` : "Nenhuma OS aberta"}</strong>
              <small>
                {osAberta
                  ? [osAberta.protocolo && `Protocolo ${osAberta.protocolo}`, osAberta.prioridade && `Prioridade ${osAberta.prioridade}`].filter(Boolean).join(" • ") || "OS aberta"
                  : "Sem atendimento aberto no momento"}
              </small>
            </div>
          </div>

          {osAberta?.mensagem && (
            <div className="offline-os-summary">
              <div>
                <span>Descrição da OS</span>
                <strong>{truncateText(osAberta.mensagem, 260)}</strong>
              </div>
              <div className="offline-os-meta">
                <span>{osAberta.dataAbertura || "Data indisponível"}</span>
                {osAberta.setor && <span>{osAberta.setor}</span>}
                {osAberta.dataAgenda && <span>Agenda: {osAberta.dataAgenda}</span>}
              </div>
            </div>
          )}
        </section>
      )}

      <section className="dashboard-grid">
        <article className="panel personal-panel">
          <div className="panel-heading">
            <div>
              <span className="panel-kicker">Cadastro</span>
              <h2>Dados pessoais</h2>
            </div>
            <UserRound size={20} />
          </div>

          <div className="info-grid">
            <InfoItem icon={BadgeCheck} label="CPF / CNPJ" value={cliente.cpfCnpj} />
            <InfoItem icon={Phone} label="Telefone" value={cliente.telefone} />
            <InfoItem icon={Phone} label="WhatsApp" value={cliente.whatsapp} />
            <InfoItem icon={Mail} label="E-mail" value={cliente.email} />
            <InfoItem icon={MapPin} label="Endereço" value={address} wide />
            <InfoItem icon={CalendarDays} label="Cliente desde" value={formatDate(cliente.dataCadastro)} />
          </div>
        </article>

        <article className="panel network-panel">
          <div className="panel-heading">
            <div>
              <span className="panel-kicker">Conectividade</span>
              <h2>Rede e serviço</h2>
            </div>
            <Network size={20} />
          </div>

          {principal ? (
            <>
              <div className="network-status">
                <div className="network-orb"><Wifi size={28} /></div>
                <div>
                  <span>Status da conexão</span>
                  <strong>{connectionLabel}</strong>
                </div>
              </div>

              <div className="network-summary-grid">
                <DiagnosticGroup
                  title="Sessão PPPoE"
                  icon={Network}
                  tone={isOnline ? "success" : loginRede ? "danger" : "neutral"}
                >
                  <Metric icon={Wifi} label="Login" value={loginRede?.login || "—"} />
                  <Metric icon={Network} label="IP atual" value={loginRede?.ip || "—"} />
                  <Metric icon={Activity} label="Uptime" value={formatDuration(loginRede?.tempoConectado)} accent />
                  <Metric icon={HardDrive} label="MAC" value={loginRede?.mac || onu?.mac || "—"} />
                  <Metric icon={Network} label="PoP" value={loginRede?.concentrador || loginRede?.concentradorId || "—"} />
                  <Metric icon={CalendarDays} label="Início" value={loginRede?.inicioSessao || "—"} />
                </DiagnosticGroup>

                <DiagnosticGroup
                  title="Fibra / ONU"
                  icon={Wifi}
                  tone={Number.isFinite(signalRx) ? signalTone : "neutral"}
                >
                  <Metric icon={Wifi} label="RX" value={onu?.sinalRx ? `${onu.sinalRx} dBm` : "—"} accent />
                  <Metric icon={Wifi} label="TX" value={onu?.sinalTx ? `${onu.sinalTx} dBm` : "—"} />
                  <Metric icon={Gauge} label="Temperatura" value={onu?.temperatura ? `${onu.temperatura} °C` : "—"} />
                  <Metric icon={Network} label="PON" value={onu?.ponId || "—"} />
                  <Metric icon={HardDrive} label="ONU" value={onu?.tipo || onu?.numero || onu?.nome || "—"} />
                  <Metric icon={AlertCircle} label="Última queda" value={onu?.causaUltimaQueda || "—"} />
                </DiagnosticGroup>

                <DiagnosticGroup title="Contrato" icon={FileText}>
                  <Metric icon={Gauge} label="Plano" value={principal.plano || "—"} accent />
                  <Metric icon={FileText} label="Contrato" value={`#${principal.id}`} />
                  <Metric icon={CalendarDays} label="Ativação" value={formatDate(principal.dataAtivacao)} />
                  <Metric icon={CalendarDays} label="Renovação" value={formatDate(principal.dataRenovacao)} />
                  <Metric icon={CreditCard} label="Pago até" value={formatDate(principal.pagoAte)} />
                  <Metric icon={CalendarDays} label="Última leitura" value={onu?.dataSinal || "—"} />
                </DiagnosticGroup>
              </div>

              {!rede?.disponivel && (
                <div className="network-placeholder">
                  <div><HardDrive size={18} /></div>
                  <p>
                    A consulta de PPPoE/Radius não está disponível para este usuário da API do IXC.
                  </p>
                </div>
              )}

              {!equipamentos?.disponivel && (
                <div className="network-placeholder">
                  <div><HardDrive size={18} /></div>
                  <p>
                    A consulta de ONU/sinal óptico não está disponível para este usuário da API do IXC.
                  </p>
                </div>
              )}
            </>
          ) : (
            <div className="empty-panel">Nenhum contrato encontrado para este cliente.</div>
          )}
        </article>

        <article className="panel finance-panel">
          <div className="panel-heading">
            <div>
              <span className="panel-kicker">Financeiro</span>
              <h2>Visão rápida</h2>
            </div>
            <CircleDollarSign size={20} />
          </div>

          <div className="finance-metrics">
            <Metric icon={AlertCircle} label="Vencido agora" value={formatMoney(overdueTotal)} accent={overdue.length > 0} />
            <Metric icon={CreditCard} label="Títulos vencidos" value={overdue.length} accent={overdue.length > 0} />
            <Metric icon={CalendarDays} label="Próximos 30 dias" value={formatMoney(dueNext30Days)} />
            <Metric icon={CalendarDays} label="Próximo vencimento" value={nextDue ? formatDate(nextDue.vencimento) : "Nenhum"} />
            <Metric icon={CircleDollarSign} label="Saldo futuro pendente" value={formatMoney(futurePending)} />
            <Metric icon={FileText} label="Títulos pendentes" value={titles.length} />
          </div>
        </article>
      </section>

      <section className="detail-grid">
        <article className="panel table-panel">
          <div className="panel-heading">
            <div>
              <span className="panel-kicker">Serviços</span>
              <h2>Contratos</h2>
            </div>
            <span className="counter">{contratos.length}</span>
          </div>

          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Status</th>
                  <th>Internet</th>
                  <th>Plano</th>
                  <th>Ativação</th>
                  <th>Renovação</th>
                  <th>Pago até</th>
                </tr>
              </thead>
              <tbody>
                {contratos.map((contract) => (
                  <tr key={contract.id}>
                    <td>#{contract.id}</td>
                    <td>{translateStatus(contract.status)}</td>
                    <td>{translateStatus(contract.statusInternet)}</td>
                    <td>{contract.plano || "—"}</td>
                    <td>{formatDate(contract.dataAtivacao)}</td>
                    <td>{formatDate(contract.dataRenovacao)}</td>
                    <td>{formatDate(contract.pagoAte)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </article>

        <article className="panel table-panel">
          <div className="panel-heading">
            <div>
              <span className="panel-kicker">Cobranças</span>
              <h2>Títulos financeiros</h2>
            </div>
            <span className="counter">{titles.length}</span>
          </div>

          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Contrato</th>
                  <th>Status</th>
                  <th>Vencimento</th>
                  <th>Valor</th>
                  <th>Pagamento</th>
                </tr>
              </thead>
              <tbody>
                {titles.map((title) => (
                  <tr key={`${title.contratoId}-${title.id}`}>
                    <td>#{title.contratoId}</td>
                    <td>{title.status || "—"}</td>
                    <td>{formatDate(title.vencimento)}</td>
                    <td>{formatMoney(title.valor)}</td>
                    <td>{formatDate(title.pagamento)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </article>
      </section>
      <section className="equipment-section">
        <article className="panel table-panel">
          <div className="panel-heading">
            <div>
              <span className="panel-kicker">Equipamentos</span>
              <h2>Equipamentos em comodato</h2>
            </div>
            <span className="counter">{comodatos?.total || 0}</span>
          </div>

          {comodatos?.disponivel === false ? (
            <div className="empty-panel">Consulta de comodatos indisponível para este usuário do IXC.</div>
          ) : (comodatos?.itens || []).length ? (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Contrato</th>
                    <th>Descrição</th>
                    <th>MAC</th>
                    <th>Série</th>
                    <th>Patrimônio</th>
                    <th>Data</th>
                  </tr>
                </thead>
                <tbody>
                  {comodatos.itens.map((item, index) => (
                    <tr key={item.id || `${item.contratoId}-${index}`}>
                      <td>#{item.contratoId || "—"}</td>
                      <td>{item.descricao || "—"}</td>
                      <td>{item.mac || "—"}</td>
                      <td>{item.numeroSerie || "—"}</td>
                      <td>{item.numeroPatrimonial || "—"}</td>
                      <td>{formatDate(item.data)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty-panel">Nenhum equipamento em comodato encontrado.</div>
          )}
        </article>
      </section>
      </main>
    </div>
  );
}

function OfflineAlertToast({ alert, onDismiss }) {
  useEffect(() => {
    const timer = setTimeout(() => onDismiss(alert.id), alert.resumo ? 15000 : 20000);
    return () => clearTimeout(timer);
  }, [alert.id, alert.resumo, onDismiss]);

  return (
    <div className={classNames("offline-alert-toast", alert.resumo && "is-summary")} role="alert">
      <div className="offline-alert-toast__icon">
        {alert.resumo ? <AlertCircle size={18} /> : <WifiOff size={18} />}
      </div>
      <div className="offline-alert-toast__body">
        {alert.resumo ? (
          <strong>{alert.resumo}</strong>
        ) : (
          <>
            <span>Cliente caiu</span>
            <strong>{alert.nome}</strong>
            <small>{alert.endereco || "Endereço não informado"}</small>
          </>
        )}
      </div>
      <button
        type="button"
        className="offline-alert-toast__close"
        onClick={() => onDismiss(alert.id)}
        aria-label="Fechar aviso"
      >
        <X size={15} />
      </button>
    </div>
  );
}

const ALERT_POLL_MS = 20000;
const MAX_VISIBLE_OFFLINE_ALERTS = 5;

export default function App() {
  const [customerId, setCustomerId] = useState(null);
  const [module, setModule] = useState("clientes");
  const [offlineAlerts, setOfflineAlerts] = useState([]);

  const dismissOfflineAlert = useCallback((id) => {
    setOfflineAlerts((current) => current.filter((alert) => alert.id !== id));
  }, []);

  useEffect(() => {
    const unlock = () => unlockAlertAudio();
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  useEffect(() => {
    let active = true;
    let inFlight = false;
    let knownEvents = null;

    function pushAlerts(items) {
      const base = Date.now();
      const alerts = items.map((item, index) => ({
        id: `${base}-${index}`,
        nome: item.cliente_nome || `Cliente #${item.cliente_id || "?"}`,
        endereco: item.cliente_endereco || "",
      }));

      const visiveis = alerts.slice(0, MAX_VISIBLE_OFFLINE_ALERTS);
      const excedente = alerts.length - visiveis.length;
      const lista = excedente > 0
        ? [...visiveis, { id: `${base}-mais`, resumo: `+${excedente} cliente(s) ficaram offline agora`, nome: "", endereco: "" }]
        : visiveis;

      setOfflineAlerts((current) => [...current, ...lista].slice(-(MAX_VISIBLE_OFFLINE_ALERTS + 1)));
    }

    async function checkOfflineEvents() {
      if (inFlight) return;
      inFlight = true;

      try {
        const data = await getOfflineHistory();
        if (!active) return;

        const eventos = data?.eventos || [];
        const idsAtuais = eventos.map((evento) => String(evento.id));

        if (knownEvents === null) {
          knownEvents = new Set(idsAtuais);
          return;
        }

        const novos = eventos
          .filter((evento) => !knownEvents.has(String(evento.id)))
          .sort((a, b) => Number(a.id) - Number(b.id));

        for (const id of idsAtuais) knownEvents.add(id);

        if (novos.length) {
          playOfflineAlertSound();
          pushAlerts(novos);
        }
      } catch {
        // nova tentativa no próximo ciclo
      } finally {
        inFlight = false;
      }
    }

    checkOfflineEvents();
    const timer = setInterval(checkOfflineEvents, ALERT_POLL_MS);

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  let content = null;

  if (module === "rede") {
    content = <OfflineCustomersPage onBackToClients={() => setModule("clientes")} onSelect={(id) => { setCustomerId(id); setModule("clientes"); }} onNavigate={setModule} />;
  } else if (module === "historico") {
    content = <OfflineHistoryPage onBackToClients={() => setModule("clientes")} onSelect={(id) => { setCustomerId(id); setModule("clientes"); }} onNavigate={setModule} />;
  } else if (!customerId) {
    content = (
      <div className="app-layout">
        <Sidebar activeModule="clientes" onModuleChange={setModule} />
        <SearchScreen onSelect={setCustomerId} hideSidebar />
      </div>
    );
  } else {
    content = <Dashboard customerId={customerId} onBack={() => setCustomerId(null)} onOpenOffline={() => setModule("rede")} />;
  }

  return (
    <>
      {content}
      <div className="offline-alert-stack" aria-live="assertive">
        {offlineAlerts.map((alert) => (
          <OfflineAlertToast key={alert.id} alert={alert} onDismiss={dismissOfflineAlert} />
        ))}
      </div>
    </>
  );
}
