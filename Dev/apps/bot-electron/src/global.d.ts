interface VeloraDesktopApi {
  platform: string;
  displayServer: string;
  listCaptureSources: () => Promise<Array<{ id: string; name: string }>>;
  setPreferredCaptureSource: (sourceId: string | null) => Promise<{ ok: boolean }>;
  openExternal: (url: string) => Promise<{ ok: boolean; error?: string }>;
  listAudioDevices: () => Promise<{ ok: boolean; sinks: Array<{ id: string; name: string; description: string }>; error?: string }>;
  getBetterTtsStatus: (baseUrl?: string) => Promise<{ ok: boolean; running: boolean; healthy: boolean; pid?: number; error?: string; details?: string; availableVoices?: string[] }>;
  startBetterTts: (options: { command: string; workingDirectory?: string; baseUrl?: string }) => Promise<{ ok: boolean; running: boolean; healthy: boolean; pid?: number; error?: string; details?: string; availableVoices?: string[] }>;
  stopBetterTts: (baseUrl?: string) => Promise<{ ok: boolean; running: boolean; healthy: boolean; pid?: number; error?: string; details?: string; availableVoices?: string[] }>;
  importPiperVoice: () => Promise<{ ok: boolean; canceled?: boolean; voiceId?: string; warning?: string; error?: string; availableVoices?: string[] }>;
  openFile: (
    filters?: Array<{ name: string; extensions: string[] }>
  ) => Promise<{ canceled: true } | { canceled: false; fileName: string; filePath: string; base64: string }>;
  saveTextFile: (
    options: { fileName: string; content: string; filters?: Array<{ name: string; extensions: string[] }> }
  ) => Promise<{ canceled: true } | { canceled: false; filePath: string }>;
  openBroadcasterOverlay: () => Promise<{ ok: boolean; url?: string; error?: string }>;
  closeBroadcasterOverlay: () => Promise<{ ok: boolean; error?: string }>;
  openChatPopout: () => Promise<{ ok: boolean; error?: string }>;
  openChatOverlay: () => Promise<{ ok: boolean; url?: string; error?: string }>;
  closeChatOverlay: () => Promise<{ ok: boolean; error?: string }>;
  openAuthWindow: (url: string) => Promise<{ ok: boolean; error?: string }>;
  transcribeVoiceUpload: (payload: {
    audioBase64: string;
    mimeType?: string;
    expectCommandOnly?: boolean;
    expectWakeOnly?: boolean;
  }) => Promise<{ ok?: boolean; text?: string; command?: string; wakeWordDetected?: boolean; reason?: string; error?: string }>;
}

interface Window {
  veloraDesktop?: VeloraDesktopApi;
}

interface ImportMetaEnv {
  readonly VITE_AGENT_URL?: string;
  readonly VITE_AGENT_WS_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
