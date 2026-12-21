import { useEffect, useMemo, useState } from "react";
import {
  Bell,
  Check,
  ChevronRight,
  Barcode,
  ClipboardList,
  Clock3,
  Gauge,
  CreditCard,
  Download,
  FileText,
  Home,
  LockKeyhole,
  Menu,
  MessageCircle,
  MoreHorizontal,
  PlayCircle,
  RadioTower,
  Receipt,
  RefreshCw,
  Router,
  ShieldCheck,
  Wifi,
  Headphones,
  MapPin,
  Phone,
  X,
  Zap,
} from "lucide-react";
import { FlashLogo } from "./FlashLogo";
import flashHomeBanner from "./assets/flash-home-banner.png";

const AUTH_STORAGE_KEY = "flash_cliente_auth";
const CPF_LENGTH = 11;

function onlyDigits(value) {
  return String(value || "").replace(/\D/g, "");
}

function formatCpf(value) {
  const digits = onlyDigits(value).slice(0, CPF_LENGTH);
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return digits.slice(0, 3) + "." + digits.slice(3);
  if (digits.length <= 9) return digits.slice(0, 3) + "." + digits.slice(3, 6) + "." + digits.slice(6);
  return digits.slice(0, 3) + "." + digits.slice(3, 6) + "." + digits.slice(6, 9) + "-" + digits.slice(9);
}

function maskPassword(value) {
  return String(value || "").replace(/\s/g, "").slice(0, 64);
}


function PixGlyph() {
  return <span className="flash-client__pix-glyph" aria-hidden="true"><i /><i /><i /><i /></span>;
}

function CardGlyph() {
  return <CreditCard size={17} strokeWidth={2.4} aria-hidden="true" />;
}

function BarcodeGlyph() {
  return <Barcode size={18} strokeWidth={2.4} aria-hidden="true" />;
}

