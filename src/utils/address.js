function clean(value) {
  if (value == null || typeof value === "object") return "";
  return String(value).trim();
}

function firstValue(source, keys) {
  for (const key of keys) {
    const value = clean(source?.[key]);
    if (value) return value;
  }
  return "";
}

function formatCustomerAddress(cliente) {
  if (!cliente) return "";

  const nested = cliente.endereco && typeof cliente.endereco === "object"
    ? cliente.endereco
    : {};
  const source = { ...cliente, ...nested };

  return [
    firstValue(source, ["logradouro", "endereco", "cliente.logradouro", "cliente.endereco", "cliente_logradouro", "cliente_endereco"]),
    firstValue(source, ["numero", "cliente.numero", "cliente_numero"]),
    firstValue(source, ["complemento", "cliente.complemento", "cliente_complemento"]),
    firstValue(source, ["bairro", "cliente.bairro", "cliente_bairro"]),
    firstValue(source, ["cep", "cliente.cep", "cliente_cep"])
  ]
    .filter(Boolean)
    .join(", ");
}

module.exports = { formatCustomerAddress };
