const crypto = require("crypto");
const { Pool } = require("pg");
const { db } = require("../config/env");
const { requestIXC } = require("./ixc.service");

const pool = new Pool(db);

function clean(value) {
  return value == null ? "" : String(value).trim();
}

function normalizeDocument(value) {
  return clean(value).replace(/\D/g, "");
}

function appPasswordIsValid(value) {
  return /^[\x21-\x7E]{8,64}$/.test(String(value || ""));
}

const PLAN_CHANGE_OPTIONS = {
  fibra: ["300 MB", "500 MB", "700 MB", "600 MB", "800 MB", "900 MB", "1 Giga"],
  fibra_mista: ["30 MB", "200 MB", "500 MB", "50 MB", "100 MB"],
  radio: ["20 MB", "30 MB", "50 MB"],
};

function normalizePlanService(value) {
  return clean(value).toLowerCase().replace(/\s+/g, "_");
}

function validatePlanChangePayload(input = {}) {
  const modeloServico = normalizePlanService(input.modeloServico);
  const banda = clean(input.banda);
  const availableBands = PLAN_CHANGE_OPTIONS[modeloServico];

  if (!availableBands || !availableBands.includes(banda)) {
    throw new Error("plano_solicitado_invalido");
  }

  return { modeloServico, banda };
}

function encryptionKey() {
  return crypto.createHash("sha256")
    .update(String(process.env.AUTH_SECRET || process.env.IXC_PASSWORD || "flash-request-key"))
    .digest();
}

