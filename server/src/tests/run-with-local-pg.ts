import EmbeddedPostgres from "embedded-postgres";
import { execSync } from "child_process";
import fs from "fs";
import net from "net";
import path from "path";

const pgPort = Number(process.env.PG_PORT || 5433);
const dataDir = path.resolve(process.cwd(), ".pgdata");

function isPortOpen(port: number, host = "127.0.0.1"): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host });
    socket.setTimeout(1000);
    socket.on("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.on("error", () => resolve(false));
    socket.on("timeout", () => {
      socket.destroy();
      resolve(false);
    });
  });
}

async function main() {
  const alreadyRunning = await isPortOpen(pgPort);
  let pg: EmbeddedPostgres | null = null;

  if (!alreadyRunning) {
    const alreadyInitialized = fs.existsSync(path.join(dataDir, "PG_VERSION"));
    pg = new EmbeddedPostgres({
      databaseDir: dataDir,
      user: "postgres",
      password: "postgres",
      port: pgPort,
      persistent: true,
      initdbFlags: ["-E", "UTF8", "--locale=C"],
    });

    if (!alreadyInitialized) {
      console.log("[E2E] Initializing PostgreSQL cluster...");
      await pg.initialise();
    }

    console.log(`[E2E] Starting PostgreSQL on 127.0.0.1:${pgPort}...`);
    await pg.start();

    try {
      await pg.createDatabase("medicore_erp");
    } catch {
      // already exists
    }
  } else {
    console.log(`[E2E] PostgreSQL already running on 127.0.0.1:${pgPort}, reusing live instance.`);
  }

  try {
    console.log("[E2E] Pushing Prisma schema to PostgreSQL...");
    execSync("npx prisma db push --skip-generate", { stdio: "inherit" });

    console.log("[E2E] Seeding PostgreSQL database...");
    execSync("npx tsx prisma/seed.ts", { stdio: "inherit" });

    console.log("[E2E] Running integration tests against live PostgreSQL...");
    execSync("npx tsx src/tests/run-tests.ts", { stdio: "inherit" });
  } finally {
    if (pg) {
      console.log("[E2E] Stopping PostgreSQL...");
      await Promise.race([
        pg.stop().catch(() => {}),
        new Promise((r) => setTimeout(r, 4000)),
      ]);
    }
  }
}

main().catch((err) => {
  console.error("[E2E] Failed:", err);
  process.exit(1);
});
