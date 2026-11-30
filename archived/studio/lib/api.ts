// streamer.bot-style types
export type SubActionType = "chat.send" | "sound.play" | "webhook.post" | "obs.control" | "csharp.exec" | "variable.set" | "variable.increment" | "ai.reply" | "clip.create" | "chat.moderate" | "stream.update";
export type EventType = "chat.message" | "voice.command" | "channel.follow" | "channel.subscribe" | "channel.redeem";

export type TriggerOperator =
  | "contains"
  | "equals"
  | "not_equals"
  | "starts_with"
  | "ends_with"
  | "regex"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "exists";

export type TriggerCondition = {
  field: string;
  operator: TriggerOperator;
  value?: string;
  caseSensitive?: boolean;
};

export type SubAction = {
  id: string;
  type: SubActionType;
  config: Record<string, unknown>;
  order: number;
  enabled: boolean;
};

export type Action = {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  cooldownSec: number;
  subActions: SubAction[];
  triggers: TriggerMap[];
  createdAt: string;
  updatedAt: string;
};

export type TriggerMap = {
  id: string;
  actionId: string;
  actionName: string;
  eventType: EventType;
  condition?: TriggerCondition | Record<string, unknown>;
  enabled: boolean;
  createdAt: string;
};

export type ActionInput = {
  name: string;
  description?: string;
  subActions: Array<{ type: SubActionType; config: Record<string, unknown> }>;
  cooldownSec: number;
  enabled: boolean;
};

export type TriggerMapInput = {
  actionId: string;
  eventType: EventType;
  condition?: TriggerCondition | Record<string, unknown>;
  enabled: boolean;
};

export type VariableScope = "global" | "session";

export type VariableEntry = {
  id: string;
  name: string;
  value: string;
  scope: VariableScope;
  createdAt: string;
  updatedAt: string;
};

export type BackupMode = "merge" | "replace";

export type BackupVariable = {
  name: string;
  value: string;
  scope: VariableScope;
};

export type BackupAction = {
  name: string;
  description?: string;
  enabled: boolean;
  cooldownSec: number;
  subActions: Array<{ type: SubActionType; config: Record<string, unknown>; enabled?: boolean }>;
  triggers: Array<{ eventType: EventType; condition?: TriggerCondition | Record<string, unknown>; enabled?: boolean }>;
};

export type BackupPackage = {
  kind: "velora-bot-studio-backup";
  version: 1;
  exportedAt: string;
  data: {
    aiConfig: AiConfig;
    actions: BackupAction[];
    variables: BackupVariable[];
  };
};

// Legacy types for backward compatibility
export type AgentTrigger = {
  id: string;
  name: string;
  enabled: boolean;
  cooldownSec: number;
  eventType: EventType;
  containsText?: string;
  actionType: SubActionType;
  actionData: Record<string, unknown>;
  createdAt: string;
};

export type TriggerInput = {
  name: string;
  eventType: EventType;
  containsText?: string;
  actionType: SubActionType;
  actionData: Record<string, unknown>;
  cooldownSec: number;
  enabled: boolean;
};

const baseUrl = import.meta.env.VITE_AGENT_URL ?? "http://localhost:4317";

// ============================================
// HEALTH & AUTH
// ============================================

export async function getAgentHealth(): Promise<{ ok: boolean; service: string }> {
  try {
    const res = await fetch(`${baseUrl}/health`, { cache: "no-store" });
    if (!res.ok) {
      return { ok: false, service: "agent" };
    }
    return (await res.json()) as { ok: boolean; service: string };
  } catch {
    return { ok: false, service: "agent" };
  }
}

export type AuthStatus = { connected: boolean; expiresAt: number | null; scope?: string | null; configured?: boolean; channelUsername?: string | null };

export type AuthConfig = {
  clientId: string;
  clientSecretConfigured: boolean;
  redirectUri: string;
  authorizeUrl: string;
  tokenUrl: string;
  revokeUrl: string;
  scopes: string;
};

export async function getAuthStatus(): Promise<AuthStatus> {
  try {
    const res = await fetch(`${baseUrl}/auth/status`, { cache: "no-store" });
    if (!res.ok) return { connected: false, expiresAt: null, configured: false };
    const json = (await res.json()) as AuthStatus;
    return json;
  } catch {
    return { connected: false, expiresAt: null, configured: false };
  }
}

