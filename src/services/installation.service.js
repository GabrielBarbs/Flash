const { Pool } = require("pg");
const { db } = require("../config/env");

const pool = new Pool(db);

async function ensureInstallationSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.instalacao_ordens (
      id BIGSERIAL PRIMARY KEY,
      cliente_id TEXT,
      contrato_id TEXT,
      cliente_nome TEXT NOT NULL DEFAULT '',
      endereco TEXT NOT NULL DEFAULT '',
      tecnico_nome TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'rascunho',
      etapa_atual TEXT NOT NULL DEFAULT 'identificacao',
      dados JSONB NOT NULL DEFAULT '{}'::jsonb,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.instalacao_ordem_eventos (
      id BIGSERIAL PRIMARY KEY,
      ordem_id BIGINT NOT NULL REFERENCES public.instalacao_ordens(id) ON DELETE CASCADE,
      tipo TEXT NOT NULL,
      mensagem TEXT NOT NULL DEFAULT '',
      dados JSONB NOT NULL DEFAULT '{}'::jsonb,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.instalacao_ordem_fotos (
      id BIGSERIAL PRIMARY KEY,
      ordem_id BIGINT NOT NULL REFERENCES public.instalacao_ordens(id) ON DELETE CASCADE,
      etapa TEXT NOT NULL,
      nome_arquivo TEXT NOT NULL DEFAULT '',
      mime_type TEXT NOT NULL DEFAULT '',
      armazenamento TEXT NOT NULL DEFAULT 'pendente',
      analise_status TEXT NOT NULL DEFAULT 'pendente',
      analise JSONB NOT NULL DEFAULT '{}'::jsonb,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_instalacao_ordens_status
      ON public.instalacao_ordens(status);

    CREATE INDEX IF NOT EXISTS idx_instalacao_ordens_atualizado
      ON public.instalacao_ordens(atualizado_em DESC);

    CREATE INDEX IF NOT EXISTS idx_instalacao_eventos_ordem
      ON public.instalacao_ordem_eventos(ordem_id, criado_em DESC);

    CREATE INDEX IF NOT EXISTS idx_instalacao_fotos_ordem
      ON public.instalacao_ordem_fotos(ordem_id, criado_em);
  `);
}

function clean(value) {
  return value == null ? "" : String(value).trim();
}

function jsonValue(value) {
  return value && typeof value === "object" ? value : {};
}

function ordemResumo(row) {
  return {
    id: String(row.id),
    clienteId: clean(row.cliente_id),
    contratoId: clean(row.contrato_id),
    clienteNome: clean(row.cliente_nome),
    endereco: clean(row.endereco),
    tecnicoNome: clean(row.tecnico_nome),
    status: clean(row.status),
    etapaAtual: clean(row.etapa_atual),
    dados: row.dados || {},
    criadoEm: row.criado_em,
    atualizadoEm: row.atualizado_em
  };
}

function eventoResumo(row) {
  return {
    id: String(row.id),
    tipo: clean(row.tipo),
    mensagem: clean(row.mensagem),
    dados: row.dados || {},
    criadoEm: row.criado_em
  };
}

async function registrarEvento(client, ordemId, tipo, mensagem, dados = {}) {
  await client.query(
    `INSERT INTO public.instalacao_ordem_eventos
      (ordem_id, tipo, mensagem, dados)
     VALUES ($1, $2, $3, $4::jsonb)`,
    [ordemId, tipo, clean(mensagem), JSON.stringify(jsonValue(dados))]
  );
}

async function createInstallationOrder(input = {}) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      `INSERT INTO public.instalacao_ordens
        (cliente_id, contrato_id, cliente_nome, endereco, tecnico_nome, status, etapa_atual, dados)
       VALUES ($1, $2, $3, $4, $5, 'rascunho', 'identificacao', $6::jsonb)
       RETURNING * `,
      [
        clean(input.clienteId) || null,
        clean(input.contratoId) || null,
        clean(input.clienteNome),
        clean(input.endereco),
        clean(input.tecnicoNome),
        JSON.stringify(jsonValue(input.dados))
      ]
    );
    const order = ordemResumo(result.rows[0]);
    await registrarEvento(client, order.id, "criada", "Rascunho de ordem criado", { origem: "area-tecnico" });
    await client.query("COMMIT");
    return order;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function listInstallationOrders(limit = 50) {
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const result = await pool.query(
    `SELECT *
       FROM public.instalacao_ordens
      ORDER BY atualizado_em DESC, id DESC
      LIMIT $1`,
    [safeLimit]
  );
  return result.rows.map(ordemResumo);
}

async function getInstallationOrder(id) {
  const result = await pool.query(
    "SELECT * FROM public.instalacao_ordens WHERE id = $1",
    [String(id)]
  );
  const row = result.rows[0];
  if (!row) return null;

  const events = await pool.query(
    `SELECT id, tipo, mensagem, dados, criado_em
       FROM public.instalacao_ordem_eventos
      WHERE ordem_id = $1
      ORDER BY criado_em DESC, id DESC`,
    [String(id)]
  );
  const photos = await pool.query(
    `SELECT id, etapa, nome_arquivo, mime_type, armazenamento, analise_status, analise, criado_em
       FROM public.instalacao_ordem_fotos
      WHERE ordem_id = $1
      ORDER BY criado_em ASC, id ASC`,
    [String(id)]
  );

  return {
    ...ordemResumo(row),
    eventos: events.rows.map(eventoResumo),
    fotos: photos.rows.map((photo) => ({
      id: String(photo.id),
      etapa: clean(photo.etapa),
      nomeArquivo: clean(photo.nome_arquivo),
      mimeType: clean(photo.mime_type),
      armazenamento: clean(photo.armazenamento),
      analiseStatus: clean(photo.analise_status),
      analise: photo.analise || {},
      criadoEm: photo.criado_em
    }))
  };
}

async function updateInstallationOrder(id, input = {}) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const current = await client.query(
      "SELECT * FROM public.instalacao_ordens WHERE id = $1 FOR UPDATE",
      [String(id)]
    );
    if (!current.rows[0]) {
      await client.query("ROLLBACK");
      return null;
    }

    const allowed = {
      clienteId: clean(input.clienteId) || null,
      contratoId: clean(input.contratoId) || null,
      clienteNome: clean(input.clienteNome),
      endereco: clean(input.endereco),
      tecnicoNome: clean(input.tecnicoNome),
      status: clean(input.status) || null,
      etapaAtual: clean(input.etapaAtual) || null
    };
    const dados = input.dados && typeof input.dados === "object" ? input.dados : null;

    const result = await client.query(
      `UPDATE public.instalacao_ordens
          SET cliente_id = COALESCE($2, cliente_id),
              contrato_id = COALESCE($3, contrato_id),
              cliente_nome = CASE WHEN $4 IS NULL THEN cliente_nome ELSE $4 END,
              endereco = CASE WHEN $5 IS NULL THEN endereco ELSE $5 END,
              tecnico_nome = CASE WHEN $6 IS NULL THEN tecnico_nome ELSE $6 END,
              status = COALESCE($7, status),
              etapa_atual = COALESCE($8, etapa_atual),
              dados = CASE WHEN $9 IS NULL THEN dados ELSE dados || $9::jsonb END,
              atualizado_em = NOW()
        WHERE id = $1
        RETURNING *`,
      [
        String(id),
        allowed.clienteId,
        allowed.contratoId,
        Object.prototype.hasOwnProperty.call(input, "clienteNome") ? allowed.clienteNome : null,
        Object.prototype.hasOwnProperty.call(input, "endereco") ? allowed.endereco : null,
        Object.prototype.hasOwnProperty.call(input, "tecnicoNome") ? allowed.tecnicoNome : null,
        allowed.status,
        allowed.etapaAtual,
        dados ? JSON.stringify(dados) : null
      ]
    );

    const order = ordemResumo(result.rows[0]);
    await registrarEvento(client, order.id, "atualizada", "Dados da ordem atualizados", {
      status: order.status,
      etapaAtual: order.etapaAtual
    });
    await client.query("COMMIT");
    return order;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  ensureInstallationSchema,
  createInstallationOrder,
  listInstallationOrders,
  getInstallationOrder,
  updateInstallationOrder
};
