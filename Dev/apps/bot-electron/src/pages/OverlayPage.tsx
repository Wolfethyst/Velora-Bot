import { useEffect, useMemo, useRef, useState } from "react";
import { API_BASE, api } from "../lib/api";
import type { OverlayConfig } from "../lib/types";

type OverlayTab = "audience" | "broadcaster" | "chat" | "avatars";
type ChatSection = "modes" | "layout" | "style";
type AudienceSection = "window" | "layout" | "style";
type BroadcasterSection = "window" | "module" | "alertsLayout" | "alertsStyle" | "jumpscare" | "screenBlock" | "testMedia";
type AvatarsSection = "window" | "background" | "sprites";

type OverlayPageProps = {
  guidedTab?: OverlayTab;
};

const TAB_COPY: Record<OverlayTab, { label: string; title: string; description: string }> = {
  audience: {
    label: "Audience",
    title: "Audience overlay",
    description: "Configure audience-facing alert and chat visuals for your main stream scene."
  },
  broadcaster: {
    label: "Broadcaster",
    title: "Broadcaster overlay",
    description: "Configure your local helper overlay for alerts, screen block actions, and chat."
  },
  chat: {
    label: "Chat",
    title: "Chat-only overlay",
    description: "Dedicated broadcaster-style chat overlay window for always-on-top monitoring."
  },
  avatars: {
    label: "Avatars",
    title: "Avatar overlay",
    description: "Spawn a moving sprite for each viewer after their first chat message."
  }
};

function ColorField(props: {
  label: string;
  value: string;
  placeholder: string;
  allowAlpha?: boolean;
  onChange: (value: string) => void;
}) {
  const parsed = parseColorInput(props.value, props.placeholder);

  const handleColorChange = (hex: string) => {
    if (props.allowAlpha) {
      props.onChange(toRgbaString(hex, parsed.alpha));
      return;
    }
    props.onChange(hex);
  };

  const handleAlphaChange = (alpha: number) => {
    props.onChange(toRgbaString(parsed.hex, alpha));
  };

  return (
    <label className="overlay-field">
      <span>{props.label}</span>
      <div className="overlay-color-row">
        <input
          type="color"
          value={parsed.hex}
          onChange={(event) => handleColorChange(event.target.value)}
          className="overlay-color-picker"
        />
        {props.allowAlpha ? (
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={parsed.alpha}
            onChange={(event) => handleAlphaChange(Number(event.target.value))}
            className="overlay-alpha-slider"
            aria-label={`${props.label} alpha`}
          />
        ) : null}
        <input
          className="input"
          value={props.value}
          onChange={(event) => props.onChange(event.target.value)}
          placeholder={props.placeholder}
        />
      </div>
    </label>
  );
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(0, Math.min(1, value));
}

function toHexChannel(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0");
}

function toRgbaString(hex: string, alpha: number): string {
  const clean = hex.trim().replace(/^#/, "");
  const value = clean.length === 3
    ? clean.split("").map((c) => `${c}${c}`).join("")
    : clean.padEnd(6, "0").slice(0, 6);
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${clamp01(alpha)})`;
}

function parseColorInput(value: string, fallback: string): { hex: string; alpha: number } {
  const source = (value || fallback || "").trim();

  const hexMatch = source.match(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/);
  if (hexMatch) {
    const raw = hexMatch[1] ?? "";
    if (raw.length === 3) {
      const expanded = raw.split("").map((c) => `${c}${c}`).join("");
      return { hex: `#${expanded}`.toLowerCase(), alpha: 1 };
    }
    if (raw.length === 6) {
      return { hex: `#${raw}`.toLowerCase(), alpha: 1 };
    }
    const rgb = raw.slice(0, 6);
    const alpha = parseInt(raw.slice(6, 8), 16) / 255;
    return { hex: `#${rgb}`.toLowerCase(), alpha: clamp01(alpha) };
  }

  const rgbaMatch = source.match(/^rgba?\(([^)]+)\)$/i);
  if (rgbaMatch) {
    const parts = (rgbaMatch[1] ?? "").split(",").map((part) => part.trim());
    if (parts.length >= 3) {
      const r = Number(parts[0] ?? "");
      const g = Number(parts[1] ?? "");
      const b = Number(parts[2] ?? "");
      const alpha = parts.length >= 4 ? clamp01(Number(parts[3] ?? "")) : 1;
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return {
          hex: `#${toHexChannel(r)}${toHexChannel(g)}${toHexChannel(b)}`,
          alpha
        };
      }
    }
  }

  return { hex: "#d8e2ee", alpha: 1 };
}

function NumberField(props: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  onChange: (value: number) => void;
}) {
  return (
    <label className="overlay-field">
      <span>{props.label}</span>
      <div className="overlay-number-row">
        <input
          className="input"
          type="number"
          min={props.min}
          max={props.max}
          step={props.step}
          value={props.value}
          onChange={(event) => props.onChange(Number(event.target.value))}
        />
        {props.suffix ? <span className="overlay-number-suffix">{props.suffix}</span> : null}
      </div>
    </label>
  );
}

function SwitchField(props: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  hint?: string;
}) {
  return (
    <label className="overlay-field overlay-field-full">
      <div className="overlay-switch-row">
        <span>{props.label}</span>
        <button
          type="button"
          role="switch"
          aria-checked={props.checked}
          className={`overlay-switch ${props.checked ? "on" : "off"}`}
          onClick={() => props.onChange(!props.checked)}
        >
          <span className="overlay-switch-knob" />
        </button>
      </div>
      {props.hint ? <span className="muted" style={{ fontSize: 12 }}>{props.hint}</span> : null}
    </label>
  );
}