export async function getAuthUrl(): Promise<string | null> {
  try {
    const res = await fetch(`${baseUrl}/auth/url`, { cache: "no-store" });
    if (!res.ok) return null;
    const json = (await res.json()) as { url: string | null };
    return json.url;
  } catch {
    return null;
  }
}

export async function getAuthConfig(): Promise<AuthConfig | null> {
  try {
    const res = await fetch(`${baseUrl}/auth/config`, { cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as AuthConfig;
  } catch {
    return null;
  }
}

export async function updateAuthConfig(input: {
  clientId?: string;
  clientSecret?: string;
  redirectUri?: string;
  authorizeUrl?: string;
  tokenUrl?: string;
  revokeUrl?: string;
  scopes?: string;
}): Promise<void> {
  const res = await fetch(`${baseUrl}/auth/config`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
    cache: "no-store"
  });

  if (!res.ok) throw new Error("Failed to update auth config");
}

export async function refreshAuthToken(): Promise<void> {
  const res = await fetch(`${baseUrl}/auth/refresh`, {
    method: "POST",
    cache: "no-store"
  });

  if (!res.ok) throw new Error("Failed to refresh token");
}

export async function revokeAuthToken(): Promise<void> {
  const res = await fetch(`${baseUrl}/auth/revoke`, {
    method: "POST",
    cache: "no-store"
  });

  if (!res.ok) throw new Error("Failed to revoke token");
}

export type BotIdentity = {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  source?: string;
};

export type BotStatus = {
  ok: boolean;
  current: {
    connected: boolean;
    bot: BotIdentity | null;
    connection?: {
      connectedAt?: string;
      messageCount?: number;
      lastUsedAt?: string | null;
    };
  };
  available: {
    success: boolean;
    bots: BotIdentity[];
  };
};

export type ChatMessage = {
  id?: string;
  userId?: string;
  username?: string;
  displayName?: string;
  message?: string;
  channelId?: string;
  platform?: string;
  source?: string;
  timestamp?: string;
  isBot?: boolean;
  isBotMessage?: boolean;
  isVeloraBotStudio?: boolean;
  botAppName?: string;
  userRoles?: string[];
  badges?: string[];
};

export type ChatHistoryResult = {
  ok: boolean;
  channelId: string | null;
  messages: ChatMessage[];
  error?: string;
};

export type ChatSendResult = {
  ok: boolean;
  channelId: string;
  transport: string | null;
};

export type StreamInfo = {
  title: string;
  categoryName: string;
  categorySlug: string;
  isLive: boolean;
  viewerCount: number;
  startedAt: string | null;
};

export type StreamCategory = {
  slug: string;
  name: string;
  imageUrl?: string;
};

async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const payload = (await response.json()) as { error?: string; message?: string };
    return payload.error || payload.message || fallback;
  } catch {
    return fallback;
  }
}

export async function getBotStatus(): Promise<BotStatus | null> {
  try {
    const res = await fetch(`${baseUrl}/bot/status`, { cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as BotStatus;
  } catch {
    return null;
  }
}

export async function selectBot(botId: string): Promise<void> {
  const res = await fetch(`${baseUrl}/bot/select`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ botId }),
    cache: "no-store"
  });

  if (!res.ok) {
    const details = await res.text();
    throw new Error(`Failed to attach bot: ${details}`);
  }
}

export async function createBot(botName: string): Promise<void> {
  const res = await fetch(`${baseUrl}/bot/create`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ botName }),
    cache: "no-store"
  });

  if (!res.ok) {
    const details = await res.text();
    throw new Error(`Failed to create bot: ${details}`);
  }
}

export async function deleteBot(botId: string): Promise<void> {
  const res = await fetch(`${baseUrl}/bot/${encodeURIComponent(botId)}`, {
    method: "DELETE",
    cache: "no-store"
  });

  if (!res.ok) {
    const details = await res.text();
    throw new Error(`Failed to delete bot: ${details}`);
  }
}

export async function setCustomBotName(botName: string): Promise<void> {
  const res = await fetch(`${baseUrl}/bot/customize`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ botName }),
    cache: "no-store"
  });

  if (!res.ok) {
    const details = await res.text();
    throw new Error(`Failed to set custom bot name: ${details}`);
  }
}

