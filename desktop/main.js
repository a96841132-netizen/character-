const { app, BrowserWindow, clipboard, desktopCapturer, globalShortcut, ipcMain, screen, session, shell } = require("electron");
const { pidPath, writePid, clearPid, trustedJarvisListener } = require("./state.js");

const ELECTRON_PID_PATH = pidPath("electron.pid");

let PAGE = "";
try {
  PAGE = localPage(process.env.JARVIS_URL || "http://127.0.0.1:3000");
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  app.exit(1);
  process.exit(1);
}
const PAGE_ORIGIN = new URL(PAGE).origin;
const SHORTCUT = "Alt+Control+J";
const CLOSED = { width: 620, height: 600 };
const OPEN = { width: 620, height: 600 };

let windowRef = null;
let rendererReady = false;
let pendingListen = false;
let hitCheck = 0;

function localPage(value) {
  const url = new URL(value);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.username || url.password) {
    throw new Error("Jarvis only loads from http://127.0.0.1.");
  }
  const port = Number(url.port || 80);
  if (!trustedJarvisListener(port)) {
    throw new Error("Jarvis only loads from its own local server.");
  }
  return url.origin;
}

function sameOrigin(value) {
  try {
    return new URL(value).origin === PAGE_ORIGIN;
  } catch {
    return false;
  }
}

function fromJarvis(event) {
  if (!windowRef || event.sender !== windowRef.webContents) return false;
  const raw = event.senderFrame?.url || event.sender.getURL();
  return sameOrigin(raw);
}

function place(size) {
  if (!windowRef) return;
  const area = screen.getPrimaryDisplay().workArea;
  const x = Math.round(area.x + (area.width - size.width) / 2);
  const y = area.y;
  windowRef.setBounds({ x, y, width: size.width, height: size.height });
  if (typeof windowRef.setShape === "function") {
    windowRef.setShape([{ x: 0, y: 0, width: size.width, height: size.height }]);
  }
}

function createWindow() {
  const window = new BrowserWindow({
    width: CLOSED.width,
    height: CLOSED.height,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    title: "Jarvis",
    backgroundColor: "#00000000",
    webPreferences: {
      preload: require("node:path").join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  windowRef = window;
  rendererReady = false;
  window.setAlwaysOnTop(true, "screen-saver");
  window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  window.setIgnoreMouseEvents(true, { forward: true });
  place(CLOSED);
  window.loadURL(`${PAGE}/?notch=1`);
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, url) => {
    if (sameOrigin(url)) return;
    event.preventDefault();
    if (url.startsWith("mailto:") && url.length <= 1800) shell.openExternal(url);
  });
  window.webContents.on("will-redirect", (event, url) => {
    if (!sameOrigin(url)) event.preventDefault();
  });
  window.webContents.on("did-start-loading", () => {
    rendererReady = false;
  });
  window.on("closed", () => {
    if (windowRef === window) {
      windowRef = null;
      rendererReady = false;
    }
  });
}

function sendListen() {
  if (!windowRef) return;
  if (!rendererReady) {
    pendingListen = true;
    return;
  }
  pendingListen = false;
  windowRef.webContents.send("listen");
}

function primarySource(sources, display) {
  const id = String(display.id);
  return sources.find((source) => String(source.display_id) === id) || sources[0];
}

async function captureScreen() {
  const target = windowRef;
  const bounds = target && !target.isDestroyed() ? target.getBounds() : null;
  hitCheck += 1;
  if (target && !target.isDestroyed()) target.hide();
  await new Promise((resolve) => setTimeout(resolve, 80));
  try {
    const display = screen.getPrimaryDisplay();
    const scale = Math.min(1, 1280 / Math.max(display.size.width, 1));
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: {
        width: Math.max(1, Math.round(display.size.width * scale)),
        height: Math.max(1, Math.round(display.size.height * scale)),
      },
    });
    const source = primarySource(sources, display);
    if (!source || source.thumbnail.isEmpty()) return "";
    let quality = 80;
    let url = jpegUrl(source.thumbnail, quality);
    while (url.length > 1_200_000 && quality > 40) {
      quality -= 15;
      url = jpegUrl(source.thumbnail, quality);
    }
    return url;
  } finally {
    if (target && !target.isDestroyed()) {
      if (bounds) target.setBounds(bounds);
      target.showInactive();
      target.setAlwaysOnTop(true, "screen-saver");
      target.setIgnoreMouseEvents(true, { forward: true });
    }
  }
}

