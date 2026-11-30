import { useEffect, useMemo, useRef, useState } from "react";
import type { ActivityEvent, AuthStatus, ChatMessage, Giveaway, Poll, RealtimeEnvelope } from "../lib/types";

type ChatPanelProps = {
  connected: boolean;
  realtime: RealtimeEnvelope | null;
  authConnected: boolean;
  auth: AuthStatus | null;
};

type SlashCommandItem = {
  command: string;
  usage: string;
  description: string;
};

type SenderTrace = {
  channelId: string;
  channelUsername: string;
  oauthUsername: string;
  oauthDisplayName: string;
  botConnected: boolean;
  botId: string;
  botUsername: string;
  botDisplayName: string;
};

function toRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function parseBoolean(value: unknown): boolean | null {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    return value !== 0;
  }
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["true", "1", "yes", "y", "on", "connected", "active"].includes(normalized)) {
      return true;
    }
    if (["false", "0", "no", "n", "off", "disconnected", "inactive"].includes(normalized)) {
      return false;
    }
  }
  return null;
}

function extractSenderHint(payload: unknown): string | null {
  const obj = toRecord(payload);
  if (!obj) {
    return null;
  }

  const direct = obj.sentAs ?? obj.senderType ?? obj.sender ?? obj.role ?? null;
  if (typeof direct === "string" && direct.trim()) {
    return direct.toLowerCase();
  }

  const author = toRecord(obj.author);
  if (!author) {
    return null;
  }

  const role = author.role;
  if (typeof role === "string" && role.trim()) {
    return role.toLowerCase();
  }

  return null;
}

function extractAuthorIdentity(payload: unknown): { id: string; username: string; displayName: string } {
  const obj = toRecord(payload);
  const author = toRecord(obj?.author);
  return {
    id: typeof author?.id === "string" ? author.id : "",
    username: typeof author?.username === "string" ? author.username : "",
    displayName: typeof author?.displayName === "string" ? author.displayName : ""
  };
}

// Deterministic per-user color from username string
function hashUsernameColor(name: string): string {
  const str = (name || "").toLowerCase();
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = str.charCodeAt(i) + ((hash << 5) - hash);
  }
  const hue = ((hash % 360) + 360) % 360;
  return `hsl(${hue}, 70%, 65%)`;
}

// Flatten Velora's potentially nested SSE payload to a single object.
// Velora wraps the chat data under a `.data` key on some event types.
function flattenChatPayload(raw: Record<string, unknown>): Record<string, unknown> {
  if (raw.data && typeof raw.data === "object" && !Array.isArray(raw.data)) {
    // Merge: top-level keys that exist take priority (e.g. the event `type` field),
    // but the nested data keys fill in missing fields.
    return { ...(raw.data as Record<string, unknown>), ...raw };
  }
  return raw;
}

function asChatMessage(payload: unknown): ChatMessage | null {
  if (!payload || typeof payload !== "object") {
    return null;
  }

  const maybe = flattenChatPayload(payload as Record<string, unknown>);
  // Velora events may use message, content, text, or body
  const message =
    typeof maybe.message === "string" ? maybe.message :
    typeof maybe.content === "string" ? maybe.content :
    typeof maybe.text === "string" ? maybe.text :
    typeof maybe.body === "string" ? maybe.body :
    null;
  if (!message) {
    return null;
  }

  const userObj = maybe.user && typeof maybe.user === "object"
    ? (maybe.user as Record<string, unknown>)
    : {};
  const authorObj = maybe.author && typeof maybe.author === "object"
    ? (maybe.author as Record<string, unknown>)
    : {};
  const color =
    (typeof maybe.accent === "string" && maybe.accent ? maybe.accent : "")
    || (typeof maybe.color === "string" && maybe.color ? maybe.color : "")
    || (typeof maybe.nameColor === "string" && maybe.nameColor ? maybe.nameColor : "")
    || (typeof maybe.accentColor === "string" && maybe.accentColor ? maybe.accentColor : "")
    || (typeof userObj.accent === "string" && userObj.accent ? userObj.accent : "")
    || (typeof userObj.color === "string" && userObj.color ? userObj.color : "")
    || (typeof userObj.nameColor === "string" && userObj.nameColor ? userObj.nameColor : "")
    || (typeof userObj.accentColor === "string" && userObj.accentColor ? userObj.accentColor : "")
    || (typeof authorObj.accent === "string" && authorObj.accent ? authorObj.accent : "")
    || (typeof authorObj.color === "string" && authorObj.color ? authorObj.color : "")
    || (typeof authorObj.nameColor === "string" && authorObj.nameColor ? authorObj.nameColor : "")
    || (typeof authorObj.accentColor === "string" && authorObj.accentColor ? authorObj.accentColor : "");

  return {
    id: typeof maybe.id === "string" ? maybe.id
      : typeof maybe.messageId === "string" ? maybe.messageId
      : `rt-${Date.now()}-${Math.random()}`,
    message,
    ...(typeof maybe.displayName === "string" ? { displayName: maybe.displayName } : {}),
    ...(typeof maybe.username === "string" ? { username: maybe.username } : {}),
    ...(typeof maybe.userId === "string" ? { userId: maybe.userId } : {}),
    timestamp: typeof maybe.timestamp === "string" ? maybe.timestamp : new Date().toISOString(),
    isBot: Boolean(maybe.isBot) || Boolean(maybe.isBotMessage),
    ...(Array.isArray(maybe.userRoles) ? { userRoles: maybe.userRoles as string[] } : {}),
    ...(color ? { color } : {})
  };
}

function messageFingerprint(message: ChatMessage): string {
  return [
    message.username || "",
    message.displayName || "",
    message.message,
    message.timestamp || ""
  ].join("|");
}

function mergeMessages(existing: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const byId = new Map<string, ChatMessage>();
  const byFingerprint = new Map<string, ChatMessage>();

  for (const msg of [...existing, ...incoming]) {
    const fingerprint = messageFingerprint(msg);
    if (msg.id) {
      byId.set(msg.id, msg);
    } else {
      byFingerprint.set(fingerprint, msg);
    }
  }

  const merged = [...byId.values(), ...byFingerprint.values()]
    .sort((a, b) => {
      const at = a.timestamp ? Date.parse(a.timestamp) : 0;
      const bt = b.timestamp ? Date.parse(b.timestamp) : 0;
      return at - bt;
    });

  return merged;
}

