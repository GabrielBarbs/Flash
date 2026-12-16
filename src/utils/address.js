function clean(value) {
  return value == null ? "" : String(value).trim();
}

function formatCustomerAddress(cliente) {
  if (!cliente) return "";

  const endereco = cliente.endereco && typeof cliente.endereco === "object"
    ? cliente.endereco
    : cliente;

  return [
    endereco.logradouro ?? endereco.endereco,
    endereco.numero,
    endereco.complemento,
    endereco.bairro,
    endereco.cep
  ]
    .map(clean)
    .filter(Boolean)
    .join(", ");
}

module.exports = { formatCustomerAddress };
