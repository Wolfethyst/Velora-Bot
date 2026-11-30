import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { ChatPanel } from "./components/ChatPanel";
import { StreamInfoBar } from "./components/StreamInfoBar";
import { GuidedTour, type GuidedTourStep } from "./components/GuidedTour";
import { api } from "./lib/api";
import type { AuthStatus } from "./lib/types";
import { useVeloraRealtime } from "./lib/veloraRealtime";
import { getTheme, applyBrandAccent } from "./lib/theme";
import { AutomationPage } from "./pages/AutomationPage";
import { BotPage } from "./pages/BotPage";
import { CommandsPage } from "./pages/CommandsPage";
import { EventsPage } from "./pages/EventsPage";
import { LogsPage } from "./pages/LogsPage";
import { MediaPage } from "./pages/MediaPage";
import { OverlayPage } from "./pages/OverlayPage";
import { SettingsPage } from "./pages/SettingsPage";
import { TtsPage } from "./pages/TtsPage";

type PageKey = "automation" | "commands" | "bot" | "tts" | "overlay" | "media" | "events" | "logs" | "settings";
type OverlayTourTab = "audience" | "broadcaster" | "chat" | "avatars";

const NAV: Array<{ key: PageKey; label: string }> = [
  { key: "automation", label: "Automation" },
  { key: "commands", label: "Commands" },
  { key: "bot", label: "Bot AI" },
  { key: "tts", label: "TTS" },
  { key: "overlay", label: "Overlay" },
  { key: "media", label: "Media" },
  { key: "events", label: "Events" },
  { key: "logs", label: "Logs" },
  { key: "settings", label: "Settings" },
];

function onboardingTourKey(): string {
  return "velora.onboardingTourSeen.v1";
}

function isPageKey(value: string): value is PageKey {
  return NAV.some((item) => item.key === value);
}

