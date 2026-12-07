import net from "node:net";
import os from "node:os";
import { spawn } from "node:child_process";

const ROOT = process.cwd();

function isPortOpen(port, host = "127.0.0.1") {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host });
    socket.setTimeout(800);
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

async function waitForPort(port, label, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await isPortOpen(port)) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Timed out waiting for ${label} on port ${port}`);
}

function getLanIp() {
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    if (!list) continue;
    for (const iface of list) {
      if (iface.family === "IPv4" && !iface.internal) {
        return iface.address;
      }
    }
  }
  return "localhost";
}

function spawnNpm(args, tag) {
  const child = spawn("npm", args, {
    cwd: ROOT,
    shell: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (d) => process.stdout.write(`[${tag}] ${d}`));
  child.stderr.on("data", (d) => process.stderr.write(`[${tag}] ${d}`));
  return child;
}

const children = [];

async function main() {
  if (!(await isPortOpen(5433))) {
    console.log("[DEV] Starting PostgreSQL on port 5433...");
    children.push(spawnNpm(["run", "db:local"], "PG"));
    await waitForPort(5433, "PostgreSQL");
  } else {
    console.log("[DEV] PostgreSQL already running on port 5433.");
  }

  if (!(await isPortOpen(5000))) {
    console.log("[DEV] Starting Medicore API server on port 5000...");
    children.push(spawnNpm(["run", "dev:server"], "API"));
    await waitForPort(5000, "API Server");
  } else {
    console.log("[DEV] API server already running on port 5000.");
  }

  if (!(await isPortOpen(5173))) {
    console.log("[DEV] Starting Vite frontend on port 5173...");
    children.push(spawnNpm(["run", "dev:client"], "WEB"));
    await waitForPort(5173, "Vite Frontend");
  } else {
    console.log("[DEV] Vite frontend already running on port 5173.");
  }

  const lanIp = getLanIp();
  console.log("\n==================================================");
  console.log("MEDICORE ERP is running:");
  console.log("  Desktop: http://localhost:5173");
  console.log(`  Mobile:  http://${lanIp}:5173`);
  console.log("  API:     http://localhost:5000/api/v1/health");
  console.log("  Admin:   admin@medicore.in / Medicore@2026");
  console.log("==================================================\n");

  // Keep daemon alive even if all services were already running
  setInterval(() => {}, 60000);
}

function shutdown() {
  for (const c of children) {
    try {
      c.kill();
    } catch {
      // ignore
    }
  }
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

main().catch((err) => {
  console.error("[DEV] Startup failed:", err);
  shutdown();
});
