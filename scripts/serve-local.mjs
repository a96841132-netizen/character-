import { spawn, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import { fileURLToPath } from "node:url";

const mode = process.argv[2] === "start" ? "start" : "dev";
const port = readPort(process.argv.slice(3));
const hostname = readHostname(process.argv.slice(3));
if (hostname !== "127.0.0.1") {
  console.error("Jarvis only listens on 127.0.0.1.");
  process.exit(1);
}

const secret = randomBytes(32).toString("hex");
const nextBin = fileURLToPath(new URL("../node_modules/next/dist/bin/next", import.meta.url));

const gate = http.createServer((req, res) => {
  void proxy(req, res);
});

try {
  await listen(gate, port);
} catch (error) {
  console.error(error instanceof Error ? error.message : "Jarvis could not listen on that port.");
  process.exit(1);
}
console.log(`Jarvis is listening on http://127.0.0.1:${port}`);

let internalPort = 0;
let child = null;
let trustedInternalPid = 0;
let nextStarts = 0;
let stopping = false;
startNext(await freePort());

gate.on("error", (error) => {
  console.error(error instanceof Error ? error.message : "Jarvis lost its local port.");
  shutdown(1);
});

function readPort(args) {
  const index = args.findIndex((arg) => arg === "--port" || arg === "-p");
  const value = index >= 0 ? Number(args[index + 1]) : 3000;
  if (!Number.isInteger(value) || value <= 0 || value > 65535) {
    console.error("Jarvis needs a valid local port.");
    process.exit(1);
  }
  return value;
}

function readHostname(args) {
  const index = args.findIndex((arg) => arg === "--hostname" || arg === "-H");
  return index >= 0 ? args[index + 1] : "127.0.0.1";
}

function listen(server, listenPort) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(listenPort, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.listen(0, "127.0.0.1", () => {
      const chosen = probe.address().port;
      probe.close(() => resolve(chosen));
    });
    probe.on("error", reject);
  });
}

function startNext(chosenPort) {
  nextStarts += 1;
  internalPort = chosenPort;
  trustedInternalPid = 0;
  const spawned = spawn(process.execPath, [nextBin, mode, "--hostname", "127.0.0.1", "--port", String(internalPort)], {
    stdio: "inherit",
    detached: process.platform !== "win32",
    env: { ...process.env, JARVIS_GATE_SECRET: secret },
  });
  child = spawned;
  spawned.on("exit", (code) => {
    if (stopping || child !== spawned) return;
    if (!trustedInternalPid && code && nextStarts < 8) {
      setTimeout(() => {
        if (stopping || child !== spawned) return;
        void freePort().then((nextPort) => {
          if (!stopping && child === spawned) startNext(nextPort);
        }, () => shutdown(code ?? 1));
      }, 400);
      return;
    }
    shutdown(code ?? 0);
  });
}

