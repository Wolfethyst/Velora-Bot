"use client";

import {
  getAuthStatus,
  getChatHistory,
  sendChatMessageRequest,
  moderateUser,
  clearChat,
  getBadgeCatalog,
  getStreamInfo,
  getChatSettings,
  updateChatSettings,
  getActivePoll,
  createPoll,
  endPoll,
  getActiveGiveaway,
  createGiveaway,
  endGiveaway,
  type ChatMessage,
  type BadgeCatalogEntry,
  type ModerationAction,
  type ChatSettings,
  type Poll,
  type Giveaway
} from "@/lib/api";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const POLL_INTERVAL = 2500;

type ModalView = null | "polls" | "giveaways" | "settings";

type ContextMenuState = {
  x: number;
  y: number;
  message: ChatMessage;
} | null;

type TimeoutPickerState = {
  username: string;
} | null;

const DURATION_PILLS = [
  { value: 30, label: "30s" },
  { value: 60, label: "1m" },
  { value: 120, label: "2m" },
  { value: 180, label: "3m" },
  { value: 300, label: "5m" },
];

const GIVEAWAY_DURATIONS = [
  { value: 60, label: "1m" },
  { value: 120, label: "2m" },
  { value: 300, label: "5m" },
  { value: 600, label: "10m" },
  { value: 1800, label: "30m" },
  { value: 3600, label: "1h" },
  { value: 7200, label: "2h" },
];

const SETTINGS_TOGGLES: { key: keyof ChatSettings; label: string; desc: string }[] = [
  { key: "slowMode", label: "Slow Mode", desc: "Limit message frequency" },
  { key: "followerOnly", label: "Follower Only", desc: "Restrict chat to followers" },
  { key: "subscriberOnly", label: "Subscriber Only", desc: "Limit chat to paid supporters" },
  { key: "allowLinks", label: "Allow Links", desc: "Toggle link posting in chat" },
  { key: "emoteOnly", label: "Emote Only", desc: "Limit messages to emotes" },
];

