import { config } from "../config.js";

const VELORA_API_BASE_URL = "https://api.velora.tv";

type SendChatOptions = {
  accessToken?: string;
  channelId?: string;
  enforceBotSender?: boolean;
};

type SendChatResult = {
  channelId: string;
  response: unknown;
  transport?: "oauth-chat" | "streamerbot-integration";
};

type BotConnection = {
  id?: string;
  username?: string;
  displayName?: string;
};

let cachedChannelId: string | null = null;
let cachedStreamerbotApiKey: string | null = null;
let cachedStreamerbotBotName: string | null = null;

async function ensureBotConnected(accessToken: string): Promise<BotConnection> {
  const response = await fetch(`${VELORA_API_BASE_URL}/api/integrations/oauth/bot/current`, {
    headers: {
      authorization: `Bearer ${accessToken}`,
      accept: "application/json"
    }
  });

  const raw = await response.text();
  if (!response.ok) {
    throw new Error(`Failed to fetch Velora bot status (${response.status}): ${raw}`);
  }

  let parsed: any = {};
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Failed to parse Velora bot status response");
  }

  if (!parsed?.connected) {
    throw new Error("No bot is attached for this app. Open the Bot tab and attach/create a bot first.");
  }

  return {
    id: typeof parsed?.bot?.id === "string" ? parsed.bot.id : undefined,
    username: typeof parsed?.bot?.username === "string" ? parsed.bot.username : undefined,
    displayName: typeof parsed?.bot?.displayName === "string" ? parsed.bot.displayName : undefined
  };
}

function extractSenderHint(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") {
    return null;
  }

  const obj = payload as Record<string, unknown>;
  const direct = obj.sentAs ?? obj.senderType ?? obj.sender ?? null;
  if (typeof direct === "string" && direct.trim()) {
    return direct.toLowerCase();
  }

  const author = obj.author;
  if (author && typeof author === "object") {
    const role = (author as Record<string, unknown>).role;
    if (typeof role === "string" && role.trim()) {
      return role.toLowerCase();
    }
  }

  return null;
}

function isSameBotIdentity(payload: unknown, expected: BotConnection): boolean {
  if (!payload || typeof payload !== "object" || !expected.id) {
    return false;
  }

  const obj = payload as Record<string, unknown>;
  const author = obj.author;
  if (!author || typeof author !== "object") {
    return false;
  }

  const authorObj = author as Record<string, unknown>;
  const authorId = typeof authorObj.id === "string" ? authorObj.id : null;
  return Boolean(authorId && authorId === expected.id);
}

async function sendViaStreamerbotIntegration(accessToken: string, message: string, bot?: BotConnection): Promise<unknown> {
  async function parseResponse(response: Response): Promise<{ ok: boolean; status: number; raw: string; parsed: unknown }> {
    const raw = await response.text();
    let parsed: unknown = null;
    try {
      parsed = raw ? JSON.parse(raw) : null;
    } catch {
      parsed = { raw };
    }
    return { ok: response.ok, status: response.status, raw, parsed };
  }

  async function ensureStreamerbotConfig(botName: string): Promise<void> {
    if (cachedStreamerbotBotName === botName) {
      return;
    }

    const configRes = await fetch(`${VELORA_API_BASE_URL}/api/integrations/streamerbot/config`, {
      method: "PUT",
      headers: {
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json",
        accept: "application/json"
      },
      body: JSON.stringify({ botName })
    });

    const parsed = await parseResponse(configRes);
    if (!parsed.ok) {
      throw new Error(`Failed to sync Streamerbot bot name (${parsed.status}): ${parsed.raw}`);
    }

    cachedStreamerbotBotName = botName;
  }

  async function resolveStreamerbotApiKey(preferredBotName: string): Promise<string> {
    await ensureStreamerbotConfig(preferredBotName);

    if (cachedStreamerbotApiKey) {
      return cachedStreamerbotApiKey;
    }

    const headers = {
      authorization: `Bearer ${accessToken}`,
      accept: "application/json"
    };

    const revealRes = await fetch(`${VELORA_API_BASE_URL}/api/integrations/streamerbot/config/api-key`, {
      method: "GET",
      headers
    });
    let reveal = await parseResponse(revealRes);

    const extractKey = (payload: unknown): string | null => {
      if (!payload || typeof payload !== "object") {
        return null;
      }
      const obj = payload as Record<string, unknown>;
      const key = obj.apiKey ?? obj.key ?? null;
      return typeof key === "string" && key.trim() ? key : null;
    };

    let apiKey = extractKey(reveal.parsed);
    if (apiKey) {
      cachedStreamerbotApiKey = apiKey;
      return apiKey;
    }

    // If key isn't available yet, regenerate one for this integration config.
    const regenRes = await fetch(`${VELORA_API_BASE_URL}/api/integrations/streamerbot/config/api-key`, {
      method: "POST",
      headers
    });
    const regen = await parseResponse(regenRes);
    if (!regen.ok) {
      throw new Error(`Failed to create Streamerbot API key (${regen.status}): ${regen.raw}`);
    }

    const revealAfterSetupRes = await fetch(`${VELORA_API_BASE_URL}/api/integrations/streamerbot/config/api-key`, {
      method: "GET",
      headers
    });
    reveal = await parseResponse(revealAfterSetupRes);
    apiKey = extractKey(reveal.parsed);

    if (!apiKey) {
      throw new Error(`Failed to resolve Streamerbot API key (${reveal.status}): ${reveal.raw}`);
    }

    cachedStreamerbotApiKey = apiKey;
    return apiKey;
  }

  const preferredBotName = bot?.displayName?.trim() || bot?.username?.trim() || "VeloraBot";
  const apiKey = await resolveStreamerbotApiKey(preferredBotName);

  const sendAttempts: Array<HeadersInit> = [
    {
      "x-api-key": apiKey,
      "content-type": "application/json",
      accept: "application/json"
    },
    {
      "x-api-key": apiKey,
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
      accept: "application/json"
    },
    {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
      accept: "application/json"
    }
  ];

  let lastStatus = 0;
  let lastRaw = "";
  for (const headers of sendAttempts) {
    const response = await fetch(`${VELORA_API_BASE_URL}/api/integrations/streamerbot/message`, {
      method: "POST",
      headers,
      body: JSON.stringify({ message })
    });
    const parsed = await parseResponse(response);
    if (parsed.ok) {
      return parsed.parsed;
    }
    lastStatus = parsed.status;
    lastRaw = parsed.raw;
  }

  throw new Error(`Streamerbot integration send failed (${lastStatus}): ${lastRaw}`);
}

