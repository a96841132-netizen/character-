const { app, BrowserWindow, desktopCapturer, globalShortcut, ipcMain, screen, session } = require("electron");

const PAGE = process.env.JARVIS_URL || "http://127.0.0.1:3000";
const SHORTCUT = "Alt+Control+J";
const CLOSED = { width: 520, height: 62 };
const OPEN = { width: 620, height: 600 };

let windowRef = null;

function place(size) {
  if (!windowRef) return;
  const area = screen.getPrimaryDisplay().workArea;
  const x = Math.round(area.x + (area.width - size.width) / 2);
  const y = area.y;
  windowRef.setBounds({ x, y, width: size.width, height: size.height });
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
  window.setAlwaysOnTop(true, "screen-saver");
  window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  place(CLOSED);
  window.loadURL(`${PAGE}?notch=1`);
  window.on("closed", () => {
    if (windowRef === window) windowRef = null;
  });
}

async function captureScreen() {
  const sources = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: { width: 1280, height: 800 },
  });
  const source = sources[0];
  if (!source || source.thumbnail.isEmpty()) return "";
  let quality = 80;
  let url = jpegUrl(source.thumbnail, quality);
  while (url.length > 1_200_000 && quality > 40) {
    quality -= 15;
    url = jpegUrl(source.thumbnail, quality);
  }
  return url;
}

function jpegUrl(image, quality) {
  return `data:image/jpeg;base64,${image.toJPEG(quality).toString("base64")}`;
}

function listenFromAnywhere() {
  if (!windowRef) createWindow();
  place(OPEN);
  windowRef.show();
  windowRef.focus();
  windowRef.webContents.send("listen");
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) => {
    callback(permission === "media" || permission === "microphone" || permission === "display-capture");
  });
  ipcMain.handle("capture-screen", () => captureScreen());
  ipcMain.on("notch-open", (_event, open) => place(open ? OPEN : CLOSED));
  createWindow();
  const registered = globalShortcut.register(SHORTCUT, listenFromAnywhere);
  if (!registered) console.error(`Jarvis could not register ${SHORTCUT}.`);
});

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
});

app.on("window-all-closed", () => {
  app.quit();
});
