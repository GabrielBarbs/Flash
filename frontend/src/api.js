const API_URL = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");

async function request(path) {
  if (!API_URL) {
    throw new Error("VITE_API_URL não configurada");
  }

  const response = await fetch(`${API_URL}${path}`, {
    headers: {
      Accept: "application/json",
    },
  });

  let data = null;

  try {
    data = await response.json();
  } catch {
    throw new Error("O backend retornou uma resposta inválida");
  }

  if (!response.ok) {
    throw new Error(data?.error || `Erro HTTP ${response.status}`);
  }

  return data;
}

export function searchCustomers(query) {
  return request(`/api/clientes/busca?q=${encodeURIComponent(query)}`);
}

export function getCustomerDashboard(id) {
  return request(`/api/clientes/${encodeURIComponent(id)}/dashboard`);
}
