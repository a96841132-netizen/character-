import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import net from "node:net";

const require = createRequire(import.meta.url);
const electron = require("electron");

function origin(port) {
  return `http://127.0.0.1:${port}`;
}

async function jarvisReady(base) {
  try {
    const status = await fetch(`${base}/api/status`, { redirect: "manual" });
    if (!status.ok) return false;
    const data = await status.json();
    if (!data || typeof data.live !== "boolean") return false;
    const page = await fetch(`${base}/?notch=1`, { redirect: "manual" });
    if (!page.ok) return false;
    const html = await page.text();
    return html.includes("<title>Jarvis</title>") && html.includes("dataset.notch");
  } catch {
    return false;
  }
}

function canListen(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false));
    probe.listen(port, "127.0.0.1", () => {
      probe.close(() => resolve(true));
    });
  });
}

async function freePort(start) {
  for (let port = start; port < start + 20; port += 1) {
    if (await canListen(port)) return port;
  }
  throw new Error("Jarvis could not find a free local port.");
}

async function waitForServer(base) {
  const started = Date.now();
  while (Date.now() - started < 30000) {
    if (await jarvisReady(base)) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Jarvis did not start on ${base}.`);
}

async function findJarvis() {
  for (let port = 3000; port <= 3019; port += 1) {
    if (await jarvisReady(origin(port))) return port;
  }
  return null;
}

async function answersHttp(base) {
  try {
    await fetch(base, { redirect: "manual" });
    return true;
  } catch {
    return false;
  }
}

async function waitForStartingJarvis() {
  const started = Date.now();
  let answeredAt = 0;
  while (Date.now() - started < 30000) {
    if (await jarvisReady(origin(3000))) return true;
    if (await canListen(3000)) return false;
    if (!answeredAt && await answersHttp(origin(3000))) answeredAt = Date.now();
    if (answeredAt && Date.now() - answeredAt > 8000) return false;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

function stopServer() {
  if (!server?.pid || server.exitCode !== null) return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(server.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    server.kill("SIGTERM");
  }
}

let port = await findJarvis();
let server = null;

if (!port) {
  if (await canListen(3000)) port = 3000;
  else if (await waitForStartingJarvis()) port = 3000;
  else if (await canListen(3000)) port = 3000;
  else port = await freePort(3001);
}

let url = origin(port);

if (!(await jarvisReady(url))) {
  server = spawn("npm", ["run", "dev", "--", "--hostname", "127.0.0.1", "--port", String(port)], {
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  try {
    await waitForServer(url);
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
