import EmbeddedPostgres from "embedded-postgres";
import path from "path";
import fs from "fs";
import dotenv from "dotenv";

dotenv.config();

const pgPort = Number(process.env.PG_PORT || 5433);
const dataDir = path.resolve(process.cwd(), ".pgdata");

async function main() {
  const alreadyInitialized = fs.existsSync(path.join(dataDir, "PG_VERSION"));
  const pg = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: "postgres",
    password: "postgres",
    port: pgPort,
    persistent: true,
    initdbFlags: ["-E", "UTF8", "--locale=C"],
  });

  if (!alreadyInitialized) {
    console.log("[PG] Initializing local PostgreSQL cluster in", dataDir);
    await pg.initialise();
  }

  console.log(`[PG] Starting PostgreSQL on 127.0.0.1:${pgPort}...`);
  await pg.start();

  try {
    await pg.createDatabase("medicore_erp");
    console.log("[PG] Database 'medicore_erp' created.");
  } catch {
    console.log("[PG] Database 'medicore_erp' already exists.");
  }

  console.log("[PG] PostgreSQL is ready and accepting connections.");

  const shutdown = async () => {
    console.log("\n[PG] Stopping local PostgreSQL...");
    await pg.stop();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("[PG] Failed to start local PostgreSQL:", err);
  process.exit(1);
});
