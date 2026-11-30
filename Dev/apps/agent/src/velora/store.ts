import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import os from "node:os";

export type AiProvider = "openai" | "anthropic" | "ollama" | "local" | "custom";

export type AiConfig = {
  enabled: boolean;
  provider: AiProvider;
  apiKey: string;
  /** Base URL override — required for Ollama / custom providers */
  baseUrl?: string;
  model: string;
  systemPrompt?: string;
  maxTokens?: number;
  temperature?: number;
  wakeWordEnabled?: boolean;
  wakeWords?: string[];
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
  voiceNoiseGateRms?: number;
  wakeDetectionEngine?: "whisper" | "picovoice";
  picovoiceAccessKey?: string;
  picovoiceKeywordPath?: string;
  picovoiceModelPath?: string;
  wakeVoiceRate?: number;
  wakeVoicePitch?: number;
  aiActionRoutingEnabled?: boolean;
  aiActionRoutingMinConfidence?: number;
  aiActionRoutingAllowVoice?: boolean;
  aiActionRoutingAllowChat?: boolean;
  /** Enable AI natural-language tool dispatch (clip, ban, stream update, etc.) */
  aiToolsEnabled?: boolean;
  /** When true, viewers can also request clip.create via wake word (broadcaster-only by default) */
  voiceWakeWords?: string[];
  /** Maps typed voice wake words to what Vosk actually hears (phonetic aliases) */
  voiceWakeWordAliases?: Record<string, string>;
  /** TTS engine: "browser" (overlay Web Speech API), "bettertts" (local HTTP), "elevenlabs" (cloud) */
  ttsEngine?: string;
  /** ElevenLabs API key (for cloud TTS) */
  ttsApiKey?: string;
  /** ElevenLabs voice ID */
  ttsVoiceId?: string;
  /** BetterTTS local server base URL */
  ttsBetterTtsBaseUrl?: string;
  /** BetterTTS speaker (optional) */
  ttsBetterTtsSpeaker?: string;
  /** BetterTTS language (optional) */
  ttsBetterTtsLanguage?: string;
  /** BetterTTS speaking style instruction (optional) */
  ttsBetterTtsInstruct?: string;
  /** When true, the desktop app can launch BetterTTS as a managed sidecar */
  ttsBetterTtsManaged?: boolean;
  /** Auto-start the managed BetterTTS sidecar when Velora boots */
  ttsBetterTtsAutoStart?: boolean;
  /** Command line used to launch BetterTTS */
  ttsBetterTtsLaunchCommand?: string;
  /** Optional working directory for the BetterTTS launch command */
  ttsBetterTtsWorkingDirectory?: string;
  /** TTS speech speed (0.5 – 2.0) */
  ttsSpeed?: number;
  /** TTS pitch (-50 to 50). Reserved for engines that support pitch control. */
  ttsPitch?: number;
  /** TTS playback volume (0 - 100). */
  ttsVolume?: number;
  /** ElevenLabs voice stability (0 - 1). */
  ttsElevenStability?: number;
  /** ElevenLabs similarity boost (0 - 1). */
  ttsElevenSimilarityBoost?: number;
  /** ElevenLabs style/exaggeration (0 - 1). */
  ttsElevenStyle?: number;
  /** ElevenLabs speaker boost toggle. */
  ttsElevenSpeakerBoost?: boolean;
  /** Preferred OS audio output sink/device name */
  ttsAudioSink?: string;
  // Chat overlay enabled toggles
  audienceChatEnabled?: boolean;
  broadcasterChatEnabled?: boolean;
};

export type VeloraToken = {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  scope?: string;
};

export type VeloraOAuthConfig = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  authorizeUrl: string;
  tokenUrl: string;
  revokeUrl: string;
  scopes: string;
};

