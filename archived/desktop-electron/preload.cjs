const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("veloraDesktop", {
  platform: process.platform,
  displayServer: process.platform === "linux" && process.env.WAYLAND_DISPLAY ? "wayland" : "x11",
  listCaptureSources: () => ipcRenderer.invoke("studio:list-capture-sources"),
  setPreferredCaptureSource: (sourceId) => ipcRenderer.invoke("studio:set-preferred-capture-source", sourceId),
  openExternal: (url) => ipcRenderer.invoke("shell:open-external", url)
});
