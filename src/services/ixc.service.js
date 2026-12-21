const https = require("https");
const { ixc } = require("../config/env");

function requestIXC(path, payload) {
  return new Promise((resolve, reject) => {
    const base = ixc.baseUrl.replace(/\/$/, "");
    const url = new URL(`${base}/${path.replace(/^\//, "")}`);
    const body = JSON.stringify(payload);

    const auth = Buffer.from(
      `${ixc.user}:${ixc.password}`
    ).toString("base64");

    const req = https.request(
      {
        hostname: url.hostname,
        port: url.port || 443,
        path: `${url.pathname}${url.search}`,
        method: "GET",
        headers: {
          Authorization: `Basic ${auth}`,
          ixcsoft: "listar",
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body)
        }
      },
      (res) => {
        let data = "";

        res.on("data", (chunk) => {
          data += chunk;
        });

        res.on("end", () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            return reject(new Error(`IXC respondeu HTTP ${res.statusCode}`));
          }

          try {
            resolve(JSON.parse(data));
          } catch {
            reject(new Error("IXC retornou uma resposta JSON inválida"));
          }
        });
      }
    );

    req.setTimeout(10000, () => {
      req.destroy(new Error("Timeout ao consultar o IXC"));
    });

    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

function requestIXCAction(path, payload) {
  return new Promise((resolve, reject) => {
    const base = ixc.baseUrl.replace(/\/$/, "");
    const url = new URL(`${base}/${path.replace(/^\//, "")}`);
    const body = JSON.stringify(payload);

    const auth = Buffer.from(
      `${ixc.user}:${ixc.password}`
    ).toString("base64");

    const req = https.request(
      {
        hostname: url.hostname,
        port: url.port || 443,
        path: `${url.pathname}${url.search}`,
        method: "POST",
        headers: {
          Authorization: `Basic ${auth}`,
          ixcsoft: "listar",
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body)
        }
      },
      (res) => {
        let data = "";

        res.on("data", (chunk) => {
          data += chunk;
        });

        res.on("end", () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            return reject(new Error(`IXC respondeu HTTP ${res.statusCode}`));
          }

          try {
            resolve(JSON.parse(data));
          } catch {
            resolve(data);
          }
        });
      }
    );

    req.setTimeout(15000, () => {
      req.destroy(new Error("Timeout ao executar ação no IXC"));
    });

    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

async function checkIXC() {
  const response = await requestIXC("cliente", {
    qtype: "cliente.id",
    query: "1",
    oper: ">=",
    page: "1",
    rp: "1",
    sortname: "cliente.id",
    sortorder: "desc"
  });

  return {
    connected: true,
    totalClientes: Number(response.total || 0)
  };
}

module.exports = { requestIXC, requestIXCAction, checkIXC };
