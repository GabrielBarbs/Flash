import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Building2,
  BriefcaseBusiness,
  CalendarClock,
  Check,
  ChevronDown,
  CircleDollarSign,
  ClipboardList,
  Clock3,
  Filter,
  Gauge,
  ListFilter,
  MapPin,
  MessageCircle,
  MoreHorizontal,
  Phone,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Tag,
  ShieldCheck,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { FlashLogo, FlashLogoWhite } from "./FlashLogo";
import {
  createCommercialActivity,
  createCommercialDeal,
  createCommercialFunnel,
  createCommercialLead,
  createCommercialStage,
  updateCommercialStage,
  activateCommercialInvite,
  createCommercialUser,
  getCommercialBoard,
  getCommercialInvite,
  loginCommercial,
  moveCommercialDeal,
  resendCommercialInvite,
} from "./api";
import "./commercial.css";

const SESSION_KEY = "flash_comercial_user";
const TOKEN_KEY = "flash_comercial_token";

function readSession() {
  try {
    const user = JSON.parse(window.localStorage.getItem(SESSION_KEY) || "null");
    const token = window.localStorage.getItem(TOKEN_KEY);
    return user && token ? { user, token } : null;
  } catch {
    return null;
  }
}

function initials(value) {
  return String(value || "U")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join("");
}

function money(value) {
  return Number(value || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function shortDate(value) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

function roleLabel(role) {
  return { admin: "Administrador", gestor: "Gestor", vendedor: "Vendedor" }[role] || role;
}

function fullDate(value) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}


function leadTags(lead) {
  const tags = lead?.campos?.tags;
  if (Array.isArray(tags)) return tags.filter(Boolean);
  return String(tags || "").split(",").map((tag) => tag.trim()).filter(Boolean);
}

function leadField(lead, key) {
  return String(lead?.campos?.[key] || "").trim();
}

function activityIcon(type) {
  if (type === "call") return Phone;
  if (type === "opa_message") return MessageCircle;
  if (type === "stage_change") return MoveStageIcon;
  if (type === "meeting") return CalendarClock;
  return Activity;
}

function MoveStageIcon(props) {
  return <ArrowLeft {...props} className="commercial-stage-icon" />;
}

function CommercialInvitePage({ token }) {
  const [invite, setInvite] = useState(null);
  const [form, setForm] = useState({ senha: "", confirmacao: "" });
  const [state, setState] = useState({ loading: true, submitting: false, error: "", done: false });

  useEffect(() => {
    let active = true;
    getCommercialInvite(token)
      .then((data) => { if (active) setInvite(data.convite); })
      .catch((error) => { if (active) setState({ loading: false, submitting: false, error: error.message || "Convite inválido ou expirado.", done: false }); })
      .finally(() => { if (active) setState((current) => ({ ...current, loading: false })); });
    return () => { active = false; };
  }, [token]);

  async function submit(event) {
    event.preventDefault();
    if (form.senha.length < 8) {
      setState((current) => ({ ...current, error: "A senha precisa ter pelo menos 8 caracteres." }));
      return;
    }
    if (form.senha !== form.confirmacao) {
      setState((current) => ({ ...current, error: "As senhas não coincidem." }));
      return;
    }
    setState((current) => ({ ...current, submitting: true, error: "" }));
    try {
      await activateCommercialInvite(token, form.senha);
      setState((current) => ({ ...current, submitting: false, done: true }));
    } catch (error) {
      setState((current) => ({ ...current, submitting: false, error: error.message || "Não foi possível criar sua senha." }));
    }
  }

  function goToLogin() {
    window.history.replaceState({}, "", "/index.html?area=comercial");
    window.localStorage.setItem("flash_active_module", "comercial");
    window.location.reload();
  }

  if (state.loading) return <div className="commercial-auth-page"><div className="commercial-auth-card"><span className="commercial-kicker">Convite comercial</span><h1>Validando convite...</h1></div></div>;
  if (state.done) return <div className="commercial-auth-page"><div className="commercial-auth-card"><div className="commercial-auth-icon"><Check size={25} /></div><span className="commercial-kicker">Acesso ativado</span><h1>Senha criada com sucesso</h1><p>Agora você já pode entrar no Flash Comercial com seu e-mail e sua senha.</p><button type="button" className="commercial-primary-button" onClick={goToLogin}>Ir para o login</button></div></div>;

  return (
    <div className="commercial-auth-page">
      <div className="commercial-auth-card">
        <div className="commercial-auth-brand"><FlashLogo /></div>
        <div className="commercial-auth-icon"><ShieldCheck size={25} /></div>
        <span className="commercial-kicker">Convite comercial</span>
        <h1>Criar sua senha</h1>
        {invite && <p>Olá, <strong>{invite.nome}</strong>. Crie a senha para acessar o Flash Comercial pelo e-mail <strong>{invite.email}</strong>.</p>}
        {!invite && <div className="commercial-error" role="alert">{state.error || "Convite inválido ou expirado."}</div>}
        {invite && <form onSubmit={submit}>
          <label className="commercial-field"><span>Nova senha *</span><input autoFocus type="password" autoComplete="new-password" value={form.senha} onChange={(event) => setForm({ ...form, senha: event.target.value })} placeholder="Mínimo de 8 caracteres" /></label>
          <label className="commercial-field"><span>Confirmar senha *</span><input type="password" autoComplete="new-password" value={form.confirmacao} onChange={(event) => setForm({ ...form, confirmacao: event.target.value })} /></label>
          {state.error && <div className="commercial-error" role="alert">{state.error}</div>}
          <button className="commercial-primary-button" disabled={state.submitting}>{state.submitting ? "Ativando acesso..." : "Criar senha e ativar acesso"}</button>
        </form>}
      </div>
    </div>
  );
}

function CommercialLogin({ onLogin }) {
  const [identifier, setIdentifier] = useState("");
  const [senha, setSenha] = useState("");
  const [state, setState] = useState({ loading: false, error: "" });

  async function submit(event) {
    event.preventDefault();
    const normalizedIdentifier = identifier.trim();
    const isGabrielShortcut = normalizedIdentifier === "2026";
    if (!normalizedIdentifier) {
      setState({ loading: false, error: "Informe seu e-mail de acesso." });
      return;
    }
    if (!isGabrielShortcut && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedIdentifier)) {
      setState({ loading: false, error: "Informe um e-mail válido para entrar." });
      return;
    }
    setState({ loading: true, error: "" });
    try {
      const data = await loginCommercial(normalizedIdentifier, senha);
      window.localStorage.setItem(SESSION_KEY, JSON.stringify(data.user));
      window.localStorage.setItem(TOKEN_KEY, data.token);
      onLogin({ user: data.user, token: data.token });
    } catch (error) {
      setState({ loading: false, error: error.message || "Acesso não autorizado." });
    }
  }

  const isGabrielShortcut = identifier.trim() === "2026";

  return (
    <div className="commercial-auth-page">
      <div className="commercial-auth-card">
        <div className="commercial-auth-brand"><FlashLogo /></div>
        <h1>Flash Comercial</h1>
        <form onSubmit={submit}>
          <label className="commercial-field" htmlFor="commercial-login-identifier">
            <span>E-mail de acesso</span>
            <input
              id="commercial-login-identifier"
              autoFocus
              type={isGabrielShortcut ? "text" : "email"}
              inputMode={isGabrielShortcut ? "numeric" : "email"}
              autoComplete="username"
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
              placeholder={isGabrielShortcut ? "2026" : "nome@flashbarretos.com.br"}
            />
          </label>
          <label className="commercial-field" htmlFor="commercial-login-password">
            <span>Senha</span>
            <input
              id="commercial-login-password"
              type="password"
              autoComplete="current-password"
              value={senha}
              onChange={(event) => setSenha(event.target.value)}
              placeholder="Digite sua senha"
            />
          </label>
          {state.error && <div className="commercial-error" role="alert">{state.error}</div>}
          <button className="commercial-primary-button" disabled={state.loading}>{state.loading ? "Validando..." : "Entrar no Comercial"}</button>
        </form>
      </div>
    </div>
  );
}
function Kpi({ icon: Icon, label, value, helper, tone }) {
  return <div className={`commercial-kpi tone-${tone}`}><div className="commercial-kpi-icon"><Icon size={17} /></div><div><span>{label}</span><strong>{value}</strong><small>{helper}</small></div></div>;
}

