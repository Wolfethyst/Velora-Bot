import { useEffect, useMemo, useRef, useState } from "react";
import { API_BASE, api } from "../lib/api";
import type { OverlayConfig } from "../lib/types";

export function OverlayPage() {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [config, setConfig] = useState<OverlayConfig>({});
  const [status, setStatus] = useState("Ready");

  const load = async () => {
    try {
      const payload = await api.getOverlayConfig();
      setConfig(payload || {});
      setStatus("Overlay config loaded.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (iframeRef.current?.contentWindow) {
      iframeRef.current.contentWindow.postMessage({ type: "preview.config", config }, "*");
    }
  }, [config]);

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
      let testPayload: any = {};
      if (type === "broadcaster.alert") {
        testPayload = { message: "Test alert from Electron", from: "bot-electron" };
      } else if (type === "broadcaster.jumpscare") {
        testPayload = { mediaPath: "", durationMs: Number(config.jumpscareDurationMs || 2500) };
      } else {
        testPayload = { text: "Block test", durationMs: Number(config.blockDurationMs || 3000) };
      }

      if (iframeRef.current?.contentWindow) {
        iframeRef.current.contentWindow.postMessage({ type: "preview.trigger", event: type, payload: testPayload }, "*");
      }

      await api.sendOverlayTest(type, testPayload);
      setStatus(`Triggered ${type}`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const streamOverlayUrl = useMemo(() => `${API_BASE}/overlay/stream`, []);
  const broadcasterOverlayUrl = useMemo(() => `${API_BASE}/overlay/broadcaster`, []);
  const chatOverlayUrl = useMemo(() => `${API_BASE}/overlay/chat`, []);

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

  const openBroadcasterOverlay = async () => {
    try {
      if (window.veloraDesktop?.openBroadcasterOverlay) {
        const result = await window.veloraDesktop.openBroadcasterOverlay();
        if (!result.ok) {
          throw new Error(result.error || "Failed to open broadcaster overlay.");
        }
        setStatus("Opened transparent always-on-top broadcaster overlay window.");
        return;
      }

      await openExternal(broadcasterOverlayUrl);
      setStatus("Opened broadcaster overlay in browser fallback.");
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
      if (!result.ok) {
        throw new Error(result.error || "Failed to close broadcaster overlay.");
      }
      setStatus("Broadcaster overlay window closed.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const openChatBroadcasterOverlay = async () => {
    try {
      if (window.veloraDesktop?.openChatOverlay) {
        const result = await window.veloraDesktop.openChatOverlay();
        if (!result.ok) throw new Error(result.error || "Failed to open chat overlay.");
        setStatus("Opened chat broadcaster overlay.");
        return;
      }
      await openExternal(chatOverlayUrl);
      setStatus("Opened chat overlay in browser fallback.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const closeChatBroadcasterOverlay = async () => {
    try {
      if (window.veloraDesktop?.closeChatOverlay) {
        const result = await window.veloraDesktop.closeChatOverlay();
        if (!result.ok) throw new Error(result.error || "Failed to close chat overlay.");
        setStatus("Chat overlay window closed.");
        return;
      }
      setStatus("Native chat overlay close is unavailable in this runtime.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="page-grid grid-two">
      <div className="panel">
        <div className="row-wrap" style={{ justifyContent: "space-between" }}>
          <strong>Overlay Settings</strong>
          <span className="muted">{status}</span>
        </div>

        <div style={{ marginTop: 10 }}>
          <strong style={{ fontSize: 13, color: "var(--muted)" }}>Alert</strong>
        </div>

        <div className="row" style={{ marginTop: 6 }}>
          <label style={{ width: "100%" }}>
            Duration (ms)
            <input
              className="input"
              type="number"
              value={Number(config.alertDurationMs || 2500)}
              onChange={(event) => setConfig((c) => ({ ...c, alertDurationMs: Number(event.target.value) || 2500 }))}
            />
          </label>
        </div>

        <div className="page-grid" style={{ marginTop: 6 }}>
          <label>
            Position
            <select
              className="select"
              value={String(config.alertPosition || "top-right")}
              onChange={(event) => setConfig((c) => ({ ...c, alertPosition: event.target.value }))}
            >
              {["top-right", "top-left", "top-center", "bottom-right", "bottom-left", "bottom-center", "center"].map((pos) => (
                <option key={pos} value={pos}>{pos}</option>
              ))}
            </select>
          </label>
          <label>
            Animation In
            <select
              className="select"
              value={String(config.animationIn || "fadeInUp")}
              onChange={(event) => setConfig((c) => ({ ...c, animationIn: event.target.value }))}
            >
              {["fadeInUp", "fadeIn", "slideInRight", "slideInLeft", "bounceIn", "none"].map((anim) => (
                <option key={anim} value={anim}>{anim}</option>
              ))}
            </select>
          </label>
        </div>

        <div className="page-grid" style={{ marginTop: 6 }}>
          <label>
            Background Color
            <input
              className="input"
              value={String(config.alertBgColor || "")}
              onChange={(event) => setConfig((c) => ({ ...c, alertBgColor: event.target.value }))}
              placeholder="#12283d"
            />
          </label>
          <label>
            Text Color
            <input
              className="input"
              value={String(config.alertTextColor || "")}
              onChange={(event) => setConfig((c) => ({ ...c, alertTextColor: event.target.value }))}
              placeholder="#ffffff"
            />
          </label>
          <label>
            Border Color
            <input
              className="input"
              value={String(config.alertBorderColor || "")}
              onChange={(event) => setConfig((c) => ({ ...c, alertBorderColor: event.target.value }))}
              placeholder="#2a5298"
            />
          </label>
          <label>
            Font Size (px)
            <input
              className="input"
              type="number"
              value={Number(config.alertFontSize || 13)}
              onChange={(event) => setConfig((c) => ({ ...c, alertFontSize: Number(event.target.value) || 13 }))}
            />
          </label>
          <label>
            Border Radius (px)
            <input
              className="input"
              type="number"
              value={Number(config.alertBorderRadius || 10)}
              onChange={(event) => setConfig((c) => ({ ...c, alertBorderRadius: Number(event.target.value) || 10 }))}
            />
          </label>
        </div>

        <div style={{ marginTop: 12 }}>
          <strong style={{ fontSize: 13, color: "var(--muted)" }}>Jumpscare</strong>
        </div>

        <div className="page-grid" style={{ marginTop: 6 }}>
          <label>
            Duration (ms)
            <input
              className="input"
              type="number"
              value={Number(config.jumpscareDurationMs || 2000)}
              onChange={(event) => setConfig((c) => ({ ...c, jumpscareDurationMs: Number(event.target.value) || 2000 }))}
            />
          </label>
          <label>
            Volume (0–1)
            <input
              className="input"
              type="number"
              step="0.1"
              min="0"
              max="1"
              value={Number(config.jumpscareVolume ?? 1)}
              onChange={(event) => setConfig((c) => ({ ...c, jumpscareVolume: Number(event.target.value) }))}
            />
          </label>
          <label>
            Fit
            <select
              className="select"
              value={String(config.jumpscareFit || "contain")}
              onChange={(event) => setConfig((c) => ({ ...c, jumpscareFit: event.target.value }))}
            >
              {["contain", "cover", "fill", "none"].map((f) => (
                <option key={f} value={f}>{f}</option>
              ))}
            </select>
          </label>
          <label>
            Background Color
            <input
              className="input"
              value={String(config.jumpscareBgColor || "")}
              onChange={(event) => setConfig((c) => ({ ...c, jumpscareBgColor: event.target.value }))}
              placeholder="transparent"
            />
          </label>
        </div>

        <div style={{ marginTop: 12 }}>
          <strong style={{ fontSize: 13, color: "var(--muted)" }}>Block</strong>
        </div>

        <div className="page-grid" style={{ marginTop: 6 }}>
          <label>
            Duration (ms)
            <input
              className="input"
              type="number"
              value={Number(config.blockDurationMs || 3500)}
              onChange={(event) => setConfig((c) => ({ ...c, blockDurationMs: Number(event.target.value) || 3500 }))}
            />
          </label>
          <label>
            Block Text
            <input
              className="input"
              value={String(config.blockText || "")}
              onChange={(event) => setConfig((c) => ({ ...c, blockText: event.target.value }))}
              placeholder="Temporary BRB"
            />
          </label>
          <label>
            Background Color
            <input
              className="input"
              value={String(config.blockBgColor || "")}
              onChange={(event) => setConfig((c) => ({ ...c, blockBgColor: event.target.value }))}
              placeholder="#000000"
            />
          </label>
          <label>
            Font Size (px)
            <input
              className="input"
              type="number"
              value={Number(config.blockFontSize || 24)}
              onChange={(event) => setConfig((c) => ({ ...c, blockFontSize: Number(event.target.value) || 24 }))}
            />
          </label>
          <label>
            Opacity (0–1)
            <input
              className="input"
              type="number"
              step="0.05"
              min="0"
              max="1"
              value={Number(config.blockOpacity ?? 1)}
              onChange={(event) => setConfig((c) => ({ ...c, blockOpacity: Number(event.target.value) }))}
            />
          </label>
          <label>
            Width %
            <input
              className="input"
              type="number"
              min="1"
              max="100"
              value={Number(config.blockWidthPct || 100)}
              onChange={(event) => setConfig((c) => ({ ...c, blockWidthPct: Number(event.target.value) || 100 }))}
            />
          </label>
          <label>
            Height %
            <input
              className="input"
              type="number"
              min="1"
              max="100"
              value={Number(config.blockHeightPct || 100)}
              onChange={(event) => setConfig((c) => ({ ...c, blockHeightPct: Number(event.target.value) || 100 }))}
            />
          </label>
          <label>
            X Position %
            <input
              className="input"
              type="number"
              min="0"
              max="100"
              value={Number(config.blockXPct || 0)}
              onChange={(event) => setConfig((c) => ({ ...c, blockXPct: Number(event.target.value) || 0 }))}
            />
          </label>
          <label>
            Y Position %
            <input
              className="input"
              type="number"
              min="0"
              max="100"
              value={Number(config.blockYPct || 0)}
              onChange={(event) => setConfig((c) => ({ ...c, blockYPct: Number(event.target.value) || 0 }))}
            />
          </label>
        </div>

        <div className="row-wrap" style={{ marginTop: 12 }}>
          <button className="btn primary" type="button" onClick={() => void save()}>
            Save Overlay
          </button>
          <button className="btn" type="button" onClick={() => void load()}>
            Reload
          </button>
        </div>
      </div>

      <div className="panel">
        <strong>Overlay Links & Tests</strong>

        <div className="list" style={{ marginTop: 10 }}>
          <div className="list-item">
            <div className="muted">Stream Overlay URL</div>
            <div className="mono" style={{ wordBreak: "break-all" }}>{streamOverlayUrl}</div>
            <button className="btn" style={{ marginTop: 8 }} type="button" onClick={() => void openExternal(streamOverlayUrl)}>
              Open Stream Overlay
            </button>
          </div>

          <div className="list-item">
            <div className="muted">Broadcaster Overlay URL</div>
            <div className="mono" style={{ wordBreak: "break-all" }}>{broadcasterOverlayUrl}</div>
            <div className="row-wrap" style={{ marginTop: 8 }}>
              <button className="btn primary" type="button" onClick={() => void openBroadcasterOverlay()}>
                Open Native Broadcaster Overlay
              </button>
              <button className="btn" type="button" onClick={() => void closeBroadcasterOverlay()}>
                Close Native Overlay
              </button>
              <button className="btn" type="button" onClick={() => void openExternal(broadcasterOverlayUrl)}>
                Open In Browser
              </button>
            </div>
          </div>

          <div className="list-item">
            <div className="muted">Chat Broadcaster Overlay</div>
            <div className="muted" style={{ fontSize: 12 }}>Transparent always-on-top chat viewer — only visible to you, not captured by OBS.</div>
            <div className="mono" style={{ wordBreak: "break-all", marginTop: 4 }}>{chatOverlayUrl}</div>
            <div className="row-wrap" style={{ marginTop: 8 }}>
              <button className="btn primary" type="button" onClick={() => void openChatBroadcasterOverlay()}>
                Open Chat Overlay
              </button>
              <button className="btn" type="button" onClick={() => void closeChatBroadcasterOverlay()}>
                Close Chat Overlay
              </button>
              <button className="btn" type="button" onClick={() => void openExternal(chatOverlayUrl)}>
                Open In Browser
              </button>
            </div>
          </div>
        </div>

        <div className="row-wrap" style={{ marginTop: 10 }}>
          <button className="btn" type="button" onClick={() => void trigger("broadcaster.alert")}>
            Test Alert
          </button>
          <button className="btn warn" type="button" onClick={() => void trigger("broadcaster.jumpscare")}>
            Test Jumpscare
          </button>
          <button className="btn danger" type="button" onClick={() => void trigger("broadcaster.block")}>
            Test Block
          </button>
        </div>
      </div>

      <div className="panel" style={{ display: "flex", flexDirection: "column" }}>
        <div className="row-wrap" style={{ justifyContent: "space-between", marginBottom: 10 }}>
          <strong>Live Preview</strong>
          <span className="muted" style={{ fontSize: 12 }}>Updates instantly.</span>
        </div>
        <div style={{ flex: 1, minHeight: 400, borderRadius: 8, overflow: "hidden", border: "1px solid var(--border)", position: "relative" }}>
          <iframe 
            ref={iframeRef}
            src={streamOverlayUrl} 
            style={{ width: "100%", height: "100%", border: "none", background: "repeating-conic-gradient(#222 0% 25%, #111 0% 50%) 50% / 20px 20px" }}
            title="Overlay Preview"
          />
        </div>
      </div>
    </div>
  );
}
