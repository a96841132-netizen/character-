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
  const uid = currentUid();
  if (uid === null || process.platform !== "linux") return true;
  try {
    return fs.statSync(`/proc/${pid}`).uid === uid;
  } catch {
    return false;
  }
}

module.exports = { pidPath, readPid, writePid, clearPid, readPrivate, writePrivate, clearPrivate, ownedProcess };