export default function App() {
  const [page, setPage] = useState<PageKey>("automation");
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [signInError, setSignInError] = useState<string | null>(null);
  const [showGuidedTour, setShowGuidedTour] = useState(false);
  const [settingsTourTab, setSettingsTourTab] = useState<"general" | "support">("general");
  const [overlayTourTab, setOverlayTourTab] = useState<OverlayTourTab>("audience");
  const [chatWidth, setChatWidth] = useState<number>(() => {
    const raw = window.localStorage.getItem("velora.chatRailWidth");
    const parsed = raw ? Number(raw) : NaN;
    return Number.isFinite(parsed) ? Math.max(300, Math.min(700, parsed)) : 380;
  });
  const [draggingChatWidth, setDraggingChatWidth] = useState(false);
  const aggressivePollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const autoSignInAttemptedRef = useRef(false);
  const hadSignedInRef = useRef(false);
  const authRef = useRef<AuthStatus | null>(null);
  const chatWidthRef = useRef(chatWidth);
  const realtime = useVeloraRealtime(auth);

  const isSameAuth = (a: AuthStatus | null, b: AuthStatus | null) => {
    if (a === b) return true;
    if (!a || !b) return false;
    return (
      Boolean(a.connected) === Boolean(b.connected) &&
      Boolean(a.configured) === Boolean(b.configured) &&
      (a.accessToken || "") === (b.accessToken || "") &&
      (a.channelId || "") === (b.channelId || "") &&
      (a.channelUsername || "") === (b.channelUsername || "")
    );
  };

  const loadAuth = async () => {
    try {
      const status = await api.getAuthStatus();
      setSignInError((previous) => (previous?.includes("local agent") ? null : previous));
      setAuth((previous) => {
        const normalized: AuthStatus = {
          connected: Boolean(status.connected),
          configured: Boolean(status.configured),
          ...(typeof status.accessToken === "string"
            ? { accessToken: status.accessToken }
            : typeof previous?.accessToken === "string"
              ? { accessToken: previous.accessToken }
              : {}),
          ...(typeof status.channelId === "string"
            ? { channelId: status.channelId }
            : typeof previous?.channelId === "string"
              ? { channelId: previous.channelId }
              : {}),
          ...(typeof status.channelUsername === "string"
            ? { channelUsername: status.channelUsername }
            : typeof previous?.channelUsername === "string"
              ? { channelUsername: previous.channelUsername }
              : {})
        };

        return isSameAuth(previous, normalized) ? previous : normalized;
      });

      if (!status.connected && Boolean(status.configured) && !autoSignInAttemptedRef.current && !signingIn) {
        autoSignInAttemptedRef.current = true;
        void handleSignIn({ silent: true }).then((opened) => {
          // Allow future silent retries if startup raced the agent initialization.
          if (!opened) {
            autoSignInAttemptedRef.current = false;
          }
        });
      }
    } catch (err) {
      // Silently handle connection errors during polling; bootstrap will retry until agent is ready.
      // Keep last known auth to avoid reconnect churn on transient polling/network failures.
    }
  };

  const startAggressivePoll = () => {
    if (aggressivePollRef.current) return;
    let attempts = 0;
    aggressivePollRef.current = setInterval(() => {
      attempts++;
      void loadAuth();
      if (attempts >= 60) {
        clearInterval(aggressivePollRef.current!);
        aggressivePollRef.current = null;
      }
    }, 1000);
  };

  useEffect(() => {
    authRef.current = auth;
  }, [auth]);

  useEffect(() => {
    const isConnected = Boolean(auth?.connected);
    if (isConnected && !hadSignedInRef.current) {
      hadSignedInRef.current = true;
      const key = onboardingTourKey();
      const alreadySeen = window.localStorage.getItem(key) === "1";
      if (!alreadySeen) {
        window.localStorage.setItem(key, "1");
        setShowGuidedTour(true);
      }
      return;
    }

    if (!isConnected) {
      hadSignedInRef.current = false;
    }
  }, [auth?.connected]);

  useEffect(() => {
    void loadAuth();

    // Bootstrap polling: agent startup can race initial UI render.
    // Keep polling frequently until we have auth context, then fall back to regular polling.
    let bootstrapAttempts = 0;
    const bootstrapTimer = setInterval(() => {
      bootstrapAttempts += 1;
      void loadAuth();
      if (authRef.current !== null || bootstrapAttempts >= 30) {
        clearInterval(bootstrapTimer);
      }
    }, 2000);

    const timer = setInterval(() => void loadAuth(), 60000);
    const onFocus = () => void loadAuth();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(bootstrapTimer);
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      if (aggressivePollRef.current) clearInterval(aggressivePollRef.current);
    };
  }, []);

  const isSignedIn = Boolean(auth?.connected);
  const isAgentConnecting = auth === null;

  // Stop aggressive polling once signed in
  useEffect(() => {
    if (isSignedIn && aggressivePollRef.current) {
      clearInterval(aggressivePollRef.current);
      aggressivePollRef.current = null;
    }
  }, [isSignedIn]);
  useEffect(() => {
    if (isSignedIn && getTheme() === "brand") {
      void api.getBrandProfile().then((profile) => {
        if (profile.ok && profile.accentColor) {
          applyBrandAccent(profile.accentColor);
        }
      }).catch(() => { /* silent */ });
    }
  }, [isSignedIn]);

  useEffect(() => {
    chatWidthRef.current = chatWidth;
    window.localStorage.setItem("velora.chatRailWidth", String(chatWidth));
  }, [chatWidth]);

  const onChatResizeStart = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = chatWidthRef.current;
    setDraggingChatWidth(true);

    const onMove = (moveEvent: MouseEvent) => {
      const delta = startX - moveEvent.clientX;
      const viewportMax = Math.max(360, Math.min(780, window.innerWidth - 520));
      const next = Math.max(300, Math.min(viewportMax, startWidth + delta));
      setChatWidth(next);
    };

    const onUp = () => {
      setDraggingChatWidth(false);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const handleSignIn = async (options?: { silent?: boolean }): Promise<boolean> => {
    const silent = Boolean(options?.silent);
    setSigningIn(true);
    if (!silent) {
      setSignInError(null);
    }
    try {
      const authData = await api.getAuthUrl();
      if (!authData.url) {
        if (!silent) {
          setSignInError("OAuth is not configured in the agent.");
        }
        return false;
      }
      if (window.veloraDesktop?.openAuthWindow) {
        await window.veloraDesktop.openAuthWindow(authData.url);
      } else if (window.veloraDesktop?.openExternal) {
        await window.veloraDesktop.openExternal(authData.url);
      } else {
        window.open(authData.url, "_blank", "noopener,noreferrer");
      }
      startAggressivePoll();
      return true;
    } catch (err) {
      if (!silent) {
        setSignInError(err instanceof Error ? err.message : String(err));
      }
      return false;
    } finally {
      setSigningIn(false);
    }
  };

  const handleGuidedTourClose = () => {
    setShowGuidedTour(false);
    setSettingsTourTab("general");
    setOverlayTourTab("audience");
    const key = onboardingTourKey();
    window.localStorage.setItem(key, "1");
  };

  const handleGuidedTourStepChange = (step: GuidedTourStep) => {
    if (!step.page || !isPageKey(step.page)) {
      return;
    }
    setPage(step.page);
    if (step.page === "overlay" && step.overlayTab) {
      setOverlayTourTab(step.overlayTab);
    }
    if (step.page === "settings") {
      const supportStep = step.title.toLowerCase().includes("support");
      setSettingsTourTab(supportStep ? "support" : "general");
    }
  };

  if (!isSignedIn) {
    return (
      <div className="login-screen">
        <div className="login-card">
          <div className="brand-kicker">Velora.tv</div>
          <h1>Bot Console</h1>
          <p className="login-tagline">Manage your stream automations, chat bot, overlays, and more.</p>
          {signInError && <div className="error-banner">{signInError}</div>}
          <button
            className="btn primary login-btn"
            onClick={() => void handleSignIn()}
            disabled={signingIn || isAgentConnecting}
            type="button"
          >
            {isAgentConnecting ? "Connecting to agent..." : signingIn ? "Opening browser..." : "Sign in with Velora"}
          </button>
          <p className="login-hint">
            {auth === null
              ? "Connecting to agent…"
              : signingIn
                ? "Checking your existing Velora session…"
                : "Your browser will open to complete sign-in."}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <div className="top-bar">
        <div className="brand-compact">
          <span className="brand-kicker">Velora.tv</span>
          <span className="brand-title">Bot Console</span>
        </div>
        <div className="beta-chip" role="note" aria-label="Beta release notice">
          BETA
        </div>
        <nav className="top-nav">
          {NAV.map((item) => (
            <button
              key={item.key}
              className={`nav-tab${item.key === page ? " active" : ""}`}
              onClick={() => setPage(item.key)}
              type="button"
            >
              {item.label}
            </button>
          ))}
        </nav>
        <button
          type="button"
          onClick={() => setShowGuidedTour(true)}
          style={{
            marginLeft: "auto",
            padding: "6px 12px",
            border: "1px solid var(--border)",
            borderRadius: 6,
            background: "rgba(255, 255, 255, 0.05)",
            color: "var(--text)",
            cursor: "pointer",
            fontSize: 12,
            fontWeight: 500
          }}
          title="View guided tour"
        >
          ? Tour
        </button>
      </div>
      <div
        className={`app-body${draggingChatWidth ? " resizing" : ""}`}
        style={{ gridTemplateColumns: `minmax(0, 1fr) 8px ${chatWidth}px` }}
      >
        <main className="main-content">
          <StreamInfoBar realtime={realtime.lastMessage} connected={realtime.connected} auth={auth} />
          <section className="page-content">
            {page === "automation" && <AutomationPage auth={auth} />}
            {page === "commands" && <CommandsPage />}
            {page === "bot" && <BotPage />}
            {page === "tts" && <TtsPage />}
            {page === "overlay" && <OverlayPage guidedTab={overlayTourTab} />}
            {page === "media" && <MediaPage />}
            {page === "events" && <EventsPage />}
            {page === "logs" && <LogsPage />}
            {page === "settings" && <SettingsPage initialSection={settingsTourTab} />}
          </section>
        </main>
        <div
          className="chat-resizer"
          onMouseDown={onChatResizeStart}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize chat panel"
        />
        <section className="chat-rail">
          <ChatPanel realtime={realtime.lastMessage} connected={realtime.connected} authConnected={isSignedIn} auth={auth} />
        </section>
      </div>
      <GuidedTour isOpen={showGuidedTour} onClose={handleGuidedTourClose} onStepChange={handleGuidedTourStepChange} />
    </div>
  );
}