export type VeloraPendingAuthState = {
  state: string;
  codeVerifier: string;
  createdAt: number;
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

export type OverlayConfig = {
  alertPosition: string;   // top-left | top-center | top-right | bottom-left | bottom-center | bottom-right | center
  animationIn: string;     // fadeInUp | slideDown | slideLeft | slideRight | pop | none
  alertBgColor: string;
  alertBorderColor: string;
  alertTextColor: string;
  alertFontSize: number;
  alertBorderRadius: number;
  alertDurationMs: number;
  // Jumpscare
  jumpscareDurationMs: number;
  jumpscareAudioOnly: boolean;
  jumpscareVolume: number;
  jumpscareFit: string;        // contain | cover | stretch
  jumpscareBgColor: string;
  // Block
  blockDurationMs: number;
  blockWidthPct: number;       // 0-100 (vw)
  blockHeightPct: number;      // 0-100 (vh)
  blockXPct: number;           // 0-100 (vw from left)
  blockYPct: number;           // 0-100 (vh from top)
  blockBgColor: string;
  blockText: string;
  blockFontSize: number;
  blockOpacity: number;        // 0.0-1.0
  // Chat
  chatWidthPct: number;
  chatHeightPct: number;
  chatXPct: number;
  chatYPct: number;
  chatBgColor: string;
  chatBorderColor: string;
  chatTextColor: string;
  chatUsernameColor: string;
  chatMetaColor: string;
  chatFontSize: number;
  chatBorderRadius: number;
  chatTransparentBg: boolean;
  chatFadeSecs: number;
  audienceChatEnabled: boolean;
  broadcasterChatEnabled: boolean;
  // Avatars
  avatarsEnabled: boolean;
  avatarsBackgroundImage: string;
  avatarsBackgroundFit: string; // contain | cover | stretch
  avatarsBackgroundSizePct: number;
  avatarsBackgroundOpacity: number;
  avatarsSpriteSizePx: number;
  avatarsSpeedPxPerSec: number;
  avatarsLaneYPct: number;
  avatarsMaxViewers: number;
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
    encoder?: string;
    width?: number;
    height?: number;
    fps?: number;
    videoBitrateKbps?: number;
    audioBitrateKbps?: number;
    keyframeSec?: number;
  };
};

type VeloraAuthState = {
  oauth: VeloraOAuthConfig;
  token: VeloraToken | null;
  pendingStates?: VeloraPendingAuthState[];
};

const configuredAuthStatePath = process.env.VELORA_AUTH_STATE_PATH?.trim();
const configuredDataDir = process.env.VELORA_DATA_DIR?.trim();
const stableDefaultDataDir = resolve(os.homedir(), ".local", "share", "velora-bot-studio", "agent-data");
const authStatePath = configuredAuthStatePath
  ? resolve(configuredAuthStatePath)
  : configuredDataDir
    ? resolve(configuredDataDir, "velora-auth.json")
    : resolve(stableDefaultDataDir, "velora-auth.json");

function preferPersistedString(value: string | undefined, fallback: string): string {
  return value && value.trim().length > 0 ? value : fallback;
}

function normalizeScopes(value: string): string {
  const rawScopes = value
    .split(/\s+/)
    .map((scope) => scope.trim())
    .filter(Boolean);

  const scopes = rawScopes.map((scope) => {
    if (scope === "channel:points:read" || scope === "channel.points.read") {
      return "points:read";
    }

    return scope;
  });

  if (scopes.includes("events:read")) {
    return "user:read stream:read chat:write";
  }

  return Array.from(new Set(scopes)).join(" ");
}

function normalizeRedirectUri(value: string): string {
  if (value === "http://localhost:4317/auth/callback") {
    return "http://127.0.0.1:4317/auth/callback";
  }

  return value;
}

async function ensureParentDir(): Promise<void> {
  await mkdir(dirname(authStatePath), { recursive: true });
}

