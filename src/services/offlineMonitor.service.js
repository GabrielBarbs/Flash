const { requestIXC } = require("./ixc.service");
const { syncCurrentOffline } = require("./networkMetrics.service");

const INTERVAL_MS = Math.max(
  30000,
  Number(process.env.OFFLINE_MONITOR_INTERVAL_MS || 60000)
);

let running = false;
let timer = null;

function clean(value) {
  return value == null ? "" : String(value);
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
      loginId: clean(login.id),
      login: clean(login.login),
      concentrador: clean(login.concentrador || login.id_concentrador),
      fimSessao: clean(login.ultima_conexao_final)
    }))
  );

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

      const nomes = new Map(
        (clientes.registros || []).map((cliente) => [
          clean(cliente.id),
          clean(cliente.razao || cliente.fantasia)
        ])
      );

      for (const item of logins) {
        item.clienteNome = nomes.get(item.clienteId) || "";
      }
    } catch (error) {
      console.warn("Monitor offline: não foi possível resolver nomes:", error.message);
    }
  }

  return logins;
}

async function runOfflineMonitor() {
  if (running) return;
  running = true;

  try {
    const logins = await fetchOfflineLogins();
    const resultado = await syncCurrentOffline(logins);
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
