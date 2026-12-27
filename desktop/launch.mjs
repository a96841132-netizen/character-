import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const electron = require("electron");
const FIRST_PORT = 3000;
const LAST_PORT = 3019;
const LOCK_PORT = 39271;
const ELECTRON_PID_PATH = path.join(os.tmpdir(), "jarvis-electron.pid");
const SERVER_PID_PATH = path.join(os.tmpdir(), "jarvis-server.pid");

function origin(port) {
  return `http://127.0.0.1:${port}`;
}

function fetchLocal(url) {
  return fetch(url, { redirect: "manual", signal: AbortSignal.timeout(800) });
}

async function jarvisReady(base) {
  try {
    const status = await fetchLocal(`${base}/api/status`);
    if (!status.ok) return false;
    const data = await status.json();
    if (!data || typeof data.live !== "boolean") return false;
    const page = await fetchLocal(`${base}/?notch=1`);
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

async function freePort() {
  for (let port = FIRST_PORT + 1; port <= LAST_PORT; port += 1) {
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
  for (let port = FIRST_PORT; port <= LAST_PORT; port += 1) {
    if (await jarvisReady(origin(port))) return port;
  }
  return null;
}

async function portKind(port) {
  if (await jarvisReady(origin(port))) return "jarvis";
  if (await canListen(port)) return "free";
  try {
    const response = await fetchLocal(origin(port));
    const html = await response.text();
    if (!html || response.status >= 500) return "starting";
    if (html.includes("<title>Jarvis</title>") || html.includes("/_next/") || html.includes("__NEXT_DATA__") || html.includes("dataset.notch")) return "starting";
    return "foreign";
  } catch {
    return "starting";
  }
}

async function waitForStartingJarvis() {
  const started = Date.now();
  while (Date.now() - started < 30000) {
    const kind = await portKind(FIRST_PORT);
    if (kind === "jarvis") return true;
    if (kind === "free" || kind === "foreign") return false;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function holdLock() {
  return new Promise((resolve) => {
    const lock = net.createServer();
    lock.once("error", () => resolve(null));
    lock.listen(LOCK_PORT, "127.0.0.1", () => resolve(lock));
  });
}

async function waitForLockOrJarvis() {
  const started = Date.now();
  while (Date.now() - started < 30000) {
    const lock = await holdLock();
    if (lock) return { lock, port: await findJarvis() };
    const port = await findJarvis();
    if (port) return { lock: null, port };
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return { lock: null, port: null };
}

function electronStillRunning() {
  let pid = 0;
  try {
    pid = Number(fs.readFileSync(ELECTRON_PID_PATH, "utf8").trim());
  } catch {
    return false;
  }
  if (!processAlive(pid)) return false;
  if (process.platform !== "linux") return true;
  try {
    return fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").includes(electron);
  } catch {
    return false;
  }
}

function readPid(file) {
  try {
    return Number(fs.readFileSync(file, "utf8").trim());
  } catch {
    return 0;
  }
}

function clearPid(file, pid) {
  try {
    if (readPid(file) === pid) fs.unlinkSync(file);
  } catch {
    // A later launch can replace a leftover pid file.
  }
}

function desktopServerPid() {
  const pid = readPid(SERVER_PID_PATH);
  if (!processAlive(pid)) return 0;
  if (process.platform !== "linux") return pid;
  try {
    const cmd = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8");
    return cmd.includes("npm") || cmd.includes("next") ? pid : 0;
  } catch {
    return 0;
  }
}

function stopPid(pid) {
  if (!pid) return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore" });
    return;
  }
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // The server already exited.
    }
  }
}

function stopServer() {
  if (server?.pid && server.exitCode === null) stopPid(server.pid);
  const recorded = desktopServerPid();
  if (recorded) stopPid(recorded);
  if (server?.pid) clearPid(SERVER_PID_PATH, server.pid);
  else if (recorded) clearPid(SERVER_PID_PATH, recorded);
}

let lock = await holdLock();
let port = await findJarvis();
let server = null;

if (!lock) {
  const waited = await waitForLockOrJarvis();
  lock = waited.lock;
  port = waited.port;
  if (!lock && !port) {
    console.error("Jarvis is already starting.");
    process.exit(1);
  }
}

if (!port && lock) {
  if (await canListen(FIRST_PORT)) port = FIRST_PORT;
  else if (await waitForStartingJarvis()) port = FIRST_PORT;
  else if (await canListen(FIRST_PORT)) port = FIRST_PORT;
  else port = await freePort();
}

if (!port) {
  console.error("Jarvis did not start.");
  process.exit(1);
}

let url = origin(port);

if (!(await jarvisReady(url))) {
  if (!lock) {
    console.error("Jarvis did not start.");
    process.exit(1);
  }
  server = spawn("npm", ["run", "dev", "--", "--hostname", "127.0.0.1", "--port", String(port)], {
    stdio: "inherit",
    shell: process.platform === "win32",
    detached: process.platform !== "win32",
  });
  if (server.pid) fs.writeFileSync(SERVER_PID_PATH, String(server.pid));
  try {
    await waitForServer(url);
  } catch (error) {
    stopServer();
    lock.close();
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
}

let finishing = false;

async function finish(code) {
  if (finishing) return;
  finishing = true;
  if (code === 2 && server) {
    const started = Date.now();
    while (!electronStillRunning() && Date.now() - started < 5000) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    while (electronStillRunning()) {
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }
  if (code !== 2 || server) stopServer();
  if (lock) lock.close();
  process.exit(code === 2 ? 0 : (code ?? 0));
}

app.on("exit", (code) => {
  finish(code);
});

process.on("SIGINT", stop);
process.on("SIGTERM", stop);