export async function clearCustomBotName(): Promise<void> {
  const res = await fetch(`${baseUrl}/bot/customize`, {
    method: "DELETE",
    cache: "no-store"
  });

  if (!res.ok) {
    const details = await res.text();
    throw new Error(`Failed to clear custom bot name: ${details}`);
  }
}

export async function getChatHistory(limit = 40): Promise<ChatHistoryResult> {
  try {
    const res = await fetch(`${baseUrl}/chat/history?limit=${limit}`, { cache: "no-store" });
    if (!res.ok) {
      return {
        ok: false,
        channelId: null,
        messages: [],
        error: await readErrorMessage(res, "Failed to load chat history")
      };
    }

    const payload = (await res.json()) as ChatHistoryResult;
    return {
      ok: payload.ok,
      channelId: payload.channelId,
      messages: payload.messages || []
    };
  } catch {
    return {
      ok: false,
      channelId: null,
      messages: [],
      error: "Failed to load chat history"
    };
  }
}

export async function sendChatMessageRequest(input: { message: string; channelId?: string }): Promise<ChatSendResult> {
  const res = await fetch(`${baseUrl}/chat/send`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
    cache: "no-store"
  });

  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "Failed to send chat message"));
  }

  return (await res.json()) as ChatSendResult;
}

export type ModerationAction = "ban" | "timeout" | "unban" | "delete" | "pin" | "unpin" | "mod" | "unmod" | "purge";

export type BadgeCatalogEntry = {
  id: string;
  slug: string;
  name: string;
  description?: string | null;
  category?: string;
  staticAssetUrl: string;
  animatedAssetUrl?: string | null;
};

export async function moderateUser(input: {
  action: ModerationAction;
  username?: string;
  messageId?: string;
  durationSec?: number;
  reason?: string;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${baseUrl}/chat/moderate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
      cache: "no-store"
    });
    if (!res.ok) {
      return { ok: false, error: await readErrorMessage(res, "Moderation failed") };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: "Moderation request failed" };
  }
}

export async function clearChat(): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${baseUrl}/chat/clear`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
      cache: "no-store"
    });
    if (!res.ok) {
      return { ok: false, error: await readErrorMessage(res, "Clear chat failed") };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: "Clear chat request failed" };
  }
}

export async function getBadgeCatalog(): Promise<BadgeCatalogEntry[]> {
  try {
    const res = await fetch(`${baseUrl}/badges/catalog`, { cache: "no-store" });
    if (!res.ok) return [];
    const payload = (await res.json()) as { badges?: BadgeCatalogEntry[] };
    return payload.badges ?? [];
  } catch {
    return [];
  }
}

// ============================================
// CHAT SETTINGS
// ============================================

export type ChatSettings = {
  slowMode?: boolean;
  slowModeInterval?: number;
  followerOnly?: boolean;
  followerOnlyMinAge?: number;
  subscriberOnly?: boolean;
  emoteOnly?: boolean;
  allowLinks?: boolean;
  [key: string]: unknown;
};

export async function getChatSettings(): Promise<ChatSettings | null> {
  try {
    const res = await fetch(`${baseUrl}/chat/settings`, { cache: "no-store" });
    if (!res.ok) return null;
    const payload = (await res.json()) as { ok: boolean; settings: ChatSettings };
    return payload.settings;
  } catch {
    return null;
  }
}

export async function updateChatSettings(settings: Partial<ChatSettings>): Promise<ChatSettings | null> {
  try {
    const res = await fetch(`${baseUrl}/chat/settings`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(settings),
      cache: "no-store"
    });
    if (!res.ok) return null;
    const payload = (await res.json()) as { ok: boolean; settings: ChatSettings };
    return payload.settings;
  } catch {
    return null;
  }
}

// ============================================
// POLLS
// ============================================

export type PollOption = {
  id?: string;
  label: string;
  votes?: number;
};

export type Poll = {
  id: string;
  question: string;
  options: PollOption[];
  durationSeconds?: number;
  allowMultiple?: boolean;
  totalVotes?: number;
  status?: string;
  createdAt?: string;
  endsAt?: string;
};

export type CreatePollInput = {
  question: string;
  options: string[];
  durationSeconds?: number;
  allowMultiple?: boolean;
};

export async function getActivePoll(): Promise<Poll | null> {
  try {
    const res = await fetch(`${baseUrl}/polls/active`, { cache: "no-store" });
    if (!res.ok) return null;
    const payload = (await res.json()) as { ok: boolean; poll: Poll | null };
    return payload.poll;
  } catch {
    return null;
  }
}

export async function createPoll(input: CreatePollInput): Promise<Poll | null> {
  try {
    const res = await fetch(`${baseUrl}/polls`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
      cache: "no-store"
    });
    if (!res.ok) return null;
    const payload = (await res.json()) as { ok: boolean; poll: Poll };
    return payload.poll;
  } catch {
    return null;
  }
}

export async function endPoll(pollId: string): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl}/polls/${encodeURIComponent(pollId)}/end`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
      cache: "no-store"
    });
    return res.ok;
  } catch {
    return false;
  }
}

