import { useEffect, useMemo, useState } from "react";
import {
  Bell,
  Check,
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  Barcode,
  ClipboardList,
  Clock3,
  Gauge,
  CreditCard,
  Download,
  Upload,
  ArrowLeft,
  CalendarDays,
  Camera,
  LoaderCircle,
  AlertCircle,
  FileText,
  Home,
  LockKeyhole,
  Menu,
  MessageCircle,
  MessageSquare,
  MoreHorizontal,
  PlayCircle,
  RadioTower,
  Receipt,
  RefreshCw,
  Router,
  ShieldCheck,
  Send,
  Wifi,
  Headphones,
  MapPin,
  Mail,
  Phone,
  Users,
  ExternalLink,
  X,
  Zap,
} from "lucide-react";
import { FlashLogo } from "./FlashLogo";
import flashHomeBanner from "./assets/flash-banner-800mb.webp";
import { getCustomerByCpf, getInvoicePix, getInvoiceBoleto, getConsumptionReport, getCustomerProtocols, getCustomerFiscalNotes, runSpeedTestDownload, runSpeedTestUpload, createWifiChangeRequest, getWifiChangeRequest, createPlanChangeRequest, getPlanChangeRequest, sendCustomerChat } from "./api";
import QRCode from "qrcode";

const AUTH_STORAGE_KEY = "flash_cliente_auth";
const CPF_LENGTH = 11;
const CNPJ_LENGTH = 14;

function onlyDigits(value) {
  return String(value || "").replace(/\D/g, "");
}

function formatDocument(value) {
  const digits = onlyDigits(value).slice(0, CNPJ_LENGTH);

  if (digits.length <= CPF_LENGTH) {
    if (digits.length <= 3) return digits;
    if (digits.length <= 6) return digits.slice(0, 3) + "." + digits.slice(3);
    if (digits.length <= 9) return digits.slice(0, 3) + "." + digits.slice(3, 6) + "." + digits.slice(6);
    return digits.slice(0, 3) + "." + digits.slice(3, 6) + "." + digits.slice(6, 9) + "-" + digits.slice(9);
  }

  if (digits.length <= 2) return digits;
  if (digits.length <= 5) return digits.slice(0, 2) + "." + digits.slice(2);
  if (digits.length <= 8) return digits.slice(0, 2) + "." + digits.slice(2, 5) + "." + digits.slice(5);
  if (digits.length <= 12) return digits.slice(0, 2) + "." + digits.slice(2, 5) + "." + digits.slice(5, 8) + "/" + digits.slice(8);
  return digits.slice(0, 2) + "." + digits.slice(2, 5) + "." + digits.slice(5, 8) + "/" + digits.slice(8, 12) + "-" + digits.slice(12);
}

function maskPassword(value) {
  return String(value || "").replace(/\s/g, "").slice(0, 64);
}

function parseInvoiceDate(value) {
  const text = String(value || "").trim();
  if (!text) return null;

  let match = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));

  match = text.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (match) return new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1]));

  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
}

function parseInvoiceAmount(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const text = String(value || "").trim().replace(/R\$\s?/gi, "");
  if (!text) return null;
  const normalized = text.includes(",")
    ? text.replace(/\./g, "").replace(",", ".")
    : text;
  const amount = Number(normalized);
  return Number.isFinite(amount) ? amount : null;
}

function formatCurrency(value) {
  const amount = parseInvoiceAmount(value);
  return amount == null
    ? "—"
    : amount.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function formatInvoiceDate(date) {
  return date ? date.toLocaleDateString("pt-BR") : "—";
}

function formatInvoiceMonth(date) {
  return date
    ? date.toLocaleDateString("pt-BR", { month: "long", year: "numeric" })
    : "próxima fatura";
}

function invoiceDaysFromToday(date) {
  if (!date) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((date - today) / 86400000);
}

function formatInvoiceShortMonth(date) {
  return date
    ? date.toLocaleDateString("pt-BR", { month: "long" })
    : "próximo mês";
}

function formatDataVolume(value) {
  const gb = Number(value);
  if (!Number.isFinite(gb) || gb <= 0) return "0 GB";
  if (gb >= 1024) return `${(gb / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} TB`;
  if (gb < 1) return `${(gb * 1024).toLocaleString("pt-BR", { maximumFractionDigits: 0 })} MB`;
  return `${gb.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} GB`;
}

function toConsumptionDateValue(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatConsumptionDate(value) {
  const date = parseInvoiceDate(value);
  return date ? date.toLocaleDateString("pt-BR", { day: "2-digit", month: "short" }).replace(".", "") : "—";
}

function invoiceDateSummary(invoice) {
  if (!invoice?.date) return "Vencimento não informado";
  const prefix = invoice.days < 0 ? "Venceu em" : "Vencimento em";
  const interest = parseInvoiceAmount(invoice.juros);
  const suffix = interest != null && interest > 0
    ? ` · inclui ${formatCurrency(interest)} de juros`
    : "";
  return `${prefix} ${formatInvoiceDate(invoice.date)}${suffix}`;
}

function invoiceUpcomingSummary(invoice) {
  if (!invoice?.date) return "Vencimento não informado";
  if (invoice.days < 0) return `Venceu em ${formatInvoiceDate(invoice.date)}`;
  if (invoice.days === 0) return `Vence ${formatInvoiceDate(invoice.date)} · hoje`;
  return `Vence ${formatInvoiceDate(invoice.date)} · em ${invoice.days} ${invoice.days === 1 ? "dia" : "dias"}`;
}

function invoiceDueLabel(invoice) {
  if (!invoice) return "Nenhuma fatura em aberto";
  if (invoice.days < 0) {
    const days = Math.abs(invoice.days);
    return `Vencida há ${days} ${days === 1 ? "dia" : "dias"}`;
  }
  if (invoice.days === 0) return "Vence hoje";
  return `Vence em ${invoice.days} ${invoice.days === 1 ? "dia" : "dias"}`;
}

function invoiceKey(invoice) {
  if (!invoice) return "";
  if (invoice.id != null && String(invoice.id).trim()) return `id:${invoice.id}`;
  const date = invoice.date instanceof Date ? invoice.date.toISOString().slice(0, 10) : String(invoice.vencimento || "");
  return `invoice:${date}:${String(invoice.valor ?? invoice.amount ?? "")}`;
}

function selectInvoiceData(invoices) {
  const normalized = (Array.isArray(invoices) ? invoices : [])
    .map((invoice) => {
      const date = parseInvoiceDate(invoice?.vencimento);
      return {
        ...invoice,
        date,
        amount: parseInvoiceAmount(invoice?.valor),
        days: invoiceDaysFromToday(date),
      };
    })
    .filter((invoice) => invoice.date);

  const openInvoices = normalized
    .filter((invoice) => !["p", "pago", "paid", "recebido", "recebida", "c", "cancelado", "cancelada", "r", "renegociado", "renegociada"].includes(String(invoice.status || "").trim().toLowerCase()))
    .sort((a, b) => a.date - b.date);

  const overdueInvoices = openInvoices.filter((invoice) => invoice.days < 0);
  const current = overdueInvoices[overdueInvoices.length - 1] || openInvoices[0] || null;
  const currentIndex = current ? openInvoices.findIndex((invoice) => invoiceKey(invoice) === invoiceKey(current)) : -1;
  const next = currentIndex >= 0 ? openInvoices[currentIndex + 1] || null : null;

  const allInvoices = normalized.slice().sort((a, b) => b.date - a.date);

  return { current, next, openInvoices, allInvoices };
}


function PixGlyph() {
  return (
    <svg className="flash-client__pix-glyph" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M5.283 18.36a3.505 3.505 0 0 0 2.493-1.032l3.6-3.6a.684.684 0 0 1 .946 0l3.613 3.613a3.504 3.504 0 0 0 2.493 1.032h.71l-4.56 4.56a3.647 3.647 0 0 1-5.156 0L4.85 18.36ZM18.428 5.627a3.505 3.505 0 0 0-2.493 1.032l-3.613 3.614a.67.67 0 0 1-.946 0l-3.6-3.6A3.505 3.505 0 0 0 5.283 5.64h-.434l4.573-4.572a3.646 3.646 0 0 1 5.156 0l4.559 4.559ZM1.068 9.422 3.79 6.699h1.492a2.483 2.483 0 0 1 1.744.722l3.6 3.6a1.73 1.73 0 0 0 2.443 0l3.614-3.613a2.482 2.482 0 0 1 1.744-.723h1.767l2.737 2.737a3.646 3.646 0 0 1 0 5.156l-2.736 2.736h-1.768a2.482 2.482 0 0 1-1.744-.722l-3.613-3.613a1.77 1.77 0 0 0-2.444 0l-3.6 3.6a2.483 2.483 0 0 1-1.744.722H3.791l-2.723-2.723a3.646 3.646 0 0 1 0-5.156" />
    </svg>
  );
}

function BarcodeGlyph() {
  return <Barcode size={18} strokeWidth={2.4} aria-hidden="true" />;
}

function ProfileAvatar() {
  return (
    <svg className="flash-client__avatar-svg" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="11" fill="#8da99f" stroke="#ffffff" strokeWidth="1.1" />
      <circle cx="12" cy="8.7" r="3.2" fill="#ffffff" />
      <path d="M5.6 19.6c.6-3.4 2.8-5.5 6.4-5.5s5.8 2.1 6.4 5.5" fill="#ffffff" />
    </svg>
  );
}

function ClientAuth({ onAuthenticated }) {
  const [cpf, setCpf] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");

  const cpfDigits = onlyDigits(cpf);

  async function lookupCustomer(event) {
    event.preventDefault();
    setError("");
    if (![CPF_LENGTH, CNPJ_LENGTH].includes(cpfDigits.length)) {
      setError("Digite um CPF ou CNPJ válido para continuar.");
      return;
    }

    setIsLoading(true);
    try {
      const response = await getCustomerByCpf(cpfDigits);
      const nextAuth = {
        cpf: onlyDigits(response.cliente?.cpfCnpj || cpfDigits),
        name: response.cliente?.nome || "Cliente",
        email: response.cliente?.email || "",
        telefone: response.cliente?.telefone || response.cliente?.whatsapp || "",
        plan: response.plano || "Plano não identificado",
        address: response.cliente?.endereco || "Endereço não cadastrado",
        faturas: Array.isArray(response.faturas) ? response.faturas : [],
        contratos: Array.isArray(response.contratos) ? response.contratos : [],
        customerDataVersion: 7,
        clienteId: response.cliente?.id || null,
        contratoId: response.contratoId || null,
        firstAccessCompleted: true,
        createdAt: new Date().toISOString(),
      };
      try {
        window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(nextAuth));
      } catch {
        // O fluxo continua mesmo quando o armazenamento local estiver indisponível.
      }
      onAuthenticated(nextAuth, false);
    } catch (requestError) {
      setError(requestError.message || "Não foi possível consultar o cadastro.");
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <main className="flash-client__auth-shell">
      <section className="flash-client__auth-card">
        <div className="flash-client__brand-lockup">
          <FlashLogo className="flash-client__auth-logo" />
        </div>
        <div className="flash-client__auth-heading">
          <h1>Acesse sua conta</h1>
          <p>Digite seu CPF ou CNPJ para consultar seu cadastro, plano e atendimento.</p>
        </div>

        <form onSubmit={lookupCustomer} className="flash-client__form">
          <label>
            CPF ou CNPJ
            <input
              inputMode="numeric"
              autoComplete="username"
              maxLength={18}
              placeholder="000.000.000-00 ou 00.000.000/0000-00"
              value={formatDocument(cpf)}
              onChange={(event) => setCpf(onlyDigits(event.target.value))}
              autoFocus
            />
          </label>
          {error && <p className="flash-client__form-error">{error}</p>}
          <button className="flash-client__primary-button" type="submit" disabled={isLoading}>
            {isLoading ? "Consultando cadastro..." : "Continuar"} <ChevronRight size={18} />
          </button>
        </form>

        <div className="flash-client__auth-note">
          <ShieldCheck size={16} />
          <span>Seu acesso é protegido e os dados vêm diretamente dos sistemas da Flash.</span>
        </div>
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

const bannerSlides = [flashHomeBanner, flashHomeBanner, flashHomeBanner, flashHomeBanner];

function OfferBanner() {
  const [activeSlide, setActiveSlide] = useState(0);

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setActiveSlide((currentSlide) => (currentSlide + 1) % bannerSlides.length);
    }, 4200);

    return () => window.clearInterval(intervalId);
  }, []);

  return (
    <div className="flash-client__banner">
      <div className="flash-client__banner-viewport">
        <div
          className="flash-client__banner-track"
          style={{ transform: `translate3d(-${activeSlide * 100}%, 0, 0)` }}
        >
          {bannerSlides.map((banner, index) => (
            <div className="flash-client__banner-slide" key={`banner-${index}`}>
              <img className="flash-client__offer-image" src={banner} alt="Oferta Flash de 800 Mega" />
            </div>
          ))}
        </div>
      </div>
      <div className="flash-client__banner-dots" aria-hidden="true">
        {bannerSlides.map((_, index) => (
          <span className={index === activeSlide ? "is-active" : ""} key={`dot-${index}`} />
        ))}
      </div>
    </div>
  );
}

