const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("jarvisDesktop", {
  captureScreen: () => ipcRenderer.invoke("capture-screen"),
  copyText: (text) => ipcRenderer.invoke("copy-text", String(text || "")),
  onListen(callback) {
    const listener = () => callback();
    ipcRenderer.on("listen", listener);
    return () => ipcRenderer.removeListener("listen", listener);
  },
  ready: () => ipcRenderer.send("renderer-ready"),
  setOpen: (open, height) => ipcRenderer.send("notch-open", { open: Boolean(open), height: Number(height) || 0 }),
});
