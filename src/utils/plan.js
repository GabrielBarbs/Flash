function clean(value) {
  return value == null ? "" : String(value).trim();
}

function normalizeNumber(value) {
  const normalized = String(value).replace(",", ".");
  return normalized.endsWith(".0") ? normalized.slice(0, -2) : normalized;
}

function normalizePlanName(value) {
  const original = clean(value);
  if (!original) return "";

  const normalized = original
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

  const match = normalized.match(/(\d+(?:[.,]\d+)?)[\s_-]*(gbps|gbit|gb|giga|g(?![a-z])|mbps|mb|mega|m(?![a-z]))/i);
  if (!match) return original;

  const speed = normalizeNumber(match[1]);
  const unit = /gbps|gbit|gb|giga/i.test(match[2]) ? "GB" : "MB";
  return speed + " " + unit;
}

module.exports = { normalizePlanName };
