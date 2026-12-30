const crypto = require("crypto");
const { Pool } = require("pg");
const { db } = require("../config/env");
const { authUser, createToken } = require("./auth.service");
const { sendCommercialInviteEmail } = require("./email.service");
const { openOpaAction } = require("./opa.service");

const pool = new Pool(db);
const COMMERCIAL_ROLES = new Set(["admin", "gestor", "vendedor"]);

function clean(value) { return value == null ? "" : String(value).trim(); }

function readPayloadPath(value, path) {
  return path.split(".").reduce((current, key) => {
    if (!current || typeof current !== "object") return undefined;
    return current[key];
  }, value);
}
function firstPayloadValue(input, paths) {
  for (const path of paths) {
    const value = readPayloadPath(input, path);
    if (value == null || typeof value === "object") continue;
    const normalized = clean(value);
    if (normalized) return normalized;
  }
  return "";
}
function findPayloadPhone(input) {
  const queue = [input];
  const visited = new Set();
  while (queue.length) {
    const current = queue.shift();
    if (!current || typeof current !== "object" || visited.has(current)) continue;
    visited.add(current);
    for (const [key, value] of Object.entries(current)) {
      if (value && typeof value === "object") {
        queue.push(value);
        continue;
      }
      if (!/(telefone|phone|celular|whatsapp|mobile)/i.test(key)) continue;
      if (typeof value !== "string" && typeof value !== "number") continue;
      const digits = String(value).replace(/\D/g, "");
      if (digits.length >= 10) return clean(value);
    }
  }
  return "";
}
function phoneVariants(value) {
  const digits = clean(value).replace(/\D/g, "");
  if (!digits) return [];
  const variants = new Set([digits]);
  if (digits.startsWith("55") && digits.length > 11) variants.add(digits.slice(2));
  if ((digits.length === 10 || digits.length === 11) && !digits.startsWith("55")) variants.add("55" + digits);
  if (digits.length > 11) variants.add(digits.slice(-11));
  return [...variants];
}
function extractOpaIdentifiers(input) {
  return {
    contactId: firstPayloadValue(input, [
      "contactId", "contatoId", "contact.id", "contact._id", "contato.id", "contato._id",
      "cliente.contato.id", "cliente.contato._id", "customer.contact.id", "customer.contact._id",
      "atendimento.contato.id", "atendimento.contact.id", "lead.id"
    ]),
    atendimentoId: firstPayloadValue(input, [
      "atendimentoId", "customerServiceId", "idAtendimento", "id_atendimento",
      "atendimento.id", "atendimento._id", "customerService.id", "customerService._id",
      "customer_service.id", "customer_service._id"
    ]),
    clienteId: firstPayloadValue(input, [
      "clienteId", "id_cliente", "idCliente", "customerId", "customer_id",
      "cliente.id", "cliente._id", "customer.id", "customer._id",
      "lead.clienteId", "lead.idCliente"
    ]),
    telefone: firstPayloadValue(input, [
      "telefone", "phone", "celular", "whatsapp", "contato.telefone", "contato.celular",
      "contato.celularCompleto", "contato.whatsapp", "contact.phone", "contact.telefone",
      "contact.mobile", "customer.phone", "customer.telefone", "cliente.telefone",
      "cliente.celular", "lead.telefone"
    ]) || findPayloadPhone(input)
  };
}
function opaLinkFields(input, ids) {
  const fields = { ...jsonValue(input.campos) };
  if (ids.contactId) fields.opaContactId = ids.contactId;
  if (ids.atendimentoId) fields.opaAtendimentoId = ids.atendimentoId;
  if (ids.clienteId) fields.opaClienteId = ids.clienteId;
  if (ids.telefone) fields.opaTelefoneEvento = ids.telefone;
  const event = firstPayloadValue(input, ["evento", "event", "tipo", "type", "status"]);
  if (event) fields.opaUltimoEvento = event;
  fields.opaVinculadoPor = "webhook";
  fields.opaVinculadoEm = new Date().toISOString();
  return fields;
}

function passwordHash(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(String(password), salt, 64, { N: 16384, r: 8, p: 1 });
  return "scrypt$" + salt + "$" + derived.toString("hex");
}
function passwordMatches(password, stored) {
  const [algorithm, salt, expected] = String(stored || "").split("$");
  if (algorithm !== "scrypt" || !salt || !expected) return false;
  const actual = crypto.scryptSync(String(password), salt, 64, { N: 16384, r: 8, p: 1 });
  const expectedBuffer = Buffer.from(expected, "hex");
  return expectedBuffer.length === actual.length && crypto.timingSafeEqual(expectedBuffer, actual);
}
function inviteTokenHash(token) {
  return crypto.createHash("sha256").update(String(token || "")).digest("hex");
}
function inviteTtlHours() {
  const value = Number(process.env.COMMERCIAL_INVITE_TTL_HOURS || 48);
  return Number.isFinite(value) && value > 0 ? Math.min(value, 168) : 48;
}
function validEmail(value) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean(value)); }
function jsonValue(value) { return value && typeof value === "object" ? value : {}; }
function normalizeRole(value) { const role = clean(value).toLowerCase(); return COMMERCIAL_ROLES.has(role) ? role : "vendedor"; }
function numberValue(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const raw = clean(value).replace(/\s/g, "");
  if (!raw) return 0;
  const normalized = raw.includes(",") ? raw.replace(/\./g, "").replace(",", ".") : raw;
  const result = Number(normalized);
  return Number.isFinite(result) ? result : 0;
}