function encryptSecret(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const data = Buffer.concat([cipher.update(String(value), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, data].map((item) => item.toString("base64url")).join(".");
}

function decryptSecret(value) {
  const [ivValue, tagValue, dataValue] = String(value || "").split(".");
  if (!ivValue || !tagValue || !dataValue) return "";
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(ivValue, "base64url"));
  decipher.setAuthTag(Buffer.from(tagValue, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(dataValue, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

function requestStatus(status) {
  const value = clean(status).toLowerCase();
  if (value === "concluida" || value === "finalizada") return "concluida";
  if (value === "cancelada") return "cancelada";
  if (value === "os_vinculada") return "os_vinculada";
  if (value === "em_execucao") return "em_execucao";
  return "solicitada";
}

function requestSummary(row, includeCredentials = false) {
  const dados = row.dados || {};
  const result = {
    id: String(row.id),
    tipo: clean(row.tipo),
    clienteId: clean(row.cliente_id),
    clienteNome: clean(row.cliente_nome),
    cpfCnpj: clean(row.cpf_cnpj),
    endereco: clean(row.endereco),
    status: requestStatus(row.status),
    ixcOsId: clean(row.ixc_os_id),
    tecnicoId: clean(row.tecnico_id),
    tecnicoNome: clean(row.tecnico_nome),
    novoNome: clean(dados.novoNome),
    modeloServico: clean(dados.modeloServico),
    banda: clean(dados.banda),
    solicitadoEm: row.solicitado_em,
    osVinculadaEm: row.os_vinculada_em,
    concluidaEm: row.concluida_em,
    liberadaEm: row.liberada_em,
    bloqueioAte: row.bloqueio_ate,
    atualizadoEm: row.atualizado_em,
  };

  if (includeCredentials && row.status === "concluida") {
    result.novaSenha = decryptSecret(dados.novaSenhaProtegida);
  }

  return result;
}

async function ensureCustomerRequestSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.cliente_app_contas (
      cliente_id TEXT PRIMARY KEY,
      cpf_cnpj TEXT NOT NULL DEFAULT '',
      senha_hash TEXT NOT NULL,
      senha_salt TEXT NOT NULL,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.cliente_solicitacoes (
      id BIGSERIAL PRIMARY KEY,
      tipo TEXT NOT NULL,
      cliente_id TEXT NOT NULL,
      cliente_nome TEXT NOT NULL DEFAULT '',
      cpf_cnpj TEXT NOT NULL DEFAULT '',
      endereco TEXT NOT NULL DEFAULT '',
      dados JSONB NOT NULL DEFAULT '{}'::jsonb,
      status TEXT NOT NULL DEFAULT 'solicitada',
      ixc_os_id TEXT,
      tecnico_id TEXT,
      tecnico_nome TEXT,
      solicitado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      os_vinculada_em TIMESTAMPTZ,
      concluida_em TIMESTAMPTZ,
      liberada_em TIMESTAMPTZ,
      bloqueio_ate TIMESTAMPTZ,
      atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_cliente_solicitacoes_status
      ON public.cliente_solicitacoes(status, atualizado_em DESC);

    CREATE INDEX IF NOT EXISTS idx_cliente_solicitacoes_cliente
      ON public.cliente_solicitacoes(cliente_id, tipo, atualizado_em DESC);

    CREATE INDEX IF NOT EXISTS idx_cliente_solicitacoes_os
      ON public.cliente_solicitacoes(ixc_os_id);
  `);
}

function hashPassword(password, salt = crypto.randomBytes(16).toString("base64url")) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString("base64url");
  return { hash, salt };
}

async function customerAppAccountConfigured(clienteId, cpfCnpj) {
  const result = await pool.query(
    `SELECT cpf_cnpj
       FROM public.cliente_app_contas
      WHERE cliente_id = $1
      LIMIT 1`,
    [clean(clienteId)]
  );
  return Boolean(result.rows[0] && normalizeDocument(result.rows[0].cpf_cnpj) === normalizeDocument(cpfCnpj));
}

async function findIxcCustomerByDocument(cpfCnpj) {
  const document = normalizeDocument(cpfCnpj);
  const formatted = document.length === 11
    ? document.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4")
    : document.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
  for (const query of [document, formatted]) {
    const response = await requestIXC("cliente", {
      qtype: "cliente.cnpj_cpf",
      query,
      oper: "=",
      page: "1",
      rp: "5",
      sortname: "cliente.id",
      sortorder: "desc",
    });
    const customer = (response.registros || [])[0];
    if (customer) return customer;
  }
  return null;
}

async function setCustomerAppPassword(clienteId, cpfCnpj, senhaApp) {
  const document = normalizeDocument(cpfCnpj);
  if (!clean(clienteId) || ![11, 14].includes(document.length)) throw new Error("credenciais_obrigatorias");
  if (!appPasswordIsValid(senhaApp)) throw new Error("senha_app_invalida");

  const customer = await findIxcCustomerByDocument(document);
  if (!customer || clean(customer.id) !== clean(clienteId)) throw new Error("credenciais_invalidas");

  if (await customerAppAccountConfigured(clienteId, document)) {
    throw new Error("conta_senha_ja_configurada");
  }

  const { hash, salt } = hashPassword(senhaApp);
  await pool.query(
    `INSERT INTO public.cliente_app_contas (cliente_id, cpf_cnpj, senha_hash, senha_salt)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (cliente_id) DO NOTHING`,
    [clean(clienteId), document, hash, salt]
  );
  return true;
}

async function verifyCustomerAppPassword(clienteId, cpfCnpj, senhaApp) {
  const password = String(senhaApp || "");
  if (!clean(clienteId) || !clean(cpfCnpj) || !password) throw new Error("credenciais_obrigatorias");

  const result = await pool.query(
    `SELECT cpf_cnpj, senha_hash, senha_salt
       FROM public.cliente_app_contas
      WHERE cliente_id = $1
      LIMIT 1`,
    [clean(clienteId)]
  );
  const account = result.rows[0];
  if (!account || normalizeDocument(account.cpf_cnpj) !== normalizeDocument(cpfCnpj)) {
    throw new Error("credenciais_invalidas");
  }

  const calculated = crypto.scryptSync(password, account.senha_salt, 64);
  const stored = Buffer.from(account.senha_hash, "base64url");
  if (stored.length !== calculated.length || !crypto.timingSafeEqual(stored, calculated)) {
    throw new Error("credenciais_invalidas");
  }
}

function validateWifiPayload(input = {}) {
  const novoNome = clean(input.novoNome);
  const novaSenha = String(input.novaSenha || "");

  if (!novoNome || !novaSenha) throw new Error("dados_rede_obrigatorios");
  if (!/^[A-Za-z0-9._-]{1,32}$/.test(novoNome)) throw new Error("nome_wifi_invalido");
  if (!/^[\x21-\x7E]{8,63}$/.test(novaSenha)) throw new Error("senha_wifi_invalida");

  return { novoNome, novaSenha };
}

async function createWifiRequest(input = {}) {
  const clienteId = clean(input.clienteId);
  const clienteNome = clean(input.clienteNome);
  const cpfCnpj = clean(input.cpfCnpj);
  const endereco = clean(input.endereco);
  const { novoNome, novaSenha } = validateWifiPayload(input);

  if (!clienteId || !cpfCnpj) throw new Error("cliente_nao_identificado");
  await verifyCustomerAppPassword(clienteId, cpfCnpj, input.senhaApp);

  const active = await pool.query(
    `SELECT id FROM public.cliente_solicitacoes
      WHERE cliente_id = $1
        AND tipo = 'alteracao_rede_wifi'
        AND status IN ('solicitada', 'os_vinculada', 'em_execucao')
      LIMIT 1`,
    [clienteId]
  );
  if (active.rows[0]) throw new Error("solicitacao_rede_em_andamento");

  const recent = await pool.query(
    `SELECT bloqueio_ate FROM public.cliente_solicitacoes
      WHERE cliente_id = $1
        AND tipo = 'alteracao_rede_wifi'
        AND status = 'concluida'
      ORDER BY concluida_em DESC NULLS LAST
      LIMIT 1`,
    [clienteId]
  );
  if (recent.rows[0]?.bloqueio_ate && new Date(recent.rows[0].bloqueio_ate) > new Date()) {
    const error = new Error("alteracao_rede_bloqueada");
    error.bloqueioAte = recent.rows[0].bloqueio_ate;
    throw error;
  }

  const result = await pool.query(
    `INSERT INTO public.cliente_solicitacoes
      (tipo, cliente_id, cliente_nome, cpf_cnpj, endereco, dados)
     VALUES ('alteracao_rede_wifi', $1, $2, $3, $4, $5::jsonb)
     RETURNING *`,
    [
      clienteId,
      clienteNome,
      cpfCnpj,
      endereco,
      JSON.stringify({ novoNome, novaSenhaProtegida: encryptSecret(novaSenha) }),
    ]
  );

  return requestSummary(result.rows[0]);
}

async function createPlanChangeRequest(input = {}) {
  const clienteId = clean(input.clienteId);
  const clienteNome = clean(input.clienteNome);
  const cpfCnpj = clean(input.cpfCnpj);
  const endereco = clean(input.endereco);
  const { modeloServico, banda } = validatePlanChangePayload(input);

  if (!clienteId || !cpfCnpj) throw new Error("cliente_nao_identificado");

  const active = await pool.query(
    `SELECT id FROM public.cliente_solicitacoes
      WHERE cliente_id = $1
        AND tipo = 'troca_plano'
        AND status IN ('solicitada', 'os_vinculada', 'em_execucao')
      LIMIT 1`,
    [clienteId]
  );
  if (active.rows[0]) throw new Error("solicitacao_plano_em_andamento");

  const result = await pool.query(
    `INSERT INTO public.cliente_solicitacoes
      (tipo, cliente_id, cliente_nome, cpf_cnpj, endereco, dados)
     VALUES ('troca_plano', $1, $2, $3, $4, $5::jsonb)
     RETURNING *`,
    [
      clienteId,
      clienteNome,
      cpfCnpj,
      endereco,
      JSON.stringify({ modeloServico, banda }),
    ]
  );

  return requestSummary(result.rows[0]);
}

async function listCustomerRequests(status = "") {
  const filter = clean(status).toLowerCase();
  const params = [];
  let where = "WHERE tipo IN ('alteracao_rede_wifi', 'troca_plano')";
  if (filter && filter !== "todos") {
    params.push(filter);
    where += ` AND status = $${params.length}`;
  }

  const result = await pool.query(
    `SELECT * FROM public.cliente_solicitacoes
      ${where}
      ORDER BY
        CASE status
          WHEN 'solicitada' THEN 1
          WHEN 'os_vinculada' THEN 2
          WHEN 'em_execucao' THEN 3
          WHEN 'concluida' THEN 4
          ELSE 5
        END,
        atualizado_em DESC`,
    params
  );
  return result.rows.map((row) => requestSummary(row));
}

async function getCustomerRequest(clienteId, cpfCnpj, senhaApp) {
  await verifyCustomerAppPassword(clienteId, cpfCnpj, senhaApp);
  const result = await pool.query(
    `SELECT * FROM public.cliente_solicitacoes
      WHERE cliente_id = $1 AND tipo = 'alteracao_rede_wifi'
      ORDER BY atualizado_em DESC
      LIMIT 1`,
    [clean(clienteId)]
  );
  return result.rows[0] ? requestSummary(result.rows[0], true) : null;
}

async function getCustomerPlanRequest(clienteId, cpfCnpj) {
  const result = await pool.query(
    `SELECT * FROM public.cliente_solicitacoes
      WHERE cliente_id = $1
        AND tipo = 'troca_plano'
      ORDER BY atualizado_em DESC
      LIMIT 1`,
    [clean(clienteId)]
  );
  const row = result.rows[0];
  if (!row) return null;
  if (normalizeDocument(row.cpf_cnpj) !== normalizeDocument(cpfCnpj)) {
    throw new Error("credenciais_invalidas");
  }
  return requestSummary(row);
}

async function linkCustomerRequest(id, ixcOsId, user) {
  const osId = clean(ixcOsId);
  if (!osId) throw new Error("id_os_obrigatorio");

  const result = await pool.query(
    `UPDATE public.cliente_solicitacoes
        SET ixc_os_id = $2,
            status = 'os_vinculada',
            tecnico_id = $3,
            tecnico_nome = $4,
            os_vinculada_em = NOW(),
            atualizado_em = NOW()
      WHERE id = $1
        AND tipo IN ('alteracao_rede_wifi', 'troca_plano')
        AND status IN ('solicitada', 'os_vinculada')
      RETURNING *`,
    [String(id), osId, clean(user?.pontoId), clean(user?.nome)]
  );
  return result.rows[0] ? requestSummary(result.rows[0]) : null;
}

async function syncCustomerRequestStatuses(clienteId = "") {
  const params = [];
  let where = `WHERE tipo IN ('alteracao_rede_wifi', 'troca_plano')
        AND ixc_os_id IS NOT NULL
        AND status IN ('os_vinculada', 'em_execucao')`;
  if (clean(clienteId)) {
    params.push(clean(clienteId));
    where += ` AND cliente_id = ${params.length}`;
  }

  const result = await pool.query(
    `SELECT * FROM public.cliente_solicitacoes
      ${where}`,
    params
  );

  for (const row of result.rows) {
    try {
      const response = await requestIXC("su_oss_chamado", {
        qtype: "su_oss_chamado.id",
        query: clean(row.ixc_os_id),
        oper: "=",
        page: "1",
        rp: "1",
        sortname: "su_oss_chamado.id",
        sortorder: "desc",
      });
      const os = response.registros?.[0];
      if (!os) continue;

      const status = clean(os.status).toLowerCase();
      if (["f", "finalizado", "finalizada", "e", "encerrado", "encerrada"].includes(status)) {
        await pool.query(
          `UPDATE public.cliente_solicitacoes
              SET status = 'concluida',
                  concluida_em = COALESCE(concluida_em, NOW()),
                  liberada_em = COALESCE(liberada_em, NOW()),
                  bloqueio_ate = COALESCE(bloqueio_ate, NOW() + INTERVAL '30 days'),
                  atualizado_em = NOW()
            WHERE id = $1`,
          [row.id]
        );
      } else if (["c", "cancelado", "cancelada"].includes(status)) {
        await pool.query(
          `UPDATE public.cliente_solicitacoes
              SET status = 'cancelada', atualizado_em = NOW()
            WHERE id = $1`,
          [row.id]
        );
      } else if (row.status !== "em_execucao") {
        await pool.query(
          `UPDATE public.cliente_solicitacoes
              SET status = 'em_execucao', atualizado_em = NOW()
            WHERE id = $1`,
          [row.id]
        );
      }
    } catch (error) {
      console.warn("Solicitação de rede:", error.message);
    }
  }
}

module.exports = {
  ensureCustomerRequestSchema,
  createWifiRequest,
  createPlanChangeRequest,
  verifyCustomerAppPassword,
  customerAppAccountConfigured,
  setCustomerAppPassword,
  listCustomerRequests,
  getCustomerRequest,
  getCustomerPlanRequest,
  linkCustomerRequest,
  syncCustomerRequestStatuses,
};