function normalizeSlashCommands(payload: unknown): SlashCommandItem[] {
  const toArray = (input: unknown): unknown[] => {
    if (Array.isArray(input)) {
      return input;
    }
    if (!input || typeof input !== "object") {
      return [];
    }
    const row = input as Record<string, unknown>;
    if (Array.isArray(row.data)) {
      return row.data;
    }
    if (Array.isArray(row.commands)) {
      return row.commands;
    }
    if (row.data && typeof row.data === "object") {
      const nested = row.data as Record<string, unknown>;
      if (Array.isArray(nested.commands)) {
        return nested.commands;
      }
      if (Array.isArray(nested.items)) {
        return nested.items;
      }
    }
    if (Array.isArray(row.items)) {
      return row.items;
    }
    if (Array.isArray(row.results)) {
      return row.results;
    }
    const values = Object.values(row);
    if (values.length > 0 && values.every((value) => value && typeof value === "object" && !Array.isArray(value))) {
      return values;
    }
    return [];
  };

  const rows = toArray(payload);
  const parsed = rows
    .map((item) => {
      if (!item || typeof item !== "object") {
        return null;
      }
      const row = item as Record<string, unknown>;
      const commandRaw =
        (typeof row.command === "string" && row.command ? row.command : "")
        || (typeof row.name === "string" && row.name ? row.name : "")
        || (typeof row.trigger === "string" && row.trigger ? row.trigger : "");

      if (!commandRaw) {
        return null;
      }

      const normalizedCommand = commandRaw.startsWith("/") ? commandRaw : `/${commandRaw}`;
      const usageRaw =
        (typeof row.usage === "string" && row.usage ? row.usage : "")
        || (typeof row.syntax === "string" && row.syntax ? row.syntax : "")
        || (typeof row.example === "string" && row.example ? row.example : "");
      const usage = usageRaw.trim();
      const description =
        (typeof row.description === "string" && row.description ? row.description : "")
        || (typeof row.summary === "string" && row.summary ? row.summary : "")
        || (typeof row.helpText === "string" && row.helpText ? row.helpText : "");

      return {
        command: normalizedCommand,
        usage,
        description: description.trim()
      } as SlashCommandItem;
    })
    .filter((item): item is SlashCommandItem => Boolean(item));

  parsed.sort((a, b) => a.command.localeCompare(b.command));
  return parsed;
}