function DealCard({ deal, selected, onSelect, onDragStart }) {
  return (
    <article className={`commercial-deal-card ${selected ? "is-selected" : ""}`} draggable onDragStart={(event) => onDragStart(event, deal.id)} onClick={() => onSelect(deal.id)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") onSelect(deal.id); }} tabIndex={0} role="button" aria-label={`Abrir negócio ${deal.leadNome}`}>
      <div className="commercial-deal-top"><div><strong>{deal.leadNome || "Lead sem nome"}</strong><span>{deal.leadEmpresa || "Sem empresa informada"}</span></div><span className={`commercial-badge ${deal.prioridade || "normal"}`}>{deal.prioridade === "alta" ? "Quente" : deal.prioridade === "media" ? "Morno" : "Novo"}</span></div>
      <strong className="commercial-deal-value">{money(deal.valor)}</strong>
      <div className="commercial-deal-bottom"><span className="commercial-owner"><span className="commercial-avatar tiny">{initials(deal.responsavelNome)}</span>{deal.responsavelNome || "Sem responsável"}</span><span className="commercial-next-action"><Clock3 size={12} />{deal.proximaAcao || "Sem próxima ação"}</span></div>
    </article>
  );
}

function FunnelCard({ funnel, onOpen }) {
  return (
    <button type="button" className="commercial-funnel-card" onClick={() => onOpen(funnel.id)}>
      <span className="commercial-funnel-card-icon"><BriefcaseBusiness size={18} /></span>
      <span className="commercial-funnel-card-copy"><strong>{funnel.nome}</strong><small>Entrar neste kanban</small></span>
      <ArrowRight size={17} className="commercial-funnel-card-arrow" />
    </button>
  );
}

function FunnelList({ funnels, onOpen, onCreate, loading }) {
  return (
    <section className="commercial-funnel-list">
      {loading ? <div className="commercial-loading">Carregando funis...</div> : funnels.length ? <div className="commercial-funnel-grid">{funnels.map((funnel) => <FunnelCard key={funnel.id} funnel={funnel} onOpen={onOpen} />)}</div> : <div className="commercial-empty-list"><BriefcaseBusiness size={22} /><strong>Nenhum funil cadastrado.</strong><span>Crie o primeiro funil para organizar a operação comercial.</span><button type="button" className="commercial-primary-button" onClick={onCreate}><Plus size={15} />Criar primeiro funil</button></div>}
    </section>
  );
}

function CommercialWorkspace({ session, onNavigate, onLogout }) {
  const emptyBoard = { scope: "funnel", funis: [], funil: null, etapas: [], negocios: [], leads: [], atividades: [], usuarios: [] };
  const [board, setBoard] = useState(emptyBoard);
  const [globalBoard, setGlobalBoard] = useState({ ...emptyBoard, scope: "global" });
  const [selectedFunnelId, setSelectedFunnelId] = useState("");
  const [selectedId, setSelectedId] = useState(null);
  const [view, setView] = useState("funnels");
  const [search, setSearch] = useState("");
  const [ownerFilter, setOwnerFilter] = useState("todos");
  const [modal, setModal] = useState(null);
  const [stageToEdit, setStageToEdit] = useState(null);
  const [leadToView, setLeadToView] = useState(null);
  const [feedback, setFeedback] = useState("");
  const [loading, setLoading] = useState(true);
  const [detailOpen, setDetailOpen] = useState(false);
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [stageFilter, setStageFilter] = useState("todos");
  const [priorityFilter, setPriorityFilter] = useState("todos");
  const [originFilter, setOriginFilter] = useState("todos");

  const selected = selectedId ? board.negocios.find((item) => String(item.id) === String(selectedId)) || null : null;
  const selectedStage = board.etapas.find((item) => String(item.id) === String(selected?.etapaId));
  const isFunnelContext = Boolean(selectedFunnelId);
  const activeTitle = view === "funnels"
    ? "Kanban"
    : view === "globalActivities"
      ? "Atividades gerais"
      : view === "globalLeads"
        ? "Leads gerais"
        : board.funil?.nome || "Kanban";
  const headingTitle = view === "funnels"
    ? "Kanban"
    : view === "globalActivities"
      ? "Atividades gerais"
      : view === "globalLeads"
        ? "Leads gerais"
        : view === "activities"
          ? "Atividades do funil"
          : view === "leads"
            ? "Leads do funil"
            : board.funil?.nome || "Kanban";

  function clearInvalidSession() {
    window.localStorage.removeItem(SESSION_KEY);
    window.localStorage.removeItem(TOKEN_KEY);
    onLogout();
  }

  function handleLoadError(error, fallback) {
    if (error?.message === "autenticacao_comercial_necessaria") {
      clearInvalidSession();
      return;
    }
    setFeedback(error?.message || fallback);
  }

  async function loadGlobalBoard() {
    setLoading(true);
    try {
      const data = await getCommercialBoard({ scope: "global" });
      setGlobalBoard(data);
      setBoard((current) => ({ ...current, funis: data.funis || [] }));
    } catch (error) {
      handleLoadError(error, "Não foi possível carregar os dados comerciais.");
    } finally {
      setLoading(false);
    }
  }

  async function loadFunnel(funnelId) {
    if (!funnelId) return;
    setSelectedFunnelId(String(funnelId));
    setView("pipeline");
    setLoading(true);
    try {
      const data = await getCommercialBoard({ funilId: funnelId, scope: "funnel" });
      setBoard(data);
      setSelectedFunnelId(String(funnelId));
      setSelectedId((current) => current && data.negocios?.some((item) => String(item.id) === String(current)) ? current : null);
    } catch (error) {
      handleLoadError(error, "Não foi possível carregar este funil.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadGlobalBoard(); }, []);
  useEffect(() => { if (!feedback) return undefined; const timer = setTimeout(() => setFeedback(""), 3500); return () => clearTimeout(timer); }, [feedback]);

  const filteredDeals = useMemo(() => board.negocios.filter((deal) => {
    const query = search.trim().toLowerCase();
    const matchesSearch = !query || (deal.leadNome + " " + deal.leadEmpresa + " " + deal.titulo).toLowerCase().includes(query);
    const matchesOwner = ownerFilter === "todos" || String(deal.responsavelId) === String(ownerFilter);
    const matchesStage = stageFilter === "todos" || String(deal.etapaId) === String(stageFilter);
    const matchesPriority = priorityFilter === "todos" || String(deal.prioridade || "normal") === String(priorityFilter);
    const matchesOrigin = originFilter === "todos" || board.leads.find((lead) => String(lead.id) === String(deal.leadId))?.origem === originFilter;
    return matchesSearch && matchesOwner && matchesStage && matchesPriority && matchesOrigin;
  }), [board.negocios, board.leads, search, ownerFilter, stageFilter, priorityFilter, originFilter]);

  const filteredFunnelLeads = useMemo(() => {
    const query = search.trim().toLowerCase();
    return board.leads.filter((lead) => {
      const haystack = (lead.nome + " " + lead.empresa + " " + lead.telefone + " " + lead.email + " " + lead.origem + " " + leadField(lead, "cidade") + " " + leadTags(lead).join(" ")).toLowerCase();
      return !query || haystack.includes(query);
    });
  }, [board.leads, search]);

  const filteredGlobalLeads = useMemo(() => {
    const query = search.trim().toLowerCase();
    return globalBoard.leads.filter((lead) => {
      const haystack = (lead.nome + " " + lead.empresa + " " + lead.telefone + " " + lead.email + " " + lead.origem + " " + leadField(lead, "cidade") + " " + leadTags(lead).join(" ")).toLowerCase();
      return !query || haystack.includes(query);
    });
  }, [globalBoard.leads, search]);

  const pipelineValue = board.negocios.reduce((sum, deal) => sum + Number(deal.valor || 0), 0);
  const activitiesToday = board.atividades.filter((item) => shortDate(item.criadoEm) === shortDate(new Date())).length;

  async function refreshCurrent() {
    if (selectedFunnelId) return loadFunnel(selectedFunnelId);
    return loadGlobalBoard();
  }

  async function submitCreateLead(payload) {
    await createCommercialLead({ ...payload, funilId: payload.funilId || selectedFunnelId || "" });
    setModal(null);
    setFeedback("Lead cadastrado com sucesso.");
    await refreshCurrent();
  }
  async function submitCreateDeal(payload) {
    try {
      await createCommercialDeal({ ...payload, funilId: selectedFunnelId });
      setModal(null);
      setFeedback("Negócio criado no pipeline.");
      await refreshCurrent();
    } catch (error) {
      setFeedback(error.message === "lead_ja_possui_negocio_no_funil" ? "Este lead já possui um negócio neste funil." : (error.message || "Não foi possível criar o negócio."));
    }
  }
  async function submitCreateActivity(payload) {
    try {
      await createCommercialActivity({ ...payload, negocioId: selected?.id || payload.negocioId || null, leadId: selected?.leadId || payload.leadId || null });
      setModal(null);
      setFeedback("Atividade registrada no histórico.");
      await refreshCurrent();
    } catch (error) {
      setFeedback(error.message || "Não foi possível salvar a atividade.");
      throw error;
    }
  }
  async function submitCreateStage(payload) {
    await createCommercialStage({ ...payload, funilId: payload.funilId || selectedFunnelId || "" });
    setModal(null);
    setStageToEdit(null);
    setFeedback("Etapa criada.");
    await refreshCurrent();
  }
  async function submitUpdateStage(payload) {
    if (!stageToEdit?.id) return;
    await updateCommercialStage(stageToEdit.id, payload);
    setModal(null);
    setStageToEdit(null);
    setFeedback("Etapa atualizada.");
    await refreshCurrent();
  }
  async function submitCreateFunnel(payload) {
    await createCommercialFunnel(payload);
    setModal(null);
    setView("funnels");
    setSelectedFunnelId("");
    setSelectedId(null);
    setFeedback("Funil criado com sucesso.");
    await loadGlobalBoard();
  }
  async function submitCreateUser(payload) {
    try {
      await createCommercialUser(payload);
      setModal(null);
      setFeedback("Usuário criado. O convite foi enviado por e-mail.");
      await refreshCurrent();
    } catch (error) {
      setFeedback(error.message || "Usuário criado, mas não foi possível enviar o convite. Verifique a configuração do Resend.");
      await refreshCurrent();
    }
  }
  async function submitResendInvite(userId) {
    try {
      await resendCommercialInvite(userId);
      setFeedback("Convite reenviado por e-mail.");
      await refreshCurrent();
    } catch (error) {
      setFeedback(error.message || "Não foi possível reenviar o convite. Verifique a configuração do Resend.");
    }
  }

  async function moveDeal(dealId, etapaId) {
    try {
      await moveCommercialDeal(dealId, etapaId);
      setFeedback("Negócio movido e mudança registrada no histórico.");
      await refreshCurrent();
    } catch (error) {
      setFeedback(error.message || "Não foi possível mover o negócio.");
    }
  }

  function handleDrop(event, etapaId) {
    event.preventDefault();
    const dealId = event.dataTransfer.getData("text/plain");
    if (dealId) moveDeal(dealId, etapaId);
  }
  function openDeal(id) { setSelectedId(id); setDetailOpen(true); }
  function openLead(lead) { setLeadToView(lead); setModal("leadDetails"); }
  function closeDetail() { setSelectedId(null); setDetailOpen(false); }
  function goToKanban() {
    setView("funnels");
    setSelectedFunnelId("");
    setSelectedId(null);
    setDetailOpen(false);
    setSearch("");
  }
  function goToGlobal(nextView) {
    setView(nextView);
    setSelectedFunnelId("");
    setSelectedId(null);
    setDetailOpen(false);
    setSearch("");
    loadGlobalBoard();
  }
  function chooseWorkspace(workspace) {
    setWorkspaceMenuOpen(false);
    if (workspace === "operacional") onNavigate?.("monitoramento");
    else goToKanban();
  }
  function resetFilters() { setStageFilter("todos"); setPriorityFilter("todos"); setOriginFilter("todos"); setOwnerFilter("todos"); }
  function logout() { window.localStorage.removeItem(SESSION_KEY); window.localStorage.removeItem(TOKEN_KEY); onLogout(); }

  const funnelBoard = isFunnelContext && (view === "pipeline" || view === "activities" || view === "leads");

  return (
    <div className={"commercial-shell " + (detailOpen && isFunnelContext ? "detail-open" : "detail-closed")}>
      <aside className="commercial-sidebar" aria-label="Navegação comercial">
        <div className="commercial-brand"><FlashLogoWhite /></div>
        <div className="commercial-workspace-switcher">
          <button type="button" className="commercial-workspace" onClick={() => setWorkspaceMenuOpen((current) => !current)} aria-expanded={workspaceMenuOpen}>
            <span className="commercial-workspace-avatar">FC</span><span className="commercial-workspace-copy"><strong>Flash Comercial</strong><small>Ambiente interno</small></span><ChevronDown size={15} />
          </button>
          {workspaceMenuOpen && <div className="commercial-workspace-menu" role="menu">
            <button type="button" className="is-active" onClick={() => chooseWorkspace("comercial")} role="menuitem"><BriefcaseBusiness size={15} /><span><strong>Comercial</strong><small>CRM e pipeline</small></span><Check size={15} /></button>
            <button type="button" onClick={() => chooseWorkspace("operacional")} role="menuitem"><Gauge size={15} /><span><strong>Operacional</strong><small>Monitoramento da rede</small></span></button>
          </div>}
        </div>
        <nav className="commercial-nav">
          <span>Comercial</span>
          <button type="button" className={view === "funnels" || funnelBoard ? "is-active" : ""} onClick={goToKanban}><BriefcaseBusiness size={16} />Kanban <b>CRM</b></button>
        </nav>
        <nav className="commercial-nav commercial-nav-secondary">
          <span>Gestão</span>
          <button type="button" className={view === "globalActivities" ? "is-active" : ""} onClick={() => goToGlobal("globalActivities")}><Activity size={16} />Atividades <b>{globalBoard.atividades.length}</b></button>
          <button type="button" className={view === "globalLeads" ? "is-active" : ""} onClick={() => goToGlobal("globalLeads")}><Users size={16} />Leads <b>{globalBoard.leads.length}</b></button>
          <button type="button" onClick={() => setModal("team")}><UserPlus size={16} />Equipe</button>
        </nav>
        <div className="commercial-sidebar-footer"><button className="commercial-profile" type="button" onClick={logout}><span className="commercial-avatar">{initials(session.user.nome)}</span><div><strong>{session.user.nome}</strong><small>{roleLabel(session.user.perfil)} · Sair</small></div><ChevronDown size={14} /></button></div>
      </aside>

      <main className="commercial-main">
        <header className="commercial-topbar"><div className="commercial-breadcrumb"><strong>Flash Comercial</strong><span>/</span><strong>{activeTitle}</strong></div><div className="commercial-topbar-actions"><span className="commercial-environment-label">Ambiente comercial</span><button type="button" className="commercial-icon-button" aria-label="Notificações"><Activity size={17} /></button><span className="commercial-avatar avatar-blue">{initials(session.user.nome)}</span></div></header>
        <div className="commercial-page">
           <div className="commercial-action-strip">
             <div className="commercial-heading-actions">
               {view === "funnels" && <button type="button" className="commercial-primary-button" onClick={() => setModal("funnel")}><Plus size={16} />Novo funil</button>}
               {view === "globalActivities" && <button type="button" className="commercial-primary-button" onClick={() => setModal("activity")}><Plus size={16} />Nova atividade</button>}
               {view === "globalLeads" && <button type="button" className="commercial-primary-button" onClick={() => setModal("lead")}><UserPlus size={16} />Novo lead</button>}
               {funnelBoard && view === "pipeline" && <><button type="button" className="commercial-secondary-button" onClick={() => setModal("lead")}><UserPlus size={16} />Novo lead</button><button type="button" className="commercial-primary-button" onClick={() => setModal("deal")}><Plus size={16} />Novo negócio</button></>}
               {funnelBoard && view === "activities" && <button type="button" className="commercial-primary-button" onClick={() => setModal("activity")}><Plus size={16} />Nova atividade</button>}
               {funnelBoard && view === "leads" && <button type="button" className="commercial-primary-button" onClick={() => setModal("lead")}><UserPlus size={16} />Novo lead</button>}
             </div>
           </div>

          {funnelBoard && <section className="commercial-kpis" aria-label="Resumo do funil"><Kpi icon={BriefcaseBusiness} label="Negócios ativos" value={board.negocios.length} helper="neste funil" tone="blue" /><Kpi icon={CircleDollarSign} label="Valor em potencial" value={money(pipelineValue)} helper="neste funil" tone="green" /><Kpi icon={CalendarClock} label="Atividades hoje" value={activitiesToday} helper={board.atividades.length + " neste funil"} tone="amber" /><Kpi icon={Clock3} label="Ações pendentes" value={board.atividades.filter((item) => !item.concluida).length} helper="neste funil" tone="red" /></section>}

          {funnelBoard && <div className="commercial-toolbar"><div className="commercial-tabs"><button type="button" className={view === "pipeline" ? "is-active" : ""} onClick={() => setView("pipeline")}>Funil</button><button type="button" className={view === "activities" ? "is-active" : ""} onClick={() => setView("activities")}>Atividades <b>{board.atividades.length}</b></button><button type="button" className={view === "leads" ? "is-active" : ""} onClick={() => setView("leads")}>Leads <b>{board.leads.length}</b></button></div><div className="commercial-toolbar-actions"><label className="commercial-search"><Search size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar neste funil" /></label><select className="commercial-filter" value={ownerFilter} onChange={(event) => setOwnerFilter(event.target.value)} aria-label="Filtrar por responsável"><option value="todos">Todos responsáveis</option>{board.usuarios.map((user) => <option key={user.id} value={user.id}>{user.nome}</option>)}</select><button type="button" className={"commercial-icon-button bordered " + (filterOpen ? "is-active" : "")} aria-label="Filtros" onClick={() => setFilterOpen((current) => !current)}><SlidersHorizontal size={16} /></button></div></div>}

          {funnelBoard && filterOpen && <div className="commercial-filter-panel"><label><span>Etapa</span><select value={stageFilter} onChange={(event) => setStageFilter(event.target.value)}><option value="todos">Todas as etapas</option>{board.etapas.map((stage) => <option key={stage.id} value={stage.id}>{stage.nome}</option>)}</select></label><label><span>Prioridade</span><select value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value)}><option value="todos">Todas</option><option value="alta">Quente</option><option value="media">Morno</option><option value="normal">Normal</option></select></label><label><span>Origem</span><select value={originFilter} onChange={(event) => setOriginFilter(event.target.value)}><option value="todos">Todas as origens</option>{[...new Set(board.leads.map((lead) => lead.origem).filter(Boolean))].map((origin) => <option key={origin} value={origin}>{origin}</option>)}</select></label><button type="button" className="commercial-text-button" onClick={resetFilters}>Limpar filtros</button></div>}

          {loading && view === "funnels" ? <div className="commercial-loading">Carregando dados comerciais...</div> : view === "funnels" ? <FunnelList funnels={globalBoard.funis || []} onOpen={loadFunnel} onCreate={() => setModal("funnel")} loading={loading} /> : view === "globalActivities" ? <ActivitiesView activities={globalBoard.atividades} onCreate={() => setModal("activity")} isGlobal /> : view === "globalLeads" ? <LeadsView leads={filteredGlobalLeads} onCreate={() => setModal("lead")} onSelect={openLead} isGlobal /> : loading && isFunnelContext ? <div className="commercial-loading">Carregando funil...</div> : view === "pipeline" ? <section className="commercial-pipeline"><div className="commercial-pipeline-head"><span><i />{board.funil?.nome || "Funil"} <small>Dados atuais</small></span><button type="button" className="commercial-text-button" onClick={() => { setStageToEdit(null); setModal("stage"); }}><Plus size={14} />Nova etapa</button></div>{!board.negocios.length && <div className="commercial-empty-board"><div className="commercial-empty-board-icon"><ClipboardList size={20} /></div><div><strong>Seu funil começa com uma oportunidade.</strong><p>Cadastre o contato, registre a origem e transforme-o em negócio para acompanhar cada etapa.</p></div><div className="commercial-empty-board-actions"><button type="button" className="commercial-secondary-button" onClick={() => setModal("lead")}><UserPlus size={15} />Cadastrar lead</button><button type="button" className="commercial-primary-button" onClick={() => setModal("deal")}><Plus size={15} />Criar negócio</button></div></div>}<div className="commercial-kanban">{board.etapas.map((stage) => { const deals = filteredDeals.filter((deal) => String(deal.etapaId) === String(stage.id)); return <section className="commercial-column" key={stage.id} onDragOver={(event) => event.preventDefault()} onDrop={(event) => handleDrop(event, stage.id)}><header><div className="commercial-column-title"><i style={{ background: stage.cor || "#2563eb" }} />{stage.nome}<b>{deals.length}</b></div><div className="commercial-column-meta"><small>{money(deals.reduce((sum, item) => sum + Number(item.valor || 0), 0))}</small><button type="button" className="commercial-column-edit" aria-label={`Editar etapa ${stage.nome}`} title="Editar etapa" onClick={(event) => { event.stopPropagation(); setStageToEdit(stage); setModal("stage"); }}><Pencil size={13} /></button></div></header><div className="commercial-deal-stack">{deals.map((deal) => <DealCard key={deal.id} deal={deal} selected={String(selected?.id) === String(deal.id)} onSelect={openDeal} onDragStart={(event, id) => event.dataTransfer.setData("text/plain", id)} />)}</div><button type="button" className="commercial-column-add" onClick={() => setModal("deal")}><Plus size={14} />Adicionar negócio</button></section>; })}</div></section> : view === "activities" ? <ActivitiesView activities={board.atividades} onCreate={() => setModal("activity")} /> : <LeadsView leads={filteredFunnelLeads} onCreate={() => setModal("lead")} onSelect={openLead} />}

        </div>
      </main>

      <aside className={"commercial-detail " + (detailOpen && isFunnelContext ? "is-open" : "is-closed")} aria-label="Detalhes do negócio"><div className="commercial-detail-head"><span>Detalhes do negócio</span><button type="button" className="commercial-icon-button" aria-label="Fechar painel" onClick={closeDetail}><X size={16} /></button></div>{selected ? <><div className="commercial-contact-head"><span className="commercial-avatar large avatar-purple">{initials(selected.leadNome)}</span><div><h2>{selected.leadNome}</h2><p>{selected.leadEmpresa || "Sem empresa informada"}</p><span className="commercial-badge hot">{selected.prioridade === "alta" ? "Lead quente" : "Em andamento"}</span></div></div><div className="commercial-detail-actions"><button type="button" className="commercial-primary-button" onClick={() => setModal("activity")}><Plus size={15} />Atividade</button></div><div className="commercial-deal-summary"><div><span>Valor do negócio</span><strong>{money(selected.valor)}</strong></div><div><span>Etapa atual</span><strong>{selectedStage?.nome || "-"}</strong></div></div><div className="commercial-detail-contact-actions" aria-label="Canais de contato temporariamente indisponíveis"><button type="button" className="commercial-secondary-button is-disabled" disabled title="Ligação temporariamente desativada" aria-label="Ligação temporariamente desativada"><Phone size={14} />Ligar</button><button type="button" className="commercial-secondary-button is-disabled" disabled title="WhatsApp temporariamente desativado" aria-label="WhatsApp temporariamente desativado"><MessageCircle size={14} />WhatsApp</button></div><div className="commercial-detail-section"><header><h3>Contexto do OPA</h3>{selected.opaResumo && <span className="commercial-sync-badge">Registrado</span>}</header><p>{selected.opaResumo || "Nenhum contexto do OPA registrado neste negócio."}</p></div><div className="commercial-detail-section"><header><h3>Histórico de ações</h3><button type="button" className="commercial-text-button" onClick={() => setModal("history")}>Ver tudo</button></header><div className="commercial-timeline">{board.atividades.filter((item) => String(item.negocioId) === String(selected.id)).slice(0, 5).map((item) => { const Icon = activityIcon(item.tipo); return <div key={item.id} className="commercial-timeline-item"><span><Icon size={11} /></span><div><strong>{item.titulo || item.resumo}</strong><small>{activityTypeLabel(item.tipo)} · {shortDate(item.criadoEm)}</small><p>{item.resumo || "Sem resumo registrado."}</p></div></div>; }) || <p>Nenhuma ação registrada.</p>}</div></div></> : <div className="commercial-empty-detail">Selecione um negócio para ver o histórico.</div>}</aside>

      {feedback && <div className="commercial-toast" role="status">{feedback}</div>}
      {modal === "deal" && selectedFunnelId && <DealModal leads={board.leads} deals={board.negocios} usuarios={board.usuarios} etapas={board.etapas} funilId={selectedFunnelId} onClose={() => setModal(null)} onSubmit={submitCreateDeal} onCreateLead={() => setModal("lead")} />}
      {modal === "lead" && <LeadModal funilId={selectedFunnelId} onClose={() => setModal(null)} onSubmit={submitCreateLead} />}
      {modal === "activity" && <ActivityModal leads={selectedFunnelId ? board.leads : globalBoard.leads} negocios={selectedFunnelId ? board.negocios : globalBoard.negocios} defaultNegocioId={selected?.id || ""} defaultLeadId={selected?.leadId || ""} onClose={() => setModal(null)} onSubmit={submitCreateActivity} />}
      {modal === "history" && selected && <DealHistoryModal deal={selected} lead={board.leads.find((lead) => String(lead.id) === String(selected.leadId))} stage={selectedStage} activities={board.atividades.filter((item) => String(item.negocioId) === String(selected.id))} onClose={() => setModal(null)} />}
      {modal === "leadDetails" && leadToView && <LeadDetailsModal lead={leadToView} deals={(selectedFunnelId ? board.negocios : globalBoard.negocios).filter((deal) => String(deal.leadId) === String(leadToView.id))} activities={selectedFunnelId ? board.atividades : globalBoard.atividades} funis={globalBoard.funis || []} onClose={() => { setLeadToView(null); setModal(null); }} />}
      {modal === "stage" && <StageModal key={stageToEdit?.id || "new"} funis={globalBoard.funis || []} defaultFunilId={selectedFunnelId} stage={stageToEdit} onClose={() => { setModal(null); setStageToEdit(null); }} onSubmit={stageToEdit ? submitUpdateStage : submitCreateStage} />}
      {modal === "funnel" && <FunnelModal onClose={() => setModal(null)} onSubmit={submitCreateFunnel} />}
      {modal === "team" && <TeamModal usuarios={(selectedFunnelId ? board : globalBoard).usuarios} onClose={() => setModal(null)} onSubmit={submitCreateUser} onResend={submitResendInvite} />}
    </div>
  );
}


function Modal({ title, kicker, onClose, children, className = "" }) { return <div className="commercial-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className={"commercial-modal " + className} role="dialog" aria-modal="true" aria-label={title}><header><div><span className="commercial-kicker">{kicker}</span><h2>{title}</h2></div><button type="button" className="commercial-icon-button" onClick={onClose} aria-label="Fechar"><X size={17} /></button></header>{children}</section></div>; }
function FormField({ label, children }) { return <label className="commercial-field"><span>{label}</span>{children}</label>; }
function LeadModal({ funilId = "", onClose, onSubmit }) {
  const [form, setForm] = useState({
    nome: "",
    empresa: "",
    telefone: "",
    email: "",
    origem: "manual",
    campos: { documento: "", whatsapp: "", cidade: "", bairro: "", endereco: "", interesse: "", planoAtual: "", observacoes: "", tags: "" },
    personalizados: [],
  });
  const updateCampo = (key, value) => setForm((current) => ({ ...current, campos: { ...current.campos, [key]: value } }));
  const updateCustom = (index, key, value) => setForm((current) => ({ ...current, personalizados: current.personalizados.map((item, itemIndex) => itemIndex === index ? { ...item, [key]: value } : item) }));
  const addCustom = () => setForm((current) => ({ ...current, personalizados: [...current.personalizados, { nome: "", valor: "" }] }));
  function submit(event) {
    event.preventDefault();
    const tags = String(form.campos.tags || "").split(",").map((tag) => tag.trim()).filter(Boolean);
    const personalizados = form.personalizados.filter((item) => item.nome.trim() && item.valor.trim()).map((item) => ({ nome: item.nome.trim(), valor: item.valor.trim() }));
    onSubmit({ nome: form.nome, empresa: form.empresa, telefone: form.telefone, email: form.email, origem: form.origem, funilId, campos: { ...form.campos, tags, personalizados } });
  }
  return <Modal title="Cadastrar lead" kicker={funilId ? "Lead deste funil" : "Lead geral"} onClose={onClose}><form className="commercial-form commercial-lead-form" onSubmit={submit}>
    <div className="commercial-form-section"><strong><UserPlus size={14} />Identificação</strong><p>Dados que aparecem na ficha do contato e no histórico comercial.</p></div>
    <div className="commercial-form-grid"><FormField label="Nome completo *"><input required value={form.nome} onChange={(event) => setForm({ ...form, nome: event.target.value })} autoComplete="name" /></FormField><FormField label="Empresa ou propriedade"><div className="commercial-field-with-icon"><Building2 size={14} /><input value={form.empresa} onChange={(event) => setForm({ ...form, empresa: event.target.value })} /></div></FormField><FormField label="Telefone principal"><input inputMode="tel" value={form.telefone} onChange={(event) => setForm({ ...form, telefone: event.target.value })} placeholder="(17) 00000-0000" /></FormField><FormField label="WhatsApp"><input inputMode="tel" value={form.campos.whatsapp} onChange={(event) => updateCampo("whatsapp", event.target.value)} /></FormField><FormField label="E-mail"><input type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} autoComplete="email" /></FormField><FormField label="CPF/CNPJ"><input value={form.campos.documento} onChange={(event) => updateCampo("documento", event.target.value)} /></FormField></div>
    <div className="commercial-form-section"><strong><MapPin size={14} />Localização e interesse</strong><p>Esses dados ajudam na qualificação e na distribuição do lead.</p></div>
    <div className="commercial-form-grid"><FormField label="Cidade"><input value={form.campos.cidade} onChange={(event) => updateCampo("cidade", event.target.value)} /></FormField><FormField label="Bairro"><input value={form.campos.bairro} onChange={(event) => updateCampo("bairro", event.target.value)} /></FormField><FormField label="Endereço"><input value={form.campos.endereco} onChange={(event) => updateCampo("endereco", event.target.value)} /></FormField><FormField label="Produto ou interesse"><select value={form.campos.interesse} onChange={(event) => updateCampo("interesse", event.target.value)}><option value="">Selecione</option><option value="Internet fibra">Internet fibra</option><option value="Internet rádio">Internet rádio</option><option value="Plano empresarial">Plano empresarial</option><option value="Upgrade">Upgrade</option><option value="Outro">Outro</option></select></FormField><FormField label="Plano atual"><input value={form.campos.planoAtual} onChange={(event) => updateCampo("planoAtual", event.target.value)} /></FormField><FormField label="Origem do lead"><select value={form.origem} onChange={(event) => setForm({ ...form, origem: event.target.value })}><option value="manual">Manual</option><option value="OPA WhatsApp">OPA WhatsApp</option><option value="Ligação">Ligação</option><option value="Indicação">Indicação</option><option value="Instagram">Instagram</option><option value="Facebook">Facebook</option><option value="Site">Site</option></select></FormField></div>
    <FormField label="Tags"><div className="commercial-field-with-icon"><Tag size={14} /><input value={form.campos.tags} onChange={(event) => updateCampo("tags", event.target.value)} placeholder="Ex.: rural, empresa, urgente" /></div></FormField>
    <FormField label="Observações iniciais"><textarea rows="3" value={form.campos.observacoes} onChange={(event) => updateCampo("observacoes", event.target.value)} placeholder="Contexto importante para o próximo contato" /></FormField>
    <div className="commercial-form-section commercial-custom-fields-section"><div><strong><Plus size={14} />Campos personalizados</strong><p>Registre informações específicas sem perder a estrutura do cadastro.</p></div><button type="button" className="commercial-text-button" onClick={addCustom}><Plus size={14} />Adicionar campo</button></div>
    {form.personalizados.map((item, index) => <div className="commercial-custom-field-row" key={index}><input placeholder="Nome do campo" value={item.nome} onChange={(event) => updateCustom(index, "nome", event.target.value)} /><input placeholder="Valor" value={item.valor} onChange={(event) => updateCustom(index, "valor", event.target.value)} /><button type="button" className="commercial-icon-button" aria-label="Remover campo" onClick={() => setForm((current) => ({ ...current, personalizados: current.personalizados.filter((_, itemIndex) => itemIndex !== index) }))}><X size={14} /></button></div>)}
    <ModalFooter onClose={onClose} label="Salvar lead" />
  </form></Modal>;
}
function DealModal({ leads, deals = [], usuarios, etapas, funilId, onClose, onSubmit, onCreateLead }) {
  const existingLeadIds = new Set(deals.filter((deal) => String(deal.funilId) === String(funilId)).map((deal) => String(deal.leadId)));
  const availableLeads = leads.filter((lead) => !existingLeadIds.has(String(lead.id)));
  const [form, setForm] = useState({ leadId: availableLeads[0]?.id || "", titulo: "", valor: "", etapaId: etapas[0]?.id || "", responsavelId: usuarios[0]?.id || "", prioridade: "normal", funilId });

  const noLeads = !leads.length;
  if (!availableLeads.length) return <Modal title="Criar novo negócio" kicker="Oportunidade" onClose={onClose}><div className="commercial-modal-empty"><ClipboardList size={24} /><strong>{noLeads ? "Cadastre um lead antes de criar o negócio." : "Todos os leads deste funil já possuem negócio."}</strong><p>{noLeads ? "O negócio precisa estar ligado a um contato para manter histórico, atividades e contexto do OPA." : "Para acompanhar novamente este contato, abra o negócio existente ou mova-o para outra etapa. Um mesmo lead não pode ser duplicado no mesmo funil."}</p><button type="button" className="commercial-primary-button" onClick={onCreateLead}><UserPlus size={15} />{noLeads ? "Cadastrar primeiro lead" : "Cadastrar novo lead"}</button></div></Modal>;

  return <Modal title="Criar novo negócio" kicker="Oportunidade" onClose={onClose}><form className="commercial-form" onSubmit={(event) => { event.preventDefault(); onSubmit(form); }}><FormField label="Lead ou contato *"><select required value={form.leadId} onChange={(event) => setForm({ ...form, leadId: event.target.value })}>{availableLeads.map((lead) => <option key={lead.id} value={lead.id}>{lead.nome}{lead.empresa ? " · " + lead.empresa : ""}</option>)}</select></FormField><FormField label="Nome do negócio *"><input required value={form.titulo} onChange={(event) => setForm({ ...form, titulo: event.target.value })} placeholder="Ex.: Plano empresarial 500 Mega" /></FormField><div className="commercial-form-grid"><FormField label="Valor estimado"><input inputMode="decimal" value={form.valor} onChange={(event) => setForm({ ...form, valor: event.target.value })} placeholder="0,00" /></FormField><FormField label="Prioridade"><select value={form.prioridade} onChange={(event) => setForm({ ...form, prioridade: event.target.value })}><option value="normal">Normal</option><option value="media">Média</option><option value="alta">Alta</option></select></FormField><FormField label="Etapa inicial"><select value={form.etapaId} onChange={(event) => setForm({ ...form, etapaId: event.target.value })}>{etapas.map((stage) => <option key={stage.id} value={stage.id}>{stage.nome}</option>)}</select></FormField><FormField label="Responsável"><select value={form.responsavelId} onChange={(event) => setForm({ ...form, responsavelId: event.target.value })}>{usuarios.map((user) => <option key={user.id} value={user.id}>{user.nome}</option>)}</select></FormField></div><ModalFooter onClose={onClose} label="Criar negócio" /></form></Modal>;
}
function ActivityModal({ leads = [], negocios = [], defaultNegocioId = "", defaultLeadId = "", onClose, onSubmit }) {
  const [form, setForm] = useState({ tipo: "call", titulo: "", resumo: "", negocioId: defaultNegocioId, leadId: defaultLeadId });
  const [state, setState] = useState({ saving: false, error: "" });
  const contextLocked = Boolean(defaultNegocioId);
  const linkedDeal = negocios.find((deal) => String(deal.id) === String(form.negocioId));
  function selectDeal(value) {
    const deal = negocios.find((item) => String(item.id) === String(value));
    setForm((current) => ({ ...current, negocioId: value, leadId: deal?.leadId || current.leadId }));
  }
  async function submit(event) {
    event.preventDefault();
    setState({ saving: true, error: "" });
    try {
      await onSubmit(form);
    } catch (error) {
      setState({ saving: false, error: error.message || "Não foi possível salvar a atividade." });
    }
  }
  return <Modal title="Registrar atividade" kicker="Histórico comercial" onClose={onClose}><form className="commercial-form" onSubmit={submit}>{!contextLocked && <><FormField label="Vincular a negócio"><select value={form.negocioId} onChange={(event) => selectDeal(event.target.value)}><option value="">Somente no lead ou na equipe</option>{negocios.map((deal) => <option key={deal.id} value={deal.id}>{deal.titulo || deal.leadNome}</option>)}</select></FormField>{!linkedDeal && <FormField label="Vincular a lead"><select value={form.leadId} onChange={(event) => setForm({ ...form, leadId: event.target.value })}><option value="">Sem lead vinculado</option>{leads.map((lead) => <option key={lead.id} value={lead.id}>{lead.nome}</option>)}</select></FormField>}</>}<FormField label="Tipo de ação"><select value={form.tipo} onChange={(event) => setForm({ ...form, tipo: event.target.value })}><option value="call">Ligação</option><option value="opa_message">Conversa OPA</option><option value="task">Tarefa</option><option value="meeting">Reunião</option><option value="note">Nota</option></select></FormField><FormField label="Título da ação *"><input required value={form.titulo} onChange={(event) => setForm({ ...form, titulo: event.target.value })} placeholder="Ex.: Ligar para confirmar a instalação" /></FormField><FormField label="Resumo"><textarea rows="4" value={form.resumo} onChange={(event) => setForm({ ...form, resumo: event.target.value })} placeholder="Descreva o que aconteceu ou o próximo passo." /></FormField>{state.error && <div className="commercial-error" role="alert">{state.error}</div>}<ModalFooter onClose={onClose} label={state.saving ? "Salvando..." : "Salvar atividade"} disabled={state.saving} /></form></Modal>;
}
function StageModal({ funis = [], defaultFunilId = "", stage = null, onClose, onSubmit }) {
  const isEdit = Boolean(stage);
  const [form, setForm] = useState({ funilId: stage?.funilId || defaultFunilId || funis[0]?.id || "", nome: stage?.nome || "", cor: stage?.cor || "#2563eb" });
  return <Modal title={isEdit ? "Editar etapa" : "Nova etapa"} kicker="Pipeline" onClose={onClose}><form className="commercial-form" onSubmit={(event) => { event.preventDefault(); onSubmit(form); }}>{!isEdit && <FormField label="Funil"><select value={form.funilId} onChange={(event) => setForm({ ...form, funilId: event.target.value })}>{funis.map((funnel) => <option key={funnel.id} value={funnel.id}>{funnel.nome}</option>)}</select></FormField>}<FormField label="Nome da etapa *"><input required value={form.nome} onChange={(event) => setForm({ ...form, nome: event.target.value })} placeholder="Ex.: Visita técnica" /></FormField><FormField label="Cor"><input type="color" value={form.cor} onChange={(event) => setForm({ ...form, cor: event.target.value })} /></FormField><ModalFooter onClose={onClose} label={isEdit ? "Salvar alterações" : "Adicionar etapa"} /></form></Modal>;
}
function FunnelModal({ onClose, onSubmit }) {
  const [form, setForm] = useState({ nome: "", slug: "" });
  return <Modal title="Criar novo funil" kicker="Kanban comercial" onClose={onClose}><form className="commercial-form" onSubmit={(event) => { event.preventDefault(); onSubmit(form); }}><FormField label="Nome do funil *"><input required autoFocus value={form.nome} onChange={(event) => setForm({ ...form, nome: event.target.value })} placeholder="Ex.: Vendas residenciais" /></FormField><FormField label="Identificador do funil"><input value={form.slug} onChange={(event) => setForm({ ...form, slug: event.target.value })} placeholder="Gerado automaticamente se ficar vazio" /></FormField><ModalFooter onClose={onClose} label="Criar funil" /></form></Modal>;
}

function TeamModal({ usuarios, onClose, onSubmit, onResend }) { const [form, setForm] = useState({ pontoId: "", nome: "", email: "", perfil: "vendedor" }); return <Modal title="Equipe e permissões" kicker="Acesso comercial" onClose={onClose}><div className="commercial-team-list">{usuarios.map((user) => <div key={user.id}><span className="commercial-avatar">{initials(user.nome)}</span><div><strong>{user.nome}</strong><small>{roleLabel(user.perfil)} · ID {user.pontoId} · {user.email || "Sem e-mail"}</small></div><span className={user.senhaCriada ? "commercial-team-active" : "commercial-team-pending"}>{user.senhaCriada ? "Ativo" : "Convite pendente"}</span>{!user.senhaCriada && user.email && <button type="button" className="commercial-text-button" onClick={() => onResend?.(user.id)}>Reenviar</button>}</div>)}</div><form className="commercial-form commercial-team-form" onSubmit={(event) => { event.preventDefault(); onSubmit(form); }}><strong className="commercial-form-heading">Criar novo usuário</strong><FormField label="ID interno *"><input required inputMode="numeric" value={form.pontoId} onChange={(event) => setForm({ ...form, pontoId: event.target.value })} /></FormField><FormField label="Nome completo *"><input required value={form.nome} onChange={(event) => setForm({ ...form, nome: event.target.value })} /></FormField><FormField label="E-mail de convite *"><input required type="email" autoComplete="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} placeholder="nome@empresa.com" /></FormField><FormField label="Papel"><select value={form.perfil} onChange={(event) => setForm({ ...form, perfil: event.target.value })}><option value="vendedor">Vendedor</option><option value="gestor">Gestor</option><option value="admin">Administrador</option></select></FormField><ModalFooter onClose={onClose} label="Criar e enviar convite" /></form></Modal>; }
function ModalFooter({ onClose, label, disabled = false }) { return <div className="commercial-modal-footer"><button type="button" className="commercial-secondary-button" onClick={onClose} disabled={disabled}>Cancelar</button><button type="submit" className="commercial-primary-button" disabled={disabled}>{label}</button></div>; }
function activityTypeLabel(type) {
  return type === "opa_message"
    ? "Conversa OPA"
    : type === "call"
      ? "Ligação"
      : type === "meeting"
        ? "Reunião"
        : type === "task"
          ? "Tarefa"
          : type === "stage_change"
            ? "Mudança de etapa"
            : type === "lead_created"
              ? "Lead criado"
              : type === "deal_created"
                ? "Negócio criado"
                : "Nota";
}
function activityStatusLabel(activity) {
  if (activity.concluida) return "Concluída";
  if (activity.prazo && new Date(activity.prazo).getTime() < Date.now()) return "Atrasada";
  return "Pendente";
}
function displayFieldLabel(value) {
  return String(value || "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").replace(/^./, (char) => char.toUpperCase());
}
function DealHistoryModal({ deal, lead, stage, activities, onClose }) {
  const orderedActivities = [...activities].sort((a, b) => new Date(b.criadoEm || 0).getTime() - new Date(a.criadoEm || 0).getTime());
  return <Modal title="Histórico completo" kicker="Detalhes do negócio" className="commercial-modal-wide" onClose={onClose}>
    <div className="commercial-history-summary">
      <div><span>Lead</span><strong>{lead?.nome || deal.leadNome || "Lead sem nome"}</strong><small>{lead?.empresa || deal.leadEmpresa || "Sem empresa informada"}</small></div>
      <div><span>Negócio</span><strong>{deal.titulo || "Negócio sem título"}</strong><small>Criado em {fullDate(deal.criadoEm)}</small></div>
      <div><span>Etapa atual</span><strong>{stage?.nome || deal.etapaNome || "-"}</strong><small>Responsável: {deal.responsavelNome || "Sem responsável"}</small></div>
      <div><span>Valor</span><strong>{money(deal.valor)}</strong><small>Prioridade: {deal.prioridade || "normal"}</small></div>
    </div>
    <div className="commercial-history-content">
      <div className="commercial-history-title"><div><h3>Todas as atividades</h3><p>Inclui mudanças de etapa, conversas do OPA e registros manuais.</p></div><span>{orderedActivities.length} registro{orderedActivities.length === 1 ? "" : "s"}</span></div>
      {orderedActivities.length ? <div className="commercial-history-list">{orderedActivities.map((item) => {
        const Icon = activityIcon(item.tipo);
        const details = Object.entries(item.dados || {}).filter((entry) => entry[1] != null && typeof entry[1] !== "object" && String(entry[1]).trim());
        return <article className="commercial-history-item" key={item.id}>
          <div className="commercial-history-item-head"><span className="commercial-history-icon"><Icon size={14} /></span><div><strong>{item.titulo || "Ação sem título"}</strong><small>{activityTypeLabel(item.tipo)} · {fullDate(item.criadoEm)} · {item.usuarioNome || "Sem responsável"}</small></div><span className={"commercial-status " + (item.concluida ? "done" : item.prazo && new Date(item.prazo).getTime() < Date.now() ? "overdue" : "pending")}>{activityStatusLabel(item)}</span></div>
          <p>{item.resumo || "Nenhum resumo foi registrado para esta atividade."}</p>
          {item.prazo && <small className="commercial-history-deadline">Prazo registrado: {fullDate(item.prazo)}</small>}
          {details.length > 0 && <div className="commercial-history-data"><strong>Dados registrados</strong>{details.map(([key, value]) => <span key={key}><b>{displayFieldLabel(key)}</b>{String(value)}</span>)}</div>}
        </article>;
      })}</div> : <div className="commercial-history-empty"><Activity size={20} /><strong>Nenhuma atividade registrada.</strong><span>As próximas ações deste negócio aparecerão aqui.</span></div>}
    </div>
  </Modal>;
}
function LeadDetailsModal({ lead, deals, activities, funis, onClose }) {
  const tags = leadTags(lead);
  const dealIds = new Set(deals.map((deal) => String(deal.id)));
  const leadActivities = activities
    .filter((item) => String(item.leadId) === String(lead.id) || dealIds.has(String(item.negocioId)))
    .sort((a, b) => new Date(b.criadoEm || 0).getTime() - new Date(a.criadoEm || 0).getTime());
  const directLeadActivities = leadActivities.filter((item) => !dealIds.has(String(item.negocioId)));
  return <Modal title={lead.nome || "Detalhes do lead"} kicker="Ficha comercial" className="commercial-modal-wide" onClose={onClose}>
    <div className="commercial-lead-detail-head"><span className="commercial-avatar large avatar-purple">{initials(lead.nome)}</span><div><h3>{lead.nome || "Lead sem nome"}</h3><p>{lead.empresa || "Pessoa física"} · {lead.telefone || "Sem telefone"}</p></div><span className="commercial-source">{lead.origem || "Manual"}</span></div>
    <div className="commercial-lead-detail-grid">
      <div><span>E-mail</span><strong>{lead.email || "Não informado"}</strong></div>
      <div><span>WhatsApp</span><strong>{leadField(lead, "whatsapp") || "Não informado"}</strong></div>
      <div><span>Cidade</span><strong>{leadField(lead, "cidade") || "Não informada"}</strong></div>
      <div><span>Endereço</span><strong>{leadField(lead, "endereco") || "Não informado"}</strong></div>
    </div>
    {tags.length > 0 && <div className="commercial-lead-detail-tags"><span>Tags</span><div>{tags.map((tag) => <em key={tag}><Tag size={10} />{tag}</em>)}</div></div>}
    <div className="commercial-history-content">
      <div className="commercial-history-title"><div><h3>Negócios vinculados</h3><p>Veja cada oportunidade e todo o histórico registrado.</p></div><span>{deals.length} negócio{deals.length === 1 ? "" : "s"}</span></div>
      {deals.length ? <div className="commercial-lead-deals">{deals.map((deal) => {
        const dealActivities = activities.filter((item) => String(item.negocioId) === String(deal.id)).sort((a, b) => new Date(b.criadoEm || 0).getTime() - new Date(a.criadoEm || 0).getTime());
        const funnelName = funis.find((funnel) => String(funnel.id) === String(deal.funilId))?.nome || "Funil comercial";
        return <article className="commercial-lead-deal-detail" key={deal.id}>
          <div className="commercial-lead-deal-head"><div><strong>{deal.titulo || "Negócio sem título"}</strong><small>{funnelName} · {deal.etapaNome || "Sem etapa"}</small></div><strong>{money(deal.valor)}</strong></div>
          <div className="commercial-lead-deal-meta"><span>Responsável: {deal.responsavelNome || "Sem responsável"}</span><span>Prioridade: {deal.prioridade || "normal"}</span><span>Criado em: {fullDate(deal.criadoEm)}</span></div>
          <div className="commercial-lead-deal-activities"><strong>Histórico ({dealActivities.length})</strong>{dealActivities.length ? dealActivities.map((item) => <div key={item.id}><span>{fullDate(item.criadoEm)}</span><b>{activityTypeLabel(item.tipo)} · {item.titulo || "Ação sem título"}</b><small>{item.resumo || "Sem resumo registrado."}</small></div>) : <small>Nenhuma atividade registrada neste negócio.</small>}</div>
        </article>;
      })}</div> : <div className="commercial-history-empty"><ClipboardList size={20} /><strong>Nenhum negócio vinculado.</strong><span>Este lead ainda não possui uma oportunidade neste contexto.</span></div>}
      {directLeadActivities.length > 0 && <div className="commercial-lead-deal-activities commercial-lead-direct-activities"><strong>Atividades do lead ({directLeadActivities.length})</strong>{directLeadActivities.map((item) => <div key={item.id}><span>{fullDate(item.criadoEm)}</span><b>{activityTypeLabel(item.tipo)} · {item.titulo || "Ação sem título"}</b><small>{item.resumo || "Sem resumo registrado."}</small></div>)}</div>}
    </div>
  </Modal>;
}
function ActivitiesView({ activities, onCreate, isGlobal = false }) {
  const [filter, setFilter] = useState("open");
  const now = Date.now();
  const filtered = activities.filter((item) => {
    if (filter === "done") return item.concluida;
    if (filter === "overdue") return !item.concluida && item.prazo && new Date(item.prazo).getTime() < now;
    if (filter === "open") return !item.concluida;
    return true;
  });
  const countFor = (value) => value === "all" ? activities.length : activities.filter((item) => value === "done" ? item.concluida : value === "overdue" ? !item.concluida && item.prazo && new Date(item.prazo).getTime() < now : !item.concluida).length;
  return <section className="commercial-list-view"><div className="commercial-activity-filters">{[["open", "Em aberto"], ["overdue", "Atrasadas"], ["done", "Concluídas"], ["all", "Todas"]].map(([value, label]) => <button key={value} type="button" className={filter === value ? "is-active" : ""} onClick={() => setFilter(value)}>{label}<b>{countFor(value)}</b></button>)}</div><div className="commercial-activity-table"><div className="commercial-activity-row head"><span>Atividade</span><span>Negócio</span><span>Responsável</span><span>Prazo</span><span>Status</span></div>{filtered.map((item) => <div className="commercial-activity-row" key={item.id}><span><strong>{item.titulo || "Ação sem título"}</strong><small>{activityTypeLabel(item.tipo)} · criada {fullDate(item.criadoEm)}</small></span><span>{item.negocioTitulo || "-"}</span><span>{item.usuarioNome || "-"}</span><span>{item.prazo ? fullDate(item.prazo) : "Sem prazo"}</span><span className={"commercial-status " + (item.concluida ? "done" : item.prazo && new Date(item.prazo).getTime() < now ? "overdue" : "pending")}>{item.concluida ? "Concluída" : item.prazo && new Date(item.prazo).getTime() < now ? "Atrasada" : "Pendente"}</span></div>)}{!filtered.length && <div className="commercial-empty-list"><Activity size={20} /><strong>Nenhuma atividade nesta visão.</strong><span>Crie uma tarefa, registre uma ligação ou anote a conversa do OPA.</span></div>}</div></section>;
}
function LeadsView({ leads, onCreate, onSelect, isGlobal = false }) {
  return <section className="commercial-list-view">{leads.length ? <div className="commercial-lead-table"><div className="commercial-lead-table-head"><span>Contato</span><span>Origem e canal</span><span>Localização</span><span>Tags</span><span>Cadastro</span></div>{leads.map((lead) => <article className="commercial-lead-row" key={lead.id} role="button" tabIndex={0} onClick={() => onSelect?.(lead)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") onSelect?.(lead); }}><span className="commercial-lead-person"><span className="commercial-avatar avatar-purple">{initials(lead.nome)}</span><span><strong>{lead.nome}</strong><small>{lead.empresa || "Pessoa física"} · {lead.telefone || "Sem telefone"}</small></span></span><span><strong>{lead.origem || "Manual"}</strong><small>{lead.email || "Sem e-mail"}</small></span><span><strong>{leadField(lead, "cidade") || "Não informada"}</strong><small>{leadField(lead, "bairro") || "Sem bairro"}</small></span><span className="commercial-tag-list">{leadTags(lead).length ? leadTags(lead).slice(0, 3).map((tag) => <em key={tag}><Tag size={10} />{tag}</em>) : <small>Sem tags</small>}</span><span><strong>{shortDate(lead.criadoEm)}</strong><small>Ficha disponível</small></span></article>)}</div> : <div className="commercial-empty-list"><Users size={22} /><strong>Nenhum lead encontrado.</strong><span>Cadastre o primeiro contato ou ajuste a busca para continuar.</span><button type="button" className="commercial-primary-button" onClick={onCreate}><UserPlus size={15} />Cadastrar lead</button></div>}</section>;
}
export default function CommercialPage({ onNavigate }) {
  const inviteToken = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("convite") : "";
  const [session, setSession] = useState(readSession);
  if (inviteToken) return <CommercialInvitePage token={inviteToken} />;
  if (!session) return <CommercialLogin onLogin={setSession} />;
  return <CommercialWorkspace session={session} onNavigate={onNavigate} onLogout={() => setSession(null)} />;
}

