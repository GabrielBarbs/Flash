import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Eye,
  EyeOff,
  ImagePlus,
  MapPin,
  RefreshCw,
  Wifi,
  Save,
  Search,
  UserCheck,
} from "lucide-react";
import {
  assignTechnicalOrder,
  finishTechnicalOrder,
  getMyTechnicalOrders,
  getOpenTechnicalOrders,
  getOrderSignalValidation,
  getTechnicalExecution,
  getTechnicalProfilesForAssignment,
  saveTechnicalStage,
  startTechnicalOrder,
} from "./api";

const FALLBACK_STAGES = [
  { id: 1, slug: "patrimonio", title: "Patrimônio do equipamento", fieldLabel: "Patrimônio do equipamento", requiresText: true },
  { id: 2, slug: "local_equipamento", title: "Local de instalação do equipamento", fieldLabel: "", requiresText: false },
  { id: 3, slug: "sinal_cliente", title: "Sinal do cliente", fieldLabel: "Sinal do cliente", requiresText: true },
  { id: 4, slug: "frente_casa", title: "Frente da casa do cliente", fieldLabel: "", requiresText: false },
  { id: 5, slug: "foto_cto", title: "Foto da CTO", fieldLabel: "CTO", requiresText: true },
  { id: 6, slug: "sinal_cto", title: "Sinal da CTO", fieldLabel: "Sinal da CTO", requiresText: true },
  { id: 7, slug: "teste_velocidade", title: "Teste de velocidade", fieldLabel: "Resultado do teste", requiresText: true },
  { id: 8, slug: "tecnico_epi", title: "Técnico com EPI", fieldLabel: "", requiresText: false },
  { id: 9, slug: "auxiliar_epi", title: "Auxiliar com EPI", fieldLabel: "", requiresText: false },
  { id: 10, slug: "lacre_localizacao", title: "Lacre de localização", fieldLabel: "Lacre / localização", requiresText: true },
  { id: 11, slug: "wifi_roteador", title: "Wi-Fi e foto traseira do roteador", fieldLabel: "", requiresText: false, fields: ["wifiNome", "wifiSenha"] },
];

function isFiberInstallation(order) {
  const value = String(order.tipo || "") + " " + String(order.mensagem || "");
  return value.toLowerCase().includes("instala") && value.toLowerCase().includes("fibra");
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
  return String(id) + " - " + name;
}

function matchesOrder(order, query) {
  const normalized = normalizeSearch(query);
  if (!normalized) return true;
  return [order.ixcOsId, order.clienteId, order.clienteNome]
    .some((value) => normalizeSearch(value).includes(normalized));
}

function OrderSearch({ value, onChange }) {
  return (
    <label className="technical-orders-search">
      <Search size={16} />
      <input value={value} onChange={(event) => onChange(event.target.value)} placeholder="Pesquisar por O.S., ID do cliente ou nome" aria-label="Pesquisar ordens" />
      {value && <button type="button" onClick={() => onChange("")} aria-label="Limpar pesquisa">×</button>}
    </label>
  );
}