// ============================================
// GIVEAWAYS
// ============================================

export type Giveaway = {
  id: string;
  title: string;
  description?: string;
  eligibility?: "all" | "followers" | "subscribers";
  entryMode?: "button" | "hashtag";
  hashtag?: string;
  winnerCount?: number;
  durationSeconds?: number;
  autoDraw?: boolean;
  status?: string;
  entrantCount?: number;
  winners?: string[];
  createdAt?: string;
  endsAt?: string;
};

export type CreateGiveawayInput = {
  title: string;
  description?: string;
  eligibility?: "all" | "followers" | "subscribers";
  entryMode?: "button" | "hashtag";
  hashtag?: string;
  winnerCount?: number;
  durationSeconds?: number;
  autoDraw?: boolean;
};

export async function getActiveGiveaway(): Promise<Giveaway | null> {
  try {
    const res = await fetch(`${baseUrl}/giveaways/active`, { cache: "no-store" });
    if (!res.ok) return null;
    const payload = (await res.json()) as { ok: boolean; giveaway: Giveaway | null };
    return payload.giveaway;
  } catch {
    return null;
  }
}

export async function createGiveaway(input: CreateGiveawayInput): Promise<Giveaway | null> {
  try {
    const res = await fetch(`${baseUrl}/giveaways`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
      cache: "no-store"
    });
    if (!res.ok) return null;
    const payload = (await res.json()) as { ok: boolean; giveaway: Giveaway };
    return payload.giveaway;
  } catch {
    return null;
  }
}

