const crypto = require("crypto");

const MAX_BYTES = 25 * 1024 * 1024;
const DEFAULT_DOWNLOAD_BYTES = 8 * 1024 * 1024;

function send(res, status, body) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, no-cache, must-revalidate"
  });
  res.end(JSON.stringify(body));
}

function requestedBytes(url) {
  const parsed = Number(url.searchParams.get("bytes") || DEFAULT_DOWNLOAD_BYTES);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_DOWNLOAD_BYTES;
  return Math.min(Math.floor(parsed), MAX_BYTES);
}

function handleDownload(req, res, url) {
  const bytes = requestedBytes(url);
  const payload = crypto.randomBytes(bytes);
  res.writeHead(200, {
    "Content-Type": "application/octet-stream",
    "Content-Length": String(payload.length),
    "Cache-Control": "no-store, no-cache, must-revalidate",
    Pragma: "no-cache",
    "X-Flash-Speed-Test": "download"
  });
  res.end(payload);
}

function handleUpload(req, res) {
  const declaredLength = Number(req.headers["content-length"] || 0);
  if (declaredLength > MAX_BYTES) {
    send(res, 413, { error: "Carga máxima excedida" });
    req.resume();
    return;
  }

  let received = 0;
  let rejected = false;
  req.on("data", (chunk) => {
    received += chunk.length;
    if (received > MAX_BYTES && !rejected) {
      rejected = true;
      req.destroy();
    }
  });
  req.on("end", () => {
    if (!rejected) send(res, 200, { ok: true, bytes: received });
  });
  req.on("error", () => {
    if (!res.headersSent) send(res, 400, { error: "Falha ao receber teste de upload" });
  });
}

async function handleSpeedTestRoutes(req, res) {
  const url = new URL(req.url, "http://localhost");
  if (!url.pathname.startsWith("/api/clientes/velocidade/")) return false;

  if (req.method === "GET" && url.pathname === "/api/clientes/velocidade/download") {
    try {
      handleDownload(req, res, url);
    } catch (error) {
      console.error("Teste de velocidade download:", error.message);
      send(res, 500, { error: "Não foi possível iniciar o teste de download" });
    }
    return true;
  }

  if (req.method === "POST" && url.pathname === "/api/clientes/velocidade/upload") {
    handleUpload(req, res);
    return true;
  }

  send(res, 404, { error: "Rota de teste de velocidade não encontrada" });
  return true;
}

module.exports = { handleSpeedTestRoutes };