export function OverlayPage({ guidedTab }: OverlayPageProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const suppressNextLiveApplyRef = useRef(false);
  const liveApplyTimerRef = useRef<number | null>(null);
  const [tab, setTab] = useState<OverlayTab>("audience");
  const [audienceMode, setAudienceMode] = useState<"alerts">("alerts");
  const [broadcasterMode, setBroadcasterMode] = useState<"alerts" | "screenBlock">("alerts");
  const [config, setConfig] = useState<OverlayConfig>({});
  const [status, setStatus] = useState("Ready");
  const [jumpscareTestMedia, setJumpscareTestMedia] = useState("");
  const [isBroadcasterOverlayOpen, setIsBroadcasterOverlayOpen] = useState(false);
  const [isChatOverlayOpen, setIsChatOverlayOpen] = useState(false);
  const [audienceSectionOpen, setAudienceSectionOpen] = useState<AudienceSection | null>("window");
  const [broadcasterSectionOpen, setBroadcasterSectionOpen] = useState<BroadcasterSection | null>("window");
  const [chatSectionOpen, setChatSectionOpen] = useState<ChatSection | null>("modes");
  const [avatarsSectionOpen, setAvatarsSectionOpen] = useState<AvatarsSection | null>("window");

  useEffect(() => {
    if (!guidedTab) return;
    setTab(guidedTab);
  }, [guidedTab]);

  const pushPreviewConfig = (nextConfig: OverlayConfig) => {
    if (iframeRef.current?.contentWindow) {
      iframeRef.current.contentWindow.postMessage({ type: "preview.config", config: nextConfig }, "*");
    }
  };

  const setC = (patch: Partial<OverlayConfig>) => {
    setConfig((current) => {
      const next = { ...current, ...patch };
      pushPreviewConfig(next);
      return next;
    });
  };

  const load = async () => {
    try {
      const payload = await api.getOverlayConfig();
      const nextConfig = payload || {};
      suppressNextLiveApplyRef.current = true;
      setConfig(nextConfig);
      pushPreviewConfig(nextConfig);
      setStatus("Overlay config loaded.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (suppressNextLiveApplyRef.current) {
      suppressNextLiveApplyRef.current = false;
      return;
    }

    if (liveApplyTimerRef.current !== null) {
      window.clearTimeout(liveApplyTimerRef.current);
    }

    liveApplyTimerRef.current = window.setTimeout(() => {
      void (async () => {
        try {
          await api.updateOverlayConfig(config);
          setStatus("Overlay changes applied in real time.");
        } catch (err) {
          setStatus(err instanceof Error ? err.message : String(err));
        }
      })();
    }, 180);

    return () => {
      if (liveApplyTimerRef.current !== null) {
        window.clearTimeout(liveApplyTimerRef.current);
      }
    };
  }, [config]);

  useEffect(() => {
    if (broadcasterMode === "alerts") {
      setBroadcasterSectionOpen((current) => {
        if (!current) return current;
        if (current === "jumpscare" || current === "screenBlock" || current === "testMedia") {
          return "alertsLayout";
        }
        return current;
      });
      return;
    }

    setBroadcasterSectionOpen((current) => {
      if (!current) return current;
      if (current === "alertsLayout" || current === "alertsStyle") {
        return "jumpscare";
      }
      return current;
    });
  }, [broadcasterMode]);

  const save = async () => {
    try {
      await api.updateOverlayConfig(config);
      setStatus("Overlay config saved.");
      await load();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const trigger = async (type: string) => {
    try {
      let testPayload: Record<string, unknown> = {};
      if (type === "overlay.alert") {
        testPayload = { title: "New follower", message: "Test alert from Velora", durationMs: Number(config.alertDurationMs || 2500) };
      } else if (type === "broadcaster.alert") {
        testPayload = { message: "Test alert from Velora", from: "bot-console" };
      } else if (type === "broadcaster.jumpscare") {
        testPayload = {
          path: jumpscareTestMedia,
          durationMs: Number(config.jumpscareDurationMs || 2500)
        };
      } else {
        testPayload = {
          text: String(config.blockText || "BLOCKED"),
          durationMs: Number(config.blockDurationMs || 3000)
        };
      }

      await api.sendOverlayTest(type, testPayload);
      setStatus(`Triggered ${type}`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const streamOverlayUrl = useMemo(() => `${API_BASE}/overlay/stream`, []);
  const streamOverlayPreviewUrl = useMemo(() => `${API_BASE}/overlay/stream?preview=1`, []);
  const broadcasterOverlayPreviewUrl = useMemo(() => `${API_BASE}/overlay/broadcaster?preview=1`, []);
  const chatOverlayPreviewUrl = useMemo(() => `${API_BASE}/overlay/chat?preview=1`, []);
  const avatarsOverlayPreviewUrl = useMemo(() => `${API_BASE}/overlay/avatars?preview=1`, []);
  const broadcasterOverlayUrl = useMemo(() => `${API_BASE}/overlay/broadcaster`, []);
  const chatOverlayUrl = useMemo(() => `${API_BASE}/overlay/chat`, []);
  const avatarsOverlayUrl = useMemo(() => `${API_BASE}/overlay/avatars`, []);
  const previewUrl = useMemo(() => {
    if (tab === "chat") return chatOverlayPreviewUrl;
    if (tab === "avatars") return avatarsOverlayPreviewUrl;
    if (tab === "audience") {
      return streamOverlayPreviewUrl;
    }
    if (tab === "broadcaster") {
      return broadcasterOverlayPreviewUrl;
    }
    return streamOverlayPreviewUrl;
  }, [
    tab,
    chatOverlayPreviewUrl,
    avatarsOverlayPreviewUrl,
    broadcasterOverlayPreviewUrl,
    streamOverlayPreviewUrl
  ]);
  const previewAspectRatio = useMemo(() => {
    const w = window.screen?.width || 16;
    const h = window.screen?.height || 9;
    const ratio = h > 0 ? w / h : 16 / 9;
    return Math.max(0.5, Math.min(3, ratio));
  }, []);

  const openExternal = async (url: string) => {
    try {
      if (window.veloraDesktop?.openExternal) {
        await window.veloraDesktop.openExternal(url);
      } else {
        window.open(url, "_blank", "noopener,noreferrer");
      }
    } catch {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };

  const refreshPreviewFrame = () => {
    const frame = iframeRef.current;
    if (!frame) return;

    const currentSrc = frame.getAttribute("src") || previewUrl;
    try {
      const refreshedUrl = new URL(currentSrc, window.location.href);
      refreshedUrl.searchParams.set("_ts", String(Date.now()));
      frame.src = refreshedUrl.toString();
    } catch {
      frame.src = previewUrl;
    }
  };

  const openBroadcasterOverlay = async () => {
    try {
      if (window.veloraDesktop?.openBroadcasterOverlay) {
        const result = await window.veloraDesktop.openBroadcasterOverlay();
        if (!result.ok) throw new Error(result.error || "Failed to open broadcaster overlay.");
        setIsBroadcasterOverlayOpen(true);
        setStatus("Opened broadcaster overlay window.");
        return;
      }
      await openExternal(broadcasterOverlayUrl);
      setStatus("Opened broadcaster overlay in browser.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const closeBroadcasterOverlay = async () => {
    try {
      if (!window.veloraDesktop?.closeBroadcasterOverlay) {
        setStatus("Native overlay close is unavailable in this runtime.");
        return;
      }
      const result = await window.veloraDesktop.closeBroadcasterOverlay();
      if (!result.ok) throw new Error(result.error || "Failed to close broadcaster overlay.");
      setIsBroadcasterOverlayOpen(false);
      setStatus("Broadcaster overlay closed.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const openChatOverlay = async () => {
    try {
      if (window.veloraDesktop?.openChatOverlay) {
        const result = await window.veloraDesktop.openChatOverlay();
        if (!result.ok) throw new Error(result.error || "Failed to open chat overlay.");
        setIsChatOverlayOpen(true);
        setStatus("Opened chat overlay window.");
        return;
      }
      await openExternal(chatOverlayUrl);
      setStatus("Opened chat overlay in browser.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const closeChatOverlay = async () => {
    try {
      if (!window.veloraDesktop?.closeChatOverlay) {
        setStatus("Native chat overlay close is unavailable in this runtime.");
        return;
      }
      const result = await window.veloraDesktop.closeChatOverlay();
      if (!result.ok) throw new Error(result.error || "Failed to close chat overlay.");
      setIsChatOverlayOpen(false);
      setStatus("Chat overlay closed.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const browseJumpscareMedia = async () => {
    if (!window.veloraDesktop?.openFile) return;
    const result = await window.veloraDesktop.openFile([
      { name: "Media Files", extensions: ["gif", "mp4", "webm", "mov", "png", "jpg", "jpeg"] }
    ]);
    if (!result.canceled && result.filePath) {
      setJumpscareTestMedia(result.filePath);
    }
  };

  const toggleBroadcasterOverlay = async () => {
    if (isBroadcasterOverlayOpen) {
      await closeBroadcasterOverlay();
      return;
    }
    await openBroadcasterOverlay();
  };

  const toggleChatOverlay = async () => {
    if (isChatOverlayOpen) {
      await closeChatOverlay();
      return;
    }
    await openChatOverlay();
  };

  const refreshOverlay = async () => {
    try {
      await api.refreshOverlay();
      refreshPreviewFrame();
      setStatus("Live overlays refreshed.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const activeTab = TAB_COPY[tab];
  const toggleChatSection = (next: ChatSection) => {
    setChatSectionOpen((current) => (current === next ? null : next));
  };
  const toggleAudienceSection = (next: AudienceSection) => {
    setAudienceSectionOpen((current) => (current === next ? null : next));
  };
  const toggleBroadcasterSection = (next: BroadcasterSection) => {
    setBroadcasterSectionOpen((current) => (current === next ? null : next));
  };
  const toggleAvatarsSection = (next: AvatarsSection) => {
    setAvatarsSectionOpen((current) => (current === next ? null : next));
  };

  return (
    <div className="page-grid overlay-layout">
      <div className="panel overlay-settings-panel">
        <div className="overlay-header">
          <div>
            <strong>Overlay Studio</strong>
            <p className="muted overlay-header-copy">Edit one overlay mode at a time and preview the result before saving.</p>
          </div>
          <span className="muted overlay-status">{status}</span>
        </div>

        <div className="overlay-tab-row">
          {Object.entries(TAB_COPY).map(([key, value]) => (
            <button
              key={key}
              className={`overlay-tab ${tab === key ? "active" : ""}`}
              type="button"
              onClick={() => setTab(key as OverlayTab)}
            >
              <span>{value.label}</span>
            </button>
          ))}
        </div>

        <div className="overlay-section-card overlay-section-intro">
          <div>
            <div className="overlay-section-kicker">Now editing</div>
            <strong>{activeTab.title}</strong>
          </div>
          <p className="muted">{activeTab.description}</p>
        </div>

        {tab === "audience" ? (
          <div className="overlay-accordion">
            <section className={`overlay-section-card overlay-collapsible-section ${audienceSectionOpen === "window" ? "open" : ""}`}>
              <button
                type="button"
                className="overlay-collapsible-toggle"
                aria-expanded={audienceSectionOpen === "window"}
                onClick={() => toggleAudienceSection("window")}
              >
                <span className="overlay-card-title">Overlay window</span>
                <span className="overlay-collapsible-icon">{audienceSectionOpen === "window" ? "-" : "+"}</span>
              </button>
              {audienceSectionOpen === "window" ? (
                <div className="overlay-collapsible-body">
                  <div className="mono overlay-link-url">{streamOverlayUrl}</div>
                  <div className="row-wrap">
                    <button className="btn" type="button" onClick={() => void openExternal(streamOverlayUrl)}>Open in browser</button>
                  </div>
                </div>
              ) : null}
            </section>

            <section className={`overlay-section-card overlay-collapsible-section ${audienceSectionOpen === "layout" ? "open" : ""}`}>
              <button
                type="button"
                className="overlay-collapsible-toggle"
                aria-expanded={audienceSectionOpen === "layout"}
                onClick={() => toggleAudienceSection("layout")}
              >
                <span className="overlay-card-title">Alert layout & motion</span>
                <span className="overlay-collapsible-icon">{audienceSectionOpen === "layout" ? "-" : "+"}</span>
              </button>
              {audienceSectionOpen === "layout" ? (
                <div className="overlay-collapsible-body">
                  <div className="overlay-form-grid overlay-form-grid-2">
                    <label className="overlay-field">
                      <span>Position</span>
                      <select
                        className="select"
                        value={String(config.alertPosition || "top-right")}
                        onChange={(event) => setC({ alertPosition: event.target.value })}
                      >
                        {["top-right", "top-left", "top-center", "bottom-right", "bottom-left", "bottom-center", "center"].map((pos) => (
                          <option key={pos} value={pos}>{pos}</option>
                        ))}
                      </select>
                    </label>
                    <label className="overlay-field">
                      <span>Animation</span>
                      <select
                        className="select"
                        value={String(config.animationIn || "fadeInUp")}
                        onChange={(event) => setC({ animationIn: event.target.value })}
                      >
                        {["fadeInUp", "fadeIn", "slideInRight", "slideInLeft", "bounceIn", "none"].map((anim) => (
                          <option key={anim} value={anim}>{anim}</option>
                        ))}
                      </select>
                    </label>
                    <NumberField
                      label="Duration"
                      value={Number(config.alertDurationMs || 2500)}
                      min={500}
                      step={100}
                      suffix="ms"
                      onChange={(value) => setC({ alertDurationMs: value || 2500 })}
                    />
                    <NumberField
                      label="Font size"
                      value={Number(config.alertFontSize || 16)}
                      min={10}
                      max={40}
                      suffix="px"
                      onChange={(value) => setC({ alertFontSize: value || 16 })}
                    />
                  </div>
                </div>
              ) : null}
            </section>

            <section className={`overlay-section-card overlay-collapsible-section ${audienceSectionOpen === "style" ? "open" : ""}`}>
              <button
                type="button"
                className="overlay-collapsible-toggle"
                aria-expanded={audienceSectionOpen === "style"}
                onClick={() => toggleAudienceSection("style")}
              >
                <span className="overlay-card-title">Alert style</span>
                <span className="overlay-collapsible-icon">{audienceSectionOpen === "style" ? "-" : "+"}</span>
              </button>
              {audienceSectionOpen === "style" ? (
                <div className="overlay-collapsible-body">
                  <div className="overlay-form-grid overlay-form-grid-2">
                    <ColorField
                      label="Background"
                      value={String(config.alertBgColor || "")}
                      placeholder="rgba(245,196,81,0.15)"
                      onChange={(value) => setC({ alertBgColor: value })}
                    />
                    <ColorField
                      label="Text"
                      value={String(config.alertTextColor || "")}
                      placeholder="#f5c451"
                      onChange={(value) => setC({ alertTextColor: value })}
                    />
                    <ColorField
                      label="Border"
                      value={String(config.alertBorderColor || "")}
                      placeholder="rgba(245,196,81,0.5)"
                      onChange={(value) => setC({ alertBorderColor: value })}
                    />
                    <NumberField
                      label="Corner radius"
                      value={Number(config.alertBorderRadius || 12)}
                      min={0}
                      max={40}
                      suffix="px"
                      onChange={(value) => setC({ alertBorderRadius: value || 12 })}
                    />
                  </div>
                </div>
              ) : null}
            </section>
          </div>
        ) : null}

        {tab === "broadcaster" ? (
          <div className="overlay-accordion">
            <section className={`overlay-section-card overlay-collapsible-section ${broadcasterSectionOpen === "window" ? "open" : ""}`}>
              <button
                type="button"
                className="overlay-collapsible-toggle"
                aria-expanded={broadcasterSectionOpen === "window"}
                onClick={() => toggleBroadcasterSection("window")}
              >
                <span className="overlay-card-title">Overlay window</span>
                <span className="overlay-collapsible-icon">{broadcasterSectionOpen === "window" ? "-" : "+"}</span>
              </button>
              {broadcasterSectionOpen === "window" ? (
                <div className="overlay-collapsible-body">
                  <div className="mono overlay-link-url">{broadcasterOverlayUrl}</div>
                  <div className="row-wrap">
                    <div className="overlay-inline-toggle">
                      <span className="muted" style={{ fontSize: 12 }}>Native window</span>
                      <button type="button" role="switch" aria-checked={isBroadcasterOverlayOpen} className={`overlay-switch ${isBroadcasterOverlayOpen ? "on" : "off"}`} onClick={() => void toggleBroadcasterOverlay()}>
                        <span className="overlay-switch-knob" />
                      </button>
                    </div>
                    <button className="btn" type="button" onClick={() => void openExternal(broadcasterOverlayUrl)}>Open in browser</button>
                  </div>
                </div>
              ) : null}
            </section>

            <section className={`overlay-section-card overlay-collapsible-section ${broadcasterSectionOpen === "module" ? "open" : ""}`}>
              <button
                type="button"
                className="overlay-collapsible-toggle"
                aria-expanded={broadcasterSectionOpen === "module"}
                onClick={() => toggleBroadcasterSection("module")}
              >
                <span className="overlay-card-title">Broadcaster module</span>
                <span className="overlay-collapsible-icon">{broadcasterSectionOpen === "module" ? "-" : "+"}</span>
              </button>
              {broadcasterSectionOpen === "module" ? (
                <div className="overlay-collapsible-body">
                  <div className="overlay-tab-row">
                    <button className={`overlay-tab ${broadcasterMode === "alerts" ? "active" : ""}`} type="button" onClick={() => setBroadcasterMode("alerts")}>Alerts</button>
                    <button className={`overlay-tab ${broadcasterMode === "screenBlock" ? "active" : ""}`} type="button" onClick={() => setBroadcasterMode("screenBlock")}>Screen Block</button>
                  </div>
                </div>
              ) : null}
            </section>

            {broadcasterMode === "alerts" ? (
              <>
                <section className={`overlay-section-card overlay-collapsible-section ${broadcasterSectionOpen === "alertsLayout" ? "open" : ""}`}>
                  <button
                    type="button"
                    className="overlay-collapsible-toggle"
                    aria-expanded={broadcasterSectionOpen === "alertsLayout"}
                    onClick={() => toggleBroadcasterSection("alertsLayout")}
                  >
                    <span className="overlay-card-title">Alert layout & motion</span>
                    <span className="overlay-collapsible-icon">{broadcasterSectionOpen === "alertsLayout" ? "-" : "+"}</span>
                  </button>
                  {broadcasterSectionOpen === "alertsLayout" ? (
                    <div className="overlay-collapsible-body">
                      <div className="overlay-form-grid overlay-form-grid-2">
                        <label className="overlay-field">
                          <span>Position</span>
                          <select className="select" value={String(config.alertPosition || "top-right")} onChange={(event) => setC({ alertPosition: event.target.value })}>
                            {["top-right", "top-left", "top-center", "bottom-right", "bottom-left", "bottom-center", "center"].map((pos) => (
                              <option key={pos} value={pos}>{pos}</option>
                            ))}
                          </select>
                        </label>
                        <label className="overlay-field">
                          <span>Animation</span>
                          <select className="select" value={String(config.animationIn || "fadeInUp")} onChange={(event) => setC({ animationIn: event.target.value })}>
                            {["fadeInUp", "fadeIn", "slideInRight", "slideInLeft", "bounceIn", "none"].map((anim) => (
                              <option key={anim} value={anim}>{anim}</option>
                            ))}
                          </select>
                        </label>
                        <NumberField label="Duration" value={Number(config.alertDurationMs || 2500)} min={500} step={100} suffix="ms" onChange={(value) => setC({ alertDurationMs: value || 2500 })} />
                        <NumberField label="Font size" value={Number(config.alertFontSize || 13)} min={10} max={40} suffix="px" onChange={(value) => setC({ alertFontSize: value || 13 })} />
                      </div>
                    </div>
                  ) : null}
                </section>

                <section className={`overlay-section-card overlay-collapsible-section ${broadcasterSectionOpen === "alertsStyle" ? "open" : ""}`}>
                  <button
                    type="button"
                    className="overlay-collapsible-toggle"
                    aria-expanded={broadcasterSectionOpen === "alertsStyle"}
                    onClick={() => toggleBroadcasterSection("alertsStyle")}
                  >
                    <span className="overlay-card-title">Visual style</span>
                    <span className="overlay-collapsible-icon">{broadcasterSectionOpen === "alertsStyle" ? "-" : "+"}</span>
                  </button>
                  {broadcasterSectionOpen === "alertsStyle" ? (
                    <div className="overlay-collapsible-body">
                      <div className="overlay-form-grid overlay-form-grid-2">
                        <ColorField label="Background" value={String(config.alertBgColor || "")} placeholder="rgba(245,196,81,0.15)" onChange={(value) => setC({ alertBgColor: value })} />
                        <ColorField label="Text" value={String(config.alertTextColor || "")} placeholder="#f5c451" onChange={(value) => setC({ alertTextColor: value })} />
                        <ColorField label="Border" value={String(config.alertBorderColor || "")} placeholder="rgba(245,196,81,0.5)" onChange={(value) => setC({ alertBorderColor: value })} />
                        <NumberField label="Corner radius" value={Number(config.alertBorderRadius || 10)} min={0} max={40} suffix="px" onChange={(value) => setC({ alertBorderRadius: value || 10 })} />
                      </div>
                    </div>
                  ) : null}
                </section>
              </>
            ) : null}

            {broadcasterMode === "screenBlock" ? (
              <>
                <section className={`overlay-section-card overlay-collapsible-section ${broadcasterSectionOpen === "jumpscare" ? "open" : ""}`}>
                  <button
                    type="button"
                    className="overlay-collapsible-toggle"
                    aria-expanded={broadcasterSectionOpen === "jumpscare"}
                    onClick={() => toggleBroadcasterSection("jumpscare")}
                  >
                    <span className="overlay-card-title">Jumpscare playback</span>
                    <span className="overlay-collapsible-icon">{broadcasterSectionOpen === "jumpscare" ? "-" : "+"}</span>
                  </button>
                  {broadcasterSectionOpen === "jumpscare" ? (
                    <div className="overlay-collapsible-body">
                      <div className="overlay-form-grid overlay-form-grid-2">
                        <NumberField label="Duration" value={Number(config.jumpscareDurationMs || 2000)} min={500} step={100} suffix="ms" onChange={(value) => setC({ jumpscareDurationMs: value || 2000 })} />
                        <NumberField label="Volume" value={Number(config.jumpscareVolume ?? 1)} min={0} max={1} step={0.1} onChange={(value) => setC({ jumpscareVolume: value })} />
                        <label className="overlay-field">
                          <span>Fit mode</span>
                          <select className="select" value={String(config.jumpscareFit || "contain")} onChange={(event) => setC({ jumpscareFit: event.target.value })}>
                            {["contain", "cover", "fill", "none"].map((fit) => (
                              <option key={fit} value={fit}>{fit}</option>
                            ))}
                          </select>
                        </label>
                        <ColorField label="Backdrop" value={String(config.jumpscareBgColor || "")} placeholder="#000000" onChange={(value) => setC({ jumpscareBgColor: value })} />
                      </div>
                    </div>
                  ) : null}
                </section>

                <section className={`overlay-section-card overlay-collapsible-section ${broadcasterSectionOpen === "screenBlock" ? "open" : ""}`}>
                  <button
                    type="button"
                    className="overlay-collapsible-toggle"
                    aria-expanded={broadcasterSectionOpen === "screenBlock"}
                    onClick={() => toggleBroadcasterSection("screenBlock")}
                  >
                    <span className="overlay-card-title">Screen block style</span>
                    <span className="overlay-collapsible-icon">{broadcasterSectionOpen === "screenBlock" ? "-" : "+"}</span>
                  </button>
                  {broadcasterSectionOpen === "screenBlock" ? (
                    <div className="overlay-collapsible-body">
                      <div className="overlay-form-grid overlay-form-grid-2">
                        <NumberField label="Duration" value={Number(config.blockDurationMs || 3500)} min={500} step={100} suffix="ms" onChange={(value) => setC({ blockDurationMs: value || 3500 })} />
                        <NumberField label="Font size" value={Number(config.blockFontSize || 24)} min={12} max={72} suffix="px" onChange={(value) => setC({ blockFontSize: value || 24 })} />
                        <label className="overlay-field overlay-field-full">
                          <span>Block text</span>
                          <input className="input" value={String(config.blockText || "")} onChange={(event) => setC({ blockText: event.target.value })} placeholder="Temporary BRB" />
                        </label>
                        <ColorField label="Backdrop" value={String(config.blockBgColor || "")} placeholder="rgba(0,0,0,0.95)" onChange={(value) => setC({ blockBgColor: value })} />
                        <NumberField label="Opacity" value={Number(config.blockOpacity ?? 1)} min={0} max={1} step={0.05} onChange={(value) => setC({ blockOpacity: value })} />
                        <NumberField label="Width" value={Number(config.blockWidthPct || 100)} min={1} max={100} suffix="%" onChange={(value) => setC({ blockWidthPct: value || 100 })} />
                        <NumberField label="Height" value={Number(config.blockHeightPct || 100)} min={1} max={100} suffix="%" onChange={(value) => setC({ blockHeightPct: value || 100 })} />
                        <NumberField label="X position" value={Number(config.blockXPct || 0)} min={0} max={100} suffix="%" onChange={(value) => setC({ blockXPct: value || 0 })} />
                        <NumberField label="Y position" value={Number(config.blockYPct || 0)} min={0} max={100} suffix="%" onChange={(value) => setC({ blockYPct: value || 0 })} />
                      </div>
                    </div>
                  ) : null}
                </section>

                <section className={`overlay-section-card overlay-collapsible-section ${broadcasterSectionOpen === "testMedia" ? "open" : ""}`}>
                  <button
                    type="button"
                    className="overlay-collapsible-toggle"
                    aria-expanded={broadcasterSectionOpen === "testMedia"}
                    onClick={() => toggleBroadcasterSection("testMedia")}
                  >
                    <span className="overlay-card-title">Test media</span>
                    <span className="overlay-collapsible-icon">{broadcasterSectionOpen === "testMedia" ? "-" : "+"}</span>
                  </button>
                  {broadcasterSectionOpen === "testMedia" ? (
                    <div className="overlay-collapsible-body">
                      <p className="muted overlay-section-help">Use a local GIF or video for jumpscare test firing.</p>
                      <div className="overlay-browse-row">
                        <input className="input" placeholder="Choose a local GIF or video" value={jumpscareTestMedia} onChange={(event) => setJumpscareTestMedia(event.target.value)} />
                        <button className="btn" type="button" onClick={() => void browseJumpscareMedia()}>Browse</button>
                      </div>
                    </div>
                  ) : null}
                </section>
              </>
            ) : null}
          </div>
        ) : null}

        {tab === "chat" ? (
          <>
            <div className="overlay-accordion">
              <section className={`overlay-section-card overlay-collapsible-section ${chatSectionOpen === "modes" ? "open" : ""}`}>
                <button
                  type="button"
                  className="overlay-collapsible-toggle"
                  aria-expanded={chatSectionOpen === "modes"}
                  onClick={() => toggleChatSection("modes")}
                >
                  <span className="overlay-card-title">Chat modes</span>
                  <span className="overlay-collapsible-icon">{chatSectionOpen === "modes" ? "-" : "+"}</span>
                </button>
                {chatSectionOpen === "modes" ? (
                  <div className="overlay-collapsible-body">
                    <p className="muted overlay-section-help">Enable chat for specific overlay contexts.</p>
                    <div className="mono overlay-link-url">{chatOverlayUrl}</div>
                    <div className="row-wrap">
                      <div className="overlay-inline-toggle">
                        <span className="muted" style={{ fontSize: 12 }}>Native window</span>
                        <button type="button" role="switch" aria-checked={isChatOverlayOpen} className={`overlay-switch ${isChatOverlayOpen ? "on" : "off"}`} onClick={() => void toggleChatOverlay()}>
                          <span className="overlay-switch-knob" />
                        </button>
                      </div>
                      <button className="btn" type="button" onClick={() => void openExternal(chatOverlayUrl)}>Open in browser</button>
                    </div>
                    <SwitchField
                      label="Enable in Audience overlay"
                      checked={Boolean(config.audienceChatEnabled ?? true)}
                      onChange={(checked) => setC({ audienceChatEnabled: checked })}
                      hint="Show chat integrated into your main stream overlay."
                    />
                    <SwitchField
                      label="Enable in Broadcaster overlay"
                      checked={Boolean(config.broadcasterChatEnabled ?? true)}
                      onChange={(checked) => setC({ broadcasterChatEnabled: checked })}
                      hint="Show chat in the local broadcaster helper overlay."
                    />
                    <SwitchField
                      label="Enable Standalone chat"
                      checked={isChatOverlayOpen}
                      onChange={(checked) => {
                        if (checked) {
                          void openChatOverlay();
                        } else {
                          void closeChatOverlay();
                        }
                      }}
                      hint="Open a dedicated always-on-top chat window."
                    />
                  </div>
                ) : null}
              </section>

              <section className={`overlay-section-card overlay-collapsible-section ${chatSectionOpen === "layout" ? "open" : ""}`}>
                <button
                  type="button"
                  className="overlay-collapsible-toggle"
                  aria-expanded={chatSectionOpen === "layout"}
                  onClick={() => toggleChatSection("layout")}
                >
                  <span className="overlay-card-title">Panel layout</span>
                  <span className="overlay-collapsible-icon">{chatSectionOpen === "layout" ? "-" : "+"}</span>
                </button>
                {chatSectionOpen === "layout" ? (
                  <div className="overlay-collapsible-body">
                    <p className="muted overlay-section-help">These values place the chat panel inside the transparent full-screen chat overlay window.</p>
                    <div className="overlay-form-grid overlay-form-grid-2">
                      <NumberField
                        label="Width"
                        value={Number(config.chatWidthPct || 28)}
                        min={10}
                        max={80}
                        suffix="%"
                        onChange={(value) => setC({ chatWidthPct: value || 28 })}
                      />
                      <NumberField
                        label="Height"
                        value={Number(config.chatHeightPct || 64)}
                        min={10}
                        max={90}
                        suffix="%"
                        onChange={(value) => setC({ chatHeightPct: value || 64 })}
                      />
                      <NumberField
                        label="X position"
                        value={Number(config.chatXPct || 70)}
                        min={0}
                        max={100}
                        suffix="%"
                        onChange={(value) => setC({ chatXPct: value || 70 })}
                      />
                      <NumberField
                        label="Y position"
                        value={Number(config.chatYPct || 18)}
                        min={0}
                        max={100}
                        suffix="%"
                        onChange={(value) => setC({ chatYPct: value || 18 })}
                      />
                    </div>
                  </div>
                ) : null}
              </section>

              <section className={`overlay-section-card overlay-collapsible-section ${chatSectionOpen === "style" ? "open" : ""}`}>
                <button
                  type="button"
                  className="overlay-collapsible-toggle"
                  aria-expanded={chatSectionOpen === "style"}
                  onClick={() => toggleChatSection("style")}
                >
                  <span className="overlay-card-title">Visual style</span>
                  <span className="overlay-collapsible-icon">{chatSectionOpen === "style" ? "-" : "+"}</span>
                </button>
                {chatSectionOpen === "style" ? (
                  <div className="overlay-collapsible-body">
                    <div className="overlay-form-grid overlay-form-grid-2">
                      <ColorField
                        label="Panel background"
                        value={String(config.chatBgColor || "")}
                        placeholder="rgba(8,12,18,0.64)"
                        allowAlpha
                        onChange={(value) => setC({ chatBgColor: value })}
                      />
                      <label className="overlay-field overlay-field-full">
                        <span className="muted" style={{ fontSize: 12 }}>
                          Set panel background alpha to 0 for fully transparent background.
                        </span>
                      </label>
                      <SwitchField
                        label="Force fully transparent panel"
                        checked={Boolean(config.chatTransparentBg)}
                        onChange={(checked) => setC({ chatTransparentBg: checked })}
                      />
                      <ColorField
                        label="Panel border"
                        value={String(config.chatBorderColor || "")}
                        placeholder="rgba(140,164,188,0.28)"
                        allowAlpha
                        onChange={(value) => setC({ chatBorderColor: value })}
                      />
                      <ColorField
                        label="Message text"
                        value={String(config.chatTextColor || "")}
                        placeholder="#d8e2ee"
                        onChange={(value) => setC({ chatTextColor: value })}
                      />
                      <ColorField
                        label="Username color (fallback)"
                        value={String(config.chatUsernameColor || "")}
                        placeholder="#f5c451"
                        onChange={(value) => setC({ chatUsernameColor: value })}
                      />
                      <ColorField
                        label="Timestamp color"
                        value={String(config.chatMetaColor || "")}
                        placeholder="rgba(216,226,238,0.48)"
                        allowAlpha
                        onChange={(value) => setC({ chatMetaColor: value })}
                      />
                      <NumberField
                        label="Font size"
                        value={Number(config.chatFontSize || 15)}
                        min={11}
                        max={28}
                        suffix="px"
                        onChange={(value) => setC({ chatFontSize: value || 15 })}
                      />
                      <NumberField
                        label="Corner radius"
                        value={Number(config.chatBorderRadius || 18)}
                        min={0}
                        max={40}
                        suffix="px"
                        onChange={(value) => setC({ chatBorderRadius: value || 18 })}
                      />
                      <NumberField
                        label="Fade messages after"
                        value={Number(config.chatFadeSecs ?? 0)}
                        min={0}
                        max={300}
                        step={1}
                        suffix="s"
                        onChange={(value) => setC({ chatFadeSecs: value })}
                      />
                    </div>
                  </div>
                ) : null}
              </section>
            </div>
          </>
        ) : null}

        {tab === "avatars" ? (
          <div className="overlay-accordion">
            <section className={`overlay-section-card overlay-collapsible-section ${avatarsSectionOpen === "window" ? "open" : ""}`}>
              <button
                type="button"
                className="overlay-collapsible-toggle"
                aria-expanded={avatarsSectionOpen === "window"}
                onClick={() => toggleAvatarsSection("window")}
              >
                <span className="overlay-card-title">Overlay window</span>
                <span className="overlay-collapsible-icon">{avatarsSectionOpen === "window" ? "-" : "+"}</span>
              </button>
              {avatarsSectionOpen === "window" ? (
                <div className="overlay-collapsible-body">
                  <div className="mono overlay-link-url">{avatarsOverlayUrl}</div>
                  <div className="row-wrap">
                    <button className="btn" type="button" onClick={() => void openExternal(avatarsOverlayUrl)}>Open in browser</button>
                  </div>
                </div>
              ) : null}
            </section>

            <section className={`overlay-section-card overlay-collapsible-section ${avatarsSectionOpen === "background" ? "open" : ""}`}>
              <button
                type="button"
                className="overlay-collapsible-toggle"
                aria-expanded={avatarsSectionOpen === "background"}
                onClick={() => toggleAvatarsSection("background")}
              >
                <span className="overlay-card-title">Background</span>
                <span className="overlay-collapsible-icon">{avatarsSectionOpen === "background" ? "-" : "+"}</span>
              </button>
              {avatarsSectionOpen === "background" ? (
                <div className="overlay-collapsible-body">
                  <SwitchField
                    label="Enable avatars overlay"
                    checked={Boolean(config.avatarsEnabled ?? true)}
                    onChange={(checked) => setC({ avatarsEnabled: checked })}
                  />
                  <label className="overlay-field overlay-field-full">
                    <span>Background image URL</span>
                    <input
                      className="input"
                      value={String(config.avatarsBackgroundImage || "")}
                      onChange={(event) => setC({ avatarsBackgroundImage: event.target.value })}
                      placeholder="https://... or /assets/media/filename.png"
                    />
                  </label>
                  <label className="overlay-field">
                    <span>Fit mode</span>
                    <select
                      className="select"
                      value={String(config.avatarsBackgroundFit || "contain")}
                      onChange={(event) => setC({ avatarsBackgroundFit: event.target.value })}
                    >
                      {["contain", "cover", "stretch"].map((fit) => (
                        <option key={fit} value={fit}>{fit}</option>
                      ))}
                    </select>
                  </label>
                  <NumberField
                    label="Background size"
                    value={Number(config.avatarsBackgroundSizePct || 45)}
                    min={10}
                    max={200}
                    suffix="%"
                    onChange={(value) => setC({ avatarsBackgroundSizePct: value || 45 })}
                  />
                  <NumberField
                    label="Background opacity"
                    value={Number(config.avatarsBackgroundOpacity ?? 0.9)}
                    min={0}
                    max={1}
                    step={0.05}
                    onChange={(value) => setC({ avatarsBackgroundOpacity: value })}
                  />
                </div>
              ) : null}
            </section>

            <section className={`overlay-section-card overlay-collapsible-section ${avatarsSectionOpen === "sprites" ? "open" : ""}`}>
              <button
                type="button"
                className="overlay-collapsible-toggle"
                aria-expanded={avatarsSectionOpen === "sprites"}
                onClick={() => toggleAvatarsSection("sprites")}
              >
                <span className="overlay-card-title">Sprites</span>
                <span className="overlay-collapsible-icon">{avatarsSectionOpen === "sprites" ? "-" : "+"}</span>
              </button>
              {avatarsSectionOpen === "sprites" ? (
                <div className="overlay-collapsible-body">
                  <NumberField
                    label="Sprite size"
                    value={Number(config.avatarsSpriteSizePx || 34)}
                    min={10}
                    max={160}
                    suffix="px"
                    onChange={(value) => setC({ avatarsSpriteSizePx: value || 34 })}
                  />
                  <NumberField
                    label="Run speed"
                    value={Number(config.avatarsSpeedPxPerSec || 90)}
                    min={10}
                    max={400}
                    suffix="px/s"
                    onChange={(value) => setC({ avatarsSpeedPxPerSec: value || 90 })}
                  />
                  <NumberField
                    label="Lane Y position"
                    value={Number(config.avatarsLaneYPct || 78)}
                    min={0}
                    max={100}
                    suffix="%"
                    onChange={(value) => setC({ avatarsLaneYPct: value || 78 })}
                  />
                  <NumberField
                    label="Max viewers"
                    value={Number(config.avatarsMaxViewers || 40)}
                    min={1}
                    max={200}
                    onChange={(value) => setC({ avatarsMaxViewers: value || 40 })}
                  />
                </div>
              ) : null}
            </section>
          </div>
        ) : null}

        <div className="overlay-footer-actions">
          <button className="btn primary" type="button" onClick={() => void save()}>Apply Now</button>
          <button className="btn" type="button" onClick={() => void refreshOverlay()}>Refresh Overlay</button>
        </div>
      </div>

      <div className="panel overlay-preview-panel">
        <div className="overlay-preview-stack">
          <div className="overlay-preview-card">
            <div className="overlay-preview-header">
              <div>
                <strong>Live preview</strong>
                <p className="muted overlay-header-copy">This uses the real overlay page, so styling changes show up here immediately.</p>
              </div>
              <button className="btn" type="button" onClick={() => void refreshOverlay()}>Refresh overlay</button>
            </div>
            <div className="overlay-preview-frame" style={{ aspectRatio: String(previewAspectRatio) }}>
              <iframe
                key={previewUrl}
                ref={iframeRef}
                src={previewUrl}
                title="Overlay Preview"
                onLoad={() => pushPreviewConfig(config)}
                style={{ width: "100%", height: "100%", border: "none", background: "transparent" }}
              />
            </div>
          </div>

          <div className="overlay-preview-card">
            <div className="overlay-card-title">Quick tests</div>
            <p className="muted overlay-section-help">Trigger the overlay you are editing without leaving this page.</p>
            {tab === "chat" ? (
              <div className="overlay-test-hint muted">
                Chat overlay preview uses sample messages automatically. Use the chat window controls in this tab to open your live on-top overlay.
              </div>
            ) : tab === "avatars" ? (
              <div className="row-wrap">
                <button
                  className="btn"
                  type="button"
                  onClick={() => void api.sendOverlayTest("chat.message", {
                    username: `Viewer${Math.floor(Math.random() * 900) + 100}`,
                    message: "joined"
                  })}
                >
                  Spawn Test Avatar
                </button>
              </div>
            ) : tab === "audience" ? (
              <div className="row-wrap">
                <button className="btn" type="button" onClick={() => void trigger("overlay.alert")}>Test Audience Alert</button>
              </div>
            ) : tab === "broadcaster" && broadcasterMode === "alerts" ? (
              <div className="row-wrap">
                <button className="btn" type="button" onClick={() => void trigger("broadcaster.alert")}>Test Broadcaster Alert</button>
              </div>
            ) : tab === "broadcaster" && broadcasterMode === "screenBlock" ? (
              <div className="row-wrap">
                <button className="btn warn" type="button" onClick={() => void trigger("broadcaster.jumpscare")}>Test Jumpscare</button>
                <button className="btn danger" type="button" onClick={() => void trigger("broadcaster.block")}>Test Block</button>
              </div>
            ) : null}
            <div className="overlay-test-hint muted">
              Editing <strong>{activeTab.label}</strong>. Save when the preview looks right, then test against the live overlay.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