function invoiceIsPaid(invoice) {
  return ["p", "pago", "paid", "r", "recebido", "recebida", "recebimento"].includes(
    String(invoice?.status || "").trim().toLowerCase()
  );
}

function paymentMethodLabel(invoice) {
  const raw = String(invoice?.formaPagamento || invoice?.tipoRecebimento || "").trim();
  if (!raw) return "";
  const normalized = raw.toLowerCase();
  if (["gateway", "api", "cobrança automática", "cobranca automatica"].includes(normalized)) return "";
  const labels = {
    p: "Pix",
    pix: "Pix",
    b: "Boleto",
    boleto: "Boleto",
    c: "Cartão",
    cartao: "Cartão",
    "cartão": "Cartão",
    d: "Dinheiro",
    dinheiro: "Dinheiro",
    t: "Transferência",
    transferencia: "Transferência",
    "transferência": "Transferência",
  };
  return labels[normalized] || raw;
}

function paymentDelayLabel(invoice) {
  const dueDate = parseInvoiceDate(invoice?.vencimento || invoice?.date);
  const paidDate = parseInvoiceDate(invoice?.pagamento);
  if (!dueDate || !paidDate) return "";
  const days = Math.round((paidDate - dueDate) / 86400000);
  if (days > 0) return `Pago com ${days} ${days === 1 ? "dia" : "dias"} de atraso`;
  if (days === 0) return "Pago no dia do vencimento";
  const early = Math.abs(days);
  return `Pago ${early} ${early === 1 ? "dia" : "dias"} antes do vencimento`;
}

function invoiceStatusLabel(invoice) {
  if (invoiceIsPaid(invoice)) return "Paga";
  if (invoice?.days < 0) return "Em atraso";
  return "Em aberto";
}

function invoiceIsOpen(invoice) {
  return !["p", "pago", "paid", "recebido", "recebida", "c", "cancelado", "cancelada", "r", "renegociado", "renegociada"]
    .includes(String(invoice?.status || "").trim().toLowerCase());
}

function AllInvoicesScreen({ auth, onLogout, onBack, onOpenChat }) {
  const [filter, setFilter] = useState("open");
  const [expandedInvoiceId, setExpandedInvoiceId] = useState("");
  const [paymentState, setPaymentState] = useState({ loading: "", kind: "", message: "", pixCode: "", qrCode: "" });
  const financeData = useMemo(() => selectInvoiceData(auth.faturas), [auth.faturas]);
  const allInvoices = useMemo(
    () => financeData.allInvoices.slice().sort((a, b) => a.date - b.date),
    [financeData]
  );
  const openInvoices = allInvoices.filter(invoiceIsOpen);
  const paidInvoices = allInvoices.filter((invoice) => invoiceIsPaid(invoice));
  const currentInvoice = financeData.current;
  const currentIndex = currentInvoice
    ? openInvoices.findIndex((invoice) => invoiceKey(invoice) === invoiceKey(currentInvoice))
    : -1;
  const upcomingInvoices = currentIndex >= 0
    ? openInvoices.slice(currentIndex + 1, currentIndex + 3)
    : openInvoices.slice(0, 2);
  const expandedInvoice = allInvoices.find((invoice) => invoiceKey(invoice) === expandedInvoiceId) || null;

  function resetPaymentState() {
    setPaymentState({ loading: "", kind: "", message: "", pixCode: "", qrCode: "" });
  }

  function changeFilter(nextFilter) {
    setFilter(nextFilter);
    setExpandedInvoiceId("");
    resetPaymentState();
  }

  function toggleInvoice(invoice) {
    if (!invoice) return;
    const key = invoiceKey(invoice);
    setExpandedInvoiceId((previous) => previous === key ? "" : key);
    resetPaymentState();
  }

  function showPaymentError(message) {
    setPaymentState({ loading: "", kind: "error", message, pixCode: "", qrCode: "" });
  }

  async function handlePixPayment() {
    if (!expandedInvoice?.id || invoiceIsPaid(expandedInvoice)) {
      showPaymentError("Esta fatura já foi paga ou não está disponível para pagamento.");
      return;
    }
    setPaymentState({ loading: "pix", kind: "", message: "", pixCode: "", qrCode: "" });
    try {
      const response = await getInvoicePix(expandedInvoice.id, auth.clienteId);
      const pixCode = response.codigoPix || "";
      let qrCode = response.qrCode || "";
      if (!qrCode && pixCode) {
        qrCode = await QRCode.toDataURL(pixCode, { width: 220, margin: 1, errorCorrectionLevel: "M" });
      }
      if (pixCode && navigator.clipboard?.writeText) await navigator.clipboard.writeText(pixCode).catch(() => {});
      setPaymentState({
        loading: "",
        kind: "pix",
        message: pixCode ? "Código Pix gerado e copiado." : "Pix gerado.",
        pixCode,
        qrCode,
      });
    } catch (error) {
      showPaymentError(error.message || "Não foi possível gerar o Pix.");
    }
  }

  async function handleBoletoPayment() {
    if (!expandedInvoice?.id || invoiceIsPaid(expandedInvoice)) {
      showPaymentError("Esta fatura já foi paga ou não está disponível para pagamento.");
      return;
    }
    const popup = window.open("about:blank", "_blank");
    setPaymentState({ loading: "boleto", kind: "", message: "", pixCode: "", qrCode: "" });
    try {
      const response = await getInvoiceBoleto(expandedInvoice.id, auth.clienteId);
      if (response.pdfUrl) {
        if (popup) popup.location.href = response.pdfUrl;
        else window.open(response.pdfUrl, "_blank", "noopener,noreferrer");
      } else if (response.pdfBase64) {
        const rawBase64 = response.pdfBase64.replace(/^data:application\/pdf;base64,/i, "");
        const binary = window.atob(rawBase64);
        const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
        const pdfUrl = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
        if (popup) popup.location.href = pdfUrl;
        else {
          const link = document.createElement("a");
          link.href = pdfUrl;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.click();
        }
        window.setTimeout(() => URL.revokeObjectURL(pdfUrl), 60000);
      } else {
        throw new Error("Não foi possível abrir o boleto.");
      }
      resetPaymentState();
    } catch (error) {
      popup?.close();
      showPaymentError(error.message || "Não foi possível gerar o boleto.");
    }
  }

  function renderPaymentDropdown(invoice) {
    const expanded = invoiceKey(invoice) === expandedInvoiceId;
    const paid = invoiceIsPaid(invoice);
    const overdue = !paid && invoice.days < 0;
    const paymentMethod = paymentMethodLabel(invoice);
    const paymentInterest = parseInvoiceAmount(invoice.juros);
    const paymentDelay = paymentDelayLabel(invoice) || (paid && paymentInterest != null && paymentInterest > 0 ? "Pagamento com acréscimos" : "");
    return (
      <div className={"flash-client__invoice-payment-panel" + (expanded ? " is-open" : "")} aria-hidden={!expanded}>
        <div className={"flash-client__bill-warning" + (overdue ? " is-overdue" : "")}>
          <div>
            <span>{paid ? "Paga" : invoiceDueLabel(invoice)}</span>
            <strong>{formatCurrency(invoice.amount)}</strong>
            <small>{paid ? (invoice.pagamento ? `Pagamento em ${formatInvoiceDate(parseInvoiceDate(invoice.pagamento))}` : "Pagamento confirmado") : invoiceDateSummary(invoice)}</small>
          </div>
          {paid ? (
            <div className="flash-client__payment-details">
              <strong>Pagamento confirmado</strong>
              {invoice.pagamento && <small>Pago em {formatInvoiceDate(parseInvoiceDate(invoice.pagamento))}</small>}
              {paymentMethod && <small>Forma de pagamento: {paymentMethod}</small>}
              {paymentDelay && <small className={paymentDelay.includes("atraso") ? "is-late" : ""}>{paymentDelay}</small>}
              {paymentInterest != null && paymentInterest > 0 && <small>Juros e acréscimos: {formatCurrency(paymentInterest)}</small>}
            </div>
          ) : (
            <div className="flash-client__bill-actions">
              <button type="button" onClick={handlePixPayment} disabled={Boolean(paymentState.loading)}>
                <PixGlyph /> {paymentState.loading === "pix" ? "Gerando..." : "Pix"}
              </button>
              <button type="button" onClick={handleBoletoPayment} disabled={Boolean(paymentState.loading)}>
                <BarcodeGlyph /> {paymentState.loading === "boleto" ? "Gerando..." : "Boleto"}
              </button>
            </div>
          )}
          {paymentState.kind === "pix" && expanded && (
            <div className="flash-client__pix-panel">
              <strong>Pix copia e cola</strong>
              {paymentState.qrCode && (
                <img
                  src={paymentState.qrCode.startsWith("data:image") || paymentState.qrCode.startsWith("http") ? paymentState.qrCode : `data:image/png;base64,${paymentState.qrCode}`}
                  alt="QR Code Pix"
                />
              )}
              {paymentState.pixCode && <textarea readOnly value={paymentState.pixCode} aria-label="Código Pix copia e cola" />}
              {paymentState.pixCode && <button type="button" onClick={() => navigator.clipboard?.writeText(paymentState.pixCode)}>Copiar código Pix</button>}
            </div>
          )}
          {paymentState.message && paymentState.kind !== "pix" && expanded && (
            <small className={"flash-client__payment-feedback " + (paymentState.kind === "error" ? "is-error" : "")}>{paymentState.message}</small>
          )}
        </div>
      </div>
    );
  }

  function renderFeaturedInvoice(invoice) {
    if (!invoice) return <div className="flash-client__invoice-empty">Nenhuma fatura em aberto.</div>;
    const overdue = !invoiceIsPaid(invoice) && invoice.days < 0;
    const expanded = invoiceKey(invoice) === expandedInvoiceId;
    return (
      <article className={"flash-client__featured-invoice" + (overdue ? " is-overdue" : "") + (expanded ? " is-expanded" : "")}>
        <div className="flash-client__featured-invoice-heading">
          <span>{invoiceDueLabel(invoice)}</span>
          <small>Fatura de {formatInvoiceShortMonth(invoice.date)}</small>
        </div>
        <strong className="flash-client__featured-invoice-amount">{formatCurrency(invoice.amount)}</strong>
        <small className="flash-client__featured-invoice-plan">{auth.plan || "Plano não identificado"}</small>
        <small className="flash-client__featured-invoice-date">{invoiceDateSummary(invoice)}</small>
        <button type="button" className="flash-client__pay-now" onClick={() => toggleInvoice(invoice)}>
          {expanded ? "Fechar pagamento" : "Pagar agora"}
        </button>
        {renderPaymentDropdown(invoice)}
      </article>
    );
  }

  function renderCompactInvoice(invoice) {
    const expanded = invoiceKey(invoice) === expandedInvoiceId;
    const paid = invoiceIsPaid(invoice);
    const overdue = !paid && invoice.days < 0;
    return (
      <article className={"flash-client__upcoming-invoice" + (overdue ? " is-overdue" : "") + (expanded ? " is-expanded" : "")}>
        <button type="button" className="flash-client__upcoming-invoice-summary" onClick={() => toggleInvoice(invoice)} aria-expanded={expanded}>
          <div>
            <strong>Fatura de {formatInvoiceMonth(invoice.date)}</strong>
            <small>{paid ? "Pagamento confirmado" : invoiceUpcomingSummary(invoice)}</small>
          </div>
          <strong>{formatCurrency(invoice.amount)} <ChevronRight size={16} /></strong>
        </button>
        {renderPaymentDropdown(invoice)}
      </article>
    );
  }

  return (
    <main className="flash-client flash-client--invoices">
      <header className="flash-client__topbar">
        <div className="flash-client__topbar-row">
          <FlashLogo className="flash-client__logo" />
          <div className="flash-client__profile">
            <button type="button" className="flash-client__profile-name" aria-label="Sair" onClick={onLogout}>
              <span>{(auth.name || "Cliente").trim().toUpperCase()}</span>
              <ChevronDown size={18} strokeWidth={2.8} />
            </button>
            <div className="flash-client__avatar"><ProfileAvatar /></div>
          </div>
        </div>
      </header>

      <div className="flash-client__all-invoices-content">
        <div className="flash-client__invoice-filters" role="tablist" aria-label="Filtrar faturas">
          <button type="button" role="tab" aria-selected={filter === "open"} className={filter === "open" ? "is-active" : ""} onClick={() => changeFilter("open")}>
            Em aberto ({openInvoices.length})
          </button>
          <button type="button" role="tab" aria-selected={filter === "paid"} className={filter === "paid" ? "is-active" : ""} onClick={() => changeFilter("paid")}>
            Pagas
          </button>
        </div>

        {filter === "open" ? (
          <section className="flash-client__bill-card flash-client__all-invoices-bill-card">
            {renderFeaturedInvoice(currentInvoice)}
            {upcomingInvoices.length > 0 && (
              <div className="flash-client__upcoming-invoices">
                <h3>PRÓXIMAS FATURAS</h3>
                <div className="flash-client__upcoming-invoices-list">
                  {upcomingInvoices.map(renderCompactInvoice)}
                </div>
              </div>
            )}
          </section>
        ) : (
          <section className="flash-client__paid-invoices">
            <h3>FATURAS PAGAS</h3>
            <div className="flash-client__upcoming-invoices-list">
              {paidInvoices.length ? paidInvoices.map(renderCompactInvoice) : (
                <div className="flash-client__all-invoices-empty">
                  <Receipt size={25} />
                  <strong>Nenhuma fatura paga</strong>
                </div>
              )}
            </div>
          </section>
        )}
      </div>

      <div className="flash-client__floating-nav" aria-label="Navegação principal">
        <button type="button" onClick={onBack} aria-label="Início"><Home size={22} /></button>
        <button type="button" className="is-active" aria-label="Faturas"><Receipt size={22} /></button>
        <button type="button" onClick={onOpenChat} aria-label="Atendimento"><MessageCircle size={22} /></button>
      </div>
    </main>
  );
}

