import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertCircle,
  Clock,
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
  Maximize2,
  Minimize2,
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
import { getCustomerDashboard, getOfflineCustomers, getOfflineHistory, getDudeMetrics, getDudeEvents, getDudeInterfaces, getDudeLinks, getSmartOLTStatusProblems, getSmartOLTMappings, getSmartOLTEvents, getSmartOLTHealth, searchCustomers, getFinancialDiscountReport } from "./api";
import { FlashLogo, FlashMark } from "./FlashLogo";
import TechnicalAccessPage from "./TechnicalAccessPage";
import CommercialPage from "./CommercialPage";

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

function buildHistoryTimeline(eventosPeriodo, period) {
  const now = new Date();
  const buckets = [];

  if (period === "today" || period === "day") {
    const start = new Date(now);

    if (period === "today") {
      start.setHours(0, 0, 0, 0);
    } else {
      start.setMinutes(0, 0, 0);
      start.setTime(start.getTime() - 23 * 60 * 60 * 1000);
    }

    for (let i = 0; i < 24; i += 1) {
      const date = new Date(start.getTime() + i * 60 * 60 * 1000);
      buckets.push({
        start: date.getTime(),
        end: date.getTime() + 60 * 60 * 1000,
        label: `${String(date.getHours()).padStart(2, "0")}h`,
        count: 0,
      });
    }
  } else if (period === "week") {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - 6);

    for (let i = 0; i < 7; i += 1) {
      const date = new Date(start);
      date.setDate(start.getDate() + i);
      buckets.push({
        start: date.getTime(),
        end: date.getTime() + 24 * 60 * 60 * 1000,
        label: date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }),
        count: 0,
      });
    }
  } else {
    const times = eventosPeriodo
      .map((evento) => new Date(evento.inicio_offline).getTime())
      .filter(Number.isFinite);

    if (!times.length) return buckets;

    const min = new Date(Math.min(...times));
    min.setHours(0, 0, 0, 0);
    const max = new Date(Math.max(...times));
    max.setHours(0, 0, 0, 0);
    const dias = Math.round((max.getTime() - min.getTime()) / (24 * 60 * 60 * 1000));

    if (dias > 45) {
      const cursor = new Date(min.getFullYear(), min.getMonth(), 1);
      const ultimo = new Date(max.getFullYear(), max.getMonth(), 1);

      while (cursor <= ultimo && buckets.length < 36) {
        const start = new Date(cursor);
        const next = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
        buckets.push({
          start: start.getTime(),
          end: next.getTime(),
          label: start.toLocaleDateString("pt-BR", { month: "short", year: "2-digit" }).replace(".", ""),
          count: 0,
        });
        cursor.setMonth(cursor.getMonth() + 1);
      }
    } else {
      for (let i = 0; i <= dias; i += 1) {
        const date = new Date(min);
        date.setDate(min.getDate() + i);
        buckets.push({
          start: date.getTime(),
          end: date.getTime() + 24 * 60 * 60 * 1000,
          label: date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }),
          count: 0,
        });
      }
    }
  }

  for (const evento of eventosPeriodo) {
    const time = new Date(evento.inicio_offline).getTime();
    if (!Number.isFinite(time)) continue;
    const bucket = buckets.find((item) => time >= item.start && time < item.end);
    if (bucket) bucket.count += 1;
  }

  return buckets;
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

function normalizePhysicalCause(value) {
  const raw = String(value || "").trim();
  const key = raw.toLowerCase().replace(/[\s_]+/g, "-");
  if (!raw || /^(nao|não)-confirmad[ao]$|^unknown$|^não-informad[ao]$|^nao-informad[ao]$/.test(key)) return { code: "UNKNOWN", label: "Não confirmada", raw: "" };
  if (/lost-?carrier|lost-?service|(^|-)los($|-)|loss|signal|portadora/.test(key)) {
    return { code: "LOS", label: "LOS / perda de sinal", raw };
  }
  if (/power|energia/.test(key)) {
    return { code: "POWER", label: "Power fail / falha de energia", raw };
  }
  return { code: "OTHER", label: translateRadiusCause(raw), raw };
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
    { key: "clientes", label: "Clientes", icon: Users },
    { key: "tecnico", label: "Área do técnico", icon: Wrench },
    { key: "rede", label: "Clientes offline", icon: Network },
    { key: "historico", label: "Histórico de quedas", icon: Activity },
    { key: "monitoramento", label: "Monitoramento", icon: Gauge },
    { key: "comercial", label: "Comercial", icon: Boxes },
    { key: "financeiro", label: "Financeiro", icon: CircleDollarSign },
  ];

  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <FlashLogo className="sidebar-logo" />
      </div>

      <nav className="sidebar-nav">
        {items.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            className={classNames("sidebar-item", activeModule === key && "is-active")}
            type="button"
            onClick={() => onModuleChange?.(key)}
          >
            <Icon size={16} />
            <span>{label}</span>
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

function normalizePersonName(value) { return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, ""); }

function buildOperationalPortAlerts(interfaces) {
  const groups = new Map();
  for (const item of interfaces || []) {
    if (String(item.interface_name || "").startsWith("interface-")) continue;
    const key = String(item.interface_index);
    const list = groups.get(key) || [];
    list.push(item);
    groups.set(key, list);
  }
  const alerts = [];
  for (const history of groups.values()) {
    history.sort((a, b) => new Date(a.collected_at) - new Date(b.collected_at));
    const current = history[history.length - 1];
    const previous = history[history.length - 2];
    if (!current) continue;
    const name = current.interface_name || `Porta ${current.interface_index}`;
    if (Number(current.status) !== 1 && previous && Number(previous.status) === 1) {
      alerts.push({ type: "critical", source: name, message: "Link down", time: current.collected_at });
    }
    if (previous && Number(previous.speed_bps || 0) >= 100000000 && Number(current.speed_bps || 0) > 0 && Number(current.speed_bps) < Number(previous.speed_bps)) {
      alerts.push({ type: "critical", source: name, message: "Velocidade física rebaixada", time: current.collected_at });
    }
    const lastThree = history.slice(-3);
    const deltas = lastThree.map((sample, index) => {
      const prior = index > 0 ? lastThree[index - 1] : history[history.length - 4];
      return prior ? Math.max(0, Number(sample.input_errors || 0) + Number(sample.output_errors || 0) - Number(prior.input_errors || 0) - Number(prior.output_errors || 0)) : 0;
    });
    if (deltas.at(-1) > 10 || deltas.length >= 2 && deltas.slice(-2).every((value) => value > 0)) {
      alerts.push({ type: "warning", source: name, message: "Crescimento de erros físicos", time: current.collected_at });
    }
    if (lastThree.length >= 3 && lastThree.every((sample) => Number(sample.rx_utilization || 0) >= 90 || Number(sample.tx_utilization || 0) >= 90)) {
      alerts.push({ type: "warning", source: name, message: "Saturação acima de 90%", time: current.collected_at });
    }
  }
  return alerts;
}

