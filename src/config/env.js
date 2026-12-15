const required = [
  "DB_HOST",
  "DB_NAME",
  "DB_USER",
  "DB_PASSWORD",
  "IXC_BASE_URL",
  "IXC_USER",
  "IXC_PASSWORD"
];

function validateEnv() {
  const missing = required.filter((key) => !process.env[key]);

  if (missing.length > 0) {
    throw new Error(`Variáveis obrigatórias ausentes: ${missing.join(", ")}`);
  }
}

module.exports = {
  validateEnv,
  port: Number(process.env.PORT || 3000),
  db: {
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 5432),
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD
  },
  ixc: {
    baseUrl: process.env.IXC_BASE_URL,
    user: process.env.IXC_USER,
    password: process.env.IXC_PASSWORD
  }
};
