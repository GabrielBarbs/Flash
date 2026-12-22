const { requestIXC, requestIXCAction } = require("../services/ixc.service");
const {
  getPopDirectory,
  resolveConcentradorLabel,
  resolveConcentradorForLogin,
  resolveConcentradoresForItems
} = require("../services/popDirectory.service");
const { formatCustomerAddress } = require("../utils/address");
const { normalizePlanName } = require("../utils/plan");
const {
  recordNetworkSnapshot,
  getOfflineMetrics
} = require("../services/networkMetrics.service");

function send(res, status, body) {
  res.writeHead(status);
  res.end(JSON.stringify(body));
}

function clean(value) {
  return value == null ? "" : String(value);
}

function pickStringByKeys(value, keys) {
  if (!value || typeof value !== "object") return "";
  for (const key of keys) {
    if (typeof value[key] === "string" && value[key].trim()) return value[key].trim();
  }
  for (const child of Object.values(value)) {
    if (child && typeof child === "object") {
      const result = pickStringByKeys(child, keys);
      if (result) return result;
    }
  }
  return "";
}

function findBase64(value) {
  if (typeof value === "string") {
    const normalized = value.replace(/^data:application\/pdf;base64,/i, "").trim();
    if (normalized.length > 100 && /^[A-Za-z0-9+/=\r\n]+$/.test(normalized)) return normalized;
    return "";
  }
  if (!value || typeof value !== "object") return "";
  for (const [key, child] of Object.entries(value)) {
    if (/base64|pdf|arquivo|file|documento|data/i.test(key)) {
      const result = findBase64(child);
      if (result) return result;
    }
  }
  for (const child of Object.values(value)) {
    const result = findBase64(child);
    if (result) return result;
  }
  return "";
}

