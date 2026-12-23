const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("jarvisDesktop", {
  captureScreen: () => ipcRenderer.invoke("capture-screen"),
  onListen(callback) {
    const listener = () => callback();
    ipcRenderer.on("listen", listener);
    return () => ipcRenderer.removeListener("listen", listener);
  },
  setOpen: (open) => ipcRenderer.send("notch-open", Boolean(open)),
});
