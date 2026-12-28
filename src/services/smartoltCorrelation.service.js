const { Client } = require("pg");
const { db } = require("../config/env");
const { tracePonTopology } = require("./ponTopology.service");

let running = false;
let lastRun = { at: null, ok: false, error: "", result: null };

function clean(value) {
  return value == null ? "" : String(value).trim();
}

function normalizeStatus(value) {
  const status = clean(value).toLowerCase();
  if (status.includes("power")) return "power_fail";
  if (status.includes("los")) return "los";
  if (status.includes("offline") || status === "down") return "offline";
  if (status.includes("online") || status.includes("up")) return "online";
  return status || "unknown";
}

function groupKey(onu) {
  return [onu.oltId || "?", onu.board || "?", onu.port || "?"].join("|");
}

function groupLabel(group) {
  return `OLT ${group.oltId || "?"} / placa ${group.board || "?"} / PON ${group.port || "?"}`;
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

async function ensureTables(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS smartolt_onu_current (
      external_id TEXT PRIMARY KEY,
      serial TEXT,
      name TEXT,
      status TEXT NOT NULL,
      olt_id TEXT,
      board TEXT,
      pon_port TEXT,
      onu_number TEXT,
      previous_status TEXT,
      first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      status_changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb
    )
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS smartolt_onu_status_history (
      id BIGSERIAL PRIMARY KEY,
      external_id TEXT NOT NULL,
      serial TEXT,
      name TEXT,
      old_status TEXT,
      new_status TEXT NOT NULL,
      olt_id TEXT,
      board TEXT,
      pon_port TEXT,
      onu_number TEXT,
      observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb
    )
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS network_correlation_incidents (
      id BIGSERIAL PRIMARY KEY,
      incident_key TEXT NOT NULL UNIQUE,
      category TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'warning',
      status TEXT NOT NULL DEFAULT 'open',
      olt_id TEXT,
      board TEXT,
      pon_port TEXT,
      started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      ended_at TIMESTAMPTZ,
      affected_count INTEGER NOT NULL DEFAULT 0,
      los_count INTEGER NOT NULL DEFAULT 0,
      power_fail_count INTEGER NOT NULL DEFAULT 0,
      offline_count INTEGER NOT NULL DEFAULT 0,
      ixc_offline_count INTEGER NOT NULL DEFAULT 0,
      details JSONB NOT NULL DEFAULT '{}'::jsonb
    )
  `);
  // The correlation worker must also work before the manual mapping screen has
  // ever been opened.  Keep the mapping table creation here so a fresh install
  // can start collecting immediately.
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
  await client.query("CREATE INDEX IF NOT EXISTS idx_smartolt_onu_history_time ON smartolt_onu_status_history (observed_at DESC)");
  await client.query("CREATE INDEX IF NOT EXISTS idx_network_correlation_open ON network_correlation_incidents (status, last_seen_at DESC)");
}

async function fetchOnus() {
  const baseUrl = String(process.env.SMARTOLT_BASE_URL || "").replace(/\/$/, "");
  const apiKey = String(process.env.SMARTOLT_API_KEY || "").trim();
  if (!baseUrl || !apiKey) throw new Error("smartolt_not_configured");

  const response = await fetch(`${baseUrl}/api/onu/get_onus_statuses`, {
    headers: { "X-Token": apiKey, Accept: "application/json" }
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.status === false) {
    throw new Error(body.error || `smartolt_api_${response.status}`);
  }

  const source = Array.isArray(body.response) ? body.response : Array.isArray(body.onus) ? body.onus : [];
  return source.map((onu) => ({
    externalId: clean(onu.unique_external_id || onu.uniqueExternalId || onu.sn || onu.serial_number),
    serial: clean(onu.sn || onu.serial_number || onu.serial),
    name: clean(onu.name || onu.description),
    rawStatus: clean(onu.status || "Unknown"),
    status: normalizeStatus(onu.status),
    oltId: clean(onu.olt_id || onu.oltId),
    board: clean(onu.board),
    port: clean(onu.port || onu.pon_port || onu.ponPort),
    onuNumber: clean(onu.onu || onu.onu_number || onu.onuNumber),
    raw: onu
  })).filter((onu) => onu.externalId);
}

async function getIXCOfflineIds(client) {
  try {
    const result = await client.query(`
      SELECT DISTINCT cliente_id
      FROM cliente_offline_eventos
      WHERE fim_offline IS NULL OR fim_offline >= NOW() - INTERVAL '10 minutes'
    `);
    return new Set(result.rows.map((row) => clean(row.cliente_id)).filter(Boolean));
  } catch {
    return new Set();
  }
}

async function collectSmartOLTCorrelation() {
  if (running) return { skipped: true, lastRun };
  running = true;
  const observedAt = new Date();

  try {
    const onus = await fetchOnus();
    const result = await withDb(async (client) => {
      await ensureTables(client);
      const currentResult = await client.query("SELECT * FROM smartolt_onu_current");
      const current = new Map(currentResult.rows.map((row) => [row.external_id, row]));
      const ixcOfflineIds = await getIXCOfflineIds(client);
      const mappingResult = await client.query(`
        SELECT smartolt_external_id, ixc_cliente_id, ixc_cto_id, ixc_cto_name,
               ixc_cto_port, smartolt_cto_id, smartolt_cto_name, smartolt_cto_port
        FROM smartolt_ixc_mapping
        WHERE smartolt_external_id IS NOT NULL
      `);
      const mappingByExternalId = new Map(mappingResult.rows.map((row) => [clean(row.smartolt_external_id), row]));
      let changed = 0;

      for (const onu of onus) {
        const previous = current.get(onu.externalId);
        const statusChanged = previous && previous.status !== onu.status;
        if (statusChanged) {
          await client.query(`
            INSERT INTO smartolt_onu_status_history
              (external_id, serial, name, old_status, new_status, olt_id, board, pon_port, onu_number, observed_at, raw_payload)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
          `, [onu.externalId, onu.serial || null, onu.name || null, previous.status, onu.status, onu.oltId || null, onu.board || null, onu.port || null, onu.onuNumber || null, observedAt, JSON.stringify(onu.raw)]);
          changed += 1;
        }

        await client.query(`
          INSERT INTO smartolt_onu_current
            (external_id, serial, name, status, olt_id, board, pon_port, onu_number, previous_status, first_seen_at, last_seen_at, status_changed_at, raw_payload)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10,$10,$11)
          ON CONFLICT (external_id) DO UPDATE SET
            serial=EXCLUDED.serial,
            name=EXCLUDED.name,
            status=EXCLUDED.status,
            olt_id=EXCLUDED.olt_id,
            board=EXCLUDED.board,
            pon_port=EXCLUDED.pon_port,
            onu_number=EXCLUDED.onu_number,
            previous_status=CASE WHEN smartolt_onu_current.status <> EXCLUDED.status THEN smartolt_onu_current.status ELSE smartolt_onu_current.previous_status END,
            last_seen_at=EXCLUDED.last_seen_at,
            status_changed_at=CASE WHEN smartolt_onu_current.status <> EXCLUDED.status THEN EXCLUDED.status_changed_at ELSE smartolt_onu_current.status_changed_at END,
            raw_payload=EXCLUDED.raw_payload
        `, [onu.externalId, onu.serial || null, onu.name || null, onu.status, onu.oltId || null, onu.board || null, onu.port || null, onu.onuNumber || null, previous?.status || null, observedAt, JSON.stringify(onu.raw)]);
      }

      const problemOnus = onus.filter((onu) => ["los", "power_fail", "offline"].includes(onu.status));
      const groups = new Map();
      for (const onu of problemOnus) {
        const key = groupKey(onu);
        const group = groups.get(key) || { key, oltId: onu.oltId, board: onu.board, port: onu.port, onus: [], los: 0, powerFail: 0, offline: 0, ixcOffline: 0 };
        group.onus.push(onu);
        if (onu.status === "los") group.los += 1;
        if (onu.status === "power_fail") group.powerFail += 1;
        if (onu.status === "offline") group.offline += 1;
        const mapping = mappingByExternalId.get(onu.externalId);
        if (mapping?.ixc_cliente_id && ixcOfflineIds.has(clean(mapping.ixc_cliente_id))) group.ixcOffline += 1;
        groups.set(key, group);
      }

      const candidates = [];
      for (const group of groups.values()) {
        const affected = group.onus.length;
        let category = "";
        let severity = "warning";
        if (group.los >= 2) {
          category = "optical_los_cluster";
          severity = "critical";
        } else if (group.powerFail >= 3 && group.ixcOffline >= 2) {
          category = "power_cluster";
          severity = "warning";
        } else if (affected >= 3 && group.ixcOffline >= 2 && group.powerFail < affected) {
          category = "regional_outage_candidate";
          severity = "warning";
        }
        if (!category) continue;

        const topology = await tracePonTopology({
          oltId: group.oltId,
          board: group.board,
          ponPort: group.port
        }).catch((error) => ({ mapped: false, reason: error.message, nodes: [], edges: [] }));

        candidates.push({
          incidentKey: `${category}|${group.key}`,
          category,
          severity,
          ...group,
          details: {
            label: groupLabel(group),
            affectedClients: group.onus.map((onu) => {
              const mapping = mappingByExternalId.get(onu.externalId);
              return {
                externalId: onu.externalId,
                name: onu.name,
                status: onu.rawStatus,
                onu: onu.onuNumber,
                cto: mapping?.smartolt_cto_name || mapping?.ixc_cto_name || null,
                ctoId: mapping?.smartolt_cto_id || mapping?.ixc_cto_id || null,
                ctoPort: mapping?.smartolt_cto_port || mapping?.ixc_cto_port || null
              };
            }),
            topology,
            rule: category === "optical_los_cluster"
              ? "Dois ou mais LOS na mesma OLT/placa/PON"
              : category === "power_cluster"
                ? "Três ou mais Power fail e clientes offline correspondentes no IXC"
                : "Múltiplos problemas na mesma PON com clientes offline no IXC"
          }
        });
      }

      const activeKeys = candidates.map((candidate) => candidate.incidentKey);
      for (const candidate of candidates) {
        await client.query(`
          INSERT INTO network_correlation_incidents
            (incident_key, category, severity, status, olt_id, board, pon_port, started_at, last_seen_at,
             affected_count, los_count, power_fail_count, offline_count, ixc_offline_count, details)
          VALUES ($1,$2,$3,'open',$4,$5,$6,$7,$7,$8,$9,$10,$11,$12,$13)
          ON CONFLICT (incident_key) DO UPDATE SET
            category=EXCLUDED.category,
            severity=EXCLUDED.severity,
            status='open',
            last_seen_at=EXCLUDED.last_seen_at,
            ended_at=NULL,
            affected_count=EXCLUDED.affected_count,
            los_count=EXCLUDED.los_count,
            power_fail_count=EXCLUDED.power_fail_count,
            offline_count=EXCLUDED.offline_count,
            ixc_offline_count=EXCLUDED.ixc_offline_count,
            details=EXCLUDED.details
        `, [candidate.incidentKey, candidate.category, candidate.severity, candidate.oltId || null, candidate.board || null, candidate.port || null, observedAt, candidate.onus.length, candidate.los, candidate.powerFail, candidate.offline, candidate.ixcOffline, JSON.stringify(candidate.details)]);
      }

      if (activeKeys.length) {
        await client.query("UPDATE network_correlation_incidents SET status='closed', ended_at=$1 WHERE status='open' AND NOT (incident_key = ANY($2::text[]))", [observedAt, activeKeys]);
      } else {
        await client.query("UPDATE network_correlation_incidents SET status='closed', ended_at=$1 WHERE status='open'", [observedAt]);
      }

      const open = await client.query("SELECT * FROM network_correlation_incidents WHERE status='open' ORDER BY severity DESC, last_seen_at DESC");
      return { onus: onus.length, changed, problems: problemOnus.length, candidates: candidates.length, openIncidents: open.rows };
    });
    lastRun = { at: observedAt.toISOString(), ok: true, error: "", result };
    return lastRun;
  } catch (error) {
    lastRun = { at: observedAt.toISOString(), ok: false, error: error.message, result: null };
    console.error("SmartOLT correlation:", error.message);
    return lastRun;
  } finally {
    running = false;
  }
}

async function getCorrelationIncidents() {
  return withDb(async (client) => {
    await ensureTables(client);
    const result = await client.query("SELECT * FROM network_correlation_incidents ORDER BY status='open' DESC, last_seen_at DESC LIMIT 200");
    return { lastRun, incidents: result.rows };
  });
}

function startSmartOLTCorrelation() {
  const run = () => collectSmartOLTCorrelation().catch(() => {});
  run();
  const interval = Math.max(30000, Number(process.env.SMARTOLT_CORRELATION_INTERVAL_MS || 60000));
  const timer = setInterval(run, interval);
  timer.unref?.();
}

module.exports = { collectSmartOLTCorrelation, getCorrelationIncidents, startSmartOLTCorrelation, ensureTables };