function jpegUrl(image, quality) {
  return `data:image/jpeg;base64,${image.toJPEG(quality).toString("base64")}`;
}

function listenFromAnywhere() {
  if (!windowRef) createWindow();
  place(OPEN);
  windowRef.show();
  windowRef.focus();
  sendListen();
}

function allowedPermission(permission) {
  return permission === "media" || permission === "microphone" || permission === "display-capture" || permission === "clipboard-sanitized-write";
}

const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) app.exit(2);
else {
  writePid(ELECTRON_PID_PATH, process.pid);
  app.on("will-quit", () => {
    clearPid(ELECTRON_PID_PATH, process.pid);
  });
}

app.on("second-instance", () => {
  if (!windowRef || windowRef.isDestroyed()) return;
  windowRef.show();
  windowRef.focus();
});

app.whenReady().then(() => {
  if (!singleInstance) return;
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback, details) => {
    callback(allowedPermission(permission) && sameOrigin(details?.requestingUrl || ""));
  });
  session.defaultSession.setPermissionCheckHandler((_contents, permission, requestingOrigin) => (
    allowedPermission(permission) && sameOrigin(requestingOrigin)
  ));
  ipcMain.handle("capture-screen", (event) => {
    if (!fromJarvis(event)) return "";
    return captureScreen();
  });
  ipcMain.handle("copy-text", (event, text) => {
    if (!fromJarvis(event)) return false;
    const value = String(text || "");
    if (value.length > 20000) return false;
    clipboard.writeText(value);
    return true;
  });
  ipcMain.on("renderer-ready", (event) => {
    if (!fromJarvis(event)) return;
    rendererReady = true;
    if (pendingListen) sendListen();
  });
  ipcMain.on("notch-open", (event, payload) => {
    if (!fromJarvis(event)) return;
    const open = Boolean(payload && typeof payload === "object" ? payload.open : payload);
    const measured = payload && typeof payload === "object" ? Number(payload.height) : NaN;
    if (!open) {
      place(CLOSED);
      return;
    }
    const height = Number.isFinite(measured) && measured > 0
      ? Math.max(CLOSED.height, Math.min(OPEN.height, Math.ceil(measured)))
      : OPEN.height;
    place({ width: OPEN.width, height });
  });
  createWindow();
  setInterval(followCursor, 40);
  const registered = globalShortcut.register(SHORTCUT, listenFromAnywhere);
  if (!registered) console.error(`Jarvis could not register ${SHORTCUT}.`);
});

function followCursor() {
  const target = windowRef;
  if (!target || target.isDestroyed() || !target.isVisible()) {
    hitCheck += 1;
    return;
  }
  const point = screen.getCursorScreenPoint();
  const bounds = target.getBounds();
  const x = point.x - bounds.x;
  const y = point.y - bounds.y;
  if (x < 0 || y < 0 || x >= bounds.width || y >= bounds.height) {
    hitCheck += 1;
    target.setIgnoreMouseEvents(true, { forward: true });
    return;
  }
  const ticket = ++hitCheck;
  target.webContents.executeJavaScript(
    `(() => { const el = document.elementFromPoint(${Math.round(x)}, ${Math.round(y)}); return Boolean(el && el.closest(".notch-pill, .notch-body")); })()`,
  ).then((hit) => {
    if (ticket !== hitCheck || windowRef !== target || target.isDestroyed()) return;
    target.setIgnoreMouseEvents(!hit, { forward: true });
  }).catch(() => {});
}

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
});

app.on("window-all-closed", () => {
  app.quit();
});