function OrderTypeFilter({ value, onChange }) {
  return (
    <div className="technical-order-filters" role="group" aria-label="Filtrar ordens">
      {[
        ["todas", "Todas"],
        ["fibra", "Instalação fibra"],
        ["outras", "Outras O.S."],
      ].map(([key, label]) => (
        <button
          type="button"
          key={key}
          className={value === key ? "is-active" : ""}
          onClick={() => onChange(key)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function compressPhoto(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Não foi possível ler a foto."));
    reader.onload = () => {
      const source = String(reader.result || "");
      const image = new Image();
      image.onerror = () => resolve({ dataUrl: source, name: file.name, mime: file.type || "image/jpeg" });
      image.onload = () => {
        const maxSide = 1440;
        const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        const context = canvas.getContext("2d");
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve({
          dataUrl: canvas.toDataURL("image/jpeg", 0.78),
          name: file.name.replace(/\.[^/.]+$/, "") + ".jpg",
          mime: "image/jpeg",
        });
      };
      image.src = source;
    };
    reader.readAsDataURL(file);
  });
}

function WorkOrderCard({ order, onStart, starting }) {
  const fiber = isFiberInstallation(order);
  const inProgress = order.execucaoStatus === "em_execucao";

  return (
    <article className="technical-order-card">
      <div className="technical-order-card__heading">
        <div>
          <span className="panel-kicker">O.S. #{order.ixcOsId}</span>
          <h3>{clientLabel(order)}</h3>
        </div>
        <span className={"technical-order-badge " + (fiber ? "is-fiber" : "")}>
          {fiber ? "Instalação fibra" : "O.S. técnica"}
        </span>
      </div>
      <div className="technical-order-meta">
        <span><strong>Tipo:</strong> {order.tipo || "Não informado"}</span>
        <span><strong>Endereço:</strong> {order.endereco || "Não informado"}</span>
        <span><strong>Agenda:</strong> {order.dataAgenda || "Sem agenda"}</span>
      </div>
      {order.mensagem && <p className="technical-order-description">{order.mensagem}</p>}
      {fiber && (
        <div className="technical-order-execution">
          <div>
            <strong>{inProgress ? "Instalação em andamento" : "Instalação pronta para iniciar"}</strong>
            <small>{inProgress ? "Etapa " + (order.execucaoEtapa || 1) + " de 11" : "Fotos e informações serão preenchidas pelo celular."}</small>
          </div>
          <button type="button" className="technical-action" onClick={() => onStart(order)} disabled={starting}>
            {starting ? "Abrindo..." : inProgress ? "Continuar O.S." : "Iniciar O.S."}
          </button>
        </div>
      )}
    </article>
  );
}

function InstallationWorkflow({ order, onBack, onFinished }) {
  const [state, setState] = useState({ loading: true, saving: false, error: "", etapas: FALLBACK_STAGES, ordem: order });
  const [current, setCurrent] = useState(0);
  const [photo, setPhoto] = useState({ dataUrl: "", name: "", mime: "" });
  const [value, setValue] = useState("");
  const [wifiFields, setWifiFields] = useState({ wifiNome: "", wifiSenha: "" });
  const [showWifiPassword, setShowWifiPassword] = useState(false);

  async function load() {
    setState((old) => ({ ...old, loading: true, error: "" }));
    try {
      const data = await getTechnicalExecution(order.ixcOsId);
      const etapas = data.etapas?.length ? data.etapas : FALLBACK_STAGES;
      setState({ loading: false, saving: false, error: "", etapas, ordem: data.ordem || order });
      const next = Math.min(Math.max(Number(data.ordem?.execucaoEtapa || 1) - 1, 0), etapas.length - 1);
      setCurrent(next);
    } catch (error) {
      setState((old) => ({ ...old, loading: false, error: error.message }));
    }
  }

  useEffect(() => {
    load();
  }, []);

  const stage = state.etapas[current] || FALLBACK_STAGES[current];

  useEffect(() => {
    setPhoto({ dataUrl: stage?.fotoBase64 || "", name: stage?.fotoNome || "", mime: stage?.fotoMime || "" });
    setValue(stage?.valor || "");
    setWifiFields({
      wifiNome: stage?.dados?.wifiNome || "",
      wifiSenha: stage?.dados?.wifiSenha || "",
    });
    setShowWifiPassword(false);
  }, [current, state.etapas]);

  async function handlePhoto(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      setPhoto(await compressPhoto(file));
      setState((old) => ({ ...old, error: "" }));
    } catch (error) {
      setState((old) => ({ ...old, error: error.message }));
    } finally {
      event.target.value = "";
    }
  }

  async function saveStage() {
    if (!photo.dataUrl) {
      setState((old) => ({ ...old, error: "Adicione a foto desta etapa para continuar." }));
      return false;
    }
    if (stage.id === 11 && (!wifiFields.wifiNome.trim() || !wifiFields.wifiSenha.trim())) {
      setState((old) => ({ ...old, error: "Informe o nome e a senha do Wi-Fi antes de continuar." }));
      return false;
    }
    setState((old) => ({ ...old, saving: true, error: "" }));
    try {
      const data = await saveTechnicalStage(order.ixcOsId, stage.id, {
        fotoBase64: photo.dataUrl,
        fotoNome: photo.name || "etapa-" + stage.id + ".jpg",
        fotoMime: photo.mime || "image/jpeg",
        valor: value,
        dados: stage.id === 11 ? wifiFields : {},
      });
      setState((old) => ({
        ...old,
        saving: false,
        etapas: old.etapas.map((item) => item.id === stage.id ? { ...item, ...data.etapa, fotoBase64: photo.dataUrl, valor: value, dados: stage.id === 11 ? wifiFields : (data.etapa?.dados || {}), concluida: true } : item),
        ordem: data.ordem || old.ordem,
        error: "",
      }));
      return true;
    } catch (error) {
      setState((old) => ({ ...old, saving: false, error: error.message }));
      return false;
    }
  }

  async function nextStage() {
    const saved = await saveStage();
    if (saved && current < state.etapas.length - 1) setCurrent((old) => old + 1);
  }

  async function finish() {
    const saved = await saveStage();
    if (!saved) return;
    const incomplete = state.etapas.filter((item, index) => index !== current && !item.concluida);
    if (incomplete.length) {
      setState((old) => ({ ...old, error: "Ainda faltam as etapas: " + incomplete.map((item) => item.id).join(", ") + "." }));
      return;
    }
    try {
      setState((old) => ({ ...old, saving: true, error: "" }));
      await finishTechnicalOrder(order.ixcOsId);
      onFinished();
    } catch (error) {
      setState((old) => ({ ...old, saving: false, error: error.message }));
    }
  }

  return (
    <section className="installation-workflow">
      <header className="installation-workflow__header">
        <button type="button" className="installation-back" onClick={onBack}><ChevronLeft size={18} /> Voltar</button>
        <div>
          <span className="panel-kicker">Instalação de fibra • O.S. #{order.ixcOsId}</span>
          <h1>{clientLabel(order)}</h1>
          <small>{order.endereco || "Endereço não informado"}</small>
        </div>
      </header>
      {state.loading ? <div className="center-state"><span>Carregando formulário...</span></div> : (
        <>
          <div className="installation-progress">
            <div className="installation-progress__top"><strong>Etapa {current + 1} de {state.etapas.length}</strong><span>{state.etapas.filter((item) => item.concluida).length}/{state.etapas.length} concluídas</span></div>
            <div className="installation-progress__bar"><span style={{ width: (((current + 1) / state.etapas.length) * 100) + "%" }} /></div>
            <div className="installation-stepper">
              {state.etapas.map((item, index) => <button type="button" key={item.id} className={(index === current ? "is-current " : "") + (item.concluida ? "is-done" : "")} onClick={() => item.concluida || index <= current ? setCurrent(index) : null} aria-label={item.title}><span>{item.concluida ? <CheckCircle2 size={15} /> : item.id}</span></button>)}
            </div>
          </div>
          <div className="installation-stage-card">
            <div className="installation-stage-card__title"><span>Etapa {stage.id}</span><h2>{stage.title}</h2><p>Fotografe com boa iluminação e mantenha o equipamento centralizado.</p></div>
            <div className="installation-photo-box">
              {photo.dataUrl ? <img src={photo.dataUrl} alt={"Registro: " + stage.title} /> : <><Camera size={34} /><strong>Adicionar registro fotográfico</strong><small>Escolha uma das opções abaixo</small></>}
              <div className="installation-photo-actions">
                <label className="installation-photo-action installation-photo-action--primary">
                  <Camera size={17} /> Tirar foto
                  <input type="file" accept="image/*" capture="environment" onChange={handlePhoto} />
                </label>
                <label className="installation-photo-action">
                  <ImagePlus size={17} /> Galeria
                  <input type="file" accept="image/*" onChange={handlePhoto} />
                </label>
              </div>
            </div>
            {stage.id === 11 && (
              <div className="installation-wifi-fields">
                <label>
                  <span>Nome da rede Wi-Fi</span>
                  <input
                    value={wifiFields.wifiNome}
                    onChange={(event) => setWifiFields((old) => ({ ...old, wifiNome: event.target.value }))}
                    placeholder="Ex.: FLASH_CLIENTE"
                    autoComplete="off"
                  />
                </label>
                <label>
                  <span>Senha do Wi-Fi</span>
                  <div className="installation-password-field">
                    <input
                      type={showWifiPassword ? "text" : "password"}
                      value={wifiFields.wifiSenha}
                      onChange={(event) => setWifiFields((old) => ({ ...old, wifiSenha: event.target.value }))}
                      placeholder="Digite a senha configurada"
                      autoComplete="off"
                    />
                    <button type="button" onClick={() => setShowWifiPassword((old) => !old)}>
                      {showWifiPassword ? "Ocultar" : "Mostrar"}
                    </button>
                  </div>
                </label>
              </div>
            )}
            {stage.requiresText && (
              <label className="installation-value-field">
                <span>{stage.fieldLabel}</span>
                <input value={value} onChange={(event) => setValue(event.target.value)} placeholder="Digite a informação desta etapa" />
              </label>
            )}
            {state.error && <div className="error-banner"><CircleAlert size={17} />{state.error}</div>}
            <div className="installation-stage-actions">
              <button type="button" className="installation-secondary" onClick={() => setCurrent((old) => Math.max(0, old - 1))} disabled={current === 0 || state.saving}><ChevronLeft size={17} /> Anterior</button>
              {current < state.etapas.length - 1 ? <button type="button" className="installation-primary" onClick={nextStage} disabled={state.saving}><Save size={17} /> {state.saving ? "Salvando..." : "Salvar e próxima"}<ChevronRight size={17} /></button> : <button type="button" className="installation-primary" onClick={finish} disabled={state.saving}><CheckCircle2 size={17} /> {state.saving ? "Finalizando..." : "Finalizar O.S."}</button>}
            </div>
            <div className="installation-help"><AlertCircle size={15} /> A foto é obrigatória em todas as etapas. Você pode voltar e substituir qualquer registro.</div>
          </div>
        </>
      )}
    </section>
  );
}

export function TechnicianOrdersPage() {
  const [state, setState] = useState({ loading: true, error: "", ordens: [] });
  const [search, setSearch] = useState("");
  const [activeOrder, setActiveOrder] = useState(null);
  const [starting, setStarting] = useState("");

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

  async function startOrder(order) {
    setStarting(order.ixcOsId);
    try {
      await startTechnicalOrder(order.ixcOsId);
      setActiveOrder(order);
    } catch (error) {
      setState((old) => ({ ...old, error: error.message }));
    } finally {
      setStarting("");
    }
  }

  const visibleOrders = useMemo(() => state.ordens.filter((order) => matchesOrder(order, search)), [state.ordens, search]);

  if (activeOrder) {
    return <InstallationWorkflow order={activeOrder} onBack={() => { setActiveOrder(null); load(); }} onFinished={() => { setActiveOrder(null); load(); }} />;
  }

  return (
    <section className="technical-orders-page">
      <div className="technical-orders-heading">
        <div><span className="panel-kicker">Minhas atividades</span><h1>Ordens de serviço atribuídas</h1><p>Estas são as O.S. vinculadas ao seu ID do ponto eletrônico.</p></div>
        <button className="icon-button" type="button" onClick={load} aria-label="Atualizar"><RefreshCw size={17} /></button>
      </div>
      <OrderSearch value={search} onChange={setSearch} />
      {state.error && <div className="error-banner"><AlertCircle size={17} />{state.error}</div>}
      {state.loading ? <div className="center-state"><span>Consultando O.S...</span></div> : visibleOrders.length ? <div className="technical-orders-list">{visibleOrders.map((order) => <WorkOrderCard key={order.id} order={order} onStart={startOrder} starting={starting === order.ixcOsId} />)}</div> : <div className="panel technical-orders-empty">{search ? "Nenhuma O.S. encontrada para essa pesquisa." : "Nenhuma O.S foi vinculada ao seu ID."}</div>}
    </section>
  );
}


function ManagerExecutionPanel({ order, onBack }) {
  const [state, setState] = useState({ loading: true, error: "", execution: null, validation: null });
  const [showWifiPassword, setShowWifiPassword] = useState(false);

  async function load() {
    setState((old) => ({ ...old, loading: true, error: "" }));
    try {
      const [execution, validation] = await Promise.all([
        getTechnicalExecution(order.ixcOsId),
        getOrderSignalValidation(order.ixcOsId),
      ]);
      setState({ loading: false, error: "", execution, validation });
    } catch (error) {
      setState((old) => ({ ...old, loading: false, error: error.message }));
    }
  }

  useEffect(() => {
    load();
  }, [order.ixcOsId]);

  if (state.loading) {
    return (
      <section className="manager-execution-page">
        <div className="center-state"><span>Carregando dados da execução...</span></div>
      </section>
    );
  }

  if (!state.execution) {
    return (
      <section className="manager-execution-page">
        <button type="button" className="installation-back" onClick={onBack}><ChevronLeft size={18} /> Voltar para O.S.</button>
        {state.error && <div className="error-banner"><AlertCircle size={17} />{state.error}</div>}
      </section>
    );
  }

  const executionOrder = state.execution.ordem || order;
  const stages = state.execution.etapas || [];
  const completed = stages.filter((stage) => stage.concluida).length;
  const isFinished = executionOrder.execucaoStatus === "concluida";
  const statusLabel = isFinished ? "Concluída" : executionOrder.execucaoStatus === "em_execucao" ? "Em execução" : "Não iniciada";
  const validation = state.validation;
  const signalStatusLabel = validation?.status === "alerta" ? "Alerta de perda" : validation?.status === "normal" ? "Dentro do limite" : "Aguardando dados";
  const signalStatusClass = validation?.status === "alerta" ? "is-alert" : validation?.status === "normal" ? "is-ok" : "is-unavailable";
  const formatDbm = (value) => value == null ? "—" : Number(value).toFixed(2) + " dBm";
  const formatDb = (value) => value == null ? "—" : (Number(value) > 0 ? "+" : "") + Number(value).toFixed(2) + " dB";

  return (
    <section className="manager-execution-page">
      <div className="manager-execution-topbar">
        <button type="button" className="installation-back" onClick={onBack}><ChevronLeft size={18} /> Voltar para O.S. abertas</button>
        <button type="button" className="icon-button" onClick={load} aria-label="Atualizar painel"><RefreshCw size={17} /></button>
      </div>

      <header className="manager-execution-header">
        <div>
          <span className="panel-kicker">Painel do gestor • instalação de fibra</span>
          <h1>{clientLabel(executionOrder)}</h1>
          <p><span>O.S. #{executionOrder.ixcOsId}</span><span>{executionOrder.tecnicoNome ? "Técnico: " + executionOrder.tecnicoNome : "Sem técnico atribuído"}</span></p>
        </div>
        <span className={"manager-execution-status " + (isFinished ? "is-complete" : executionOrder.execucaoStatus === "em_execucao" ? "is-running" : "is-pending")}>{statusLabel}</span>
      </header>

      {state.error && <div className="error-banner"><AlertCircle size={17} />{state.error}</div>}

      <div className="manager-execution-summary">
        <div className="manager-summary-card">
          <span>Progresso</span>
          <strong>{completed}/{stages.length || 11} etapas</strong>
          <div className="manager-progress"><span style={{ width: ((completed / (stages.length || 11)) * 100) + "%" }} /></div>
        </div>
        <div className="manager-summary-card">
          <span><MapPin size={14} /> Endereço</span>
          <strong>{executionOrder.endereco || "Não informado"}</strong>
        </div>
        <div className="manager-summary-card">
          <span>Agenda</span>
          <strong>{executionOrder.dataAgenda || "Sem agenda"}</strong>
        </div>
        <div className="manager-summary-card">
          <span>Última atualização</span>
          <strong>{executionOrder.atualizadoEm ? new Date(executionOrder.atualizadoEm).toLocaleString("pt-BR") : "Ainda não iniciada"}</strong>
        </div>
      </div>

      {validation && (
        <section className="manager-signal-validation">
          <div className="manager-signal-validation__header">
            <div>
              <span className="panel-kicker">Validação óptica</span>
              <h2>Comparação do sinal do cliente</h2>
              <p>O alerta é gerado quando o cliente fica mais de 2 dB abaixo da referência.</p>
            </div>
            <span className={"manager-signal-status " + signalStatusClass}>{signalStatusLabel}</span>
          </div>
          <div className="manager-signal-cards">
            <div><span>CTO informada</span><strong>{validation.ctoInformada || "Não informada"}</strong></div>
            <div><span>Sinal do cliente</span><strong>{formatDbm(validation.sinalCliente?.valorDbm)}</strong></div>
            <div><span>Sinal CTO informado</span><strong>{formatDbm(validation.sinalCtoInformado?.valorDbm)}</strong></div>
            <div><span>Média SmartOLT</span><strong>{formatDbm(validation.smartolt?.mediaDbm)}</strong><small>{validation.smartolt?.leituras ? validation.smartolt.leituras + " leituras" : "Sem leituras"}</small></div>
          </div>
          {validation.comparacoes?.length ? (
            <div className="manager-signal-comparisons">
              {validation.comparacoes.map((item) => (
                <div className={"manager-signal-comparison " + (item.alerta ? "is-alert" : "is-ok")} key={item.tipo}>
                  <div><strong>{item.referencia}</strong><span>{item.mensagem}</span></div>
                  <b>{formatDb(item.diferencaDb)}</b>
                </div>
              ))}
            </div>
          ) : (
            <div className="manager-signal-empty">Não foi possível comparar ainda. Confira se o técnico informou os sinais e o número da CTO.</div>
          )}
        </section>
      )}

      <div className="manager-execution-title">
        <div>
          <span className="panel-kicker">Registros da instalação</span>
          <h2>Fotos e informações coletadas</h2>
        </div>
        <span className="counter">{completed} de {stages.length || 11} concluídas</span>
      </div>

      <div className="manager-stage-grid">
        {stages.map((stage) => (
          <article className={"manager-stage-card " + (stage.concluida ? "is-complete" : "is-pending")} key={stage.id}>
            <div className="manager-stage-card__heading">
              <div><span>Etapa {stage.id}</span><h3>{stage.title}</h3></div>
              <span className="manager-stage-card__status">{stage.concluida ? "Preenchida" : "Pendente"}</span>
            </div>
            <div className="manager-stage-photo">
              {stage.fotoBase64 ? <img src={stage.fotoBase64} alt={"Foto da etapa " + stage.id + " - " + stage.title} /> : <div className="manager-stage-photo__empty"><Camera size={24} /><span>Sem foto registrada</span></div>}
            </div>
            {stage.valor && (
              <div className="manager-stage-value">
                <span>Informação registrada</span>
                <strong>{stage.valor}</strong>
              </div>
            )}
            {stage.id === 11 && (
              <div className="manager-wifi-data">
                <div><span><Wifi size={14} /> Nome da rede</span><strong>{stage.dados?.wifiNome || "Não informado"}</strong></div>
                <div><span>Senha do Wi-Fi</span><strong>{stage.dados?.wifiSenha ? (showWifiPassword ? stage.dados.wifiSenha : "••••••••") : "Não informada"}</strong></div>
                {stage.dados?.wifiSenha && <button type="button" onClick={() => setShowWifiPassword((old) => !old)}>{showWifiPassword ? <EyeOff size={14} /> : <Eye size={14} />}{showWifiPassword ? "Ocultar senha" : "Mostrar senha"}</button>}
              </div>
            )}
            {stage.atualizadoEm && <small className="manager-stage-updated">Atualizado em {new Date(stage.atualizadoEm).toLocaleString("pt-BR")}</small>}
          </article>
        ))}
      </div>
    </section>
  );
}

export function ManagerOrdersPage() {
  const [state, setState] = useState({ loading: true, saving: "", error: "", ordens: [], tecnicos: [] });
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("todas");
  const [executionOrder, setExecutionOrder] = useState(null);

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

  const visibleOrders = useMemo(() => state.ordens.filter((order) => {
    const matchesType = typeFilter === "todas"
      || (typeFilter === "fibra" && isFiberInstallation(order))
      || (typeFilter === "outras" && !isFiberInstallation(order));
    return matchesType && matchesOrder(order, search);
  }), [state.ordens, search, typeFilter]);

  if (executionOrder) {
    return <ManagerExecutionPanel order={executionOrder} onBack={() => setExecutionOrder(null)} />;
  }

  return (
    <section className="technical-orders-page">
      <div className="technical-orders-heading">
        <div><span className="panel-kicker">Gestão operacional</span><h1>O.S. abertas do IXC</h1><p>Pesquise por número da O.S., ID do cliente ou nome completo.</p></div>
        <button className="icon-button" type="button" onClick={load} aria-label="Atualizar"><RefreshCw size={17} /></button>
      </div>
      <OrderSearch value={search} onChange={setSearch} />
      <OrderTypeFilter value={typeFilter} onChange={setTypeFilter} />
      {state.error && <div className="error-banner"><AlertCircle size={17} />{state.error}</div>}
      {state.loading ? <div className="center-state"><span>Consultando O.S. abertas no IXC...</span></div> : (
        <div className="technical-orders-list">
          {visibleOrders.length ? visibleOrders.map((order) => (
            <article className="technical-order-card" key={order.ixcOsId}>
              <div className="technical-order-card__heading">
                <div><span className="panel-kicker">O.S. #{order.ixcOsId}</span><h3>{clientLabel(order)}</h3></div>
                <span className={"technical-order-badge " + (order.tecnicoId ? "is-assigned" : "")}>{order.tecnicoId ? "Atribuída" : "Sem técnico"}</span>
              </div>
              <div className="technical-order-meta">
                <span><strong>Tipo:</strong> {order.tipo || "Não informado"}</span>
                <span><strong>Endereço:</strong> {order.endereco || "Não informado"}</span>
                <span><strong>Agenda:</strong> {order.dataAgenda || "Sem agenda"}</span>
              </div>
              {order.mensagem && <p className="technical-order-description">{order.mensagem}</p>}
              {(isFiberInstallation(order) || order.execucaoStatus !== "nao_iniciada") && (
                <div className="technical-order-manager-actions">
                  <button type="button" className="technical-action technical-action--outline" onClick={() => setExecutionOrder(order)}>
                    <Eye size={16} /> Ver painel da O.S.
                  </button>
                </div>
              )}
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
