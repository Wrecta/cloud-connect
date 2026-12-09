
require("dotenv").config();

const fs = require("fs");
const { Client } = require("pg");

async function migrate() {
  const db = JSON.parse(
    fs.readFileSync("./db.json", "utf8")
  );

  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
  });

  try {
    await client.connect();
    console.log("Connected to Neon.");

    await client.query("BEGIN");

    for (const user of db.users) {
      await client.query(
        `INSERT INTO users
        (id, username, password, "createdAt",
         "displayName", bio, avatar)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (id) DO NOTHING`,
        [
          user.id,
          user.username,
          user.password,
          user.createdAt,
          user.displayName ?? null,
          user.bio ?? null,
          user.avatar ?? null
        ]
      );
    }

    for (const message of db.messages) {
      await client.query(
        `INSERT INTO messages
        (id, "senderId", "receiverId", text,
         "createdAt", "readAt", "deletedFor",
         unsent, "unsentAt")
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)
         ON CONFLICT (id) DO NOTHING`,
        [
          message.id,
          message.senderId,
          message.receiverId,
          message.text ?? "",
          message.createdAt,
          message.readAt ?? null,
          JSON.stringify(message.deletedFor ?? []),
          message.unsent ?? false,
          message.unsentAt ?? null
        ]
      );
    }

    await client.query("COMMIT");

    const users = await client.query(
      "SELECT COUNT(*) FROM users"
    );

    const messages = await client.query(
      "SELECT COUNT(*) FROM messages"
    );

    console.log("Migration successful!");
    console.log("Users:", users.rows[0].count);
    console.log("Messages:", messages.rows[0].count);

  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Migration failed:", error.message);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}

migrate();
