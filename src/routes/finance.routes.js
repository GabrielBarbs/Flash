const { requestIXC } = require("../services/ixc.service");
const { Client } = require("pg");
const { db } = require("../config/env");

const MAX_PERIOD_DAYS = 93;
const GB = 1024 ** 3;

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function clean(value) { return value == null ? "" : String(value).trim(); }

function number(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const raw = clean(value).replace(/\s/g, "");
  if (!raw) return 0;
  const normalized = raw.includes(",") && raw.includes(".")
    ? raw.replace(/\./g, "").replace(",", ".")
    : raw.replace(",", ".");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

function parseDate(value, endOfDay = false) {
  const raw = clean(value);
  if (!raw) return null;
  const br = raw.match(/^(\d{2})[\/-](\d{2})[\/-](\d{4})(?:\s+(.+))?$/);
  if (br) {
    const time = br[4] || (endOfDay ? "23:59:59" : "00:00:00");
    const date = new Date(`${br[3]}-${br[2]}-${br[1]}T${time}-03:00`);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const normalized = raw.length === 10
    ? `${raw}T${endOfDay ? "23:59:59" : "00:00:00"}-03:00`
    : raw.replace(" ", "T").replace(/Z$/i, "+00:00");
  const date = new Date(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized) ? normalized : `${normalized}-03:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function dateKey(value) {
  const date = value instanceof Date ? value : new Date(value);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(date);
}

function dayList(start, end) {
  const result = [];
  const cursor = new Date(start);
  cursor.setUTCHours(3, 0, 0, 0);
  while (cursor <= end && result.length <= MAX_PERIOD_DAYS) {
    result.push(dateKey(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return result;
}

function wordsToBytes(row, prefix) {
  const octets = number(row[`${prefix}octets`]);
  const gigaWords = number(row[`${prefix}gigawords`]);
  return gigaWords * (2 ** 32) + octets;
}

function sessionRow(row) {
  const start = parseDate(row.acctstarttime || row.acctstart || row.start);
  const stop = parseDate(row.acctstoptime || row.acctstop || row.stop);
  const sessionSeconds = number(row.acctsessiontime || row.session_time || row.sessionTime);
  const uploadBytes = wordsToBytes(row, "acctinput") || number(row.upload_bytes || row.upload);
  const downloadBytes = wordsToBytes(row, "acctoutput") || number(row.download_bytes || row.download);
  return {
    id: clean(row.radacctid || row.id),
    start,
    stop,
    sessionSeconds,
    uploadGb: uploadBytes / GB,
    downloadGb: downloadBytes / GB,
    terminateCause: clean(row.acctterminatecause || row.terminate_cause || row.terminateCause)
  };
}

function formatIXCDate(date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/Sao_Paulo",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    hour12: false
  }).formatToParts(date).reduce((acc, item) => ({ ...acc, [item.type]: item.value }), {});
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}:${parts.second}`;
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

async function queryRadacct(login, start, end) {
  try {
    // O relatório de conexões do IXC usa o filtro simples de usuário. Ele é
    // mais compatível entre versões do IXC do que um grid_param com datas.
    const direct = await requestIXC("radacct", {
      qtype: "radacct.username",
      query: login,
      oper: "=",
      page: "1",
      rp: "500",
      sortname: "radacct.acctstarttime",
      sortorder: "asc"
    });
    const directRaw = [...(direct.registros || [])];
    const directTotal = Number(direct.total || directRaw.length);
    const pageSize = Math.max(1, directRaw.length || 500);
    const pages = Math.min(100, Math.ceil(directTotal / pageSize));
    for (let page = 2; page <= pages; page += 1) {
      const next = await requestIXC("radacct", {
        qtype: "radacct.username", query: login, oper: "=", page: String(page), rp: String(pageSize),
        sortname: "radacct.acctstarttime", sortorder: "asc"
      });
      directRaw.push(...(next.registros || []));
      if (!(next.registros || []).length) break;
    }
    const directRows = directRaw.map(sessionRow).filter((row) => row.start && row.start >= start && row.start <= end);
    const parsedDirect = directRaw.map(sessionRow).filter((row) => row.start);
    const parsedTimes = parsedDirect.map((row) => row.start.getTime()).filter(Number.isFinite);
    const directDiagnostic = {
      login, directTotal, directReturned: directRaw.length, parsedStarts: parsedDirect.length,
      minStart: parsedTimes.length ? new Date(Math.min(...parsedTimes)).toISOString() : null,
      maxStart: parsedTimes.length ? new Date(Math.max(...parsedTimes)).toISOString() : null,
      rawStartSample: directRaw[0]?.acctstarttime || null,
      rawFields: directRaw[0] ? Object.keys(directRaw[0]).sort() : [],
      directRows: directRows.length, source: "username-paginated"
    };
    if (directRows.length > 0) return { rows: directRows, diagnostic: directDiagnostic };

    const response = await requestIXC("radacct", {
      page: "1",
      rp: "5000",
      sortname: "radacct.acctstarttime",
      sortorder: "asc",
      grid_param: JSON.stringify([
        { TB: "radacct.username", OP: "=", P: login },
        { TB: "radacct.acctstarttime", OP: ">=", P: formatIXCDate(start) },
        { TB: "radacct.acctstarttime", OP: "<=", P: formatIXCDate(end) }
      ])
    });
    const filtered = (response.registros || []).map(sessionRow).filter((row) => row.start && row.start >= start && row.start <= end);
    if (filtered.length > 0) return { rows: filtered, diagnostic: { login, directTotal: Number(direct.total || 0), gridTotal: Number(response.total || 0), gridRows: filtered.length, source: "grid" } };

    // Último fallback para instalações em que o filtro por username não é
    // aplicado pelo webservice: os dados são filtrados no servidor e nunca
    // são enviados ao navegador fora do cliente solicitado.
    const all = await requestIXC("radacct", {
      qtype: "radacct.radacctid",
      query: "1",
      oper: ">=",
      page: "1",
      rp: "5000",
      sortname: "radacct.acctstarttime",
      sortorder: "asc"
    });
    const allRows = (all.registros || []).map(sessionRow).filter((row, index) => {
      const raw = all.registros[index] || {};
      return clean(raw.username).toLowerCase() === login.toLowerCase() && row.start && row.start >= start && row.start <= end;
    });
    return { rows: allRows, diagnostic: { ...directDiagnostic, gridTotal: Number(response.total || 0), allTotal: Number(all.total || 0), matchedRows: allRows.length, source: "all-filtered" } };
  } catch (error) {
    // Algumas versões do IXC rejeitam filtros compostos em radacct.
    // Reconsulta pelo login e filtra o período localmente.
    const response = await requestIXC("radacct", {
      qtype: "radacct.username",
      query: login,
      oper: "=",
      page: "1",
      rp: "5000",
      sortname: "radacct.acctstarttime",
      sortorder: "asc"
    });
    const rows = (response.registros || []).map(sessionRow).filter((row) => row.start && row.start >= start && row.start <= end);
    return { rows, diagnostic: { login, fallbackTotal: Number(response.total || 0), matchedRows: rows.length, source: "fallback" } };
  }
}

async function loadLocalIssues(clienteId, start, end, concentrador) {
  try {
    return await withDb(async (client) => {
    let offline = [];
    let incidents = [];
    try {
      const result = await client.query(`
        SELECT inicio_offline, fim_offline, causa_radius, motivo, concentrador
        FROM cliente_offline_eventos
        WHERE cliente_id = $1
          AND inicio_offline < $3
          AND COALESCE(fim_offline, 'infinity'::timestamptz) > $2
      `, [String(clienteId), start, end]);
      offline = result.rows;
    } catch (error) {
      if (error.code !== "42P01") throw error;
    }
    try {
      const result = await client.query(`
        SELECT device_name, started_at, ended_at, last_message
        FROM dude_monitor_incidents
        WHERE started_at < $2
          AND COALESCE(ended_at, 'infinity'::timestamptz) > $1
      `, [start, end]);
      const pop = clean(concentrador).toLowerCase();
      incidents = result.rows.filter((item) => {
        if (!pop) return false;
        const device = clean(item.device_name).toLowerCase();
        return device && (device.includes(pop) || pop.includes(device));
      });
    } catch (error) {
      if (error.code !== "42P01") throw error;
    }
      return { offline, incidents };
    });
  } catch (error) {
    console.warn("Financeiro: fontes locais indisponíveis:", error.message);
    return { offline: [], incidents: [] };
  }
}

function overlaps(rowStart, rowEnd, dayStart, dayEnd) {
  const start = Math.max(rowStart.getTime(), dayStart.getTime());
  const end = Math.min(rowEnd.getTime(), dayEnd.getTime());
  return Math.max(0, end - start);
}

async function buildReport({ clienteId, inicio, fim, valorPlano, diasCiclo }) {
  const [clientResponse, loginResponse] = await Promise.all([
    requestIXC("cliente", { qtype: "cliente.id", query: clienteId, oper: "=", page: "1", rp: "1", sortname: "cliente.id", sortorder: "asc" }),
    requestIXC("radusuarios", { page: "1", rp: "100", sortname: "radusuarios.id", sortorder: "desc", grid_param: JSON.stringify([{ TB: "radusuarios.id_cliente", OP: "=", P: clienteId }]) })
  ]);
  const client = clientResponse.registros?.[0];
  if (!client) throw new Error("cliente_nao_encontrado");

  const logins = (loginResponse.registros || []).map((item) => ({
    id: clean(item.id),
    login: clean(item.login),
    concentrador: clean(item.concentrador || item.id_concentrador)
  })).filter((item) => item.login);
  let contractRows = [];
  try {
    const contractResponse = await requestIXC("cliente_contrato", { qtype: "cliente_contrato.id_cliente", query: clienteId, oper: "=", page: "1", rp: "100", sortname: "cliente_contrato.id", sortorder: "desc" });
    contractRows = contractResponse.registros || [];
  } catch (error) {
    console.warn("Financeiro: contrato do cliente indisponível:", error.message);
  }
  const contract = contractRows.find((item) => clean(item.status) !== "N") || contractRows[0] || {};
  let planRows = [];
  const planId = clean(contract.id_vd_contrato || contract.id_vd_contratos || contract.plano_id);
  if (planId) {
    try {
      const planResponse = await requestIXC("vd_contratos", {
        qtype: "vd_contratos.id", query: planId, oper: "=", page: "1", rp: "1",
        sortname: "vd_contratos.id", sortorder: "desc"
      });
      planRows = planResponse.registros || [];
    } catch (error) {
      console.warn("Financeiro: plano de venda indisponível:", error.message);
    }
  }
  const plan = planRows[0] || {};
  const contractValue = number(
    contract.valor_contrato || contract.valor || contract.valor_plano || contract.valor_mensalidade || contract.valor_total || contract.valor_unitario
  ) || number(
    plan.valor_contrato || plan.valor || plan.valor_plano || plan.valor_mensalidade || plan.valor_total || plan.valor_unitario
  );
  const planValue = number(valorPlano) || contractValue;
  const cycleDays = Math.max(1, Math.min(366, Math.round(number(diasCiclo) || 30)));
  const dailyValue = planValue / cycleDays;
  const days = dayList(inicio, fim);
  const daily = new Map(days.map((day) => [day, {
    date: day, connectedSeconds: 0, uploadGb: 0, downloadGb: 0, lost: false,
    issues: [], sessions: 0
  }]));

  const sessionResults = await Promise.all(logins.map((item) => queryRadacct(item.login, inicio, fim)));
  const allSessions = sessionResults.flatMap((result) => result.rows || []);
  for (const session of allSessions) {
    // O relatório de conexão do IXC agrupa a sessão pela data da conexão
    // inicial (não divide uma sessão entre dois dias).
    const item = daily.get(dateKey(session.start));
    if (!item) continue;
    const sessionEnd = session.stop || (session.sessionSeconds > 0
      ? new Date(session.start.getTime() + session.sessionSeconds * 1000)
      : session.start);
    // O Excel calcula a duração pela diferença entre início e fim. O campo
    // acctsessiontime do IXC é inteiro e pode perder alguns segundos por
    // sessão; usamos o timestamp para manter a mesma precisão do relatório.
    const duration = session.stop
      ? Math.max(0, (session.stop.getTime() - session.start.getTime()) / 1000)
      : (session.sessionSeconds > 0 ? session.sessionSeconds : 0);
    item.connectedSeconds = Math.min(86400, item.connectedSeconds + duration);
    item.sessions += 1;
    item.uploadGb += session.uploadGb;
    item.downloadGb += session.downloadGb;
    if (/lost|carrier|loss|link/i.test(session.terminateCause)) {
      item.lost = true;
      if (!item.issues.includes("Lost-Carrier")) item.issues.push("Lost-Carrier");
    }
  }

  const pop = logins.map((item) => item.concentrador).find(Boolean) || "";
  const localIssues = await loadLocalIssues(clienteId, inicio, fim, pop);
  for (const issue of localIssues.offline) {
    const issueStart = new Date(issue.inicio_offline);
    const issueEnd = issue.fim_offline ? new Date(issue.fim_offline) : fim;
    for (const [day, item] of daily) {
      const dayStart = parseDate(day);
      const dayEnd = parseDate(day, true);
      if (overlaps(issueStart, issueEnd, dayStart, new Date(dayEnd.getTime() + 1000))) {
        const reason = clean(issue.causa_radius || issue.motivo) || "Queda registrada no cliente";
        if (!item.issues.includes(reason)) item.issues.push(reason);
      }
    }
  }
  for (const issue of localIssues.incidents) {
    const issueStart = new Date(issue.started_at);
    const issueEnd = issue.ended_at ? new Date(issue.ended_at) : fim;
    for (const [day, item] of daily) {
      const dayStart = parseDate(day);
      const dayEnd = parseDate(day, true);
      if (overlaps(issueStart, issueEnd, dayStart, new Date(dayEnd.getTime() + 1000)) && !item.issues.includes("Falha no PoP/rede")) item.issues.push("Falha no PoP/rede");
    }
  }

  const rows = [...daily.values()].map((item) => {
    const totalGb = item.uploadGb + item.downloadGb;
    const lowConsumption = totalGb < 1;
    const hasIssue = item.issues.length > 0;
    // Consumo baixo sozinho nunca gera desconto. Quando existe Lost ou uma
    // ocorrência confirmada no cliente/PoP/rede, todo o tempo não conectado
    // daquele dia entra no cálculo, independentemente do consumo final.
    const discountSeconds = hasIssue ? Math.max(0, 86400 - Math.min(86400, item.connectedSeconds)) : 0;
    let status = "Normal";
    if (item.lost) status = "Lost-Carrier";
    else if (hasIssue) status = "Problema registrado";
    else if (lowConsumption) status = "Baixo consumo sem falha";
    return {
      ...item,
      totalGb,
      lowConsumption,
      hasIssue,
      discountSeconds,
      status,
      connectedHours: item.connectedSeconds / 3600,
      discountHours: discountSeconds / 3600,
      issues: item.issues
    };
  });
  const discountHours = rows.reduce((sum, row) => sum + row.discountHours, 0);
  const discountDays = Math.max(0, Math.ceil((discountHours - 12) / 24));
  const discountValue = Math.min(planValue, dailyValue * discountDays);
  return {
    cliente: { id: String(clienteId), nome: clean(client.razao || client.fantasia), login: logins[0]?.login || "", concentrador: pop },
    periodo: { inicio: inicio.toISOString(), fim: fim.toISOString(), dias: days.length },
    plano: { nome: clean(contract.contrato || contract.descricao_aux_plano_venda), valor: planValue, diasCiclo: cycleDays, valorDiario: dailyValue },
    resumo: {
      horasConectadas: rows.reduce((sum, row) => sum + row.connectedHours, 0),
      horasDesconto: discountHours,
      diasDesconto: discountDays,
      desconto: discountValue,
      valorFinal: Math.max(0, planValue - discountValue),
      diasComProblema: rows.filter((row) => row.hasIssue).length,
      diasBaixoConsumoSemFalha: rows.filter((row) => row.lowConsumption && !row.hasIssue).length
    },
    dias: rows,
    fontes: { sessoes: allSessions.length, eventosCliente: localIssues.offline.length, incidentesPop: localIssues.incidents.length }
  };
}

async function handleFinanceRoutes(req, res) {
  const url = new URL(req.url, "http://localhost");
  if (req.method !== "GET" || url.pathname !== "/api/financeiro/desconto") return false;
  const clienteId = clean(url.searchParams.get("clienteId"));
  const start = parseDate(url.searchParams.get("inicio"));
  const end = parseDate(url.searchParams.get("fim"), true);
  if (!/^\d+$/.test(clienteId) || !start || !end || end < start) {
    send(res, 400, { error: "clienteId, inicio e fim são obrigatórios" });
    return true;
  }
  if ((end - start) / 86400000 > MAX_PERIOD_DAYS) {
    send(res, 400, { error: `O período máximo é de ${MAX_PERIOD_DAYS} dias` });
    return true;
  }
  try {
    send(res, 200, await buildReport({
      clienteId,
      inicio: start,
      fim: end,
      valorPlano: url.searchParams.get("valorPlano"),
      diasCiclo: url.searchParams.get("diasCiclo")
    }));
  } catch (error) {
    console.error("Financeiro desconto:", error.message);
    send(res, 502, { error: error.message === "cliente_nao_encontrado" ? error.message : "Falha ao calcular relatório financeiro" });
  }
  return true;
}

module.exports = { handleFinanceRoutes };