function formatProtocolDate(value) {
  const date = parseInvoiceDate(value);
  return date
    ? date.toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" }).replace(".", "")
    : "Data não informada";
}

function ProtocolsScreen({ auth, onLogout, onBack, onOpenInvoices, onOpenChat }) {
  const [filter, setFilter] = useState("andamento");
  const [protocols, setProtocols] = useState([]);
  const [counts, setCounts] = useState({ todos: 0, andamento: 0, finalizados: 0, cancelados: 0 });
  const [expandedId, setExpandedId] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [reloadToken, setReloadToken] = useState(0);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);

  const displayName = (auth.name || "Cliente").trim().toUpperCase();

  useEffect(() => {
    let cancelled = false;

    async function loadProtocols() {
      if (!auth.clienteId) {
        setError("Não foi possível identificar o cadastro do cliente.");
        setIsLoading(false);
        return;
      }

      setIsLoading(true);
      setError("");
      setExpandedId("");
      try {
        const response = await getCustomerProtocols(auth.clienteId, filter, 1, 50);
        if (cancelled) return;
        setProtocols(Array.isArray(response.protocolos) ? response.protocolos : []);
        setCounts(response.resumo || { todos: 0, andamento: 0, finalizados: 0, cancelados: 0 });
        setPage(1);
        setHasMore(Boolean(response.hasMore));
      } catch (requestError) {
        if (!cancelled) {
          setProtocols([]);
          setError(requestError.message || "Não foi possível carregar seus protocolos.");
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }

    loadProtocols();
    return () => {
      cancelled = true;
    };
  }, [auth.clienteId, filter, reloadToken]);

  async function loadMore() {
    if (isLoadingMore || !hasMore) return;
    setIsLoadingMore(true);
    try {
      const response = await getCustomerProtocols(auth.clienteId, filter, page + 1, 50);
      setProtocols((current) => current.concat(Array.isArray(response.protocolos) ? response.protocolos : []));
      setPage((current) => current + 1);
      setHasMore(Boolean(response.hasMore));
    } catch (requestError) {
      setError(requestError.message || "Não foi possível carregar mais protocolos.");
    } finally {
      setIsLoadingMore(false);
    }
  }

  return (
    <main className="flash-client flash-client--protocols">
      <header className="flash-client__topbar">
        <div className="flash-client__topbar-row">
          <FlashLogo className="flash-client__logo" />
          <div className="flash-client__profile">
            <button type="button" className="flash-client__profile-name" aria-label="Abrir menu" onClick={onLogout}>
              <span>{displayName}</span>
              <ChevronDown size={18} strokeWidth={2.8} />
            </button>
            <div className="flash-client__avatar"><ProfileAvatar /></div>
          </div>
        </div>
      </header>

      <div className="flash-client__protocols-content">
        <button type="button" className="flash-client__consumption-back" onClick={onBack}>
          <ArrowLeft size={17} strokeWidth={2.2} />
          Voltar
        </button>

        <div className="flash-client__protocol-filters" role="tablist" aria-label="Filtrar protocolos">
          {[
            { value: "andamento", label: "Em andamento", count: counts.andamento },
            { value: "finalizado", label: "Finalizados", count: counts.finalizados },
          ].map((option) => (
            <button
              type="button"
              role="tab"
              aria-selected={filter === option.value}
              className={filter === option.value ? "is-active" : ""}
              key={option.value}
              onClick={() => setFilter(option.value)}
            >
              {option.label} <span>{option.count}</span>
            </button>
          ))}
        </div>

        {isLoading && (
          <div className="flash-client__consumption-state">
            <LoaderCircle className="is-spinning" size={23} />
            <strong>Carregando seus protocolos...</strong>
            <small>Consultando os atendimentos vinculados ao seu cadastro.</small>
          </div>
        )}

        {!isLoading && error && (
          <div className="flash-client__consumption-state is-error">
            <AlertCircle size={23} />
            <strong>Não foi possível carregar os protocolos</strong>
            <small>{error}</small>
            <button type="button" onClick={() => setReloadToken((value) => value + 1)}>
              Tentar novamente
            </button>
          </div>
        )}

        {!isLoading && !error && protocols.length === 0 && (
          <div className="flash-client__protocol-empty">
            <ClipboardList size={27} />
            <strong>Nenhum protocolo encontrado</strong>
            <small>Quando você abrir um atendimento, ele aparecerá aqui.</small>
          </div>
        )}

        {!isLoading && !error && protocols.length > 0 && (
          <section className="flash-client__protocol-list" aria-label="Lista de protocolos">
            {protocols.map((protocol) => {
              const isExpanded = expandedId === protocol.id;
              return (
                <article className={"flash-client__protocol-card" + (isExpanded ? " is-open" : "")} key={protocol.id}>
                  <button
                    type="button"
                    className="flash-client__protocol-summary"
                    onClick={() => setExpandedId((current) => current === protocol.id ? "" : protocol.id)}
                    aria-expanded={isExpanded}
                  >
                    <span className="flash-client__protocol-icon"><ClipboardList size={18} /></span>
                    <span className="flash-client__protocol-main">
                      <strong>{protocol.titulo}</strong>
                      <small>Protocolo {protocol.protocolo} · {formatProtocolDate(protocol.dataAbertura)}</small>
                    </span>
                    <span className={"flash-client__protocol-status is-" + protocol.statusCodigo}>{protocol.status}</span>
                    <ChevronDown className="flash-client__protocol-chevron" size={16} />
                  </button>

                  {isExpanded && (
                    <div className="flash-client__protocol-detail">
                      <p>{protocol.resumo}</p>
                      <div className="flash-client__protocol-facts">
                        <span><strong>Solicitado por</strong>{protocol.solicitante || "Cliente"}</span>
                        <span><strong>Origem</strong>{protocol.origem || "Atendimento Flash"}</span>
                        <span><strong>Abertura</strong>{formatProtocolDate(protocol.dataAbertura)}</span>
                        <span><strong>Atualização</strong>{formatProtocolDate(protocol.dataAtualizacao)}</span>
                      </div>
                      <div className="flash-client__protocol-timeline">
                        <span className="is-done"><i />Solicitação aberta</span>
                        <span className={protocol.statusCodigo === "andamento" ? "is-current" : "is-done"}><i />Em acompanhamento</span>
                        <span className={protocol.statusCodigo === "finalizado" ? "is-done" : ""}><i />Finalizado</span>
                      </div>
                      <small>
                        {protocol.dataFechamento
                          ? `Encerrado em ${formatProtocolDate(protocol.dataFechamento)}`
                          : `Última atualização em ${formatProtocolDate(protocol.dataAtualizacao)}`}
                      </small>
                    </div>
                  )}
                </article>
              );
            })}

            {hasMore && (
              <button type="button" className="flash-client__protocol-more" onClick={loadMore} disabled={isLoadingMore}>
                {isLoadingMore ? "Carregando..." : "Carregar mais protocolos"}
                <ChevronDown size={15} />
              </button>
            )}
          </section>
        )}

        <div className="flash-client__consumption-note">
          <ShieldCheck size={16} />
          <span>As informações são organizadas para você. Detalhes técnicos internos ficam protegidos no sistema da Flash.</span>
        </div>
      </div>

      <div className="flash-client__floating-nav" aria-label="Navegação principal">
        <button type="button" onClick={onBack} aria-label="Início"><Home size={22} /></button>
        <button type="button" onClick={onOpenInvoices} aria-label="Faturas"><Receipt size={22} /></button>
        <button type="button" onClick={onOpenChat} aria-label="Atendimento"><MessageCircle size={22} /></button>
      </div>
    </main>
  );
}

function formatSpeed(value) {
  const speed = Number(value);
  return Number.isFinite(speed)
    ? `${speed.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} Mbps`
    : "—";
}

function makeSpeedTestPayload(size) {
  const payload = new Uint8Array(size);
  if (window.crypto?.getRandomValues) {
    for (let offset = 0; offset < payload.length; offset += 65536) {
      window.crypto.getRandomValues(payload.subarray(offset, Math.min(offset + 65536, payload.length)));
    }
  } else {
    payload.fill(97);
  }
  return payload;
}

function formatFiscalStatus(value) {
  const status = String(value || "").trim().toLowerCase();
  if (!status) return "Emitida";
  if (status.includes("cancel")) return "Cancelada";
  if (status === "f" || status.includes("finaliz") || status.includes("autoriz") || status.includes("emit")) return "Emitida";
  if (status.includes("process") || status.includes("pend")) return "Processando";
  return String(value).trim();
}

function FiscalNotesScreen({ auth, onBack }) {
  const [notes, setNotes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    getCustomerFiscalNotes(auth?.clienteId)
      .then((response) => {
        if (!active) return;
        setNotes(Array.isArray(response?.notas) ? response.notas : []);
      })
      .catch((requestError) => {
        if (!active) return;
        setError(requestError.message || "Não foi possível carregar suas notas fiscais.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [auth?.clienteId]);

  function openDocument(url) {
    if (!url) return;
    window.open(url, "_blank", "noopener,noreferrer");
  }

  return (
    <main className="flash-client flash-client--fiscal-notes">
      <header className="flash-client__topbar">
        <div className="flash-client__topbar-row">
          <button type="button" className="flash-client__profile-back" onClick={onBack}>
            <ArrowLeft size={17} strokeWidth={2.2} />
            Voltar
          </button>
          <FlashLogo className="flash-client__logo" />
        </div>
      </header>

      <div className="flash-client__fiscal-content">
        {loading && (
          <div className="flash-client__fiscal-state">
            <LoaderCircle size={20} className="flash-client__spin" />
            Carregando notas fiscais...
          </div>
        )}

        {!loading && error && (
          <div className="flash-client__fiscal-state is-error">
            <AlertCircle size={19} />
            {error}
          </div>
        )}

        {!loading && !error && notes.length === 0 && (
          <div className="flash-client__fiscal-state is-empty">
            <FileText size={21} />
            <strong>Nenhuma nota fiscal emitida</strong>
          </div>
        )}

        {!loading && !error && notes.length > 0 && (
          <section className="flash-client__fiscal-list" aria-label="Notas fiscais">
            {notes.map((note, index) => {
              const date = parseInvoiceDate(note.dataEmissao);
              const title = note.numero ? `Nota fiscal ${note.numero}` : "Nota fiscal emitida";
              const subtitle = [date ? formatInvoiceDate(date) : "", note.serie ? `Série ${note.serie}` : ""].filter(Boolean).join(" · ");
              const statusLabel = formatFiscalStatus(note.status);
              return (
                <article className="flash-client__fiscal-card" key={note.id || `${note.numero || "nota"}-${index}`}>
                  <div className="flash-client__fiscal-card-head">
                    <div className="flash-client__fiscal-icon"><FileText size={20} strokeWidth={1.8} /></div>
                    <div>
                      <strong>{title}</strong>
                      <small>{subtitle || "Data de emissão não informada"}</small>
                    </div>
                    <b>{formatCurrency(note.valor)}</b>
                  </div>
                  <div className="flash-client__fiscal-card-meta">
                    <span>{note.modelo ? `Modelo ${note.modelo}` : "Documento fiscal"}</span>
                    <span className={statusLabel === "Cancelada" ? "is-cancelled" : ""}>{statusLabel}</span>
                  </div>
                  <div className="flash-client__fiscal-card-actions">
                    {note.pdfUrl && (
                      <button type="button" onClick={() => openDocument(note.pdfUrl)}>
                        <Download size={16} /> Baixar PDF
                      </button>
                    )}
                    {note.xmlUrl && (
                      <button type="button" onClick={() => openDocument(note.xmlUrl)}>
                        <Download size={16} /> XML
                      </button>
                    )}
                    {!note.pdfUrl && !note.xmlUrl && <small>Arquivo indisponível</small>}
                  </div>
                </article>
              );
            })}
          </section>
        )}
      </div>
    </main>
  );
}

function ProfileScreen({ auth, onLogout, onBack, onOpenFiscalNotes, onOpenContracts }) {
  const displayName = (auth.name || "Cliente").trim().toUpperCase();
  const address = auth.address || "Endereço não informado";
  const email = auth.email || "E-mail não informado";
  const phone = auth.telefone || "Telefone não informado";

  return (
    <main className="flash-client flash-client--profile">
      <header className="flash-client__topbar">
        <div className="flash-client__topbar-row">
          <button type="button" className="flash-client__profile-back" onClick={onBack}>
            <ArrowLeft size={17} strokeWidth={2.2} />
            Voltar
          </button>
          <FlashLogo className="flash-client__logo" />
        </div>
      </header>

      <div className="flash-client__profile-content">
        <section className="flash-client__profile-identity">
          <div className="flash-client__profile-large-avatar"><ProfileAvatar /></div>
          <div>
            <span>Olá,</span>
            <h1>{displayName}</h1>
          </div>
        </section>

        <section className="flash-client__profile-section">
          <h2>Seus dados</h2>
          <div className="flash-client__profile-card">
            <div className="flash-client__profile-data-row">
              <MapPin size={18} strokeWidth={1.8} />
              <span><small>Endereço</small><strong>{address}</strong></span>
            </div>
            <div className="flash-client__profile-data-row">
              <Mail size={18} strokeWidth={1.8} />
              <span><small>E-mail</small><strong>{email}</strong></span>
            </div>
            <div className="flash-client__profile-data-row">
              <Phone size={18} strokeWidth={1.8} />
              <span><small>Telefone</small><strong>{phone}</strong></span>
            </div>
          </div>
        </section>

        <section className="flash-client__profile-section">
          <h2>Sua conta</h2>
          <div className="flash-client__profile-card">
            <button type="button" className="flash-client__profile-action" onClick={onOpenFiscalNotes}>
              <FileText size={18} strokeWidth={1.8} />
              <span>Minhas notas fiscais</span>
              <ChevronRight size={17} />
            </button>
            <button type="button" className="flash-client__profile-action">
              <Bell size={18} strokeWidth={1.8} />
              <span>Notificações</span>
              <ChevronRight size={17} />
            </button>
            <button type="button" className="flash-client__profile-action" onClick={onOpenContracts}>
              <Users size={18} strokeWidth={1.8} />
              <span>Meus contratos</span>
              <ChevronRight size={17} />
            </button>
            <button type="button" className="flash-client__profile-action">
              <ShieldCheck size={18} strokeWidth={1.8} />
              <span>Política de privacidade</span>
              <ExternalLink size={15} />
            </button>
            <button type="button" className="flash-client__logout-button" onClick={onLogout}>
              Deslogar
            </button>
          </div>
        </section>
      </div>
    </main>
  );
}

function SpeedTestScreen({ auth, onLogout, onBack, onOpenInvoices, onOpenChat }) {
  const [status, setStatus] = useState("idle");
  const [stage, setStage] = useState("");
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");

  const displayName = (auth.name || "Cliente").trim().toUpperCase();
  const isRunning = status === "running";

  async function startTest() {
    setStatus("running");
    setStage("download");
    setResult(null);
    setError("");

    try {
      const downloadStartedAt = performance.now();
      const download = await runSpeedTestDownload(8 * 1024 * 1024);
      const downloadSeconds = Math.max((performance.now() - downloadStartedAt) / 1000, 0.001);
      const downloadMbps = (download.bytes * 8) / downloadSeconds / 1e6;

      setStage("upload");
      const payload = makeSpeedTestPayload(8 * 1024 * 1024);
      const uploadStartedAt = performance.now();
      const upload = await runSpeedTestUpload(payload);
      const uploadSeconds = Math.max((performance.now() - uploadStartedAt) / 1000, 0.001);
      const uploadMbps = ((upload.bytes || payload.byteLength) * 8) / uploadSeconds / 1e6;

      setResult({ downloadMbps, uploadMbps });
      setStatus("done");
      setStage("");
    } catch (requestError) {
      setStatus("error");
      setStage("");
      setError(requestError.message || "Não foi possível concluir o teste.");
    }
  }

  return (
    <main className="flash-client flash-client--speed-test">
      <header className="flash-client__topbar">
        <div className="flash-client__topbar-row">
          <FlashLogo className="flash-client__logo" />
          <div className="flash-client__profile">
            <button type="button" className="flash-client__profile-name" aria-label="Abrir menu" onClick={onLogout}>
              <span>{displayName}</span>
              <ChevronDown size={18} strokeWidth={2.8} />
            </button>
            <div className="flash-client__avatar"><ProfileAvatar /></div>
          </div>
        </div>
      </header>

      <div className="flash-client__speed-content">
        <button type="button" className="flash-client__consumption-back" onClick={onBack}>
          <ArrowLeft size={17} strokeWidth={2.2} />
          Voltar
        </button>

        <section className="flash-client__speed-card">
          <div className={"flash-client__speed-icon" + (isRunning ? " is-running" : "")}>
            <Gauge size={31} strokeWidth={1.8} />
          </div>
          <strong>
            {isRunning
              ? stage === "download" ? "Medindo download..." : "Medindo upload..."
              : status === "done" ? "Teste concluído" : status === "error" ? "Não foi possível concluir" : "Pronto para testar"}
          </strong>
          <small>
            {isRunning
              ? "Mantenha esta tela aberta durante a medição."
              : status === "done" ? "Resultado medido dentro do app Flash." : "A medição usa a sua conexão atual, sem abrir outro site."}
          </small>
          <button type="button" className="flash-client__speed-start" onClick={startTest} disabled={isRunning}>
            <PlayCircle size={18} />
            {isRunning ? "Testando..." : status === "done" ? "Testar novamente" : "Iniciar teste"}
          </button>
          {status === "error" && <p className="flash-client__speed-error">{error}</p>}
        </section>

        {result && (
          <section className="flash-client__speed-results" aria-label="Resultado do teste">
            <article>
              <span className="flash-client__speed-result-icon is-download"><Download size={18} /></span>
              <small>Download</small>
              <strong>{formatSpeed(result.downloadMbps)}</strong>
              <em>Velocidade de recebimento</em>
            </article>
            <article>
              <span className="flash-client__speed-result-icon is-upload"><Upload size={18} /></span>
              <small>Upload</small>
              <strong>{formatSpeed(result.uploadMbps)}</strong>
              <em>Velocidade de envio</em>
            </article>
          </section>
        )}

        <div className="flash-client__speed-note">
          <ShieldCheck size={16} />
          <span>Para um resultado mais preciso, pause downloads, vídeos e outros dispositivos durante o teste.</span>
        </div>
      </div>

      <div className="flash-client__floating-nav" aria-label="Navegação principal">
        <button type="button" onClick={onBack} aria-label="Início"><Home size={22} /></button>
        <button type="button" onClick={onOpenInvoices} aria-label="Faturas"><Receipt size={22} /></button>
        <button type="button" onClick={onOpenChat} aria-label="Atendimento"><MessageCircle size={22} /></button>
      </div>
    </main>
  );
}

function ConsumptionScreen({ auth, onLogout, onBack, onOpenInvoices, onOpenChat }) {
  const [periodDays, setPeriodDays] = useState(7);
  const [report, setReport] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadToken, setReloadToken] = useState(0);

  const displayName = (auth.name || "Cliente").trim().toUpperCase();
  const periodOptions = [7, 30, 90];

  useEffect(() => {
    let cancelled = false;

    async function loadConsumption() {
      if (!auth.clienteId) {
        setError("Não foi possível identificar o cadastro do cliente.");
        setIsLoading(false);
        return;
      }

      setIsLoading(true);
      setError("");
      const fim = new Date();
      const inicio = new Date(fim);
      inicio.setDate(fim.getDate() - periodDays + 1);

      try {
        const response = await getConsumptionReport({
          clienteId: auth.clienteId,
          inicio: toConsumptionDateValue(inicio),
          fim: toConsumptionDateValue(fim),
          diasCiclo: 30,
        });
        if (!cancelled) setReport(response);
      } catch (requestError) {
        if (!cancelled) {
          setReport(null);
          setError(requestError.message || "Não foi possível carregar o extrato de consumo.");
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }

    loadConsumption();
    return () => {
      cancelled = true;
    };
  }, [auth.clienteId, periodDays, reloadToken]);

  const rows = useMemo(
    () => (Array.isArray(report?.dias) ? report.dias : []).slice().sort((a, b) => String(b.date).localeCompare(String(a.date))),
    [report]
  );
  const totalDownload = rows.reduce((sum, row) => sum + (Number(row.downloadGb) || 0), 0);
  const totalUpload = rows.reduce((sum, row) => sum + (Number(row.uploadGb) || 0), 0);
  const totalConsumption = totalDownload + totalUpload;
  const maxDailyConsumption = Math.max(0, ...rows.map((row) => (Number(row.downloadGb) || 0) + (Number(row.uploadGb) || 0)));
  const sessionCount = rows.reduce((sum, row) => sum + (Number(row.sessions) || 0), 0);

  return (
    <main className="flash-client flash-client--consumption">
      <header className="flash-client__topbar">
        <div className="flash-client__topbar-row">
          <FlashLogo className="flash-client__logo" />
          <div className="flash-client__profile">
            <button type="button" className="flash-client__profile-name" aria-label="Abrir menu" onClick={onLogout}>
              <span>{displayName}</span>
              <ChevronDown size={18} strokeWidth={2.8} />
            </button>
            <div className="flash-client__avatar"><ProfileAvatar /></div>
          </div>
        </div>
      </header>

      <div className="flash-client__consumption-content">
        <button type="button" className="flash-client__consumption-back" onClick={onBack}>
          <ArrowLeft size={17} strokeWidth={2.2} />
          Voltar
        </button>

        <div className="flash-client__consumption-period" role="tablist" aria-label="Período do extrato">
          {periodOptions.map((days) => (
            <button
              type="button"
              role="tab"
              aria-selected={periodDays === days}
              className={periodDays === days ? "is-active" : ""}
              key={days}
              onClick={() => setPeriodDays(days)}
            >
              {days === 7 ? "7 dias" : days === 30 ? "30 dias" : "90 dias"}
            </button>
          ))}
        </div>

        {isLoading && (
          <div className="flash-client__consumption-state">
            <LoaderCircle className="is-spinning" size={23} />
            <strong>Consultando seu consumo...</strong>
            <small>Buscando os registros mais recentes da sua conexão.</small>
          </div>
        )}

        {!isLoading && error && (
          <div className="flash-client__consumption-state is-error">
            <AlertCircle size={23} />
            <strong>Não foi possível carregar o extrato</strong>
            <small>{error}</small>
            <button type="button" onClick={() => setReloadToken((value) => value + 1)}>
              Tentar novamente
            </button>
          </div>
        )}

        {!isLoading && !error && (
          <>
            <section className="flash-client__consumption-summary" aria-label="Resumo do consumo">
              <article className="flash-client__consumption-card is-download">
                <span className="flash-client__consumption-card-icon"><Download size={18} /></span>
                <small>Download</small>
                <strong>{formatDataVolume(totalDownload)}</strong>
                <em>Dados recebidos</em>
              </article>
              <article className="flash-client__consumption-card is-upload">
                <span className="flash-client__consumption-card-icon"><Upload size={18} /></span>
                <small>Upload</small>
                <strong>{formatDataVolume(totalUpload)}</strong>
                <em>Dados enviados</em>
              </article>
            </section>

            <section className="flash-client__consumption-total">
              <div>
                <span>Total no período</span>
                <strong>{formatDataVolume(totalConsumption)}</strong>
              </div>
              <small>{sessionCount} {sessionCount === 1 ? "sessão registrada" : "sessões registradas"}</small>
            </section>

            <section className="flash-client__consumption-history">
              <div className="flash-client__consumption-section-title">
                <div>
                  <h2>Uso por dia</h2>
                  <p>Download e upload registrados na sua conexão.</p>
                </div>
                <CalendarDays size={19} />
              </div>

              {rows.length === 0 ? (
                <div className="flash-client__consumption-empty">
                  <Wifi size={24} />
                  <strong>Nenhum consumo registrado</strong>
                  <small>Não encontramos sessões no período selecionado.</small>
                </div>
              ) : (
                <div className="flash-client__consumption-days">
                  {rows.map((row) => {
                    const download = Number(row.downloadGb) || 0;
                    const upload = Number(row.uploadGb) || 0;
                    const total = download + upload;
                    const width = total > 0 && maxDailyConsumption > 0
                      ? Math.max(8, Math.round((total / maxDailyConsumption) * 100))
                      : 0;
                    return (
                      <div className="flash-client__consumption-day" key={row.date}>
                        <div className="flash-client__consumption-day-heading">
                          <strong>{formatConsumptionDate(row.date)}</strong>
                          <span>{formatDataVolume(total)}</span>
                        </div>
                        <div className="flash-client__consumption-bar" aria-hidden="true">
                          <span style={{ width: `${width}%` }} />
                        </div>
                        <div className="flash-client__consumption-day-values">
                          <span><i className="is-download" />Download {formatDataVolume(download)}</span>
                          <span><i className="is-upload" />Upload {formatDataVolume(upload)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <div className="flash-client__consumption-note">
              <ShieldCheck size={16} />
              <span>Os dados são consultados diretamente dos registros da sua conexão. A lista mostra todos os dias do período selecionado.</span>
            </div>
          </>
        )}
      </div>

      <div className="flash-client__floating-nav" aria-label="Navegação principal">
        <button type="button" onClick={onBack} aria-label="Início"><Home size={22} /></button>
        <button type="button" onClick={onOpenInvoices} aria-label="Faturas"><Receipt size={22} /></button>
        <button type="button" onClick={onOpenChat} aria-label="Atendimento"><MessageCircle size={22} /></button>
      </div>
    </main>
  );
}

const WIFI_REQUEST_STATUS = {
  solicitada: "Aguardando abertura da O.S.",
  os_vinculada: "O.S. vinculada",
  em_execucao: "Em execução",
  concluida: "Concluída",
  cancelada: "Cancelada",
};

const PLAN_SERVICE_OPTIONS = [
  {
    id: "fibra",
    label: "Fibra",
    description: "Conexão por fibra óptica",
    bands: ["300 MB", "500 MB", "700 MB", "600 MB", "800 MB", "900 MB", "1 Giga"],
  },
  {
    id: "fibra_mista",
    label: "Fibra mista",
    description: "Rádio + fibra",
    bands: ["30 MB", "200 MB", "500 MB", "50 MB", "100 MB"],
  },
  {
    id: "radio",
    label: "Rádio",
    description: "Conexão via rádio",
    bands: ["20 MB", "30 MB", "50 MB"],
  },
];

const PLAN_REQUEST_STATUS = {
  solicitada: "Aguardando abertura da O.S.",
  os_vinculada: "O.S. vinculada",
  em_execucao: "Em execução",
  concluida: "Concluída",
  cancelada: "Cancelada",
};

function WifiChangeScreen({ auth, onBack }) {
  const [step, setStep] = useState(1);
  const [credentials, setCredentials] = useState({ cpfCnpj: auth.cpf || "", senhaApp: "" });
  const [network, setNetwork] = useState({ novoNome: "", confirmaNome: "", novaSenha: "", confirmaSenha: "" });
  const [request, setRequest] = useState(null);
  const [state, setState] = useState({ loading: false, error: "", message: "" });
  const cooldownActive = Boolean(
    request?.status === "concluida" &&
    request?.bloqueioAte &&
    new Date(request.bloqueioAte) > new Date()
  );

  async function validateAccount(event) {
    event.preventDefault();
    const cpfCnpj = onlyDigits(credentials.cpfCnpj);
    if (![11, 14].includes(cpfCnpj.length) || !credentials.senhaApp) {
      setState({ loading: false, error: "Informe um CPF/CNPJ válido e a senha da conta do app.", message: "" });
      return;
    }

    setState({ loading: true, error: "", message: "" });
    try {
      const response = await getWifiChangeRequest(auth.clienteId, { cpfCnpj, senhaApp: credentials.senhaApp });
      setCredentials((current) => ({ ...current, cpfCnpj }));
      setRequest(response.solicitacao || null);
      setStep(response.solicitacao ? 3 : 2);
      setState({ loading: false, error: "", message: response.solicitacao ? "Já existe uma solicitação registrada para sua conta." : "" });
    } catch (error) {
      setState({ loading: false, error: error.message || "Não foi possível validar a conta.", message: "" });
    }
  }

  function validateNetwork() {
    const novoNome = network.novoNome.trim();
    const confirmaNome = network.confirmaNome.trim();
    const novaSenha = network.novaSenha;
    const confirmaSenha = network.confirmaSenha;

    if (!/^[A-Za-z0-9._-]{1,32}$/.test(novoNome)) {
      return "O nome da rede deve ter até 32 caracteres, sem espaços ou símbolos não permitidos.";
    }
    if (novoNome !== confirmaNome) return "Os dois nomes da rede precisam ser idênticos.";
    if (!/^[\x21-\x7E]{8,63}$/.test(novaSenha)) {
      return "A senha deve ter entre 8 e 63 caracteres, sem espaços.";
    }
    if (novaSenha !== confirmaSenha) return "As duas senhas precisam ser idênticas.";
    return "";
  }

  async function submitRequest(event) {
    event.preventDefault();
    const errorMessage = validateNetwork();
    if (errorMessage) {
      setState({ loading: false, error: errorMessage, message: "" });
      return;
    }

    setState({ loading: true, error: "", message: "" });
    try {
      const response = await createWifiChangeRequest(auth.clienteId, {
        cpfCnpj: credentials.cpfCnpj,
        senhaApp: credentials.senhaApp,
        clienteNome: auth.name,
        endereco: auth.address,
        novoNome: network.novoNome.trim(),
        novaSenha: network.novaSenha,
      });
      setRequest(response.solicitacao);
      setStep(3);
      setState({ loading: false, error: "", message: "Solicitação enviada para a equipe técnica." });
    } catch (error) {
      setState({ loading: false, error: error.message || "Não foi possível enviar a solicitação.", message: "" });
    }
  }

  useEffect(() => {
    if (!request || ["concluida", "cancelada"].includes(request.status)) return undefined;
    const timer = window.setInterval(async () => {
      try {
        const response = await getWifiChangeRequest(auth.clienteId, credentials);
        if (response.solicitacao) setRequest(response.solicitacao);
      } catch {
        // Mantém o último status visível e tenta novamente no próximo ciclo.
      }
    }, 20000);
    return () => window.clearInterval(timer);
  }, [request?.id, request?.status, auth.clienteId, credentials.cpfCnpj, credentials.senhaApp]);

  return (
    <main className="flash-client flash-client--wifi-change">
      <header className="flash-client__topbar">
        <div className="flash-client__topbar-row">
          <FlashLogo className="flash-client__logo" />
          <div className="flash-client__profile">
            <div className="flash-client__avatar"><ProfileAvatar /></div>
          </div>
        </div>
      </header>

      <div className="flash-client__wifi-content">
        <button type="button" className="flash-client__consumption-back" onClick={onBack}>
          <ArrowLeft size={17} strokeWidth={2.2} /> Voltar
        </button>

        <section className="flash-client__wifi-card">
          <div className="flash-client__wifi-icon"><Wifi size={23} /></div>
          <span className="flash-client__eyebrow">ALTERAÇÃO DE REDE</span>
          <h1>Alterar rede Wi‑Fi</h1>
          <p>A solicitação será acompanhada pela equipe técnica antes da liberação.</p>
        </section>

        {state.error && <div className="flash-client__wifi-error">{state.error}</div>}
        {state.message && <div className="flash-client__wifi-message">{state.message}</div>}

        {step === 1 && (
          <form className="flash-client__wifi-form" onSubmit={validateAccount}>
            <h2>Confirme sua conta</h2>
            <label>CPF/CNPJ<input inputMode="numeric" value={credentials.cpfCnpj} onChange={(event) => setCredentials({ ...credentials, cpfCnpj: onlyDigits(event.target.value) })} /></label>
            <label>Senha do app<input type="password" autoComplete="current-password" value={credentials.senhaApp} onChange={(event) => setCredentials({ ...credentials, senhaApp: event.target.value })} /></label>
            <button type="submit" className="flash-client__primary-button" disabled={state.loading}>{state.loading ? "Validando..." : "Continuar"} <ChevronRight size={18} /></button>
          </form>
        )}

        {step === 2 && (
          <form className="flash-client__wifi-form" onSubmit={submitRequest}>
            <h2>Escolha os novos dados</h2>
            <label>Novo nome da rede<input maxLength={32} value={network.novoNome} onChange={(event) => setNetwork({ ...network, novoNome: event.target.value })} placeholder="Ex.: MinhaRede5G" /></label>
            <label>Confirme o nome da rede<input maxLength={32} value={network.confirmaNome} onChange={(event) => setNetwork({ ...network, confirmaNome: event.target.value })} /></label>
            <label>Nova senha do Wi‑Fi<input type="password" maxLength={63} value={network.novaSenha} onChange={(event) => setNetwork({ ...network, novaSenha: event.target.value })} /></label>
            <label>Confirme a senha do Wi‑Fi<input type="password" maxLength={63} value={network.confirmaSenha} onChange={(event) => setNetwork({ ...network, confirmaSenha: event.target.value })} /></label>
            <small>Use apenas letras, números, ponto, hífen ou sublinhado no nome da rede. A senha deve ter entre 8 e 63 caracteres sem espaços.</small>
            <button type="submit" className="flash-client__primary-button" disabled={state.loading}>{state.loading ? "Enviando..." : "Enviar solicitação"} <ChevronRight size={18} /></button>
          </form>
        )}

        {step === 3 && request && (
          <section className="flash-client__wifi-status-card">
            <div className="flash-client__wifi-status-header">
              <div><span className="flash-client__eyebrow">ACOMPANHAMENTO</span><h2>Solicitação #{request.id}</h2></div>
              <strong>{WIFI_REQUEST_STATUS[request.status] || request.status}</strong>
            </div>
            <div className="flash-client__wifi-timeline">
              <div className="is-done"><span />Solicitação recebida</div>
              <div className={request.ixcOsId ? "is-done" : ""}><span />O.S. vinculada pela equipe</div>
              <div className={request.status === "em_execucao" || request.status === "concluida" ? "is-done" : ""}><span />Em execução</div>
              <div className={request.status === "concluida" ? "is-done" : ""}><span />Credenciais liberadas</div>
            </div>
            {request.status === "concluida" && (
              <div className="flash-client__wifi-released">
                <ShieldCheck size={19} />
                <div><strong>Nova rede liberada</strong><span>Nome: {request.novoNome}</span><span>Senha: {request.novaSenha || "Indisponível"}</span></div>
              </div>
            )}
            {request.bloqueioAte && request.status === "concluida" && <small className="flash-client__wifi-cooldown">Nova alteração disponível após {new Date(request.bloqueioAte).toLocaleDateString("pt-BR")}.</small>}
            {request.status === "concluida" && (
              <button
                type="button"
                className="flash-client__primary-button flash-client__wifi-repeat"
                disabled={cooldownActive}
                onClick={() => {
                  setRequest(null);
                  setStep(2);
                  setNetwork({ novoNome: "", confirmaNome: "", novaSenha: "", confirmaSenha: "" });
                  setState({ loading: false, error: "", message: "" });
                }}
              >
                {cooldownActive ? "Aguardando prazo de 30 dias" : "Alterar rede novamente"} <RefreshCw size={16} />
              </button>
            )}
          </section>
        )}
      </div>
    </main>
  );
}

function PlanChangeScreen({ auth, onBack }) {
  const [step, setStep] = useState("select");
  const [selectedModel, setSelectedModel] = useState("");
  const [selectedBand, setSelectedBand] = useState("");
  const [request, setRequest] = useState(null);
  const [state, setState] = useState({ loading: false, error: "", message: "" });

  const selectedService = PLAN_SERVICE_OPTIONS.find((service) => service.id === selectedModel);
  const selectedRequestStatus = PLAN_REQUEST_STATUS[request?.status] || request?.status || "";

  async function loadExistingRequest() {
    try {
      const response = await getPlanChangeRequest(auth.clienteId, { cpfCnpj: auth.cpf || "" });
      if (response.solicitacao) {
        setRequest(response.solicitacao);
        setSelectedModel(response.solicitacao.modeloServico || "");
        setSelectedBand(response.solicitacao.banda || "");
        setStep("status");
      }
    } catch {
      // A tela continua disponível mesmo quando não houver solicitação anterior.
    }
  }

  useEffect(() => {
    loadExistingRequest();
  }, [auth.clienteId, auth.cpf]);

  useEffect(() => {
    if (!request || ["concluida", "cancelada"].includes(request.status)) return undefined;
    const timer = window.setInterval(async () => {
      try {
        const response = await getPlanChangeRequest(auth.clienteId, { cpfCnpj: auth.cpf || "" });
        if (response.solicitacao) setRequest(response.solicitacao);
      } catch {
        // Mantém o último status visível e tenta novamente no próximo ciclo.
      }
    }, 20000);
    return () => window.clearInterval(timer);
  }, [request?.id, request?.status, auth.clienteId, auth.cpf]);

  function continueToReview(event) {
    event.preventDefault();
    if (!selectedService || !selectedBand) {
      setState({ loading: false, error: "Selecione o modelo de serviço e a banda desejada.", message: "" });
      return;
    }
    setState({ loading: false, error: "", message: "" });
    setStep("confirm");
  }

  async function submitRequest() {
    setState({ loading: true, error: "", message: "" });
    try {
      const response = await createPlanChangeRequest(auth.clienteId, {
        cpfCnpj: auth.cpf || "",
        clienteNome: auth.name,
        endereco: auth.address,
        modeloServico: selectedModel,
        banda: selectedBand,
      });
      setRequest(response.solicitacao);
      setStep("status");
      setState({ loading: false, error: "", message: "Solicitação enviada para a equipe técnica." });
    } catch (error) {
      setState({ loading: false, error: error.message || "Não foi possível enviar a solicitação.", message: "" });
    }
  }

  function editSelection() {
    setStep("select");
    setState({ loading: false, error: "", message: "" });
  }

  return (
    <main className="flash-client flash-client--plan-change">
      <header className="flash-client__topbar">
        <div className="flash-client__topbar-row">
          <FlashLogo className="flash-client__logo" />
          <div className="flash-client__profile">
            <div className="flash-client__avatar"><ProfileAvatar /></div>
          </div>
        </div>
      </header>

      <div className="flash-client__wifi-content">
        <button type="button" className="flash-client__consumption-back" onClick={onBack}>
          <ArrowLeft size={17} strokeWidth={2.2} /> Voltar
        </button>

        <section className="flash-client__wifi-card">
          <div className="flash-client__wifi-icon"><RefreshCw size={23} /></div>
          <span className="flash-client__eyebrow">TROCA DE PLANO</span>
          <h1>Escolha seu novo plano</h1>
          <p>Selecione o modelo e a banda que deseja solicitar.</p>
        </section>

        {state.error && <div className="flash-client__wifi-error">{state.error}</div>}
        {state.message && <div className="flash-client__wifi-message">{state.message}</div>}

        {step === "select" && (
          <form className="flash-client__wifi-form" onSubmit={continueToReview}>
            <h2>Modelo de serviço</h2>
            <div className="flash-client__plan-model-grid">
              {PLAN_SERVICE_OPTIONS.map((service) => (
                <button
                  type="button"
                  key={service.id}
                  className={"flash-client__plan-option" + (selectedModel === service.id ? " is-selected" : "")}
                  onClick={() => {
                    setSelectedModel(service.id);
                    setSelectedBand("");
                  }}
                >
                  <strong>{service.label}</strong>
                  <small>{service.description}</small>
                </button>
              ))}
            </div>

            <h2>Banda desejada</h2>
            <div className="flash-client__plan-band-grid">
              {(selectedService?.bands || []).map((band) => (
                <button
                  type="button"
                  key={band}
                  className={"flash-client__plan-band" + (selectedBand === band ? " is-selected" : "")}
                  onClick={() => setSelectedBand(band)}
                >
                  {band}
                </button>
              ))}
            </div>
            {!selectedService && <small>Escolha primeiro um modelo de serviço para ver as bandas disponíveis.</small>}

            <div className="flash-client__plan-warning">
              <ShieldCheck size={18} />
              <div>
                <strong>Atenção antes de solicitar</strong>
                <span>A troca depende de estudo de viabilidade técnica. Os valores variam conforme a região e não são exibidos nesta etapa.</span>
              </div>
            </div>

            <button type="submit" className="flash-client__primary-button">
              Revisar solicitação <ChevronRight size={18} />
            </button>
          </form>
        )}

        {step === "confirm" && (
          <section className="flash-client__wifi-form">
            <h2>Confirme sua decisão</h2>
            <div className="flash-client__plan-summary">
              <span>Modelo de serviço</span>
              <strong>{selectedService?.label}</strong>
              <small>{selectedService?.description}</small>
              <span>Banda escolhida</span>
              <strong>{selectedBand}</strong>
            </div>
            <div className="flash-client__plan-warning is-prominent">
              <ShieldCheck size={18} />
              <div>
                <strong>Esta solicitação não garante a troca</strong>
                <span>A equipe ainda fará um estudo de viabilidade. Caso o plano não esteja disponível para o seu endereço, entraremos em contato. Os valores também variam conforme a região.</span>
              </div>
            </div>
            <button type="button" className="flash-client__primary-button" onClick={submitRequest} disabled={state.loading}>
              {state.loading ? "Enviando..." : "Confirmar e enviar solicitação"} <Check size={18} />
            </button>
            <button type="button" className="flash-client__plan-edit" onClick={editSelection}>
              Voltar e alterar escolha
            </button>
          </section>
        )}

        {step === "status" && request && (
          <section className="flash-client__wifi-status-card">
            <div className="flash-client__wifi-status-header">
              <div><span className="flash-client__eyebrow">ACOMPANHAMENTO</span><h2>Solicitação #{request.id}</h2></div>
              <strong>{selectedRequestStatus}</strong>
            </div>
            <div className="flash-client__plan-status-summary">
              <span>Solicitação de troca de plano</span>
              <strong>{PLAN_SERVICE_OPTIONS.find((service) => service.id === request.modeloServico)?.label || request.modeloServico}</strong>
              <small>{request.banda}</small>
            </div>
            <div className="flash-client__wifi-timeline">
              <div className="is-done"><span />Solicitação recebida</div>
              <div className={request.ixcOsId ? "is-done" : ""}><span />O.S. vinculada pela equipe</div>
              <div className={request.status === "em_execucao" || request.status === "concluida" ? "is-done" : ""}><span />Estudo e execução</div>
              <div className={request.status === "concluida" ? "is-done" : ""}><span />Solicitação concluída</div>
            </div>
            <div className="flash-client__plan-warning is-prominent">
              <ShieldCheck size={18} />
              <div>
                <strong>Importante</strong>
                <span>A conclusão depende da viabilidade técnica. Se houver qualquer impedimento, a equipe entrará em contato.</span>
              </div>
            </div>
            {["concluida", "cancelada"].includes(request.status) && (
              <button
                type="button"
                className="flash-client__plan-edit"
                onClick={() => {
                  setRequest(null);
                  setSelectedModel("");
                  setSelectedBand("");
                  setState({ loading: false, error: "", message: "" });
                  setStep("select");
                }}
              >
                Solicitar outra troca de plano
              </button>
            )}
          </section>
        )}
      </div>
    </main>
  );
}


function ContractSelectorScreen({ auth, onBack, onSelectContract }) {
  const contracts = Array.isArray(auth.contratos) ? auth.contratos : [];

  function contractStatus(contract) {
    if (contract.emAtraso) return "Em atraso";
    if (["a", "ativo", "at", "s"].includes(String(contract.statusInternet || contract.status || "").trim().toLowerCase())) {
      return "Ativo";
    }
    return "Contrato disponível";
  }

  return (
    <main className="flash-client flash-client--contracts">
      <header className="flash-client__topbar">
        <div className="flash-client__topbar-row">
          <button type="button" className="flash-client__profile-back" onClick={onBack}>
            <ArrowLeft size={17} strokeWidth={2.2} />
            Voltar
          </button>
          <FlashLogo className="flash-client__logo" />
        </div>
      </header>

      <div className="flash-client__contracts-content">
        <section className="flash-client__contracts-list">
          {contracts.length ? contracts.map((contract) => {
            const selected = String(contract.id) === String(auth.contratoId);
            const overdue = Boolean(contract.emAtraso);
            return (
              <button
                type="button"
                key={contract.id}
                className={"flash-client__contract-card" + (selected ? " is-selected" : "") + (overdue ? " is-overdue" : "")}
                onClick={() => {
                  onSelectContract(contract);
                  onBack();
                }}
              >
                <span className="flash-client__contract-card-icon"><Router size={20} /></span>
                <span className="flash-client__contract-card-main">
                  <strong>{contract.plano || "Plano não identificado"}</strong>
                  <small>Contrato {contract.id || "não identificado"}</small>
                  <em className={overdue ? "is-overdue" : ""}>{contractStatus(contract)}</em>
                </span>
                <span className="flash-client__contract-card-value">
                  <strong>{contract.valor ? formatCurrency(contract.valor) : "Valor não informado"}</strong>
                  <small>{overdue ? "Fatura em atraso" : "Valor mensal"}</small>
                </span>
                <ChevronRight size={18} />
              </button>
            );
          }) : (
            <div className="flash-client__contracts-empty">
              <Users size={24} />
              <strong>Nenhum contrato encontrado</strong>
              <span>Não encontramos outros contratos vinculados ao seu CPF/CNPJ.</span>
            </div>
          )}
        </section>

        <div className="flash-client__contracts-note">
          <ShieldCheck size={16} />
          <span>Você pode alternar entre os contratos a qualquer momento.</span>
        </div>
      </div>
    </main>
  );
}


function ChatScreen({ auth, onBack, onOpenInvoices }) {
  const [message, setMessage] = useState("");
  const [messages, setMessages] = useState([]);
  const [attachmentName, setAttachmentName] = useState("");
  const [conversationId, setConversationId] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [pixState, setPixState] = useState({ loading: false, copied: false, error: "" });
  const financeData = useMemo(() => selectInvoiceData(auth.faturas), [auth.faturas]);
  const highlightedInvoice = financeData.current || financeData.next;
  const invoiceIsOverdue = Boolean(highlightedInvoice && highlightedInvoice.days < 0);

  async function copyInvoicePix() {
    if (!highlightedInvoice?.id || !auth.clienteId) {
      onOpenInvoices();
      return;
    }

    setPixState({ loading: true, copied: false, error: "" });
    try {
      const response = await getInvoicePix(highlightedInvoice.id, auth.clienteId);
      const pixCode = response.codigoPix || "";
      if (!pixCode) throw new Error("O código Pix não foi retornado.");
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(pixCode);
      }
      setPixState({ loading: false, copied: true, error: "" });
    } catch (error) {
      setPixState({
        loading: false,
        copied: false,
        error: error.message || "Não foi possível copiar o Pix.",
      });
    }
  }

  async function submitMessage(event) {
    event.preventDefault();
    const nextMessage = message.trim();
    const attachmentText = attachmentName ? `Arquivo selecionado: ${attachmentName}` : "";
    const composedMessage = [nextMessage, attachmentText].filter(Boolean).join("\n");
    if (!composedMessage || isSending) return;

    const clientMessageId = `client-${Date.now()}`;
    setMessages((current) => [
      ...current,
      { id: clientMessageId, type: "client", text: composedMessage },
    ]);
    setMessage("");
    setAttachmentName("");
    setIsSending(true);

    try {
      if (!auth.clienteId) throw new Error("cliente_nao_identificado");
      const response = await sendCustomerChat(auth.clienteId, {
        message: composedMessage,
        contratoId: auth.contratoId || "",
        conversationId,
      });
      if (response.conversationId) setConversationId(response.conversationId);
      setMessages((current) => [
        ...current,
        {
          id: `assistant-${Date.now()}`,
          type: "assistant",
          text: response.resposta || "Não consegui concluir essa consulta automaticamente.",
        },
      ]);
    } catch (error) {
      setMessages((current) => [
        ...current,
        {
          id: `assistant-error-${Date.now()}`,
          type: "assistant",
          text: error.message === "chat_indisponivel"
            ? "O atendimento automático ainda está sendo configurado. Tente novamente em instantes ou fale com a central."
            : "Não consegui consultar essa informação agora. Você pode tentar novamente ou falar com um atendente.",
        },
      ]);
    } finally {
      setIsSending(false);
    }
  }

  return (
    <main className="flash-client flash-client--chat">
      <header className="flash-client__topbar flash-client__chat-topbar">
        <div className="flash-client__topbar-row">
          <button type="button" className="flash-client__chat-back" onClick={onBack}>
            <ArrowLeft size={15} strokeWidth={2.2} />
            Voltar
          </button>
          <FlashLogo className="flash-client__logo" />
        </div>
      </header>

      <div className="flash-client__chat-content">
        <section className="flash-client__chat-intro">
          <div className="flash-client__chat-intro-icon">
            <MessageCircle size={18} strokeWidth={2.2} />
          </div>
          <div>
            <h1>Atendimento</h1>
            <p>Converse com nosso time e tire suas dúvidas pelo app.</p>
          </div>
        </section>

        {highlightedInvoice && (
          <section className="flash-client__chat-invoice-section">
            <span className="flash-client__chat-eyebrow">PARA VOCÊ AGORA</span>
            <div className={"flash-client__chat-invoice-card" + (invoiceIsOverdue ? " is-overdue" : "")}>
              <div className="flash-client__chat-invoice-icon">
                <Receipt size={16} strokeWidth={2.2} />
              </div>
              <div className="flash-client__chat-invoice-info">
                <strong>{invoiceIsOverdue ? "Fatura vencida" : "Próxima fatura"}</strong>
                <small>
                  {formatCurrency(highlightedInvoice.amount)}
                  {" · "}
                  {invoiceIsOverdue
                    ? `venceu em ${formatInvoiceDate(highlightedInvoice.date)}`
                    : `vence em ${formatInvoiceDate(highlightedInvoice.date)}`}
                </small>
              </div>
              <button
                type="button"
                className="flash-client__chat-invoice-action"
                onClick={invoiceIsOverdue ? copyInvoicePix : onOpenInvoices}
                disabled={pixState.loading}
              >
                {pixState.loading ? "Gerando..." : pixState.copied ? "Pix copiado" : invoiceIsOverdue ? "Copiar Pix" : "Ver fatura"}
              </button>
              <ChevronRight size={15} strokeWidth={2.1} />
            </div>
            {pixState.error && <small className="flash-client__chat-invoice-error">{pixState.error}</small>}
          </section>
        )}

        <section className={"flash-client__chat-thread" + (messages.length ? " has-messages" : "")} aria-live="polite">
          {!messages.length ? (
            <div className="flash-client__chat-empty">
              <MessageSquare size={29} strokeWidth={1.8} />
              <p>Conte o que você precisa. Nosso assistente está pronto para ajudar.</p>
            </div>
          ) : (
            <div className="flash-client__chat-messages">
              {messages.map((item) => (
                <div className={"flash-client__chat-message is-" + item.type} key={item.id}>
                  {item.text}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <form className="flash-client__chat-composer" onSubmit={submitMessage}>
        <label className="flash-client__chat-attachment" aria-label="Anexar arquivo">
          <Camera size={17} strokeWidth={2} />
          <input
            type="file"
            accept="image/*,.pdf"
            onChange={(event) => setAttachmentName(event.target.files?.[0]?.name || "")}
          />
        </label>
        {attachmentName && <span className="flash-client__chat-attachment-name" title={attachmentName}>Anexo</span>}
        <input
          type="text"
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          placeholder="Escreva sua mensagem"
          aria-label="Escreva sua mensagem"
          autoComplete="off"
        />
        <button type="submit" className="flash-client__chat-send" aria-label="Enviar mensagem" disabled={isSending || (!message.trim() && !attachmentName)}>
          <Send size={17} strokeWidth={2.2} />
        </button>
      </form>
    </main>
  );
}

function HomeScreen({ auth, onLogout, onSelectContract }) {
  const [activeTab, setActiveTab] = useState("inicio");
  const [showAllInvoices, setShowAllInvoices] = useState(false);
  const [showConsumption, setShowConsumption] = useState(false);
  const [showSpeedTest, setShowSpeedTest] = useState(false);
  const [showProtocols, setShowProtocols] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showFiscalNotes, setShowFiscalNotes] = useState(false);
  const [showWifiChange, setShowWifiChange] = useState(false);
  const [showPlanChange, setShowPlanChange] = useState(false);
  const [showContracts, setShowContracts] = useState(false);
  const [showChat, setShowChat] = useState(false);
  const [returnToChatAfterInvoices, setReturnToChatAfterInvoices] = useState(false);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState("");
  const [paymentState, setPaymentState] = useState({ loading: "", kind: "", message: "", pixCode: "", qrCode: "" });
  const displayName = (auth.name || "Cliente").trim().toUpperCase();
  const invoiceData = useMemo(() => selectInvoiceData(auth.faturas), [auth.faturas]);
  const invoiceCards = useMemo(() => {
    const cards = [invoiceData.current, invoiceData.next].filter(Boolean);
    return cards.filter((invoice, index) => (
      cards.findIndex((item) => invoiceKey(item) === invoiceKey(invoice)) === index
    ));
  }, [invoiceData]);

  const selectedInvoice = useMemo(() => {
    if (!selectedInvoiceId) return invoiceData.current;
    return invoiceCards.find((invoice) => invoiceKey(invoice) === selectedInvoiceId) || invoiceData.current;
  }, [invoiceCards, invoiceData.current, selectedInvoiceId]);

  useEffect(() => {
    const fallbackKey = invoiceKey(invoiceData.current);
    setSelectedInvoiceId((previous) => (
      previous && invoiceCards.some((invoice) => invoiceKey(invoice) === previous)
        ? previous
        : fallbackKey
    ));
    setPaymentState({ loading: "", kind: "", message: "", pixCode: "", qrCode: "" });
  }, [invoiceCards, invoiceData.current]);

  function resetPaymentState() {
    setPaymentState({ loading: "", kind: "", message: "", pixCode: "", qrCode: "" });
  }

  function openInvoice(invoice) {
    if (!invoice) return;
    setSelectedInvoiceId(invoiceKey(invoice));
    resetPaymentState();
  }

  function showPaymentError(message) {
    setPaymentState({ loading: "", kind: "error", message, pixCode: "", qrCode: "" });
  }

  async function handlePixPayment() {
    const invoice = selectedInvoice;
    if (!invoice?.id) {
      showPaymentError("Nenhuma fatura disponível para pagamento.");
      return;
    }

    setPaymentState({ loading: "pix", kind: "", message: "", pixCode: "", qrCode: "" });
    try {
      const response = await getInvoicePix(invoice.id, auth.clienteId);
      const pixCode = response.codigoPix || "";
      let qrCode = response.qrCode || "";
      if (!qrCode && pixCode) {
        qrCode = await QRCode.toDataURL(pixCode, {
          width: 220,
          margin: 1,
          errorCorrectionLevel: "M",
        });
      }
      if (pixCode && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(pixCode).catch(() => {});
      }
      setPaymentState({
        loading: "",
        kind: "pix",
        message: pixCode ? "Código Pix gerado e copiado." : "Pix gerado.",
        pixCode,
        qrCode,
      });
    } catch (error) {
      showPaymentError(error.message || "Não foi possível gerar o Pix.");
    }
  }

  async function handleBoletoPayment() {
    const invoice = selectedInvoice;
    if (!invoice?.id) {
      showPaymentError("Nenhuma fatura disponível para pagamento.");
      return;
    }

    const popup = window.open("about:blank", "_blank");
    setPaymentState({ loading: "boleto", kind: "", message: "", pixCode: "", qrCode: "" });
    try {
      const response = await getInvoiceBoleto(invoice.id, auth.clienteId);
      if (response.pdfUrl) {
        if (popup) popup.location.href = response.pdfUrl;
        else window.open(response.pdfUrl, "_blank", "noopener,noreferrer");
      } else if (response.pdfBase64) {
        const rawBase64 = response.pdfBase64.replace(/^data:application\/pdf;base64,/i, "");
        const binary = window.atob(rawBase64);
        const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
        const pdfUrl = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
        if (popup) popup.location.href = pdfUrl;
        else {
          const link = document.createElement("a");
          link.href = pdfUrl;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.click();
        }
        window.setTimeout(() => URL.revokeObjectURL(pdfUrl), 60000);
      } else {
        throw new Error("Não foi possível abrir o boleto.");
      }
      setPaymentState({ loading: "", kind: "", message: "", pixCode: "", qrCode: "" });
    } catch (error) {
      popup?.close();
      showPaymentError(error.message || "Não foi possível gerar o boleto.");
    }
  }

  function renderInvoiceCard(invoice) {
    const isExpanded = invoiceKey(invoice) === invoiceKey(selectedInvoice);
    const isOverdue = invoice.days < 0;

    return (
      <article className={"flash-client__invoice-accordion" + (isExpanded ? " is-open" : "")} key={invoiceKey(invoice)}>
        <button
          type="button"
          className="flash-client__invoice-summary"
          onClick={() => openInvoice(invoice)}
          aria-expanded={isExpanded}
        >
          <span>
            <strong>Fatura de {formatInvoiceMonth(invoice.date)}</strong>
            <small>{invoiceDueLabel(invoice)}</small>
          </span>
          <strong>
            {formatCurrency(invoice.amount)}
            <ChevronDown className="flash-client__invoice-chevron" size={16} strokeWidth={2.4} />
          </strong>
        </button>

        <div className="flash-client__invoice-panel" aria-hidden={!isExpanded}>
          <div className={"flash-client__bill-warning" + (isOverdue ? " is-overdue" : "")}>
            <div>
              <span>{invoiceDueLabel(invoice)}</span>
              <strong>{formatCurrency(invoice.amount)}</strong>
              <small>Vencimento em {formatInvoiceDate(invoice.date)}</small>
            </div>
            <div className="flash-client__bill-actions">
              <button type="button" onClick={handlePixPayment} disabled={Boolean(paymentState.loading)}>
                <PixGlyph /> {paymentState.loading === "pix" ? "Gerando..." : "Pix"}
              </button>
              <button type="button" onClick={handleBoletoPayment} disabled={Boolean(paymentState.loading)}>
                <BarcodeGlyph /> {paymentState.loading === "boleto" ? "Gerando..." : "Boleto"}
              </button>
            </div>
            {paymentState.kind === "pix" && (
              <div className="flash-client__pix-panel">
                <strong>Pix copia e cola</strong>
                {paymentState.qrCode && (
                  <img
                    src={paymentState.qrCode.startsWith("data:image") || paymentState.qrCode.startsWith("http") ? paymentState.qrCode : `data:image/png;base64,${paymentState.qrCode}`}
                    alt="QR Code Pix"
                  />
                )}
                {paymentState.pixCode && <textarea readOnly value={paymentState.pixCode} aria-label="Código Pix copia e cola" />}
                {paymentState.pixCode && <button type="button" onClick={() => navigator.clipboard?.writeText(paymentState.pixCode)}>Copiar código Pix</button>}
              </div>
            )}
            {paymentState.message && paymentState.kind !== "pix" && (
              <small className={"flash-client__payment-feedback " + (paymentState.kind === "error" ? "is-error" : "")}>{paymentState.message}</small>
            )}
          </div>
        </div>
      </article>
    );
  }

  const quickActions = useMemo(() => [
    { label: "Alterar Rede Wi-Fi", icon: Wifi, tone: "green" },
    { label: "Extrato de Consumo", icon: RadioTower, tone: "green" },
    { label: "Trocar Plano", icon: RefreshCw, tone: "green" },
    { label: "Protocolos de Atendimento", icon: ClipboardList, tone: "green" },
    { label: "Teste de Velocidade", icon: Gauge, tone: "green" },
  ], []);

  function openContracts() {
    setShowChat(false);
    setShowContracts(true);
    setShowPlanChange(false);
    setShowWifiChange(false);
    setShowProfile(false);
    setShowFiscalNotes(false);
    setActiveTab("Meus contratos");
  }

  function openPlanChange() {
    setShowChat(false);
    setShowContracts(false);
    setShowAllInvoices(false);
    setShowConsumption(false);
    setShowSpeedTest(false);
    setShowProtocols(false);
    setShowProfile(false);
    setShowFiscalNotes(false);
    setShowWifiChange(false);
    setShowPlanChange(true);
    setActiveTab("Trocar Plano");
  }

  function openWifiChange() {
    setShowChat(false);
    setShowAllInvoices(false);
    setShowConsumption(false);
    setShowSpeedTest(false);
    setShowProtocols(false);
    setShowProfile(false);
    setShowFiscalNotes(false);
    setShowWifiChange(true);
    setActiveTab("Alterar Rede Wi-Fi");
  }

  function openAllInvoices(returnToChat = false) {
    setReturnToChatAfterInvoices(returnToChat);
    setShowChat(false);
    setShowContracts(false);
    setShowPlanChange(false);
    setShowWifiChange(false);
    setShowConsumption(false);
    setShowSpeedTest(false);
    setShowProtocols(false);
    setShowProfile(false);
    setShowFiscalNotes(false);
    setActiveTab("faturas");
    setShowAllInvoices(true);
  }

  function openConsumption() {
    setShowChat(false);
    setShowWifiChange(false);
    setShowAllInvoices(false);
    setShowSpeedTest(false);
    setShowConsumption(true);
    setActiveTab("Extrato de Consumo");
  }

  function openSpeedTest() {
    setShowChat(false);
    setShowWifiChange(false);
    setShowAllInvoices(false);
    setShowConsumption(false);
    setShowProtocols(false);
    setShowSpeedTest(true);
    setActiveTab("Teste de Velocidade");
  }

  function openProtocols() {
    setShowChat(false);
    setShowWifiChange(false);
    setShowAllInvoices(false);
    setShowConsumption(false);
    setShowSpeedTest(false);
    setShowProfile(false);
    setShowProtocols(true);
    setActiveTab("Protocolos de Atendimento");
  }

  function openProfile() {
    setShowChat(false);
    setShowWifiChange(false);
    setShowAllInvoices(false);
    setShowConsumption(false);
    setShowSpeedTest(false);
    setShowProtocols(false);
    setShowProfile(true);
  }

  function openFiscalNotes() {
    setShowChat(false);
    setShowWifiChange(false);
    setShowAllInvoices(false);
    setShowConsumption(false);
    setShowSpeedTest(false);
    setShowProtocols(false);
    setShowProfile(false);
    setShowFiscalNotes(true);
  }

  function openChat() {
    setShowContracts(false);
    setShowPlanChange(false);
    setShowWifiChange(false);
    setShowAllInvoices(false);
    setShowConsumption(false);
    setShowSpeedTest(false);
    setShowProtocols(false);
    setShowProfile(false);
    setShowFiscalNotes(false);
    setShowChat(true);
    setActiveTab("atendimento");
  }

  if (showChat) {
    return (
      <ChatScreen
        auth={auth}
        onBack={() => {
          setShowChat(false);
          setActiveTab("inicio");
        }}
        onOpenInvoices={() => openAllInvoices(true)}
      />
    );
  }

  if (showContracts) {
    return (
      <ContractSelectorScreen
        auth={auth}
        onBack={() => {
          setShowContracts(false);
          setActiveTab("inicio");
        }}
        onSelectContract={onSelectContract}
      />
    );
  }

  if (showPlanChange) {
    return (
      <PlanChangeScreen
        auth={auth}
        onBack={() => {
          setShowPlanChange(false);
          setActiveTab("inicio");
        }}
      />
    );
  }

  if (showWifiChange) {
    return (
      <WifiChangeScreen
        auth={auth}
        onBack={() => {
          setShowWifiChange(false);
          setActiveTab("inicio");
        }}
      />
    );
  }

  if (showAllInvoices) {
    return (
      <AllInvoicesScreen
        auth={auth}
        onLogout={onLogout}
        onOpenChat={openChat}
        onBack={() => {
          setShowAllInvoices(false);
          if (returnToChatAfterInvoices) {
            setReturnToChatAfterInvoices(false);
            setShowChat(true);
            setActiveTab("atendimento");
          } else {
            setActiveTab("inicio");
          }
        }}
      />
    );
  }

  if (showConsumption) {
    return (
      <ConsumptionScreen
        auth={auth}
        onLogout={onLogout}
        onOpenChat={openChat}
        onBack={() => { setShowConsumption(false); setActiveTab("inicio"); }}
        onOpenInvoices={openAllInvoices}
      />
    );
  }

  if (showSpeedTest) {
    return (
      <SpeedTestScreen
        auth={auth}
        onLogout={onLogout}
        onOpenChat={openChat}
        onBack={() => { setShowSpeedTest(false); setActiveTab("inicio"); }}
        onOpenInvoices={openAllInvoices}
      />
    );
  }

  if (showProtocols) {
    return (
      <ProtocolsScreen
        auth={auth}
        onLogout={onLogout}
        onOpenChat={openChat}
        onBack={() => { setShowProtocols(false); setActiveTab("inicio"); }}
        onOpenInvoices={openAllInvoices}
      />
    );
  }

  if (showFiscalNotes) {
    return (
      <FiscalNotesScreen
        auth={auth}
        onBack={() => {
          setShowFiscalNotes(false);
          setShowProfile(true);
        }}
      />
    );
  }

  if (showProfile) {
    return <ProfileScreen auth={auth} onLogout={onLogout} onBack={() => setShowProfile(false)} onOpenFiscalNotes={openFiscalNotes} onOpenContracts={openContracts} />;
  }

  return (
    <main className="flash-client">
      <header className="flash-client__topbar">
        <div className="flash-client__topbar-row">
          <FlashLogo className="flash-client__logo" />
          <div className="flash-client__profile">
            <button type="button" className="flash-client__profile-name" aria-label="Abrir meus contratos" onClick={openContracts}>
              <span>{displayName}</span>
              <ChevronDown size={18} strokeWidth={2.8} />
            </button>
            <button type="button" className="flash-client__avatar" aria-label="Abrir meu perfil" onClick={openProfile}><ProfileAvatar /></button>
          </div>
        </div>
      </header>

      <div className="flash-client__content">
        <OfferBanner />

        <section className="flash-client__plan-card">
          <div className="flash-client__section-title">
            <span>SEU PLANO</span>
            <button type="button" onClick={openPlanChange}><RefreshCw size={14} strokeWidth={2.4} /> Trocar</button>
          </div>
          <div className="flash-client__plan-main">
            <div className="flash-client__plan-icon"><Router size={20} strokeWidth={2.2} /></div>
            <div><strong>{auth.plan || "Plano não identificado"}</strong><small>{auth.address || "Endereço não cadastrado"}</small></div>
            <ChevronRight size={18} />
          </div>
        </section>

        <section className="flash-client__bill-card">
          <div className="flash-client__section-title"><span>Faturas</span><small>Fatura do financeiro</small></div>
          <div className="flash-client__invoice-list">
            {invoiceCards.map(renderInvoiceCard)}
          </div>
          <button className="flash-client__link-button" type="button" onClick={() => setShowAllInvoices(true)}>
            Ver mais faturas <ChevronRight size={15} />
          </button>
        </section>

        <section className="flash-client__quick-section">
          <h2>Ações rápidas</h2>
          <div className="flash-client__quick-grid">
            {quickActions.map(({ label, icon: Icon, tone }) => (
              <button className="flash-client__quick-action" type="button" key={label} onClick={() => label === "Alterar Rede Wi-Fi" ? openWifiChange() : label === "Trocar Plano" ? openPlanChange() : label === "Extrato de Consumo" ? openConsumption() : label === "Teste de Velocidade" ? openSpeedTest() : label === "Protocolos de Atendimento" ? openProtocols() : setActiveTab(label)}>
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
            <button type="button" className="flash-client__support-item" onClick={openChat}>
              <MessageCircle size={24} strokeWidth={1.8} />
              <span><strong>Chat no app</strong><small>Assistente virtual e atendentes</small></span>
              <ChevronRight size={21} strokeWidth={1.7} />
            </button>
            <button
              type="button"
              className="flash-client__support-item"
              onClick={() => { window.location.href = "tel:+5517997592615"; }}
              aria-label="Ligar para a central de atendimento"
            >
              <Phone size={24} strokeWidth={1.8} />
              <span><strong>17 99759-2615</strong><small>Central de atendimento</small></span>
              <ChevronRight size={21} strokeWidth={1.7} />
            </button>
            <button
              type="button"
              className="flash-client__support-item"
              onClick={() => window.open("https://www.google.com/maps/search/?api=1&query=Av.%20Antonio%20Frederico%20Ozanan%2C%2065%20-%20Jardim%20dos%20Coqueiros%2C%20Barretos%20-%20SP%2C%2014781-199", "_blank", "noopener,noreferrer")}
              aria-label="Abrir localização da Flash no Google Maps"
            >
              <MapPin size={24} strokeWidth={1.8} />
              <span><strong>Barretos</strong><small>Av. Antonio Frederico Ozanan, 65 - Jardim dos Coqueiros, Barretos - SP, 14781-199</small></span>
              <ChevronRight size={21} strokeWidth={1.7} />
            </button>
          </div>
        </section>
      </div>

      <div className="flash-client__floating-nav" aria-label="Navegação principal">
        <button type="button" className={activeTab === "inicio" ? "is-active" : ""} onClick={() => setActiveTab("inicio")} aria-label="Início"><Home size={22} /></button>
        <button type="button" className={activeTab === "faturas" ? "is-active" : ""} onClick={openAllInvoices} aria-label="Faturas"><Receipt size={22} /></button>
        <button type="button" className={activeTab === "atendimento" ? "is-active" : ""} onClick={openChat} aria-label="Atendimento"><MessageCircle size={22} /></button>
      </div>

      <nav className="flash-client__bottom-nav flash-client__bottom-nav--hidden" aria-label="Navegação principal">
        <button type="button" className={activeTab === "inicio" ? "is-active" : ""} onClick={() => setActiveTab("inicio")}><Home size={19} /><span>Início</span></button>
        <button type="button" className={activeTab === "faturas" ? "is-active" : ""} onClick={openAllInvoices}><CreditCard size={19} /><span>Faturas</span></button>
        <button type="button" className={activeTab === "atendimento" ? "is-active" : ""} onClick={openChat}><MessageCircle size={19} /><span>Atendimento</span></button>
        <button type="button" className={activeTab === "mais" ? "is-active" : ""} onClick={() => setActiveTab("mais")}><MoreHorizontal size={19} /><span>Mais</span></button>
      </nav>
    </main>
  );
}

export default function ClientApp() {
  const [auth, setAuth] = useState(null);
  const [screen, setScreen] = useState("loading");

  useEffect(() => {
    let stored = null;

    try {
      stored = JSON.parse(window.localStorage.getItem(AUTH_STORAGE_KEY) || "null");
    } catch {
      stored = null;
    }

    // Mantém a sessão salva mesmo quando a estrutura dos dados evolui.
    // A atualização do cadastro acontece em segundo plano depois da entrada.
    if (stored?.firstAccessCompleted && stored?.clienteId) {
      const restoredAuth = {
        ...stored,
        customerDataVersion: 7,
      };

      setAuth(restoredAuth);
      setScreen("home");

      try {
        window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(restoredAuth));
      } catch {
        // A sessão continua ativa enquanto o armazenamento estiver indisponível.
      }

      if (restoredAuth.cpf) {
        getCustomerByCpf(restoredAuth.cpf)
          .then((response) => {
            const refreshedAuth = {
              ...restoredAuth,
              name: response.cliente?.nome || restoredAuth.name || "Cliente",
              email: response.cliente?.email || restoredAuth.email || "",
              telefone: response.cliente?.telefone || response.cliente?.whatsapp || restoredAuth.telefone || "",
              plan: response.plano || restoredAuth.plan || "Plano não identificado",
              address: response.cliente?.endereco || restoredAuth.address || "Endereço não cadastrado",
              faturas: Array.isArray(response.faturas) ? response.faturas : restoredAuth.faturas || [],
              contratos: Array.isArray(response.contratos) ? response.contratos : restoredAuth.contratos || [],
              customerDataVersion: 7,
              clienteId: response.cliente?.id || restoredAuth.clienteId,
              contratoId: response.contratoId || restoredAuth.contratoId
            };
            setAuth(refreshedAuth);
            window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(refreshedAuth));
          })
          .catch(() => {
            // Mantém a sessão local quando a atualização estiver temporariamente indisponível.
          });
      }

      return;
    }

    setScreen("login");
  }, []);

  function authenticated(nextAuth, firstAccess) {
    setAuth(nextAuth);
    setScreen(firstAccess ? "tutorial" : "home");
  }

  function selectContract(contract) {
    if (!contract) return;
    const nextAuth = {
      ...(auth || {}),
      plan: contract.plano || auth?.plan || "Plano não identificado",
      faturas: Array.isArray(contract.faturas) ? contract.faturas : auth?.faturas || [],
      contratoId: contract.id || auth?.contratoId || null,
    };
    setAuth(nextAuth);
    try {
      window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(nextAuth));
    } catch {
      // Mantém a seleção ativa mesmo quando o armazenamento local estiver indisponível.
    }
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
  return <HomeScreen auth={auth || { name: "Cliente" }} onLogout={logout} onSelectContract={selectContract} />;
}
