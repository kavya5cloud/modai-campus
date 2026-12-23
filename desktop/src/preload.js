const { contextBridge, ipcRenderer } = require("electron");

// Only the app's own connect screen gets this. Pages from the server get nothing.
if (window.location.protocol === "file:") {
  contextBridge.exposeInMainWorld("modai", {
    state: () => ipcRenderer.invoke("state"),
    connect: (address) => ipcRenderer.invoke("connect", address),
  });
}