export async function endGiveaway(giveawayId: string): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl}/giveaways/${encodeURIComponent(giveawayId)}/end`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
      cache: "no-store"
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function getStreamInfo(): Promise<StreamInfo | null> {
  try {
    const res = await fetch(`${baseUrl}/stream/info`, { cache: "no-store" });
    if (!res.ok) {
      return null;
    }

    const payload = (await res.json()) as { ok: boolean; info: StreamInfo };
    return payload.info;
  } catch {
    return null;
  }
}

export async function updateStreamInfo(input: { title?: string; categorySlug?: string }): Promise<StreamInfo> {
  const res = await fetch(`${baseUrl}/stream/info`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
    cache: "no-store"
  });

  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "Failed to update stream info"));
  }

  const payload = (await res.json()) as { ok: boolean; info: StreamInfo };
  return payload.info;
}

export async function getStreamCategories(): Promise<StreamCategory[]> {
  try {
    const res = await fetch(`${baseUrl}/stream/categories`, { cache: "no-store" });
    if (!res.ok) {
      return [];
    }

    const payload = (await res.json()) as { ok: boolean; categories: StreamCategory[] };
    return payload.categories || [];
  } catch {
    return [];
  }
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  let binary = "";
  const bytes = new Uint8Array(buffer);
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

export async function uploadBotAvatar(file: File, botId?: string): Promise<void> {
  const dataBase64 = arrayBufferToBase64(await file.arrayBuffer());
  const res = await fetch(`${baseUrl}/bot/avatar`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ...(botId ? { botId } : {}),
      fileName: file.name,
      contentType: file.type || "application/octet-stream",
      dataBase64
    }),
    cache: "no-store"
  });

  if (!res.ok) {
    const details = await res.text();
    throw new Error(`Failed to upload avatar: ${details}`);
  }
}

export async function uploadSoundAsset(file: File): Promise<{ path: string; fileName: string; bytes: number }> {
  const dataBase64 = arrayBufferToBase64(await file.arrayBuffer());
  const res = await fetch(`${baseUrl}/assets/sounds`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      fileName: file.name,
      contentType: file.type || "application/octet-stream",
      dataBase64
    }),
    cache: "no-store"
  });

  if (!res.ok) {
    const details = await res.text();
    throw new Error(`Failed to upload sound: ${details}`);
  }

  const payload = (await res.json()) as { ok: boolean; path: string; fileName: string; bytes: number };
  return { path: payload.path, fileName: payload.fileName, bytes: payload.bytes };
}

// ============================================
// AI CONFIGURATION
// ============================================

export type AiProvider = "openai" | "anthropic" | "ollama" | "custom";

export type AiConfig = {
  enabled: boolean;
  provider: AiProvider;
  apiKey: string;
  baseUrl?: string;
  model: string;
  systemPrompt?: string;
  maxTokens?: number;
  temperature?: number;
  wakeWordEnabled?: boolean;
  wakeWords?: string[];
  voiceWakeWords?: string[];
  wakeReplyPrefix?: string;
  wakeContextWindowSec?: number;
  wakeMaxContextMessages?: number;
  wakeCooldownSec?: number;
  wakeResponseMaxChars?: number;
  wakeBroadcasterPersonaEnabled?: boolean;
  wakeBroadcasterInstruction?: string;
  wakeViewerInstruction?: string;
  wakeTrainerEnabled?: boolean;
  wakeTrainerExamples?: Array<{ input: string; idealReply: string }>;
  wakeVoiceEnabled?: boolean;
  wakeVoiceName?: string;
  wakeVoiceRate?: number;
  wakeVoicePitch?: number;
  aiActionRoutingEnabled?: boolean;
  aiActionRoutingMinConfidence?: number;
  aiActionRoutingAllowVoice?: boolean;
  aiActionRoutingAllowChat?: boolean;
  aiToolsEnabled?: boolean;
  voiceWakeWordAliases?: Record<string, string>;
};

export type StudioProtocol = "rtmp" | "srt" | "whip";

export type StudioSourceType = "game" | "window" | "display" | "camera" | "image" | "text" | "browser" | "audio";

export type StudioSource = {
  id: string;
  name: string;
  type: StudioSourceType;
  enabled: boolean;
  captureSourceId?: string;
  settings?: Record<string, unknown>;
};

export type SceneItemTransform = {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  visible: boolean;
  locked: boolean;
  crop: { top: number; right: number; bottom: number; left: number };
};

export type SceneItem = {
  sourceId: string;
  transform: SceneItemTransform;
};

export type StudioScene = {
  id: string;
  name: string;
  items: SceneItem[];
};

export type StudioConfig = {
  enabled: boolean;
  activeSceneId?: string;
  scenes: StudioScene[];
  sources: StudioSource[];
  output: {
    protocol: StudioProtocol;
    endpoint?: string;
    streamKey?: string;
    srtPassphrase?: string;
    whipToken?: string;
    width?: number;
    height?: number;
    fps?: number;
    videoBitrateKbps?: number;
    audioBitrateKbps?: number;
    keyframeSec?: number;
  };
};

export type StudioProtocolInfo = {
  protocol: StudioProtocol;
  supported: boolean;
  endpoint?: string;
  reason?: string;
};

export type StudioOutputState = {
  running: boolean;
  protocol?: StudioProtocol;
  target?: string;
  startedAt?: string;
  sceneId?: string;
  mode: "simulated-adapter" | "ffmpeg-adapter" | "whip-native-adapter";
  error?: string;
  ffmpegPid?: number;
  ffmpegLogTail?: string;
};

export async function getAiConfig(): Promise<AiConfig> {
  const res = await fetch(`${baseUrl}/ai-config`, { cache: "no-store" });
  if (!res.ok) {
    return {
      enabled: false,
      provider: "openai",
      apiKey: "",
      model: "gpt-4o-mini",
      wakeWordEnabled: false,
      wakeWords: [],
      wakeCooldownSec: 8,
      wakeResponseMaxChars: 280,
      wakeBroadcasterPersonaEnabled: true,
      wakeTrainerEnabled: true,
      wakeTrainerExamples: [],
      wakeVoiceEnabled: false,
      wakeVoiceRate: 1,
      wakeVoicePitch: 1,
      aiActionRoutingEnabled: false,
      aiActionRoutingMinConfidence: 0.65,
      aiActionRoutingAllowVoice: true,
      aiActionRoutingAllowChat: true
    };
  }
  const json = (await res.json()) as { ok: boolean; config: AiConfig };
  return json.config;
}

export async function saveAiConfig(config: AiConfig): Promise<void> {
  const res = await fetch(`${baseUrl}/ai-config`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(config),
    cache: "no-store"
  });

  if (!res.ok) {
    const details = await res.text();
    throw new Error(`Failed to save AI config: ${details}`);
  }
}

// ============================================
// WAKE WORD AUDIO TEMPLATES
// ============================================

export type WakeWordTemplate = {
  label: string;
  mfccs: number[][][];
  threshold: number;
  createdAt: string;
};

export async function getWakeWordTemplates(): Promise<WakeWordTemplate | null> {
  try {
    const res = await fetch(`${baseUrl}/wake-word-templates`, { cache: "no-store" });
    if (!res.ok) return null;
    const json = (await res.json()) as { ok: boolean; template: WakeWordTemplate | null };
    return json.template;
  } catch {
    return null;
  }
}

export async function saveWakeWordTemplates(template: WakeWordTemplate): Promise<void> {
  const res = await fetch(`${baseUrl}/wake-word-templates`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(template),
    cache: "no-store"
  });
  if (!res.ok) throw new Error("Failed to save wake word templates");
}

export async function clearWakeWordTemplates(): Promise<void> {
  const res = await fetch(`${baseUrl}/wake-word-templates`, {
    method: "DELETE",
    cache: "no-store"
  });
  if (!res.ok) throw new Error("Failed to clear wake word templates");
}

export async function getStudioConfig(): Promise<StudioConfig> {
  const res = await fetch(`${baseUrl}/studio/config`, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "Failed to load studio config"));
  }

  const payload = (await res.json()) as { ok: boolean; config: StudioConfig };
  return payload.config;
}

export async function saveStudioConfig(config: StudioConfig): Promise<StudioConfig> {
  const res = await fetch(`${baseUrl}/studio/config`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(config),
    cache: "no-store"
  });

  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "Failed to save studio config"));
  }

  const payload = (await res.json()) as { ok: boolean; config: StudioConfig };
  return payload.config;
}

export async function detectStudioProtocols(): Promise<{ protocols: StudioProtocolInfo[]; recommended: StudioProtocol }> {
  const res = await fetch(`${baseUrl}/studio/protocols`, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "Failed to detect stream protocols"));
  }

  const payload = (await res.json()) as {
    ok: boolean;
    protocols: StudioProtocolInfo[];
    recommended: StudioProtocol;
  };

  return {
    protocols: payload.protocols || [],
    recommended: payload.recommended || "rtmp"
  };
}

export async function getStudioOutputStatus(): Promise<StudioOutputState> {
  const res = await fetch(`${baseUrl}/studio/output/status`, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "Failed to load studio output status"));
  }

  const payload = (await res.json()) as { ok: boolean; output: StudioOutputState };
  return payload.output;
}

export async function startStudioOutput(input: {
  protocol?: StudioProtocol;
  endpoint?: string;
  streamKey?: string;
  srtPassphrase?: string;
  whipToken?: string;
  sceneId?: string;
}): Promise<StudioOutputState> {
  const res = await fetch(`${baseUrl}/studio/output/start`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
    cache: "no-store"
  });

  const payload = (await res.json()) as { ok: boolean; error?: string; output?: StudioOutputState };
  if (!res.ok || !payload.output) {
    throw new Error(payload.error || "Failed to start studio output");
  }

  return payload.output;
}

export async function stopStudioOutput(): Promise<StudioOutputState> {
  const res = await fetch(`${baseUrl}/studio/output/stop`, {
    method: "POST",
    cache: "no-store"
  });

  const payload = (await res.json()) as { ok: boolean; output: StudioOutputState };
  if (!res.ok) {
    throw new Error("Failed to stop studio output");
  }

  return payload.output;
}

// ============================================
// ACTIONS ENDPOINTS (streamer.bot style)
// ============================================

export async function getActions(): Promise<Action[]> {
  const res = await fetch(`${baseUrl}/actions`, { cache: "no-store" });
  if (!res.ok) return [];
  return (await res.json()) as Action[];
}

export async function getAction(id: string): Promise<Action | null> {
  const res = await fetch(`${baseUrl}/actions/${id}`, { cache: "no-store" });
  if (!res.ok) return null;
  return (await res.json()) as Action;
}

export async function createAction(input: ActionInput): Promise<{ id: string }> {
  const res = await fetch(`${baseUrl}/actions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
    cache: "no-store"
  });
  if (!res.ok) throw new Error("Failed to create action");
  return (await res.json()) as { id: string };
}

