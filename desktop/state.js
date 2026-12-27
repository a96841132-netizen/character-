const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const NOFOLLOW = fs.constants.O_NOFOLLOW || 0;

function currentUid() {
  return typeof process.getuid === "function" ? process.getuid() : null;
}

function stateDir() {
  const runtime = process.env.XDG_RUNTIME_DIR;
  const dir = runtime ? path.join(runtime, "jarvis") : path.join(os.homedir(), ".jarvis");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = fs.lstatSync(dir);
  const uid = currentUid();
  if (!st.isDirectory() || st.isSymbolicLink() || (uid !== null && st.uid !== uid)) {
    throw new Error("Jarvis state directory is not private.");
  }
  fs.chmodSync(dir, 0o700);
  return dir;
}

function pidPath(name) {
  return path.join(stateDir(), name);
}

function ownedFile(st) {
  const uid = currentUid();
  return st.isFile() && !st.isSymbolicLink() && (uid === null || st.uid === uid);
}

function readPid(file) {
  let fd;
  try {
    const before = fs.lstatSync(file);
    if (!ownedFile(before)) return 0;
    fd = fs.openSync(file, fs.constants.O_RDONLY | NOFOLLOW);
    const st = fs.fstatSync(fd);
    if (!ownedFile(st)) return 0;
    const pid = Number(fs.readFileSync(fd, "utf8").trim());
    return Number.isInteger(pid) && pid > 0 ? pid : 0;
  } catch {
    return 0;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function writePid(file, pid) {
  const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | NOFOLLOW, 0o600);
  try {
    const st = fs.fstatSync(fd);
    if (!ownedFile(st)) throw new Error("Jarvis pid file is not private.");
    fs.fchmodSync(fd, 0o600);
    fs.writeSync(fd, String(pid));
  } finally {
    fs.closeSync(fd);
  }
}

function readPrivate(file) {
  let fd;
  try {
    const before = fs.lstatSync(file);
    if (!ownedFile(before)) return "";
    fd = fs.openSync(file, fs.constants.O_RDONLY | NOFOLLOW);
    const st = fs.fstatSync(fd);
    if (!ownedFile(st)) return "";
    return fs.readFileSync(fd, "utf8");
  } catch {
    return "";
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function writePrivate(file, text) {
  const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | NOFOLLOW, 0o600);
  try {
    const st = fs.fstatSync(fd);
    if (!ownedFile(st)) throw new Error("Jarvis state file is not private.");
    fs.fchmodSync(fd, 0o600);
    fs.writeSync(fd, String(text));
  } finally {
    fs.closeSync(fd);
  }
}

function clearPrivate(file) {
  try {
    const st = fs.lstatSync(file);
    if (!ownedFile(st)) return;
    fs.unlinkSync(file);
  } catch {
    // A later launch can replace a leftover state file.
  }
}

function clearPid(file, pid) {
  try {
    if (readPid(file) !== pid) return;
    const st = fs.lstatSync(file);
    if (!ownedFile(st)) return;
    fs.unlinkSync(file);
  } catch {
    // A later launch can replace a leftover pid file.
  }
}

function ownedProcess(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (process.platform === "linux") {
    const uid = currentUid();
    if (uid === null) return false;
    try {
      return fs.statSync(`/proc/${pid}`).uid === uid;
    } catch {
      return false;
    }
  }
  const { execFileSync } = require("node:child_process");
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
    const uid = Number(execFileSync("ps", ["-p", String(pid), "-o", "uid="], { encoding: "utf8", timeout: 2000 }).trim());
    return Number.isInteger(uid) && uid === process.getuid();
  } catch {
    return false;
  }
}

function processCommand(pid) {
  try {
    if (process.platform === "linux") return fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").replace(/\0/g, " ");
    const { execFileSync } = require("node:child_process");
    if (process.platform === "win32") {
      return execFileSync("powershell", ["-NoProfile", "-Command", `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`], { encoding: "utf8", timeout: 2000 });
    }
    return execFileSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8", timeout: 2000 });
  } catch {
    return "";
  }
}

function linuxBindRank(file, address) {
  const local = address.toUpperCase();
  if (file.endsWith("tcp6")) {
    if (local === "00000000000000000000000001000000") return 0;
    if (local === "0000000000000000FFFF00000100007F") return 0;
    if (local === "00000000000000000000000000000000") return 1;
    if (local === "0000000000000000FFFF000000000000") return 1;
    return -1;
  }
  if (local === "0100007F") return 0;
  if (local === "00000000") return 1;
  return -1;
}

function linuxListenerPid(port) {
  const want = port.toString(16).toUpperCase().padStart(4, "0");
  let inode = "";
  let best = 2;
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
      const rank = linuxBindRank(file, address || "");
      if (rank < 0 || rank >= best) continue;
      best = rank;
      inode = parts[9];
      if (best === 0) break;
    }
    if (best === 0) break;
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

function listenerPid(port) {
  if (process.platform === "linux") return linuxListenerPid(port);
  const { execFileSync } = require("node:child_process");
  try {
    if (process.platform === "win32") {
      const out = execFileSync("powershell", ["-NoProfile", "-Command", [
        `$rows = @(Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue)`,
        "$pick = $rows | Where-Object { $_.LocalAddress -eq '127.0.0.1' -or $_.LocalAddress -eq '::1' } | Select-Object -First 1",
        "if (-not $pick) { $pick = $rows | Where-Object { $_.LocalAddress -eq '0.0.0.0' -or $_.LocalAddress -eq '::' } | Select-Object -First 1 }",
        "if ($pick) { $pick.OwningProcess }",
      ].join("; ")], { encoding: "utf8", timeout: 2000 });
      return Number(out.trim()) || 0;
    }
    const readLsof = (args) => {
      try {
        return execFileSync("lsof", args, { encoding: "utf8", timeout: 2000 });
      } catch {
        return "";
      }
    };
    const loopback = readLsof(["-nP", `-iTCP@127.0.0.1:${port}`, "-sTCP:LISTEN", "-t"]).trim();
    if (loopback) return Number(loopback.split("\n")[0]) || 0;
    for (const line of readLsof(["-nP", `-iTCP:${port}`, "-sTCP:LISTEN"]).split("\n").slice(1)) {
      const parts = line.trim().split(/\s+/);
      const name = parts[parts.length - 2] || "";
      if (name === `*:${port}` || name === `127.0.0.1:${port}` || name === `[::1]:${port}` || name === `[::]:${port}`) {
        return Number(parts[1]) || 0;
      }
    }
    return 0;
  } catch {
    return 0;
  }
}

function looksLikeNext(pid) {
  const command = processCommand(pid);
  if (!command.includes("serve-local.mjs") && !/next-server/i.test(command) && !command.includes("node_modules/next") && !command.includes("node_modules\\next") && !/(?:^|[\\/\s])next(?:\.cmd|\.js)?(?:\s|$)/i.test(command)) {
    return false;
  }
  if (process.platform !== "linux") return true;
  try {
    const exe = fs.readlinkSync(`/proc/${pid}/exe`);
    return /(?:^|[\\/])node(?:\.exe)?$/i.test(exe) || /next/i.test(exe);
  } catch {
    return false;
  }
}

function trustedJarvisListener(port) {
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return false;
  const pid = listenerPid(port);
  if (!pid || !ownedProcess(pid)) return false;
  return looksLikeNext(pid);
}

module.exports = { pidPath, readPid, writePid, clearPid, readPrivate, writePrivate, clearPrivate, ownedProcess, trustedJarvisListener };
