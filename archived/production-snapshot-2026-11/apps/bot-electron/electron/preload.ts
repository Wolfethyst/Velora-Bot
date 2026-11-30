import { contextBridge, ipcRenderer } from "electron";

type DialogFilter = { name: string; extensions: string[] };

type FileDialogResult =
  | { canceled: true }
  | { canceled: false; fileName: string; filePath: string; base64: string };

const veloraDesktop = {
  platform: process.platform,
  displayServer: process.platform === "linux" && process.env.WAYLAND_DISPLAY ? "wayland" : "x11",
  listCaptureSources: () => ipcRenderer.invoke("studio:list-capture-sources") as Promise<Array<{ id: string; name: string }>>,
  setPreferredCaptureSource: (sourceId: string | null) => ipcRenderer.invoke("studio:set-preferred-capture-source", sourceId),
  openExternal: (url: string) => ipcRenderer.invoke("shell:open-external", url) as Promise<{ ok: boolean; error?: string }>,
  listAudioDevices: () =>
    ipcRenderer.invoke("audio:list-devices") as Promise<{ ok: boolean; sinks: Array<{ id: string; name: string; description: string }>; error?: string }>,
  getBetterTtsStatus: (baseUrl?: string) =>
    ipcRenderer.invoke("bettertts:status", baseUrl) as Promise<{ ok: boolean; running: boolean; healthy: boolean; pid?: number; error?: string; details?: string; availableVoices?: string[] }>,
  startBetterTts: (options: { command: string; workingDirectory?: string; baseUrl?: string }) =>
    ipcRenderer.invoke("bettertts:start", options) as Promise<{ ok: boolean; running: boolean; healthy: boolean; pid?: number; error?: string; details?: string; availableVoices?: string[] }>,
  stopBetterTts: (baseUrl?: string) =>
    ipcRenderer.invoke("bettertts:stop", baseUrl) as Promise<{ ok: boolean; running: boolean; healthy: boolean; pid?: number; error?: string; details?: string; availableVoices?: string[] }>,
  importPiperVoice: () =>
    ipcRenderer.invoke("bettertts:import-voice") as Promise<{ ok: boolean; canceled?: boolean; voiceId?: string; warning?: string; error?: string; availableVoices?: string[] }>,
  openFile: (filters?: DialogFilter[]) => ipcRenderer.invoke("dialog:open-file", filters) as Promise<FileDialogResult>,
  openBroadcasterOverlay: () =>
    ipcRenderer.invoke("overlay:open-broadcaster") as Promise<{ ok: boolean; url?: string; error?: string }>,
  closeBroadcasterOverlay: () => ipcRenderer.invoke("overlay:close") as Promise<{ ok: boolean; error?: string }>,
  openChatPopout: () => ipcRenderer.invoke("chat:open-popout") as Promise<{ ok: boolean; error?: string }>,
  openChatOverlay: () => ipcRenderer.invoke("overlay:open-chat") as Promise<{ ok: boolean; url?: string; error?: string }>,
  closeChatOverlay: () => ipcRenderer.invoke("overlay:close-chat") as Promise<{ ok: boolean; error?: string }>,
  openAuthWindow: (url: string) => ipcRenderer.invoke("auth:open-window", url) as Promise<{ ok: boolean; error?: string }>
};

contextBridge.exposeInMainWorld("veloraDesktop", veloraDesktop);