export async function updateAction(id: string, input: Partial<ActionInput>): Promise<void> {
  const res = await fetch(`${baseUrl}/actions/${id}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
    cache: "no-store"
  });
  if (!res.ok) throw new Error("Failed to update action");
}

export async function deleteAction(id: string): Promise<void> {
  const res = await fetch(`${baseUrl}/actions/${id}`, {
    method: "DELETE",
    cache: "no-store"
  });
  if (!res.ok) throw new Error("Failed to delete action");
}

export async function testAction(id: string, event: Partial<any>): Promise<any> {
  const res = await fetch(`${baseUrl}/actions/${id}/test`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(event),
    cache: "no-store"
  });
  if (!res.ok) return { ok: false };
  return (await res.json()) as any;
}

export async function getActionHistory(id: string, limit = 50): Promise<any> {
  const res = await fetch(`${baseUrl}/actions/${id}/history?limit=${limit}`, {
    cache: "no-store"
  });
  if (!res.ok) return { executionHistory: [] };
  return (await res.json()) as any;
}

// ============================================
// TRIGGER MAPS (Events → Actions)
// ============================================

export async function getTriggerMaps(): Promise<TriggerMap[]> {
  const res = await fetch(`${baseUrl}/trigger-maps`, { cache: "no-store" });
  if (!res.ok) return [];
  return (await res.json()) as TriggerMap[];
}

export async function createTriggerMap(input: TriggerMapInput): Promise<{ id: string }> {
  const res = await fetch(`${baseUrl}/trigger-maps`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
    cache: "no-store"
  });
  if (!res.ok) throw new Error("Failed to create trigger map");
  return (await res.json()) as { id: string };
}

export async function updateTriggerMap(id: string, input: Partial<TriggerMapInput>): Promise<void> {
  const res = await fetch(`${baseUrl}/trigger-maps/${id}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
    cache: "no-store"
  });
  if (!res.ok) throw new Error("Failed to update trigger map");
}