export function ChatPanel({ standalone = false }: { standalone?: boolean }): React.ReactElement {
  const [channel, setChannel] = useState<string | null>(null);
  const [channelId, setChannelId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [badgeCatalog, setBadgeCatalog] = useState<Map<string, BadgeCatalogEntry>>(new Map());
  const [contextMenu, setContextMenu] = useState<ContextMenuState>(null);
  const [timeoutPicker, setTimeoutPicker] = useState<TimeoutPickerState>(null);
  const [replyTo, setReplyTo] = useState<{ username: string; message: string } | null>(null);
  const [modal, setModal] = useState<ModalView>(null);
  const [viewerCount, setViewerCount] = useState<number>(0);
  const [isLive, setIsLive] = useState(false);

  // Settings state
  const [chatSettings, setChatSettings] = useState<ChatSettings | null>(null);
  const [settingsLoading, setSettingsLoading] = useState(false);

  // Polls state
  const [activePoll, setActivePoll] = useState<Poll | null>(null);
  const [pollQuestion, setPollQuestion] = useState("");
  const [pollOptions, setPollOptions] = useState(["", ""]);
  const [pollDuration, setPollDuration] = useState(120);
  const [pollAllowMultiple, setPollAllowMultiple] = useState(false);
  const [pollCreating, setPollCreating] = useState(false);

  // Giveaways state
  const [activeGiveaway, setActiveGiveaway] = useState<Giveaway | null>(null);
  const [giveawayTitle, setGiveawayTitle] = useState("");
  const [giveawayDesc, setGiveawayDesc] = useState("");
  const [giveawayDuration, setGiveawayDuration] = useState(300);
  const [giveawayEligibility, setGiveawayEligibility] = useState<"all" | "followers" | "subscribers">("all");
  const [giveawayEntryMode, setGiveawayEntryMode] = useState<"button" | "hashtag">("button");
  const [giveawayWinnerCount, setGiveawayWinnerCount] = useState(1);
  const [giveawayAutoDraw, setGiveawayAutoDraw] = useState(true);
  const [giveawayCreating, setGiveawayCreating] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const autoScrollRef = useRef(true);

  // Load auth status + badge catalog
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [status, badges] = await Promise.all([getAuthStatus(), getBadgeCatalog()]);
        if (cancelled) return;
        if (status.channelUsername) {
          setChannel(status.channelUsername);
        } else if (!status.connected) {
          setError("Connect your Velora account in Settings to enable chat.");
        } else {
          setError("Could not resolve channel username.");
        }
        const map = new Map<string, BadgeCatalogEntry>();
        for (const b of badges) map.set(b.slug, b);
        setBadgeCatalog(map);
      } catch {
        if (!cancelled) setError("Failed to load auth status.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Poll chat history + stream info
  useEffect(() => {
    if (!channel) return;
    let cancelled = false;
    async function poll(): Promise<void> {
      try {
        const [result, streamInfo] = await Promise.all([getChatHistory(80), getStreamInfo()]);
        if (cancelled) return;
        if (result.ok) {
          setMessages(result.messages);
          if (result.channelId) setChannelId(result.channelId);
        }
        if (streamInfo) {
          setViewerCount(streamInfo.viewerCount ?? 0);
          setIsLive(streamInfo.isLive ?? false);
        }
      } catch { /* ignore */ }
    }
    poll();
    const id = setInterval(poll, POLL_INTERVAL);
    return () => { cancelled = true; clearInterval(id); };
  }, [channel]);

  // Load settings when modal opens
  useEffect(() => {
    if (modal !== "settings" || !channel) return;
    let cancelled = false;
    setSettingsLoading(true);
    getChatSettings().then((s) => {
      if (!cancelled) { setChatSettings(s); setSettingsLoading(false); }
    }).catch(() => { if (!cancelled) setSettingsLoading(false); });
    return () => { cancelled = true; };
  }, [modal, channel]);

  // Poll active poll when modal opens
  useEffect(() => {
    if (modal !== "polls" || !channel) return;
    let cancelled = false;
    getActivePoll().then((p) => { if (!cancelled) setActivePoll(p); });
    const id = setInterval(() => {
      getActivePoll().then((p) => { if (!cancelled) setActivePoll(p); });
    }, 5000);
    return () => { cancelled = true; clearInterval(id); };
  }, [modal, channel]);

  // Poll active giveaway when modal opens
  useEffect(() => {
    if (modal !== "giveaways" || !channel) return;
    let cancelled = false;
    getActiveGiveaway().then((g) => { if (!cancelled) setActiveGiveaway(g); });
    const id = setInterval(() => {
      getActiveGiveaway().then((g) => { if (!cancelled) setActiveGiveaway(g); });
    }, 5000);
    return () => { cancelled = true; clearInterval(id); };
  }, [modal, channel]);

  // Auto-scroll logic
  useEffect(() => {
    if (autoScrollRef.current) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages]);

  const handleScroll = useCallback(() => {
    const el = messagesContainerRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    autoScrollRef.current = atBottom;
  }, []);

  // Close context menu on outside click
  useEffect(() => {
    if (!contextMenu) return;
    function close(): void { setContextMenu(null); }
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, [contextMenu]);

  // Settings toggle handler
  async function toggleSetting(key: keyof ChatSettings): Promise<void> {
    if (!chatSettings) return;
    const newVal = !chatSettings[key];
    const updated = { ...chatSettings, [key]: newVal };
    setChatSettings(updated);
    await updateChatSettings({ [key]: newVal });
  }

  // Poll creation
  async function handleCreatePoll(): Promise<void> {
    if (!pollQuestion.trim() || pollOptions.filter((o) => o.trim()).length < 2) return;
    setPollCreating(true);
    const result = await createPoll({
      question: pollQuestion.trim(),
      options: pollOptions.filter((o) => o.trim()),
      durationSeconds: pollDuration,
      allowMultiple: pollAllowMultiple
    });
    if (result) {
      setActivePoll(result);
      setPollQuestion("");
      setPollOptions(["", ""]);
      setPollAllowMultiple(false);
      setModal(null);
    }
    setPollCreating(false);
  }

  async function handleEndPoll(): Promise<void> {
    if (!activePoll) return;
    await endPoll(activePoll.id);
    setActivePoll(null);
  }

  // Giveaway creation
  async function handleCreateGiveaway(): Promise<void> {
    if (!giveawayTitle.trim()) return;
    setGiveawayCreating(true);
    const result = await createGiveaway({
      title: giveawayTitle.trim(),
      description: giveawayDesc.trim() || undefined,
      eligibility: giveawayEligibility,
      entryMode: giveawayEntryMode,
      winnerCount: giveawayWinnerCount,
      durationSeconds: giveawayDuration,
      autoDraw: giveawayAutoDraw
    });
    if (result) {
      setActiveGiveaway(result);
      setGiveawayTitle("");
      setGiveawayDesc("");
      setModal(null);
    }
    setGiveawayCreating(false);
  }

  async function handleEndGiveaway(): Promise<void> {
    if (!activeGiveaway) return;
    await endGiveaway(activeGiveaway.id);
    setActiveGiveaway(null);
  }

  // Send message / slash commands
  async function handleSend(): Promise<void> {
    const text = draft.trim();
    if (!text || sending) return;
    if (text.startsWith("/")) {
      const parts = text.split(/\s+/);
      const cmd = parts[0].toLowerCase();
      if (cmd === "/clear") { setSending(true); setDraft(""); await clearChat(); setSending(false); return; }
      if (cmd === "/ban" && parts[1]) { setSending(true); setDraft(""); await moderateUser({ action: "ban", username: parts[1].replace(/^@/, ""), reason: parts.slice(2).join(" ") || undefined }); setSending(false); return; }
      if (cmd === "/unban" && parts[1]) { setSending(true); setDraft(""); await moderateUser({ action: "unban", username: parts[1].replace(/^@/, "") }); setSending(false); return; }
      if (cmd === "/timeout" && parts[1]) { setSending(true); setDraft(""); const dur = parts[2] ? parseInt(parts[2], 10) : 300; await moderateUser({ action: "timeout", username: parts[1].replace(/^@/, ""), durationSec: dur || 300, reason: parts.slice(3).join(" ") || undefined }); setSending(false); return; }
    }
    setSending(true);
    setDraft("");
    setReplyTo(null);
    try { await sendChatMessageRequest({ message: text, channelId: channelId ?? undefined }); } catch { /* ignore */ }
    setSending(false);
  }

  function handleKeyDown(e: React.KeyboardEvent): void {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleSend(); }
  }

  function handleContextMenu(e: React.MouseEvent, msg: ChatMessage): void {
    e.preventDefault();
    setContextMenu({ x: e.clientX, y: e.clientY, message: msg });
  }

  async function handleModeration(action: ModerationAction, username: string, opts?: { durationSec?: number; messageId?: string }): Promise<void> {
    setContextMenu(null);
    setTimeoutPicker(null);
    await moderateUser({ action, username, ...opts });
  }

  function handleReply(msg: ChatMessage): void {
    setContextMenu(null);
    const name = msg.username || msg.displayName || "";
    setReplyTo({ username: name, message: msg.message?.slice(0, 80) || "" });
    setDraft(`@${name} `);
  }

  function openPopout(): void {
    if (!channel) return;
    window.open(window.location.origin + "/chat", "velora-chat-popout", "popup=yes,width=520,height=920,resizable=yes,scrollbars=yes");
  }

  function renderBadges(badges?: string[]): React.ReactNode {
    if (!badges || badges.length === 0) return null;
    return badges.map((slug) => {
      const entry = badgeCatalog.get(slug);
      if (!entry) return <span key={slug} className="chat-badge chat-badge--text" title={slug}>{slug}</span>;
      return <img key={slug} className="chat-badge" src={entry.staticAssetUrl} alt={entry.name} title={entry.name} width={18} height={18} />;
    });
  }

  function isMentioned(msg: ChatMessage): boolean {
    if (!channel || !msg.message) return false;
    return msg.message.toLowerCase().includes(`@${channel.toLowerCase()}`);
  }

  // ── Icons ────────────────────────────────────────────────────
  const iconChat = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  );
  const iconPoll = (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="18" height="18" rx="2" /><path d="M8 17V11" /><path d="M12 17V7" /><path d="M16 17V13" />
    </svg>
  );
  const iconGift = (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="8" width="18" height="4" rx="1" /><path d="M12 8v13" /><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7" />
      <path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5" />
    </svg>
  );
  const iconSettings = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );

  // ── Modal renderers ──────────────────────────────────────────
  function renderPollModal(): React.ReactNode {
    if (activePoll) {
      const total = activePoll.totalVotes ?? activePoll.options.reduce((s, o) => s + (o.votes ?? 0), 0);
      return (
        <div className="chat-modal__backdrop" onClick={() => setModal(null)}>
          <div className="chat-modal" onClick={(e) => e.stopPropagation()}>
            <div className="chat-modal__header">
              <h3 className="chat-modal__title">Active Poll</h3>
              <button className="chat-modal__close" onClick={() => setModal(null)}>&#x2715;</button>
            </div>
            <div className="chat-modal__body">
              <div className="poll-active__question">{activePoll.question}</div>
              <div className="poll-active__options">
                {activePoll.options.map((opt, i) => {
                  const votes = opt.votes ?? 0;
                  const pct = total > 0 ? Math.round((votes / total) * 100) : 0;
                  return (
                    <div key={opt.id ?? i} className="poll-option">
                      <div className="poll-option__bar" style={{ width: `${pct}%` }} />
                      <span className="poll-option__label">{opt.label}</span>
                      <span className="poll-option__pct">{pct}%</span>
                    </div>
                  );
                })}
              </div>
              <span className="poll-active__votes">{total} vote{total !== 1 ? "s" : ""}</span>
            </div>
            <div className="chat-modal__footer">
              <button className="chat-modal__btn chat-modal__btn--cancel" onClick={() => setModal(null)}>Close</button>
              <button className="chat-modal__btn chat-modal__btn--danger" onClick={handleEndPoll}>End Poll</button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="chat-modal__backdrop" onClick={() => setModal(null)}>
        <div className="chat-modal" onClick={(e) => e.stopPropagation()}>
          <div className="chat-modal__header">
            <h3 className="chat-modal__title">Create Stream Poll</h3>
            <button className="chat-modal__close" onClick={() => setModal(null)}>&#x2715;</button>
          </div>
          <div className="chat-modal__body">
            <label className="chat-modal__label">Question</label>
            <textarea
              className="chat-modal__textarea"
              placeholder="What should chat decide?"
              value={pollQuestion}
              onChange={(e) => setPollQuestion(e.target.value.slice(0, 240))}
              rows={3}
            />
            <div className="chat-modal__char-count">{pollQuestion.length}/240</div>

            <div className="chat-modal__label-row">
              <label className="chat-modal__label">Options</label>
              {pollOptions.length < 6 ? (
                <button className="chat-modal__add-btn" onClick={() => setPollOptions([...pollOptions, ""])}>+ Add Option</button>
              ) : null}
            </div>
            {pollOptions.map((opt, i) => (
              <div key={i} className="poll-option-input">
                <input
                  className="chat-modal__input"
                  placeholder={`Option ${i + 1}`}
                  value={opt}
                  onChange={(e) => { const u = [...pollOptions]; u[i] = e.target.value; setPollOptions(u); }}
                />
                {pollOptions.length > 2 ? (
                  <button className="poll-option-remove" onClick={() => setPollOptions(pollOptions.filter((_, j) => j !== i))}>&#x2715;</button>
                ) : null}
              </div>
            ))}

            <label className="chat-modal__label">Duration</label>
            <div className="duration-pills">
              {DURATION_PILLS.map((d) => (
                <button
                  key={d.value}
                  className={`duration-pill ${pollDuration === d.value ? "duration-pill--active" : ""}`}
                  onClick={() => setPollDuration(d.value)}
                >{d.label}</button>
              ))}
            </div>

            <label className="chat-modal__checkbox">
              <input type="checkbox" checked={pollAllowMultiple} onChange={(e) => setPollAllowMultiple(e.target.checked)} />
              <div>
                <strong>Allow multiple selections</strong>
                <span className="chat-modal__hint">Viewers can vote for more than one option.</span>
              </div>
            </label>
          </div>
          <div className="chat-modal__footer">
            <button className="chat-modal__btn chat-modal__btn--cancel" onClick={() => setModal(null)}>Cancel</button>
            <button
              className="chat-modal__btn chat-modal__btn--primary"
              disabled={pollCreating || !pollQuestion.trim() || pollOptions.filter((o) => o.trim()).length < 2}
              onClick={handleCreatePoll}
            >{pollCreating ? "Creating…" : "Create Poll"}</button>
          </div>
        </div>
      </div>
    );
  }

  function renderGiveawayModal(): React.ReactNode {
    if (activeGiveaway) {
      return (
        <div className="chat-modal__backdrop" onClick={() => setModal(null)}>
          <div className="chat-modal" onClick={(e) => e.stopPropagation()}>
            <div className="chat-modal__header">
              <h3 className="chat-modal__title">Active Giveaway</h3>
              <button className="chat-modal__close" onClick={() => setModal(null)}>&#x2715;</button>
            </div>
            <div className="chat-modal__body">
              <div className="giveaway-active__title">{activeGiveaway.title}</div>
              {activeGiveaway.description ? <div className="giveaway-active__desc">{activeGiveaway.description}</div> : null}
              <div className="giveaway-active__stats">
                <span>{activeGiveaway.entrantCount ?? 0} entrant{(activeGiveaway.entrantCount ?? 0) !== 1 ? "s" : ""}</span>
                <span className="giveaway-active__elig">{activeGiveaway.eligibility ?? "all"}</span>
              </div>
              {activeGiveaway.winners && activeGiveaway.winners.length > 0 ? (
                <div className="giveaway-active__winners">Winner{activeGiveaway.winners.length > 1 ? "s" : ""}: {activeGiveaway.winners.join(", ")}</div>
              ) : null}
            </div>
            <div className="chat-modal__footer">
              <button className="chat-modal__btn chat-modal__btn--cancel" onClick={() => setModal(null)}>Close</button>
              <button className="chat-modal__btn chat-modal__btn--danger" onClick={handleEndGiveaway}>End Giveaway</button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="chat-modal__backdrop" onClick={() => setModal(null)}>
        <div className="chat-modal chat-modal--wide" onClick={(e) => e.stopPropagation()}>
          <div className="chat-modal__header">
            <h3 className="chat-modal__title">Launch Giveaway</h3>
            <button className="chat-modal__close" onClick={() => setModal(null)}>&#x2715;</button>
          </div>
          <div className="chat-modal__body">
            <label className="chat-modal__label">Title</label>
            <input className="chat-modal__input" placeholder="Giveaway title" value={giveawayTitle} onChange={(e) => setGiveawayTitle(e.target.value.slice(0, 140))} />
            <div className="chat-modal__char-count">{giveawayTitle.length}/140</div>

            <label className="chat-modal__label">Description</label>
            <textarea className="chat-modal__textarea" placeholder="Optional details, rules, or prize info" value={giveawayDesc} onChange={(e) => setGiveawayDesc(e.target.value.slice(0, 500))} rows={3} />
            <div className="chat-modal__char-count">{giveawayDesc.length}/500</div>

            <label className="chat-modal__label">Eligibility</label>
            <div className="card-select-row">
              {(["all", "followers", "subscribers"] as const).map((elig) => (
                <button
                  key={elig}
                  className={`card-select ${giveawayEligibility === elig ? "card-select--active" : ""}`}
                  onClick={() => setGiveawayEligibility(elig)}
                >
                  <strong>{elig === "all" ? "Everyone" : elig === "followers" ? "Followers only" : "Subscribers only"}</strong>
                  <span>{elig === "all" ? "Any logged-in viewer can participate." : elig === "followers" ? "Limit entries to channel followers." : "Only paid subscribers can enter."}</span>
                </button>
              ))}
            </div>

            <label className="chat-modal__label">Entry method</label>
            <div className="card-select-row card-select-row--2">
              <button className={`card-select ${giveawayEntryMode === "button" ? "card-select--active" : ""}`} onClick={() => setGiveawayEntryMode("button")}>
                <strong>Button</strong>
                <span>Viewers join by clicking the Enter Giveaway button.</span>
              </button>
              <button className={`card-select ${giveawayEntryMode === "hashtag" ? "card-select--active" : ""}`} onClick={() => setGiveawayEntryMode("hashtag")}>
                <strong>Chat hashtag</strong>
                <span>Viewers enter by typing a custom hashtag in chat.</span>
              </button>
            </div>

            <div className="giveaway-row">
              <div className="giveaway-row__col">
                <label className="chat-modal__label">Number of winners</label>
                <div className="number-stepper">
                  <button className="number-stepper__btn" onClick={() => setGiveawayWinnerCount(Math.max(1, giveawayWinnerCount - 1))}>&minus;</button>
                  <span className="number-stepper__value">{giveawayWinnerCount}</span>
                  <button className="number-stepper__btn" onClick={() => setGiveawayWinnerCount(Math.min(10, giveawayWinnerCount + 1))}>+</button>
                </div>
              </div>
              <div className="giveaway-row__col">
                <label className="chat-modal__label">Duration</label>
                <select className="chat-modal__select" value={giveawayDuration} onChange={(e) => setGiveawayDuration(Number(e.target.value))}>
                  {GIVEAWAY_DURATIONS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
                </select>
              </div>
            </div>

            <label className="chat-modal__toggle-card">
              <div>
                <strong>Auto-draw winner</strong>
                <span className="chat-modal__hint">Automatically pick winner when time expires</span>
              </div>
              <button className={`chat-toggle ${giveawayAutoDraw ? "chat-toggle--on" : ""}`} onClick={() => setGiveawayAutoDraw(!giveawayAutoDraw)}>
                <span className="chat-toggle__knob" />
              </button>
            </label>
          </div>
          <div className="chat-modal__footer">
            <button className="chat-modal__btn chat-modal__btn--cancel" onClick={() => setModal(null)}>Cancel</button>
            <button
              className="chat-modal__btn chat-modal__btn--primary"
              disabled={giveawayCreating || !giveawayTitle.trim()}
              onClick={handleCreateGiveaway}
            >{giveawayCreating ? "Creating…" : "Launch Giveaway"}</button>
          </div>
        </div>
      </div>
    );
  }

  function renderSettingsModal(): React.ReactNode {
    return (
      <div className="chat-modal__backdrop" onClick={() => setModal(null)}>
        <div className="chat-modal" onClick={(e) => e.stopPropagation()}>
          <div className="chat-modal__header">
            <div>
              <div className="chat-modal__subtitle">MODERATOR CONTROLS</div>
              <h3 className="chat-modal__title">Chat Settings</h3>
            </div>
            <button className="chat-modal__close-text" onClick={() => setModal(null)}>CLOSE</button>
          </div>
          <div className="chat-modal__body">
            {settingsLoading ? (
              <div className="chat-modal__loading">Loading settings…</div>
            ) : !chatSettings ? (
              <div className="chat-modal__loading">Unable to load chat settings.</div>
            ) : (
              <div className="settings-grid">
                {SETTINGS_TOGGLES.map((t) => (
                  <div key={t.key} className="settings-card">
                    <div className="settings-card__text">
                      <strong>{t.label}</strong>
                      <span>{chatSettings[t.key] ? "Enabled" : t.desc}</span>
                    </div>
                    <button
                      className={`chat-toggle ${chatSettings[t.key] ? "chat-toggle--on" : ""}`}
                      onClick={() => toggleSetting(t.key)}
                      aria-label={`Toggle ${t.label}`}
                    >
                      <span className="chat-toggle__knob" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <section className={`card dock-panel chat-panel${standalone ? " chat-panel--standalone" : ""}`}>
      {/* -- Header bar -- */}
      <div className="chat-panel__tab-bar">
        <div className="chat-panel__tabs">
          <button className="chat-tab chat-tab--active" title="Chat">
            {iconChat}
            <span className="chat-tab__label">CHAT</span>
            {isLive ? <span className="chat-tab__live-dot" /> : null}
          </button>
          <button className={`chat-header-btn ${modal === "polls" ? "chat-header-btn--active" : ""}`} onClick={() => setModal(modal === "polls" ? null : "polls")} title="New Poll">
            {iconPoll}<span>New Poll</span>
          </button>
          <button className={`chat-header-btn ${modal === "giveaways" ? "chat-header-btn--active" : ""}`} onClick={() => setModal(modal === "giveaways" ? null : "giveaways")} title="New Giveaway">
            {iconGift}<span>New Giveaway</span>
          </button>
        </div>
        <div className="chat-panel__header-right">
          {isLive ? <span className="chat-viewer-count">{viewerCount.toLocaleString()} watching</span> : null}
          {!standalone && channel ? (
            <button className="chat-popout-btn" onClick={openPopout} title="Popout">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="15 3 21 3 21 9" /><line x1="10" y1="14" x2="21" y2="3" /><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
              </svg>
            </button>
          ) : null}
          <button className={`chat-settings-btn ${modal === "settings" ? "chat-settings-btn--active" : ""}`} onClick={() => setModal(modal === "settings" ? null : "settings")} title="Chat Settings">
            {iconSettings}
          </button>
        </div>
      </div>

      {loading ? <div className="loading-state">Loading chat…</div> : null}
      {error ? <div className="chat-panel__notice chat-panel__notice--error">{error}</div> : null}

      {/* -- Chat always visible -- */}
      {channel ? (
        <>
          <div className="chat-panel__messages" ref={messagesContainerRef} onScroll={handleScroll}>
            {messages.map((msg, i) => {
              const key = msg.id || `${msg.username}-${msg.timestamp}-${i}`;
              const mentioned = isMentioned(msg);
              const isBot = msg.isBot || msg.isBotMessage;
              const classes = ["chat-message", isBot ? "chat-message--bot" : "", mentioned ? "chat-message--mentioned" : ""].filter(Boolean).join(" ");
              return (
                <div key={key} className={classes} onContextMenu={(e) => handleContextMenu(e, msg)}>
                  <div className="chat-message__meta">
                    <span className="chat-message__author-group">
                      {renderBadges(msg.badges)}
                      <span className="chat-message__author">{msg.displayName || msg.username || "unknown"}</span>
                    </span>
                    <span className="chat-message__time">
                      {msg.timestamp ? new Date(msg.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""}
                    </span>
                  </div>
                  <div className="chat-message__body">{msg.message}</div>
                </div>
              );
            })}
            <div ref={messagesEndRef} />
          </div>

          <div className="chat-panel__composer">
            {replyTo ? (
              <div className="chat-reply-banner">
                <span className="chat-reply-banner__text">Replying to <strong>@{replyTo.username}</strong></span>
                <button className="chat-reply-banner__close" onClick={() => { setReplyTo(null); setDraft(""); }}>&#x2715;</button>
              </div>
            ) : null}
            <div className="chat-panel__composer-row">
              <input type="text" className="input" placeholder="Send a message…" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={handleKeyDown} disabled={sending} />
              <button className="button-primary" onClick={handleSend} disabled={sending || !draft.trim()}>Send</button>
            </div>
          </div>
        </>
      ) : null}

      {/* -- Modals -- */}
      {modal === "polls" ? renderPollModal() : null}
      {modal === "giveaways" ? renderGiveawayModal() : null}
      {modal === "settings" ? renderSettingsModal() : null}

      {/* Context menu — portaled to body to escape overflow:hidden */}
      {contextMenu ? createPortal(
        <div className="chat-context-menu" style={{ left: contextMenu.x, top: contextMenu.y }} onClick={(e) => e.stopPropagation()}>
          {contextMenu.message.username ? (
            <div className="chat-context-menu__header">@{contextMenu.message.username}</div>
          ) : null}

          {/* General actions */}
          <button className="chat-context-menu__item" onClick={() => handleReply(contextMenu.message)}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 17 4 12 9 7" /><path d="M20 18v-2a4 4 0 0 0-4-4H4" /></svg>
            Reply
          </button>
          {contextMenu.message.id ? (
            <button className="chat-context-menu__item" onClick={() => handleModeration("pin", contextMenu.message.username || "", { messageId: contextMenu.message.id })}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 17v5" /><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16h14v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6a1 1 0 0 1 1-1h.5a.5.5 0 0 0 .5-.5v-1a.5.5 0 0 0-.5-.5h-9a.5.5 0 0 0-.5.5v1a.5.5 0 0 0 .5.5H8a1 1 0 0 1 1 1z" /></svg>
              Pin Message
            </button>
          ) : null}

          {contextMenu.message.username ? (
            <>
              <div className="chat-context-menu__sep" />

              {/* Moderation actions */}
              <button className="chat-context-menu__item" onClick={() => handleModeration("mod", contextMenu.message.username!)}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /></svg>
                Mod
              </button>
              <button className="chat-context-menu__item" onClick={() => handleModeration("unmod", contextMenu.message.username!)}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><line x1="4" y1="4" x2="20" y2="20" /></svg>
                Unmod
              </button>

              <div className="chat-context-menu__sep" />

              {/* Punitive actions */}
              <button className="chat-context-menu__item" onClick={() => { setContextMenu(null); setTimeoutPicker({ username: contextMenu.message.username! }); }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></svg>
                Timeout
              </button>
              <button className="chat-context-menu__item" onClick={() => handleModeration("purge", contextMenu.message.username!)}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6" /><path d="M14 11v6" /></svg>
                Purge Messages
              </button>
              <button className="chat-context-menu__item chat-context-menu__item--danger" onClick={() => handleModeration("ban", contextMenu.message.username!)}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><line x1="4.93" y1="4.93" x2="19.07" y2="19.07" /></svg>
                Ban
              </button>
              <button className="chat-context-menu__item" onClick={() => handleModeration("unban", contextMenu.message.username!)}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18.36 19.78A9.97 9.97 0 0 0 22 12c0-5.52-4.48-10-10-10S2 6.48 2 12a9.97 9.97 0 0 0 3.64 7.78" /><path d="M12 2v20" /></svg>
                Unban
              </button>
            </>
          ) : null}

          {contextMenu.message.id ? (
            <>
              <div className="chat-context-menu__sep" />
              <button className="chat-context-menu__item chat-context-menu__item--danger" onClick={() => handleModeration("delete", contextMenu.message.username || "", { messageId: contextMenu.message.id })}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6m5 0V4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v2" /></svg>
                Delete Message
              </button>
            </>
          ) : null}
        </div>,
        document.body
      ) : null}

      {/* Timeout duration picker */}
      {timeoutPicker ? createPortal(
        <div className="chat-timeout-picker">
          <div className="chat-timeout-picker__header">
            Timeout @{timeoutPicker.username}
            <button className="chat-timeout-picker__close" onClick={() => setTimeoutPicker(null)}>&#x2715;</button>
          </div>
          <div className="chat-timeout-picker__options">
            {[60, 300, 600, 1800, 3600, 86400].map((sec) => {
              const label = sec < 3600 ? `${Math.floor(sec / 60)}m` : `${Math.floor(sec / 3600)}h`;
              return <button key={sec} className="button-secondary" onClick={() => handleModeration("timeout", timeoutPicker.username, { durationSec: sec })}>{label}</button>;
            })}
          </div>
        </div>,
        document.body
      ) : null}
    </section>
  );
}
