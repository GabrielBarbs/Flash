import { useEffect, useState } from "react";
import { ChevronDown, LogIn, LogOut, ShieldCheck, UserPlus, Users, Wrench, X } from "lucide-react";
import TechnicianPage from "./TechnicianPage";
import CustomerRequestsPage from "./CustomerRequestsPage";
import { ManagerOrdersPage, TechnicianOrdersPage } from "./TechnicalOrdersPage";
import {
  createTechnicalProfile,
  getTechnicalProfiles,
  loginTechnical,
  updateTechnicalProfile,
} from "./api";

const SESSION_KEY = "flash_tecnico_user";
const TOKEN_KEY = "flash_tecnico_token";

function readSession() {
  try {
    const user = JSON.parse(window.localStorage.getItem(SESSION_KEY) || "null");
    const token = window.localStorage.getItem(TOKEN_KEY);
    return user && token ? { user, token } : null;
  } catch {
    return null;
  }
}

function roleLabel(role) {
  return {
    desenvolvedor: "Desenvolvedor",
    gestor: "Gestor",
    tecnico: "Técnico",
  }[role] || role;
}

function profileInitials(name) {
  return String(name || "U")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join("");
}

function TechnicalSessionBar({ user, view, setView, isDeveloper, isManager, logout, onNavigate }) {
  const [open, setOpen] = useState(false);

  function navigate(nextView) {
    setView(nextView);
    setOpen(false);
  }

  return (
    <header className="technical-session-bar">
      <button
        type="button"
        className="technical-profile-trigger"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        aria-haspopup="menu"
      >
        <span className="technical-profile-avatar">{profileInitials(user.nome)}</span>
        <span className="technical-profile-copy">
          <strong>{user.nome}</strong>
          <small>ID {user.pontoId} • {roleLabel(user.perfil)}</small>
        </span>
        <ChevronDown className={open ? "is-open" : ""} size={17} />
      </button>

      {open && (
        <div className="technical-profile-menu" role="menu">
          <button type="button" onClick={() => { setOpen(false); onNavigate?.("clientes"); }}>Dashboard</button>
          {isManager && <button type="button" className={view === "ordens" ? "is-active" : ""} onClick={() => navigate("ordens")}>O.S. abertas</button>}
          <button type="button" className={view === "solicitacoes" ? "is-active" : ""} onClick={() => navigate("solicitacoes")}>Solicitações de clientes</button>
          <button type="button" className={view === "consultas" ? "is-active" : ""} onClick={() => navigate("consultas")}>Consultas SmartOLT</button>
          {isDeveloper && <button type="button" className={view === "perfis" ? "is-active" : ""} onClick={() => navigate("perfis")}>Gerenciar perfis</button>}
          <button type="button" className="is-danger" onClick={logout}><LogOut size={15} /> Sair</button>
        </div>
      )}
    </header>
  );
}

function TechnicalLogin({ onLogin }) {
  const [pontoId, setPontoId] = useState("");
  const [state, setState] = useState({ loading: false, error: "" });

  async function submit(event) {
    event.preventDefault();
    if (!pontoId.trim()) {
      setState({ loading: false, error: "Informe o ID do ponto eletrônico." });
      return;
    }

    setState({ loading: true, error: "" });
    try {
      const data = await loginTechnical(pontoId.trim());
      window.localStorage.setItem(SESSION_KEY, JSON.stringify(data.user));
      window.localStorage.setItem(TOKEN_KEY, data.token);
      onLogin(data.user);
    } catch (error) {
      setState({ loading: false, error: error.message || "ID não autorizado." });
    }
  }

  return (
    <div className="technical-auth-page">
      <div className="technical-auth-card">
        <div className="technical-auth-icon"><ShieldCheck size={26} /></div>
        <span className="panel-kicker">Área restrita</span>
        <h1>Acesso técnico</h1>
        <p>Entre com o ID utilizado no ponto eletrônico.</p>
        <form onSubmit={submit}>
          <label className="finance-field">
            <span>ID do ponto eletrônico</span>
            <input
              autoFocus
              inputMode="numeric"
              value={pontoId}
              onChange={(event) => setPontoId(event.target.value)}
              placeholder="Digite seu ID"
            />
          </label>
          {state.error && <div className="error-banner">{state.error}</div>}
          <button className="primary-button technical-auth-submit" disabled={state.loading}>
            <LogIn size={16} />
            {state.loading ? "Validando..." : "Entrar"}
          </button>
        </form>
      </div>
    </div>
  );
}