function loopback(address) {
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

function hexPort(value) {
  return value.toString(16).toUpperCase().padStart(4, "0");
}

function linuxSocketPid(match) {
  let inode = "";
  for (const file of ["/proc/net/tcp", "/proc/net/tcp6"]) {
    let text = "";
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    for (const line of text.split("\n").slice(1)) {
      const parts = line.trim().split(/\s+/);
      if (parts.length < 10 || !match(parts)) continue;
      inode = parts[9];
      break;
    }
    if (inode) break;
  }
  if (!inode) return 0;
  for (const name of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    let fds = [];
    try {
      fds = fs.readdirSync(`/proc/${name}/fd`);
    } catch {
      continue;
    }
    for (const fd of fds) {
      try {
        if (fs.readlinkSync(`/proc/${name}/fd/${fd}`) === `socket:[${inode}]`) return Number(name);
      } catch {
        // The process exited while its sockets were being read.
      }
    }
  }
  return 0;
}

function linuxPeerPid(clientPort, serverPort) {
  const client = hexPort(clientPort);
  const server = hexPort(serverPort);
  return linuxSocketPid((parts) => {
    if (parts[3] !== "01") return false;
    const localPort = (parts[1].split(":")[1] || "").toUpperCase();
    const remotePort = (parts[2].split(":")[1] || "").toUpperCase();
    return localPort === client && remotePort === server;
  });
}

function linuxListenerPid(listenPort) {
  const want = hexPort(listenPort);
  let best = 99;
  let inode = "";
  for (const file of ["/proc/net/tcp", "/proc/net/tcp6"]) {
    let text = "";
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    for (const line of text.split("\n").slice(1)) {
      const parts = line.trim().split(/\s+/);
      if (parts.length < 10 || parts[3] !== "0A") continue;
      const [address, localPort] = (parts[1] || "").split(":");
      if ((localPort || "").toUpperCase() !== want) continue;
      const rank = address === "0100007F" || address === "00000000000000000000000001000000" ? 0 : address === "00000000" || address === "00000000000000000000000000000000" ? 1 : 2;
      if (rank >= best) continue;
      best = rank;
      inode = parts[9];
    }
  }
  if (!inode || best > 1) return 0;
  return linuxSocketPid((parts) => parts[9] === inode && parts[3] === "0A");
}

function commandOutput(command, args) {
  try {
    return execFileSync(command, args, { encoding: "utf8", timeout: 2000 });
  } catch {
    return "";
  }
}

function endpointPort(endpoint) {
  const index = endpoint.lastIndexOf(":");
  return index >= 0 ? endpoint.slice(index + 1) : "";
}

function clientEndpoint(name, clientPort, serverPort) {
  const client = [`127.0.0.1:${clientPort}`, `[::1]:${clientPort}`, `[::ffff:127.0.0.1]:${clientPort}`];
  const server = [`127.0.0.1:${serverPort}`, `[::1]:${serverPort}`, `[::ffff:127.0.0.1]:${serverPort}`];
  return client.some((left) => server.some((right) => name === `${left}->${right}`));
}

function peerPid(clientPort, serverPort) {
  if (process.platform === "linux") return linuxPeerPid(clientPort, serverPort);
  if (process.platform === "win32") {
    const out = commandOutput("netstat", ["-ano"]);
    for (const line of out.split("\n")) {
      const parts = line.trim().split(/\s+/);
      if (parts.length < 5 || parts[0] !== "TCP") continue;
      const local = parts[1] || "";
      const remote = parts[2] || "";
      if (endpointPort(local) === String(clientPort) && endpointPort(remote) === String(serverPort)) {
        const pid = Number(parts[parts.length - 1]);
        if (pid && pid !== process.pid) return pid;
      }
    }
    return 0;
  }
  const out = commandOutput("lsof", ["-nP", "-a", `-iTCP:${clientPort}`, "-sTCP:ESTABLISHED"]);
  for (const line of out.split("\n").slice(1)) {
    const parts = line.trim().split(/\s+/);
    const name = parts.find((part) => part.includes("->")) || "";
    if (!clientEndpoint(name, clientPort, serverPort)) continue;
    const pid = Number(parts[1]);
    if (pid && pid !== process.pid) return pid;
  }
  return 0;
}

function listenerPid(listenPort) {
  if (process.platform === "linux") return linuxListenerPid(listenPort);
  if (process.platform === "win32") {
    const out = commandOutput("netstat", ["-ano"]);
    let wildcard = 0;
    for (const line of out.split("\n")) {
      const parts = line.trim().split(/\s+/);
      if (parts.length < 5 || parts[0] !== "TCP") continue;
      const local = parts[1] || "";
      const remote = parts[2] || "";
      if (endpointPort(local) !== String(listenPort) || endpointPort(remote) !== "0") continue;
      const pid = Number(parts[parts.length - 1]) || 0;
      if (!pid) continue;
      if (local.startsWith("127.0.0.1:") || local.startsWith("[::1]:")) return pid;
      if (local.startsWith("0.0.0.0:") || local.startsWith("[::]:")) wildcard = pid;
    }
    return wildcard;
  }
  const out = commandOutput("lsof", ["-nP", "-a", `-iTCP:${listenPort}`, "-sTCP:LISTEN"]);
  let wildcard = 0;
  for (const line of out.split("\n").slice(1)) {
    const parts = line.trim().split(/\s+/);
    const name = parts.find((part) => part.endsWith(`:${listenPort}`) || part === `*:${listenPort}`) || "";
    const pid = Number(parts[1]) || 0;
    if (!pid) continue;
    if (name === `127.0.0.1:${listenPort}` || name === `[::1]:${listenPort}`) return pid;
    if (name === `*:${listenPort}` || name === `[::]:${listenPort}`) wildcard = pid;
  }
  return wildcard;
}

function parentPid(pid) {
  if (process.platform === "linux") {
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
      const rest = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      return Number(rest[1]) || 0;
    } catch {
      return 0;
    }
  }
  if (process.platform === "win32") {
    const out = commandOutput("powershell", ["-NoProfile", "-NonInteractive", "-Command", `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").ParentProcessId`]);
    return Number(out.trim()) || 0;
  }
  return Number(commandOutput("ps", ["-p", String(pid), "-o", "ppid="]).trim()) || 0;
}

function ownedByUs(pid) {
  if (!pid || pid === process.pid) return false;
  if (process.platform === "linux") {
    const uid = typeof process.getuid === "function" ? process.getuid() : null;
    if (uid === null) return false;
    try {
      return fs.statSync(`/proc/${pid}`).uid === uid;
    } catch {
      return false;
    }
  }
  if (process.platform === "win32") {
    const out = commandOutput("tasklist", ["/FI", `PID eq ${pid}`, "/V", "/FO", "CSV", "/NH"]);
    const row = out.trim().split("\n")[0] || "";
    const cells = row.match(/"([^"]*)"/g) || [];
    const owner = (cells[6] || "").replaceAll('"', "").toLowerCase();
    const me = os.userInfo().username.toLowerCase();
    return Boolean(owner) && (owner === me || owner.endsWith(`\\${me}`));
  }
  const owner = Number(commandOutput("ps", ["-p", String(pid), "-o", "uid="]).trim());
  return Number.isInteger(owner) && typeof process.getuid === "function" && owner === process.getuid();
}

