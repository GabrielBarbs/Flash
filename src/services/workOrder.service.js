const { Pool } = require("pg");
const { db } = require("../config/env");
const { requestIXC } = require("./ixc.service");

const pool = new Pool(db);

function clean(value) {
  return value == null ? "" : String(value).trim();
}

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
};
