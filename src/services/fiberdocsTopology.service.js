const crypto = require("crypto");
const { Client } = require("pg");
const { db } = require("../config/env");

function clean(value) {
  return value == null ? "" : String(value).trim();
}

function decodeEntities(value) {
  return clean(value)
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)));
}

function tagValue(source, tag) {
  const match = String(source).match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i"));
  return match ? decodeEntities(match[1].replace(/<[^>]+>/g, "")) : "";
}

function dataValues(source) {
  const result = {};
  const expression = /<Data\s+name=["']([^"']+)["'][^>]*>([\s\S]*?)<\/Data>/gi;
  let match;
  while ((match = expression.exec(source))) {
    const value = tagValue(match[2], "value") || decodeEntities(match[2].replace(/<[^>]+>/g, ""));
    result[clean(match[1]).toLowerCase()] = clean(value);
  }
  return result;
}

function parseCoordinate(value) {
  const parts = clean(value).split(",");
  const longitude = Number(parts[0]);
  const latitude = Number(parts[1]);
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) return null;
  return { longitude, latitude };
}

function parseCoordinates(value) {
  return clean(value)
    .split(/\s+/)
    .map(parseCoordinate)
    .filter(Boolean);
}

function normalizeName(value) {
  return clean(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function classifyNode(name, icon) {
  const nodeName = clean(name).toLowerCase().replace(/\bct0\b/g, "cto");
  const iconName = clean(icon).toLowerCase();
  const value = `${nodeName} ${iconName}`;
  // FiberDocs uses the icon color as the most reliable type marker for
  // abbreviated names such as CLO-xxx, BRZ-xxx and EVG-xxx.
  if (/caixa-verde/.test(iconName)) return "cto";
  if (/caixa-amarela/.test(iconName)) return "distribution_box";
  if (/caixa-subterranea/.test(iconName)) return "underground_box";
  // BRT/HP are distribution boxes even when FiberDocs uses the generic
  // caixa-atendimento icon for them.
  if (/\bbrt\b|\bhp[-\s]/.test(nodeName)) return "distribution_box";
  if (/cto|caixa.?atendimento/.test(value)) return "cto";
  if (/pop|pops-maps/.test(value)) return "pop";
  if (/ceo|caixa.?emenda/.test(value)) return "splice_box";
  if (/poste/.test(value)) return "pole";
  if (/onu|login/.test(value)) return "onu";
  return "unknown";
}

function haversineMeters(a, b) {
  const earthRadius = 6371000;
  const lat1 = a.latitude * Math.PI / 180;
  const lat2 = b.latitude * Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * Math.PI / 180;
  const dLon = (b.longitude - a.longitude) * Math.PI / 180;
  const value = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return earthRadius * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
}

function lineLengthMeters(coordinates) {
  let total = 0;
  for (let index = 1; index < coordinates.length; index += 1) {
    total += haversineMeters(coordinates[index - 1], coordinates[index]);
  }
  return total;
}

function getExplicitEndpoint(values, names) {
  for (const name of names) {
    const value = values[name];
    if (value) return value;
  }
  return "";
}

function parseKml(kml, options = {}) {
  const source = String(kml || "").replace(/^\uFEFF/, "");
  if (!/<Placemark\b/i.test(source)) {
    throw new Error("KML sem elementos Placemark");
  }

  const toleranceMeters = Math.max(10, Number(options.toleranceMeters || 80));
  const placemarks = [...source.matchAll(/<Placemark\b[^>]*>([\s\S]*?)<\/Placemark>/gi)].map((match) => match[1]);
  const nodes = [];
  const rawEdges = [];
  const warnings = [];

  for (const placemark of placemarks) {
    const values = dataValues(placemark);
    const name = tagValue(placemark, "name") || values.descricao || "Elemento sem nome";
    const icon = tagValue(placemark, "href");
    const pointCoordinates = parseCoordinates(tagValue(placemark, "coordinates"));
    const hasLine = /<LineString\b/i.test(placemark);
    const hasPoint = /<Point\b/i.test(placemark);
    const description = values.descricao || "";
    const address = values.endereco || "";

    if (hasPoint && pointCoordinates.length) {
      const coordinate = pointCoordinates[0];
      const nodeKey = `${classifyNode(name, icon)}:${normalizeName(name)}:${coordinate.longitude.toFixed(6)}:${coordinate.latitude.toFixed(6)}`;
      nodes.push({
        nodeKey,
        name,
        type: classifyNode(name, icon),
        description,
        address,
        longitude: coordinate.longitude,
        latitude: coordinate.latitude,
        confidence: 1,
        matchMethod: "kml_point",
        raw: { name, icon, values, placemark }
      });
    }

    if (hasLine) {
      const coordinates = pointCoordinates;
      const explicitSource = getExplicitEndpoint(values, ["origem", "source", "from", "inicio"]);
      const explicitTarget = getExplicitEndpoint(values, ["destino", "target", "to", "fim"]);
      const edgeIdentity = `${normalizeName(name)}:${coordinates.map((item) => `${item.longitude.toFixed(6)},${item.latitude.toFixed(6)}`).join(";")}`;
      const edgeKey = crypto.createHash("sha256").update(edgeIdentity).digest("hex");
      rawEdges.push({
        edgeKey,
        name,
        type: "cable",
        coordinates,
        lengthMeters: coordinates.length > 1 ? lineLengthMeters(coordinates) : 0,
        explicitSource,
        explicitTarget,
        raw: { name, icon, values, placemark }
      });
      if (coordinates.length < 2) warnings.push(`Cabo sem traçado suficiente: ${name}`);
    }
  }

  const uniqueNodes = [...new Map(nodes.map((node) => [node.nodeKey, node])).values()];
  const byName = new Map(uniqueNodes.map((node) => [normalizeName(node.name), node]));
  const nearest = (coordinate) => {
    if (!coordinate) return { node: null, distanceMeters: null };
    let best = null;
    for (const node of uniqueNodes) {
      const distanceMeters = haversineMeters(coordinate, node);
      if (!best || distanceMeters < best.distanceMeters) best = { node, distanceMeters };
    }
    return best || { node: null, distanceMeters: null };
  };

  const edges = rawEdges.map((edge) => {
    const start = edge.coordinates[0] || null;
    const end = edge.coordinates[edge.coordinates.length - 1] || null;
    const explicitSourceNode = byName.get(normalizeName(edge.explicitSource));
    const explicitTargetNode = byName.get(normalizeName(edge.explicitTarget));
    const sourceMatch = explicitSourceNode
      ? { node: explicitSourceNode, distanceMeters: 0, method: "explicit_name" }
      : nearest(start);
    const targetMatch = explicitTargetNode
      ? { node: explicitTargetNode, distanceMeters: 0, method: "explicit_name" }
      : nearest(end);
    const sourceUsable = sourceMatch.node && sourceMatch.distanceMeters <= toleranceMeters;
    const targetUsable = targetMatch.node && targetMatch.distanceMeters <= toleranceMeters;
    const sameNode = sourceUsable && targetUsable && sourceMatch.node.nodeKey === targetMatch.node.nodeKey;
    const confidence = edge.coordinates.length < 2
      ? 0
      : explicitSourceNode && explicitTargetNode
        ? 1
        : sourceUsable && targetUsable
          ? 0.85
          : sourceUsable || targetUsable
            ? 0.55
            : 0.2;

    return {
      ...edge,
      sourceNodeKey: !sameNode && sourceUsable ? sourceMatch.node.nodeKey : null,
      targetNodeKey: !sameNode && targetUsable ? targetMatch.node.nodeKey : null,
      sourceDistanceMeters: sourceMatch.distanceMeters,
      targetDistanceMeters: targetMatch.distanceMeters,
      sourceMatchMethod: explicitSourceNode ? "explicit_name" : sourceUsable ? "nearest_point" : "unmatched",
      targetMatchMethod: explicitTargetNode ? "explicit_name" : targetUsable ? "nearest_point" : "unmatched",
      status: edge.coordinates.length < 2
        ? "incomplete_geometry"
        : sameNode
          ? "ambiguous_same_endpoint"
          : sourceUsable && targetUsable
            ? "inferred_connected"
            : "unmatched_endpoint",
      confidence
    };
  });

  for (const edge of edges) {
    if (edge.status !== "inferred_connected") warnings.push(`Cabo com ponta não identificada: ${edge.name}`);
  }

  // FiberDocs may export the same cable more than once when it belongs to
  // multiple layers/projects. Keep one geometry per edge key so the database
  // import remains idempotent instead of failing on a duplicate constraint.
  const uniqueEdges = [...new Map(edges.map((edge) => [edge.edgeKey, edge])).values()];

  return {
    placemarkCount: placemarks.length,
    nodes: uniqueNodes,
    edges: uniqueEdges,
    warnings,
    toleranceMeters
  };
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

async function ensureFiberdocsTables(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS fiberdocs_topology_imports (
      id BIGSERIAL PRIMARY KEY,
      file_name TEXT,
      project_name TEXT,
      source TEXT NOT NULL DEFAULT 'kml',
      content_sha256 TEXT NOT NULL,
      placemark_count INTEGER NOT NULL DEFAULT 0,
      node_count INTEGER NOT NULL DEFAULT 0,
      edge_count INTEGER NOT NULL DEFAULT 0,
      warning_count INTEGER NOT NULL DEFAULT 0,
      warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
      imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS fiberdocs_topology_nodes (
      id BIGSERIAL PRIMARY KEY,
      import_id BIGINT NOT NULL REFERENCES fiberdocs_topology_imports(id) ON DELETE CASCADE,
      node_key TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'unknown',
      description TEXT,
      address TEXT,
      longitude NUMERIC,
      latitude NUMERIC,
      confidence NUMERIC NOT NULL DEFAULT 1,
      match_method TEXT,
      raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      UNIQUE(import_id, node_key)
    )
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS fiberdocs_topology_edges (
      id BIGSERIAL PRIMARY KEY,
      import_id BIGINT NOT NULL REFERENCES fiberdocs_topology_imports(id) ON DELETE CASCADE,
      edge_key TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'cable',
      source_node_id BIGINT REFERENCES fiberdocs_topology_nodes(id) ON DELETE SET NULL,
      target_node_id BIGINT REFERENCES fiberdocs_topology_nodes(id) ON DELETE SET NULL,
      source_longitude NUMERIC,
      source_latitude NUMERIC,
      target_longitude NUMERIC,
      target_latitude NUMERIC,
      length_meters NUMERIC NOT NULL DEFAULT 0,
      confidence NUMERIC NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      source_match_method TEXT,
      target_match_method TEXT,
      source_distance_meters NUMERIC,
      target_distance_meters NUMERIC,
      geometry JSONB NOT NULL DEFAULT '[]'::jsonb,
      raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      UNIQUE(import_id, edge_key)
    )
  `);
  await client.query("CREATE INDEX IF NOT EXISTS idx_fiberdocs_imports_time ON fiberdocs_topology_imports (imported_at DESC)");
  await client.query("CREATE INDEX IF NOT EXISTS idx_fiberdocs_nodes_import ON fiberdocs_topology_nodes (import_id, type)");
  await client.query("CREATE INDEX IF NOT EXISTS idx_fiberdocs_edges_import ON fiberdocs_topology_edges (import_id, status)");
}

async function importKml({ kml, fileName = "fiberdocs.kml", projectName = "", toleranceMeters }) {
  const parsed = parseKml(kml, { toleranceMeters });
  const contentSha256 = crypto.createHash("sha256").update(String(kml)).digest("hex");

  return withDb(async (client) => {
    await ensureFiberdocsTables(client);
    await client.query("BEGIN");
    try {
      const importResult = await client.query(`
        INSERT INTO fiberdocs_topology_imports
          (file_name, project_name, content_sha256, placemark_count, node_count, edge_count, warning_count, warnings)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        RETURNING id, imported_at
      `, [fileName, projectName || null, contentSha256, parsed.placemarkCount, parsed.nodes.length, parsed.edges.length, parsed.warnings.length, JSON.stringify(parsed.warnings)]);
      const importId = importResult.rows[0].id;
      const nodeIds = new Map();

      for (const node of parsed.nodes) {
        const result = await client.query(`
          INSERT INTO fiberdocs_topology_nodes
            (import_id, node_key, name, type, description, address, longitude, latitude, confidence, match_method, raw_payload)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
          RETURNING id
        `, [importId, node.nodeKey, node.name, node.type, node.description || null, node.address || null, node.longitude, node.latitude, node.confidence, node.matchMethod, JSON.stringify(node.raw)]);
        nodeIds.set(node.nodeKey, result.rows[0].id);
      }

      for (const edge of parsed.edges) {
        const start = edge.coordinates[0] || {};
        const end = edge.coordinates[edge.coordinates.length - 1] || {};
        await client.query(`
          INSERT INTO fiberdocs_topology_edges
            (import_id, edge_key, name, type, source_node_id, target_node_id, source_longitude, source_latitude,
             target_longitude, target_latitude, length_meters, confidence, status, source_match_method,
             target_match_method, source_distance_meters, target_distance_meters, geometry, raw_payload)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
        `, [
          importId,
          edge.edgeKey,
          edge.name,
          edge.type,
          nodeIds.get(edge.sourceNodeKey) || null,
          nodeIds.get(edge.targetNodeKey) || null,
          start.longitude || null,
          start.latitude || null,
          end.longitude || null,
          end.latitude || null,
          edge.lengthMeters,
          edge.confidence,
          edge.status,
          edge.sourceMatchMethod,
          edge.targetMatchMethod,
          edge.sourceDistanceMeters,
          edge.targetDistanceMeters,
          JSON.stringify(edge.coordinates),
          JSON.stringify(edge.raw)
        ]);
      }
      await client.query("COMMIT");
      return {
        importId: Number(importId),
        importedAt: importResult.rows[0].imported_at,
        placemarks: parsed.placemarkCount,
        nodes: parsed.nodes.length,
        edges: parsed.edges.length,
        connectedEdges: parsed.edges.filter((edge) => edge.status === "inferred_connected").length,
        warnings: parsed.warnings,
        toleranceMeters: parsed.toleranceMeters
      };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  });
}

async function getTopologyQuality() {
  return withDb(async (client) => {
    await ensureFiberdocsTables(client);
    const latest = await client.query("SELECT * FROM fiberdocs_topology_imports ORDER BY imported_at DESC, id DESC LIMIT 1");
    if (!latest.rows.length) return { import: null, quality: null };
    const item = latest.rows[0];
    const [nodes, edges, byType] = await Promise.all([
      client.query("SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE type='unknown')::int AS unknown FROM fiberdocs_topology_nodes WHERE import_id=$1", [item.id]),
      client.query("SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status='inferred_connected')::int AS connected, COUNT(*) FILTER (WHERE status <> 'inferred_connected')::int AS incomplete FROM fiberdocs_topology_edges WHERE import_id=$1", [item.id]),
      client.query("SELECT type, COUNT(*)::int AS count FROM fiberdocs_topology_nodes WHERE import_id=$1 GROUP BY type ORDER BY type", [item.id])
    ]);
    return {
      import: item,
      quality: {
        nodes: nodes.rows[0],
        edges: edges.rows[0],
        nodesByType: byType.rows,
        warnings: item.warnings || []
      }
    };
  });
}

async function getLatestTopology() {
  return withDb(async (client) => {
    await ensureFiberdocsTables(client);
    const latest = await client.query("SELECT id FROM fiberdocs_topology_imports ORDER BY imported_at DESC, id DESC LIMIT 1");
    if (!latest.rows.length) return { import: null, nodes: [], edges: [] };
    const importId = latest.rows[0].id;
    const [importResult, nodes, edges] = await Promise.all([
      client.query("SELECT * FROM fiberdocs_topology_imports WHERE id=$1", [importId]),
      client.query("SELECT * FROM fiberdocs_topology_nodes WHERE import_id=$1 ORDER BY type, name", [importId]),
      client.query(`
        SELECT e.*, sn.name AS source_name, tn.name AS target_name
        FROM fiberdocs_topology_edges e
        LEFT JOIN fiberdocs_topology_nodes sn ON sn.id=e.source_node_id
        LEFT JOIN fiberdocs_topology_nodes tn ON tn.id=e.target_node_id
        WHERE e.import_id=$1
        ORDER BY e.name
      `, [importId])
    ]);
    return { import: importResult.rows[0], nodes: nodes.rows, edges: edges.rows };
  });
}

module.exports = {
  parseKml,
  importKml,
  getTopologyQuality,
  getLatestTopology,
  ensureFiberdocsTables
};