function ProfileManager({ onClose }) {
  const [profiles, setProfiles] = useState([]);
  const [form, setForm] = useState({ pontoId: "", nome: "", perfil: "tecnico" });
  const [state, setState] = useState({ loading: true, saving: false, error: "", message: "" });

  async function load() {
    setState((current) => ({ ...current, loading: true, error: "" }));
    try {
      const data = await getTechnicalProfiles();
      setProfiles(data.perfis || []);
      setState((current) => ({ ...current, loading: false }));
    } catch (error) {
      setState({ loading: false, saving: false, error: error.message, message: "" });
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function create(event) {
    event.preventDefault();
    setState((current) => ({ ...current, saving: true, error: "", message: "" }));
    try {
      const data = await createTechnicalProfile(form);
      setProfiles((current) => [...current, data.perfil]);
      setForm({ pontoId: "", nome: "", perfil: "tecnico" });
      setState((current) => ({ ...current, saving: false, message: "Perfil criado." }));
    } catch (error) {
      setState((current) => ({ ...current, saving: false, error: error.message }));
    }
  }

  async function toggle(profile) {
    try {
      const data = await updateTechnicalProfile(profile.id, { ativo: !profile.ativo });
      setProfiles((current) => current.map((item) => item.id === profile.id ? data.perfil : item));
    } catch (error) {
      setState((current) => ({ ...current, error: error.message }));
    }
  }

  return (
    <div className="technical-admin-page">
      <div className="technical-admin-heading">
        <div>
          <span className="panel-kicker">Desenvolvedor</span>
          <h1>Perfis da área técnica</h1>
          <p>Cadastre os IDs do ponto eletrônico e escolha o nível de acesso.</p>
        </div>
        <button className="icon-button" type="button" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
      </div>

      <div className="technical-admin-grid">
        <form className="panel technical-profile-form" onSubmit={create}>
          <div className="panel-heading"><div><span className="panel-kicker">Novo acesso</span><h2>Criar perfil</h2></div><UserPlus size={20} /></div>
          <label className="finance-field"><span>ID do ponto eletrônico</span><input value={form.pontoId} onChange={(e) => setForm({ ...form, pontoId: e.target.value })} required /></label>
          <label className="finance-field"><span>Nome</span><input value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} required /></label>
          <label className="finance-field"><span>Perfil</span><select value={form.perfil} onChange={(e) => setForm({ ...form, perfil: e.target.value })}><option value="tecnico">Técnico</option><option value="gestor">Gestor</option><option value="desenvolvedor">Desenvolvedor</option></select></label>
          {state.error && <div className="error-banner">{state.error}</div>}
          {state.message && <div className="success-banner">{state.message}</div>}
          <button className="primary-button" disabled={state.saving}>{state.saving ? "Salvando..." : "Criar perfil"}</button>
        </form>

        <section className="panel technical-profile-list">
          <div className="panel-heading"><div><span className="panel-kicker">Acessos cadastrados</span><h2>{profiles.length} perfis</h2></div><Users size={20} /></div>
          {state.loading ? <div className="center-state"><span>Carregando...</span></div> : profiles.map((profile) => (
            <div className="technical-profile-row" key={profile.id}>
              <div><strong>{profile.nome}</strong><span>ID {profile.pontoId} • {roleLabel(profile.perfil)}</span></div>
              <button type="button" className={profile.ativo ? "status-button status-button--active" : "status-button"} onClick={() => toggle(profile)}>{profile.ativo ? "Ativo" : "Inativo"}</button>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}

export default function TechnicalAccessPage({ onNavigate }) {
  const [session, setSession] = useState(readSession);
  const [view, setView] = useState("ordens");

  function logout() {
    window.localStorage.removeItem(SESSION_KEY);
    window.localStorage.removeItem(TOKEN_KEY);
    setSession(null);
    onNavigate?.("clientes");
  }

  if (!session) return <TechnicalLogin onLogin={(user) => setSession({ user })} />;

  const user = session.user;
  const isDeveloper = user.perfil === "desenvolvedor";
  const isManager = isDeveloper || user.perfil === "gestor";

  if (isDeveloper && view === "perfis") {
    return (
      <div>
        <TechnicalSessionBar user={user} view={view} setView={setView} isDeveloper={isDeveloper} isManager={isManager} logout={logout} onNavigate={onNavigate} />
        <ProfileManager onClose={() => setView("ordens")} />
      </div>
    );
  }

  return (
    <div className="technical-access-shell">
      <TechnicalSessionBar user={user} view={view} setView={setView} isDeveloper={isDeveloper} isManager={isManager} logout={logout} onNavigate={onNavigate} />
      {view === "consultas" ? (
        <TechnicianPage onNavigate={onNavigate} />
      ) : view === "solicitacoes" ? (
        <CustomerRequestsPage />
      ) : isManager ? (
        <ManagerOrdersPage />
      ) : (
        <TechnicianOrdersPage />
      )}
    </div>
  );
}
