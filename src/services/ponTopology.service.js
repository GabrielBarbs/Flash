const { Client } = require("pg");
const { db } = require("../config/env");

function clean(value) {
  return value == null ? "" : String(value).trim();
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

async function ensurePonTopologyTables(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS smartolt_pon_topology_links (
      id BIGSERIAL PRIMARY KEY,
      olt_id TEXT NOT NULL,
      board TEXT NOT NULL,
      pon_port TEXT NOT NULL,
      node_id BIGINT NOT NULL REFERENCES fiberdocs_topology_nodes(id) ON DELETE CASCADE,
      relationship TEXT NOT NULL DEFAULT 'serves',
      confidence NUMERIC NOT NULL DEFAULT 1,
      notes TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (olt_id, board, pon_port, node_id)
    )
  `);
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_smartolt_pon_topology_lookup
      ON smartolt_pon_topology_links (olt_id, board, pon_port)
  `);
}

async function getLatestImportId(client) {
  const result = await client.query(
    "SELECT id FROM fiberdocs_topology_imports ORDER BY imported_at DESC, id DESC LIMIT 1"
  );
  return result.rows[0]?.id || null;
}

async function listPonTopologyLinks() {
  return withDb(async (client) => {
    await ensurePonTopologyTables(client);
    const importId = await getLatestImportId(client);
    const result = await client.query(`
      SELECT l.id, l.olt_id, l.board, l.pon_port, l.relationship,
             l.confidence, l.notes, l.created_at, l.updated_at,
             n.id AS node_id, n.name AS node_name, n.type AS node_type,
             n.latitude, n.longitude, n.import_id
      FROM smartolt_pon_topology_links l
      JOIN fiberdocs_topology_nodes n ON n.id = l.node_id
      WHERE n.import_id = $1
      ORDER BY l.olt_id, l.board, l.pon_port, n.name
    `, [importId]);
    return { links: result.rows };
  });
}

async function savePonTopologyLink(input = {}) {
  const oltId = clean(input.oltId || input.olt_id);
  const board = clean(input.board);
  const ponPort = clean(input.ponPort || input.pon_port || input.port);
  const nodeId = Number(input.nodeId || input.node_id);
  const relationship = clean(input.relationship) || "serves";
  const confidence = Number.isFinite(Number(input.confidence))
    ? Math.min(1, Math.max(0, Number(input.confidence)))
    : 1;
  const notes = clean(input.notes) || null;

  if (!oltId || !board || !ponPort || !Number.isInteger(nodeId)) {
    throw new Error("oltId_board_ponPort_nodeId_required");
  }

  return withDb(async (client) => {
    await ensurePonTopologyTables(client);
    const importId = await getLatestImportId(client);
    if (!importId) throw new Error("fiberdocs_topology_not_imported");
    const node = await client.query(
      "SELECT id, name, type, latitude, longitude, import_id FROM fiberdocs_topology_nodes WHERE id=$1 AND import_id=$2",
      [nodeId, importId]
    );
    if (!node.rows.length) throw new Error("node_not_in_latest_topology");

    const result = await client.query(`
      INSERT INTO smartolt_pon_topology_links
        (olt_id, board, pon_port, node_id, relationship, confidence, notes, updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())
      ON CONFLICT (olt_id, board, pon_port, node_id) DO UPDATE SET
        relationship=EXCLUDED.relationship,
        confidence=EXCLUDED.confidence,
        notes=EXCLUDED.notes,
        updated_at=NOW()
      RETURNING id, olt_id, board, pon_port, node_id, relationship, confidence, notes, updated_at
    `, [oltId, board, ponPort, nodeId, relationship, confidence, notes]);
    return { link: { ...result.rows[0], node: node.rows[0] } };
  });
}

async function tracePonTopology({ oltId, board, ponPort }) {
  const normalized = {
    oltId: clean(oltId),
    board: clean(board),
    ponPort: clean(ponPort)
  };
  if (!normalized.oltId || !normalized.board || !normalized.ponPort) {
    throw new Error("oltId_board_ponPort_required");
  }

  return withDb(async (client) => {
    await ensurePonTopologyTables(client);
    const importId = await getLatestImportId(client);
    if (!importId) return { ...normalized, mapped: false, reason: "fiberdocs_topology_not_imported", nodes: [], edges: [] };

    const links = await client.query(`
      SELECT l.*, n.name AS node_name, n.type AS node_type, n.latitude,
             n.longitude, n.import_id
      FROM smartolt_pon_topology_links l
      JOIN fiberdocs_topology_nodes n ON n.id=l.node_id
      WHERE l.olt_id=$1 AND l.board=$2 AND l.pon_port=$3 AND n.import_id=$4
      ORDER BY n.name
    `, [normalized.oltId, normalized.board, normalized.ponPort, importId]);
    if (!links.rows.length) {
      return { ...normalized, mapped: false, reason: "pon_not_mapped", nodes: [], edges: [] };
    }

    const nodeIds = new Set(links.rows.map((link) => Number(link.node_id)));
    const seen = new Set(nodeIds);
    const queue = [...nodeIds];
    const edges = [];
    const nodes = new Map();
    while (queue.length) {
      const nodeId = queue.shift();
      const nodeResult = await client.query(
        "SELECT id, name, type, latitude, longitude FROM fiberdocs_topology_nodes WHERE id=$1 AND import_id=$2",
        [nodeId, importId]
      );
      if (nodeResult.rows[0]) nodes.set(Number(nodeId), nodeResult.rows[0]);
      const edgeResult = await client.query(`
        SELECT e.*, sn.name AS source_name, sn.type AS source_type,
               tn.name AS target_name, tn.type AS target_type
        FROM fiberdocs_topology_edges e
        LEFT JOIN fiberdocs_topology_nodes sn ON sn.id=e.source_node_id
        LEFT JOIN fiberdocs_topology_nodes tn ON tn.id=e.target_node_id
        WHERE e.import_id=$1 AND (e.source_node_id=$2 OR e.target_node_id=$2)
      `, [importId, nodeId]);
      for (const edge of edgeResult.rows) {
        if (!edges.some((item) => item.id === edge.id)) edges.push(edge);
        const next = Number(edge.source_node_id) === Number(nodeId)
          ? Number(edge.target_node_id)
          : Number(edge.source_node_id);
        if (Number.isInteger(next) && next > 0 && !seen.has(next) && edge.status === "inferred_connected") {
          seen.add(next);
          queue.push(next);
        }
      }
    }

    return {
      ...normalized,
      mapped: true,
      complete: edges.every((edge) => edge.status === "inferred_connected"),
      mappedNodes: links.rows.map((link) => ({ id: link.node_id, name: link.node_name, type: link.node_type, latitude: link.latitude, longitude: link.longitude, relationship: link.relationship, confidence: link.confidence })),
      nodes: [...nodes.values()],
      edges
    };
  });
}

module.exports = { ensurePonTopologyTables, listPonTopologyLinks, savePonTopologyLink, tracePonTopology };
