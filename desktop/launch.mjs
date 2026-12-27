import { spawn, execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import net from "node:net";

const require = createRequire(import.meta.url);
const electron = require("electron");
const { pidPath, readPid, clearPid, readPrivate, writePrivate, clearPrivate, ownedProcess, trustedJarvisListener } = require("./state.js");
const FIRST_PORT = 3000;
const LAST_PORT = 3019;
const LOCK_PORT = 39271;
const ELECTRON_PID_PATH = pidPath("electron.pid");
const SERVER_PID_PATH = pidPath("server.pid");

function origin(port) {
  return `http://127.0.0.1:${port}`;
}

function fetchLocal(url) {
  return fetch(url, { redirect: "manual", signal: AbortSignal.timeout(800) });
}

async function jarvisReady(base) {
  try {
    const port = Number(new URL(base).port);
    const status = await fetchLocal(`${base}/api/status`);
    if (!status.ok) return false;
    const data = await status.json();
    if (!data || typeof data.live !== "boolean") return false;
    const page = await fetchLocal(`${base}/?notch=1`);
    if (!page.ok) return false;
    const html = await page.text();
    if (!html.includes("<title>Jarvis</title>") || !html.includes("dataset.notch")) return false;
    return trustedJarvisListener(port);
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
    if (html.includes("<title>Jarvis</title>") || html.includes("/_next/") || html.includes("__NEXT_DATA__") || html.includes("dataset.notch")) {
      return trustedJarvisListener(port) ? "starting" : "foreign";
    }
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
  while (Date.now() - started < 60000) {
    const lock = await holdLock();
    if (lock) return { lock, port: await findJarvis() };
    if (!jarvisElectronRunning()) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      continue;
    }
    const port = await findJarvis();
    if (port) return { lock: null, port };
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return { lock: null, port: null };
}

function electronStillRunning() {
  const pid = readPid(ELECTRON_PID_PATH);
  if (!processAlive(pid) || !ownedProcess(pid)) return false;
  if (process.platform !== "linux") return true;
  try {
    return fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").includes(electron);
  } catch {
    return false;
  }
}

function mainElectronCommand(command) {
  return command.startsWith(electron) && !command.includes("--type=");
}

function jarvisElectronProcess() {
  if (process.platform === "linux") {
    for (const name of fs.readdirSync("/proc")) {
      if (!/^\d+$/.test(name)) continue;
      const pid = Number(name);
      try {
        const command = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").replace(/\0/g, " ").trim();
        if (mainElectronCommand(command) && ownedProcess(pid)) return true;
      } catch {
        // The process exited while its command line was being read.
      }
    }
    return false;
  }
  try {
    const out = process.platform === "win32"
      ? execFileSync("powershell", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | ForEach-Object { \"$($_.ProcessId) $($_.CommandLine)\" }"], { encoding: "utf8" })
      : execFileSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" });
    for (const line of out.split("\n")) {
      const trimmed = line.trim();
      const space = trimmed.indexOf(" ");
      if (space < 0) continue;
      const pid = Number(trimmed.slice(0, space));
      const command = trimmed.slice(space + 1);
      if (pid && mainElectronCommand(command) && ownedProcess(pid)) return true;
    }
  } catch {
    return false;
  }
  return false;
}

function jarvisElectronRunning() {
  return electronStillRunning() || jarvisElectronProcess();
}

async function claimIdleLock() {
  if (lock) return null;
  return holdLock();
}

function processCommand(pid) {
  try {
    if (process.platform === "linux") return fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").replace(/\0/g, " ");
    if (process.platform === "win32") {
      return execFileSync("powershell", ["-NoProfile", "-Command", `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`], { encoding: "utf8" });
    }
    return execFileSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" });
  } catch {
    return "";
  }
}

function processStartTime(pid) {
  try {
    if (process.platform === "linux") {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      return fields[19] || "";
    }
    if (process.platform === "win32") {
      return execFileSync("powershell", ["-NoProfile", "-Command", `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CreationDate`], { encoding: "utf8" }).trim();
    }
    return execFileSync("ps", ["-p", String(pid), "-o", "lstart="], { encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

function readServerRecord() {
  const [pidText, portText, start = ""] = readPrivate(SERVER_PID_PATH).trim().split("\n");
  const pid = Number(pidText);
  const recordedPort = Number(portText);
  if (!Number.isInteger(pid) || pid <= 0 || !Number.isInteger(recordedPort)) return null;
  return { pid, port: recordedPort, start };
}

function desktopServerPid() {
  const record = readServerRecord();
  if (!record || record.port !== port) return 0;
  if (!processAlive(record.pid) || !ownedProcess(record.pid)) return 0;
  const start = processStartTime(record.pid);
  if (!record.start || !start || start !== record.start) return 0;
  const cmd = processCommand(record.pid);
  const marked = cmd.includes("npm") || cmd.includes("next");
  const local = cmd.includes("127.0.0.1") && cmd.includes(`--port ${record.port}`);
  return marked && local ? record.pid : 0;
}

function rememberServer(pid, serverPort) {
  writePrivate(SERVER_PID_PATH, `${pid}\n${serverPort}\n${processStartTime(pid)}\n`);
}

function stopPid(pid) {
  if (!pid || !ownedProcess(pid)) return;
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
  const record = readServerRecord();
  if (record && (record.pid === server?.pid || record.pid === recorded || !processAlive(record.pid))) clearPrivate(SERVER_PID_PATH);
}

async function stopServerAndWait() {
  const record = readServerRecord();
  const stopping = [];
  if (server?.pid) stopping.push(server.pid);
  const recorded = desktopServerPid();
  if (recorded) stopping.push(recorded);
  const serverPort = record?.port || port;
  stopServer();
  const started = Date.now();
  while (Date.now() - started < 8000) {
    const alive = stopping.some((pid) => processAlive(pid));
    const busy = serverPort ? !(await canListen(serverPort)) : false;
    if (!alive && !busy) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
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
    const started = Date.now();
    let ready = false;
    while (!ready && Date.now() - started < 5000) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      ready = await jarvisReady(url);
    }
    if (!ready) {
      console.error("Jarvis did not start.");
      process.exit(1);
    }
  } else {
    server = spawn("npm", ["run", "dev", "--", "--hostname", "127.0.0.1", "--port", String(port)], {
      stdio: "inherit",
      shell: process.platform === "win32",
      detached: process.platform !== "win32",
    });
    if (server.pid) rememberServer(server.pid, port);
    try {
      await waitForServer(url);
    } catch (error) {
      await stopServerAndWait();
      lock.close();
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    }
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
    while (!jarvisElectronRunning() && Date.now() - started < 15000) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    while (jarvisElectronRunning()) {
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }
  if (server) await stopServerAndWait();
  else if (code !== 2 && !jarvisElectronRunning()) {
    const claimed = await claimIdleLock();
    if ((lock || claimed) && !jarvisElectronRunning()) await stopServerAndWait();
    if (claimed) claimed.close();
  }
  if (lock) lock.close();
  process.exit(code === 2 ? 0 : (code ?? 0));
}

app.on("exit", (code) => {
  finish(code);
});

process.on("SIGINT", stop);
process.on("SIGTERM", stop);
