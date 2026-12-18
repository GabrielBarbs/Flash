const crypto = require("crypto");
const { Pool } = require("pg");
const { db } = require("../config/env");

const pool = new Pool(db);
const ROLES = new Set(["desenvolvedor", "gestor", "tecnico"]);
const DEVELOPER_ID = "2020";

function clean(value) {
  return value == null ? "" : String(value).trim();
}

function normalizeRole(value) {
  const role = clean(value).toLowerCase();
  return ROLES.has(role) ? role : "tecnico";
}

function userSummary(row) {
  return {
    id: String(row.id),
    pontoId: clean(row.ponto_id),
    nome: clean(row.nome),
    perfil: normalizeRole(row.perfil),
    ativo: Boolean(row.ativo),
    criadoEm: row.criado_em,
    atualizadoEm: row.atualizado_em,
  };
}

async function ensureAuthSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.tecnico_usuarios (
      id BIGSERIAL PRIMARY KEY,
      ponto_id TEXT NOT NULL UNIQUE,
      nome TEXT NOT NULL DEFAULT '',
      perfil TEXT NOT NULL DEFAULT 'tecnico',
      ativo BOOLEAN NOT NULL DEFAULT TRUE,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT tecnico_usuarios_perfil_check
        CHECK (perfil IN ('desenvolvedor', 'gestor', 'tecnico'))
    );

    CREATE INDEX IF NOT EXISTS idx_tecnico_usuarios_ativo
      ON public.tecnico_usuarios(ativo);
  `);

  await pool.query(
    `INSERT INTO public.tecnico_usuarios (ponto_id, nome, perfil, ativo)
     VALUES ($1, $2, 'desenvolvedor', TRUE)
     ON CONFLICT (ponto_id) DO UPDATE
       SET perfil = 'desenvolvedor',
           ativo = TRUE,
           atualizado_em = NOW()`,
    [DEVELOPER_ID, "Desenvolvedor"]
  );
}

async function getUserByPointId(pontoId) {
  const result = await pool.query(
    `SELECT * FROM public.tecnico_usuarios
      WHERE ponto_id = $1 AND ativo = TRUE
      LIMIT 1`,
    [clean(pontoId)]
  );
  return result.rows[0] ? userSummary(result.rows[0]) : null;
}

async function listUsers() {
  const result = await pool.query(
    `SELECT * FROM public.tecnico_usuarios
      ORDER BY CASE perfil
        WHEN 'desenvolvedor' THEN 1
        WHEN 'gestor' THEN 2
        ELSE 3
      END, nome ASC, ponto_id ASC`
  );
  return result.rows.map(userSummary);
}

async function createUser(input = {}) {
  const pontoId = clean(input.pontoId || input.id);
  const nome = clean(input.nome);
  const perfil = normalizeRole(input.perfil);

  if (!pontoId || !nome) {
    const error = new Error("ponto_id_e_nome_obrigatorios");
    error.statusCode = 400;
    throw error;
  }

  if (pontoId === DEVELOPER_ID && perfil !== "desenvolvedor") {
    const error = new Error("id_2020_reservado");
    error.statusCode = 400;
    throw error;
  }

  try {
    const result = await pool.query(
      `INSERT INTO public.tecnico_usuarios (ponto_id, nome, perfil, ativo)
       VALUES ($1, $2, $3, TRUE)
       RETURNING * `,
      [pontoId, nome, perfil]
    );
    return userSummary(result.rows[0]);
  } catch (error) {
    if (error.code === "23505") {
      const duplicate = new Error("id_ponto_ja_cadastrado");
      duplicate.statusCode = 409;
      throw duplicate;
    }
    throw error;
  }
}

async function updateUser(id, input = {}) {
  const result = await pool.query(
    `UPDATE public.tecnico_usuarios
        SET nome = COALESCE($2, nome),
            perfil = COALESCE($3, perfil),
            ativo = COALESCE($4, ativo),
            atualizado_em = NOW()
      WHERE id = $1
      RETURNING * `,
    [
      String(id),
      Object.prototype.hasOwnProperty.call(input, "nome") ? clean(input.nome) : null,
      Object.prototype.hasOwnProperty.call(input, "perfil") ? normalizeRole(input.perfil) : null,
      Object.prototype.hasOwnProperty.call(input, "ativo") ? Boolean(input.ativo) : null,
    ]
  );
  return result.rows[0] ? userSummary(result.rows[0]) : null;
}

function authSecret() {
  return process.env.AUTH_SECRET || process.env.DUDE_WEBHOOK_TOKEN || "flash-auth-development-secret";
}

function sign(value) {
  return crypto.createHmac("sha256", authSecret()).update(value).digest("base64url");
}

function createToken(user) {
  const payload = Buffer.from(JSON.stringify({
    id: user.id,
    pontoId: user.pontoId,
    nome: user.nome,
    perfil: user.perfil,
    exp: Date.now() + 12 * 60 * 60 * 1000,
  })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

function authUser(req) {
  const header = clean(req.headers.authorization);
  if (!header.startsWith("Bearer ")) return null;

  const token = header.slice(7).trim();
  const parts = token.split(".");
  if (parts.length !== 2 || sign(parts[0]) !== parts[1]) return null;

  try {
    const payload = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    if (!payload.exp || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

module.exports = {
  DEVELOPER_ID,
  ensureAuthSchema,
  getUserByPointId,
  listUsers,
  createUser,
  updateUser,
  createToken,
  authUser,
};
