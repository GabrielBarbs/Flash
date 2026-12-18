import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ClipboardCheck,
  LoaderCircle,
  RefreshCw,
  Search,
  ShieldCheck,
  Smartphone,
  Wifi,
  XCircle,
} from "lucide-react";
import { getSmartOLTOnus } from "./api";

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

export default function TechnicianPage({ onNavigate }) {
  const [mode, setMode] = useState("consulta");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(null);
  const [state, setState] = useState({ loading: true, error: "", onus: [], collectedAt: "" });

  async function loadOnus(nextQuery = query) {
    setState((current) => ({ ...current, loading: true, error: "" }));
    try {
      const data = await getSmartOLTOnus(nextQuery);
      setState({
        loading: false,
        error: "",
        onus: data.onus || [],
        collectedAt: data.collectedAt || new Date().toISOString(),
      });
    } catch (error) {
      setState((current) => ({
        ...current,
        loading: false,
        error: error.message || "Não foi possível consultar a SmartOLT.",
      }));
    }
  }

  useEffect(() => {
    loadOnus("");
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
            <span>Consultas e validações em campo</span>
          </div>
        </div>
        <span className="technician-readonly"><ShieldCheck size={14} /> Somente leitura</span>
      </header>

      <main className="technician-content">
        <section className="technician-hero">
          <div>
            <span className="panel-kicker">Fase 1 • consulta segura</span>
            <h1>Ferramentas do técnico</h1>
            <p>Consulte uma ONU e faça uma validação preliminar antes de avançar para a ordem de instalação.</p>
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
          <button type="button" className="is-disabled" disabled title="Será liberado na próxima fase">
            <Wifi size={16} /> Ordem de instalação
          </button>
        </nav>

        <section className="technician-panel">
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
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Serial, nome do cliente ou identificador"
              aria-label="Buscar ONU"
            />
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
                <div className="technician-empty">
                  <Search size={22} />
                  <span>Nenhuma ONU encontrada para essa busca.</span>
                </div>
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
                    Esta é uma pré-validação somente leitura. A liberação da instalação e o registro da ordem serão implementados na próxima fase.
                  </div>
                  <button type="button" className="technician-action technician-action--secondary" onClick={() => setMode("consulta")}>
                    Escolher outra ONU
                  </button>
                </>
              )}
            </div>
          )}

          <footer className="technician-footer">
            <span>{state.onus.length} ONU(s) carregada(s)</span>
            {state.collectedAt && <span>Atualizado em {new Date(state.collectedAt).toLocaleString("pt-BR")}</span>}
          </footer>
        </section>
      </main>
    </div>
  );
}