function ClientAuth({ onAuthenticated }) {
  const [step, setStep] = useState("cpf");
  const [cpf, setCpf] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");

  const cpfDigits = onlyDigits(cpf);
  const passwordReady = password.length >= 8 && password === confirmation;

  function continueWithCpf(event) {
    event.preventDefault();
    setError("");
    if (cpfDigits.length !== CPF_LENGTH) {
      setError("Digite um CPF válido para continuar.");
      return;
    }
    setStep("password");
  }

  function createPassword(event) {
    event.preventDefault();
    setError("");
    if (password.length < 8) {
      setError("A senha precisa ter pelo menos 8 caracteres.");
      return;
    }
    if (password !== confirmation) {
      setError("As senhas não são iguais.");
      return;
    }
    const nextAuth = {
      cpf: cpfDigits,
      name: "Fernando Alves",
      clienteId: null,
      firstAccessCompleted: true,
      createdAt: new Date().toISOString(),
    };
    try {
      window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(nextAuth));
    } catch {
      // O fluxo continua mesmo quando o armazenamento local estiver indisponível.
    }
    onAuthenticated(nextAuth, true);
  }

  return (
    <main className="flash-client__auth-shell">
      <section className="flash-client__auth-card">
        <div className="flash-client__brand-lockup">
          <FlashLogo className="flash-client__auth-logo" />
          <span>Mais que internet</span>
        </div>

        {step === "cpf" ? (
          <>
            <div className="flash-client__auth-heading">
              <span className="flash-client__eyebrow">Bem-vindo ao app Flash</span>
              <h1>Acesse sua conta</h1>
              <p>Consulte sua internet, faturas e atendimento em um só lugar.</p>
            </div>

            <form onSubmit={continueWithCpf} className="flash-client__form">
              <label>
                CPF
                <input
                  inputMode="numeric"
                  autoComplete="username"
                  placeholder="000.000.000-00"
                  value={formatCpf(cpf)}
                  onChange={(event) => setCpf(onlyDigits(event.target.value))}
                  autoFocus
                />
              </label>
              {error && <p className="flash-client__form-error">{error}</p>}
              <button className="flash-client__primary-button" type="submit">
                Continuar <ChevronRight size={18} />
              </button>
            </form>

            <div className="flash-client__auth-note">
              <ShieldCheck size={16} />
              <span>Seu acesso é protegido e os dados vêm diretamente dos sistemas da Flash.</span>
            </div>
          </>
        ) : (
          <>
            <button className="flash-client__back-button" type="button" onClick={() => setStep("cpf")}>
              Voltar
            </button>
            <div className="flash-client__auth-heading">
              <span className="flash-client__eyebrow">Primeiro acesso</span>
              <h1>Crie sua senha</h1>
              <p>Cadastre uma senha para acessar o app sempre que precisar.</p>
            </div>

            <form onSubmit={createPassword} className="flash-client__form">
              <label>
                Nova senha
                <div className="flash-client__password-field">
                  <LockKeyhole size={17} />
                  <input
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    placeholder="Mínimo de 8 caracteres"
                    value={password}
                    onChange={(event) => setPassword(maskPassword(event.target.value))}
                  />
                  <button type="button" onClick={() => setShowPassword((current) => !current)}>
                    {showPassword ? "Ocultar" : "Mostrar"}
                  </button>
                </div>
              </label>
              <label>
                Confirme sua senha
                <div className="flash-client__password-field">
                  <LockKeyhole size={17} />
                  <input
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    placeholder="Digite novamente"
                    value={confirmation}
                    onChange={(event) => setConfirmation(maskPassword(event.target.value))}
                  />
                </div>
              </label>
              <div className="flash-client__password-rules">
                <span className={password.length >= 8 ? "is-ready" : ""}><Check size={14} /> 8 caracteres ou mais</span>
                <span className={passwordReady ? "is-ready" : ""}><Check size={14} /> Senhas iguais</span>
              </div>
              {error && <p className="flash-client__form-error">{error}</p>}
              <button className="flash-client__primary-button" type="submit" disabled={!passwordReady}>
                Criar senha <ChevronRight size={18} />
              </button>
            </form>
          </>
        )}
      </section>
    </main>
  );
}

function OnboardingTutorial({ onFinish }) {
  const [notifications, setNotifications] = useState("idle");

  async function enableNotifications() {
    if (!("Notification" in window)) {
      setNotifications("unsupported");
      return;
    }
    try {
      const permission = await Notification.requestPermission();
      setNotifications(permission === "granted" ? "granted" : "denied");
    } catch {
      setNotifications("denied");
    }
  }

  return (
    <main className="flash-client__tutorial-shell">
      <section className="flash-client__tutorial-card">
        <div className="flash-client__tutorial-progress"><span /><span /><span className="is-active" /></div>
        <div className="flash-client__tutorial-icon"><Download size={24} /></div>
        <span className="flash-client__eyebrow">Seu app está pronto</span>
        <h1>Tenha a Flash sempre à mão</h1>
        <p>Adicione o app à tela inicial e receba avisos importantes sobre sua conexão e suas faturas.</p>

        <div className="flash-client__tutorial-step">
          <strong>1. Crie o atalho</strong>
          <span>No celular, toque em Compartilhar e depois em “Adicionar à Tela de Início”. No computador, procure “Instalar Flash” no menu do navegador.</span>
        </div>

        <div className="flash-client__tutorial-step">
          <strong>2. Ative as notificações</strong>
          <span>Assim você não perde avisos de manutenção, vencimento e atualizações do atendimento.</span>
          <button type="button" className="flash-client__secondary-button" onClick={enableNotifications}>
            <Bell size={17} />
            {notifications === "granted" ? "Notificações ativadas" : "Ativar notificações"}
          </button>
          {notifications === "denied" && <small>Você pode ativar novamente nas configurações do navegador.</small>}
          {notifications === "unsupported" && <small>Seu navegador não oferece notificações neste momento.</small>}
        </div>

        <button className="flash-client__primary-button" type="button" onClick={onFinish}>
          Ir para o app <ChevronRight size={18} />
        </button>
      </section>
    </main>
  );
}