function userSummary(row) { return { id: String(row.id), pontoId: clean(row.ponto_id), nome: clean(row.nome), email: clean(row.email), perfil: normalizeRole(row.perfil), ativo: Boolean(row.ativo), senhaCriada: Boolean(row.senha_hash), conviteEnviadoEm: row.convite_enviado_em || null }; }
function funnelSummary(row) { return { id: String(row.id), nome: clean(row.nome), slug: clean(row.slug), ativo: Boolean(row.ativo) }; }
function stageSummary(row) { return { id: String(row.id), funilId: String(row.funil_id), nome: clean(row.nome), cor: clean(row.cor), posicao: Number(row.posicao) || 0 }; }
function leadSummary(row) { return { id: String(row.id), nome: clean(row.nome), empresa: clean(row.empresa), telefone: clean(row.telefone), email: clean(row.email), origem: clean(row.origem), opaContactId: clean(row.opa_contact_id), opaAtendimentoId: clean(row.opa_atendimento_id), opaClienteId: clean(row.opa_cliente_id), campos: row.campos || {}, criadoEm: row.criado_em }; }
function dealSummary(row) { return { id: String(row.id), leadId: String(row.lead_id), funilId: String(row.funil_id), etapaId: String(row.etapa_id), titulo: clean(row.titulo), valor: Number(row.valor) || 0, prioridade: clean(row.prioridade) || "normal", responsavelId: row.responsavel_id ? String(row.responsavel_id) : "", responsavelNome: clean(row.responsavel_nome), leadNome: clean(row.lead_nome), leadEmpresa: clean(row.lead_empresa), etapaNome: clean(row.etapa_nome), opaResumo: clean(row.opa_resumo), proximaAcao: clean(row.proxima_acao), campos: row.campos || {}, criadoEm: row.criado_em, atualizadoEm: row.atualizado_em }; }
function activitySummary(row) { return { id: String(row.id), negocioId: row.negocio_id ? String(row.negocio_id) : "", leadId: row.lead_id ? String(row.lead_id) : "", usuarioId: row.usuario_id ? String(row.usuario_id) : "", usuarioNome: clean(row.usuario_nome), negocioTitulo: clean(row.negocio_titulo), tipo: clean(row.tipo), titulo: clean(row.titulo), resumo: clean(row.resumo), prazo: row.prazo, concluida: Boolean(row.concluida), criadoEm: row.criado_em, dados: row.dados || {} }; }

