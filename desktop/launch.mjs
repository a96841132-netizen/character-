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

let server = null;
if (!(await ready())) {
  server = spawn("npm", ["run", "dev"], { stdio: "inherit", shell: process.platform === "win32" });
  await waitForServer();
}

const app = spawn(electron, ["."], {
  stdio: "inherit",
  env: { ...process.env, JARVIS_URL: url },
});

function stop() {
  if (!app.killed) app.kill();
  if (server && !server.killed) server.kill();
}

app.on("exit", (code) => {
  if (server && !server.killed) server.kill();
  process.exit(code ?? 0);
});

process.on("SIGINT", stop);
process.on("SIGTERM", stop);
