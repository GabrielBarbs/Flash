const { Pool } = require("pg");
const { db } = require("../config/env");
const { requestIXC } = require("./ixc.service");

const pool = new Pool(db);

function clean(value) {
  return value == null ? "" : String(value).trim();
}

function parseDbm(value) {
  const raw = clean(value);
  if (!raw) return null;
  const labeled = raw.match(/(-?\d+(?:[.,]\d+)?)\s*d\s*b\s*m/i);
  const fallback = raw.match(/-?\d+(?:[.,]\d+)?/);
  const parsed = Number(String((labeled || fallback || [])[1] || "").replace(",", "."));
  return Number.isFinite(parsed) && parsed >= -60 && parsed <= 20 ? parsed : null;
}

function smartoltHeaders() {
  return { "X-Token": String(process.env.SMARTOLT_API_KEY || "").trim(), Accept: "application/json" };
}

async function smartoltRequest(path) {
  const baseUrl = String(process.env.SMARTOLT_BASE_URL || "").replace(/\/$/, "");
  const apiKey = String(process.env.SMARTOLT_API_KEY || "").trim();
  if (!baseUrl || !apiKey) {
    const error = new Error("smartolt_not_configured");
    error.code = "smartolt_not_configured";
    throw error;
  }
  const response = await fetch(baseUrl + path, { headers: smartoltHeaders() });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.status === false) {
    const error = new Error(body.error || "smartolt_api_error");
    error.code = "smartolt_api_error";
    error.statusCode = response.status;
    throw error;
  }
  return body;
}

function uniqueKeys(row) {
  return [row.unique_external_id, row.sn, row.serial, row.id]
    .map((value) => clean(value))
    .filter(Boolean);
}

