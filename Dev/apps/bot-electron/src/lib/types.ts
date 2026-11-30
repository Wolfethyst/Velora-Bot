export type ApiResult<T> = T & { ok?: boolean; error?: string };

export interface ChatMessage {
  id: string;
  userId?: string;
  username?: string;
  displayName?: string;
  message: string;
  timestamp?: string;
  isBot?: boolean;
  isBotMessage?: boolean;
  userRoles?: string[];
  badges?: string[];
  platform?: string;
  color?: string;
}

export interface ActionItem {
  id: string;
  name: string;
  groupName?: string;
  description?: string;
  enabled?: boolean;
  cooldownSec?: number;
  subActions?: SubActionItem[];
  triggers?: TriggerMap[];
  createdAt?: string;
  updatedAt?: string;
}

export interface TriggerMap {
  id: string;
  actionId: string;
  actionName?: string;
  eventType: string;
  condition?: Record<string, unknown>;
  enabled?: boolean;
  createdAt?: string;
}

export interface SubActionItem {
  id?: string;
  type: string;
  config: Record<string, unknown>;
  enabled?: boolean;
  order?: number;
}

export interface VariableItem {
  id: string;
  name: string;
  value: string;
  scope?: string;
}

export interface StreamInfo {
  id?: string;
  username?: string;
  displayName?: string;
  title?: string;
  category?: string;
  categorySlug?: string;
  viewerCount?: number;
  isLive?: boolean;
}

export interface LogEntry {
  id?: string;
  level: string;
  message: string;
  timestamp?: string;
  source?: string;
}

export interface MediaFileEntry {
  fileName: string;
  bytes: number;
}

export interface AuthStatus {
  connected: boolean;
  configured?: boolean;
  accessToken?: string;
  channelId?: string;
  channelUsername?: string;
}

export interface BotStatus {
  current?: {
    connected?: boolean;
    bot?: {
      id?: string;
      displayName?: string;
      username?: string;
      avatarUrl?: string | null;
    } | null;
  };
  available?: {
    success?: boolean;
    bots?: Array<{
      id: string;
      displayName?: string;
      username?: string;
      avatarUrl?: string | null;
      source?: string;
    }>;
  };
}

export interface AiConfig {
  enabled?: boolean;
  provider?: string;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  systemPrompt?: string;
  aiToolsEnabled?: boolean;
  wakeWordEnabled?: boolean;
  wakeWords?: string[];
  voiceWakeWords?: string[];
  wakeReplyPrefix?: string;
  wakeVoiceEnabled?: boolean;
  wakeVoiceName?: string;
  voiceNoiseGateRms?: number;
  wakeDetectionEngine?: string;
  picovoiceAccessKey?: string;
  picovoiceKeywordPath?: string;
  picovoiceModelPath?: string;
  ttsEngine?: string;
  ttsApiKey?: string;
  ttsVoiceId?: string;
  ttsBetterTtsBaseUrl?: string;
  ttsBetterTtsSpeaker?: string;
  ttsBetterTtsLanguage?: string;
  ttsBetterTtsInstruct?: string;
  ttsBetterTtsManaged?: boolean;
  ttsBetterTtsAutoStart?: boolean;
  ttsBetterTtsLaunchCommand?: string;
  ttsBetterTtsWorkingDirectory?: string;
  ttsSpeed?: number;
  ttsPitch?: number;
  ttsVolume?: number;
  ttsElevenStability?: number;
  ttsElevenSimilarityBoost?: number;
  ttsElevenStyle?: number;
  ttsElevenSpeakerBoost?: boolean;
  ttsAudioSink?: string;
  [key: string]: unknown;
}

export interface OverlayConfig {
  alertDurationMs?: number;
  alertPosition?: string;
  animationIn?: string;
  alertBgColor?: string;
  alertTextColor?: string;
  alertBorderColor?: string;
  alertFontSize?: number;
  alertBorderRadius?: number;
  jumpscareDurationMs?: number;
  jumpscareAudioOnly?: boolean;
  jumpscareVolume?: number;
  jumpscareFit?: string;
  jumpscareBgColor?: string;
  blockDurationMs?: number;
  blockWidthPct?: number;
  blockHeightPct?: number;
  blockXPct?: number;
  blockYPct?: number;
  blockBgColor?: string;
  blockText?: string;
  blockFontSize?: number;
  blockOpacity?: number;
  chatWidthPct?: number;
  chatHeightPct?: number;
  chatXPct?: number;
  chatYPct?: number;
  chatBgColor?: string;
  chatBorderColor?: string;
  chatTextColor?: string;
  chatUsernameColor?: string;
  chatMetaColor?: string;
  chatFontSize?: number;
  chatBorderRadius?: number;
  chatTransparentBg?: boolean;
  chatFadeSecs?: number;
  audienceChatEnabled?: boolean;
  broadcasterChatEnabled?: boolean;
  avatarsEnabled?: boolean;
  avatarsBackgroundImage?: string;
  avatarsBackgroundFit?: string;
  avatarsBackgroundSizePct?: number;
  avatarsBackgroundOpacity?: number;
  avatarsSpriteSizePx?: number;
  avatarsSpeedPxPerSec?: number;
  avatarsLaneYPct?: number;
  avatarsMaxViewers?: number;
  [key: string]: unknown;
}

export interface EventTypeEntry {
  type: string;
  description?: string;
  example?: Record<string, unknown>;
}

export interface RedeemItem {
  id: string;
  name: string;
  cost?: number;
  enabled?: boolean;
  cooldownSec?: number;
  builtInType?: string;
  description?: string;
  imageUrl?: string;
}

export interface Poll {
  id: string;
  question: string;
  options: Array<{ id: string; label: string; voteCount?: number }>;
  endsAt?: string;
  multiple?: boolean;
}

export interface Giveaway {
  id: string;
  prize: string;
  entries?: number;
  startsAt?: string;
  endsAt?: string;
  winnerId?: string;
  status?: string;
}

export interface ActivityEvent {
  id: string;
  type: string;
  username?: string;
  displayName?: string;
  message?: string;
  primaryAmount?: number;
  secondaryAmount?: number;
  timestamp: string;
}

export interface RealtimeEnvelope<T = unknown> {
  type: string;
  payload: T;
}
