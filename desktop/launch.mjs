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
const LOCK_PATH = path.join(os.tmpdir(), "jarvis-desktop.lock");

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

async function waitForStartingJarvis() {
  const started = Date.now();
  while (Date.now() - started < 30000) {
    if (await jarvisReady(origin(FIRST_PORT))) return true;
    if (await canListen(FIRST_PORT)) return false;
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

function acquireLock() {
  try {
    const fd = fs.openSync(LOCK_PATH, "wx");
    fs.writeSync(fd, String(process.pid));
    return fd;
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    let owner = 0;
    try {
      owner = Number(fs.readFileSync(LOCK_PATH, "utf8"));
    } catch {
      owner = 0;
    }
    if (processAlive(owner)) return null;
    try {
      fs.unlinkSync(LOCK_PATH);
    } catch {
      return null;
    }
    return acquireLock();
  }
}

function releaseLock(fd) {
  if (fd == null) return;
  try {
    fs.closeSync(fd);
  } catch {
    // The lock file is removed below.
  }
  try {
    fs.unlinkSync(LOCK_PATH);
  } catch {
    // Another launch may already have replaced a stale lock.
  }
}

function stopServer() {
  if (!server?.pid || server.exitCode !== null) return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(server.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    server.kill("SIGTERM");
  }
}

let lockFd = acquireLock();
let port = await findJarvis();
let server = null;

if (!port && lockFd == null) {
  const started = Date.now();
  while (!port && Date.now() - started < 30000) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    port = await findJarvis();
  }
  if (!port) {
    console.error("Jarvis is already starting.");
    process.exit(1);
  }
}

if (!port) {
  if (await canListen(FIRST_PORT)) port = FIRST_PORT;
  else if (await waitForStartingJarvis()) port = FIRST_PORT;
  else if (await canListen(FIRST_PORT)) port = FIRST_PORT;
  else port = await freePort();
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
    releaseLock(lockFd);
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
  releaseLock(lockFd);
  lockFd = null;
}

app.on("exit", (code) => {
  stopServer();
  releaseLock(lockFd);
  process.exit(code ?? 0);
});

process.on("SIGINT", stop);
process.on("SIGTERM", stop);