function OperationalAlertsPanel({ onSelect }) {
  const [state, setState] = useState({ loading: true, alerts: [], error: "" });

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const [offline, events, interfaces, smartolt, mappings, smartEvents] = await Promise.all([
          getOfflineHistory(),
          getDudeEvents(100),
          getDudeInterfaces("", 500, true),
          getSmartOLTStatusProblems(),
          getSmartOLTMappings().catch(() => ({ mappings: [] })),
          getSmartOLTEvents(100).catch(() => ({ events: [] })),
        ]);
        const smartProblems = smartolt.problems || [];
        const smartMappings = new Map((mappings.mappings || []).map((item) => [String(item.ixc_cliente_id), item]));
        const customerAlerts = (offline.eventos || []).map((item) => {
          const mapping = smartMappings.get(String(item.cliente_id || ""));
          const smart = !item.fim_offline && (smartProblems.find((onu) => normalizePersonName(onu.name) === normalizePersonName(item.cliente_nome)) || (mapping?.smartolt_status && String(mapping.smartolt_status).toLowerCase() !== "online" ? { status: mapping.smartolt_status, oltId: mapping.olt_id, board: mapping.board, port: mapping.pon_port, onu: mapping.onu_number } : null));
          return {
            id: `cliente-${item.id}`,
            type: "customer",
            source: item.cliente_nome || `Cliente #${item.cliente_id || "?"}`,
            message: smart ? `Queda confirmada: ${smart.status}` : item.fim_offline ? "Queda encerrada" : "Cliente offline",
            detail: smart ? `OLT ${smart.oltId} • PON ${smart.board}/${smart.port}/${smart.onu}` : item.causa_radius || (item.duracao_seg ? `Duração: ${formatDuration(item.duracao_seg)}` : "Causa não confirmada"),
            time: item.inicio_offline || item.fim_offline,
            customerId: item.cliente_id,
          };
        });
        const realtimeAlerts = (smartEvents.events || []).flatMap((event) => {
          const rows = event.payload?.data?.onus || event.payload?.onus || [];
          return rows.map((onu, index) => ({
            id: `smartolt-${event.id}-${index}`,
            type: "customer",
            source: onu.name || onu.sn || onu.unique_external_id || "ONU SmartOLT",
            message: onu.status ? `SmartOLT: ${onu.status}` : `Evento: ${event.event_type}`,
            detail: [onu.olt_id && `OLT ${onu.olt_id}`, (onu.board || onu.port || onu.onu) && `PON ${onu.board || "?"}/${onu.port || "?"}/${onu.onu || "?"}`].filter(Boolean).join(" • ") || "Evento em tempo real",
            time: event.event_timestamp || event.received_at,
          }));
        });
        const portAlerts = buildOperationalPortAlerts(interfaces.interfaces || []).map((item, index) => ({
          id: `porta-${item.source}-${item.time}-${index}`,
          type: "port",
          source: item.source,
          message: item.message,
          detail: "Alerta The Dude",
          time: item.time,
        }));
        const alerts = [...realtimeAlerts, ...customerAlerts, ...portAlerts]
          .filter((item) => Number.isFinite(new Date(item.time).getTime()))
          .sort((a, b) => new Date(b.time) - new Date(a.time))
          .slice(0, 80);
        if (active) setState({ loading: false, alerts, error: "" });
      } catch (error) {
        if (active) setState({ loading: false, alerts: [], error: error.message });
      }
    }
    load();
    const timer = setInterval(load, 30000);
    return () => { active = false; clearInterval(timer); };
  }, []);

  return (
    <section className="client-alerts-panel panel">
      <div className="panel-heading">
        <div><span className="panel-kicker">Central operacional</span><h2>Avisos recentes</h2></div>
        <span className="counter">{state.alerts.length}</span>
      </div>
      {state.error && <div className="alerts-inline-error"><AlertCircle size={15} />{state.error}</div>}
      {state.loading ? <div className="alerts-empty">Carregando avisos...</div> : state.alerts.length === 0 ? <div className="alerts-empty">Nenhum aviso recente.</div> : (
        <div className="alerts-list">
          {state.alerts.map((alert) => (
            <button type="button" className={`alert-list-row alert-list-row--${alert.type}`} key={alert.id} onClick={() => alert.customerId && onSelect(alert.customerId)}>
              <span className="alert-list-row__badge">{alert.type === "customer" ? "CLIENTE" : "PORTA"}</span>
              <span className="alert-list-row__main"><strong>{alert.source}</strong><span>{alert.message} • {alert.detail}</span></span>
              <time>{new Date(alert.time).toLocaleString("pt-BR")}</time>
            </button>
          ))}
        </div>
      )}
    </section>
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

      <OperationalAlertsPanel onSelect={onSelect} />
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

function financeInputDate(date) {
  const value = new Date(date);
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}

function formatReportHours(value) {
  const hours = Math.max(0, Number(value) || 0);
  const whole = Math.floor(hours);
  const minutes = Math.round((hours - whole) * 60);
  if (whole === 0) return `${minutes}min`;
  return `${whole}h${String(minutes).padStart(2, "0")}`;
}

function FinancePage({ onNavigate }) {
  const today = new Date();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [selected, setSelected] = useState(null);
  const [inicio, setInicio] = useState(financeInputDate(new Date(today.getFullYear(), today.getMonth(), 1)));
  const [fim, setFim] = useState(financeInputDate(today));
  const [valorPlano, setValorPlano] = useState("");
  const [diasCiclo, setDiasCiclo] = useState("30");
  const [state, setState] = useState({ loading: false, error: "", report: null });

  useEffect(() => {
    const value = query.trim();
    if (selected || value.length < 2) {
      setResults([]);
      return undefined;
    }
    const timer = setTimeout(async () => {
      try {
        const data = await searchCustomers(value);
        setResults(data.clientes || []);
      } catch {
        setResults([]);
      }
    }, 280);
    return () => clearTimeout(timer);
  }, [query, selected]);

  function chooseCustomer(customer) {
    setSelected(customer);
    setQuery(customer.nome || `Cliente #${customer.id}`);
    setResults([]);
    setState((current) => ({ ...current, report: null, error: "" }));
  }

  async function generateReport(event) {
    event.preventDefault();
    if (!selected) {
      setState({ loading: false, error: "Selecione um cliente antes de gerar o cálculo.", report: null });
      return;
    }
    setState({ loading: true, error: "", report: null });
    try {
      const report = await getFinancialDiscountReport({ clienteId: selected.id, inicio, fim, valorPlano, diasCiclo });
      setState({ loading: false, error: "", report });
    } catch (error) {
      setState({ loading: false, error: error.message, report: null });
    }
  }

  const report = state.report;
  const resumo = report?.resumo;
  return (
    <div className="app-layout">
      <Sidebar activeModule="financeiro" onModuleChange={(module) => onNavigate?.(module)} />
      <main className="finance-page">
        <div className="page-heading">
          <div><span className="panel-kicker">Financeiro</span><h1>Relatório de conexão e desconto</h1><p>O desconto só é aplicado quando o baixo consumo coincide com uma falha registrada.</p></div>
          <FileText size={28} />
        </div>
        <form className="panel finance-form" onSubmit={generateReport}>
          <div className="panel-heading"><div><span className="panel-kicker">Filtros</span><h2>Selecione cliente e período</h2></div></div>
          <div className="finance-form-grid">
            <label className="finance-field finance-field--client"><span>Cliente</span><div className="finance-client-search"><Search size={16} /><input value={query} onChange={(event) => { setQuery(event.target.value); setSelected(null); }} placeholder="Nome ou código do cliente" /><button type="button" onClick={() => { setQuery(""); setSelected(null); setResults([]); }} aria-label="Limpar cliente">×</button></div>{results.length > 0 && <div className="finance-search-results">{results.map((customer) => <button type="button" key={customer.id} onClick={() => chooseCustomer(customer)}><strong>{customer.nome}</strong><small>ID {customer.id}{customer.telefone ? ` • ${customer.telefone}` : ""}</small></button>)}</div>}</label>
            <label className="finance-field"><span>Data inicial</span><input type="date" value={inicio} onChange={(event) => setInicio(event.target.value)} /></label>
            <label className="finance-field"><span>Data final</span><input type="date" value={fim} onChange={(event) => setFim(event.target.value)} /></label>
            <label className="finance-field"><span>Valor do plano (substituição opcional)</span><input type="number" min="0" step="0.01" value={valorPlano} onChange={(event) => setValorPlano(event.target.value)} placeholder="Automático pelo IXC" /></label>
            <label className="finance-field"><span>Ciclo de cobrança (dias)</span><input type="number" min="1" max="366" value={diasCiclo} onChange={(event) => setDiasCiclo(event.target.value)} /></label>
          </div>
          <div className="finance-form-actions"><span>Regra: até 12h não fecha dia; acima de 12h, cada período iniciado conta como um dia.</span><button className="primary-button" type="submit" disabled={state.loading}>{state.loading ? "Calculando..." : "Calcular desconto"}</button></div>
          {state.error && <div className="error-banner"><AlertCircle size={18} />{state.error}</div>}
        </form>
        {report && <>
          <section className="finance-summary-grid">
            <Metric label="Plano" value={formatMoney(report.plano.valor)} icon={CreditCard} />
            <Metric label="Horas com problema" value={formatReportHours(resumo.horasDesconto)} icon={Clock} accent />
            <Metric label="Dias de desconto" value={String(resumo.diasDesconto)} icon={CalendarDays} accent />
            <Metric label="Desconto" value={formatMoney(resumo.desconto)} icon={CircleDollarSign} accent />
            <Metric label="Valor final" value={formatMoney(resumo.valorFinal)} icon={BadgeCheck} />
          </section>
          <section className="panel finance-report">
            <div className="panel-heading"><div><span className="panel-kicker">Resultado</span><h2>{report.cliente.nome}</h2><p>{formatDate(inicio)} até {formatDate(fim)} • {report.fontes.sessoes} sessões consultadas</p></div><span className="counter">{report.periodo.dias} dias</span></div>
            <div className="finance-note"><ShieldCheck size={16} /> Baixo consumo sem falha registrada não gera desconto. Dias com Lost, queda do cliente ou falha do PoP/rede entram no cálculo.</div>
            <div className="finance-table-wrap"><table className="finance-day-table"><thead><tr><th>Data</th><th>Sessões</th><th>Conectado</th><th>Consumo</th><th>Sinal / ocorrência</th><th>Desconto</th></tr></thead><tbody>{report.dias.map((day) => <tr key={day.date}><td>{formatDate(day.date)}</td><td>{day.sessions}</td><td>{formatReportHours(day.connectedHours)}</td><td>{day.totalGb.toFixed(3)} GB <small>↓ {day.downloadGb.toFixed(3)} • ↑ {day.uploadGb.toFixed(3)}</small></td><td><span className={classNames("finance-status", day.hasIssue ? "is-problem" : day.lowConsumption ? "is-low" : "is-normal")}>{day.status}</span>{day.issues.length > 0 && <small className="finance-issues">{day.issues.join(" • ")}</small>}</td><td>{day.discountHours > 0 ? formatReportHours(day.discountHours) : "—"}</td></tr>)}</tbody></table></div>
          </section>
        </>}
      </main>
    </div>
  );
}

function OfflineCustomersPage({ onBackToClients, onSelect, onNavigate }) {
  const [state, setState] = useState({ loading: true, error: "", data: null });
  const [period, setPeriod] = useState("today");
  const [sort, setSort] = useState({ key: "offline", direction: "asc" });
  const tableScrollRef = useRef(null);

  useEffect(() => {
    let active = true;

    async function load(initial = false) {
      const pageScroll = window.scrollY;
      const tableScroll = tableScrollRef.current?.scrollTop || 0;
      try {
        const [data, smartolt, mappings] = await Promise.all([
          getOfflineCustomers(),
          getSmartOLTStatusProblems().catch(() => ({ problems: [] })),
          getSmartOLTMappings().catch(() => ({ mappings: [] })),
        ]);
        const byId = new Map((mappings.mappings || []).map((item) => [String(item.ixc_cliente_id), item]));
        const problems = smartolt.problems || [];
        const enriched = (data.clientes || []).map((item) => {
          const mapping = byId.get(String(item.clienteId || ""));
          const problem = problems.find((onu) => normalizePersonName(onu.name) === normalizePersonName(item.clienteNome));
          const ixcPhysical = normalizePhysicalCause(item.causaRadius);
          const smartCause = ixcPhysical.code === "UNKNOWN" && (problem || (mapping?.smartolt_status && String(mapping.smartolt_status).toLowerCase() !== "online"
            ? { status: mapping.smartolt_status, oltId: mapping.olt_id, board: mapping.board, port: mapping.pon_port, onu: mapping.onu_number }
            : null));
          const physical = ixcPhysical.code !== "UNKNOWN" ? ixcPhysical : normalizePhysicalCause(smartCause?.status);
          return {
            ...item,
            causaFisica: physical.code === "UNKNOWN" ? "" : physical.label,
            causaFisicaCodigo: physical.code,
            causaFisicaDetalhe: smartCause
              ? `SmartOLT • OLT ${smartCause.oltId || "?"} • PON ${smartCause.board || "?"}/${smartCause.port || "?"}/${smartCause.onu || "?"}`
              : physical.raw ? `IXC • ${physical.raw}` : "Não confirmada no IXC/SmartOLT",
          };
        });
        if (active) {
          setState((previous) => ({ loading: false, error: "", data: { ...data, clientes: enriched } }));
          if (!initial) {
            requestAnimationFrame(() => {
              window.scrollTo({ top: pageScroll, behavior: "auto" });
              if (tableScrollRef.current) tableScrollRef.current.scrollTop = tableScroll;
            });
          }
        }
      } catch (error) {
        if (active) setState((previous) => ({ ...previous, loading: false, error: error.message }));
      }
    }

    load(true);
    const refreshTimer = window.setInterval(() => load(false), 30000);
    return () => { active = false; window.clearInterval(refreshTimer); };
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
      <main className="dashboard-page history-page">
        <header className="dashboard-topbar">
          <button className="back-button" onClick={onBackToClients}>
            <ArrowLeft size={17} />
            Clientes
          </button>
          <div className="brand-inline">
            <FlashMark className="brand-mark-svg" />
            <span>Clientes offline</span>
          </div>
          <div className="secure-label">
            <ShieldCheck size={16} />
            IXC • somente leitura
          </div>
        </header>

        {state.error ? (
          <div className="error-banner"><AlertCircle size={18} />{state.error}</div>
        ) : (
          <>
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
                  Hoje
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

              <div className="table-scroll" ref={tableScrollRef}>
                <table>
                  <thead>
                    <tr>
                      {cabecalhoOrdenavel("clienteNome", "Cliente")}
                      {cabecalhoOrdenavel("login", "Login")}
                      {cabecalhoOrdenavel("offline", "Tempo offline")}
                      {cabecalhoOrdenavel("lastSession", "Última sessão")}
                      {cabecalhoOrdenavel("concentrador", "PoP")}
                    </tr>                  </thead>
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
                        <td>{item.concentrador === "201.216.83.0" ? <><strong>PoP não identificado</strong><small className="table-secondary">Concentrador 201.216.83.0</small></> : (item.concentrador || "—")}</td>
                      </tr>
                    ))}
                    {!clientesVisiveis.length && (
                      <tr><td colSpan="5">Nenhum cliente se encaixa no período selecionado.</td></tr>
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
  const [view, setView] = useState("table");
  const [sort, setSort] = useState({ key: "duracao", direction: "asc" });
  const [tvMode, setTvMode] = useState(false);
  const tableScrollRef = useRef(null);

  useEffect(() => {
    let active = true;

    async function load(initial = false) {
      const pageScroll = window.scrollY;
      const tableScroll = tableScrollRef.current?.scrollTop || 0;
      try {
        const [data, smartolt, mappings, smartEvents] = await Promise.all([
          getOfflineHistory(),
          getSmartOLTStatusProblems().catch(() => ({ problems: [] })),
          getSmartOLTMappings().catch(() => ({ mappings: [] })),
          getSmartOLTEvents(200).catch(() => ({ events: [] })),
        ]);
        const byId = new Map((mappings.mappings || []).map((item) => [String(item.ixc_cliente_id), item]));
        const causesByName = new Map();
        const registerCause = (name, cause) => {
          const key = normalizePersonName(name);
          const status = String(cause?.status || "").trim();
          if (!key || !/los|power/i.test(status)) return;
          causesByName.set(key, {
            status,
            detail: `OLT ${cause.oltId || cause.olt_id || "?"} • PON ${cause.board || "?"}/${cause.port || cause.pon_port || "?"}/${cause.onu || cause.onu_number || "?"}`,
          });
        };
        for (const problem of smartolt.problems || []) registerCause(problem.name, problem);
        for (const mapping of mappings.mappings || []) {
          if (String(mapping.smartolt_status || "").toLowerCase() !== "online") registerCause(mapping.smartolt_name || mapping.ixc_nome, {
            status: mapping.smartolt_status,
            olt_id: mapping.olt_id,
            board: mapping.board,
            pon_port: mapping.pon_port,
            onu_number: mapping.onu_number,
          });
        }
        for (const event of smartEvents.events || []) {
          const rows = event.payload?.data?.onus || event.payload?.onus || event.payload?.data?.onu || [];
          for (const onu of Array.isArray(rows) ? rows : [rows]) registerCause(onu.name || onu.sn || onu.unique_external_id, onu);
        }
        const enrichedEvents = (data.eventos || []).map((evento) => {
          const mapping = byId.get(String(evento.cliente_id || ""));
          // O motivo salvo no IXC é a fonte histórica mais confiável. O
          // SmartOLT representa apenas o estado atual da ONU e pode já estar
          // online quando uma queda antiga é consultada.
          const ixcPhysical = normalizePhysicalCause(evento.causa_radius || evento.motivo || evento.causa_fisica);
          const cause = ixcPhysical.code !== "UNKNOWN" ? null : (causesByName.get(normalizePersonName(evento.cliente_nome))
            || (mapping && String(mapping.smartolt_status || "").toLowerCase() !== "online" ? {
              status: mapping.smartolt_status,
              detail: `OLT ${mapping.olt_id || "?"} • PON ${mapping.board || "?"}/${mapping.pon_port || "?"}/${mapping.onu_number || "?"}`,
            } : null));
          const physical = ixcPhysical.code !== "UNKNOWN"
            ? ixcPhysical
            : normalizePhysicalCause(cause?.status || evento.causa_fisica);
          return {
            ...evento,
            causa_fisica: physical.code === "UNKNOWN" ? "" : physical.label,
            causa_fisica_codigo: physical.code,
            causa_fisica_detalhe: cause?.detail || (physical.raw ? `IXC • ${physical.raw}` : "Não confirmada no IXC/SmartOLT"),
          };
        });
        if (active) {
          setState((previous) => ({ loading: false, error: "", data: { ...data, eventos: enrichedEvents } }));
          if (!initial) {
            requestAnimationFrame(() => {
              window.scrollTo({ top: pageScroll, behavior: "auto" });
              if (tableScrollRef.current) tableScrollRef.current.scrollTop = tableScroll;
            });
          }
        }
      } catch (error) {
        if (active) setState((previous) => ({ ...previous, loading: false, error: error.message }));
      }
    }

    load(true);
    const refreshTimer = window.setInterval(() => load(false), 30000);
    return () => { active = false; window.clearInterval(refreshTimer); };
  }, []);

  const eventos = state.data?.eventos || [];

  const eventosPeriodo = useMemo(() => {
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

    return eventos.filter((evento) => {
      if (!limite) return true;
      const inicio = new Date(evento.inicio_offline).getTime();
      return Number.isFinite(inicio) && inicio >= limite;
    });
  }, [eventos, period]);

  const eventosVisiveis = useMemo(() => {
    const valor = (evento) => {
      if (sort.key === "inicio") return new Date(evento.inicio_offline).getTime() || 0;
      if (sort.key === "fim") return new Date(evento.fim_offline).getTime() || 0;
      if (sort.key === "duracao") return Number(evento.duracao_seg || 0);
      return String(evento[sort.key] || "").toLocaleLowerCase("pt-BR");
    };

    return eventosPeriodo
      .filter((evento) => Boolean(evento.fim_offline))
      .sort((a, b) => {
        const av = valor(a);
        const bv = valor(b);
        const result = typeof av === "number" ? av - bv : av.localeCompare(bv, "pt-BR");
        return sort.direction === "asc" ? result : -result;
      });
  }, [eventosPeriodo, sort]);

  const metricas = useMemo(() => {
    const normalizados = eventosPeriodo.filter((evento) => Boolean(evento.fim_offline));
    const duracoes = normalizados.map((evento) => Math.max(0, Number(evento.duracao_seg || 0)));
    const faixas = [
      { label: "Menos de 1 min", count: 0 },
      { label: "1 a 5 min", count: 0 },
      { label: "5 a 30 min", count: 0 },
      { label: "30 min a 2 h", count: 0 },
      { label: "Mais de 2 h", count: 0 },
    ];

    for (const duracao of duracoes) {
      if (duracao < 60) faixas[0].count += 1;
      else if (duracao < 300) faixas[1].count += 1;
      else if (duracao < 1800) faixas[2].count += 1;
      else if (duracao < 7200) faixas[3].count += 1;
      else faixas[4].count += 1;
    }

    const popCounts = new Map();
    for (const evento of eventosPeriodo) {
      const nome = evento.concentrador || "Não informado";
      popCounts.set(nome, (popCounts.get(nome) || 0) + 1);
    }

    const popDurations = new Map();
    for (const evento of normalizados) {
      const nome = evento.concentrador || "Não informado";
      const lista = popDurations.get(nome) || [];
      lista.push(Math.max(0, Number(evento.duracao_seg || 0)));
      popDurations.set(nome, lista);
    }
    const pops = [...popCounts.entries()]
      .map(([nome, count]) => ({
        nome,
        count,
        duracaoMedia: (popDurations.get(nome) || []).reduce((a, b) => a + b, 0) / count
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);

    const serie = buildHistoryTimeline(eventosPeriodo, period);
      const los = normalizados.filter((evento) => String(evento.causa_fisica || "").toLowerCase() === "los").length;
      const powerFail = normalizados.filter((evento) => /power/i.test(String(evento.causa_fisica || ""))).length;

    return {
      total: eventosPeriodo.length,
      normalizados: normalizados.length,
      aindaOffline: eventosPeriodo.length - normalizados.length,
      viaRadacct: eventosPeriodo.filter((evento) => evento.origem === "radacct").length,
      quedasCurtas: eventosPeriodo.filter((evento) => evento.origem === "radacct" && evento.fim_offline && Number(evento.duracao_seg || 0) < 60).length,
      duracaoMedia: duracoes.length ? duracoes.reduce((total, item) => total + item, 0) / duracoes.length : 0,
      faixas,
      pops,
      popMaisQuedas: pops[0] || null,
      popMaiorDuracao: [...pops].sort((a, b) => b.duracaoMedia - a.duracaoMedia)[0] || null,
      los,
      powerFail,
      serie,
    };
  }, [eventosPeriodo, period]);

  const maxSerie = Math.max(1, ...metricas.serie.map((item) => item.count));
  const maxFaixa = Math.max(1, ...metricas.faixas.map((item) => item.count));
  const maxPop = Math.max(1, ...metricas.pops.map((item) => item.count));
  const passoRotuloSerie = Math.max(1, Math.ceil(metricas.serie.length / 12));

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

  async function entrarModoTv() {
    setTvMode(true);
    try {
      await document.documentElement.requestFullscreen?.();
    } catch {
      // Alguns navegadores bloqueiam o fullscreen; o modo TV continua em tela cheia via CSS.
    }
  }

  async function sairModoTv() {
    setTvMode(false);
    try {
      if (document.fullscreenElement) await document.exitFullscreen?.();
    } catch {
      // O fechamento visual do modo TV não depende do fullscreen nativo.
    }
  }

  useEffect(() => {
    const onFullscreenChange = () => {
      if (!document.fullscreenElement) setTvMode(false);
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  function renderHistoryTable(isTv = false) {
    return (
      <div className={classNames("table-scroll", isTv && "history-tv-table-scroll")} ref={tableScrollRef}>
        <table>
          <thead>
            <tr>
              {cabecalho("cliente_nome", "Cliente")}
              {cabecalho("login", "Login")}
              {cabecalho("inicio", "Caiu em")}
              {cabecalho("fim", "Voltou em")}
              {cabecalho("duracao", "Tempo offline")}
              {cabecalho("causa_radius", "Causa Radius")}
              {cabecalho("causa_fisica", "Causa física")}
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
                  {evento.causa_fisica
                    ? <><strong className="offline-cause offline-cause--confirmed">{evento.causa_fisica}</strong><small className="table-secondary">{evento.causa_fisica_detalhe}</small></>
                    : <strong className="offline-cause offline-cause--unknown">Não confirmada</strong>}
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
              <tr><td colSpan="9">Nenhuma queda normalizada no período selecionado.</td></tr>
            )}
          </tbody>
        </table>
      </div>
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

  if (tvMode && !state.error) {
    return (
      <div className="history-tv-mode">
        <header className="history-tv-toolbar">
          <div>
            <span className="panel-kicker">Ao vivo</span>
            <h1>Quedas normalizadas</h1>
          </div>
          <div className="history-tv-toolbar__actions">
            <span className="history-tv-live"><span /> Atualiza a cada 30s • {eventosVisiveis.length}</span>
            <button type="button" className="history-tv-exit" onClick={sairModoTv}>
              <Minimize2 size={16} /> Sair do MODO TV
            </button>
          </div>
        </header>
        {renderHistoryTable(true)}
      </div>
    );
  }

  return (
    <div className="app-layout">
      <Sidebar
        activeModule="historico"
        onModuleChange={(module) => module === "clientes" ? onBackToClients() : onNavigate?.(module)}
      />
      <main className="dashboard-page history-page">
        <header className="dashboard-topbar">
          <button className="back-button" onClick={onBackToClients}>
            <ArrowLeft size={17} />
            Clientes
          </button>
          <div className="brand-inline">
            <FlashMark className="brand-mark-svg" />
            <span>Histórico de quedas</span>
          </div>
          <div className="secure-label">
            <ShieldCheck size={16} />
            PostgreSQL local
          </div>
        </header>

        {state.error ? (
          <div className="error-banner"><AlertCircle size={18} />{state.error}</div>
        ) : (
          <>
            <article className="panel table-panel">
              <div className="panel-heading">
                <div className="history-heading">
                  <div>
                    <span className="panel-kicker">Histórico</span>
                    <h2>Quedas normalizadas</h2>
                  </div>
                  <div className="history-view-tabs" role="tablist" aria-label="Visualização do histórico">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={view === "table"}
                      className={classNames("history-view-tab", view === "table" && "is-active")}
                      onClick={() => setView("table")}
                    >
                      Tabela
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={view === "metrics"}
                      className={classNames("history-view-tab", view === "metrics" && "is-active")}
                      onClick={() => setView("metrics")}
                    >
                      Metrificação
                    </button>
                  </div>
                </div>
                <div className="history-panel-actions">
                  <button type="button" className="history-tv-button" onClick={entrarModoTv} title="Abrir tabela em tela cheia">
                    <Maximize2 size={15} /> MODO TV
                  </button>
                  <span className="counter counter--large">{eventosVisiveis.length}</span>
                </div>
              </div>

              <div className="offline-filters">
                <button className={classNames("offline-filter", period === "today" && "is-active")} onClick={() => setPeriod("today")}>Hoje</button>
                <button className={classNames("offline-filter", period === "day" && "is-active")} onClick={() => setPeriod("day")}>24 horas</button>
                <button className={classNames("offline-filter", period === "week" && "is-active")} onClick={() => setPeriod("week")}>7 dias</button>
                <button className={classNames("offline-filter", period === "all" && "is-active")} onClick={() => setPeriod("all")}>Tempo todo</button>
              </div>

              {view === "metrics" ? (
                <div className="history-metrics">
                  <div className="history-metrics__cards">
                    <OperationalKpi icon={Activity} label="Total de eventos" value={metricas.total} tone="neutral" />
                    <OperationalKpi icon={BadgeCheck} label="Normalizados" value={metricas.normalizados} tone="success" />
                    <OperationalKpi icon={AlertCircle} label="Ainda offline" value={metricas.aindaOffline} tone={metricas.aindaOffline ? "danger" : "success"} />
                    <OperationalKpi icon={Network} label="Via Radacct" value={metricas.viaRadacct} tone="neutral" helper="Sessões Radius" />
                    <OperationalKpi icon={Activity} label="Quedas < 1 min" value={metricas.quedasCurtas} tone={metricas.quedasCurtas ? "warning" : "neutral"} />
                    <OperationalKpi icon={CalendarDays} label="Duração média" value={formatDuration(metricas.duracaoMedia)} />
                    <OperationalKpi icon={WifiOff} label="Quedas por LOS" value={metricas.los} tone={metricas.los ? "danger" : "neutral"} helper="SmartOLT" />
                    <OperationalKpi icon={AlertCircle} label="Quedas por energia" value={metricas.powerFail} tone={metricas.powerFail ? "warning" : "neutral"} helper="Power fail" />
                    <OperationalKpi icon={Network} label="PoP com mais quedas" value={metricas.popMaisQuedas?.nome || "—"} helper={metricas.popMaisQuedas ? `${metricas.popMaisQuedas.count} evento(s)` : "Sem dados"} tone={metricas.popMaisQuedas ? "warning" : "neutral"} />
                    <OperationalKpi icon={AlertCircle} label="PoP com maior impacto" value={metricas.popMaiorDuracao?.nome || "—"} helper={metricas.popMaiorDuracao ? `média ${formatDuration(metricas.popMaiorDuracao.duracaoMedia)}` : "Sem dados"} tone={metricas.popMaiorDuracao ? "danger" : "neutral"} />
                  </div>

                  <div className="history-charts">
                    <article className="history-chart history-chart--wide">
                      <header className="history-chart__header">
                        <div>
                          <span>Volume</span>
                          <h3>Quedas ao longo do tempo</h3>
                        </div>
                        <strong>{metricas.total} evento(s)</strong>
                      </header>
                      {metricas.serie.some((item) => item.count > 0) ? (
                        <div className="history-bars" role="img" aria-label={`Quedas ao longo do tempo: ${metricas.total} eventos`}>
                          {metricas.serie.map((item, index) => {
                            const mostrarRotulo = index === 0 || index === metricas.serie.length - 1 || index % passoRotuloSerie === 0;
                            return (
                              <div
                                className="history-bars__col"
                                key={`${item.start}-${index}`}
                                title={`${item.label}: ${item.count} evento(s)`}
                              >
                                <span className="history-bars__value">{item.count ? item.count : ""}</span>
                                <div className="history-bars__track">
                                  <div
                                    className="history-bars__bar"
                                    style={{ height: `${item.count ? Math.max(4, (item.count / maxSerie) * 100) : 0}%` }}
                                  />
                                </div>
                                <span className="history-bars__label">{mostrarRotulo ? item.label : ""}</span>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="history-chart__empty">Sem quedas no período selecionado.</div>
                      )}
                    </article>

                    <article className="history-chart">
                      <header className="history-chart__header">
                        <div>
                          <span>Duração</span>
                          <h3>Faixas de tempo offline</h3>
                        </div>
                        <strong>{metricas.normalizados} normalizadas</strong>
                      </header>
                      <div className="history-hbars">
                        {metricas.faixas.map((faixa) => (
                          <div className="history-hbar" key={faixa.label}>
                            <div className="history-hbar__top">
                              <span>{faixa.label}</span>
                              <strong>{faixa.count}</strong>
                            </div>
                            <div className="history-hbar__track">
                              <div
                                className="history-hbar__fill is-duration"
                                style={{ width: `${faixa.count ? Math.max(3, (faixa.count / maxFaixa) * 100) : 0}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </article>

                    <article className="history-chart">
                      <header className="history-chart__header">
                        <div>
                          <span>Rede</span>
                          <h3>PoPs com mais quedas</h3>
                        </div>
                        <strong>{metricas.pops.length} PoP(s)</strong>
                      </header>
                      {metricas.pops.length ? (
                        <div className="history-hbars">
                          {metricas.pops.map((pop) => (
                            <div className="history-hbar" key={pop.nome}>
                              <div className="history-hbar__top">
                                <span>{pop.nome}</span>
                                <strong>{pop.count}</strong>
                              </div>
                              <div className="history-hbar__track">
                                <div
                                  className="history-hbar__fill is-pop"
                                  style={{ width: `${Math.max(3, (pop.count / maxPop) * 100)}%` }}
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="history-chart__empty">Sem quedas no período selecionado.</div>
                      )}
                    </article>
                  </div>
                </div>
              ) : (
                renderHistoryTable()
              )}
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
          <FlashMark className="brand-mark-svg" />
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

function isTestRecord(value) { return /^teste\b/i.test(String(value || "").trim()); }

function DudeMonitoringPage({ onNavigate }) {
  const [state, setState] = useState({ loading: true, error: "", metricas: [], latestMetricas: [], incidentes: [], interfaces: [], links: [], oltHealth: null });
  const [selectedDevice, setSelectedDevice] = useState(null);
  const [detailMetricas, setDetailMetricas] = useState([]);
  const [selectedPort, setSelectedPort] = useState(null);
  const [detailPeriod, setDetailPeriod] = useState("24h");
  const [overviewPeriod, setOverviewPeriod] = useState("24h");
  const [deviceSearch, setDeviceSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [healthFilter, setHealthFilter] = useState("all");
  const [freshnessFilter, setFreshnessFilter] = useState("all");

  const load = useCallback(async () => {
    try {
      const [metrics, latestMetrics, events] = await Promise.all([getDudeMetrics(200), getDudeMetrics(1000, true).catch(() => ({ metricas: [] })), getDudeEvents(200)]);
      setState({ loading: false, error: "", metricas: metrics.metricas || [], latestMetricas: latestMetrics.metricas || [], incidentes: events.incidentes || [], interfaces: [], links: [] });
    } catch (error) {
      setState((current) => ({ ...current, loading: false, error: error.message }));
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    const deviceIp = selectedDevice && /^\d{1,3}(?:\.\d{1,3}){3}$/.test(selectedDevice) ? selectedDevice : "";
    if (!deviceIp) {
      setDetailMetricas([]);
      setState((current) => ({ ...current, interfaces: [], links: [] }));
      return undefined;
    }

    let active = true;
    Promise.all([
      getDudeMetrics(20000, false, deviceIp),
      getDudeInterfaces(deviceIp, 500, true),
      getDudeLinks(deviceIp, 500),
    ])
      .then(([metrics, interfaces, links]) => {
        if (!active) return;
        setDetailMetricas(metrics.metricas || []);
        setState((current) => ({ ...current, interfaces: interfaces.interfaces || [], links: links.links || [] }));
      })
      .catch(() => {
        if (!active) return;
        setDetailMetricas([]);
        setState((current) => ({ ...current, interfaces: [], links: [] }));
      });

    return () => { active = false; };
  }, [selectedDevice]);

  const latest = useMemo(() => {
    const map = new Map();
    for (const item of (state.latestMetricas.length ? state.latestMetricas : state.metricas)) {
      if (isTestRecord(item.device_name)) continue;
      const key = item.device_ip || item.device_name;
      if (!map.has(key)) map.set(key, item);
    }
    return [...map.values()];
  }, [state.latestMetricas, state.metricas]);

  const interfaceLatest = useMemo(() => {
    const map = new Map();
    for (const port of state.interfaces) {
      if (!String(port.interface_name || "").startsWith("interface-")) map.set(String(port.interface_index), port);
    }
    return [...map.values()];
  }, [state.interfaces]);

  const linksByPort = useMemo(() => {
    const map = new Map();
    for (const link of state.links) map.set(String(link.local_interface_index), link);
    return map;
  }, [state.links]);

  const incidentsByDevice = useMemo(() => {
    const map = new Map();
    for (const incident of state.incidentes) {
      if (isTestRecord(incident.device_name)) continue;
      const key = incident.device_ip || incident.device_name;
      const list = map.get(key) || [];
      list.push(incident);
      map.set(key, list);
    }
    for (const list of map.values()) list.sort((a, b) => new Date(b.started_at) - new Date(a.started_at));
    return map;
  }, [state.incidentes]);

  const metricsByDevice = useMemo(() => {
    const map = new Map();
    for (const metric of state.metricas) {
      if (isTestRecord(metric.device_name)) continue;
      const key = metric.device_ip || metric.device_name;
      const list = map.get(key) || [];
      list.push(metric);
      map.set(key, list);
    }
    return map;
  }, [state.metricas]);

  const filteredLatest = useMemo(() => {
    const query = deviceSearch.trim().toLocaleLowerCase("pt-BR");
    const now = Date.now();

    return latest.filter((item) => {
      const name = String(item.device_name || "").toLocaleLowerCase("pt-BR");
      const ip = String(item.device_ip || "").toLocaleLowerCase("pt-BR");
      const alerta = Number(item.packet_loss_percent) > 0 || Number(item.latency_ms) >= 50;
      const collectedAt = new Date(item.collected_at).getTime();
      const ageMinutes = Number.isFinite(collectedAt) ? (now - collectedAt) / 60000 : Infinity;

      if (query && !name.includes(query) && !ip.includes(query)) return false;
      if (statusFilter === "up" && item.status !== "up") return false;
      if (statusFilter === "down" && item.status === "up") return false;
      if (healthFilter === "alert" && !alerta) return false;
      if (healthFilter === "normal" && alerta) return false;
      if (freshnessFilter === "recent" && ageMinutes > 60) return false;
      if (freshnessFilter === "stale" && ageMinutes <= 60) return false;
      return true;
    });
  }, [latest, deviceSearch, statusFilter, healthFilter, freshnessFilter]);

  const summary = useMemo(() => ({
    total: latest.length,
    online: latest.filter((item) => item.status === "up").length,
    alerta: latest.filter((item) => Number(item.packet_loss_percent) > 0 || Number(item.latency_ms) >= 50).length,
    media: latest.length ? latest.reduce((sum, item) => sum + Number(item.latency_ms || 0), 0) / latest.length : 0,
  }), [latest]);


  const overview = useMemo(() => {
    const windowMs = overviewPeriod === "24h" ? 86400000 : overviewPeriod === "7d" ? 7 * 86400000 : overviewPeriod === "30d" ? 30 * 86400000 : Infinity;
    const cutoff = windowMs === Infinity ? 0 : Date.now() - windowMs;
    const metrics = state.metricas.filter((item) => !isTestRecord(item.device_name) && (!cutoff || new Date(item.collected_at).getTime() >= cutoff));
    const incidents = state.incidentes.filter((item) => !isTestRecord(item.device_name) && (!cutoff || new Date(item.started_at).getTime() >= cutoff));
    const values = metrics.map((item) => Number(item.latency_ms)).filter(Number.isFinite);
    const losses = metrics.map((item) => Number(item.packet_loss_percent)).filter(Number.isFinite);
    const durations = incidents.map((item) => Number(item.duration_seconds)).filter(Number.isFinite);
    const onlineSamples = metrics.filter((item) => item.status === "up").length;
    return { drops: incidents.length, offline: durations.reduce((sum, value) => sum + value, 0), availability: metrics.length ? (onlineSamples / metrics.length) * 100 : 0, avg: values.length ? values.reduce((a,b) => a+b, 0) / values.length : 0, min: values.length ? Math.min(...values) : 0, max: values.length ? Math.max(...values) : 0, loss: losses.length ? losses.reduce((a,b) => a+b, 0) / losses.length : 0 };
  }, [state.metricas, state.incidentes, overviewPeriod]);
  const selectedItem = latest.find((item) => (item.device_ip || item.device_name) === selectedDevice);

  function getPortHistory(port) {
    return state.interfaces
      .filter((item) => String(item.interface_index) === String(port.interface_index) && !String(item.interface_name || "").startsWith("interface-"))
      .sort((a, b) => new Date(a.collected_at) - new Date(b.collected_at));
  }

  function getPortAlerts(port) {
    const history = getPortHistory(port);
    const current = history[history.length - 1] || port;
    const previous = history[history.length - 2];
    const alerts = [];
    const currentStatus = Number(current.status);
    if (currentStatus !== 1 && (!previous || Number(previous.status) === 1)) {
      alerts.push({ type: "critical", label: "Queda de link: a interface mudou para down." });
    }
    if (previous && Number(previous.speed_bps || 0) >= 100000000 && Number(current.speed_bps || 0) > 0 && Number(current.speed_bps) < Number(previous.speed_bps)) {
      alerts.push({ type: "critical", label: "Rebaixamento de velocidade física na negociação." });
    }
    if (previous && current.duplex && previous.duplex && String(previous.duplex).toLowerCase() !== String(current.duplex).toLowerCase() && String(current.duplex).toLowerCase().includes("half")) {
      alerts.push({ type: "critical", label: "Negociação mudou de Full Duplex para Half Duplex." });
    }
    const errorDeltas = history.slice(-3).map((sample, index, list) => {
      const prior = index > 0 ? list[index - 1] : history[history.length - 4];
      if (!prior) return 0;
      return Math.max(0, Number(sample.input_errors || 0) + Number(sample.output_errors || 0) - Number(prior.input_errors || 0) - Number(prior.output_errors || 0));
    });
    const latestErrorDelta = errorDeltas[errorDeltas.length - 1] || 0;
    if (latestErrorDelta > 10) {
      alerts.push({ type: "warning", label: "Mais de 10 erros físicos novos na última leitura." });
    } else if (errorDeltas.length >= 2 && errorDeltas.slice(-2).every((delta) => delta > 0)) {
      alerts.push({ type: "warning", label: "Erros físicos crescendo em leituras consecutivas." });
    }
    const saturationSamples = history.slice(-3);
    if (saturationSamples.length >= 3 && saturationSamples.every((sample) => Number(sample.rx_utilization || 0) >= 90 || Number(sample.tx_utilization || 0) >= 90)) {
      alerts.push({ type: "warning", label: "Saturação: RX ou TX acima de 90% por 3 leituras." });
    }
    return alerts;
  }

  function renderPortDetail() {
    if (selectedPort == null) return null;
    const port = interfaceLatest.find((item) => String(item.interface_index) === String(selectedPort));
    if (!port) return null;
    const history = getPortHistory(port);
    const recent = history.slice(-15);
    const speed = Number(port.speed_bps || 0);
    const flowMbps = Number(port.rx_mbps || 0) + Number(port.tx_mbps || 0);
    const flowUtilization = speed > 0 ? flowMbps * 100000000 / speed : 0;
    const alerts = getPortAlerts(port);
    const statusLabel = Number(port.status) === 1 ? "Ativa" : Number(port.status) === 2 ? "Inativa" : "Indisponível";
    const speedLabel = speed >= 1000000000 ? (speed / 1000000000) + " Gbps" : speed >= 1000000 ? (speed / 1000000) + " Mbps" : "Não informado";
    return (
      <div className="port-detail">
        <div className="port-detail__header">
          <div><span className="panel-kicker">Detalhes da porta</span><strong>{port.interface_name}</strong><small>{statusLabel} • {speedLabel}</small></div>
          <button type="button" className="port-detail__close" onClick={() => setSelectedPort(null)}>Fechar porta</button>
        </div>
        {alerts.length > 0 && <div className="port-alert-list">{alerts.map((alert, index) => <div key={index} className={alert.type === "critical" ? "port-warning port-warning--critical" : "port-warning"}><AlertCircle size={17} /><span>{alert.label}</span></div>)}</div>}
        <div className="port-detail__stats">
          <div><span>Fluxo total</span><strong>{flowMbps.toFixed(3)} Mbps</strong><small>{flowUtilization.toFixed(2)}% da capacidade</small></div>
          <div><span>RX / TX</span><strong>{Number(port.rx_mbps || 0).toFixed(3)} / {Number(port.tx_mbps || 0).toFixed(3)}</strong><small>Mbps • leitura atual</small></div>
          <div><span>Erros</span><strong>{Number(port.input_errors || 0) + Number(port.output_errors || 0)}</strong><small>Entrada {port.input_errors || 0} • saída {port.output_errors || 0}</small></div>
          <div><span>Amostras</span><strong>{history.length}</strong><small>Coletas disponíveis</small></div>
        </div>
        <div className="port-detail__history">{recent.map((sample, index) => { const sampleFlow = Number(sample.rx_mbps || 0) + Number(sample.tx_mbps || 0); return <div key={sample.id || index}><span>{sample.collected_at ? new Date(sample.collected_at).toLocaleTimeString("pt-BR") : "—"}</span><b>Total {sampleFlow.toFixed(2)} Mbps • RX {Number(sample.rx_mbps || 0).toFixed(2)} • TX {Number(sample.tx_mbps || 0).toFixed(2)}</b></div>; })}</div>
      </div>
    );
  }

  function incidentDuration(incident) {
    if (!incident) return "—";
    if (incident.duration_seconds != null) return formatDuration(incident.duration_seconds);
    if (incident.status === "open" && incident.started_at) return formatDuration(Math.max(0, (Date.now() - new Date(incident.started_at).getTime()) / 1000));
    return "—";
  }

  function renderDetail(item) {
    const key = item.device_ip || item.device_name;
    const cutoff = detailPeriod === "24h" ? Date.now() - 86400000 : detailPeriod === "7d" ? Date.now() - 7 * 86400000 : detailPeriod === "30d" ? Date.now() - 30 * 86400000 : 0;
    const historySource = detailMetricas.length ? detailMetricas : (metricsByDevice.get(key) || []);
    const periodHistory = historySource.filter((metric) => !cutoff || new Date(metric.collected_at).getTime() >= cutoff);
    const history = periodHistory.slice(0, detailPeriod === "all" ? 120 : 48).reverse();
    const incidents = (incidentsByDevice.get(key) || []).slice(0, 5);
    const maxLatency = Math.max(...history.map((metric) => Number(metric.latency_ms || 0)), 1);

    return (
      <div className="monitor-detail-row">
        <div className="monitor-detail">
            <div className="monitor-detail__header">
              <div><span className="panel-kicker">Detalhamento</span><strong>{item.device_name} • {item.device_ip}</strong></div>
              <span className={item.status === "up" ? "detail-status is-up" : "detail-status is-down"}>{item.status === "up" ? "Operação normal" : "Equipamento offline"}</span>
            </div>
            <div className="detail-periods"><span>Período</span>{[["24h","24 horas"],["7d","7 dias"],["30d","30 dias"],["all","Tudo"]].map(([value,label]) => <button type="button" className={detailPeriod === value ? "is-active" : ""} onClick={() => setDetailPeriod(value)} key={value}>{label}</button>)}</div>
            <div className="monitor-detail__stats">
              <div><span>Latência atual</span><strong>{Number(item.latency_ms || 0).toFixed(3)} ms</strong></div>
              <div><span>Perda atual</span><strong>{item.packet_loss_percent ?? 0}%</strong></div>
              <div><span>Jitter atual</span><strong>{Number(item.jitter_ms || 0).toFixed(3)} ms</strong></div>
              <div><span>Incidentes</span><strong>{incidents.length}</strong></div>
            </div>
            <div className="monitor-detail__columns">
              <div>
                <span className="detail-label">Latência nas últimas coletas • {periodHistory.length} coletas no período</span>
                <div className="metric-bars">
                  {history.map((metric, index) => (
                    <div className="metric-bar-item" key={metric.id || index} data-tooltip={`${Number(metric.latency_ms || 0).toFixed(3)} ms • ${metric.collected_at ? new Date(metric.collected_at).toLocaleString("pt-BR") : ""}`}>
                      <div className="metric-bar" style={{ height: `${Math.max(8, (Number(metric.latency_ms || 0) / maxLatency) * 100)}%` }} />
                    </div>
                  ))}
                  {!history.length && <span className="detail-empty">Sem histórico suficiente.</span>}
                </div>
              </div>
              <div>
                <span className="detail-label">Últimas quedas</span>
                <div className="incident-list">
                  {incidents.map((incident) => (
                    <div className="incident-item" key={incident.id}>
                      <div><strong>{new Date(incident.started_at).toLocaleString("pt-BR")}</strong><span>{incident.status === "open" ? "Em andamento" : "Encerrada"} • {incidentDuration(incident)}</span></div>
                      <small>{incident.last_message || "Sem mensagem do The Dude"}</small>
                    </div>
                  ))}
                  {!incidents.length && <span className="detail-empty">Nenhuma queda registrada.</span>}
                </div>
              </div>
            </div>
        </div>
      </div>
    );
  }

  return (
    <div className="app-layout">
      <Sidebar activeModule="monitoramento" onModuleChange={onNavigate} />
      <main className="dashboard-page history-page">
        <header className="dashboard-topbar">
          <div className="brand-inline"><FlashMark className="brand-mark-svg" /><span>Monitoramento The Dude</span></div>
          <div className="secure-label"><ShieldCheck size={16} />Atualização automática • 30s</div>
        </header>
        {state.error && <div className="error-banner"><AlertCircle size={18} />{state.error}</div>}
        <div className="overview-toolbar"><div><span className="panel-kicker">Visão geral</span><strong>Saúde da operação</strong></div><div className="detail-periods">{[["24h","24 horas"],["7d","7 dias"],["30d","30 dias"],["all","Tudo"]].map(([value,label]) => <button type="button" className={overviewPeriod === value ? "is-active" : ""} onClick={() => setOverviewPeriod(value)} key={value}>{label}</button>)}</div></div>
        <section className="overview-cards">
          <OperationalKpi icon={Activity} label="Disponibilidade" value={`${overview.availability.toFixed(2)}%`} tone={overview.availability >= 99 ? "success" : "warning"} />
          <OperationalKpi icon={WifiOff} label="Quedas" value={overview.drops} tone={overview.drops ? "warning" : "success"} />
          <OperationalKpi icon={Gauge} label="Latência média" value={`${overview.avg.toFixed(2)} ms`} />
          <OperationalKpi icon={AlertCircle} label="Perda média" value={`${overview.loss.toFixed(2)}%`} tone={overview.loss ? "warning" : "success"} />
          <OperationalKpi icon={Clock} label="Maior latência" value={`${overview.max.toFixed(2)} ms`} />
          <OperationalKpi icon={Activity} label="Tempo offline" value={formatDuration(overview.offline)} />
        </section>
        {state.oltHealth && <section className="panel olt-health-panel">
          <div className="panel-heading"><div><span className="panel-kicker">SmartOLT</span><h2>Saúde das OLTs e PONs</h2></div><span className="counter">{state.oltHealth.summary?.totalOlts || 0} OLTs</span></div>
          <div className="olt-health-summary"><span className="health-chip health-chip--success">Saudáveis {state.oltHealth.summary?.healthyOlts || 0}</span><span className="health-chip health-chip--warning">Em alerta {state.oltHealth.summary?.alertOlts || 0}</span><span className="health-chip health-chip--muted">Indisponíveis {state.oltHealth.summary?.unavailableOlts || 0}</span></div>
          <div className="olt-health-grid">{(state.oltHealth.olts || []).map((olt) => <div className={`olt-health-card olt-health-card--${olt.status}`} key={olt.id || olt.name}><strong>{olt.name}</strong><span>{olt.status === "saudavel" ? "Saudável" : olt.status === "alerta" ? "Alerta" : "Indisponível"}</span><small>{olt.totalPons} PONs • {olt.downPons} com problema</small></div>)}</div>
        </section>}
        <section className="history-metrics__cards">
          <OperationalKpi icon={Network} label="Equipamentos" value={summary.total} />
          <OperationalKpi icon={Wifi} label="Online" value={summary.online} tone="success" />
          <OperationalKpi icon={AlertCircle} label="Em alerta" value={summary.alerta} tone={summary.alerta ? "warning" : "success"} />
          <OperationalKpi icon={Gauge} label="Latência média" value={`${summary.media.toFixed(2)} ms`} />
        </section>
        <article className="panel table-panel">
          <div className="panel-heading"><div><span className="panel-kicker">Telemetria</span><h2>Equipamentos monitorados</h2></div><span className="counter">{filteredLatest.length}{filteredLatest.length !== latest.length ? ` / ${latest.length}` : ""}</span></div>
          <div className="monitor-filters">
            <label className="monitor-search">
              <Search size={16} />
              <input value={deviceSearch} onChange={(event) => setDeviceSearch(event.target.value)} placeholder="Pesquisar por equipamento ou IP" aria-label="Pesquisar por equipamento ou IP" />
              {deviceSearch && <button type="button" onClick={() => setDeviceSearch("")} aria-label="Limpar pesquisa"><X size={15} /></button>}
            </label>
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} aria-label="Filtrar por status">
              <option value="all">Status: todos</option>
              <option value="up">Somente online</option>
              <option value="down">Somente offline</option>
            </select>
            <select value={healthFilter} onChange={(event) => setHealthFilter(event.target.value)} aria-label="Filtrar por condição">
              <option value="all">Condição: todas</option>
              <option value="alert">Somente em alerta</option>
              <option value="normal">Somente normal</option>
            </select>
            <select value={freshnessFilter} onChange={(event) => setFreshnessFilter(event.target.value)} aria-label="Filtrar por atualização">
              <option value="all">Coleta: todas</option>
              <option value="recent">Atualizada até 1h</option>
              <option value="stale">Atrasada há mais de 1h</option>
            </select>
            {(deviceSearch || statusFilter !== "all" || healthFilter !== "all" || freshnessFilter !== "all") && (
              <button type="button" className="monitor-filter-reset" onClick={() => { setDeviceSearch(""); setStatusFilter("all"); setHealthFilter("all"); setFreshnessFilter("all"); }}>Limpar filtros</button>
            )}
          </div>
          {state.loading ? <div className="center-state"><div className="loader" /><strong>Carregando métricas...</strong></div> : (
            <div className="table-scroll"><table><thead><tr><th>Equipamento</th><th>IP</th><th>Status</th><th>Latência</th><th>Perda</th><th>Jitter</th><th>Última queda</th><th>Duração</th><th>Última coleta</th></tr></thead><tbody>
              {filteredLatest.map((item) => {
                const alerta = Number(item.packet_loss_percent) > 0 || Number(item.latency_ms) >= 50;
                const incident = (incidentsByDevice.get(item.device_ip || item.device_name) || [])[0];
                const key = item.device_ip || item.device_name;
                return <Fragment key={key}><tr className="monitor-device-row" onClick={() => setSelectedDevice(selectedDevice === key ? null : key)}><td><strong>{item.device_name || "—"}</strong></td><td>{item.device_ip || "—"}</td><td><StatusBadge active={item.status === "up"}>{item.status === "up" ? "Online" : "Offline"}</StatusBadge></td><td className={alerta ? "table-alert" : ""}>{Number(item.latency_ms || 0).toFixed(3)} ms</td><td className={Number(item.packet_loss_percent) > 0 ? "table-alert" : ""}>{item.packet_loss_percent ?? "—"}%</td><td>{Number(item.jitter_ms || 0).toFixed(3)} ms</td><td>{incident ? new Date(incident.started_at).toLocaleString("pt-BR") : "Nenhuma registrada"}</td><td>{incidentDuration(incident)}</td><td>{item.collected_at ? new Date(item.collected_at).toLocaleString("pt-BR") : "—"}</td></tr></Fragment>;
              })}
              {!latest.length && <tr><td colSpan="9">Nenhuma métrica recebida ainda.</td></tr>}
              {latest.length > 0 && !filteredLatest.length && <tr><td colSpan="9">Nenhum equipamento corresponde aos filtros.</td></tr>}
            </tbody></table></div>
          )}
        </article>

        {selectedItem && (
          <div className="selected-device-modal" role="dialog" aria-modal="true" aria-labelledby="selected-device-title" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedDevice(null); }}>
            <section id="topology-panel" className="panel selected-device-view">
            <div className="selected-device-view__heading">
              <div><span className="panel-kicker">Equipamento selecionado</span><h2 id="selected-device-title">{selectedItem.device_name} <small>• {selectedItem.device_ip}</small></h2></div>
              <button type="button" className="selected-device-view__close" onClick={() => setSelectedDevice(null)}>Fechar</button>
            </div>
            {renderDetail(selectedItem)}
            {selectedItem && <div className="switch-map-panel">
              <div className="panel-heading"><div><span className="panel-kicker">Topologia física</span><h2>{selectedItem.device_name}</h2></div><span className="counter">{interfaceLatest.length} portas</span></div>
              <div className="switch-face">
                <div className="switch-face__title">{selectedItem.device_name}</div>
                <div className="switch-ports">
                  {interfaceLatest.filter((port) => !/Bridge|vlan/i.test(port.interface_name)).sort((a,b) => a.interface_index-b.interface_index).map((port) => {
                    const active = Number(port.status) === 1;
                    const critical = getPortAlerts(port).length > 0;
                    const totalMbps = Number(port.rx_mbps || 0) + Number(port.tx_mbps || 0);
                    const link = linksByPort.get(String(port.interface_index)) || state.links.find((item) => String(item.local_interface_name || "").toLowerCase() === String(port.interface_name || "").toLowerCase());
                    const linkLabel = link ? `↔ ${link.remote_device_name || link.remote_device_ip || "vizinho"}` : "";
                    return <div key={port.interface_index} className={`switch-port ${active ? "is-up" : "is-down"} ${critical ? "is-critical" : ""} ${link ? "has-link" : ""}`} onClick={() => setSelectedPort(String(port.interface_index))} data-tooltip={`${port.interface_name} ${linkLabel} • Fluxo total ${totalMbps.toFixed(3)} Mbps • RX ${Number(port.rx_mbps || 0).toFixed(2)} Mbps • TX ${Number(port.tx_mbps || 0).toFixed(2)} Mbps`}><span className="switch-port__index">{port.interface_index}</span><small>Σ {totalMbps.toFixed(2)}</small></div>;
                  })}
                </div>
                <div className="switch-special">
                  {interfaceLatest.filter((port) => /Bridge|vlan/i.test(port.interface_name)).map((port) => { const totalMbps = Number(port.rx_mbps || 0) + Number(port.tx_mbps || 0); return <div key={port.interface_index} onClick={() => setSelectedPort(String(port.interface_index))} className={`switch-special__port ${Number(port.status) === 1 ? "is-up" : "is-down"}`} data-tooltip={`${port.interface_name} • Fluxo total ${totalMbps.toFixed(3)} Mbps • RX ${Number(port.rx_mbps || 0).toFixed(2)} Mbps • TX ${Number(port.tx_mbps || 0).toFixed(2)} Mbps`}><span>{port.interface_name}</span><small>Σ {totalMbps.toFixed(2)} Mbps</small></div>; })}
                </div>
                <div className="topology-links">
                  <div className="topology-links__heading"><span className="panel-kicker">Enlaces detectados</span><strong>{state.links.length ? `${state.links.length} vizinho(s) LLDP/CDP` : "Nenhum vizinho informado"}</strong></div>
                  {state.links.length ? state.links.map((link) => <div className="topology-link-row" key={link.id || `${link.local_interface_index}-${link.remote_device_ip || link.remote_device_name}`}><span>{link.local_interface_name || `Porta ${link.local_interface_index}`}</span><b>↔</b><span>{link.remote_device_name || link.remote_device_ip || "Vizinho desconhecido"}{link.remote_interface_name ? ` • ${link.remote_interface_name}` : ""}</span><small>{String(link.protocol || "lldp").toUpperCase()}</small></div>) : <p className="topology-links__empty">Ative o LLDP/CDP no equipamento e envie o coletor para preencher as conexões.</p>}
                </div>
                {renderPortDetail()}
                <div className="switch-legend"><span><i className="legend-dot is-up" />Ativa</span><span><i className="legend-dot is-down" />Inativa</span><span><i className="legend-dot is-critical" />Alerta</span></div>
              </div>
            </div>}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}

function OfflineAlertToast({ alert, onDismiss, onOpen }) {
  useEffect(() => {
    const timer = setTimeout(() => onDismiss(alert.id), alert.resumo ? 15000 : 20000);
    return () => clearTimeout(timer);
  }, [alert.id, alert.resumo, onDismiss]);

  const clicavel = Boolean(alert.clienteId && onOpen);

  function abrirCliente() {
    if (!clicavel) return;
    onDismiss(alert.id);
    onOpen(alert);
  }

  function abrirPeloTeclado(event) {
    if (!clicavel) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      abrirCliente();
    }
  }

  return (
    <div
      className={classNames("offline-alert-toast", alert.resumo && "is-summary", clicavel && "is-clickable")}
      role={clicavel ? "button" : "alert"}
      tabIndex={clicavel ? 0 : undefined}
      title={clicavel ? "Abrir cadastro do cliente" : undefined}
      onClick={clicavel ? abrirCliente : undefined}
      onKeyDown={clicavel ? abrirPeloTeclado : undefined}
    >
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
        onClick={(event) => {
          event.stopPropagation();
          onDismiss(alert.id);
        }}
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
  const [module, setModuleState] = useState(() => {
    if (typeof window === "undefined") return "clientes";
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get("convite") || params.get("area") === "comercial") return "comercial";
      return window.localStorage.getItem("flash_active_module") || "clientes";
    } catch {
      return "clientes";
    }
  });
  const [offlineAlerts, setOfflineAlerts] = useState([]);

  const moduleRef = useRef(module);

  useEffect(() => {
    moduleRef.current = module;
  }, [module]);

  const setModule = useCallback((nextModule) => {
    setModuleState(nextModule);
    try {
      window.localStorage.setItem("flash_active_module", nextModule);
    } catch {
      // A navegação continua funcionando mesmo se o armazenamento estiver indisponível.
    }
  }, []);

  const dismissOfflineAlert = useCallback((id) => {
    setOfflineAlerts((current) => current.filter((alert) => alert.id !== id));
  }, []);

  const openOfflineAlert = useCallback((alert) => {
    if (!alert.clienteId) return;
    setCustomerId(alert.clienteId);
    setModule("clientes");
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
        clienteId: item.cliente_id,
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

        if (novos.length && moduleRef.current !== "comercial") {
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

  if (module === "tecnico") {
    content = <TechnicalAccessPage onNavigate={setModule} />;
  } else if (module === "rede") {
    content = <OfflineCustomersPage onBackToClients={() => setModule("clientes")} onSelect={(id) => { setCustomerId(id); setModule("clientes"); }} onNavigate={setModule} />;
  } else if (module === "monitoramento") {
    content = <DudeMonitoringPage onNavigate={setModule} />;
  } else if (module === "comercial") {
    content = <CommercialPage onNavigate={setModule} />;
  } else if (module === "historico") {
    content = <OfflineHistoryPage onBackToClients={() => setModule("clientes")} onSelect={(id) => { setCustomerId(id); setModule("clientes"); }} onNavigate={setModule} />;
  } else if (module === "financeiro") {
    content = <FinancePage onNavigate={setModule} />;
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
      {module !== "tecnico" && module !== "comercial" && (
        <div className="offline-alert-stack" aria-live="assertive">
          {offlineAlerts.map((alert) => (
            <OfflineAlertToast key={alert.id} alert={alert} onDismiss={dismissOfflineAlert} onOpen={openOfflineAlert} />
          ))}
        </div>
      )}
    </>
  );
}