export async function deleteTriggerMap(id: string): Promise<void> {
  const res = await fetch(`${baseUrl}/trigger-maps/${id}`, {
    method: "DELETE",
    cache: "no-store"
  });
  if (!res.ok) throw new Error("Failed to delete trigger map");
}

// ============================================
// VARIABLES
// ============================================

export async function getVariables(): Promise<VariableEntry[]> {
  const res = await fetch(`${baseUrl}/variables`, { cache: "no-store" });
  if (!res.ok) {
    return [];
  }
  const json = (await res.json()) as { variables?: VariableEntry[] };
  return json.variables || [];
}

export async function createVariable(input: { name: string; value: string; scope?: VariableScope }): Promise<void> {
  const res = await fetch(`${baseUrl}/variables`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: input.name,
      value: input.value,
      scope: input.scope || "global"
    }),
    cache: "no-store"
  });

  if (!res.ok) {
    const details = await res.text();
    throw new Error(`Failed to create variable: ${details}`);
  }
}

export async function updateVariable(id: string, input: { name?: string; value?: string; scope?: VariableScope }): Promise<void> {
  const res = await fetch(`${baseUrl}/variables/${id}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
    cache: "no-store"
  });

  if (!res.ok) {
    const details = await res.text();
    throw new Error(`Failed to update variable: ${details}`);
  }
}

export async function deleteVariable(id: string): Promise<void> {
  const res = await fetch(`${baseUrl}/variables/${id}`, {
    method: "DELETE",
    cache: "no-store"
  });

  if (!res.ok) {
    const details = await res.text();
    throw new Error(`Failed to delete variable: ${details}`);
  }
}

// ============================================
// VELORA NATIVE — REDEEMS
// ============================================

export type VeloraRedeem = {
  id: string;
  name: string;
  cost: number;
  enabled: boolean;
  cooldownSec: number;
  builtInType?: string;
  description?: string;
  imageUrl?: string;
};

export async function getVeloraRedeems(): Promise<{ currencyName: string; redeems: VeloraRedeem[] }> {
  try {
    const res = await fetch(`${baseUrl}/velora/redeems`, { cache: "no-store" });
    if (!res.ok) return { currencyName: "Channel Points", redeems: [] };
    const json = (await res.json()) as { currencyName: string; redeems: VeloraRedeem[] };
    return json;
  } catch {
    return { currencyName: "Channel Points", redeems: [] };
  }
}

// ============================================
// LEGACY ENDPOINTS (for backward compat)
// ============================================

export async function getTriggers(): Promise<AgentTrigger[]> {
  const res = await fetch(`${baseUrl}/triggers`, { cache: "no-store" });
  if (!res.ok) return [];
  return (await res.json()) as AgentTrigger[];
}

export async function createTrigger(input: TriggerInput): Promise<void> {
  await fetch(`${baseUrl}/triggers`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
    cache: "no-store"
  });
}

export async function updateTrigger(id: string, input: Partial<TriggerInput>): Promise<void> {
  await fetch(`${baseUrl}/triggers/${id}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
    cache: "no-store"
  });
}

