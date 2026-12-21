const { requestIXC } = require("./ixc.service");
const {
  resolveConcentradorForLogin,
  resolveConcentradoresForItems
} = require("./popDirectory.service");
const { formatCustomerAddress } = require("../utils/address");
const {
  syncCurrentOffline,
  getOpenOfflineEvents,
  getRecentEstimatedRecoveries,
  correctRecoveredEvent
} = require("./networkMetrics.service");

const INTERVAL_MS = Math.max(
  30000,
  Number(process.env.OFFLINE_MONITOR_INTERVAL_MS || 60000)
);

let running = false;
let timer = null;

function clean(value) {
  return value == null ? "" : String(value);
}

function parseIXCLocalDate(value) {
  if (!value) return null;
  const raw = String(value).trim();
  const brazilian = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}:\d{2}:\d{2}))?$/);
  if (brazilian) {
    const [, day, month, year, time = "00:00:00"] = brazilian;
    const parsedBrazilian = new Date(`${year}-${month}-${day}T${time}-03:00`);
    return Number.isNaN(parsedBrazilian.getTime()) ? null : parsedBrazilian;
  }
  const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw);
  const normalized = raw.replace(" ", "T");
  const date = new Date(hasTimezone ? normalized : `${normalized}-03:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

async function fetchOfflineLogins() {
  const pageSize = 500;
  const primeira = await requestIXC("radusuarios", {
    page: "1",
    rp: String(pageSize),
    sortname: "radusuarios.ultima_conexao_final",
    sortorder: "asc",
    grid_param: JSON.stringify([
      { TB: "radusuarios.online", OP: "=", P: "N" },
      { TB: "radusuarios.ativo", OP: "=", P: "S" }
    ])
  });

  const total = Number(primeira.total || 0);
  const paginas = Math.max(1, Math.ceil(total / pageSize));
  const respostas = [primeira];

  for (let pagina = 2; pagina <= paginas; pagina += 1) {
    respostas.push(await requestIXC("radusuarios", {
      page: String(pagina),
      rp: String(pageSize),
      sortname: "radusuarios.ultima_conexao_final",
      sortorder: "asc",
      grid_param: JSON.stringify([
        { TB: "radusuarios.online", OP: "=", P: "N" },
        { TB: "radusuarios.ativo", OP: "=", P: "S" }
      ])
    }));
  }

  const logins = respostas.flatMap((resposta) =>
    (resposta.registros || []).map((login) => ({
      clienteId: clean(login.id_cliente),
      clienteNome: "",
      clienteEndereco: "",
      loginId: clean(login.id),
      login: clean(login.login),
      concentrador: clean(login.concentrador || login.id_concentrador),
      fimSessao: clean(login.ultima_conexao_final)
    }))
  );

  await resolveConcentradoresForItems(logins, {
    valueKey: "concentrador",
    loginKey: "loginId",
    concurrency: 5
  });

  const ids = [...new Set(logins.map((item) => item.clienteId).filter(Boolean))];

  if (ids.length) {
    try {
      const clientes = await requestIXC("cliente", {
        qtype: "cliente.id",
        query: ids.join(","),
        oper: "IN",
        page: "1",
        rp: String(ids.length),
        sortname: "cliente.id",
        sortorder: "asc"
      });

      const dadosClientes = new Map(
        (clientes.registros || []).map((cliente) => [
          clean(cliente.id),
          {
            nome: clean(cliente.razao || cliente.fantasia),
            endereco: formatCustomerAddress(cliente)
          }
        ])
      );

      for (const item of logins) {
        const dados = dadosClientes.get(item.clienteId);
        item.clienteNome = dados?.nome || "";
        item.clienteEndereco = dados?.endereco || "";
      }
    } catch (error) {
      console.warn("Monitor offline: não foi possível resolver nomes:", error.message);
    }
  }

  return logins;
}

async function fetchLoginState(loginId) {
  const response = await requestIXC("radusuarios", {
    qtype: "radusuarios.id",
    query: String(loginId),
    oper: "=",
    page: "1",
    rp: "1",
    sortname: "radusuarios.id",
    sortorder: "asc"
  });

  const login = (response.registros || [])[0] || null;
  if (!login) return null;

  return {
    loginId: clean(login.id),
    online: clean(login.online),
    inicioSessao: clean(login.ultima_conexao_inicial),
    fimSessao: clean(login.ultima_conexao_final)
  };
}

async function obterRecuperacoes(loginsOffline) {
  const idsAtuais = new Set(loginsOffline.map((item) => String(item.loginId || "")));
  const abertos = await getOpenOfflineEvents();
  const recuperacoes = {};

  for (const evento of abertos) {
    const loginId = String(evento.login_id || "");
    if (!loginId || idsAtuais.has(loginId)) continue;

    try {
      const estado = await fetchLoginState(loginId);
      if (estado?.online === "S" && estado.inicioSessao) {
        recuperacoes[loginId] = estado;
      }
    } catch (error) {
      console.warn(`Monitor offline: falha ao confirmar recuperação do login ${loginId}:`, error.message);
    }
  }

  return recuperacoes;
}

async function reconciliarRecuperacoesEstimadas() {
  const eventos = await getRecentEstimatedRecoveries(48);

  for (const evento of eventos) {
    const loginId = String(evento.login_id || "");
    if (!loginId) continue;

    try {
      const estado = await fetchLoginState(loginId);
      if (estado?.online !== "S" || !estado.inicioSessao) continue;

      const inicioSessao = parseIXCLocalDate(estado.inicioSessao);
      const inicioOffline = new Date(evento.inicio_offline);
      const fimAtual = new Date(evento.fim_offline);
      const diferencaFim = inicioSessao && !Number.isNaN(fimAtual.getTime())
        ? Math.abs(inicioSessao.getTime() - fimAtual.getTime())
        : Infinity;

      if (
        inicioSessao &&
        !Number.isNaN(inicioOffline.getTime()) &&
        inicioSessao >= inicioOffline &&
        diferencaFim <= 6 * 60 * 60 * 1000
      ) {
        await correctRecoveredEvent(evento.id, estado.inicioSessao);
      }
    } catch (error) {
      console.warn(`Monitor offline: falha ao reconciliar evento ${evento.id}:`, error.message);
    }
  }
}

async function runOfflineMonitor() {
  if (running) return;
  running = true;

  try {
    const logins = await fetchOfflineLogins();
    const recuperacoes = await obterRecuperacoes(logins);
    const resultado = await syncCurrentOffline(logins, recuperacoes);
    await reconciliarRecuperacoesEstimadas();
    console.log(
      `Monitor offline: ${resultado.offlineAgora} offline(s) observados`
    );
  } catch (error) {
    console.error("Monitor offline:", error.message);
  } finally {
    running = false;
  }
}

function startOfflineMonitor() {
  runOfflineMonitor();
  timer = setInterval(runOfflineMonitor, INTERVAL_MS);
  timer.unref?.();

  console.log(
    `Monitor offline iniciado a cada ${Math.round(INTERVAL_MS / 1000)}s`
  );
}

module.exports = {
  startOfflineMonitor,
  runOfflineMonitor
};
