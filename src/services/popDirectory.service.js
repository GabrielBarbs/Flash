const { requestIXC } = require("./ixc.service");

const CACHE_TTL_MS = 10 * 60 * 1000;
const ERROR_RETRY_MS = 60 * 1000;
const PAGE_SIZE = 500;
const MAX_PAGES = 40;
const IPV4_PATTERN = /^\d{1,3}(\.\d{1,3}){3}$/;

let directoryCache = null;
let directoryLoadedAt = 0;
let directoryErrorAt = 0;
let directoryPromise = null;
const loginPopCache = new Map();

function clean(value) {
  return value == null ? "" : String(value).trim();
}

async function listAll(endpoint) {
  const rows = [];

  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const response = await requestIXC(endpoint, {
      qtype: `${endpoint}.id`,
      query: "1",
      oper: ">=",
      page: String(page),
      rp: String(PAGE_SIZE),
      sortname: `${endpoint}.id`,
      sortorder: "asc"
    });

    const lote = response.registros || [];
    rows.push(...lote);

    const total = Number(response.total || 0);
    if (lote.length < PAGE_SIZE || (total > 0 && rows.length >= total)) break;
  }

  return rows;
}

async function optionalListAll(endpoint, label) {
  try {
    return await listAll(endpoint);
  } catch (error) {
    console.warn(`Diretório PoP: falha ao listar ${label}:`, error.message);
    return [];
  }
}

function buildDirectory(nasRows, popRows, radioRows, radioClientRows) {
  const popById = new Map();

  for (const row of popRows) {
    const id = clean(row.id);
    const name = clean(row.pop || row.nome || row.descricao);
    if (id && name) popById.set(id, name);
  }

  const byNasId = new Map();
  const byNasIp = new Map();
  const byNasShortname = new Map();
  const byNasDescription = new Map();
  const byPopName = new Map();

  for (const row of nasRows) {
    const id = clean(row.id);
    const shortname = clean(row.shortname);
    const description = clean(row.description);
    const nasname = clean(row.nasname);
    const popName = popById.get(clean(row.id_radpop)) || "";
    const label = popName || shortname || description || nasname || id;

    if (!label) continue;

    if (id) byNasId.set(id, label);
    if (nasname) byNasIp.set(nasname, label);
    if (shortname) byNasShortname.set(shortname.toLowerCase(), label);
    if (description) byNasDescription.set(description.toLowerCase(), label);
    if (popName) byPopName.set(popName.toLowerCase(), label);
  }

  const popNameByRadioId = new Map();

  for (const row of radioRows) {
    const id = clean(row.id);
    const popName = popById.get(clean(row.id_pop));
    if (id && popName) popNameByRadioId.set(id, popName);
  }

  const popNameByLoginId = new Map();

  for (const row of radioClientRows) {
    const loginId = clean(row.id_radusuarios);
    if (!loginId || popNameByLoginId.has(loginId)) continue;
    const radioId = clean(row.id_pop_radio || row.id_pop);
    const popName = popNameByRadioId.get(radioId);
    if (popName) popNameByLoginId.set(loginId, popName);
  }

  return {
    popById,
    byNasId,
    byNasIp,
    byNasShortname,
    byNasDescription,
    byPopName,
    popNameByRadioId,
    popNameByLoginId
  };
}

async function loadDirectory() {
  const [nasRows, popRows, radioRows, radioClientRows] = await Promise.all([
    optionalListAll("nas", "NAS"),
    optionalListAll("radpop", "PoPs"),
    optionalListAll("radpop_radio", "transmissores"),
    optionalListAll("radpop_radio_cliente", "clientes de transmissores")
  ]);

  return buildDirectory(nasRows, popRows, radioRows, radioClientRows);
}

async function getPopDirectory() {
  const now = Date.now();

  if (directoryCache && now - directoryLoadedAt < CACHE_TTL_MS) {
    return directoryCache;
  }

  if (now - directoryErrorAt < ERROR_RETRY_MS) {
    return directoryCache;
  }

  if (!directoryPromise) {
    directoryPromise = loadDirectory()
      .then((directory) => {
        directoryCache = directory;
        directoryLoadedAt = Date.now();
        directoryErrorAt = 0;
        return directory;
      })
      .catch((error) => {
        directoryErrorAt = Date.now();
        console.warn("Diretório PoP: falha ao carregar concentradores:", error.message);
        return directoryCache;
      })
      .finally(() => {
        directoryPromise = null;
      });
  }

  return directoryPromise;
}

function resolveConcentradorLabel(value, directory, loginId) {
  const raw = clean(value);
  const loginKey = clean(loginId);
  const lower = raw.toLowerCase();

  const byDirectory = directory && raw
    ? directory.byNasId.get(raw) ||
      directory.byNasIp.get(raw) ||
      directory.byNasShortname.get(lower) ||
      directory.byNasDescription.get(lower) ||
      directory.byPopName.get(lower) ||
      raw
    : raw;

  if (!directory) return raw;

  const byLogin = loginKey ? directory.popNameByLoginId.get(loginKey) || "" : "";
  const directoryIsIp = IPV4_PATTERN.test(byDirectory);

  if (byLogin && (!byDirectory || directoryIsIp)) {
    return byLogin;
  }

  return byDirectory;
}

module.exports = {
  getPopDirectory,
  resolveConcentradorLabel,
  resolveConcentradorForLogin,
  resolveConcentradoresForItems
};