function OfferBanner() {
  return (
    <div className="flash-client__banner">
      <img className="flash-client__offer-image" src={flashHomeBanner} alt="Oferta Flash de 800 Mega" />
      <div className="flash-client__banner-dots" aria-hidden="true"><span className="is-active" /><span /><span /><span /></div>
    </div>
  );
}

function HomeScreen({ auth, onLogout }) {
  const [activeTab, setActiveTab] = useState("inicio");
  const firstName = (auth.name || "cliente").split(" ")[0];

  const quickActions = useMemo(() => [
    { label: "Alterar Rede Wi-Fi", icon: Wifi, tone: "green" },
    { label: "Extrato de Consumo", icon: RadioTower, tone: "green" },
    { label: "Trocar Plano", icon: RefreshCw, tone: "green" },
    { label: "Meus Cartões", icon: CreditCard, tone: "green" },
    { label: "Protocolos de Atendimento", icon: ClipboardList, tone: "green" },
    { label: "Teste de Velocidade", icon: Gauge, tone: "green" },
  ], []);

  return (
    <main className="flash-client">
      <header className="flash-client__topbar">
        <div className="flash-client__topbar-row">
          <FlashLogo className="flash-client__logo" />
          <div className="flash-client__profile">
            <span>{firstName.toUpperCase()} ALVES⌄</span>
            <button type="button" aria-label="Abrir menu" onClick={onLogout}><Menu size={12} /></button>
            <div className="flash-client__avatar">👤<i /></div>
          </div>
        </div>
      </header>

      <div className="flash-client__content">
        <OfferBanner />

        <section className="flash-client__plan-card">
          <div className="flash-client__section-title">
            <span>SEU PLANO</span>
            <button type="button"><RefreshCw size={14} strokeWidth={2.4} /> Trocar</button>
          </div>
          <div className="flash-client__plan-main">
            <div className="flash-client__plan-icon"><Router size={20} strokeWidth={2.2} /></div>
            <div><strong>800 Mega</strong><small>R Vn 72 · Hennio de Paula Barbosa, 1411 · Rua Projetada I</small></div>
            <ChevronRight size={18} />
          </div>
        </section>

        <section className="flash-client__bill-card">
          <div className="flash-client__section-title"><span>Faturas</span><small>Fatura do financeiro</small></div>
          <div className="flash-client__bill-warning">
            <div><span>Vencida há 5 dias</span><strong>R$ 102,07</strong><small>Venceu em 16/12/2026 · inclui R$ 2,17 de juros</small></div>
            <div className="flash-client__bill-actions"><button type="button"><PixGlyph /> Pix</button><button type="button"><BarcodeGlyph /> Boleto</button><button type="button"><CardGlyph /> Cartão</button></div>
          </div>
          <div className="flash-client__next-bill"><div><strong>Fatura de janeiro de 2027</strong><small>Vence 16/01/2027 · em 26 dias</small></div><strong>R$ 99,90 <ChevronRight size={16} /></strong></div>
          <button className="flash-client__link-button" type="button">Ver mais faturas <ChevronRight size={15} /></button>
        </section>

        <section className="flash-client__quick-section">
          <h2>Ações rápidas</h2>
          <div className="flash-client__quick-grid">
            {quickActions.map(({ label, icon: Icon, tone }) => (
              <button className="flash-client__quick-action" type="button" key={label} onClick={() => setActiveTab(label)}>
                <span className={"flash-client__quick-icon " + tone}><Icon size={18} /></span>
                <small>{label}</small>
              </button>
            ))}
          </div>
        </section>

        <div className="flash-client__section-divider" aria-hidden="true">
          <span />
          <Headphones size={17} strokeWidth={1.7} />
          <span />
        </div>

        <section className="flash-client__support-section">
          <h2>Atendimento</h2>
          <div className="flash-client__support-list">
            <button type="button" className="flash-client__support-item" onClick={() => setActiveTab("atendimento")}>
              <MessageCircle size={24} strokeWidth={1.8} />
              <span><strong>Chat no app</strong><small>Assistente virtual e atendentes</small></span>
              <ChevronRight size={21} strokeWidth={1.7} />
            </button>
            <button type="button" className="flash-client__support-item" onClick={() => setActiveTab("telefone")}>
              <Phone size={24} strokeWidth={1.8} />
              <span><strong>0800 333 0100</strong><small>Central de atendimento</small></span>
              <ChevronRight size={21} strokeWidth={1.7} />
            </button>
            <button type="button" className="flash-client__support-item" onClick={() => setActiveTab("loja-barretos")}>
              <MapPin size={24} strokeWidth={1.8} />
              <span><strong>Barretos</strong><small>Rua 18, 1029 · Barretos</small></span>
              <ChevronRight size={21} strokeWidth={1.7} />
            </button>
          </div>
        </section>
      </div>

      <div className="flash-client__floating-nav" aria-label="Navegação principal">
        <button type="button" className={activeTab === "inicio" ? "is-active" : ""} onClick={() => setActiveTab("inicio")} aria-label="Início"><Home size={22} /></button>
        <button type="button" className={activeTab === "faturas" ? "is-active" : ""} onClick={() => setActiveTab("faturas")} aria-label="Faturas"><Receipt size={22} /></button>
        <button type="button" className={activeTab === "atendimento" ? "is-active" : ""} onClick={() => setActiveTab("atendimento")} aria-label="Atendimento"><MessageCircle size={22} /></button>
      </div>

      <nav className="flash-client__bottom-nav flash-client__bottom-nav--hidden" aria-label="Navegação principal">
        <button type="button" className={activeTab === "inicio" ? "is-active" : ""} onClick={() => setActiveTab("inicio")}><Home size={19} /><span>Início</span></button>
        <button type="button" className={activeTab === "faturas" ? "is-active" : ""} onClick={() => setActiveTab("faturas")}><CreditCard size={19} /><span>Faturas</span></button>
        <button type="button" className={activeTab === "atendimento" ? "is-active" : ""} onClick={() => setActiveTab("atendimento")}><MessageCircle size={19} /><span>Atendimento</span></button>
        <button type="button" className={activeTab === "mais" ? "is-active" : ""} onClick={() => setActiveTab("mais")}><MoreHorizontal size={19} /><span>Mais</span></button>
      </nav>
    </main>
  );
}

export default function ClientApp() {
  const [auth, setAuth] = useState(null);
  const [screen, setScreen] = useState("loading");

  useEffect(() => {
    try {
      const stored = JSON.parse(window.localStorage.getItem(AUTH_STORAGE_KEY) || "null");
      if (stored?.firstAccessCompleted) {
        setAuth(stored);
        setScreen("home");
        return;
      }
    } catch {
      // A autenticação volta para a tela inicial se o armazenamento estiver inválido.
    }
    setScreen("login");
  }, []);

  function authenticated(nextAuth, firstAccess) {
    setAuth(nextAuth);
    setScreen(firstAccess ? "tutorial" : "home");
  }

  function logout() {
    try {
      window.localStorage.removeItem(AUTH_STORAGE_KEY);
    } catch {
      // Ignora falhas do armazenamento local.
    }
    setAuth(null);
    setScreen("login");
  }

  if (screen === "loading") return <div className="flash-client__loading">Carregando Flash...</div>;
  if (screen === "login") return <ClientAuth onAuthenticated={authenticated} />;
  if (screen === "tutorial") return <OnboardingTutorial onFinish={() => setScreen("home")} />;
  return <HomeScreen auth={auth || { name: "Cliente" }} onLogout={logout} />;
}
