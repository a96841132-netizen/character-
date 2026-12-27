import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const electron = require("electron");
const url = "http://127.0.0.1:3000";

async function ready() {
  try {
    const response = await fetch(url);
    return response.ok;
  } catch {
    return false;
  }
}

async function waitForServer() {
  const started = Date.now();
  while (Date.now() - started < 30000) {
    if (await ready()) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Jarvis did not start on http://127.0.0.1:3000.");
}

function stopServer() {
  if (!server?.pid || server.exitCode !== null) return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(server.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    server.kill("SIGTERM");
  }
}

let server = null;
if (!(await ready())) {
  server = spawn("npm", ["run", "dev"], { stdio: "inherit", shell: process.platform === "win32" });
  try {
    await waitForServer();
  } catch (error) {
    stopServer();
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

const app = spawn(electron, ["."], {
  stdio: "inherit",
  env: { ...process.env, JARVIS_URL: url },
});

function stop() {
  if (!app.killed) app.kill();
  stopServer();
}

app.on("exit", (code) => {
  stopServer();
  process.exit(code ?? 0);
});

process.on("SIGINT", stop);
process.on("SIGTERM", stop);