async function resolveConcentradorForLogin(value, loginId) {
  const directory = await getPopDirectory();
  const resolved = resolveConcentradorLabel(value, directory, loginId);
  const raw = clean(value);

  if (resolved && !IPV4_PATTERN.test(resolved)) {
    return resolved;
  }

  const loginKey = clean(loginId);
  if (!loginKey) return resolved || raw;

  const cached = loginPopCache.get(loginKey);
  if (cached && Date.now() - cached.loadedAt < CACHE_TTL_MS) {
    return cached.value || resolved || raw;
  }

  let popName = "";

  // Alguns logins não possuem linha em radpop_radio_cliente, mas trazem
  // diretamente o transmissor no registro radusuarios.
  try {
    const loginResponse = await requestIXC("radusuarios", {
      qtype: "radusuarios.id",
      query: loginKey,
      oper: "=",
      page: "1",
      rp: "1",
      sortname: "radusuarios.id",
      sortorder: "asc"
    });
    const loginRow = (loginResponse.registros || [])[0];
    const transmitterId = clean(loginRow?.id_transmissor);

    if (transmitterId) {
      const radioResponse = await requestIXC("radpop_radio", {
        qtype: "radpop_radio.id",
        query: transmitterId,
        oper: "=",
        page: "1",
        rp: "1",
        sortname: "radpop_radio.id",
        sortorder: "asc"
      });
      const radio = (radioResponse.registros || [])[0];
      const popId = clean(radio?.id_pop);

      if (popId) {
        const popResponse = await requestIXC("radpop", {
          qtype: "radpop.id",
          query: popId,
          oper: "=",
          page: "1",
          rp: "1",
          sortname: "radpop.id",
          sortorder: "asc"
        });
        const pop = (popResponse.registros || [])[0];
        popName = clean(pop?.pop || pop?.nome || pop?.descricao);
      }
    }
  } catch (error) {
    console.warn("Diretório PoP: falha ao resolver transmissor do login " + loginKey + ":", error.message);
  }

  // Clientes de rádio usam radpop_radio_cliente; fibra usa a tabela _fibra.
  try {
    const response = await requestIXC("radpop_radio_cliente", {
      page: "1",
      rp: "10",
      sortname: "radpop_radio_cliente.id",
      sortorder: "desc",
      grid_param: JSON.stringify([
        { TB: "radpop_radio_cliente.id_radusuarios", OP: "=", P: loginKey }
      ])
    });

    for (const row of response.registros || []) {
      const radioId = clean(row.id_pop_radio || row.id_pop);
      const popIdFromLink = clean(row.id_pop);
      popName =
        (radioId && directory?.popNameByRadioId.get(radioId)) ||
        (popIdFromLink && directory?.popById.get(popIdFromLink)) ||
        "";

      // O endpoint de listagem global pode retornar zero por permissão.
      // Nesse caso, consulta diretamente o rádio e o PoP referenciados pelo login.
      if (!popName && radioId) {
        const radioResponse = await requestIXC("radpop_radio", {
          qtype: "radpop_radio.id", query: radioId, oper: "=", page: "1", rp: "1",
          sortname: "radpop_radio.id", sortorder: "asc"
        });
        const radio = (radioResponse.registros || [])[0];
        const radioPopId = clean(radio?.id_pop || popIdFromLink);
        if (radioPopId) {
          const popResponse = await requestIXC("radpop", {
            qtype: "radpop.id", query: radioPopId, oper: "=", page: "1", rp: "1",
            sortname: "radpop.id", sortorder: "asc"
          });
          const pop = (popResponse.registros || [])[0];
          popName = clean(pop?.pop || pop?.nome || pop?.descricao);
        }
      }
      if (popName) break;
    }
  } catch (error) {
    console.warn("Diretório PoP: falha ao resolver rádio do login " + loginKey + ":", error.message);
  }

  if (!popName) try {
    const response = await requestIXC("radpop_radio_cliente_fibra", {
      qtype: "radpop_radio_cliente_fibra.id_login",
      query: loginKey,
      oper: "=",
      page: "1",
      rp: "10",
      sortname: "radpop_radio_cliente_fibra.id",
      sortorder: "desc"
    });

    for (const row of response.registros || []) {
      const transmitterId = clean(
        row.id_transmissor ||
        row.id_pop_radio ||
        row.id_radpop_radio_porta
      );
      const popId = clean(row.id_pop);

      popName =
        (transmitterId && directory?.popNameByRadioId.get(transmitterId)) ||
        (popId && directory?.popById.get(popId)) ||
        "";

      if (popName) break;
    }
  } catch (error) {
    console.warn(
      `Diretório PoP: falha ao resolver fibra do login ${loginKey}:`,
      error.message
    );
  }

  loginPopCache.set(loginKey, {
    value: popName,
    loadedAt: Date.now()
  });

  return popName || resolved || raw;
}


async function resolveConcentradoresForItems(
  items,
  { valueKey = "concentrador", loginKey = "loginId", concurrency = 5 } = {}
) {
  const list = Array.isArray(items) ? items : [];
  const unique = new Map();

  for (const item of list) {
    const loginId = clean(item?.[loginKey]);
    if (!loginId || unique.has(loginId)) continue;
    unique.set(loginId, clean(item?.[valueKey]));
  }

  const entries = [...unique.entries()];
  const resolvedByLogin = new Map();
  let cursor = 0;

  async function worker() {
    while (cursor < entries.length) {
      const index = cursor;
      cursor += 1;
      const [loginId, value] = entries[index];
      const resolved = await resolveConcentradorForLogin(value, loginId);
      resolvedByLogin.set(loginId, resolved);
    }
  }

  const workerCount = Math.min(
    Math.max(1, Number(concurrency) || 5),
    entries.length || 1
  );

  await Promise.all(
    Array.from({ length: workerCount }, () => worker())
  );

  for (const item of list) {
    const loginId = clean(item?.[loginKey]);
    if (!loginId) continue;
    const resolved = resolvedByLogin.get(loginId);
    if (resolved) item[valueKey] = resolved;
  }

  return list;
}
