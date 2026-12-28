const { requestIXC } = require("../services/ixc.service");
const { Client } = require("pg");
const { db } = require("../config/env");

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function authorized(req) {
  const expected = String(process.env.DUDE_WEBHOOK_TOKEN || "").trim();
  const received = String(req.headers["x-dude-token"] || "").trim();
  if (expected && received === expected) return true;
  const host = String(req.headers.host || "").trim();
  const origin = String(req.headers.origin || "").trim();
  const referer = String(req.headers.referer || "").trim();
  const sameOrigin = (origin && new URL(origin).host === host)
    || (referer && new URL(referer).host === host)
    || req.headers["sec-fetch-site"] === "same-origin";
  return Boolean(sameOrigin);
}

function normalize(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function nameTokens(value) {
  return new Set(normalize(value).split(" ").filter((token) => token.length >= 2));
}

function firstValue(row, keys) {
  for (const key of keys) {
    const value = row?.[key];
    if (value != null && String(value).trim()) return String(value).trim();
  }
  return "";
}

function ctoData(row) {
  const directName = firstValue(row, ["odb_name", "odb", "cto_name", "cto", "caixa_ftth_nome", "nome_caixa_ftth", "descricao_caixa_ftth", "caixa_ftth_descricao", "caixa_nome"]);
  const dynamicName = directName || Object.entries(row || {})
    .filter(([key, value]) => /caixa|cto|odb/i.test(key) && value != null && String(value).trim() && !/^\d+$/.test(String(value).trim()))
    .map(([, value]) => String(value).trim())
    .find(Boolean) || "";
  return {
    name: dynamicName,
    id: firstValue(row, ["odb_id", "id_odb", "cto_id", "id_cto", "id_caixa_ftth"]),
    port: firstValue(row, ["odb_port", "porta_odb", "cto_port", "porta_cto", "porta_ftth", "ftth_porta"])
  };
}

async function fetchOnuDetails(baseUrl, apiKey) {
  const details = [];
  for (let page = 1; page <= 20; page += 1) {
    const response = await fetch(`${baseUrl}/api/onu/get_all_onus_details?page=${page}&page_size=100`, {
      headers: { "X-Token": apiKey, Accept: "application/json" }
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.status === false) break;
    const rows = Array.isArray(body.onus) ? body.onus : Array.isArray(body.response) ? body.response : [];
    details.push(...rows);
    if (rows.length < 100) break;
  }
  return details;
}

function findNameMatch(name, onus, exactMap) {
  const normalized = normalize(name);
  if (!normalized) return null;
  const exact = exactMap.get(normalized);
  if (exact) return { onu: exact, method: "normalized_name", confidence: 1 };

  const tokens = nameTokens(name);
  if (tokens.size < 2) return null;

  let best = null;
  for (const onu of onus) {
    const candidate = nameTokens(onu.name);
    if (candidate.size < 2) continue;
    let common = 0;
    for (const token of tokens) if (candidate.has(token)) common += 1;
    const score = common / new Set([...tokens, ...candidate]).size;
    if (score >= 0.75 && (!best || score > best.confidence)) {
      best = { onu, method: "similar_name", confidence: Number(score.toFixed(3)) };
    }
  }
  return best;
}

async function withDb(fn) {
  const client = new Client(db);
  try {
    await client.connect();
    return await fn(client);
  } finally {
    await client.end().catch(() => {});
  }
}

async function ensureMappingTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS smartolt_ixc_mapping (
      id BIGSERIAL PRIMARY KEY,
      ixc_cliente_id TEXT NOT NULL UNIQUE,
      ixc_nome TEXT,
      smartolt_external_id TEXT,
      smartolt_serial TEXT,
      smartolt_name TEXT,
      smartolt_status TEXT,
      olt_id TEXT,
      board TEXT,
      pon_port TEXT,
      onu_number TEXT,
      match_method TEXT,
      confidence NUMERIC,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await client.query(`
    ALTER TABLE smartolt_ixc_mapping
      ADD COLUMN IF NOT EXISTS ixc_cto_id TEXT,
      ADD COLUMN IF NOT EXISTS ixc_cto_name TEXT,
      ADD COLUMN IF NOT EXISTS ixc_cto_port TEXT,
      ADD COLUMN IF NOT EXISTS smartolt_cto_id TEXT,
      ADD COLUMN IF NOT EXISTS smartolt_cto_name TEXT,
      ADD COLUMN IF NOT EXISTS smartolt_cto_port TEXT,
      ADD COLUMN IF NOT EXISTS cto_match_method TEXT,
      ADD COLUMN IF NOT EXISTS cto_confidence NUMERIC
  `);
}

async function handleSmartOLTMappingRoutes(req, res) {
  const url = new URL(req.url, "http://localhost");
  const isSync = url.pathname === "/api/integrations/smartolt/sync";
  const isList = url.pathname === "/api/integrations/smartolt/mappings";
  if (!isSync && !isList) return false;

  if (!authorized(req)) {
    send(res, process.env.DUDE_WEBHOOK_TOKEN ? 401 : 503, { error: "unauthorized" });
    return true;
  }

  try {
    if (isSync && url.searchParams.get("debug") === "ixc-cto") {
      const candidates = ["ftth_caixa", "ftth_caixa_atendimento", "ftth_caixas", "radpop_caixa", "radpop_caixa_ftth", "ftth_odb", "radpop_odb"];
      const diagnostics = [];
      for (const table of candidates) {
        try {
          const response = await requestIXC(table, {
            qtype: `${table}.id`, query: "1", oper: ">=", page: "1", rp: "3",
            sortname: `${table}.id`, sortorder: "asc"
          });
          const rows = response.registros || [];
          diagnostics.push({ table, total: response.total || rows.length, keys: Object.keys(rows[0] || {}), samples: rows.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => /caixa|cto|odb|porta|descricao|nome/i.test(key)))) });
        } catch (error) {
          diagnostics.push({ table, error: error.message });
        }
      }
      send(res, 200, { ok: true, diagnostics });
      return true;
    }

    if (isList) {
      const rows = await withDb(async (client) => {
        await ensureMappingTable(client);
        const status = String(url.searchParams.get("status") || "").trim();
        const params = [];
        const where = status ? "WHERE smartolt_status = $1" : "";
        if (status) params.push(status);
        const result = await client.query(
          `SELECT ixc_cliente_id, ixc_nome, smartolt_external_id, smartolt_serial,
                  smartolt_name, smartolt_status, olt_id, board, pon_port,
                  onu_number, match_method, confidence, ixc_cto_id, ixc_cto_name,
                  ixc_cto_port, smartolt_cto_id, smartolt_cto_name, smartolt_cto_port,
                  cto_match_method, cto_confidence, updated_at
             FROM smartolt_ixc_mapping ${where}
             ORDER BY updated_at DESC`,
          params
        );
        return result.rows;
      });
      send(res, 200, { ok: true, mappings: rows });
      return true;
    }

    const baseUrl = String(process.env.SMARTOLT_BASE_URL || "").replace(/\/$/, "");
    const apiKey = String(process.env.SMARTOLT_API_KEY || "").trim();
    if (!baseUrl || !apiKey) {
      send(res, 503, { error: "smartolt_not_configured" });
      return true;
    }

    const response = await fetch(`${baseUrl}/api/onu/get_onus_statuses`, {
      headers: { "X-Token": apiKey, Accept: "application/json" }
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.status === false) {
      send(res, 502, { error: "smartolt_api_error", statusCode: response.status, detail: body.error || null });
      return true;
    }

    const onus = Array.isArray(body.response) ? body.response : Array.isArray(body.onus) ? body.onus : [];
    let detailedOnus = [];
    try {
      detailedOnus = await fetchOnuDetails(baseUrl, apiKey);
    } catch (error) {
      console.warn("SmartOLT mapping detalhes das ONUs:", error.message);
    }
    const detailsByExternalId = new Map();
    const detailsByName = new Map();
    for (const detail of detailedOnus) {
      const externalId = firstValue(detail, ["unique_external_id", "uniqueExternalId", "sn", "serial_number"]);
      const name = normalize(firstValue(detail, ["name", "description"]));
      if (externalId) detailsByExternalId.set(externalId, detail);
      if (name && !detailsByName.has(name)) detailsByName.set(name, detail);
    }
    const result = await withDb(async (client) => {
      await ensureMappingTable(client);
      const ixcs = await client.query(`
        SELECT DISTINCT ON (cliente_id)
          cliente_id, cliente_nome, login_id, login, mac
        FROM cliente_rede_snapshot
        WHERE cliente_id IS NOT NULL
        ORDER BY cliente_id, ultima_observacao DESC
      `);

      let fibraRows = [];
      try {
        const fibraResponse = await requestIXC("radpop_radio_cliente_fibra", {
          qtype: "radpop_radio_cliente_fibra.id",
          query: "1",
          oper: ">=",
          page: "1",
          rp: "1000",
          sortname: "radpop_radio_cliente_fibra.id",
          sortorder: "asc"
        });
        fibraRows = fibraResponse.registros || [];
      } catch (error) {
        console.warn("SmartOLT mapping IXC fibra:", error.message);
      }

      let contractRows = [];
      let loginTechnicalRows = [];
      try {
        const loginIds = ixcs.rows.map((item) => String(item.login_id || "")).filter(Boolean);
        if (loginIds.length) {
          const loginResponse = await requestIXC("radusuarios", {
            qtype: "radusuarios.id",
            query: loginIds.join(","),
            oper: "IN",
            page: "1",
            rp: "1000",
            sortname: "radusuarios.id",
            sortorder: "asc"
          });
          loginTechnicalRows = loginResponse.registros || [];
        }
      } catch (error) {
        console.warn("SmartOLT mapping dados tecnicos IXC:", error.message);
      }
      try {
        const clientIds = ixcs.rows.map((item) => String(item.cliente_id)).filter(Boolean);
        if (clientIds.length) {
          const contractsResponse = await requestIXC("cliente_contrato", {
            qtype: "cliente_contrato.id_cliente",
            query: clientIds.join(","),
            oper: "IN",
            page: "1",
            rp: "1000",
            sortname: "cliente_contrato.id",
            sortorder: "asc"
          });
          contractRows = contractsResponse.registros || [];
        }
      } catch (error) {
        console.warn("SmartOLT mapping contratos IXC:", error.message);
      }
      const clientePorLogin = new Map(ixcs.rows.map((item) => [String(item.login_id || ""), item]));
      const tecnicoPorLogin = new Map(loginTechnicalRows.map((row) => [String(row.id || ""), row]));
      const fibraPorLogin = new Map(fibraRows.map((row) => [String(row.id_login || ""), row]));
      const contratosPorCliente = new Map();
      for (const contrato of contractRows) {
        const key = String(contrato.id_cliente || "");
        if (key && !contratosPorCliente.has(key)) contratosPorCliente.set(key, []);
        if (key) contratosPorCliente.get(key).push(String(contrato.id));
      }
      const fibraPorContrato = new Map(fibraRows.map((row) => [String(row.id_contrato || ""), row]));
      const clientePorSerial = new Map();
      for (const fibra of fibraRows) {
        const serial = normalize(fibra.mac || fibra.serial || fibra.numero_serie);
        const cliente = clientePorLogin.get(String(fibra.id_login || ""));
        if (serial && cliente && !clientePorSerial.has(serial)) clientePorSerial.set(serial, cliente);
      }

      const byName = new Map();
      for (const onu of onus) {
        const key = normalize(onu.name);
        if (key && !byName.has(key)) byName.set(key, onu);
      }

      let matched = 0;
      let technicalMatched = 0;
      for (const item of ixcs.rows) {
        let match = findNameMatch(item.cliente_nome, onus, byName);
        let onu = match?.onu || null;
        if (!onu) {
          const technical = onus.find((candidate) => {
            const serial = normalize(candidate.sn || candidate.serial || candidate.unique_external_id);
            return serial && clientePorSerial.get(serial)?.cliente_id === item.cliente_id;
          });
          if (technical) {
            onu = technical;
            match = { onu, method: "serial_mac", confidence: 0.98 };
            technicalMatched += 1;
          }
        }
        if (onu) matched += 1;

        const smartoltExternalId = firstValue(onu, ["unique_external_id", "uniqueExternalId", "sn", "serial_number"]);
        const richOnu = detailsByExternalId.get(smartoltExternalId)
          || detailsByName.get(normalize(firstValue(onu, ["name", "description"])))
          || onu;
        const smartoltCto = ctoData(richOnu);
        const contratoIds = contratosPorCliente.get(String(item.cliente_id)) || [];
        const dadosTecnicos = tecnicoPorLogin.get(String(item.login_id || "")) || {};
        const fibra = fibraPorLogin.get(String(item.login_id || ""))
          || contratoIds.map((id) => fibraPorContrato.get(id)).find(Boolean)
          || {};
        const ixcCto = ctoData({ ...fibra, ...dadosTecnicos });
        const sameCto = smartoltCto.name && ixcCto.name && normalize(smartoltCto.name) === normalize(ixcCto.name);
        const ctoMatchMethod = sameCto ? "smartolt_ixc_exact" : smartoltCto.name && ixcCto.name ? "smartolt_ixc_different" : smartoltCto.name || ixcCto.name ? "single_source" : "unavailable";
        const ctoConfidence = sameCto ? 1 : smartoltCto.name && ixcCto.name ? 0 : smartoltCto.name || ixcCto.name ? 0.5 : 0;

        await client.query(`
          INSERT INTO smartolt_ixc_mapping (
            ixc_cliente_id, ixc_nome, smartolt_external_id, smartolt_serial,
            smartolt_name, smartolt_status, olt_id, board, pon_port,
            onu_number, match_method, confidence, ixc_cto_id, ixc_cto_name,
            ixc_cto_port, smartolt_cto_id, smartolt_cto_name, smartolt_cto_port,
            cto_match_method, cto_confidence, updated_at
          )
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,NOW())
          ON CONFLICT (ixc_cliente_id) DO UPDATE SET
            ixc_nome=EXCLUDED.ixc_nome,
            smartolt_external_id=EXCLUDED.smartolt_external_id,
            smartolt_serial=EXCLUDED.smartolt_serial,
            smartolt_name=EXCLUDED.smartolt_name,
            smartolt_status=EXCLUDED.smartolt_status,
            olt_id=EXCLUDED.olt_id,
            board=EXCLUDED.board,
            pon_port=EXCLUDED.pon_port,
            onu_number=EXCLUDED.onu_number,
            match_method=EXCLUDED.match_method,
            confidence=EXCLUDED.confidence,
            ixc_cto_id=EXCLUDED.ixc_cto_id,
            ixc_cto_name=EXCLUDED.ixc_cto_name,
            ixc_cto_port=EXCLUDED.ixc_cto_port,
            smartolt_cto_id=EXCLUDED.smartolt_cto_id,
            smartolt_cto_name=EXCLUDED.smartolt_cto_name,
            smartolt_cto_port=EXCLUDED.smartolt_cto_port,
            cto_match_method=EXCLUDED.cto_match_method,
            cto_confidence=EXCLUDED.cto_confidence,
            updated_at=NOW()
        `, [
          String(item.cliente_id),
          item.cliente_nome || null,
          onu?.unique_external_id || null,
          onu?.sn || null,
          onu?.name || null,
          onu?.status || null,
          onu?.olt_id || null,
          onu?.board || null,
          onu?.port || null,
          onu?.onu || null,
          match?.method || "unmatched",
          match?.confidence || 0,
          ixcCto.id || null,
          ixcCto.name || null,
          ixcCto.port || null,
          smartoltCto.id || null,
          smartoltCto.name || null,
          smartoltCto.port || null,
          ctoMatchMethod,
          ctoConfidence
        ]);

        if (onu && smartoltCto.name) {
          const latestImport = await client.query("SELECT id FROM fiberdocs_topology_imports ORDER BY imported_at DESC, id DESC LIMIT 1");
          if (latestImport.rows[0]) {
            const topologyNode = await client.query(`
              SELECT id FROM fiberdocs_topology_nodes
              WHERE import_id=$1 AND lower(regexp_replace(name, '[^a-zA-Z0-9]+', '', 'g')) = lower(regexp_replace($2, '[^a-zA-Z0-9]+', '', 'g'))
              LIMIT 1
            `, [latestImport.rows[0].id, smartoltCto.name]);
            if (topologyNode.rows[0]) {
              await client.query(`
                CREATE TABLE IF NOT EXISTS smartolt_pon_topology_links (
                  id BIGSERIAL PRIMARY KEY, olt_id TEXT NOT NULL, board TEXT NOT NULL,
                  pon_port TEXT NOT NULL, node_id BIGINT NOT NULL REFERENCES fiberdocs_topology_nodes(id) ON DELETE CASCADE,
                  relationship TEXT NOT NULL DEFAULT 'serves', confidence NUMERIC NOT NULL DEFAULT 1,
                  notes TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                  UNIQUE (olt_id, board, pon_port, node_id)
                )
              `);
              await client.query(`
                INSERT INTO smartolt_pon_topology_links (olt_id, board, pon_port, node_id, relationship, confidence, notes)
                VALUES ($1,$2,$3,$4,'serves',$5,'vinculo automatico SmartOLT/IXC')
                ON CONFLICT (olt_id, board, pon_port, node_id) DO UPDATE SET confidence=EXCLUDED.confidence, updated_at=NOW()
              `, [onu.olt_id || "", onu.board || "", onu.port || "", topologyNode.rows[0].id, ctoConfidence || 0.5]);
            }
          }
        }
      }

      return {
        ixc: ixcs.rows.length,
        smartolt: onus.length,
        matched,
        unmatched: Math.max(0, ixcs.rows.length - matched),
        detailedOnus: detailedOnus.length,
        fibraRows: fibraRows.length,
        contractRows: contractRows.length,
        loginTechnicalRows: loginTechnicalRows.length,
        ctoMatched: ixcs.rows.filter((item) => {
          const row = { ...fibraPorLogin.get(String(item.login_id || "")), ...tecnicoPorLogin.get(String(item.login_id || "")) };
          const cto = ctoData(row);
          return Boolean(cto.id || cto.name);
        }).length
      };
    });

    send(res, 200, { ok: true, ...result });
  } catch (error) {
    console.error("SmartOLT mapping:", error.message);
    send(res, 502, { error: "smartolt_mapping_failed", detail: error.message });
  }
  return true;
}

module.exports = { handleSmartOLTMappingRoutes };
