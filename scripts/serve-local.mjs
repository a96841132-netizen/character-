import { spawn, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import { fileURLToPath } from "node:url";

const mode = process.argv[2] === "start" ? "start" : "dev";
const port = readPort(process.argv.slice(3));
const hostname = readHostname(process.argv.slice(3));
if (hostname !== "127.0.0.1") {
  console.error("Jarvis only listens on 127.0.0.1.");
  process.exit(1);
}

const secret = randomBytes(32).toString("hex");
const internalPort = await freePort();
const nextBin = fileURLToPath(new URL("../node_modules/next/dist/bin/next", import.meta.url));
const child = spawn(process.execPath, [nextBin, mode, "--hostname", "127.0.0.1", "--port", String(internalPort)], {
  stdio: "inherit",
  env: { ...process.env, JARVIS_GATE_SECRET: secret },
});

const gate = http.createServer((req, res) => {
  void proxy(req, res);
});

gate.listen(port, "127.0.0.1", () => {
  console.log(`Jarvis is listening on http://127.0.0.1:${port}`);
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

function loopback(address) {
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

function hexPort(value) {
  return value.toString(16).toUpperCase().padStart(4, "0");
}

function linuxPeerPid(clientPort, serverPort) {
  const client = hexPort(clientPort);
  const server = hexPort(serverPort);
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
      if (parts.length < 10 || parts[3] !== "01") continue;
      const localPort = (parts[1].split(":")[1] || "").toUpperCase();
      const remotePort = (parts[2].split(":")[1] || "").toUpperCase();
      if (localPort === client && remotePort === server) {
        inode = parts[9];
        break;
      }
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

function peerPid(clientPort, serverPort) {
  if (process.platform === "linux") return linuxPeerPid(clientPort, serverPort);
  try {
    if (process.platform === "win32") {
      const out = execFileSync("powershell", ["-NoProfile", "-Command", `(Get-NetTCPConnection -LocalPort ${clientPort} -RemotePort ${serverPort} -State Established | Select-Object -First 1 -ExpandProperty OwningProcess)`], { encoding: "utf8", timeout: 2000 });
      return Number(out.trim()) || 0;
    }
    const out = execFileSync("lsof", ["-nP", `-iTCP@127.0.0.1:${clientPort}`, "-sTCP:ESTABLISHED"], { encoding: "utf8", timeout: 2000 });
    for (const line of out.split("\n").slice(1)) {
      if (!line.includes(`:${serverPort}`)) continue;
      const pid = Number(line.trim().split(/\s+/)[1]);
      if (pid) return pid;
    }
  } catch {
    return 0;
  }
  return 0;
}

function peerOwnedByUs(req) {
  if (!loopback(req.socket.remoteAddress || "")) return false;
  const pid = peerPid(req.socket.remotePort, req.socket.localPort);
  if (!pid) return false;
  if (process.platform === "linux") {
    const uid = typeof process.getuid === "function" ? process.getuid() : null;
    if (uid === null) return false;
    try {
      return fs.statSync(`/proc/${pid}`).uid === uid;
    } catch {
      return false;
    }
  }
  try {
    if (process.platform === "win32") {
      const out = execFileSync("powershell", ["-NoProfile", "-Command", [
        `$proc = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}"`,
        "if (-not $proc) { exit 1 }",
        "$owner = Invoke-CimMethod -InputObject $proc -MethodName GetOwner",
        "if (-not $owner -or -not $owner.User) { exit 1 }",
        "$sid = (New-Object System.Security.Principal.NTAccount($owner.Domain, $owner.User)).Translate([System.Security.Principal.SecurityIdentifier]).Value",
        "if ($sid -eq [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value) { 'yes' } else { 'no' }",
      ].join("; ")], { encoding: "utf8", timeout: 2000 });
      return out.trim() === "yes";
    }
    const owner = Number(execFileSync("ps", ["-p", String(pid), "-o", "uid="], { encoding: "utf8", timeout: 2000 }).trim());
    return Number.isInteger(owner) && owner === process.getuid();
  } catch {
    return false;
  }
}

async function proxy(req, res) {
  if (!peerOwnedByUs(req)) {
    res.writeHead(403, { "content-type": "text/plain" });
    res.end("Jarvis only answers this user.");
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
  if (!peerOwnedByUs(req)) {
    socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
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

function stop() {
  if (child.exitCode === null) child.kill("SIGTERM");
  gate.close();
}

child.on("exit", (code) => {
  gate.close();
  process.exit(code ?? 0);
});

process.on("SIGINT", stop);
process.on("SIGTERM", stop);