export async function loadVeloraAuthState(defaults: VeloraOAuthConfig): Promise<VeloraAuthState> {
  try {
    const raw = await readFile(authStatePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<VeloraAuthState>;

    return {
      oauth: {
        clientId: preferPersistedString(parsed.oauth?.clientId, defaults.clientId),
        clientSecret: preferPersistedString(parsed.oauth?.clientSecret, defaults.clientSecret),
        redirectUri: normalizeRedirectUri(preferPersistedString(parsed.oauth?.redirectUri, defaults.redirectUri)),
        authorizeUrl: preferPersistedString(parsed.oauth?.authorizeUrl, defaults.authorizeUrl),
        tokenUrl: preferPersistedString(parsed.oauth?.tokenUrl, defaults.tokenUrl),
        revokeUrl: preferPersistedString(parsed.oauth?.revokeUrl, defaults.revokeUrl),
        scopes: normalizeScopes(preferPersistedString(parsed.oauth?.scopes, defaults.scopes))
      },
      token: parsed.token ?? null,
      pendingStates: Array.isArray(parsed.pendingStates)
        ? parsed.pendingStates.filter(
            (entry): entry is VeloraPendingAuthState =>
              Boolean(entry?.state) && Boolean(entry?.codeVerifier) && Number.isFinite(entry?.createdAt)
          )
        : []
    };
  } catch {
    return { oauth: defaults, token: null, pendingStates: [] };
  }
}

export async function saveVeloraAuthState(state: VeloraAuthState): Promise<void> {
  await ensureParentDir();
  await writeFile(authStatePath, JSON.stringify(state, null, 2), "utf8");
}

// ============================================================
// AI config — persisted to ai-config.json alongside auth state
// ============================================================

const aiConfigPath = resolve(dirname(authStatePath), "ai-config.json");

const defaultAiConfig: AiConfig = {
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
  voiceNoiseGateRms: 0.012,
  wakeDetectionEngine: "whisper",
  wakeVoiceRate: 1,
  wakeVoicePitch: 1,
  aiActionRoutingEnabled: false,
  aiActionRoutingMinConfidence: 0.65,
  aiActionRoutingAllowVoice: true,
  aiActionRoutingAllowChat: true,
  voiceWakeWords: [],
  ttsEngine: "browser",
  ttsBetterTtsManaged: false,
  ttsBetterTtsAutoStart: false,
  ttsSpeed: 1,
  ttsPitch: 0,
  ttsVolume: 100,
  ttsElevenStability: 0.5,
  ttsElevenSimilarityBoost: 0.75,
  ttsElevenStyle: 0,
  ttsElevenSpeakerBoost: true,
};

const studioConfigPath = resolve(dirname(authStatePath), "studio-config.json");

function makeDefaultTransform(canvasW = 1280, canvasH = 720): SceneItemTransform {
  return { x: 0, y: 0, width: canvasW, height: canvasH, rotation: 0, visible: true, locked: false, crop: { top: 0, right: 0, bottom: 0, left: 0 } };
}

const defaultStudioConfig: StudioConfig = {
  enabled: false,
  activeSceneId: "scene-main",
  scenes: [
    {
      id: "scene-main",
      name: "Main Scene",
      items: []
    }
  ],
  sources: [],
  output: {
    protocol: "rtmp",
    encoder: "x264",
    width: 1280,
    height: 720,
    fps: 30,
    videoBitrateKbps: 4500,
    audioBitrateKbps: 128,
    keyframeSec: 2
  }
};

function sanitizeStudioSourceType(value: unknown): StudioSourceType {
  const allowed: StudioSourceType[] = ["game", "window", "display", "camera", "image", "text", "browser", "audio"];
  return allowed.includes(value as StudioSourceType) ? (value as StudioSourceType) : "window";
}

function sanitizeStudioProtocol(value: unknown): StudioProtocol {
  const allowed: StudioProtocol[] = ["rtmp", "srt", "whip"];
  return allowed.includes(value as StudioProtocol) ? (value as StudioProtocol) : "rtmp";
}

export async function readStudioConfig(): Promise<StudioConfig> {
  try {
    const raw = await readFile(studioConfigPath, "utf8");
    const parsed = JSON.parse(raw) as Partial<StudioConfig>;

    const sources = Array.isArray(parsed.sources)
      ? parsed.sources
          .map((source) => ({
            id: String((source as any)?.id ?? "").trim(),
            name: String((source as any)?.name ?? "").trim(),
            type: sanitizeStudioSourceType((source as any)?.type),
            enabled: Boolean((source as any)?.enabled ?? true),
            ...(String((source as any)?.captureSourceId ?? "").trim()
              ? { captureSourceId: String((source as any)?.captureSourceId).trim() }
              : {}),
            ...(typeof (source as any)?.settings === "object" && (source as any)?.settings
              ? { settings: (source as any).settings as Record<string, unknown> }
              : {})
          }))
          .filter((source) => source.id.length > 0 && source.name.length > 0)
      : [];

    const sourceIds = new Set(sources.map((source) => source.id));
    const canvasW = typeof parsed.output?.width === "number" ? Math.max(320, Math.min(3840, Math.round(parsed.output.width))) : 1280;
    const canvasH = typeof parsed.output?.height === "number" ? Math.max(180, Math.min(2160, Math.round(parsed.output.height))) : 720;
    const scenes = Array.isArray(parsed.scenes)
      ? parsed.scenes
          .map((scene) => {
            const id = String((scene as any)?.id ?? "").trim();
            const name = String((scene as any)?.name ?? "").trim();
            // Migrate old sourceIds to items
            let items: SceneItem[] = [];
            if (Array.isArray((scene as any)?.items)) {
              items = ((scene as any).items as any[])
                .filter((item: any) => item && typeof item.sourceId === "string" && sourceIds.has(item.sourceId))
                .map((item: any) => ({
                  sourceId: String(item.sourceId),
                  transform: {
                    x: typeof item.transform?.x === "number" ? item.transform.x : 0,
                    y: typeof item.transform?.y === "number" ? item.transform.y : 0,
                    width: typeof item.transform?.width === "number" ? item.transform.width : canvasW,
                    height: typeof item.transform?.height === "number" ? item.transform.height : canvasH,
                    rotation: typeof item.transform?.rotation === "number" ? item.transform.rotation : 0,
                    visible: typeof item.transform?.visible === "boolean" ? item.transform.visible : true,
                    locked: typeof item.transform?.locked === "boolean" ? item.transform.locked : false,
                    crop: {
                      top: typeof item.transform?.crop?.top === "number" ? item.transform.crop.top : 0,
                      right: typeof item.transform?.crop?.right === "number" ? item.transform.crop.right : 0,
                      bottom: typeof item.transform?.crop?.bottom === "number" ? item.transform.crop.bottom : 0,
                      left: typeof item.transform?.crop?.left === "number" ? item.transform.crop.left : 0,
                    }
                  }
                }));
            } else if (Array.isArray((scene as any)?.sourceIds)) {
              items = ((scene as any).sourceIds as unknown[])
                .map((sid) => String(sid))
                .filter((sid) => sourceIds.has(sid))
                .map((sid) => ({ sourceId: sid, transform: makeDefaultTransform(canvasW, canvasH) }));
            }
            return { id, name, items };
          })
          .filter((scene) => scene.id.length > 0 && scene.name.length > 0)
      : [];

    const firstSceneId = scenes[0]?.id ?? defaultStudioConfig.activeSceneId;
    const activeSceneId = String(parsed.activeSceneId ?? "").trim();
    const resolvedActiveSceneId = scenes.some((scene) => scene.id === activeSceneId) ? activeSceneId : firstSceneId;
    const width = canvasW;
    const height = canvasH;
    const fps = typeof parsed.output?.fps === "number"
      ? Math.max(15, Math.min(120, Math.round(parsed.output.fps)))
      : 30;
    const videoBitrateKbps = typeof parsed.output?.videoBitrateKbps === "number"
      ? Math.max(500, Math.min(50000, Math.round(parsed.output.videoBitrateKbps)))
      : 4500;
    const audioBitrateKbps = typeof parsed.output?.audioBitrateKbps === "number"
      ? Math.max(64, Math.min(512, Math.round(parsed.output.audioBitrateKbps)))
      : 128;
    const keyframeSec = typeof parsed.output?.keyframeSec === "number"
      ? Math.max(1, Math.min(10, Math.round(parsed.output.keyframeSec)))
      : 2;

    return {
      enabled: Boolean(parsed.enabled ?? false),
      ...(resolvedActiveSceneId ? { activeSceneId: resolvedActiveSceneId } : {}),
      scenes: scenes.length > 0 ? scenes : defaultStudioConfig.scenes,
      sources,
      output: {
        protocol: sanitizeStudioProtocol(parsed.output?.protocol),
        ...(parsed.output?.endpoint ? { endpoint: String(parsed.output.endpoint) } : {}),
        ...(parsed.output?.streamKey ? { streamKey: String(parsed.output.streamKey) } : {}),
        ...(parsed.output?.srtPassphrase ? { srtPassphrase: String(parsed.output.srtPassphrase) } : {}),
        ...(parsed.output?.whipToken ? { whipToken: String(parsed.output.whipToken) } : {}),
        ...(parsed.output?.encoder ? { encoder: String(parsed.output.encoder) } : {}),
        width,
        height,
        fps,
        videoBitrateKbps,
        audioBitrateKbps,
        keyframeSec
      }
    };
  } catch {
    return { ...defaultStudioConfig };
  }
}

export async function writeStudioConfig(cfg: StudioConfig): Promise<void> {
  await mkdir(dirname(studioConfigPath), { recursive: true });
  await writeFile(studioConfigPath, JSON.stringify(cfg, null, 2), "utf8");
}

// ============================================================
// Overlay config — persisted to overlay-config.json
// ============================================================

const overlayConfigPath = resolve(dirname(authStatePath), "overlay-config.json");

const defaultOverlayConfig: OverlayConfig = {
  alertPosition: "top-right",
  animationIn: "fadeInUp",
  alertBgColor: "rgba(245,196,81,0.15)",
  alertBorderColor: "rgba(245,196,81,0.5)",
  alertTextColor: "#f5c451",
  alertFontSize: 16,
  alertBorderRadius: 12,
  alertDurationMs: 4000,
  // Jumpscare
  jumpscareDurationMs: 3000,
  jumpscareAudioOnly: false,
  jumpscareVolume: 1.0,
  jumpscareFit: "contain",
  jumpscareBgColor: "#000000",
  // Block
  blockDurationMs: 5000,
  blockWidthPct: 100,
  blockHeightPct: 100,
  blockXPct: 0,
  blockYPct: 0,
  blockBgColor: "rgba(0,0,0,0.95)",
  blockText: "BLOCKED",
  blockFontSize: 32,
  blockOpacity: 0.95,
  // Chat
  chatWidthPct: 28,
  chatHeightPct: 64,
  chatXPct: 70,
  chatYPct: 18,
  chatBgColor: "rgba(8,12,18,0.64)",
  chatBorderColor: "rgba(140,164,188,0.28)",
  chatTextColor: "#d8e2ee",
  chatUsernameColor: "#f5c451",
  chatMetaColor: "rgba(216,226,238,0.48)",
  chatFontSize: 15,
  chatBorderRadius: 18,
  chatTransparentBg: false,
  chatFadeSecs: 0,
  audienceChatEnabled: true,
  broadcasterChatEnabled: true,
  // Avatars
  avatarsEnabled: true,
  avatarsBackgroundImage: "",
  avatarsBackgroundFit: "contain",
  avatarsBackgroundSizePct: 45,
  avatarsBackgroundOpacity: 0.9,
  avatarsSpriteSizePx: 34,
  avatarsSpeedPxPerSec: 90,
  avatarsLaneYPct: 78,
  avatarsMaxViewers: 40,
};

export async function readOverlayConfig(): Promise<OverlayConfig> {
  try {
    const raw = await readFile(overlayConfigPath, "utf8");
    const parsed = JSON.parse(raw) as Partial<OverlayConfig>;
    return { ...defaultOverlayConfig, ...parsed };
  } catch {
    return { ...defaultOverlayConfig };
  }
}

export async function writeOverlayConfig(cfg: OverlayConfig): Promise<void> {
  await mkdir(dirname(overlayConfigPath), { recursive: true });
  await writeFile(overlayConfigPath, JSON.stringify(cfg, null, 2), "utf8");
}

// ============================================================
// Wake word audio templates — MFCC fingerprints for DTW matching
// ============================================================

export type WakeWordTemplate = {
  label: string;
  sampleCount: number;
  mfccs?: number[][][];
  threshold?: number;
  createdAt: string;
};

const wakeWordTemplatePath = resolve(dirname(authStatePath), "wake-word-templates.json");

export async function readWakeWordTemplates(): Promise<WakeWordTemplate | null> {
  try {
    const raw = await readFile(wakeWordTemplatePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<WakeWordTemplate> & { mfccs?: unknown; threshold?: unknown; sampleCount?: unknown; createdAt?: unknown };
    const label = typeof parsed.label === "string" ? parsed.label.trim() : "";
    const mfccs = Array.isArray(parsed.mfccs) ? (parsed.mfccs as number[][][]) : undefined;
    const sampleCountRaw = typeof parsed.sampleCount === "number" ? parsed.sampleCount : Number(parsed.sampleCount ?? 0);
    const sampleCount = Number.isFinite(sampleCountRaw) && sampleCountRaw > 0
      ? Math.round(sampleCountRaw)
      : Array.isArray(mfccs)
        ? mfccs.length
        : 0;
    if (!label || sampleCount <= 0) {
      return null;
    }

    const threshold = typeof parsed.threshold === "number"
      ? parsed.threshold
      : Number.isFinite(Number(parsed.threshold))
        ? Number(parsed.threshold)
        : undefined;

    return {
      label,
      sampleCount,
      ...(Array.isArray(mfccs) ? { mfccs } : {}),
      ...(threshold !== undefined ? { threshold } : {}),
      createdAt: typeof parsed.createdAt === "string" && parsed.createdAt.trim().length > 0
        ? parsed.createdAt
        : new Date().toISOString()
    };
  } catch {
    return null;
  }
}

export async function writeWakeWordTemplates(template: WakeWordTemplate): Promise<void> {
  await mkdir(dirname(wakeWordTemplatePath), { recursive: true });
  await writeFile(wakeWordTemplatePath, JSON.stringify(template), "utf8");
}

export async function deleteWakeWordTemplates(): Promise<void> {
  const { unlink } = await import("node:fs/promises");
  await unlink(wakeWordTemplatePath).catch(() => {});
}

export async function readAiConfig(): Promise<AiConfig> {
  try {
    const raw = await readFile(aiConfigPath, "utf8");
    const parsed = JSON.parse(raw) as Partial<AiConfig>;
    return {
      enabled: parsed.enabled ?? false,
      provider: (["openai", "anthropic", "ollama", "local", "custom"] as AiProvider[]).includes(parsed.provider as AiProvider)
        ? (parsed.provider as AiProvider)
        : "openai",
      apiKey: typeof parsed.apiKey === "string" ? parsed.apiKey : "",
      ...(parsed.baseUrl ? { baseUrl: parsed.baseUrl } : {}),
      model: typeof parsed.model === "string" && parsed.model.trim() ? parsed.model.trim() : defaultAiConfig.model,
      ...(parsed.systemPrompt ? { systemPrompt: parsed.systemPrompt } : {}),
      ...(typeof parsed.maxTokens === "number" ? { maxTokens: parsed.maxTokens } : {}),
      ...(typeof parsed.temperature === "number" ? { temperature: parsed.temperature } : {}),
      wakeWordEnabled: typeof parsed.wakeWordEnabled === "boolean" ? parsed.wakeWordEnabled : false,
      wakeWords: Array.isArray(parsed.wakeWords)
        ? parsed.wakeWords.map((w) => String(w).trim()).filter(Boolean)
        : [],
      voiceWakeWords: Array.isArray(parsed.voiceWakeWords)
        ? parsed.voiceWakeWords.map((w) => String(w).trim()).filter(Boolean)
        : [],
      ...(parsed.voiceWakeWordAliases && typeof parsed.voiceWakeWordAliases === "object"
        ? { voiceWakeWordAliases: parsed.voiceWakeWordAliases as Record<string, string> }
        : {}),
      ...(parsed.wakeReplyPrefix ? { wakeReplyPrefix: parsed.wakeReplyPrefix } : {}),
      ...(typeof parsed.wakeContextWindowSec === "number" ? { wakeContextWindowSec: parsed.wakeContextWindowSec } : {}),
      ...(typeof parsed.wakeMaxContextMessages === "number" ? { wakeMaxContextMessages: parsed.wakeMaxContextMessages } : {}),
      ...(typeof parsed.wakeCooldownSec === "number" ? { wakeCooldownSec: parsed.wakeCooldownSec } : {}),
      ...(typeof parsed.wakeResponseMaxChars === "number" ? { wakeResponseMaxChars: parsed.wakeResponseMaxChars } : {}),
      wakeBroadcasterPersonaEnabled:
        typeof parsed.wakeBroadcasterPersonaEnabled === "boolean"
          ? parsed.wakeBroadcasterPersonaEnabled
          : true,
      ...(parsed.wakeBroadcasterInstruction ? { wakeBroadcasterInstruction: parsed.wakeBroadcasterInstruction } : {}),
      ...(parsed.wakeViewerInstruction ? { wakeViewerInstruction: parsed.wakeViewerInstruction } : {}),
      wakeTrainerEnabled:
        typeof parsed.wakeTrainerEnabled === "boolean"
          ? parsed.wakeTrainerEnabled
          : true,
      wakeTrainerExamples: Array.isArray(parsed.wakeTrainerExamples)
        ? parsed.wakeTrainerExamples
            .map((example) => ({
              input: String((example as any)?.input ?? "").trim(),
              idealReply: String((example as any)?.idealReply ?? "").trim()
            }))
            .filter((example) => example.input.length > 0 && example.idealReply.length > 0)
            .slice(0, 25)
        : [],
      wakeVoiceEnabled:
        typeof parsed.wakeVoiceEnabled === "boolean"
          ? parsed.wakeVoiceEnabled
          : false,
      voiceNoiseGateRms:
        typeof parsed.voiceNoiseGateRms === "number"
          ? Math.max(0.002, Math.min(0.08, parsed.voiceNoiseGateRms))
          : 0.012,
      wakeDetectionEngine:
        parsed.wakeDetectionEngine === "picovoice"
          ? "picovoice"
          : "whisper",
      ...(parsed.wakeVoiceName ? { wakeVoiceName: String(parsed.wakeVoiceName) } : {}),
      ...(typeof parsed.picovoiceAccessKey === "string" && parsed.picovoiceAccessKey.trim().length > 0
        ? { picovoiceAccessKey: parsed.picovoiceAccessKey.trim() }
        : {}),
      ...(typeof parsed.picovoiceKeywordPath === "string" && parsed.picovoiceKeywordPath.trim().length > 0
        ? { picovoiceKeywordPath: parsed.picovoiceKeywordPath.trim() }
        : {}),
      ...(typeof parsed.picovoiceModelPath === "string" && parsed.picovoiceModelPath.trim().length > 0
        ? { picovoiceModelPath: parsed.picovoiceModelPath.trim() }
        : {}),
      ...(typeof parsed.wakeVoiceRate === "number" ? { wakeVoiceRate: parsed.wakeVoiceRate } : {}),
      ...(typeof parsed.wakeVoicePitch === "number" ? { wakeVoicePitch: parsed.wakeVoicePitch } : {}),
      aiActionRoutingEnabled:
        typeof parsed.aiActionRoutingEnabled === "boolean"
          ? parsed.aiActionRoutingEnabled
          : false,
      ...(typeof parsed.aiActionRoutingMinConfidence === "number"
        ? {
            aiActionRoutingMinConfidence: Math.max(0, Math.min(1, parsed.aiActionRoutingMinConfidence))
          }
        : {}),
      aiActionRoutingAllowVoice:
        typeof parsed.aiActionRoutingAllowVoice === "boolean"
          ? parsed.aiActionRoutingAllowVoice
          : true,
      aiActionRoutingAllowChat:
        typeof parsed.aiActionRoutingAllowChat === "boolean"
          ? parsed.aiActionRoutingAllowChat
          : true,
      aiToolsEnabled:
        typeof parsed.aiToolsEnabled === "boolean"
          ? parsed.aiToolsEnabled
          : true,
      ttsEngine:
        typeof parsed.ttsEngine === "string" && ["browser", "bettertts", "elevenlabs"].includes(parsed.ttsEngine)
          ? parsed.ttsEngine
          : (defaultAiConfig.ttsEngine ?? "browser"),
      ...(typeof parsed.ttsApiKey === "string" && parsed.ttsApiKey.trim().length > 0
        ? { ttsApiKey: parsed.ttsApiKey.trim() }
        : {}),
      ...(typeof parsed.ttsVoiceId === "string" && parsed.ttsVoiceId.trim().length > 0
        ? { ttsVoiceId: parsed.ttsVoiceId.trim() }
        : {}),
      ...(typeof parsed.ttsBetterTtsBaseUrl === "string" && parsed.ttsBetterTtsBaseUrl.trim().length > 0
        ? { ttsBetterTtsBaseUrl: parsed.ttsBetterTtsBaseUrl.trim() }
        : {}),
      ...(typeof parsed.ttsBetterTtsSpeaker === "string" && parsed.ttsBetterTtsSpeaker.trim().length > 0
        ? { ttsBetterTtsSpeaker: parsed.ttsBetterTtsSpeaker.trim() }
        : {}),
      ...(typeof parsed.ttsBetterTtsLanguage === "string" && parsed.ttsBetterTtsLanguage.trim().length > 0
        ? { ttsBetterTtsLanguage: parsed.ttsBetterTtsLanguage.trim() }
        : {}),
      ...(typeof parsed.ttsBetterTtsInstruct === "string" && parsed.ttsBetterTtsInstruct.trim().length > 0
        ? { ttsBetterTtsInstruct: parsed.ttsBetterTtsInstruct.trim() }
        : {}),
      ...(typeof parsed.ttsBetterTtsManaged === "boolean"
        ? { ttsBetterTtsManaged: parsed.ttsBetterTtsManaged }
        : defaultAiConfig.ttsBetterTtsManaged !== undefined
          ? { ttsBetterTtsManaged: defaultAiConfig.ttsBetterTtsManaged }
          : {}),
      ...(typeof parsed.ttsBetterTtsAutoStart === "boolean"
        ? { ttsBetterTtsAutoStart: parsed.ttsBetterTtsAutoStart }
        : defaultAiConfig.ttsBetterTtsAutoStart !== undefined
          ? { ttsBetterTtsAutoStart: defaultAiConfig.ttsBetterTtsAutoStart }
          : {}),
      ...(typeof parsed.ttsBetterTtsLaunchCommand === "string" && parsed.ttsBetterTtsLaunchCommand.trim().length > 0
        ? { ttsBetterTtsLaunchCommand: parsed.ttsBetterTtsLaunchCommand.trim() }
        : {}),
      ...(typeof parsed.ttsBetterTtsWorkingDirectory === "string" && parsed.ttsBetterTtsWorkingDirectory.trim().length > 0
        ? { ttsBetterTtsWorkingDirectory: parsed.ttsBetterTtsWorkingDirectory.trim() }
        : {}),
      ...(typeof parsed.ttsAudioSink === "string" && parsed.ttsAudioSink.trim().length > 0
        ? { ttsAudioSink: parsed.ttsAudioSink.trim() }
        : {}),
      ...(typeof parsed.ttsSpeed === "number"
        ? { ttsSpeed: Math.max(0.5, Math.min(2, parsed.ttsSpeed)) }
        : defaultAiConfig.ttsSpeed !== undefined
          ? { ttsSpeed: defaultAiConfig.ttsSpeed }
          : {}),
      ...(typeof parsed.ttsPitch === "number"
        ? { ttsPitch: Math.max(-50, Math.min(50, Math.round(parsed.ttsPitch))) }
        : defaultAiConfig.ttsPitch !== undefined
          ? { ttsPitch: defaultAiConfig.ttsPitch }
          : {}),
      ...(typeof parsed.ttsVolume === "number"
        ? { ttsVolume: Math.max(0, Math.min(100, Math.round(parsed.ttsVolume))) }
        : defaultAiConfig.ttsVolume !== undefined
          ? { ttsVolume: defaultAiConfig.ttsVolume }
          : {}),
      ...(typeof parsed.ttsElevenStability === "number"
        ? { ttsElevenStability: Math.max(0, Math.min(1, parsed.ttsElevenStability)) }
        : defaultAiConfig.ttsElevenStability !== undefined
          ? { ttsElevenStability: defaultAiConfig.ttsElevenStability }
          : {}),
      ...(typeof parsed.ttsElevenSimilarityBoost === "number"
        ? { ttsElevenSimilarityBoost: Math.max(0, Math.min(1, parsed.ttsElevenSimilarityBoost)) }
        : defaultAiConfig.ttsElevenSimilarityBoost !== undefined
          ? { ttsElevenSimilarityBoost: defaultAiConfig.ttsElevenSimilarityBoost }
          : {}),
      ...(typeof parsed.ttsElevenStyle === "number"
        ? { ttsElevenStyle: Math.max(0, Math.min(1, parsed.ttsElevenStyle)) }
        : defaultAiConfig.ttsElevenStyle !== undefined
          ? { ttsElevenStyle: defaultAiConfig.ttsElevenStyle }
          : {}),
      ...(typeof parsed.ttsElevenSpeakerBoost === "boolean"
        ? { ttsElevenSpeakerBoost: parsed.ttsElevenSpeakerBoost }
        : defaultAiConfig.ttsElevenSpeakerBoost !== undefined
          ? { ttsElevenSpeakerBoost: defaultAiConfig.ttsElevenSpeakerBoost }
          : {})
    };
  } catch {
    return { ...defaultAiConfig };
  }
}

export async function writeAiConfig(cfg: AiConfig): Promise<void> {
  await mkdir(dirname(aiConfigPath), { recursive: true });
  await writeFile(aiConfigPath, JSON.stringify(cfg, null, 2), "utf8");
}