export function ChatPanel({ connected, realtime, authConnected, auth }: ChatPanelProps) {
  const [showActivity, setShowActivity] = useState(false);
  const [showPollModal, setShowPollModal] = useState(false);
  const [showGiveawayModal, setShowGiveawayModal] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activePoll, setActivePoll] = useState<Poll | null>(null);
  const [activeGiveaway, setActiveGiveaway] = useState<Giveaway | null>(null);
  const [activityFeed, setActivityFeed] = useState<ActivityEvent[]>([]);
  const [loadingPoll, setLoadingPoll] = useState(false);
  const [loadingGiveaway, setLoadingGiveaway] = useState(false);
  const [resolvedUsername, setResolvedUsername] = useState<string>("");
  const [creatingPoll, setCreatingPoll] = useState(false);
  const [creatingGiveaway, setCreatingGiveaway] = useState(false);
  const [viewerColorMap, setViewerColorMap] = useState<Record<string, string>>({});
  const [isPinnedToBottom, setIsPinnedToBottom] = useState(true);
  const [unseenCount, setUnseenCount] = useState(0);
  const [slashCommands, setSlashCommands] = useState<SlashCommandItem[]>([]);
  const [slashSelectedIndex, setSlashSelectedIndex] = useState(0);
  const [loadingSlashCommands, setLoadingSlashCommands] = useState(false);
  const [senderTrace, setSenderTrace] = useState<SenderTrace | null>(null);
  const [loadingSenderTrace, setLoadingSenderTrace] = useState(false);
  const messagesListRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const previousMessageCountRef = useRef(0);

  const [pollQuestion, setPollQuestion] = useState("");
  const [pollOptions, setPollOptions] = useState<string[]>(["Option 1", "Option 2"]);
  const [pollDurationSec, setPollDurationSec] = useState(120);
  const [pollMultiple, setPollMultiple] = useState(false);

  const [giveawayTitle, setGiveawayTitle] = useState("");
  const [giveawayDescription, setGiveawayDescription] = useState("");
  const [giveawayEligibility, setGiveawayEligibility] = useState<"everyone" | "followers" | "subscribers">("everyone");
  const [giveawayEntryMethod, setGiveawayEntryMethod] = useState<"button" | "hashtag">("button");
  const [giveawayWinners, setGiveawayWinners] = useState(1);
  const [giveawayDurationSec, setGiveawayDurationSec] = useState(300);
  const [giveawayAutoDraw, setGiveawayAutoDraw] = useState(true);

  const accessToken = typeof auth?.accessToken === "string" ? auth.accessToken : "";
  const channelId = typeof auth?.channelId === "string" ? auth.channelId : "";
  const channelUsername = typeof auth?.channelUsername === "string" ? auth.channelUsername : "";

  const veloraJson = async <T,>(path: string, init?: RequestInit): Promise<T> => {
    if (!accessToken) {
      throw new Error("Missing access token. Please sign in again.");
    }

    const response = await fetch(`https://api.velora.tv${path}`, {
      ...init,
      headers: {
        accept: "application/json",
        authorization: `Bearer ${accessToken}`,
        ...(init?.body ? { "content-type": "application/json" } : {}),
        ...(init?.headers || {})
      }
    });

    const text = await response.text();
    const payload = text ? (JSON.parse(text) as T & { error?: string; message?: string }) : ({} as T & { error?: string; message?: string });
    if (!response.ok) {
      throw new Error(payload?.error || payload?.message || `Velora API request failed (${response.status})`);
    }
    return payload as T;
  };

  const normalizeChatMessages = (input: unknown): ChatMessage[] => {
    if (!Array.isArray(input)) {
      return [];
    }

    return input
      .map((raw, index) => {
        if (!raw || typeof raw !== "object") {
          return null;
        }
        const item = flattenChatPayload(raw as Record<string, unknown>);
        const userObj = item.user && typeof item.user === "object"
          ? (item.user as Record<string, unknown>)
          : null;
        const message =
          typeof item.message === "string" ? item.message :
          typeof item.content === "string" ? item.content :
          typeof item.text === "string" ? item.text :
          typeof item.body === "string" ? item.body :
          "";
        if (!message) {
          return null;
        }
        const color =
          (typeof item.accent === "string" && item.accent ? item.accent : "")
          || (typeof item.color === "string" && item.color ? item.color : "")
          || (typeof item.nameColor === "string" && item.nameColor ? item.nameColor : "")
          || (typeof item.accentColor === "string" && item.accentColor ? item.accentColor : "")
          || (typeof userObj?.accent === "string" && userObj.accent ? userObj.accent : "")
          || (typeof userObj?.color === "string" && userObj.color ? userObj.color : "")
          || (typeof userObj?.nameColor === "string" && userObj.nameColor ? userObj.nameColor : "")
          || (typeof userObj?.accentColor === "string" && userObj.accentColor ? userObj.accentColor : "");
        const id = typeof item.id === "string"
          ? item.id
          : typeof item.messageId === "string"
            ? item.messageId
            : `history-${index}-${Date.now()}`;

        return {
          id,
          message,
          ...(typeof item.username === "string" ? { username: item.username } : {}),
          ...(typeof item.displayName === "string" ? { displayName: item.displayName } : {}),
          ...(typeof item.timestamp === "string" ? { timestamp: item.timestamp } : {}),
          ...(typeof item.userId === "string" ? { userId: item.userId } : {}),
          ...(Boolean(item.isBot) || Boolean(item.isBotMessage) ? { isBot: true as const } : {}),
          ...(Array.isArray(item.userRoles) ? { userRoles: item.userRoles as string[] } : {}),
          ...(color ? { color } : {})
        } as ChatMessage;
      })
      .filter((item): item is ChatMessage => item !== null);
  };

  const getStreamUsername = async (): Promise<string> => {
    if (resolvedUsername) {
      return resolvedUsername;
    }

    if (channelUsername.trim()) {
      const next = channelUsername.trim();
      setResolvedUsername(next);
      return next;
    }

    const me = await veloraJson<Record<string, unknown>>("/api/integrations/oauth/me");
    const channel = me.channel && typeof me.channel === "object" ? (me.channel as Record<string, unknown>) : null;
    const usernameFromMe = typeof channel?.username === "string"
      ? channel.username
      : typeof me.username === "string"
        ? me.username
        : "";

    if (usernameFromMe.trim()) {
      const next = usernameFromMe.trim();
      setResolvedUsername(next);
      return next;
    }

    throw new Error("Unable to resolve channel username from Velora auth context.");
  };

  const getStreamIdentifiers = async (): Promise<string[]> => {
    const ids = new Set<string>();
    if (channelUsername.trim()) ids.add(channelUsername.trim());
    if (resolvedUsername.trim()) ids.add(resolvedUsername.trim());
    if (channelId.trim()) ids.add(channelId.trim());

    try {
      const username = await getStreamUsername();
      if (username.trim()) ids.add(username.trim());
    } catch {
      // ignore and use current candidates
    }

    return [...ids].filter(Boolean);
  };

  const streamRequest = async <T,>(buildPath: (identifier: string) => string, init?: RequestInit): Promise<T> => {
    const identifiers = await getStreamIdentifiers();
    if (identifiers.length === 0) {
      throw new Error("Unable to resolve stream identifier from auth context.");
    }

    let lastError: unknown = null;
    for (const identifier of identifiers) {
      try {
        return await veloraJson<T>(buildPath(identifier), init);
      } catch (error) {
        lastError = error;
      }
    }

    throw lastError instanceof Error ? lastError : new Error("Stream request failed.");
  };

  const loadSlashCommands = async () => {
    if (!authConnected || !accessToken) {
      setSlashCommands([]);
      return;
    }

    setLoadingSlashCommands(true);
    try {
      const candidatePaths = [
        channelId ? `/api/chat/slash-commands?channelId=${encodeURIComponent(channelId)}` : "",
        channelUsername ? `/api/chat/slash-commands?channelId=${encodeURIComponent(channelUsername)}` : "",
        "/api/chat/slash-commands"
      ].filter(Boolean);

      let resolvedCommands: SlashCommandItem[] = [];
      for (const path of candidatePaths) {
        try {
          const payload = await veloraJson<unknown>(path);
          const normalized = normalizeSlashCommands(payload);
          if (normalized.length > 0) {
            resolvedCommands = normalized;
            break;
          }
        } catch {
          // Try the next supported context.
        }
      }

      setSlashCommands(resolvedCommands);
    } catch {
      setSlashCommands([]);
    } finally {
      setLoadingSlashCommands(false);
    }
  };

  const loadSenderTrace = async () => {
    if (!authConnected || !accessToken) {
      setSenderTrace(null);
      return;
    }

    setLoadingSenderTrace(true);
    try {
      const [mePayload, botCurrentPayload] = await Promise.all([
        veloraJson<Record<string, unknown>>("/api/integrations/oauth/me"),
        veloraJson<Record<string, unknown>>("/api/integrations/oauth/bot/current")
      ]);

      const meRoot = toRecord(mePayload.data) || mePayload;
      const meChannel = toRecord(meRoot.channel);

      const botRoot = toRecord(botCurrentPayload.data) || botCurrentPayload;
      const botCurrent = toRecord(botRoot.current) || botRoot;
      const bot =
        toRecord(botCurrent.bot)
        || toRecord(botCurrent.currentBot)
        || toRecord(botCurrent.connectedBot)
        || toRecord(botRoot.bot);

      const connectedCandidates = [
        botCurrent.connected,
        botCurrent.isConnected,
        botCurrent.active,
        botRoot.connected,
        botRoot.isConnected,
        botRoot.active
      ];
      const parsedConnected = connectedCandidates
        .map((value) => parseBoolean(value))
        .find((value): value is boolean => value !== null);

      const botId =
        (typeof bot?.id === "string" && bot.id)
        || (typeof botCurrent.botId === "string" && botCurrent.botId)
        || (typeof botRoot.botId === "string" && botRoot.botId)
        || "";
      const botUsername =
        (typeof bot?.username === "string" && bot.username)
        || (typeof botCurrent.botUsername === "string" && botCurrent.botUsername)
        || (typeof botRoot.botUsername === "string" && botRoot.botUsername)
        || "";
      const botDisplayName =
        (typeof bot?.displayName === "string" && bot.displayName)
        || (typeof botCurrent.botDisplayName === "string" && botCurrent.botDisplayName)
        || (typeof botRoot.botDisplayName === "string" && botRoot.botDisplayName)
        || "";

      setSenderTrace({
        channelId: channelId || (typeof meChannel?.id === "string" ? meChannel.id : ""),
        channelUsername: channelUsername || (typeof meChannel?.username === "string" ? meChannel.username : ""),
        oauthUsername: typeof meRoot.username === "string" ? meRoot.username : "",
        oauthDisplayName: typeof meRoot.displayName === "string" ? meRoot.displayName : "",
        botConnected: parsedConnected ?? false,
        botId,
        botUsername,
        botDisplayName
      });

      // Inject own-account accent colors into the viewer color map so that
      // messages sent from this app show the correct name color.
      const ownColorEntries: Record<string, string> = {};
      const pickAccent = (obj: Record<string, unknown> | null | undefined): string => {
        if (!obj) return "";
        return (
          (typeof obj.accent === "string" && obj.accent ? obj.accent : "")
          || (typeof obj.accentColor === "string" && obj.accentColor ? obj.accentColor : "")
          || (typeof obj.color === "string" && obj.color ? obj.color : "")
          || (typeof obj.nameColor === "string" && obj.nameColor ? obj.nameColor : "")
        );
      };
      const oauthAccent = pickAccent(meRoot) || pickAccent(toRecord(meRoot.channel));
      if (oauthAccent) {
        const oauthUser = (typeof meRoot.username === "string" ? meRoot.username : "").trim().toLowerCase();
        const oauthDisp = (typeof meRoot.displayName === "string" ? meRoot.displayName : "").trim().toLowerCase();
        if (oauthUser) ownColorEntries[oauthUser] = oauthAccent;
        if (oauthDisp) ownColorEntries[oauthDisp] = oauthAccent;
      }
      const botAccent = pickAccent(bot) || pickAccent(botCurrent);
      if (botAccent) {
        const bUser = botUsername.trim().toLowerCase();
        const bDisp = botDisplayName.trim().toLowerCase();
        if (bUser) ownColorEntries[bUser] = botAccent;
        if (bDisp) ownColorEntries[bDisp] = botAccent;
      }
      if (Object.keys(ownColorEntries).length > 0) {
        setViewerColorMap((prev) => ({ ...prev, ...ownColorEntries }));
      }
    } catch {
      setSenderTrace(null);
    } finally {
      setLoadingSenderTrace(false);
    }
  };

  const loadHistory = async (options?: { silent?: boolean }) => {
    const silent = Boolean(options?.silent);
    if (!channelId) {
      setMessages([]);
      return;
    }
    if (!silent) {
      setLoadingHistory(true);
      setError(null);
    }
    try {
      const history = await veloraJson<{ messages?: unknown[]; data?: { messages?: unknown[] } }>(
        `/api/chat/channels/${encodeURIComponent(channelId)}/history?limit=120`
      );
      const rawMessages = Array.isArray(history.messages)
        ? history.messages
        : Array.isArray(history.data?.messages)
          ? history.data.messages
          : [];
      const normalized = normalizeChatMessages(rawMessages);
      if (rawMessages.length === 0) {
        setMessages([]);
      } else {
        setMessages((prev) => mergeMessages(prev, normalized).slice(-120));
      }
    } catch (err) {
      if (!silent) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (!silent) {
        setLoadingHistory(false);
      }
    }
  };

  const loadPoll = async () => {
    setLoadingPoll(true);
    try {
      const payload = await streamRequest<Record<string, unknown>>(
        (identifier) => `/api/streams/${encodeURIComponent(identifier)}/polls/active`
      );
      const raw = (payload.poll ?? payload.data ?? payload) as Record<string, unknown> | null;
      if (!raw || typeof raw !== "object") {
        setActivePoll(null);
      } else {
        const optionsRaw = Array.isArray(raw.options) ? raw.options : [];
        const options = optionsRaw
          .map((opt, index) => {
            if (!opt || typeof opt !== "object") return null;
            const item = opt as Record<string, unknown>;
            const id = typeof item.id === "string" ? item.id : `option-${index}`;
            const label = typeof item.label === "string"
              ? item.label
              : typeof item.text === "string"
                ? item.text
                : `Option ${index + 1}`;
            const voteCount = typeof item.voteCount === "number"
              ? item.voteCount
              : typeof item.votes === "number"
                ? item.votes
                : 0;
            return { id, label, voteCount };
          })
          .filter((item): item is { id: string; label: string; voteCount: number } => Boolean(item));

        setActivePoll({
          id: typeof raw.id === "string" ? raw.id : "",
          question: typeof raw.question === "string" ? raw.question : "Active Poll",
          options,
          ...(typeof raw.endsAt === "string" ? { endsAt: raw.endsAt } : {}),
          ...(typeof raw.multiple === "boolean" ? { multiple: raw.multiple } : {})
        });
      }
    } catch (err) {
      setActivePoll(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingPoll(false);
    }
  };

  const loadGiveaway = async () => {
    setLoadingGiveaway(true);
    try {
      const payload = await streamRequest<Record<string, unknown>>(
        (identifier) => `/api/streams/${encodeURIComponent(identifier)}/giveaways/active`
      );
      const raw = (payload.giveaway ?? payload.data ?? payload) as Record<string, unknown> | null;
      if (!raw || typeof raw !== "object") {
        setActiveGiveaway(null);
      } else {
        setActiveGiveaway({
          id: typeof raw.id === "string" ? raw.id : "",
          prize: typeof raw.prize === "string" ? raw.prize : "Giveaway",
          ...(typeof raw.entries === "number" ? { entries: raw.entries } : {}),
          ...(typeof raw.startsAt === "string" ? { startsAt: raw.startsAt } : {}),
          ...(typeof raw.endsAt === "string" ? { endsAt: raw.endsAt } : {}),
          ...(typeof raw.status === "string" ? { status: raw.status } : {})
        });
      }
    } catch (err) {
      setActiveGiveaway(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingGiveaway(false);
    }
  };

  const loadActivityFeed = async () => {
    if (!accessToken) {
      setActivityFeed([]);
      return;
    }
    try {
      const payload = await veloraJson<{ activities?: unknown[]; items?: unknown[]; data?: { activities?: unknown[]; items?: unknown[] } }>(
        "/api/dashboard/recent-activity?limit=30"
      );
      const raw = Array.isArray(payload.activities)
        ? payload.activities
        : Array.isArray(payload.items)
          ? payload.items
          : Array.isArray(payload.data?.activities)
            ? payload.data.activities
            : Array.isArray(payload.data?.items)
              ? payload.data.items
              : [];
      const mapped = raw
        .map((item, index) => {
          if (!item || typeof item !== "object") {
            return null;
          }
          const row = item as Record<string, unknown>;
          const id = typeof row.id === "string" ? row.id : `activity-${index}-${Date.now()}`;
          const type = typeof row.eventType === "string"
            ? row.eventType
            : typeof row.type === "string"
              ? row.type
              : "activity";
          const message = typeof row.message === "string"
            ? row.message
            : typeof row.title === "string"
              ? row.title
              : "";
          const username = typeof row.user === "string"
            ? row.user
            : typeof row.username === "string"
              ? row.username
              : undefined;
          const timestamp = typeof row.timestamp === "string"
            ? row.timestamp
            : typeof row.createdAt === "string"
              ? row.createdAt
              : new Date().toISOString();
          return {
            id,
            type,
            ...(message ? { message } : {}),
            ...(username ? { username, displayName: username } : {}),
            timestamp
          } as ActivityEvent;
        })
        .filter((item): item is ActivityEvent => Boolean(item));
      setActivityFeed(mapped.slice(-30));
    } catch {
      setActivityFeed([]);
    }
  };

  const loadViewerColors = async () => {
    if (!channelId) {
      setViewerColorMap({});
      return;
    }

    try {
      const payload = await veloraJson<{ chatters?: unknown[]; data?: { chatters?: unknown[] } }>(
        `/api/chat/channels/${encodeURIComponent(channelId)}/viewers`
      );
      const chatters = Array.isArray(payload.chatters)
        ? payload.chatters
        : Array.isArray(payload.data?.chatters)
          ? payload.data.chatters
          : [];

      const nextMap: Record<string, string> = {};
      for (const chatter of chatters) {
        if (!chatter || typeof chatter !== "object") {
          continue;
        }
        const row = chatter as Record<string, unknown>;
        const accent =
          (typeof row.accent === "string" && row.accent ? row.accent : "")
          || (typeof row.accentColor === "string" && row.accentColor ? row.accentColor : "")
          || (typeof row.color === "string" && row.color ? row.color : "");
        if (!accent) {
          continue;
        }
        const username = typeof row.username === "string" ? row.username.trim().toLowerCase() : "";
        const displayName = typeof row.displayName === "string" ? row.displayName.trim().toLowerCase() : "";
        if (username) {
          nextMap[username] = accent;
        }
        if (displayName) {
          nextMap[displayName] = accent;
        }
      }

      setViewerColorMap(nextMap);
    } catch {
      // Keep prior colors if endpoint is temporarily unavailable.
    }
  };

  useEffect(() => {
    if (!authConnected) {
      setMessages([]);
      setViewerColorMap({});
      setSlashCommands([]);
      setSenderTrace(null);
      return;
    }
    void loadHistory();
    void loadViewerColors();
    void loadPoll();
    void loadGiveaway();
    void loadActivityFeed();
    void loadSlashCommands();
    void loadSenderTrace();
  }, [authConnected, accessToken, channelId, channelUsername]);

  useEffect(() => {
    if (!authConnected) {
      return;
    }

    const timer = window.setInterval(() => {
      // Backfill chat history even when SSE is connected to catch missed events
      // or payload shapes that don't map cleanly to realtime envelopes.
      void loadHistory({ silent: true });
      void loadViewerColors();
      // Keep light fallback polling for non-chat resources.
      void loadPoll();
      void loadGiveaway();
      void loadSenderTrace();
      if (showActivity) {
        void loadActivityFeed();
      }
    }, 8000);

    return () => window.clearInterval(timer);
  }, [authConnected, showActivity, accessToken, channelId, channelUsername, resolvedUsername, connected]);

  const slashQuery = useMemo(() => {
    const value = draft.trimStart();
    if (!value.startsWith("/")) {
      return "";
    }
    const withoutPrefix = value.slice(1);
    const firstToken = withoutPrefix.split(/\s+/)[0] || "";
    return firstToken.toLowerCase();
  }, [draft]);

  const filteredSlashCommands = useMemo(() => {
    if (!slashQuery) {
      return slashCommands;
    }
    return slashCommands.filter((item) => item.command.slice(1).toLowerCase().startsWith(slashQuery));
  }, [slashCommands, slashQuery]);

  const slashMenuOpen = useMemo(() => {
    const value = draft.trimStart();
    return value.startsWith("/") && (loadingSlashCommands || filteredSlashCommands.length > 0 || slashCommands.length === 0);
  }, [draft, filteredSlashCommands.length, loadingSlashCommands, slashCommands.length]);

  useEffect(() => {
    setSlashSelectedIndex(0);
  }, [slashQuery, filteredSlashCommands.length]);

  useEffect(() => {
    if (!authConnected || !draft.trimStart().startsWith("/") || loadingSlashCommands || slashCommands.length > 0) {
      return;
    }
    void loadSlashCommands();
  }, [authConnected, draft, loadingSlashCommands, slashCommands.length, accessToken, channelId, channelUsername]);

  const insertSlashCommand = (item: SlashCommandItem) => {
    const usageTail = item.usage.startsWith(item.command)
      ? item.usage.slice(item.command.length).trim()
      : item.usage;
    const inserted = usageTail ? `${item.command} ${usageTail}` : `${item.command} `;
    setDraft(inserted);
    window.requestAnimationFrame(() => {
      if (inputRef.current) {
        inputRef.current.focus();
        const end = inserted.length;
        inputRef.current.setSelectionRange(end, end);
      }
    });
  };

  const runSlashCommand = async (message: string): Promise<boolean> => {
    if (!message.startsWith("/")) {
      return false;
    }

    const [token] = message.split(/\s+/, 1);
    if (!token) return false;
    const command = token.toLowerCase();

    if (command === "/clear" || command === "/cls") {
      if (!channelId) {
        throw new Error("Missing channel context. Please reconnect your account.");
      }
      await veloraJson<Record<string, unknown>>(
        `/api/chat/channels/${encodeURIComponent(channelId)}/clear`,
        { method: "POST" }
      );
      setMessages([]);
      setUnseenCount(0);
      setDraft("");
      void loadHistory({ silent: true });
      return true;
    }

    return false;
  };

  useEffect(() => {
    if (!authConnected || !realtime) {
      return;
    }

    const normalizedType = String(realtime.type || "").toLowerCase();

    const payloadObject = realtime.payload && typeof realtime.payload === "object"
      ? (realtime.payload as Record<string, unknown>)
      : null;
    const payloadEventType = payloadObject && typeof payloadObject.event === "string"
      ? payloadObject.event.toLowerCase()
      : "";
    const payloadAction = payloadObject && typeof payloadObject.action === "string"
      ? payloadObject.action.toLowerCase()
      : "";
    const isChatLikeRealtime =
      normalizedType.includes("chat")
      || normalizedType.includes("message")
      || payloadEventType.includes("chat")
      || payloadEventType.includes("message");
    const isChatClearRealtime =
      (normalizedType.includes("chat") && normalizedType.includes("clear"))
      || (payloadEventType.includes("chat") && payloadEventType.includes("clear"))
      || payloadAction === "clear"
      || Boolean(payloadObject?.cleared)
      || Boolean(payloadObject?.chatCleared);

    if (isChatClearRealtime) {
      setMessages([]);
      setUnseenCount(0);
      return;
    }

    if (isChatLikeRealtime) {
      const parsed = asChatMessage(realtime.payload);
      if (parsed) {
        setMessages((prev) => {
          return mergeMessages(prev, [parsed]).slice(-120);
        });
      }
    }

    if (normalizedType.includes("poll")) {
      void loadPoll();
    }

    if (normalizedType.includes("giveaway")) {
      void loadGiveaway();
    }

    if (showActivity && (normalizedType.includes("activity") || normalizedType.includes("follow") || normalizedType.includes("subscribe"))) {
      void loadActivityFeed();
    }
  }, [authConnected, realtime, showActivity]);

  const sendMessage = async () => {
    const message = draft.trim();
    if (!message) {
      return;
    }

    setSending(true);
    setError(null);
    try {
      if (!channelId) {
        throw new Error("Missing channel context. Please reconnect your account.");
      }

      const traceSummary = senderTrace
        ? {
          channelId: senderTrace.channelId,
          channelUsername: senderTrace.channelUsername,
          oauthUsername: senderTrace.oauthUsername,
          botConnected: senderTrace.botConnected,
          botUsername: senderTrace.botUsername
        }
        : null;

      console.info("[chat-send] sending via oauth endpoint", {
        endpoint: `/api/integrations/oauth/chat/channels/${channelId}/messages`,
        messageLength: message.length,
        trace: traceSummary
      });

      const handledSlashCommand = await runSlashCommand(message);
      if (handledSlashCommand) {
        return;
      }

      const sendResponse = await veloraJson<Record<string, unknown>>(
        `/api/integrations/oauth/chat/channels/${encodeURIComponent(channelId)}/messages`,
        {
          method: "POST",
          body: JSON.stringify({ message })
        }
      );

      if (senderTrace?.botConnected) {
        const senderHint = extractSenderHint(sendResponse);
        const author = extractAuthorIdentity(sendResponse);
        const senderExplicitlyNonBot = Boolean(senderHint && senderHint !== "bot" && senderHint !== "third_party");
        const senderIdentityMismatch = Boolean(senderTrace.botId && author.id && senderTrace.botId !== author.id);
        if (senderExplicitlyNonBot || senderIdentityMismatch) {
          console.warn("[chat-send] message acknowledged but sender may not be bot", {
            senderHint,
            authorId: author.id,
            authorUsername: author.username,
            expectedBotId: senderTrace.botId,
            expectedBotUsername: senderTrace.botUsername
          });
        }
      }

      // Fallback path for direct channel chat endpoint variants.
      if (false) {
        await veloraJson<Record<string, unknown>>(
          `/api/chat/channels/${encodeURIComponent(channelId)}/messages`,
          {
            method: "POST",
            body: JSON.stringify({ message })
          }
        );
      }
      setDraft("");
      void loadHistory({ silent: true });
    } catch (err) {
      console.warn("[chat-send] oauth endpoint failed, attempting fallback", {
        endpoint: `/api/chat/channels/${channelId}/messages`,
        error: err instanceof Error ? err.message : String(err)
      });
      try {
        const fallbackResponse = await veloraJson<Record<string, unknown>>(
          `/api/chat/channels/${encodeURIComponent(channelId)}/messages`,
          {
            method: "POST",
            body: JSON.stringify({ message })
          }
        );

        if (senderTrace?.botConnected) {
          const senderHint = extractSenderHint(fallbackResponse);
          const author = extractAuthorIdentity(fallbackResponse);
          const senderExplicitlyNonBot = Boolean(senderHint && senderHint !== "bot" && senderHint !== "third_party");
          const senderIdentityMismatch = Boolean(senderTrace.botId && author.id && senderTrace.botId !== author.id);
          if (senderExplicitlyNonBot || senderIdentityMismatch) {
            console.warn("[chat-send] fallback send acknowledged but sender may not be bot", {
              senderHint,
              authorId: author.id,
              authorUsername: author.username,
              expectedBotId: senderTrace.botId,
              expectedBotUsername: senderTrace.botUsername
            });
          }
        }

        setDraft("");
        void loadHistory({ silent: true });
        return;
      } catch {
        // use original error below
      }
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  };

  const submitPoll = async () => {
    setError(null);
    setCreatingPoll(true);
    try {
      const question = pollQuestion.trim();
      const options = pollOptions.map((opt) => opt.trim()).filter(Boolean);
      if (!question) {
        throw new Error("Poll question is required.");
      }
      if (options.length < 2) {
        throw new Error("Please provide at least two options.");
      }
      await streamRequest<Record<string, unknown>>(
        (identifier) => `/api/streams/${encodeURIComponent(identifier)}/polls`,
        {
          method: "POST",
          body: JSON.stringify({
            question,
            options,
            durationSec: pollDurationSec,
            durationSeconds: pollDurationSec,
            duration: pollDurationSec,
            multiple: pollMultiple,
            allowMultiple: pollMultiple
          })
        }
      );
      setShowPollModal(false);
      void loadPoll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreatingPoll(false);
    }
  };

  const submitGiveaway = async () => {
    setError(null);
    setCreatingGiveaway(true);
    try {
      const title = giveawayTitle.trim();
      if (!title) {
        throw new Error("Giveaway title is required.");
      }
      await streamRequest<Record<string, unknown>>(
        (identifier) => `/api/streams/${encodeURIComponent(identifier)}/giveaways`,
        {
          method: "POST",
          body: JSON.stringify({
            title,
            prize: title,
            description: giveawayDescription.trim(),
            eligibility: giveawayEligibility,
            entryMethod: giveawayEntryMethod,
            winners: giveawayWinners,
            winnerCount: giveawayWinners,
            durationSec: giveawayDurationSec,
            durationSeconds: giveawayDurationSec,
            duration: giveawayDurationSec,
            autoDraw: giveawayAutoDraw,
            autoDrawWinner: giveawayAutoDraw
          })
        }
      );
      setShowGiveawayModal(false);
      void loadGiveaway();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreatingGiveaway(false);
    }
  };

  const statusText = useMemo(() => {
    if (!authConnected) {
      return "Sign in required";
    }
    if (!channelId || !accessToken) {
      return "Missing auth context";
    }
    if (loadingHistory) {
      return "Loading direct chat...";
    }
    return `${messages.length} msgs`;
  }, [authConnected, loadingHistory, messages.length, channelId, accessToken]);

  const isNearBottom = (element: HTMLDivElement): boolean => {
    const thresholdPx = 24;
    return element.scrollHeight - (element.scrollTop + element.clientHeight) <= thresholdPx;
  };

  useEffect(() => {
    const list = messagesListRef.current;
    if (!list) {
      previousMessageCountRef.current = messages.length;
      return;
    }

    const previousCount = previousMessageCountRef.current;
    const incomingCount = Math.max(0, messages.length - previousCount);
    previousMessageCountRef.current = messages.length;

    if (isPinnedToBottom) {
      list.scrollTop = list.scrollHeight;
      setUnseenCount(0);
      return;
    }

    if (incomingCount > 0) {
      setUnseenCount((count) => count + incomingCount);
    }
  }, [messages, isPinnedToBottom]);

  const jumpToLatest = () => {
    const list = messagesListRef.current;
    if (!list) {
      return;
    }

    list.scrollTop = list.scrollHeight;
    setIsPinnedToBottom(true);
    setUnseenCount(0);
  };

  return (
    <div className="panel" style={{ height: "100%", display: "flex", flexDirection: "column", borderRadius: 0, border: "none" }}>
      <div
        className="row"
        style={{
          justifyContent: "space-between",
          padding: "8px 12px",
          borderBottom: "1px solid var(--border)",
          flexShrink: 0
        }}
      >
        <div className="row" style={{ gap: 8 }}>
          <strong>Chat</strong>
          <span className={`status-dot ${accessToken && channelId ? "online" : ""}`} />
          <div style={{ display: "grid", gap: 2 }}>
            <span className="muted" style={{ fontSize: 12 }}>
              {accessToken && channelId ? `Direct Velora • ${statusText}` : "Waiting for Velora auth context"}
            </span>
          </div>
        </div>
        <div className="row" style={{ gap: 6 }}>
          {authConnected && (
            <>
              <button
                className="btn"
                type="button"
                onClick={() => setShowPollModal(true)}
                disabled={loadingPoll}
                title="Create a poll"
                style={{ padding: "4px 8px", fontSize: 12 }}
              >
                📊
              </button>
              <button
                className="btn"
                type="button"
                onClick={() => setShowGiveawayModal(true)}
                disabled={loadingGiveaway}
                title="Create a giveaway"
                style={{ padding: "4px 8px", fontSize: 12 }}
              >
                🎁
              </button>
              <button
                className="btn"
                type="button"
                onClick={() => {
                  setShowActivity(!showActivity);
                  if (!showActivity) void loadActivityFeed();
                }}
                title="Toggle activity feed"
                style={{ padding: "4px 8px", fontSize: 12 }}
              >
                {showActivity ? "📋✓" : "📋"}
              </button>
            </>
          )}
          <button
            className="btn"
            type="button"
            onClick={() => { void window.veloraDesktop?.openChatPopout?.(); }}
            title="Pop out chat"
            style={{ padding: "4px 8px", fontSize: 12 }}
          >
            ⧉
          </button>
        </div>
      </div>

      <div style={{ flex: 1, minHeight: 0, padding: 10, display: "flex", flexDirection: "column" }}>
        {!authConnected ? (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%" }}>
            <p className="muted" style={{ textAlign: "center" }}>Sign in to access chat.</p>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10, flex: 1, minHeight: 0 }}>
            {activePoll?.id && (
              <div className="row-wrap" style={{ gap: 8 }}>
                <span className="badge">Active Poll</span>
                <span className="muted" style={{ fontSize: 12 }}>{activePoll.question || "Live now"}</span>
              </div>
            )}

            {activeGiveaway?.id && (
              <div className="row-wrap" style={{ gap: 8 }}>
                <span className="badge">Active Giveaway</span>
                <span className="muted" style={{ fontSize: 12 }}>{activeGiveaway.prize || "Live now"}</span>
              </div>
            )}

            {showActivity && (
              <div className="panel" style={{ padding: 10, border: "1px solid var(--border)", borderRadius: 8 }}>
                <div style={{ fontSize: 12, fontWeight: "bold", marginBottom: 8 }}>Activity Feed</div>
                {activityFeed.length === 0 ? (
                  <div className="muted" style={{ fontSize: 12 }}>No activity yet</div>
                ) : (
                  <div className="chat-scroll" style={{ maxHeight: 220, overflowY: "auto" }}>
                    {activityFeed.map((event) => (
                      <div key={event.id} style={{ fontSize: 11, marginBottom: 8, paddingBottom: 6, borderBottom: "1px solid var(--border)" }}>
                        <div style={{ fontWeight: "bold", color: "var(--accent)" }}>{event.displayName || event.username || "User"}</div>
                        <div style={{ color: "var(--text-secondary)" }}>{event.message || event.type}</div>
                        <div style={{ color: "var(--text-tertiary)", fontSize: 10, marginTop: 2 }}>
                          {new Date(event.timestamp).toLocaleTimeString()}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div
              ref={messagesListRef}
              className="chat-message-list chat-scroll"
              style={{ flex: 1, minHeight: 0, overflowY: "auto" }}
              onScroll={(event) => {
                const nextPinned = isNearBottom(event.currentTarget);
                setIsPinnedToBottom(nextPinned);
                if (nextPinned) {
                  setUnseenCount(0);
                }
              }}
            >
              {messages.length === 0 && !loadingHistory && (
                <div className="chat-message-empty muted">No chat messages yet.</div>
              )}
              {messages.map((msg) => {
                const displayName = msg.displayName || msg.username || "Viewer";
                const viewerAccentColor =
                  (msg.username ? viewerColorMap[msg.username.toLowerCase()] : "")
                  || (msg.displayName ? viewerColorMap[msg.displayName.toLowerCase()] : "");
                const nameColor =
                  msg.color ? msg.color :
                  viewerAccentColor ? viewerAccentColor :
                  msg.isBot ? "var(--accent)" :
                  hashUsernameColor(displayName);
                return (
                  <article key={msg.id} className="chat-message-card">
                    <div className="row-wrap" style={{ justifyContent: "space-between" }}>
                      <strong style={{ fontSize: 13, color: nameColor }}>{displayName}</strong>
                      <span className="muted" style={{ fontSize: 11 }}>
                        {msg.timestamp ? new Date(msg.timestamp).toLocaleTimeString() : "now"}
                      </span>
                    </div>
                    <div style={{ marginTop: 4, fontSize: 13, lineHeight: 1.35 }}>{msg.message}</div>
                  </article>
                );
              })}
            </div>

            {!isPinnedToBottom && unseenCount > 0 && (
              <div className="row" style={{ justifyContent: "center", marginTop: 4 }}>
                <button className="btn" type="button" onClick={jumpToLatest}>
                  {`Jump to latest (${unseenCount})`}
                </button>
              </div>
            )}

          </div>
        )}
      </div>

      {authConnected && (
        <div style={{ padding: "8px 10px", borderTop: "1px solid var(--border)", flexShrink: 0 }}>
          {slashMenuOpen && (
            <div className="slash-command-menu chat-scroll">
              {filteredSlashCommands.map((item, index) => {
                const usageSuffix = item.usage.startsWith(item.command)
                  ? item.usage.slice(item.command.length).trim()
                  : item.usage;
                return (
                  <button
                    key={item.command}
                    className={`slash-command-item ${index === slashSelectedIndex ? "active" : ""}`}
                    type="button"
                    onMouseEnter={() => setSlashSelectedIndex(index)}
                    onClick={() => insertSlashCommand(item)}
                  >
                    <div className="slash-command-line">
                      <span className="slash-command-token">/</span>
                      <strong>{item.command.replace(/^\//, "")}</strong>
                      {usageSuffix && <span className="muted mono" style={{ fontSize: 11 }}>{usageSuffix}</span>}
                    </div>
                    {item.description && (
                      <div className="muted" style={{ fontSize: 12, textAlign: "left" }}>{item.description}</div>
                    )}
                  </button>
                );
              })}
              {loadingSlashCommands && (
                <div className="muted" style={{ fontSize: 12, padding: "6px 8px" }}>Loading commands...</div>
              )}
              {!loadingSlashCommands && filteredSlashCommands.length === 0 && (
                <div className="muted" style={{ fontSize: 12, padding: "6px 8px" }}>
                  No slash commands available for this channel.
                </div>
              )}
            </div>
          )}
          <div className="row" style={{ gap: 6 }}>
            <input
              ref={inputRef}
              className="input"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (slashMenuOpen && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
                  event.preventDefault();
                  setSlashSelectedIndex((current) => {
                    const count = filteredSlashCommands.length;
                    if (count === 0) {
                      return 0;
                    }
                    if (event.key === "ArrowDown") {
                      return (current + 1) % count;
                    }
                    return (current - 1 + count) % count;
                  });
                  return;
                }

                if (slashMenuOpen && event.key === "Tab") {
                  event.preventDefault();
                  const selected = filteredSlashCommands[slashSelectedIndex] || filteredSlashCommands[0];
                  if (selected) {
                    insertSlashCommand(selected);
                  }
                  return;
                }

                if (slashMenuOpen && event.key === "Enter" && !draft.includes(" ")) {
                  event.preventDefault();
                  const selected = filteredSlashCommands[slashSelectedIndex] || filteredSlashCommands[0];
                  if (selected) {
                    insertSlashCommand(selected);
                  }
                  return;
                }

                if (event.key === "Enter") {
                  event.preventDefault();
                  void sendMessage();
                }
              }}
              placeholder="Send a message..."
              disabled={sending}
            />
            <button className="btn primary" type="button" onClick={() => void sendMessage()} disabled={sending || !draft.trim()}>
              Send
            </button>
          </div>
        </div>
      )}

      {showPollModal && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(2, 8, 18, 0.72)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 999
          }}
          onClick={() => setShowPollModal(false)}
        >
          <div
            className="panel"
            style={{ width: "min(760px, 92vw)", padding: 18 }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="row-wrap" style={{ justifyContent: "space-between" }}>
              <strong>Create Stream Poll</strong>
              <button className="btn" type="button" onClick={() => setShowPollModal(false)}>Close</button>
            </div>
            <div className="page-grid" style={{ marginTop: 12 }}>
              <input
                className="input"
                placeholder="What should chat decide?"
                value={pollQuestion}
                onChange={(event) => setPollQuestion(event.target.value)}
              />
              {pollOptions.map((value, index) => (
                <input
                  key={`poll-option-${index}`}
                  className="input"
                  placeholder={`Option ${index + 1}`}
                  value={value}
                  onChange={(event) => {
                    setPollOptions((current) => current.map((item, itemIndex) => (itemIndex === index ? event.target.value : item)));
                  }}
                />
              ))}
              <div className="row-wrap" style={{ gap: 8 }}>
                <button className="btn" type="button" onClick={() => setPollOptions((current) => [...current, `Option ${current.length + 1}`])}>+ Add Option</button>
                {pollOptions.length > 2 && (
                  <button className="btn" type="button" onClick={() => setPollOptions((current) => current.slice(0, -1))}>- Remove Option</button>
                )}
              </div>
              <div className="row-wrap" style={{ gap: 8 }}>
                {[30, 60, 120, 180, 300].map((seconds) => (
                  <button
                    key={`poll-duration-${seconds}`}
                    className={`btn${pollDurationSec === seconds ? " primary" : ""}`}
                    type="button"
                    onClick={() => setPollDurationSec(seconds)}
                  >
                    {seconds >= 60 ? `${Math.round(seconds / 60)}m` : `${seconds}s`}
                  </button>
                ))}
              </div>
              <label className="row-wrap" style={{ gap: 8 }}>
                <input type="checkbox" checked={pollMultiple} onChange={(event) => setPollMultiple(event.target.checked)} />
                <span>Allow multiple selections</span>
              </label>
            </div>
            <div className="row-wrap" style={{ justifyContent: "flex-end", marginTop: 14 }}>
              <button className="btn" type="button" onClick={() => setShowPollModal(false)}>Cancel</button>
              <button className="btn primary" type="button" disabled={creatingPoll} onClick={() => void submitPoll()}>
                {creatingPoll ? "Creating..." : "Create Poll"}
              </button>
            </div>
          </div>
        </div>
      )}

      {showGiveawayModal && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(2, 8, 18, 0.72)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 999
          }}
          onClick={() => setShowGiveawayModal(false)}
        >
          <div
            className="panel"
            style={{ width: "min(760px, 92vw)", padding: 18 }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="row-wrap" style={{ justifyContent: "space-between" }}>
              <strong>Launch Giveaway</strong>
              <button className="btn" type="button" onClick={() => setShowGiveawayModal(false)}>Close</button>
            </div>
            <div className="page-grid" style={{ marginTop: 12 }}>
              <input
                className="input"
                placeholder="Giveaway title"
                value={giveawayTitle}
                onChange={(event) => setGiveawayTitle(event.target.value)}
              />
              <textarea
                className="input"
                placeholder="Optional details, rules, or prize info"
                value={giveawayDescription}
                onChange={(event) => setGiveawayDescription(event.target.value)}
                style={{ minHeight: 92, resize: "vertical" }}
              />
              <div className="row-wrap" style={{ gap: 8 }}>
                {([
                  ["everyone", "Everyone"],
                  ["followers", "Followers only"],
                  ["subscribers", "Subscribers only"]
                ] as const).map(([value, label]) => (
                  <button
                    key={`elig-${value}`}
                    className={`btn${giveawayEligibility === value ? " primary" : ""}`}
                    type="button"
                    onClick={() => setGiveawayEligibility(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="row-wrap" style={{ gap: 8 }}>
                {([
                  ["button", "Button"],
                  ["hashtag", "Chat hashtag"]
                ] as const).map(([value, label]) => (
                  <button
                    key={`entry-${value}`}
                    className={`btn${giveawayEntryMethod === value ? " primary" : ""}`}
                    type="button"
                    onClick={() => setGiveawayEntryMethod(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="row-wrap" style={{ gap: 8 }}>
                <label>Winners</label>
                <input
                  className="input"
                  type="number"
                  min={1}
                  max={10}
                  value={giveawayWinners}
                  onChange={(event) => setGiveawayWinners(Math.max(1, Math.min(10, Number(event.target.value) || 1)))}
                  style={{ width: 96 }}
                />
              </div>
              <div className="row-wrap" style={{ gap: 8 }}>
                {[300, 600, 900, 1800, 3600, 7200].map((seconds) => (
                  <button
                    key={`giveaway-duration-${seconds}`}
                    className={`btn${giveawayDurationSec === seconds ? " primary" : ""}`}
                    type="button"
                    onClick={() => setGiveawayDurationSec(seconds)}
                  >
                    {seconds >= 3600 ? `${Math.round(seconds / 3600)}h` : `${Math.round(seconds / 60)}m`}
                  </button>
                ))}
              </div>
              <label className="row-wrap" style={{ gap: 8 }}>
                <input type="checkbox" checked={giveawayAutoDraw} onChange={(event) => setGiveawayAutoDraw(event.target.checked)} />
                <span>Auto-draw winner</span>
              </label>
            </div>
            <div className="row-wrap" style={{ justifyContent: "flex-end", marginTop: 14 }}>
              <button className="btn" type="button" onClick={() => setShowGiveawayModal(false)}>Cancel</button>
              <button className="btn primary" type="button" disabled={creatingGiveaway} onClick={() => void submitGiveaway()}>
                {creatingGiveaway ? "Launching..." : "Launch Giveaway"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