function descendantOfChild(pid) {
  if (!child?.pid || !pid) return false;
  let current = pid;
  for (let i = 0; i < 12; i += 1) {
    if (current === child.pid) return true;
    const parent = parentPid(current);
    if (!parent || parent === current) return false;
    current = parent;
  }
  return false;
}

function processAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function internalTrusted() {
  if (trustedInternalPid && processAlive(trustedInternalPid)) return true;
  const pid = listenerPid(internalPort);
  if (!pid || !descendantOfChild(pid) || !ownedByUs(pid)) return false;
  trustedInternalPid = pid;
  return true;
}

function localPageRequest(req) {
  const host = String(req.headers.host || "").toLowerCase();
  if (host !== `127.0.0.1:${port}`) return false;
  const origin = req.headers.origin;
  if (origin && origin !== `http://127.0.0.1:${port}`) return false;
  const site = String(req.headers["sec-fetch-site"] || "").toLowerCase();
  if (site && site !== "same-origin" && site !== "none") return false;
  return true;
}

function peerOwnedByUs(req) {
  const socket = req.socket;
  if (socket.jarvisPeerAllowed) return true;
  let allowed = false;
  if (loopback(socket.remoteAddress || "")) {
    const pid = peerPid(socket.remotePort, socket.localPort);
    allowed = ownedByUs(pid);
  }
  if (allowed) socket.jarvisPeerAllowed = true;
  return allowed;
}

async function proxy(req, res) {
  if (!peerOwnedByUs(req) || !localPageRequest(req)) {
    res.writeHead(403, { "content-type": "text/plain" });
    res.end("Jarvis only answers this user.");
    req.resume();
    return;
  }
  if (!internalTrusted()) {
    res.writeHead(503, { "content-type": "text/plain" });
    res.end("Jarvis is starting.");
    req.resume();
    return;
  }
  const headers = gatedHeaders(req);
  const upstream = http.request({
    hostname: "127.0.0.1",
    port: internalPort,
    path: req.url,
    method: req.method,
    headers,
  }, (incoming) => {
    res.writeHead(incoming.statusCode || 502, incoming.headers);
    incoming.pipe(res);
  });
  upstream.on("error", () => {
    if (!res.headersSent) res.writeHead(503, { "content-type": "text/plain" });
    res.end("Jarvis is starting.");
  });
  req.pipe(upstream);
}

function gatedHeaders(req) {
  const headers = { ...req.headers, host: `127.0.0.1:${internalPort}`, "x-jarvis-gate": secret };
  delete headers["x-forwarded-for"];
  delete headers["x-forwarded-host"];
  delete headers["x-forwarded-proto"];
  return headers;
}

gate.on("upgrade", (req, socket, head) => {
  if (!peerOwnedByUs(req) || !localPageRequest(req)) {
    socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }
  if (!internalTrusted()) {
    socket.destroy();
    return;
  }
  const upstream = net.connect(internalPort, "127.0.0.1", () => {
    const headers = gatedHeaders(req);
    const lines = [`${req.method} ${req.url} HTTP/1.1`];
    for (const [key, value] of Object.entries(headers)) {
      if (value === undefined) continue;
      if (Array.isArray(value)) {
        for (const item of value) lines.push(`${key}: ${item}`);
      } else {
        lines.push(`${key}: ${value}`);
      }
    }
    upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
    if (head?.length) upstream.write(head);
    socket.pipe(upstream);
    upstream.pipe(socket);
  });
  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
});

function signalNext(force) {
  if (!child?.pid) return;
  if (process.platform === "win32") {
    const args = ["/pid", String(child.pid), "/T"];
    if (force) args.push("/F");
    try {
      execFileSync("taskkill", args, { stdio: "ignore" });
    } catch {
      // The Next process already exited.
    }
    return;
  }
  try {
    process.kill(-child.pid, force ? "SIGKILL" : "SIGTERM");
  } catch {
    try {
      child.kill(force ? "SIGKILL" : "SIGTERM");
    } catch {
      // The Next process already exited.
    }
  }
}

function nextTreeAlive() {
  if (!child?.pid) return false;
  if (processAlive(child.pid)) return true;
  if (process.platform === "win32") return false;
  try {
    process.kill(-child.pid, 0);
    return true;
  } catch {
    return false;
  }
}

function shutdown(code) {
  if (stopping) return;
  stopping = true;
  signalNext(false);
  gate.close();
  const started = Date.now();
  const timer = setInterval(() => {
    if (nextTreeAlive() && Date.now() - started < 5000) return;
    clearInterval(timer);
    if (nextTreeAlive()) signalNext(true);
    process.exit(code);
  }, 100);
}

function stop() {
  shutdown(0);
}

process.on("SIGINT", stop);
process.on("SIGTERM", stop);
process.on("SIGHUP", stop);
process.on("exit", () => {
  if (nextTreeAlive()) signalNext(true);
});
