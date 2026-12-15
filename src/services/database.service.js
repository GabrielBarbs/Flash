const { Client } = require("pg");
const { db } = require("../config/env");

async function checkDatabase() {
  const client = new Client(db);

  try {
    await client.connect();
    const result = await client.query(
      "SELECT current_database() AS database, current_user AS user"
    );

    return {
      connected: true,
      database: result.rows[0].database,
      user: result.rows[0].user
    };
  } finally {
    await client.end().catch(() => {});
  }
}

module.exports = { checkDatabase };