async function fetchSmartoltCtoSignals(ctoName) {
  const candidates = [...new Set([clean(ctoName), clean(ctoName).replace(/^cto[\s_#:-]*/i, "")].filter(Boolean))];
  let details = [];
  let usedCto = candidates[0] || "";

  for (const candidate of candidates) {
    const params = new URLSearchParams({
      odb: candidate,
      page: "1",
      page_size: "100",
      fields: "unique_external_id,sn,olt_id,board,port,onu,name,odb_name,signal_1310,signal_1490",
    });
    try {
      const body = await smartoltRequest("/api/onu/get_all_onus_details?" + params.toString());
      details = Array.isArray(body.onus) ? body.onus : Array.isArray(body.response) ? body.response : [];
    } catch (error) {
      const fallbackParams = new URLSearchParams({ odb: candidate, page: "1", page_size: "100" });
      const body = await smartoltRequest("/api/onu/get_all_onus_details?" + fallbackParams.toString());
      details = Array.isArray(body.onus) ? body.onus : Array.isArray(body.response) ? body.response : [];
    }
    if (details.length) {
      usedCto = candidate;
      break;
    }
  }

  if (!details.length) {
    return { ctoNome: usedCto, onus: [], mediaDbm: null, leituras: 0 };
  }

  const groups = new Map();
  for (const onu of details) {
    const key = [clean(onu.olt_id), clean(onu.board), clean(onu.port)].join(":");
    if (key !== "::") groups.set(key, { oltId: onu.olt_id, board: onu.board, port: onu.port });
  }

  const signalResponses = await Promise.all([...groups.values()].map(async (group) => {
    const params = new URLSearchParams({
      olt_id: String(group.oltId),
      board: String(group.board),
      port: String(group.port),
    });
    try {
      const body = await smartoltRequest("/api/onu/get_onus_signals?" + params.toString());
      return Array.isArray(body.response) ? body.response : Array.isArray(body.onus) ? body.onus : [];
    } catch (error) {
      return [];
    }
  }));

  const signals = new Map();
  for (const rows of signalResponses) {
    for (const row of rows) {
      for (const key of uniqueKeys(row)) signals.set(key, row);
    }
  }

  const readings = details.map((onu) => {
    const signal = uniqueKeys(onu).map((key) => signals.get(key)).find(Boolean) || onu;
    const raw = signal.signal_1310 || signal.signal || onu.signal_1310 || onu.signal || "";
    const value = parseDbm(raw);
    return {
      externalId: clean(onu.unique_external_id),
      serial: clean(onu.sn),
      nome: clean(onu.name),
      oltId: clean(onu.olt_id),
      board: clean(onu.board),
      port: clean(onu.port),
      sinal: value,
      sinalBruto: clean(raw),
    };
  }).filter((item) => item.sinal !== null);

  const mediaDbm = readings.length
    ? readings.reduce((sum, item) => sum + item.sinal, 0) / readings.length
    : null;

  return {
    ctoNome: usedCto,
    onus: readings,
    mediaDbm,
    leituras: readings.length,
    onusEncontradas: details.length,
  };
}

async function validateOrderSignal(ixcOsId) {
  const result = await pool.query(
    `SELECT etapa, slug, valor, dados, foto_base64
       FROM public.tecnico_ordem_etapas
      WHERE ixc_os_id = $1
      ORDER BY etapa ASC`,
    [clean(ixcOsId)]
  );
  const stages = new Map(result.rows.map((row) => [Number(row.etapa), row]));
  const sinalClienteRaw = clean(stages.get(3)?.valor);
  const sinalCtoRaw = clean(stages.get(6)?.valor);
  const ctoRaw = clean(stages.get(5)?.valor);
  const sinalClienteDbm = parseDbm(sinalClienteRaw);
  const sinalCtoDbm = parseDbm(sinalCtoRaw);

  const base = {
    ctoInformada: ctoRaw,
    sinalCliente: { valorDbm: sinalClienteDbm, bruto: sinalClienteRaw },
    sinalCtoInformado: { valorDbm: sinalCtoDbm, bruto: sinalCtoRaw },
    limitePerdaDb: 2,
  };

  if (!ctoRaw) {
    return { ok: true, status: "indisponivel", motivo: "cto_nao_informada", ...base, smartolt: null, comparacoes: [] };
  }

  let smartolt;
  try {
    smartolt = await fetchSmartoltCtoSignals(ctoRaw);
  } catch (error) {
    return { ok: true, status: "indisponivel", motivo: error.code || "falha_smartolt", ...base, smartolt: { erro: error.code || error.message }, comparacoes: [] };
  }

  const comparacoes = [];
  if (sinalClienteDbm !== null && sinalCtoDbm !== null) {
    const diferenca = sinalClienteDbm - sinalCtoDbm;
    comparacoes.push({
      tipo: "cliente_vs_cto_informada",
      referencia: "Sinal informado da CTO",
      diferencaDb: diferenca,
      alerta: diferenca < -2,
      mensagem: diferenca < -2 ? "Sinal do cliente está mais de 2 dB abaixo do sinal da CTO." : "Dentro da diferença esperada.",
    });
  }
  if (sinalClienteDbm !== null && smartolt.mediaDbm !== null) {
    const diferenca = sinalClienteDbm - smartolt.mediaDbm;
    comparacoes.push({
      tipo: "cliente_vs_media_smartolt",
      referencia: "Média das ONUs da CTO na SmartOLT",
      diferencaDb: diferenca,
      alerta: diferenca < -2,
      mensagem: diferenca < -2 ? "Sinal do cliente está mais de 2 dB abaixo da média da CTO." : "Dentro da diferença esperada.",
    });
  }

  return {
    ok: true,
    status: comparacoes.some((item) => item.alerta) ? "alerta" : comparacoes.length ? "normal" : "indisponivel",
    motivo: comparacoes.length ? null : "sinais_insuficientes",
    ...base,
    smartolt,
    comparacoes,
  };
}


const INSTALLATION_STAGES = [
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

function orderSummary(row) {
  return {
    id: String(row.id),
    ixcOsId: clean(row.ixc_os_id),
    clienteId: clean(row.cliente_id),
    clienteNome: clean(row.cliente_nome),
    endereco: clean(row.endereco),
    tipo: clean(row.tipo),
    assuntoId: clean(row.assunto_id),
    prioridade: clean(row.prioridade),
    protocolo: clean(row.protocolo),
    mensagem: clean(row.mensagem),
    dataAbertura: clean(row.data_abertura),
    dataAgenda: clean(row.data_agenda),
    statusIxc: clean(row.status_ixc),
    tecnicoId: clean(row.tecnico_id),
    tecnicoNome: clean(row.tecnico_nome),
    estadoInterno: clean(row.estado_interno),
    execucaoStatus: clean(row.execucao_status || "nao_iniciada"),
    execucaoEtapa: Number(row.execucao_etapa || 1),
    execucaoIniciadaEm: row.execucao_iniciada_em,
    execucaoFinalizadaEm: row.execucao_finalizada_em,
    atualizadoEm: row.atualizado_em,
  };
}

function isCommercialOrder(order) {
  const tipo = clean(order.tipo).toLowerCase();
  const assunto = clean(order.assunto).toLowerCase();
  const processo = clean(order.processo).toLowerCase();
  const mensagem = clean(order.mensagem).toLowerCase();
  const primeiraLinha = mensagem.split(/\r?\n/)[0];

  return (
    tipo.includes("comercial") ||
    assunto.includes("comercial") ||
    processo.includes("comercial") ||
    /processo\s*:\s*comercial\b/.test(mensagem) ||
    /^(comercial)\b/.test(primeiraLinha)
  );
}

function remoteOrder(os) {
  return {
    ixcOsId: clean(os.id),
    clienteId: clean(os.id_cliente),
    clienteNome: clean(os.razao || os.cliente_razao || os.nome_cliente || os.cliente),
    endereco: clean(os.endereco || os.endereco_cliente),
    tipo: clean(os.tipo || os.tipo_os || os.assunto),
    assuntoId: clean(os.id_assunto),
    prioridade: clean(os.prioridade),
    protocolo: clean(os.protocolo),
    mensagem: clean(os.mensagem || os.descricao),
    dataAbertura: clean(os.data_abertura),
    dataAgenda: clean(os.data_agenda),
    statusIxc: clean(os.status),
    processo: clean(os.processo || os.processo_nome),
  };
}

async function ensureWorkOrderSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.tecnico_ordens (
      id BIGSERIAL PRIMARY KEY,
      ixc_os_id TEXT NOT NULL UNIQUE,
      cliente_id TEXT,
      cliente_nome TEXT NOT NULL DEFAULT '',
      endereco TEXT NOT NULL DEFAULT '',
      tipo TEXT NOT NULL DEFAULT '',
      assunto_id TEXT NOT NULL DEFAULT '',
      prioridade TEXT NOT NULL DEFAULT '',
      protocolo TEXT NOT NULL DEFAULT '',
      mensagem TEXT NOT NULL DEFAULT '',
      data_abertura TEXT NOT NULL DEFAULT '',
      data_agenda TEXT NOT NULL DEFAULT '',
      status_ixc TEXT NOT NULL DEFAULT 'A',
      tecnico_id TEXT,
      tecnico_nome TEXT,
      estado_interno TEXT NOT NULL DEFAULT 'aberta',
      atribuido_por TEXT,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );


    ALTER TABLE public.tecnico_ordens
      ADD COLUMN IF NOT EXISTS execucao_status TEXT NOT NULL DEFAULT 'nao_iniciada',
      ADD COLUMN IF NOT EXISTS execucao_etapa INTEGER NOT NULL DEFAULT 1,
      ADD COLUMN IF NOT EXISTS execucao_iniciada_em TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS execucao_finalizada_em TIMESTAMPTZ;

    CREATE TABLE IF NOT EXISTS public.tecnico_ordem_etapas (
      id BIGSERIAL PRIMARY KEY,
      ixc_os_id TEXT NOT NULL,
      etapa INTEGER NOT NULL,
      slug TEXT NOT NULL DEFAULT '',
      titulo TEXT NOT NULL DEFAULT '',
      valor TEXT NOT NULL DEFAULT '',
      foto_nome TEXT NOT NULL DEFAULT '',
      foto_mime TEXT NOT NULL DEFAULT '',
      foto_base64 TEXT NOT NULL DEFAULT '',
      dados JSONB NOT NULL DEFAULT '{}'::jsonb,
      atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(ixc_os_id, etapa)
    );

    ALTER TABLE public.tecnico_ordem_etapas
      ADD COLUMN IF NOT EXISTS dados JSONB NOT NULL DEFAULT '{}'::jsonb;

    CREATE INDEX IF NOT EXISTS idx_tecnico_ordem_etapas_os
      ON public.tecnico_ordem_etapas(ixc_os_id, etapa);

    CREATE INDEX IF NOT EXISTS idx_tecnico_ordens_tecnico
      ON public.tecnico_ordens(tecnico_id, atualizado_em DESC);

    CREATE INDEX IF NOT EXISTS idx_tecnico_ordens_estado
      ON public.tecnico_ordens(estado_interno, atualizado_em DESC);
  `);
}

async function enrichClientData(orders) {
  const clientIds = [...new Set(orders.map((order) => clean(order.clienteId)).filter(Boolean))];
  if (!clientIds.length) return orders;

  try {
    const response = await requestIXC("cliente", {
      qtype: "cliente.id",
      query: clientIds.join(","),
      oper: "IN",
      page: "1",
      rp: String(clientIds.length),
      sortname: "cliente.id",
      sortorder: "asc"
    });

    const clients = new Map(
      (response.registros || []).map((client) => [
        clean(client.id),
        {
          nome: clean(client.razao || client.fantasia),
          endereco: clean([
            client.endereco,
            client.numero,
            client.complemento,
            client.bairro,
            client.cidade
          ].filter(Boolean).join(", "))
        }
      ])
    );

    return orders.map((order) => {
      const client = clients.get(clean(order.clienteId));
      if (!client) return order;
      return {
        ...order,
        clienteNome: order.clienteNome || client.nome,
        endereco: order.endereco || client.endereco
      };
    });
  } catch (error) {
    console.warn("IXC nomes das O.S.:", error.message);
    return orders;
  }
}

async function syncOpenOrders() {
  const response = await requestIXC("su_oss_chamado", {
    page: "1",
    rp: "200",
    sortname: "su_oss_chamado.id",
    sortorder: "desc",
    grid_param: JSON.stringify([
      { TB: "su_oss_chamado.status", OP: "=", P: "A" }
    ])
  });

  const remote = await enrichClientData((response.registros || []).map(remoteOrder));
  for (const order of remote) {
    if (isCommercialOrder(order)) continue;
    await pool.query(
      `INSERT INTO public.tecnico_ordens
        (ixc_os_id, cliente_id, cliente_nome, endereco, tipo, assunto_id, prioridade, protocolo, mensagem, data_abertura, data_agenda, status_ixc)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (ixc_os_id) DO UPDATE SET
         cliente_id=EXCLUDED.cliente_id,
         cliente_nome=EXCLUDED.cliente_nome,
         endereco=EXCLUDED.endereco,
         tipo=EXCLUDED.tipo,
         assunto_id=EXCLUDED.assunto_id,
         prioridade=EXCLUDED.prioridade,
         protocolo=EXCLUDED.protocolo,
         mensagem=EXCLUDED.mensagem,
         data_abertura=EXCLUDED.data_abertura,
         data_agenda=EXCLUDED.data_agenda,
         status_ixc=EXCLUDED.status_ixc,
         atualizado_em=NOW()`,
      [
        order.ixcOsId || null,
        order.clienteId || null,
        order.clienteNome,
        order.endereco,
        order.tipo,
        order.assuntoId,
        order.prioridade,
        order.protocolo,
        order.mensagem,
        order.dataAbertura,
        order.dataAgenda,
        order.statusIxc || "A",
      ]
    );
  }

  return remote;
}

async function listOpenOrders() {
  await syncOpenOrders();
  const result = await pool.query(
    `SELECT * FROM public.tecnico_ordens
      WHERE status_ixc = 'A'
        AND COALESCE(mensagem, '') NOT ILIKE '%comercial%'
        AND COALESCE(tipo, '') NOT ILIKE '%comercial%'
      ORDER BY
        CASE WHEN tecnico_id IS NULL OR tecnico_id = '' THEN 0 ELSE 1 END,
        atualizado_em DESC, id DESC`
  );
  return result.rows.map(orderSummary);
}

async function listAssignedOrders(tecnicoId) {
  const result = await pool.query(
    `SELECT * FROM public.tecnico_ordens
      WHERE tecnico_id = $1
      ORDER BY
        CASE WHEN estado_interno = 'em_execucao' THEN 0 ELSE 1 END,
        data_agenda ASC NULLS LAST, atualizado_em DESC`,
    [clean(tecnicoId)]
  );
  return result.rows.map(orderSummary);
}


async function getOrderExecution(ixcOsId) {
  const orderResult = await pool.query(
    `SELECT * FROM public.tecnico_ordens WHERE ixc_os_id = $1`,
    [clean(ixcOsId)]
  );
  const row = orderResult.rows[0];
  if (!row) return null;

  const stagesResult = await pool.query(
    `SELECT etapa, slug, titulo, valor, foto_nome, foto_mime, foto_base64, dados, atualizado_em
       FROM public.tecnico_ordem_etapas
      WHERE ixc_os_id = $1
      ORDER BY etapa ASC`,
    [clean(ixcOsId)]
  );
  const saved = new Map(stagesResult.rows.map((stage) => [Number(stage.etapa), stage]));
  const etapas = INSTALLATION_STAGES.map((definition) => {
    const stage = saved.get(definition.id);
    return {
      ...definition,
      concluida: Boolean(stage && clean(stage.foto_base64)),
      valor: stage ? clean(stage.valor) : "",
      fotoNome: stage ? clean(stage.foto_nome) : "",
      fotoMime: stage ? clean(stage.foto_mime) : "",
      fotoBase64: stage ? clean(stage.foto_base64) : "",
      dados: stage?.dados || {},
      atualizadoEm: stage?.atualizado_em || null,
    };
  });

  return {
    ordem: orderSummary(row),
    etapas,
  };
}

async function startOrderExecution(ixcOsId, tecnicoId) {
  const result = await pool.query(
    `UPDATE public.tecnico_ordens
        SET estado_interno = 'em_execucao',
            execucao_status = 'em_execucao',
            execucao_iniciada_em = COALESCE(execucao_iniciada_em, NOW()),
            atualizado_em = NOW()
      WHERE ixc_os_id = $1
        AND tecnico_id = $2
        AND status_ixc = 'A'
      RETURNING *`,
    [clean(ixcOsId), clean(tecnicoId)]
  );
  if (!result.rows[0]) {
    const error = new Error("ordem_nao_atribuida");
    error.code = "ordem_nao_atribuida";
    throw error;
  }
  return orderSummary(result.rows[0]);
}

async function saveOrderStage(ixcOsId, tecnicoId, etapa, input = {}) {
  const stageId = Number(etapa);
  const definition = INSTALLATION_STAGES.find((item) => item.id === stageId);
  if (!definition) {
    const error = new Error("etapa_invalida");
    error.code = "etapa_invalida";
    throw error;
  }

  const orderResult = await pool.query(
    `SELECT * FROM public.tecnico_ordens
      WHERE ixc_os_id = $1 AND tecnico_id = $2`,
    [clean(ixcOsId), clean(tecnicoId)]
  );
  if (!orderResult.rows[0]) {
    const error = new Error("ordem_nao_atribuida");
    error.code = "ordem_nao_atribuida";
    throw error;
  }

  const fotoBase64 = clean(input.fotoBase64);
  if (!fotoBase64) {
    const error = new Error("foto_obrigatoria");
    error.code = "foto_obrigatoria";
    throw error;
  }

  const valor = clean(input.valor);
  const fotoNome = clean(input.fotoNome);
  const fotoMime = clean(input.fotoMime);
  const dados = input.dados && typeof input.dados === "object" ? input.dados : {};
  if (stageId === 11 && (!clean(dados.wifiNome) || !clean(dados.wifiSenha))) {
    const error = new Error("wifi_dados_obrigatorios");
    error.code = "wifi_dados_obrigatorios";
    throw error;
  }

  await pool.query(
    `INSERT INTO public.tecnico_ordem_etapas
      (ixc_os_id, etapa, slug, titulo, valor, foto_nome, foto_mime, foto_base64, dados)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (ixc_os_id, etapa) DO UPDATE SET
       slug=EXCLUDED.slug,
       titulo=EXCLUDED.titulo,
       valor=EXCLUDED.valor,
       foto_nome=EXCLUDED.foto_nome,
       foto_mime=EXCLUDED.foto_mime,
       foto_base64=EXCLUDED.foto_base64,
       dados=EXCLUDED.dados,
       atualizado_em=NOW()`,
    [clean(ixcOsId), stageId, definition.slug, definition.title, valor, fotoNome, fotoMime, fotoBase64, JSON.stringify(dados)]
  );

  const result = await pool.query(
    `UPDATE public.tecnico_ordens
        SET estado_interno = 'em_execucao',
            execucao_status = 'em_execucao',
            execucao_etapa = GREATEST(execucao_etapa, $2),
            execucao_iniciada_em = COALESCE(execucao_iniciada_em, NOW()),
            atualizado_em = NOW()
      WHERE ixc_os_id = $1 AND tecnico_id = $3
      RETURNING *`,
    [clean(ixcOsId), Math.min(stageId + 1, INSTALLATION_STAGES.length), clean(tecnicoId)]
  );

  return {
    ordem: orderSummary(result.rows[0]),
    etapa: {
      ...definition,
      concluida: true,
      valor,
      fotoNome,
      fotoMime,
      fotoBase64,
      dados,
    },
  };
}

async function finishOrderExecution(ixcOsId, tecnicoId) {
  const savedResult = await pool.query(
    `SELECT etapa FROM public.tecnico_ordem_etapas WHERE ixc_os_id = $1`,
    [clean(ixcOsId)]
  );
  const saved = new Set(savedResult.rows.map((row) => Number(row.etapa)));
  const missing = INSTALLATION_STAGES
    .filter((stage) => !saved.has(stage.id))
    .map((stage) => stage.id);

  if (missing.length) {
    const error = new Error("etapas_incompletas");
    error.code = "etapas_incompletas";
    error.missing = missing;
    throw error;
  }

  const result = await pool.query(
    `UPDATE public.tecnico_ordens
        SET estado_interno = 'concluida',
            execucao_status = 'concluida',
            execucao_etapa = $2,
            execucao_finalizada_em = NOW(),
            atualizado_em = NOW()
      WHERE ixc_os_id = $1 AND tecnico_id = $3
      RETURNING *`,
    [clean(ixcOsId), INSTALLATION_STAGES.length, clean(tecnicoId)]
  );
  if (!result.rows[0]) {
    const error = new Error("ordem_nao_atribuida");
    error.code = "ordem_nao_atribuida";
    throw error;
  }
  return orderSummary(result.rows[0]);
}



function testPhoto(stage) {
  const title = "TESTE • Etapa " + stage + " • Registro demonstrativo";
  const svg = "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"1280\" height=\"800\" viewBox=\"0 0 1280 800\"><rect width=\"1280\" height=\"800\" fill=\"#10271a\"/><rect x=\"42\" y=\"42\" width=\"1196\" height=\"716\" rx=\"28\" fill=\"none\" stroke=\"#3ed481\" stroke-width=\"4\"/><text x=\"640\" y=\"365\" text-anchor=\"middle\" font-family=\"Arial\" font-size=\"42\" fill=\"#eafff0\">" + title + "</text><text x=\"640\" y=\"430\" text-anchor=\"middle\" font-family=\"Arial\" font-size=\"24\" fill=\"#9cd9ad\">O.S. de teste • não é uma foto real</text></svg>";
  return "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64");
}

async function getSmartoltTestSeed() {
  let first = null;
  try {
    const body = await smartoltRequest("/api/onu/get_all_onus_details?page=1&page_size=100");
    const onus = Array.isArray(body.onus) ? body.onus : Array.isArray(body.response) ? body.response : [];
    first = onus.find((item) => clean(item.odb_name || item.odb)) || onus[0] || null;
  } catch (error) {
    first = null;
  }

  const ctoName = clean(first?.odb_name || first?.odb);
  let smartolt = { ctoNome: ctoName, mediaDbm: null, leituras: 0, onus: [] };
  if (ctoName) {
    try {
      smartolt = await fetchSmartoltCtoSignals(ctoName);
    } catch (error) {
      smartolt = { ctoNome: ctoName, mediaDbm: null, leituras: 0, onus: [], erro: error.code || error.message };
    }
  }

  const media = Number.isFinite(Number(smartolt.mediaDbm)) ? Number(smartolt.mediaDbm) : null;
  const realSignal = parseDbm(first?.signal_1310 || first?.signal);
  const ctoSignal = media ?? realSignal ?? -18.2;
  const clientSignal = Number((ctoSignal - 3.2).toFixed(2));

  return {
    ctoName: ctoName || "CTO-TESTE-SMARTOLT",
    ctoSignal,
    clientSignal,
    media,
    leituras: Number(smartolt.leituras || 0),
    realSource: Boolean(ctoName),
  };
}

async function createTestOrder() {
  const testId = "TEST-FIBRA-REAL-" + Date.now();
  const seed = await getSmartoltTestSeed();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const result = await client.query(
      `INSERT INTO public.tecnico_ordens
        (ixc_os_id, cliente_id, cliente_nome, endereco, tipo, assunto_id, prioridade, protocolo, mensagem, data_abertura, data_agenda, status_ixc, tecnico_id, tecnico_nome, estado_interno, execucao_status, execucao_etapa, execucao_iniciada_em, execucao_finalizada_em)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'concluida','concluida',11,NOW(),NOW())
       RETURNING *`,
      [
        testId,
        "999999",
        "CLIENTE TESTE • DADOS REAIS SMARTOLT",
        "ENDEREÇO DE TESTE • NÃO É CLIENTE REAL",
        "INSTALAÇÃO FIBRA • TESTE",
        "INSTALAÇÃO FIBRA",
        "normal",
        "TESTE-" + testId,
        "TESTE CONTROLADO: CTO e média consultadas na SmartOLT. A perda do cliente foi simulada em -3,20 dB para validar os alertas do painel.",
        new Date().toISOString(),
        "",
        "A",
        "TESTE",
        "Técnico de Teste"
      ]
    );

    const values = new Map([
      [1, "PATRIMONIO-TESTE-001"],
      [2, ""],
      [3, seed.clientSignal.toFixed(2) + " dBm"],
      [4, ""],
      [5, seed.ctoName],
      [6, seed.ctoSignal.toFixed(2) + " dBm"],
      [7, "Download 950 Mbps • Upload 480 Mbps • teste demonstrativo"],
      [8, ""],
      [9, ""],
      [10, "LACRE-TESTE-001 • localização demonstrativa"],
      [11, ""],
    ]);

    for (const definition of INSTALLATION_STAGES) {
      const dados = definition.id === 11
        ? { wifiNome: "FLASH-TESTE-SMARTOLT", wifiSenha: "Teste@12345" }
        : {};
      const foto = testPhoto(definition.id);
      await client.query(
        `INSERT INTO public.tecnico_ordem_etapas
          (ixc_os_id, etapa, slug, titulo, valor, foto_nome, foto_mime, foto_base64, dados)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          testId,
          definition.id,
          definition.slug,
          definition.title,
          values.get(definition.id) || "",
          "teste-etapa-" + definition.id + ".svg",
          "image/svg+xml",
          foto,
          JSON.stringify(dados),
        ]
      );
    }

    await client.query("COMMIT");
    return {
      ...orderSummary(result.rows[0]),
      testeSmartolt: {
        cto: seed.ctoName,
        mediaDbm: seed.media,
        leituras: seed.leituras,
        fonteRealEncontrada: seed.realSource,
        perdaSimuladaDb: 3.2,
      },
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function deleteTestOrder(ixcOsId) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM public.tecnico_ordem_etapas WHERE ixc_os_id = $1", [clean(ixcOsId)]);
    const result = await client.query(
      "DELETE FROM public.tecnico_ordens WHERE ixc_os_id = $1 AND ixc_os_id LIKE 'TEST-%' RETURNING id",
      [clean(ixcOsId)]
    );
    await client.query("COMMIT");
    return Boolean(result.rows[0]);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function assignOrder(ixcOsId, technician, assignedBy) {
  const result = await pool.query(
    `UPDATE public.tecnico_ordens
        SET tecnico_id = $2,
            tecnico_nome = $3,
            estado_interno = 'atribuida',
            atribuido_por = $4,
            atualizado_em = NOW()
      WHERE ixc_os_id = $1
      RETURNING *`,
    [clean(ixcOsId), clean(technician.pontoId), clean(technician.nome), clean(assignedBy)]
  );
  return result.rows[0] ? orderSummary(result.rows[0]) : null;
}

module.exports = {
  ensureWorkOrderSchema,
  listOpenOrders,
  listAssignedOrders,
  assignOrder,
  getOrderExecution,
  startOrderExecution,
  saveOrderStage,
  finishOrderExecution,
  createTestOrder,
  deleteTestOrder,
  validateOrderSignal,
};