function looksLikePixCode(value) {
  const text = String(value || "").trim().replace(/^["']|["']$/g, "");
  return text.length >= 20 && (/^000201/.test(text) || /br\.gov\.bcb\.pix/i.test(text));
}

function findPixCode(value, keys = []) {
  if (typeof value === "string") {
    const text = value.trim().replace(/^["']|["']$/g, "");
    return looksLikePixCode(text) ? text : "";
  }
  if (!value || typeof value !== "object") return "";

  for (const key of keys) {
    const candidate = findPixCode(value[key], []);
    if (candidate) return candidate;
  }
  for (const child of Object.values(value)) {
    const candidate = findPixCode(child, keys);
    if (candidate) return candidate;
  }
  return "";
}

function normalizePixAction(response) {
  const pixKeys = [
    "pix_copia_cola",
    "pixCopiaCola",
    "codigo_pix",
    "codigoPix",
    "codigo_pix_copia_cola",
    "copia_cola",
    "copiaCola",
    "copiaecola",
    "pix",
    "brcode",
    "payload",
    "data",
    "content",
    "retorno",
    "resultado"
  ];
  const codigoPix = findPixCode(response, pixKeys);
  const qrCode = pickStringByKeys(response, [
    "pix_qr_code",
    "pixQrCode",
    "qr_code_base64",
    "qrCodeBase64",
    "qr_code",
    "qrCode"
  ]);
  return {
    ok: Boolean(codigoPix || qrCode),
    codigoPix,
    qrCode
  };
}

function normalizeBoletoAction(response) {
  const pdfUrl = pickStringByKeys(response, [
    "pdf_url",
    "pdfUrl",
    "link_boleto",
    "linkBoleto",
    "link",
    "url"
  ]);
  return {
    ok: Boolean(pdfUrl || findBase64(response)),
    pdfUrl,
    pdfBase64: findBase64(response)
  };
}

async function obterFaturaDoCliente(faturaId, clienteId) {
  const response = await requestIXC("fn_areceber", {
    qtype: "fn_areceber.id",
    query: faturaId,
    oper: "=",
    page: "1",
    rp: "1",
    sortname: "fn_areceber.id",
    sortorder: "desc"
  });
  const fatura = (response.registros || [])[0] || null;
  if (!fatura) return null;

  const faturaClienteId = clean(fatura.id_cliente || fatura.cliente_id);
  if (faturaClienteId && faturaClienteId === clienteId) return fatura;

  const contratos = await obterContratos(clienteId);
  const contratoIds = new Set(contratos.map((contrato) => clean(contrato.id)).filter(Boolean));
  return contratoIds.has(clean(fatura.id_contrato)) ? fatura : null;
}

function clienteResumo(cliente) {
  return {
    id: clean(cliente.id),
    nome: clean(cliente.razao),
    nomeFantasia: clean(cliente.fantasia),
    ativo: clean(cliente.ativo),
    cpfCnpj: clean(cliente.cnpj_cpf),
    telefone: clean(cliente.telefone_celular || cliente.fone),
    whatsapp: clean(cliente.whatsapp),
    email: clean(cliente.email),
    endereco: {
      logradouro: clean(cliente.endereco),
      numero: clean(cliente.numero),
      complemento: clean(cliente.complemento),
      bairro: clean(cliente.bairro),
      cep: clean(cliente.cep),
      cidadeId: clean(cliente.cidade),
      ufId: clean(cliente.uf)
    },
    dataCadastro: clean(cliente.data_cadastro),
    ultimaAtualizacao: clean(cliente.ultima_atualizacao)
  };
}

function contratoResumo(contrato) {
  return {
    id: clean(contrato.id),
    tipo: clean(contrato.tipo),
    status: clean(contrato.status),
    statusInternet: clean(contrato.status_internet),
    planoId: clean(contrato.id_vd_contrato),
    planoOriginal: clean(contrato.contrato || contrato.descricao_aux_plano_venda),
    plano: normalizePlanName(contrato.contrato || contrato.descricao_aux_plano),
    data: clean(contrato.data),
    dataAtivacao: clean(contrato.data_ativacao),
    dataRenovacao: clean(contrato.data_renovacao),
    pagoAte: clean(contrato.pago_ate_data),
    valor: clean(contrato.valor || contrato.valor_contrato || contrato.valor_plano || contrato.valor_mensalidade || contrato.vlr_contrato)
  };
}

function tituloEstaPago(titulo) {
  return ["p", "pago", "paid", "recebido", "recebida"].includes(
    clean(titulo.status).toLowerCase()
  );
}

function tituloEstaCancelado(titulo) {
  return ["c", "cancelado", "cancelada", "r", "renegociado", "renegociada"].includes(
    clean(titulo.status).toLowerCase()
  );
}

function tituloEstaAtrasado(titulo) {
  if (tituloEstaPago(titulo) || tituloEstaCancelado(titulo) || !titulo.vencimento) return false;
  const vencimento = new Date(titulo.vencimento);
  if (Number.isNaN(vencimento.getTime())) return false;
  const hoje = new Date();
  const hojeSemHora = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  const vencimentoSemHora = new Date(vencimento.getFullYear(), vencimento.getMonth(), vencimento.getDate());
  return vencimentoSemHora < hojeSemHora;
}

function contratoComFinanceiro(contrato, financeiro) {
  const faturasContrato = Array.isArray(financeiro?.titulos) ? financeiro.titulos : [];
  const abertas = faturasContrato.filter((titulo) => !tituloEstaPago(titulo) && !tituloEstaCancelado(titulo));
  const atrasadas = abertas.filter(tituloEstaAtrasado);
  const referencia = atrasadas[atrasadas.length - 1] || abertas[0] || faturasContrato[0] || null;

  return {
    ...contrato,
    faturas: faturasContrato,
    valor: contrato.valor || clean(referencia?.valor),
    emAtraso: atrasadas.length > 0
  };
}

function loginResumo(login) {
  return {
    id: clean(login.id),
    clienteId: clean(login.id_cliente),
    contratoId: clean(login.id_contrato),
    login: clean(login.login),
    ativo: clean(login.ativo),
    online: clean(login.online),
    ip: clean(login.ip),
    mac: clean(login.mac),
    tipoConexao: clean(login.tipo_conexao),
    conexao: clean(login.conexao),
    concentradorId: clean(login.id_concentrador),
    concentrador: clean(login.concentrador),
    inicioSessao: clean(login.ultima_conexao_inicial),
    fimSessao: clean(login.ultima_conexao_final),
    tempoConectado: clean(login.tempo_conectado),
    downloadAtual: clean(login.download_atual),
    uploadAtual: clean(login.upload_atual)
  };
}

async function obterRede(clienteId) {
  try {
    const response = await requestIXC("radusuarios", {
      page: "1",
      rp: "20",
      sortname: "radusuarios.id",
      sortorder: "desc",
      grid_param: JSON.stringify([
        { TB: "radusuarios.id_cliente", OP: "=", P: clienteId }
      ])
    });

    const logins = (response.registros || []).map(loginResumo);
    for (const login of logins) {
      login.concentrador = login.concentrador || login.concentradorId;
    }
    await resolveConcentradoresForItems(logins, {
      valueKey: "concentrador",
      loginKey: "id",
      concurrency: 5
    });

    logins.sort((a, b) => {
      if (a.online === "S" && b.online !== "S") return -1;
      if (a.online !== "S" && b.online === "S") return 1;
      if (a.ativo === "S" && b.ativo !== "S") return -1;
      if (a.ativo !== "S" && b.ativo === "S") return 1;
      return Number(b.id || 0) - Number(a.id || 0);
    });

    return {
      disponivel: true,
      total: Number(response.total || logins.length),
      principal: logins[0] || null,
      logins
    };
  } catch (error) {
    console.error("IXC radusuarios:", error.message);
    return {
      disponivel: false,
      total: 0,
      principal: null,
      logins: [],
      erro: "Consulta de rede indisponível"
    };
  }
}

function financeiroResumo(registros) {
  const titulos = registros.map((titulo) => ({
    id: clean(titulo.id),
    contratoId: clean(titulo.id_contrato),
    status: clean(titulo.status),
    vencimento: clean(titulo.data_vencimento),
    emissao: clean(titulo.data_emissao),
    valor: clean(titulo.valor),
    valorRecebido: clean(titulo.valor_recebido),
    juros: clean(titulo.valor_juros || titulo.juros),
    pagamento: clean(titulo.data_recebimento || titulo.data_pagamento || titulo.data),
    formaPagamento: clean(titulo.tipo_recebimento || titulo.forma_recebimento || titulo.forma_pagamento || titulo.tipo_pagamento),
    documento: clean(titulo.documento)
  }));

  return {
    quantidade: titulos.length,
    titulos
  };
}

function normalizeCpf(value) {
  return clean(value).replace(/[^0-9]/g, "");
}

async function buscarClientePorCpf(cpf) {
  const queries = [cpf];
  if (cpf.length === 11) {
    queries.push(
      cpf.slice(0, 3) + "." + cpf.slice(3, 6) + "." + cpf.slice(6, 9) + "-" + cpf.slice(9)
    );
  } else if (cpf.length === 14) {
    queries.push(
      cpf.slice(0, 2) + "." + cpf.slice(2, 5) + "." + cpf.slice(5, 8) + "/" + cpf.slice(8, 12) + "-" + cpf.slice(12)
    );
  }

  for (const query of queries) {
    const response = await requestIXC("cliente", {
      qtype: "cliente.cnpj_cpf",
      query,
      oper: "=",
      page: "1",
      rp: "5",
      sortname: "cliente.id",
      sortorder: "desc"
    });
    const cliente = (response.registros || [])[0] || null;
    if (cliente) return cliente;
  }

  return null;
}

async function buscarClientes(query) {
  const response = await requestIXC("cliente", {
    qtype: "cliente.razao",
    query,
    oper: "L",
    page: "1",
    rp: "20",
    sortname: "cliente.razao",
    sortorder: "asc"
  });

  return {
    total: Number(response.total || 0),
    clientes: (response.registros || []).map(clienteResumo)
  };
}

function offlineResumo(login) {
  return {
    clienteId: clean(login.id_cliente),
    clienteNome: clean(
      login.razao ||
      login.nome_cliente ||
      login.cliente_razao ||
      login.cliente ||
      login.nome
    ),
    endereco: "",
    loginId: clean(login.id),
    login: clean(login.login),
    ativo: clean(login.ativo),
    online: clean(login.online),
    ip: clean(login.ip),
    mac: clean(login.mac),
    concentrador: clean(login.concentrador || login.id_concentrador),
    inicioSessao: clean(login.ultima_conexao_inicial),
    fimSessao: clean(login.ultima_conexao_final),
    tempoConectado: clean(login.tempo_conectado),
    causaRadius: clean(
      login.acctterminatecause ||
      login.acct_terminate_cause ||
      login.terminate_cause ||
      login.motivo_desconexao ||
      login.motivo
    )
  };
}

async function ultimaCausaRadacct(login) {
  const username = clean(login?.login);
  if (!username) return "";

  try {
    const response = await requestIXC("radacct", {
      qtype: "radacct.username",
      query: username,
      oper: "=",
      page: "1",
      rp: "1",
      sortname: "radacct.acctstarttime",
      sortorder: "desc"
    });
    const row = (response.registros || [])[0] || {};
    return clean(
      row.acctterminatecause ||
      row.terminate_cause ||
      row.terminateCause ||
      row.motivo_desconexao ||
      row.motivo
    );
  } catch (error) {
    console.warn(`IXC causa da sessão ${username}:`, error.message);
    return "";
  }
}

async function listarClientesOffline() {
  const pageSize = 500;
  const maxRegistros = 5000;
  const primeira = await requestIXC("radusuarios", {
    page: "1",
    rp: String(pageSize),
    sortname: "radusuarios.ultima_conexao_final",
    sortorder: "asc",
    grid_param: JSON.stringify([
      { TB: "radusuarios.online", OP: "=", P: "N" },
      { TB: "radusuarios.ativo", OP: "=", P: "S" }
    ])
  });

  const total = Math.min(Number(primeira.total || 0), maxRegistros);
  const paginas = Math.min(Math.ceil(total / pageSize), Math.ceil(maxRegistros / pageSize));
  const respostas = [primeira];

  for (let pagina = 2; pagina <= paginas; pagina += 1) {
    respostas.push(await requestIXC("radusuarios", {
      page: String(pagina),
      rp: String(pageSize),
      sortname: "radusuarios.ultima_conexao_final",
      sortorder: "asc",
      grid_param: JSON.stringify([
        { TB: "radusuarios.online", OP: "=", P: "N" },
        { TB: "radusuarios.ativo", OP: "=", P: "S" }
      ])
    }));
  }

  const vistos = new Set();
  const clientes = [];

  for (const resposta of respostas) {
    for (const login of resposta.registros || []) {
      const item = offlineResumo(login);
      if (!item.clienteId || vistos.has(item.loginId || item.clienteId)) continue;
      vistos.add(item.loginId || item.clienteId);
      clientes.push(item);
    }
  }

  const idsClientes = [...new Set(clientes.map((item) => item.clienteId).filter(Boolean))];

  // radusuarios não expõe razão social nesta instalação. Resolve os nomes
  // numa única leitura em lote, evitando uma requisição por cliente.
  try {
    if (idsClientes.length) {
      const respostaClientes = await requestIXC("cliente", {
        qtype: "cliente.id",
        query: idsClientes.join(","),
        oper: "IN",
        page: "1",
        rp: String(idsClientes.length),
        sortname: "cliente.id",
        sortorder: "asc"
      });

      const dadosClientes = new Map(
        (respostaClientes.registros || []).map((cliente) => [
          clean(cliente.id),
          {
            nome: clean(cliente.razao || cliente.fantasia),
            endereco: formatCustomerAddress(cliente)
          }
        ])
      );

      for (const item of clientes) {
        const dados = dadosClientes.get(item.clienteId);
        if (!dados) continue;
        item.clienteNome = dados.nome || item.clienteNome;
        item.endereco = dados.endereco || item.endereco;
      }
    }
  } catch (error) {
    // A listagem de indisponibilidade continua disponível mesmo se o IXC
    // recusar a operação IN para clientes.
    console.warn("IXC nomes clientes offline:", error.message);
  }

  await resolveConcentradoresForItems(clientes, {
    valueKey: "concentrador",
    loginKey: "loginId",
    concurrency: 5
  });

  // A lista de offline é construída a partir de radusuarios, que não traz a
  // causa da última sessão em algumas instalações do IXC. Busca a última
  // linha do radacct por login para preencher Lost-Carrier e Power fail (ou
  // qualquer outra causa retornada pelo IXC), sem depender da SmartOLT.
  let cursor = 0;
  const causaConcurrency = 8;
  async function preencherCausas() {
    while (cursor < clientes.length) {
      const index = cursor;
      cursor += 1;
      const item = clientes[index];
      if (item.causaRadius) continue;
      item.causaRadius = await ultimaCausaRadacct(item);
    }
  }
  await Promise.all(Array.from({ length: Math.min(causaConcurrency, clientes.length) }, preencherCausas));

  return {
    total,
    exibidos: clientes.length,
    nomesResolvidos: clientes.filter((item) => item.clienteNome).length,
    limitado: Number(primeira.total || 0) > maxRegistros,
    consultadoEm: new Date().toISOString(),
    clientes
  };
}

async function obterCliente(id) {
  const response = await requestIXC("cliente", {
    qtype: "cliente.id",
    query: id,
    oper: "=",
    page: "1",
    rp: "1",
    sortname: "cliente.id",
    sortorder: "asc"
  });

  return (response.registros || [])[0] || null;
}

async function obterContratos(clienteId) {
  const response = await requestIXC("cliente_contrato", {
    qtype: "cliente_contrato.id_cliente",
    query: clienteId,
    oper: "=",
    page: "1",
    rp: "100",
    sortname: "cliente_contrato.id",
    sortorder: "desc"
  });

  return (response.registros || []).map(contratoResumo);
}

async function obterFinanceiro(contratos) {
  const resultados = await Promise.all(
    contratos.map(async (contrato) => {
      const response = await requestIXC("fn_areceber", {
        qtype: "fn_areceber.id_contrato",
        query: contrato.id,
        oper: "=",
        page: "1",
        rp: "500",
        sortname: "fn_areceber.data_vencimento",
        sortorder: "desc",
        grid_param: JSON.stringify([
          { TB: "fn_areceber.liberado", OP: "=", P: "S" },
          { TB: "fn_areceber.status", OP: "!=", P: "C" }
        ])
      });

      return {
        contratoId: contrato.id,
        ...financeiroResumo(response.registros || [])
      };
    })
  );

  return resultados;
}

function onuResumo(onu) {
  return {
    id: clean(onu.id),
    nome: clean(onu.nome),
    contratoId: clean(onu.id_contrato),
    loginId: clean(onu.id_login),
    oltId: clean(onu.id_transmissor),
    caixaFtthId: clean(onu.id_caixa_ftth),
    portaFtth: clean(onu.porta_ftth),
    mac: clean(onu.mac),
    ponId: clean(onu.ponid),
    numero: clean(onu.onu_numero),
    tipo: clean(onu.onu_tipo),
    sinalRx: clean(onu.sinal_rx),
    sinalTx: clean(onu.sinal_tx),
    temperatura: clean(onu.temperatura),
    dataSinal: clean(onu.data_sinal),
    causaUltimaQueda: clean(onu.causa_ultima_queda),
    distancia: clean(onu.distancia_onu)
  };
}

async function obterOnus(contratos) {
  if (!contratos.length) {
    return {
      disponivel: true,
      total: 0,
      principal: null,
      onus: []
    };
  }

  try {
    const respostas = await Promise.all(
      contratos.map((contrato) =>
        requestIXC("radpop_radio_cliente_fibra", {
          page: "1",
          rp: "10",
          sortname: "radpop_radio_cliente_fibra.id",
          sortorder: "desc",
          grid_param: JSON.stringify([
            { TB: "radpop_radio_cliente_fibra.id_contrato", OP: "=", P: contrato.id }
          ])
        })
      )
    );

    const vistos = new Set();
    const onus = [];

    for (const resposta of respostas) {
      for (const registro of resposta.registros || []) {
        const onu = onuResumo(registro);
        if (!vistos.has(onu.id)) {
          vistos.add(onu.id);
          onus.push(onu);
        }
      }
    }

    const principal =
      onus.find((onu) => onu.sinalRx || onu.dataSinal) ||
      onus[0] ||
      null;

    return {
      disponivel: true,
      total: onus.length,
      principal,
      onus
    };
  } catch (error) {
    console.error("IXC ONU fibra:", error.message);
    return {
      disponivel: false,
      total: 0,
      principal: null,
      onus: [],
      erro: "Consulta de ONU indisponível"
    };
  }
}

function comodatoResumo(item) {
  return {
    id: clean(item.id),
    contratoId: clean(item.id_contrato),
    produtoId: clean(item.id_produto),
    patrimonioId: clean(item.id_patrimonio),
    descricao: clean(item.descricao || item.produto || item.patrimonio),
    mac: clean(item.mac),
    numeroSerie: clean(item.numero_serie),
    numeroPatrimonial: clean(item.numero_patrimonial),
    data: clean(item.data),
    quantidade: clean(item.qtde_saida || item.quantidade),
    valorUnitario: clean(item.valor_unitario),
    valorTotal: clean(item.valor_total),
    status: clean(item.status_comodato),
    tipoProduto: clean(item.tipo_produto),
    tipo: clean(item.tipo)
  };
}

async function obterComodatos(contratos) {
  if (!contratos.length) {
    return {
      disponivel: true,
      total: 0,
      itens: []
    };
  }

  try {
    const respostas = await Promise.all(
      contratos.map((contrato) =>
        requestIXC("cliente_contrato_comodato", {
          qtype: "movimento_produtos.id",
          query: "1",
          oper: ">=",
          page: "1",
          rp: "20",
          sortname: "movimento_produtos.id",
          sortorder: "desc",
          grid_param: JSON.stringify([
            { TB: "movimento_produtos.id_contrato", OP: "=", P: contrato.id },
            { TB: "movimento_produtos.status_comodato", OP: "=", P: "E" }
          ])
        })
      )
    );

    const vistos = new Set();
    const itens = [];

    for (const resposta of respostas) {
      for (const registro of resposta.registros || []) {
        const item = comodatoResumo(registro);
        const chave = item.id || [
          item.contratoId,
          item.produtoId,
          item.patrimonioId,
          item.numeroSerie,
          item.mac
        ].join(":");

        if (!vistos.has(chave)) {
          vistos.add(chave);
          itens.push(item);
        }
      }
    }

    return {
      disponivel: true,
      total: itens.length,
      itens
    };
  } catch (error) {
    console.error("IXC comodatos:", error.message);
    return {
      disponivel: false,
      total: 0,
      itens: [],
      erro: "Consulta de comodatos indisponível"
    };
  }
}

function osResumo(os) {
  return {
    id: clean(os.id),
    clienteId: clean(os.id_cliente),
    tipo: clean(os.tipo),
    status: clean(os.status),
    assuntoId: clean(os.id_assunto),
    setor: clean(os.setor),
    tecnicoId: clean(os.id_tecnico),
    prioridade: clean(os.prioridade),
    protocolo: clean(os.protocolo),
    mensagem: clean(os.mensagem),
    dataAbertura: clean(os.data_abertura),
    dataAgenda: clean(os.data_agenda),
    dataFinal: clean(os.data_final),
    dataFechamento: clean(os.data_fechamento),
    origem: clean(os.origem_os_aberta)
  };
}

function isInternalValidationOrder(os) {
  const text = [
    os.tipo,
    os.assunto,
    os.assunto_nome,
    os.descricao_assunto,
    os.tipo_descricao,
    os.processo,
    os.mensagem
  ].map(clean).join(" ").toLowerCase();

  return /valida[cç][aã]o|validar|confer[eê]ncia\s+(da\s+)?o\.?s\.?|teste\s+de\s+sinal|sinal\s+da\s+cto|etapa\s+de\s+instala[cç][aã]o/.test(text);
}

function protocolStatus(value) {
  const status = clean(value).trim().toLowerCase();
  if (["f", "finalizado", "finalizada", "encerrado", "encerrada", "e"].includes(status)) {
    return { code: "finalizado", label: "Finalizado" };
  }
  if (["c", "cancelado", "cancelada"].includes(status)) {
    return { code: "cancelado", label: "Cancelado" };
  }
  if (["a", "aberto", "aberta", "p", "pendente", "agendado", "agendada"].includes(status)) {
    return { code: "andamento", label: "Em andamento" };
  }
  return { code: "andamento", label: "Em andamento" };
}

function protocolText(value) {
  const text = clean(value).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  if (!text || /^\d+$/.test(text) || /^[A-Za-z]$/.test(text) || text.length > 120) return "";
  return text;
}

function protocolTypeLabel(value) {
  const type = clean(value).trim().toLowerCase();
  const labels = {
    c: "Solicitação de suporte",
    i: "Instalação",
    m: "Manutenção",
    s: "Suporte técnico",
    t: "Suporte técnico",
    r: "Reclamação"
  };
  return labels[type] || "Atendimento Flash";
}

function protocolOrigin(value) {
  const origin = clean(value).trim().toLowerCase();
  if (!origin) return "Cliente";
  if (["cliente", "portal", "app", "site", "whatsapp", "p"].includes(origin)) return "Cliente";
  if (["central", "telefone", "call center", "c"].includes(origin)) return "Central de atendimento";
  if (["tecnico", "técnico", "equipe técnica", "t"].includes(origin)) return "Equipe técnica";
  if (["sistema", "automático", "automatico", "s"].includes(origin)) return "Sistema";
  return "Atendimento Flash";
}

function protocolActor(os) {
  const actor = [
    os.nome_usuario,
    os.usuario_nome,
    os.usuario_abertura,
    os.aberto_por,
    os.solicitante,
    os.nome_funcionario,
    os.funcionario_nome
  ].map(protocolText).find(Boolean);
  return actor || protocolOrigin(os.origem_os_aberta);
}

function protocolTitle(os, subjects = new Map()) {
  const subject = protocolText(subjects.get(clean(os.id_assunto)));
  if (subject) return subject;

  const candidate = [
    os.assunto,
    os.assunto_nome,
    os.descricao_assunto,
    os.tipo_descricao
  ].map(protocolText).find(Boolean);
  return candidate || protocolTypeLabel(os.tipo);
}

async function resolveProtocolSubjects(registros) {
  const ids = [...new Set(registros.map((item) => clean(item.id_assunto)).filter(Boolean))];
  if (!ids.length) return new Map();

  for (const table of ["su_oss_assunto", "su_oss_assuntos"]) {
    try {
      const response = await requestIXC(table, {
        qtype: `${table}.id`,
        query: ids.join(","),
        oper: "IN",
        page: "1",
        rp: String(ids.length),
        sortname: `${table}.id`,
        sortorder: "asc"
      });
      const subjects = new Map();
      for (const item of response.registros || []) {
        const name = [
          item.nome,
          item.assunto,
          item.descricao,
          item.descricao_assunto
        ].map(protocolText).find(Boolean);
        if (name) subjects.set(clean(item.id), name);
      }
      if (subjects.size) return subjects;
    } catch {
      // Algumas instalações usam outro nome para a tabela de assuntos.
    }
  }
  return new Map();
}

function protocoloClienteResumo(os, subjects = new Map()) {
  const status = protocolStatus(os.status);
  const titulo = protocolTitle(os, subjects);
  const protocolo = protocolText(os.protocolo) || clean(os.id);
  const solicitante = protocolActor(os);
  const resumo = status.code === "finalizado"
    ? `Atendimento de ${titulo.toLowerCase()} finalizado pela equipe Flash.`
    : status.code === "cancelado"
      ? `Solicitação de ${titulo.toLowerCase()} encerrada.`
      : `Solicitação de ${titulo.toLowerCase()} aberta por ${solicitante.toLowerCase()}.`;

  return {
    id: clean(os.id),
    protocolo,
    titulo,
    assunto: titulo,
    solicitante,
    origem: protocolOrigin(os.origem_os_aberta),
    status: status.label,
    statusCodigo: status.code,
    dataAbertura: clean(os.data_abertura),
    dataFechamento: clean(os.data_fechamento || os.data_final),
    dataAtualizacao: clean(os.data_fechamento || os.data_final || os.data_agenda || os.data_abertura),
    resumo
  };
}

async function obterProtocolosCliente(clienteId, options = {}) {
  const requestedPage = Math.max(1, Number(options.page) || 1);
  const requestedLimit = Math.min(100, Math.max(1, Number(options.limit) || 50));
  const statusFilter = clean(options.status || "todos").toLowerCase();
  const pageSize = 100;
  const maxRecords = 5000;
  const first = await requestIXC("su_oss_chamado", {
    page: "1",
    rp: String(pageSize),
    sortname: "su_oss_chamado.id",
    sortorder: "desc",
    grid_param: JSON.stringify([
      { TB: "su_oss_chamado.id_cliente", OP: "=", P: clienteId }
    ])
  });

  const totalIXC = Math.min(Number(first.total || (first.registros || []).length), maxRecords);
  const pages = Math.min(Math.ceil(totalIXC / pageSize), Math.ceil(maxRecords / pageSize));
  const registros = [...(first.registros || [])];

  for (let page = 2; page <= pages; page += 1) {
    const response = await requestIXC("su_oss_chamado", {
      page: String(page),
      rp: String(pageSize),
      sortname: "su_oss_chamado.id",
      sortorder: "desc",
      grid_param: JSON.stringify([
        { TB: "su_oss_chamado.id_cliente", OP: "=", P: clienteId }
      ])
    });
    registros.push(...(response.registros || []));
    if (!(response.registros || []).length) break;
  }

  const registrosPublicos = registros.filter((item) => !isInternalValidationOrder(item));
  const subjects = await resolveProtocolSubjects(registrosPublicos);
  const todos = registrosPublicos.map((item) => protocoloClienteResumo(item, subjects));
  const filtrados = statusFilter === "todos"
    ? todos
    : todos.filter((item) => item.statusCodigo === statusFilter);
  const inicio = (requestedPage - 1) * requestedLimit;
  const protocolos = filtrados.slice(inicio, inicio + requestedLimit);

  return {
    disponivel: true,
    total: filtrados.length,
    page: requestedPage,
    limit: requestedLimit,
    hasMore: inicio + protocolos.length < filtrados.length,
    resumo: {
      todos: todos.length,
      andamento: todos.filter((item) => item.statusCodigo === "andamento").length,
      finalizados: todos.filter((item) => item.statusCodigo === "finalizado").length,
      cancelados: todos.filter((item) => item.statusCodigo === "cancelado").length
    },
    protocolos
  };
}

async function obterOrdensServico(clienteId) {
  try {
    const response = await requestIXC("su_oss_chamado", {
      page: "1",
      rp: "50",
      sortname: "su_oss_chamado.id",
      sortorder: "desc",
      grid_param: JSON.stringify([
        { TB: "su_oss_chamado.id_cliente", OP: "=", P: clienteId }
      ])
    });

    const ordens = (response.registros || []).map(osResumo);
    const abertas = ordens.filter((os) => os.status === "A");
    const recentes = ordens.slice(0, 10);

    return {
      disponivel: true,
      total: Number(response.total || ordens.length),
      abertas,
      recentes,
      principalAberta: abertas[0] || null
    };
  } catch (error) {
    console.error("IXC ordens servico:", error.message);
    return {
      disponivel: false,
      total: 0,
      abertas: [],
      recentes: [],
      principalAberta: null,
      erro: "Consulta de ordens de serviço indisponível"
    };
  }
}




function fiscalText(value) {
  const text = clean(value).trim();
  return text === "0" ? "" : text;
}

function notaFiscalResumo(nota, source = "ixc") {
  const pdfUrl = clean(nota.pdf_url || nota.pdfUrl || nota.link_pdf || nota.link_danfe || nota.danfe_url || nota.url_pdf);
  const xmlUrl = clean(nota.xml_url || nota.xmlUrl || nota.link_xml || nota.url_xml);
  const notaId = fiscalText(nota.id || nota.id_nota || nota.id_nota_gerada);
  return {
    id: notaId,
    numero: fiscalText(nota.numero_nf || nota.numero_nota || nota.n_nf || nota.nr_nota || nota.numero || nota.nota),
    serie: fiscalText(nota.serie || nota.serie_nf),
    modelo: fiscalText(nota.modelo || nota.modelo_nf || nota.tipo_documento),
    dataEmissao: clean(nota.data_emissao || nota.data_saida || nota.emissao || nota.data),
    valor: clean(nota.valor_total || nota.valor || nota.total || nota.valor_nf),
    status: clean(nota.status || nota.situacao || nota.status_nota || nota.status_nf),
    contratoId: clean(nota.id_contrato || nota.contrato_id),
    pdfUrl,
    xmlUrl,
    arquivoDisponivel: Boolean(pdfUrl || xmlUrl),
    source
  };
}

function deduplicateFiscalNotes(notas) {
  const seen = new Set();
  return notas.filter((nota) => {
    const identity = nota.numero
      ? "numero:" + nota.numero + ":" + nota.serie
      : "id:" + nota.source + ":" + nota.id + ":" + nota.dataEmissao;
    if (!identity || seen.has(identity)) return false;
    seen.add(identity);
    return true;
  }).sort((a, b) => {
    const first = new Date(String(a.dataEmissao || "").replace(" ", "T")).getTime() || 0;
    const second = new Date(String(b.dataEmissao || "").replace(" ", "T")).getTime() || 0;
    return second - first;
  });
}

async function obterNotasFiscais(clienteId) {
  const recursos = [
    { nome: "vd_saida", campo: "vd_saida.id_cliente" },
    { nome: "nf_gerada", campo: "nf_gerada.id_cliente" },
    { nome: "nota_fiscal", campo: "nota_fiscal.id_cliente" }
  ];
  const falhas = [];
  const fontes = [];
  const notasEncontradas = [];

  for (const recurso of recursos) {
    try {
      const response = await requestIXC(recurso.nome, {
        qtype: recurso.campo,
        query: clienteId,
        oper: "=",
        page: "1",
        rp: "500",
        sortname: recurso.nome + ".id",
        sortorder: "desc"
      });
      const registros = response.registros || [];
      const notas = registros
        .map((registro) => notaFiscalResumo(registro, recurso.nome))
        .filter((nota) => (
          recurso.nome !== "vd_saida" ||
          nota.numero ||
          nota.modelo ||
          nota.pdfUrl ||
          nota.xmlUrl
        ));
      fontes.push({ recurso: recurso.nome, registros: registros.length, fiscais: notas.length });
      notasEncontradas.push(...notas);
    } catch (error) {
      fontes.push({ recurso: recurso.nome, registros: 0, fiscais: 0, erro: error.message });
      falhas.push(recurso.nome + ": " + error.message);
    }
  }

  try {
    const contratos = await obterContratos(clienteId);
    const registros = (await Promise.all(contratos.map(async (contrato) => {
      const response = await requestIXC("fn_areceber", {
        qtype: "fn_areceber.id_contrato",
        query: contrato.id,
        oper: "=",
        page: "1",
        rp: "500",
        sortname: "fn_areceber.data_vencimento",
        sortorder: "desc"
      });
      return response.registros || [];
    }))).flat();

    for (const registro of registros) {
      const ids = [
        registro.id_nota_gerada,
        registro.id_nota_gerada_opc2,
        registro.id_nota_gerada_opc3,
        registro.id_nota_gerada_opc4
      ].map(fiscalText).filter(Boolean);

      for (const id of ids) {
        notasEncontradas.push(notaFiscalResumo({
          id,
          numero: registro.numero_nota || registro.documento,
          data_emissao: registro.data_emissao || registro.data_vencimento,
          valor_total: registro.valor_total || registro.valor,
          id_contrato: registro.id_contrato,
          status: registro.status
        }, "fn_areceber"));
      }
    }
  } catch (error) {
    fontes.push({ recurso: "fn_areceber", registros: 0, fiscais: 0, erro: error.message });
    falhas.push("fn_areceber: " + error.message);
  }

  const notas = deduplicateFiscalNotes(notasEncontradas);
  return {
    disponivel: true,
    total: notas.length,
    notas,
    fonte: notas.length ? "ixc" : null,
    fontes,
    tentativas: falhas
  };
}

async function handleIXCRoutes(req, res) {
  const url = new URL(req.url, "http://localhost");

  const paymentMatch = url.pathname.match(/^\/api\/clientes\/faturas\/(\d+)\/(pix|boleto)$/);

  if (req.method === "POST" && paymentMatch) {
    const faturaId = paymentMatch[1];
    const tipoPagamento = paymentMatch[2];
    const clienteId = clean(url.searchParams.get("clienteId"));

    if (!/^\d+$/.test(clienteId)) {
      send(res, 400, { error: "clienteId é obrigatório" });
      return true;
    }

    try {
      const fatura = await obterFaturaDoCliente(faturaId, clienteId);
      if (!fatura) {
        send(res, 404, { error: "Fatura não encontrada para este cliente" });
        return true;
      }

      if (tipoPagamento === "pix") {
        const response = await requestIXCAction("get_pix", { id_areceber: faturaId });
        const pix = normalizePixAction(response);
        if (!pix.ok) {
          send(res, 422, { error: "O IXC não disponibilizou o Pix para esta fatura" });
          return true;
        }
        send(res, 200, { faturaId, ...pix });
        return true;
      }

      const response = await requestIXCAction("get_boleto", {
        boletos: faturaId,
        juro: "",
        multa: "",
        atualiza_boleto: "",
        tipo_boleto: "arquivo",
        base64: "S",
        layout_impressao: ""
      });
      const boleto = normalizeBoletoAction(response);
      if (!boleto.ok) {
        send(res, 422, { error: "O IXC não disponibilizou o boleto para esta fatura" });
        return true;
      }
      send(res, 200, { faturaId, ...boleto });
    } catch (error) {
      console.error(`IXC pagamento ${tipoPagamento}:`, error.message);
      send(res, 502, { error: `Não foi possível gerar o pagamento por ${tipoPagamento} agora` });
    }

    return true;
  }

  if (req.method === "GET" && url.pathname === "/api/ixc/clientes/resumo") {
    try {
      const response = await requestIXC("cliente", {
        qtype: "cliente.id",
        query: "1",
        oper: ">=",
        page: "1",
        rp: "1",
        sortname: "cliente.id",
        sortorder: "desc"
      });

      send(res, 200, { total: Number(response.total || 0) });
    } catch (error) {
      console.error("IXC clientes resumo:", error.message);
      send(res, 502, { error: "Falha ao consultar IXC" });
    }

    return true;
  }

  if (req.method === "GET" && url.pathname === "/api/clientes/consulta-cpf") {
    const cpf = normalizeCpf(url.searchParams.get("cpf"));

    if (![11, 14].includes(cpf.length)) {
      send(res, 400, { error: "Digite um CPF ou CNPJ válido" });
      return true;
    }

    try {
      const cliente = await buscarClientePorCpf(cpf);
      if (!cliente) {
        send(res, 404, { error: "CPF/CNPJ não encontrado no cadastro da Flash" });
        return true;
      }

      const contratos = await obterContratos(clean(cliente.id));
      const contratoAtual =
        contratos.find((contrato) => contrato.statusInternet === "A" || contrato.status === "A") ||
        contratos[0] ||
        null;
      const financeiroAtual = contratos.length ? await obterFinanceiro(contratos) : [];
      const contratosComFinanceiro = contratos.map((contrato) =>
        contratoComFinanceiro(
          contrato,
          financeiroAtual.find((financeiro) => financeiro.contratoId === contrato.id)
        )
      );
      const contratoAtualDetalhado =
        contratosComFinanceiro.find((contrato) => contrato.id === contratoAtual?.id) ||
        contratosComFinanceiro[0] ||
        null;
      const faturas = Array.from(
        new Map(
          contratosComFinanceiro
            .flatMap((contrato) => contrato.faturas || [])
            .map((fatura) => [
              fatura.id || `${fatura.vencimento}:${fatura.valor}:${fatura.documento}`,
              fatura
            ])
        ).values()
      );

      send(res, 200, {
        ok: true,
        cliente: {
          id: clean(cliente.id),
          nome: clean(cliente.razao || cliente.fantasia),
          cpfCnpj: clean(cliente.cnpj_cpf),
          email: clean(cliente.email),
          telefone: clean(cliente.telefone_celular || cliente.fone),
          whatsapp: clean(cliente.whatsapp),
          endereco: formatCustomerAddress(cliente)
        },
        plano: normalizePlanName(contratoAtualDetalhado?.plano),
        contratoId: clean(contratoAtualDetalhado?.id),
        contratos: contratosComFinanceiro,
        faturas
      });
    } catch (error) {
      console.error("IXC consulta por CPF:", error.message);
      send(res, 502, { error: "Não foi possível consultar o cadastro agora" });
    }

    return true;
  }

  if (req.method === "GET" && url.pathname === "/api/clientes/busca") {
    const q = clean(url.searchParams.get("q")).trim();

    if (q.length < 2) {
      send(res, 400, { error: "Informe pelo menos 2 caracteres para a busca" });
      return true;
    }

    try {
      send(res, 200, await buscarClientes(q));
    } catch (error) {
      console.error("IXC busca clientes:", error.message);
      send(res, 502, { error: "Falha ao pesquisar clientes no IXC" });
    }

    return true;
  }

  if (req.method === "GET" && url.pathname === "/api/ixc/radacct/amostra") {
    try {
      const response = await requestIXC("radacct", {
        qtype: "radacct.radacctid",
        query: "1",
        oper: ">=",
        page: "1",
        rp: "1",
        sortname: "radacct.radacctid",
        sortorder: "desc"
      });

      const registro = (response.registros || [])[0] || null;
      send(res, 200, {
        disponivel: true,
        total: Number(response.total || 0),
        campos: registro ? Object.keys(registro).sort() : []
      });
    } catch (error) {
      console.error("IXC radacct:", error.message);
      send(res, 502, {
        disponivel: false,
        error: error.message
      });
    }

    return true;
  }

  if (req.method === "GET" && url.pathname === "/api/ixc/pop-login-diagnostico") {
    const loginId = clean(url.searchParams.get("login")).trim();

    if (!loginId) {
      send(res, 400, { error: "Informe ?login=<id_radusuarios>" });
      return true;
    }

    try {
      const [radioCliente, fibraCliente] = await Promise.all([
        requestIXC("radpop_radio_cliente", {
          page: "1",
          rp: "20",
          sortname: "radpop_radio_cliente.id",
          sortorder: "asc",
          grid_param: JSON.stringify([
            { TB: "radpop_radio_cliente.id_radusuarios", OP: "=", P: loginId }
          ])
        }),
        requestIXC("radpop_radio_cliente_fibra", {
          page: "1",
          rp: "20",
          sortname: "radpop_radio_cliente_fibra.id",
          sortorder: "asc",
          grid_param: JSON.stringify([
            { TB: "radpop_radio_cliente_fibra.id_login", OP: "=", P: loginId }
          ])
        })
      ]);

      const radioIds = [
        ...(radioCliente.registros || []).map((row) => clean(row.id_pop_radio || row.id_pop)),
        ...(fibraCliente.registros || []).map((row) => clean(row.id_transmissor || row.id_pop_radio || row.id_pop))
      ].filter(Boolean);

      let radios = [];
      if (radioIds.length) {
        const response = await requestIXC("radpop_radio", {
          qtype: "radpop_radio.id",
          query: [...new Set(radioIds)].join(","),
          oper: "IN",
          page: "1",
          rp: "100",
          sortname: "radpop_radio.id",
          sortorder: "asc"
        });
        radios = response.registros || [];
      }

      const popIds = [
        ...(radioCliente.registros || []).map((row) => clean(row.id_pop)),
        ...(fibraCliente.registros || []).map((row) => clean(row.id_pop)),
        ...radios.map((row) => clean(row.id_pop))
      ].filter(Boolean);

      let pops = [];
      if (popIds.length) {
        const response = await requestIXC("radpop", {
          qtype: "radpop.id",
          query: [...new Set(popIds)].join(","),
          oper: "IN",
          page: "1",
          rp: "100",
          sortname: "radpop.id",
          sortorder: "asc"
        });
        pops = response.registros || [];
      }

      send(res, 200, {
        loginId,
        radioCliente: (radioCliente.registros || []).map((row) => ({
          id: clean(row.id),
          id_radusuarios: clean(row.id_radusuarios),
          id_pop_radio: clean(row.id_pop_radio),
          id_pop: clean(row.id_pop),
          name: clean(row.name)
        })),
        fibraCliente: (fibraCliente.registros || []).map((row) => ({
          id: clean(row.id),
          id_login: clean(row.id_login),
          id_transmissor: clean(row.id_transmissor),
          id_pop_radio: clean(row.id_pop_radio),
          id_pop: clean(row.id_pop),
          nome: clean(row.nome)
        })),
        radios: radios.map((row) => ({
          id: clean(row.id),
          id_pop: clean(row.id_pop),
          descricao: clean(row.descricao),
          ip: clean(row.ip),
          ativo: clean(row.ativo)
        })),
        pops: pops.map((row) => ({
          id: clean(row.id),
          pop: clean(row.pop),
          nome: clean(row.nome),
          descricao: clean(row.descricao)
        }))
      });
    } catch (error) {
      console.error("Diagnóstico PoP por login:", error.message);
      send(res, 502, { error: error.message });
    }

    return true;
  }

  if (req.method === "GET" && url.pathname === "/api/ixc/radusuario-diagnostico") {
    const loginId = clean(url.searchParams.get("login")).trim();

    if (!loginId) {
      send(res, 400, { error: "Informe ?login=<id_radusuarios>" });
      return true;
    }

    try {
      const response = await requestIXC("radusuarios", {
        qtype: "radusuarios.id",
        query: loginId,
        oper: "=",
        page: "1",
        rp: "1",
        sortname: "radusuarios.id",
        sortorder: "asc"
      });

      const row = (response.registros || [])[0] || null;
      if (!row) {
        send(res, 404, { loginId, encontrado: false });
        return true;
      }

      const camposTecnicos = {};
      for (const [key, value] of Object.entries(row)) {
        const normalized = key.toLowerCase();
        if (
          normalized.includes("concentr") ||
          normalized.includes("transmiss") ||
          normalized.includes("pop") ||
          normalized.includes("radio") ||
          normalized.includes("nas") ||
          normalized.includes("login") ||
          normalized === "id" ||
          normalized.includes("cliente")
        ) {
          camposTecnicos[key] = value;
        }
      }

      send(res, 200, {
        loginId,
        encontrado: true,
        camposTecnicos
      });
    } catch (error) {
      console.error("Diagnóstico radusuarios:", error.message);
      send(res, 502, { error: error.message });
    }

    return true;
  }

  if (req.method === "GET" && url.pathname === "/api/ixc/concentrador-probe") {
    const candidatos = [
      "radconcentradores",
      "rad_concentradores",
      "concentrador",
      "concentradores",
      "radpop_concentrador",
      "radpop_concentradores",
      "nas"
    ];

    const resultados = [];

    for (const recurso of candidatos) {
      try {
        const response = await requestIXC(recurso, {
          qtype: `${recurso}.id`,
          query: "1",
          oper: ">=",
          page: "1",
          rp: "1",
          sortname: `${recurso}.id`,
          sortorder: "asc"
        });

        const registro = (response.registros || [])[0] || null;

        resultados.push({
          recurso,
          disponivel: true,
          total: Number(response.total || 0),
          campos: registro ? Object.keys(registro).sort() : []
        });
      } catch (error) {
        resultados.push({
          recurso,
          disponivel: false,
          erro: error.message
        });
      }
    }

    send(res, 200, { resultados });
    return true;
  }

  if (req.method === "GET" && url.pathname === "/api/clientes/offline") {
    try {
      send(res, 200, await listarClientesOffline());
    } catch (error) {
      console.error("IXC clientes offline:", error.message);
      send(res, 502, { error: "Falha ao consultar clientes offline no IXC" });
    }

    return true;
  }

  if (req.method === "GET" && url.pathname === "/api/metricas/offs") {
    try {
      send(res, 200, await getOfflineMetrics());
    } catch (error) {
      console.error("Metricas offline:", error.message);
      send(res, 500, { error: "Falha ao consultar métricas locais de indisponibilidade" });
    }

    return true;
  }

  const fiscalNotesMatch = url.pathname.match(/^\/api\/clientes\/(\d+)\/notas-fiscais$/);

  if (req.method === "GET" && fiscalNotesMatch) {
    const clienteId = fiscalNotesMatch[1];
    try {
      send(res, 200, await obterNotasFiscais(clienteId));
    } catch (error) {
      console.error("IXC notas fiscais cliente:", error.message);
      send(res, 502, { error: "Falha ao consultar notas fiscais" });
    }
    return true;
  }

  const protocolMatch = url.pathname.match(/^\/api\/clientes\/(\d+)\/protocolos$/);

  if (req.method === "GET" && protocolMatch) {
    const clienteId = protocolMatch[1];
    const status = clean(url.searchParams.get("status") || "todos");
    const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 50));

    try {
      send(res, 200, await obterProtocolosCliente(clienteId, { status, page, limit }));
    } catch (error) {
      console.error("IXC protocolos cliente:", error.message);
      send(res, 502, { error: "Falha ao consultar protocolos de atendimento" });
    }
    return true;
  }

  const match = url.pathname.match(/^\/api\/clientes\/(\d+)\/dashboard$/);

  if (req.method === "GET" && match) {
    const clienteId = match[1];

    try {
      const cliente = await obterCliente(clienteId);

      if (!cliente) {
        send(res, 404, { error: "Cliente não encontrado" });
        return true;
      }

      const contratos = await obterContratos(clienteId);
      const [financeiro, rede, equipamentos, comodatos, ordensServico] = await Promise.all([
        obterFinanceiro(contratos),
        obterRede(clienteId),
        obterOnus(contratos),
        obterComodatos(contratos),
        obterOrdensServico(clienteId)
      ]);

      const clienteView = clienteResumo(cliente);

      recordNetworkSnapshot({
        cliente: clienteView,
        rede,
        equipamentos,
        ordensServico
      }).catch((error) => {
        console.error("Falha ao registrar snapshot de rede:", error.message);
      });

      send(res, 200, {
        cliente: clienteView,
        contratos,
        financeiro,
        rede,
        equipamentos,
        comodatos,
        ordensServico
      });
    } catch (error) {
      console.error("IXC dashboard cliente:", error.message);
      send(res, 502, { error: "Falha ao montar dashboard do cliente" });
    }

    return true;
  }

  return false;
}

module.exports = { handleIXCRoutes };