async function resolveDefaultChannelId(accessToken: string): Promise<string> {
  if (cachedChannelId) {
    return cachedChannelId;
  }

  const response = await fetch(`${VELORA_API_BASE_URL}/api/integrations/oauth/me`, {
    headers: {
      authorization: `Bearer ${accessToken}`,
      accept: "application/json"
    }
  });

  const raw = await response.text();
  if (!response.ok) {
    throw new Error(`Failed to resolve Velora channel identity (${response.status}): ${raw}`);
  }

  let parsed: any = {};
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Failed to parse Velora oauth/me response");
  }

  const discoveredChannelId =
    parsed?.channel?.id ??
    parsed?.channelId ??
    parsed?.user?.channelId ??
    parsed?.user?.id ??
    parsed?.id;

  if (!discoveredChannelId || typeof discoveredChannelId !== "string") {
    throw new Error("Unable to determine channel id from Velora oauth/me response");
  }

  cachedChannelId = discoveredChannelId;
  return discoveredChannelId;
}

async function sendViaOAuthChat(
  accessToken: string,
  channelId: string,
  text: string,
  connectedBot: BotConnection,
  enforceBotSender = true,
  primaryErrorMessage?: string
): Promise<SendChatResult> {
  const response = await fetch(
    `${VELORA_API_BASE_URL}/api/integrations/oauth/chat/channels/${encodeURIComponent(channelId)}/messages`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json",
        accept: "application/json"
      },
      body: JSON.stringify({ message: text })
    }
  );

  if (!response.ok) {
    const raw = await response.text();
    const prefix = primaryErrorMessage ? `Primary transport failed (${primaryErrorMessage}); ` : "";
    throw new Error(`${prefix}OAuth chat send failed (${response.status}): ${raw}`);
  }

  let parsed: unknown = null;
  try {
    parsed = await response.json();
  } catch {
    parsed = null;
  }

  const sentAs = extractSenderHint(parsed);
  const senderExplicitlyNonBot = Boolean(sentAs && sentAs !== "bot" && sentAs !== "third_party");
  const senderIdentityMismatch = Boolean(connectedBot.id) && !isSameBotIdentity(parsed, connectedBot) && Boolean((parsed as any)?.author?.id);

  if (enforceBotSender && (senderExplicitlyNonBot || senderIdentityMismatch)) {
    const senderLabel = sentAs ?? "unknown";
    const prefix = primaryErrorMessage ? `Primary transport failed (${primaryErrorMessage}); ` : "";
    throw new Error(`${prefix}OAuth chat sent as \"${senderLabel}\" instead of bot.`);
  }

  return {
    channelId,
    response: parsed,
    transport: "oauth-chat"
  };
}

export async function sendChatMessage(channel: string, text: string, options: SendChatOptions = {}): Promise<SendChatResult> {
  if (!text.trim()) {
    throw new Error("Cannot send empty chat message");
  }

  if (!options.accessToken) {
    throw new Error("Velora OAuth access token is missing; connect your account first");
  }

  const connectedBot = await ensureBotConnected(options.accessToken);

  const channelId =
    options.channelId ||
    (channel && channel !== "main" ? channel : undefined) ||
    (await resolveDefaultChannelId(options.accessToken));

  const enforceBotSender = options.enforceBotSender ?? true;
  const strategy = config.VELORA_CHAT_SEND_STRATEGY;

  const tryOAuth = async (primaryErrorMessage?: string): Promise<SendChatResult> =>
    sendViaOAuthChat(options.accessToken!, channelId, text, connectedBot, enforceBotSender, primaryErrorMessage);

  const tryStreamerbot = async (): Promise<SendChatResult> => {
    const response = await sendViaStreamerbotIntegration(options.accessToken!, text, connectedBot);
    return {
      channelId,
      response,
      transport: "streamerbot-integration"
    };
  };

  if (strategy === "oauth-only") {
    return tryOAuth();
  }

  if (strategy === "streamerbot-only") {
    return tryStreamerbot();
  }

  if (strategy === "streamerbot-first") {
    try {
      return await tryStreamerbot();
    } catch (primaryError) {
      const primaryErrorMessage = primaryError instanceof Error ? primaryError.message : String(primaryError);
      return tryOAuth(primaryErrorMessage);
    }
  }

  // Default: oauth-first
  try {
    return await tryOAuth();
  } catch (primaryError) {
    const primaryErrorMessage = primaryError instanceof Error ? primaryError.message : String(primaryError);
    try {
      return await tryStreamerbot();
    } catch (fallbackError) {
      const fallbackErrorMessage = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
      throw new Error(`Primary transport failed (${primaryErrorMessage}); Streamerbot fallback failed (${fallbackErrorMessage})`);
    }
  }
}
