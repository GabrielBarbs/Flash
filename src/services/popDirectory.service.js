const { requestIXC } = require("./ixc.service");

const CACHE_TTL_MS = 10 * 60 * 1000;
const ERROR_RETRY_MS = 60 * 1000;
const PAGE_SIZE = 500;
const MAX_PAGES = 40;

let directoryCache = null;
let directoryLoadedAt = 0;
let directoryErrorAt = 0;
let directoryPromise = null;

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

function buildDirectory(nasRows, popRows) {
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

  return { byNasId, byNasIp, byNasShortname, byNasDescription, byPopName };
}

async function loadDirectory() {
  const nasRows = await listAll("nas");
  let popRows = [];

  try {
    popRows = await listAll("radpop");
  } catch (error) {
    console.warn("Diretório PoP: falha ao listar pontos de transmissão:", error.message);
  }

  return buildDirectory(nasRows, popRows);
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

function resolveConcentradorLabel(value, directory) {
  const raw = clean(value);
  if (!raw || !directory) return raw;

  const lower = raw.toLowerCase();

  return (
    directory.byNasId.get(raw) ||
    directory.byNasIp.get(raw) ||
    directory.byNasShortname.get(lower) ||
    directory.byNasDescription.get(lower) ||
    directory.byPopName.get(lower) ||
    raw
  );
}

module.exports = {
  getPopDirectory,
  resolveConcentradorLabel
};
