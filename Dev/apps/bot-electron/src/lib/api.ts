import type {
  ActionItem,
  ActivityEvent,
  AiConfig,
  ApiResult,
  AuthStatus,
  BotStatus,
  ChatMessage,
  EventTypeEntry,
  Giveaway,
  LogEntry,
  MediaFileEntry,
  Poll,
  RedeemItem,
  OverlayConfig,
  StreamInfo,
  TriggerMap,
  VariableItem
} from "./types";

export const API_BASE = import.meta.env.VITE_AGENT_URL || "http://127.0.0.1:4317";
const REQUEST_TIMEOUT_MS = 8000;

async function parseJson<T>(response: Response): Promise<T> {
  const text = await response.text();
  if (!text) {
    return {} as T;
  }

  try {
    return JSON.parse(text) as T;
  } catch {
    return { ok: false, error: text } as T;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const hasBody = init?.body !== undefined && init?.body !== null;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(`${API_BASE}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        ...(hasBody ? { "content-type": "application/json" } : {}),
        ...(init?.headers || {})
      }
    });

    const payload = await parseJson<T & { error?: string }>(response);

    if (!response.ok) {
      throw new Error(payload?.error || `Request failed: ${response.status}`);
    }

    return payload as T;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error(`The local agent did not respond within ${REQUEST_TIMEOUT_MS / 1000}s.`);
    }
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
}

export const api = {
  getAuthStatus: () => request<AuthStatus>("/auth/status"),
  getAuthUrl: () => request<{ url: string }>("/auth/url"),
  getChatHistory: () => request<{ ok?: boolean; channelId?: string; messages: ChatMessage[] }>("/chat/history"),
  sendChatMessage: (message: string, channelId?: string) =>
    request<ApiResult<Record<string, unknown>>>("/chat/send", {
      method: "POST",
      body: JSON.stringify({ message, channelId })
    }),
  clearChat: (channelId?: string) =>
    request<ApiResult<Record<string, unknown>>>("/chat/clear", {
      method: "POST",
      body: JSON.stringify(channelId ? { channelId } : {})
    }),
  moderateChat: (payload: Record<string, unknown>) =>
    request<ApiResult<Record<string, unknown>>>("/chat/moderate", {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  getActions: () => request<ActionItem[]>("/actions"),
  createAction: (payload: Partial<ActionItem>) =>
    request<{ id: string }>("/actions", { method: "POST", body: JSON.stringify(payload) }),
  updateAction: (id: string, payload: Partial<ActionItem>) =>
    request<ApiResult<Record<string, unknown>>>(`/actions/${id}`, { method: "PUT", body: JSON.stringify(payload) }),
  getAction: (id: string) => request<ActionItem>(`/actions/${id}`),
  deleteAction: (id: string) => request<ApiResult<Record<string, unknown>>>(`/actions/${id}`, { method: "DELETE" }),
  testAction: (id: string, payload?: Record<string, unknown>) =>
    request<ApiResult<Record<string, unknown>>>(`/actions/${id}/test`, {
      method: "POST",
      body: JSON.stringify(payload || {})
    }),
  getTriggerMaps: () => request<TriggerMap[]>("/trigger-maps"),
  createTriggerMap: (payload: Partial<TriggerMap>) =>
    request<{ id: string }>("/trigger-maps", { method: "POST", body: JSON.stringify(payload) }),
  updateTriggerMap: (id: string, payload: Partial<TriggerMap>) =>
    request<ApiResult<Record<string, unknown>>>(`/trigger-maps/${id}`, { method: "PUT", body: JSON.stringify(payload) }),
  deleteTriggerMap: (id: string) => request<ApiResult<Record<string, unknown>>>(`/trigger-maps/${id}`, { method: "DELETE" }),
  getVariables: async () => {
    const response = await request<{ ok: boolean; variables: VariableItem[] }>("/variables");
    return response.variables || [];
  },
  exportBackup: () => request<Record<string, unknown>>("/backup/export"),
  importBackup: (mode: "merge" | "replace", backup: Record<string, unknown>) =>
    request<{ ok?: boolean; imported?: { mode?: string; actions?: number; variables?: number; aiConfig?: boolean } }>("/backup/import", {
      method: "POST",
      body: JSON.stringify({ mode, backup })
    }),
  createVariable: (payload: Partial<VariableItem>) =>
    request<{ ok: boolean; id: string }>("/variables", { method: "POST", body: JSON.stringify(payload) }),
  updateVariable: (id: string, payload: Partial<VariableItem>) =>
    request<ApiResult<Record<string, unknown>>>(`/variables/${id}`, { method: "PUT", body: JSON.stringify(payload) }),
  deleteVariable: (id: string) => request<ApiResult<Record<string, unknown>>>(`/variables/${id}`, { method: "DELETE" }),
  getAiConfig: async () => {
    const response = await request<{ ok: boolean; config: AiConfig }>("/ai-config");
    return response.config || {};
  },
  getAudioDevices: () => request<{ ok?: boolean; sinks?: Array<{ id: string; name: string; description?: string }> }>("/audio/devices"),
  updateAiConfig: (payload: Partial<AiConfig>) =>
    request<ApiResult<{ config?: AiConfig }>>("/ai-config", { method: "PUT", body: JSON.stringify(payload) }),
  getOverlayConfig: async () => {
    const response = await request<{ ok: boolean; config: OverlayConfig }>("/overlay/config");
    return response.config || {};
  },
  updateOverlayConfig: (payload: Partial<OverlayConfig>) =>
    request<ApiResult<{ config?: OverlayConfig }>>("/overlay/config", { method: "PUT", body: JSON.stringify(payload) }),
  refreshOverlay: () =>
    request<ApiResult<Record<string, unknown>>>("/overlay/refresh", { method: "POST", body: JSON.stringify({}) }),
  sendOverlayTest: (type: string, payload: Record<string, unknown>) =>
    request<ApiResult<Record<string, unknown>>>("/overlay/test", {
      method: "POST",
      body: JSON.stringify({ type, payload })
    }),
  getMediaList: () => request<{ files: MediaFileEntry[] }>("/assets/media"),
  getSoundList: () => request<{ files: MediaFileEntry[] }>("/assets/sounds"),
  deleteMedia: (filename: string) => request<ApiResult<Record<string, unknown>>>(`/assets/media/${encodeURIComponent(filename)}`, { method: "DELETE" }),
  deleteSound: (filename: string) => request<ApiResult<Record<string, unknown>>>(`/assets/sounds/${encodeURIComponent(filename)}`, { method: "DELETE" }),
  renameMedia: (kind: "media" | "sound", oldName: string, newName: string) => {
    const endpoint = kind === "media" ? "/assets/media/rename" : "/assets/sounds/rename";
    return request<ApiResult<Record<string, unknown>>>(endpoint, {
      method: "POST",
      body: JSON.stringify({ oldName, newName })
    });
  },
  uploadMedia: (fileName: string, base64Data: string) =>
    request<ApiResult<Record<string, unknown>>>("/assets/media", {
      method: "POST",
      body: JSON.stringify({ fileName, contentType: "application/octet-stream", dataBase64: base64Data })
    }),
  uploadSound: (fileName: string, base64Data: string) =>
    request<ApiResult<Record<string, unknown>>>("/assets/sounds", {
      method: "POST",
      body: JSON.stringify({ fileName, dataBase64: base64Data })
    }),
  getLogs: () => request<{ ok?: boolean; logs?: LogEntry[] }>("/logs"),
  getRecentActivity: () => request<{ ok?: boolean; items?: Array<Record<string, unknown>> }>("/activity/recent"),
  getStats: () => request<Record<string, unknown>>("/debug/stats"),
  getEventsTypes: async () => {
    const response = await request<{ ok: boolean; events: EventTypeEntry[] }>("/events/types");
    return response.events || [];
  },
  fireEventTest: (payload: Record<string, unknown>) =>
    request<ApiResult<Record<string, unknown>>>("/events/test", { method: "POST", body: JSON.stringify(payload) }),
  getStreamInfo: async () => {
    const response = await request<{ ok?: boolean; info?: StreamInfo }>("/stream/info");
    return response.info || {};
  },
  updateStreamInfo: (payload: Partial<StreamInfo>) =>
    request<ApiResult<{ info?: StreamInfo }>>("/stream/info", { method: "PUT", body: JSON.stringify(payload) }),
  getRedeems: () => request<{ ok?: boolean; currencyName?: string; redeems?: RedeemItem[] }>("/velora/redeems"),
  getChatSettings: () => request<{ ok?: boolean; settings?: Record<string, unknown> }>("/chat/settings"),
  getBotStatus: () => request<BotStatus>("/bot/status"),
  getTtsEngines: () => request<{ ok?: boolean; engines?: Array<{ id: string; name: string; available: boolean }> }>("/tts/engines"),
  ttsSpeak: (text: string) =>
    request<{ ok?: boolean; audioPath?: string; error?: string }>("/tts/speak", {
      method: "POST",
      body: JSON.stringify({ text })
    }),
  transcribeVoice: (durationSec = 4, options?: { expectCommandOnly?: boolean; expectWakeOnly?: boolean }) =>
    request<{ ok?: boolean; text?: string; command?: string; wakeWordDetected?: boolean; reason?: string; error?: string }>("/voice/transcribe", {
      method: "POST",
      body: JSON.stringify({
        durationSec,
        ...(options?.expectCommandOnly ? { expectCommandOnly: true } : {}),
        ...(options?.expectWakeOnly ? { expectWakeOnly: true } : {})
      })
    }),
  getActivePoll: () => request<{ ok?: boolean; poll?: Poll }>("/velora/polls/active"),
  createPoll: (question: string, options: string[], durationSec?: number, multiple?: boolean) =>
    request<{ ok?: boolean; poll?: Poll }>("/velora/polls", {
      method: "POST",
      body: JSON.stringify({ question, options, durationSec, multiple })
    }),
  votePoll: (pollId: string, optionIds: string[]) =>
    request<{ ok?: boolean }>("/velora/polls/vote", {
      method: "POST",
      body: JSON.stringify({ pollId, optionIds })
    }),
  getActiveGiveaway: () => request<{ ok?: boolean; giveaway?: Giveaway }>("/velora/giveaways/active"),
  createGiveaway: (prize: string, durationSec?: number, autoDraw?: boolean) =>
    request<{ ok?: boolean; giveaway?: Giveaway }>("/velora/giveaways", {
      method: "POST",
      body: JSON.stringify({ prize, durationSec, autoDraw })
    }),
  joinGiveaway: (giveawayId: string) =>
    request<{ ok?: boolean }>("/velora/giveaways/join", {
      method: "POST",
      body: JSON.stringify({ giveawayId })
    }),
  getBrandProfile: () =>
    request<{ ok: boolean; username?: string; avatarUrl?: string | null; accentColor?: string | null }>("/velora/profile"),
    getActivityFeed: async () => {
    const response = await request<{ ok?: boolean; items?: Array<Record<string, unknown>> }>("/activity/recent");
    const events: ActivityEvent[] = (response.items || []).map((item, index) => {
      const id = typeof item.id === "string" ? item.id : `activity-${index}-${Date.now()}`;
      const type = typeof item.eventType === "string" ? item.eventType : "activity";
      const message = typeof item.message === "string" ? item.message : "";
      const username = typeof item.user === "string" ? item.user : undefined;
      const timestamp = typeof item.timestamp === "string" ? item.timestamp : new Date().toISOString();
      return {
        id,
        type,
        message,
        ...(username ? { username } : {}),
        timestamp
      };
    });
    return { ok: response.ok, events };
  }
};

export type ApiClient = typeof api;