async function ensureCommercialSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.comercial_usuarios (
      id BIGSERIAL PRIMARY KEY,
      ponto_id TEXT NOT NULL UNIQUE,
      nome TEXT NOT NULL DEFAULT '',
      perfil TEXT NOT NULL DEFAULT 'vendedor',
      ativo BOOLEAN NOT NULL DEFAULT TRUE,
      email TEXT NOT NULL DEFAULT '',
      senha_hash TEXT,
      convite_token_hash TEXT,
      convite_expira_em TIMESTAMPTZ,
      convite_enviado_em TIMESTAMPTZ,
      senha_criada_em TIMESTAMPTZ,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT comercial_usuarios_perfil_check CHECK (perfil IN ('admin', 'gestor', 'vendedor'))
    );
    ALTER TABLE public.comercial_usuarios
      ADD COLUMN IF NOT EXISTS email TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS senha_hash TEXT,
      ADD COLUMN IF NOT EXISTS convite_token_hash TEXT,
      ADD COLUMN IF NOT EXISTS convite_expira_em TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS convite_enviado_em TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS senha_criada_em TIMESTAMPTZ;
    CREATE TABLE IF NOT EXISTS public.comercial_funis (
      id BIGSERIAL PRIMARY KEY,
      nome TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      ativo BOOLEAN NOT NULL DEFAULT TRUE,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS public.comercial_etapas (
      id BIGSERIAL PRIMARY KEY,
      funil_id BIGINT NOT NULL REFERENCES public.comercial_funis(id) ON DELETE CASCADE,
      nome TEXT NOT NULL,
      cor TEXT NOT NULL DEFAULT '#2563eb',
      posicao INTEGER NOT NULL DEFAULT 0,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS public.comercial_leads (
      id BIGSERIAL PRIMARY KEY,
      nome TEXT NOT NULL DEFAULT '',
      empresa TEXT NOT NULL DEFAULT '',
      telefone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      origem TEXT NOT NULL DEFAULT 'manual',
      opa_contact_id TEXT UNIQUE,
      opa_atendimento_id TEXT,
      opa_cliente_id TEXT,
      campos JSONB NOT NULL DEFAULT '{}'::jsonb,
      criado_por BIGINT,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    ALTER TABLE public.comercial_leads
      ADD COLUMN IF NOT EXISTS opa_atendimento_id TEXT,
      ADD COLUMN IF NOT EXISTS opa_cliente_id TEXT;
    CREATE TABLE IF NOT EXISTS public.comercial_negocios (
      id BIGSERIAL PRIMARY KEY,
      lead_id BIGINT NOT NULL REFERENCES public.comercial_leads(id) ON DELETE CASCADE,
      funil_id BIGINT NOT NULL REFERENCES public.comercial_funis(id) ON DELETE RESTRICT,
      etapa_id BIGINT NOT NULL REFERENCES public.comercial_etapas(id) ON DELETE RESTRICT,
      titulo TEXT NOT NULL DEFAULT '',
      valor NUMERIC(14,2) NOT NULL DEFAULT 0,
      prioridade TEXT NOT NULL DEFAULT 'normal',
      responsavel_id BIGINT REFERENCES public.comercial_usuarios(id) ON DELETE SET NULL,
      opa_resumo TEXT NOT NULL DEFAULT '',
      proxima_acao TEXT NOT NULL DEFAULT '',
      campos JSONB NOT NULL DEFAULT '{}'::jsonb,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS public.comercial_atividades (
      id BIGSERIAL PRIMARY KEY,
      negocio_id BIGINT REFERENCES public.comercial_negocios(id) ON DELETE CASCADE,
      lead_id BIGINT REFERENCES public.comercial_leads(id) ON DELETE CASCADE,
      usuario_id BIGINT REFERENCES public.comercial_usuarios(id) ON DELETE SET NULL,
      tipo TEXT NOT NULL DEFAULT 'note',
      titulo TEXT NOT NULL DEFAULT '',
      resumo TEXT NOT NULL DEFAULT '',
      prazo TIMESTAMPTZ,
      concluida BOOLEAN NOT NULL DEFAULT FALSE,
      dados JSONB NOT NULL DEFAULT '{}'::jsonb,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS public.comercial_lead_funis (
      lead_id BIGINT NOT NULL REFERENCES public.comercial_leads(id) ON DELETE CASCADE,
      funil_id BIGINT NOT NULL REFERENCES public.comercial_funis(id) ON DELETE CASCADE,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (lead_id, funil_id)
    );
    CREATE INDEX IF NOT EXISTS idx_comercial_lead_funis_funil ON public.comercial_lead_funis(funil_id, lead_id);
    CREATE TABLE IF NOT EXISTS public.comercial_auditoria (
      id BIGSERIAL PRIMARY KEY,
      entidade TEXT NOT NULL,
      entidade_id TEXT NOT NULL,
      acao TEXT NOT NULL,
      usuario_id BIGINT REFERENCES public.comercial_usuarios(id) ON DELETE SET NULL,
      antes JSONB NOT NULL DEFAULT '{}'::jsonb,
      depois JSONB NOT NULL DEFAULT '{}'::jsonb,
      origem TEXT NOT NULL DEFAULT 'comercial',
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_comercial_etapas_funil ON public.comercial_etapas(funil_id, posicao);
    CREATE INDEX IF NOT EXISTS idx_comercial_negocios_etapa ON public.comercial_negocios(etapa_id, atualizado_em DESC);
    CREATE INDEX IF NOT EXISTS idx_comercial_atividades_negocio ON public.comercial_atividades(negocio_id, criado_em DESC);
    CREATE INDEX IF NOT EXISTS idx_comercial_atividades_prazo ON public.comercial_atividades(prazo, concluida);
    CREATE INDEX IF NOT EXISTS idx_comercial_auditoria_entidade ON public.comercial_auditoria(entidade, entidade_id, criado_em DESC);
  `);

  await pool.query(`INSERT INTO public.comercial_usuarios (ponto_id, nome, perfil, ativo) VALUES ('2020', 'Administrador Comercial', 'admin', TRUE) ON CONFLICT (ponto_id) DO UPDATE SET perfil = 'admin', ativo = TRUE`);
  const funnel = await pool.query(`INSERT INTO public.comercial_funis (nome, slug) VALUES ('Pipeline de vendas', 'pipeline-vendas') ON CONFLICT (slug) DO UPDATE SET ativo = TRUE RETURNING id`);
  const funnelId = funnel.rows[0]?.id || (await pool.query(`SELECT id FROM public.comercial_funis WHERE slug = 'pipeline-vendas' LIMIT 1`)).rows[0]?.id;
  const defaults = [["Novo lead", "#2563eb", 1], ["Qualificação", "#7c3aed", 2], ["Proposta enviada", "#d97706", 3], ["Negociação", "#059669", 4], ["Fechado ganho", "#64748b", 5]];
  await pool.query(`UPDATE public.comercial_etapas SET nome = $1 WHERE funil_id = $2 AND (nome = $3 OR nome LIKE 'Qualifica%')`, ["Qualificação", funnelId, "Qualificacao"]);
  await pool.query(`UPDATE public.comercial_etapas SET nome = $1 WHERE funil_id = $2 AND (nome = $3 OR nome LIKE 'Negocia%')`, ["Negociação", funnelId, "Negociacao"]);
  for (const [nome, cor, posicao] of defaults) await pool.query(`INSERT INTO public.comercial_etapas (funil_id, nome, cor, posicao) SELECT $1, $2, $3, $4 WHERE NOT EXISTS (SELECT 1 FROM public.comercial_etapas WHERE funil_id = $1 AND nome = $2)`, [funnelId, nome, cor, posicao]);

  const duplicateStages = await pool.query(`
    SELECT id, MIN(id) OVER (PARTITION BY funil_id, nome) AS keeper
    FROM public.comercial_etapas
    WHERE funil_id = $1
  `, [funnelId]);
  for (const row of duplicateStages.rows) {
    if (String(row.id) === String(row.keeper)) continue;
    await pool.query(`UPDATE public.comercial_negocios SET etapa_id = $1 WHERE etapa_id = $2`, [row.keeper, row.id]);
    await pool.query(`DELETE FROM public.comercial_etapas WHERE id = $1`, [row.id]);
  }
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_comercial_etapas_funil_nome ON public.comercial_etapas(funil_id, nome)`);
}

async function getCommercialUserRowByPointId(pontoId) {
  const result = await pool.query(`SELECT * FROM public.comercial_usuarios WHERE ponto_id = $1 AND ativo = TRUE LIMIT 1`, [clean(pontoId)]);
  return result.rows[0] || null;
}
async function getCommercialUserRowByIdentifier(identifier) {
  const normalized = clean(identifier);
  if (normalized === "2026") return getCommercialUserRowByPointId(normalized);
  const result = await pool.query(
    `SELECT * FROM public.comercial_usuarios WHERE LOWER(email) = LOWER($1) AND ativo = TRUE LIMIT 1`,
    [normalized]
  );
  return result.rows[0] || null;
}
async function getCommercialUserByPointId(pontoId) {
  const row = await getCommercialUserRowByPointId(pontoId);
  return row ? userSummary(row) : null;
}
async function authCommercial(req) { const tokenUser = authUser(req); if (!tokenUser) return null; return getCommercialUserByPointId(tokenUser.pontoId); }
function commercialToken(user) { return createToken({ id: user.id, pontoId: user.pontoId, nome: user.nome, perfil: user.perfil }); }
async function loginCommercial(identifier, senha = "") {
  const normalizedIdentifier = clean(identifier);
  const row = await getCommercialUserRowByIdentifier(normalizedIdentifier);
  if (!row) {
    const error = new Error(normalizedIdentifier === "2026" ? "id_comercial_nao_cadastrado" : "email_comercial_nao_cadastrado");
    error.statusCode = 401;
    throw error;
  }
  if (row.senha_hash && !passwordMatches(senha, row.senha_hash)) {
    const error = new Error("senha_comercial_invalida");
    error.statusCode = 401;
    throw error;
  }
  const user = userSummary(row);
  return { user, token: commercialToken(user) };
}

async function listCommercialUsers() { const result = await pool.query(`SELECT * FROM public.comercial_usuarios ORDER BY ativo DESC, nome ASC`); return result.rows.map(userSummary); }
async function createCommercialUser(input = {}) {
  const pontoId = clean(input.pontoId);
  const nome = clean(input.nome);
  const email = clean(input.email).toLowerCase();
  const perfil = normalizeRole(input.perfil);
  if (!pontoId || !nome || !email) { const error = new Error("id_nome_e_email_obrigatorios"); error.statusCode = 400; throw error; }
  if (!validEmail(email)) { const error = new Error("email_comercial_invalido"); error.statusCode = 400; throw error; }

  const token = crypto.randomBytes(32).toString("base64url");
  const tokenHash = inviteTokenHash(token);
  const result = await pool.query(
    `INSERT INTO public.comercial_usuarios (ponto_id, nome, email, perfil, convite_token_hash, convite_expira_em)
     VALUES ($1, $2, $3, $4, $5, NOW() + ($6 * INTERVAL '1 hour')) RETURNING *`,
    [pontoId, nome, email, perfil, tokenHash, inviteTtlHours()]
  );
  try {
    await sendCommercialInviteEmail({ email, nome, token, idempotencyKey: `flash-comercial-invite-${tokenHash}` });
    const updated = await pool.query(`UPDATE public.comercial_usuarios SET convite_enviado_em = NOW(), atualizado_em = NOW() WHERE id = $1 RETURNING *`, [result.rows[0].id]);
    return userSummary(updated.rows[0]);
  } catch (error) {
    error.inviteUserId = String(result.rows[0].id);
    throw error;
  }
}
async function resendCommercialInvite(userId) {
  const current = await pool.query(`SELECT * FROM public.comercial_usuarios WHERE id = $1 AND ativo = TRUE LIMIT 1`, [String(userId)]);
  const row = current.rows[0];
  if (!row) { const error = new Error("usuario_comercial_nao_encontrado"); error.statusCode = 404; throw error; }
  if (!clean(row.email) || !validEmail(row.email)) { const error = new Error("usuario_sem_email_valido"); error.statusCode = 400; throw error; }
  const token = crypto.randomBytes(32).toString("base64url");
  const tokenHash = inviteTokenHash(token);
  const updated = await pool.query(`UPDATE public.comercial_usuarios SET senha_hash = NULL, senha_criada_em = NULL, convite_token_hash = $2, convite_expira_em = NOW() + ($3 * INTERVAL '1 hour'), convite_enviado_em = NULL, atualizado_em = NOW() WHERE id = $1 RETURNING *`, [String(userId), tokenHash, inviteTtlHours()]);
  await sendCommercialInviteEmail({ email: row.email, nome: row.nome, token, idempotencyKey: `flash-comercial-invite-${tokenHash}` });
  const sent = await pool.query(`UPDATE public.comercial_usuarios SET convite_enviado_em = NOW(), atualizado_em = NOW() WHERE id = $1 RETURNING *`, [String(userId)]);
  return userSummary(sent.rows[0] || updated.rows[0]);
}
async function getCommercialInvite(token) {
  const tokenHash = inviteTokenHash(token);
  const result = await pool.query(`SELECT id, nome, email, convite_expira_em FROM public.comercial_usuarios WHERE convite_token_hash = $1 AND ativo = TRUE AND convite_expira_em > NOW() LIMIT 1`, [tokenHash]);
  if (!result.rows[0]) return null;
  return { nome: clean(result.rows[0].nome), email: clean(result.rows[0].email), expiraEm: result.rows[0].convite_expira_em };
}
async function activateCommercialInvite(token, senha) {
  const normalizedToken = clean(token);
  const password = String(senha || "");
  if (password.length < 8) { const error = new Error("senha_deve_ter_8_caracteres"); error.statusCode = 400; throw error; }
  const tokenHash = inviteTokenHash(normalizedToken);
  const current = await pool.query(`SELECT * FROM public.comercial_usuarios WHERE convite_token_hash = $1 AND ativo = TRUE AND convite_expira_em > NOW() LIMIT 1`, [tokenHash]);
  if (!current.rows[0]) { const error = new Error("convite_invalido_ou_expirado"); error.statusCode = 400; throw error; }
  const result = await pool.query(`UPDATE public.comercial_usuarios SET senha_hash = $2, senha_criada_em = NOW(), convite_token_hash = NULL, convite_expira_em = NULL, atualizado_em = NOW() WHERE id = $1 RETURNING *`, [current.rows[0].id, passwordHash(password)]);
  return userSummary(result.rows[0]);
}

async function boardData(options = {}) {
  const scope = clean(options.scope).toLowerCase() === "global" ? "global" : "funnel";
  const requestedFunilId = /^\d+$/.test(clean(options.funilId)) ? clean(options.funilId) : "";
  const funnelResult = await pool.query(`SELECT * FROM public.comercial_funis WHERE ativo = TRUE ORDER BY id`);
  const funnels = funnelResult.rows;
  const funil = scope === "global"
    ? null
    : (requestedFunilId
      ? funnels.find((item) => String(item.id) === requestedFunilId) || null
      : funnels[0] || null);

  const funilId = funil ? String(funil.id) : "";
  const [stages, leads, deals, activities, users] = await Promise.all([
    funilId
      ? pool.query(`SELECT * FROM public.comercial_etapas WHERE funil_id = $1 ORDER BY posicao, id`, [funilId])
      : Promise.resolve({ rows: [] }),
    scope === "global"
      ? pool.query(`SELECT * FROM public.comercial_leads ORDER BY atualizado_em DESC, id DESC LIMIT 1000`)
      : funilId
        ? pool.query(`SELECT l.*
            FROM public.comercial_leads l
            WHERE EXISTS (
              SELECT 1 FROM public.comercial_lead_funis lf
              WHERE lf.lead_id = l.id AND lf.funil_id = $1
            )
            OR EXISTS (
              SELECT 1 FROM public.comercial_negocios n
              WHERE n.lead_id = l.id AND n.funil_id = $1
            )
            ORDER BY l.atualizado_em DESC, l.id DESC
            LIMIT 1000`, [funilId])
        : Promise.resolve({ rows: [] }),
    scope === "global"
      ? pool.query(`SELECT n.*, l.nome AS lead_nome, l.empresa AS lead_empresa, e.nome AS etapa_nome, u.nome AS responsavel_nome
          FROM public.comercial_negocios n
          JOIN public.comercial_leads l ON l.id = n.lead_id
          JOIN public.comercial_etapas e ON e.id = n.etapa_id
          LEFT JOIN public.comercial_usuarios u ON u.id = n.responsavel_id
          ORDER BY n.atualizado_em DESC, n.id DESC
          LIMIT 1000`)
      : funilId
        ? pool.query(`SELECT n.*, l.nome AS lead_nome, l.empresa AS lead_empresa, e.nome AS etapa_nome, u.nome AS responsavel_nome
            FROM public.comercial_negocios n
            JOIN public.comercial_leads l ON l.id = n.lead_id
            JOIN public.comercial_etapas e ON e.id = n.etapa_id
            LEFT JOIN public.comercial_usuarios u ON u.id = n.responsavel_id
            WHERE n.funil_id = $1
            ORDER BY n.atualizado_em DESC, n.id DESC
            LIMIT 1000`, [funilId])
        : Promise.resolve({ rows: [] }),
    scope === "global"
      ? pool.query(`SELECT a.*, u.nome AS usuario_nome, n.titulo AS negocio_titulo
          FROM public.comercial_atividades a
          LEFT JOIN public.comercial_usuarios u ON u.id = a.usuario_id
          LEFT JOIN public.comercial_negocios n ON n.id = a.negocio_id
          ORDER BY a.criado_em DESC, a.id DESC
          LIMIT 1000`)
      : funilId
        ? pool.query(`SELECT a.*, u.nome AS usuario_nome, n.titulo AS negocio_titulo
            FROM public.comercial_atividades a
            LEFT JOIN public.comercial_usuarios u ON u.id = a.usuario_id
            LEFT JOIN public.comercial_negocios n ON n.id = a.negocio_id
            WHERE n.funil_id = $1
               OR (
                 n.id IS NULL
                 AND EXISTS (
                   SELECT 1
                   FROM public.comercial_negocios n2
                   WHERE n2.lead_id = a.lead_id AND n2.funil_id = $1
                 )
               )
            ORDER BY a.criado_em DESC, a.id DESC
            LIMIT 1000`, [funilId])
        : Promise.resolve({ rows: [] }),
    pool.query(`SELECT * FROM public.comercial_usuarios WHERE ativo = TRUE ORDER BY nome`),
  ]);

  return {
    scope,
    funis: funnels.map(funnelSummary),
    funil: funil ? funnelSummary(funil) : null,
    etapas: stages.rows.map(stageSummary),
    leads: leads.rows.map(leadSummary),
    negocios: deals.rows.map(dealSummary),
    atividades: activities.rows.map(activitySummary),
    usuarios: users.rows.map(userSummary),
  };
}


async function audit(client, entity, entityId, action, userId, before = {}, after = {}, origin = "comercial") { await client.query(`INSERT INTO public.comercial_auditoria (entidade, entidade_id, acao, usuario_id, antes, depois, origem) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7)`, [entity, String(entityId), action, userId || null, JSON.stringify(jsonValue(before)), JSON.stringify(jsonValue(after)), origin]); }
async function createLead(input, user) {
  const result = await pool.query(
    `INSERT INTO public.comercial_leads (nome, empresa, telefone, email, origem, opa_contact_id, campos, criado_por)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
     RETURNING *`,
    [
      clean(input.nome),
      clean(input.empresa),
      clean(input.telefone),
      clean(input.email),
      clean(input.origem) || "manual",
      clean(input.opaContactId) || null,
      JSON.stringify(jsonValue(input.campos)),
      user.id,
    ]
  );
  const lead = result.rows[0];
  const funilId = clean(input.funilId);
  if (/^\d+$/.test(funilId)) {
    await pool.query(
      `INSERT INTO public.comercial_lead_funis (lead_id, funil_id)
       SELECT $1, id FROM public.comercial_funis WHERE id = $2 AND ativo = TRUE
       ON CONFLICT (lead_id, funil_id) DO NOTHING`,
      [lead.id, funilId]
    );
  }
  return leadSummary(lead);
}
async function createDeal(input, user) {
  const leadId = clean(input.leadId);
  const requestedFunilId = clean(input.funilId);
  const funnelResult = requestedFunilId && /^\d+$/.test(requestedFunilId)
    ? await pool.query(`SELECT id FROM public.comercial_funis WHERE id = $1 AND ativo = TRUE LIMIT 1`, [requestedFunilId])
    : await pool.query(`SELECT id FROM public.comercial_funis WHERE ativo = TRUE ORDER BY id LIMIT 1`);
  const funilId = funnelResult.rows[0]?.id;
  if (!/^\d+$/.test(leadId) || !funilId) {
    const error = new Error("lead_e_funil_obrigatorios");
    error.statusCode = 400;
    throw error;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`${leadId}:${funilId}`]);

    const lead = (await client.query(`SELECT id FROM public.comercial_leads WHERE id = $1 LIMIT 1`, [leadId])).rows[0];
    if (!lead) {
      const error = new Error("lead_comercial_nao_encontrado");
      error.statusCode = 404;
      throw error;
    }

    const duplicate = (await client.query(
      `SELECT id FROM public.comercial_negocios WHERE lead_id = $1 AND funil_id = $2 LIMIT 1`,
      [leadId, funilId]
    )).rows[0];
    if (duplicate) {
      const error = new Error("lead_ja_possui_negocio_no_funil");
      error.statusCode = 409;
      throw error;
    }

    const requestedStageId = clean(input.etapaId);
    const stage = requestedStageId && /^\d+$/.test(requestedStageId)
      ? (await client.query(`SELECT id FROM public.comercial_etapas WHERE id = $1 AND funil_id = $2 LIMIT 1`, [requestedStageId, funilId])).rows[0]
      : (await client.query(`SELECT id FROM public.comercial_etapas WHERE funil_id = $1 ORDER BY posicao LIMIT 1`, [funilId])).rows[0];
    if (!stage) {
      const error = new Error("etapa_comercial_nao_encontrada");
      error.statusCode = 400;
      throw error;
    }

    const result = await client.query(
      `INSERT INTO public.comercial_negocios (lead_id, funil_id, etapa_id, titulo, valor, prioridade, responsavel_id, campos)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
       RETURNING *`,
      [leadId, funilId, stage.id, clean(input.titulo), numberValue(input.valor), clean(input.prioridade) || "normal", input.responsavelId || user.id, JSON.stringify(jsonValue(input.campos))]
    );
    await client.query(
      `INSERT INTO public.comercial_lead_funis (lead_id, funil_id)
       VALUES ($1, $2)
       ON CONFLICT (lead_id, funil_id) DO NOTHING`,
      [leadId, funilId]
    );
    await client.query(
      `INSERT INTO public.comercial_atividades (negocio_id, lead_id, usuario_id, tipo, titulo, resumo, dados)
       VALUES ($1, $2, $3, 'stage_change', 'Negócio criado', 'Negócio criado no pipeline', '{}'::jsonb)`,
      [result.rows[0].id, leadId, user.id]
    );
    await audit(client, "negocio", result.rows[0].id, "criado", user.id, {}, result.rows[0]);
    await client.query("COMMIT");
    return result.rows[0];
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
async function createActivity(input, user) { const result = await pool.query(`INSERT INTO public.comercial_atividades (negocio_id, lead_id, usuario_id, tipo, titulo, resumo, prazo, concluida, dados) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb) RETURNING *`, [input.negocioId || null, input.leadId || null, user.id, clean(input.tipo) || "note", clean(input.titulo), clean(input.resumo), input.prazo || null, Boolean(input.concluida), JSON.stringify(jsonValue(input.dados))]); return activitySummary(result.rows[0]); }
function slugify(value) {
  const normalized = clean(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return normalized.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || `funil-${Date.now()}`;
}

async function createFunnel(input, user) {
  const nome = clean(input.nome);
  const slug = slugify(input.slug || nome);
  if (!nome) {
    const error = new Error("nome_do_funil_obrigatorio");
    error.statusCode = 400;
    throw error;
  }
  try {
    const result = await pool.query(
      `INSERT INTO public.comercial_funis (nome, slug) VALUES ($1, $2) RETURNING *`,
      [nome, slug]
    );
    const funnel = result.rows[0];
    const defaults = [["Novo lead", "#2563eb", 1], ["Qualificação", "#7c3aed", 2], ["Proposta enviada", "#d97706", 3], ["Negociação", "#059669", 4], ["Fechado ganho", "#64748b", 5]];
    for (const [stageName, color, position] of defaults) {
      await pool.query(
        `INSERT INTO public.comercial_etapas (funil_id, nome, cor, posicao) VALUES ($1, $2, $3, $4)`,
        [funnel.id, stageName, color, position]
      );
    }
    await audit(pool, "funil", funnel.id, "criado", user.id, {}, funnel);
    return funnelSummary(funnel);
  } catch (error) {
    if (error.code === "23505") {
      const duplicate = new Error("funil_ja_cadastrado");
      duplicate.statusCode = 409;
      throw duplicate;
    }
    throw error;
  }
}

async function createStage(input, user) {
  const requestedFunilId = clean(input.funilId);
  const funnel = requestedFunilId && /^\d+$/.test(requestedFunilId)
    ? await pool.query(`SELECT id FROM public.comercial_funis WHERE id = $1 AND ativo = TRUE LIMIT 1`, [requestedFunilId])
    : await pool.query(`SELECT id FROM public.comercial_funis WHERE ativo = TRUE ORDER BY id LIMIT 1`);
  if (!funnel.rows[0]) {
    const error = new Error("funil_comercial_nao_encontrado");
    error.statusCode = 404;
    throw error;
  }
  const position = await pool.query(`SELECT COALESCE(MAX(posicao), 0) + 1 AS posicao FROM public.comercial_etapas WHERE funil_id = $1`, [funnel.rows[0].id]);
  const result = await pool.query(
    `INSERT INTO public.comercial_etapas (funil_id, nome, cor, posicao) VALUES ($1, $2, $3, $4) RETURNING *`,
    [funnel.rows[0].id, clean(input.nome), clean(input.cor) || "#2563eb", position.rows[0].posicao]
  );
  await audit(pool, "etapa", result.rows[0].id, "criada", user.id, {}, result.rows[0]);
  return stageSummary(result.rows[0]);
}

async function updateStage(stageId, input, user) {
  const nome = clean(input.nome);
  const cor = clean(input.cor) || "#2563eb";
  if (!nome) {
    const error = new Error("nome_da_etapa_obrigatorio");
    error.statusCode = 400;
    throw error;
  }
  if (!/^#[0-9a-f]{6}$/i.test(cor)) {
    const error = new Error("cor_da_etapa_invalida");
    error.statusCode = 400;
    throw error;
  }
  const current = await pool.query(`SELECT * FROM public.comercial_etapas WHERE id = $1 LIMIT 1`, [String(stageId)]);
  if (!current.rows[0]) {
    const error = new Error("etapa_comercial_nao_encontrada");
    error.statusCode = 404;
    throw error;
  }
  const result = await pool.query(
    `UPDATE public.comercial_etapas SET nome = $2, cor = $3 WHERE id = $1 RETURNING *`,
    [String(stageId), nome, cor]
  );
  await audit(pool, "etapa", stageId, "atualizada", user.id, current.rows[0], result.rows[0]);
  return stageSummary(result.rows[0]);
}
async function moveDeal(dealId, etapaId, user) { const current = await pool.query(`SELECT * FROM public.comercial_negocios WHERE id = $1`, [dealId]); if (!current.rows[0]) return null; const result = await pool.query(`UPDATE public.comercial_negocios SET etapa_id = $2, atualizado_em = NOW() WHERE id = $1 RETURNING *`, [dealId, etapaId]); const stage = await pool.query(`SELECT nome FROM public.comercial_etapas WHERE id = $1`, [etapaId]); await pool.query(`INSERT INTO public.comercial_atividades (negocio_id, lead_id, usuario_id, tipo, titulo, resumo, dados) VALUES ($1, $2, $3, 'stage_change', $4, $5, '{}'::jsonb)`, [dealId, current.rows[0].lead_id, user.id, `Movido para ${stage.rows[0]?.nome || "nova etapa"}`, `Mudança de etapa registrada por ${user.nome}`]); await audit(pool, "negocio", dealId, "mudanca_de_etapa", user.id, { etapaId: current.rows[0].etapa_id }, { etapaId }, "kanban"); return result.rows[0]; }

async function registerOpaEvent(input = {}) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const contactId = clean(input.contactId || input.contatoId || input.contact?.id || input.contato?.id || input.lead?.id);
    const opaAtendimentoId = clean(input.atendimentoId || input.customerServiceId || input.idAtendimento || input.id_atendimento || input.atendimento?.id || input.atendimento?._id);
    const opaClienteId = clean(input.clienteId || input.id_cliente || input.idCliente || input.cliente?.id || input.lead?.clienteId || input.lead?.idCliente);
    const eventFields = { ...jsonValue(input.campos || input.lead?.campos) };
    if (opaAtendimentoId) eventFields.opaAtendimentoId = opaAtendimentoId;
    if (opaClienteId) eventFields.opaClienteId = opaClienteId;
    let lead = contactId ? (await client.query(`SELECT * FROM public.comercial_leads WHERE opa_contact_id = $1 LIMIT 1`, [contactId])).rows[0] : null;
    if (!lead) {
      lead = (await client.query(`INSERT INTO public.comercial_leads (nome, empresa, telefone, email, origem, opa_contact_id, opa_atendimento_id, opa_cliente_id, campos) VALUES ($1, $2, $3, $4, 'OPA WhatsApp', $5, $6, $7, $8::jsonb) RETURNING *`, [clean(input.nome || input.lead?.nome) || "Lead do OPA", clean(input.empresa || input.lead?.empresa), clean(input.telefone || input.lead?.telefone), clean(input.email || input.lead?.email), contactId || null, opaAtendimentoId || null, opaClienteId || null, JSON.stringify(eventFields)])).rows[0];
    } else if (opaAtendimentoId || opaClienteId) {
      lead = (await client.query(`UPDATE public.comercial_leads SET opa_atendimento_id = COALESCE(NULLIF($2, ''), opa_atendimento_id), opa_cliente_id = COALESCE(NULLIF($3, ''), opa_cliente_id), campos = campos || $4::jsonb, atualizado_em = NOW() WHERE id = $1 RETURNING *`, [lead.id, opaAtendimentoId, opaClienteId, JSON.stringify(eventFields)])).rows[0];
    }
    const funnel = (await client.query(`SELECT id FROM public.comercial_funis WHERE ativo = TRUE ORDER BY id LIMIT 1`)).rows[0];
    const stage = (await client.query(`SELECT id FROM public.comercial_etapas WHERE funil_id = $1 ORDER BY posicao LIMIT 1`, [funnel.id])).rows[0];
    await client.query(
      `INSERT INTO public.comercial_lead_funis (lead_id, funil_id) VALUES ($1, $2) ON CONFLICT (lead_id, funil_id) DO NOTHING`,
      [lead.id, funnel.id]
    );
    let deal = (await client.query(`SELECT * FROM public.comercial_negocios WHERE lead_id = $1 AND etapa_id <> (SELECT id FROM public.comercial_etapas WHERE funil_id = $2 AND nome = 'Fechado ganho' LIMIT 1) ORDER BY atualizado_em DESC LIMIT 1`, [lead.id, funnel.id])).rows[0];
    if (!deal) deal = (await client.query(`INSERT INTO public.comercial_negocios (lead_id, funil_id, etapa_id, titulo, opa_resumo) VALUES ($1, $2, $3, $4, $5) RETURNING *`, [lead.id, funnel.id, stage.id, clean(input.titulo) || "Oportunidade do OPA", clean(input.resumo || input.mensagem)])).rows[0];
    await client.query(`UPDATE public.comercial_negocios SET opa_resumo = $2, atualizado_em = NOW() WHERE id = $1`, [deal.id, clean(input.resumo || input.mensagem)]);
    await client.query(`INSERT INTO public.comercial_atividades (negocio_id, lead_id, tipo, titulo, resumo, dados) VALUES ($1, $2, 'opa_message', 'Conversa recebida pelo OPA', $3, $4::jsonb)`, [deal.id, lead.id, clean(input.resumo || input.mensagem), JSON.stringify(jsonValue(input))]);
    await client.query("COMMIT");
    return { leadId: String(lead.id), negocioId: String(deal.id), opaAtendimentoId: opaAtendimentoId || clean(lead.opa_atendimento_id) };
  } catch (error) { await client.query("ROLLBACK").catch(() => {}); throw error; } finally { client.release(); }
}

async function linkOpaLeadByPhone(input = {}) {
  const ids = extractOpaIdentifiers(input);
  let lead = null;
  let matchedBy = "";

  if (ids.contactId) {
    lead = (await pool.query(
      `SELECT * FROM public.comercial_leads WHERE opa_contact_id = $1 LIMIT 1`,
      [ids.contactId]
    )).rows[0] || null;
    if (lead) matchedBy = "opa_contact_id";
  }

  if (!lead && ids.telefone) {
    const incomingPhones = phoneVariants(ids.telefone);
    if (incomingPhones.length) {
      const existing = (await pool.query(
        `SELECT * FROM public.comercial_leads WHERE NULLIF(TRIM(telefone), '') IS NOT NULL ORDER BY id`
      )).rows;
      const matches = existing.filter((candidate) => {
        const candidatePhones = phoneVariants(candidate.telefone);
        return candidatePhones.some((phone) => incomingPhones.includes(phone));
      });
      if (matches.length > 1) {
        return { matched: false, reason: "telefone_duplicado", candidateCount: matches.length };
      }
      if (matches.length === 1) {
        lead = matches[0];
        matchedBy = "telefone";
      }
    }
  }

  if (!lead) {
    return {
      matched: false,
      reason: ids.telefone ? "lead_nao_encontrado" : "telefone_ausente",
      ...(ids.contactId ? { opaContactId: ids.contactId } : {})
    };
  }

  const eventFields = opaLinkFields(input, ids);
  const updated = await pool.query(
    `UPDATE public.comercial_leads
        SET opa_contact_id = COALESCE(NULLIF($2, ''), opa_contact_id),
            opa_atendimento_id = COALESCE(NULLIF($3, ''), opa_atendimento_id),
            opa_cliente_id = COALESCE(NULLIF($4, ''), opa_cliente_id),
            campos = COALESCE(campos, '{}'::jsonb) || $5::jsonb,
            atualizado_em = NOW()
      WHERE id = $1
      RETURNING *`,
    [lead.id, ids.contactId, ids.atendimentoId, ids.clienteId, JSON.stringify(eventFields)]
  );

  return {
    matched: true,
    matchedBy,
    lead: leadSummary(updated.rows[0]),
    opaContactId: ids.contactId || clean(updated.rows[0].opa_contact_id),
    opaAtendimentoId: ids.atendimentoId || clean(updated.rows[0].opa_atendimento_id),
    opaClienteId: ids.clienteId || clean(updated.rows[0].opa_cliente_id)
  };
}

async function getCommercialOpaAction(leadId, channel) {
  const result = await pool.query(`SELECT * FROM public.comercial_leads WHERE id = $1 LIMIT 1`, [String(leadId)]);
  if (!result.rows[0]) { const error = new Error("lead_comercial_nao_encontrado"); error.statusCode = 404; throw error; }
  return openOpaAction({ lead: leadSummary(result.rows[0]), channel });
}
module.exports = { ensureCommercialSchema, authCommercial, loginCommercial, listCommercialUsers, createCommercialUser, resendCommercialInvite, getCommercialInvite, activateCommercialInvite, boardData, createLead, createDeal, createActivity, createFunnel, createStage, updateStage, moveDeal, registerOpaEvent, linkOpaLeadByPhone, getCommercialOpaAction };