export async function deleteTrigger(id: string): Promise<void> {
  await fetch(`${baseUrl}/triggers/${id}`, {
    method: "DELETE",
    cache: "no-store"
  });
}

// Debug endpoints
export async function getAgentStats(): Promise<any> {
  const res = await fetch(`${baseUrl}/debug/stats`, { cache: "no-store" });
  if (!res.ok) return null;
  return (await res.json()) as any;
}

export async function getAgentRuntimes(): Promise<any> {
  const res = await fetch(`${baseUrl}/debug/runtimes`, { cache: "no-store" });
  if (!res.ok) return null;
  return (await res.json()) as any;
}

// Logs endpoint
export async function getExecutionLogs(limit = 100, level?: string): Promise<any> {
  const params = new URLSearchParams();
  params.set("limit", limit.toString());
  if (level) params.set("level", level);

  const res = await fetch(`${baseUrl}/logs?${params}`, { cache: "no-store" });
  if (!res.ok) return { logs: [] };
  return (await res.json()) as any;
}

// Event endpoints
export async function getEventTypes(): Promise<any> {
  const res = await fetch(`${baseUrl}/events/types`, { cache: "no-store" });
  if (!res.ok) return { events: [] };
  return (await res.json()) as any;
}

export async function testEvent(event: any): Promise<any> {
  const res = await fetch(`${baseUrl}/events/test`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(event),
    cache: "no-store"
  });
  if (!res.ok) return { ok: false };
  return (await res.json()) as any;
}

export async function intakeEvent(event: any): Promise<any> {
  const res = await fetch(`${baseUrl}/events/intake`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(event),
    cache: "no-store"
  });
  if (!res.ok) {
    const details = await res.text();
    throw new Error(`Failed to intake event: ${details}`);
  }
  return (await res.json()) as any;
}

export async function exportBackup(): Promise<BackupPackage> {
  const res = await fetch(`${baseUrl}/backup/export`, { cache: "no-store" });
  if (!res.ok) {
    throw new Error("Failed to export backup");
  }
  return (await res.json()) as BackupPackage;
}

export async function importBackup(
  mode: BackupMode,
  backup: BackupPackage
): Promise<{ ok: true; imported: { mode: BackupMode; actions: number; variables: number; aiConfig: boolean } }> {
  const res = await fetch(`${baseUrl}/backup/import`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ mode, backup }),
    cache: "no-store"
  });

  if (!res.ok) {
    const details = await res.text();
    throw new Error(`Failed to import backup: ${details}`);
  }

  return (await res.json()) as { ok: true; imported: { mode: BackupMode; actions: number; variables: number; aiConfig: boolean } };
}

// Trigger testing
export async function testTrigger(triggerId: string, event: any): Promise<any> {
  const res = await fetch(`${baseUrl}/triggers/${triggerId}/test`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(event),
    cache: "no-store"
  });
  if (!res.ok) return { ok: false };
  return (await res.json()) as any;
}

// Trigger history
export async function getTriggerHistory(triggerId: string, limit = 50): Promise<any> {
  const res = await fetch(`${baseUrl}/triggers/${triggerId}/history?limit=${limit}`, {
    cache: "no-store"
  });
  if (!res.ok) return { executionHistory: [] };
  return (await res.json()) as any;
}
