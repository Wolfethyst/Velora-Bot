import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { AuthStatus } from "../lib/types";

function formatSettingValue(value: unknown): string {
  if (value === null || value === undefined) {
    return "Not set";
  }
  if (typeof value === "string") {
    return value || "Not set";
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value)) {
    return value.length === 0 ? "None" : `${value.length} items configured`;
  }
  return "Configured";
}

export function SettingsPage() {
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [chatSettings, setChatSettings] = useState<Record<string, unknown> | null>(null);
  const [status, setStatus] = useState("Ready");
  const [audioSink, setAudioSink] = useState("");
  const [audioSinks, setAudioSinks] = useState<Array<{ id: string; name: string; description?: string }>>([]);
  const [audioSinkStatus, setAudioSinkStatus] = useState("");

  const refreshAudioDevices = async () => {
    try {
      setAudioSinkStatus("Refreshing devices…");
      if (window.veloraDesktop?.listAudioDevices) {
        const result = await window.veloraDesktop.listAudioDevices();
        if (result.ok) {
          setAudioSinks(result.sinks || []);
          setAudioSinkStatus(`Found ${(result.sinks || []).length} device(s).`);
          return;
        }
      }

      const audioDevices = await api.getAudioDevices();
      setAudioSinks(audioDevices.sinks || []);
      setAudioSinkStatus(`Found ${(audioDevices.sinks || []).length} device(s).`);
    } catch (err) {
      setAudioSinkStatus(`Failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const load = async () => {
    try {
      const [authStatusResult, chatResult, aiCfgResult] = await Promise.allSettled([
        api.getAuthStatus(),
        api.getChatSettings(),
        api.getAiConfig()
      ]);

      if (authStatusResult.status === "fulfilled") {
        setAuth(authStatusResult.value);
      }
      if (chatResult.status === "fulfilled") {
        setChatSettings(chatResult.value.settings || {});
      }
      if (aiCfgResult.status === "fulfilled") {
        setAudioSink(String(aiCfgResult.value.ttsAudioSink || ""));
      }

      await refreshAudioDevices();
      setStatus("Settings loaded.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const saveAudioSink = async () => {
    try {
      setAudioSinkStatus("Saving…");
      await api.updateAiConfig(audioSink.trim() ? { ttsAudioSink: audioSink.trim() } : {});
      setAudioSinkStatus("Saved.");
    } catch (err) {
      setAudioSinkStatus(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const openAuth = async () => {
    try {
      const response = await api.getAuthUrl();
      if (!response.url) {
        setStatus("OAuth URL unavailable. Configure auth in the agent first.");
        return;
      }

      if (window.veloraDesktop?.openExternal) {
        await window.veloraDesktop.openExternal(response.url);
      } else {
        window.open(response.url, "_blank", "noopener,noreferrer");
      }

      setStatus("Opened Velora sign in.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
    <div className="page-grid grid-two">
      <div className="panel">
        <div className="row-wrap" style={{ justifyContent: "space-between" }}>
          <strong>Authentication</strong>
          <span className="muted">{status}</span>
        </div>

        <div className="list" style={{ marginTop: 10 }}>
          <div className="list-item">
            <div className="muted">Connected</div>
            <strong>{auth?.connected ? "Yes" : "No"}</strong>
          </div>

          <div className="list-item">
            <div className="muted">Channel</div>
            <strong>{auth?.channelUsername || auth?.channelId || "Unknown"}</strong>
          </div>

          <div className="list-item">
            <div className="muted">Access Token</div>
            <div className="mono" style={{ wordBreak: "break-all" }}>
              {auth?.accessToken ? `${auth.accessToken.slice(0, 16)}...` : "Not connected"}
            </div>
          </div>

          <div className="row-wrap">
            <button className="btn primary" type="button" onClick={() => void openAuth()}>
              Sign In To Velora
            </button>
            <button className="btn" type="button" onClick={() => void load()}>
              Refresh
            </button>
          </div>
        </div>
      </div>

      <div className="panel">
        <strong>Desktop Context</strong>
        <div className="list" style={{ marginTop: 10 }}>
          <div className="list-item">
            <div className="muted">Platform</div>
            <strong>{window.veloraDesktop?.platform || "unknown"}</strong>
          </div>
          <div className="list-item">
            <div className="muted">Display Server</div>
            <strong>{window.veloraDesktop?.displayServer || "unknown"}</strong>
          </div>
          <div className="list-item">
            <div className="muted">Chat Settings Snapshot</div>
            {!chatSettings || Object.keys(chatSettings).length === 0 ? (
              <div className="muted" style={{ marginTop: 6 }}>No chat settings returned yet.</div>
            ) : (
              <div className="list" style={{ marginTop: 8 }}>
                {Object.entries(chatSettings)
                  .slice(0, 8)
                  .map(([key, value]) => (
                    <div key={key} className="row-wrap" style={{ justifyContent: "space-between" }}>
                      <span className="muted">{key}</span>
                      <strong>{formatSettingValue(value)}</strong>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>

    <div className="panel">
      <div className="row-wrap" style={{ justifyContent: "space-between" }}>
        <strong>Audio Output</strong>
        <span className="muted">{audioSinkStatus}</span>
      </div>
      <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>
        Select the PulseAudio/PipeWire output sink used for TTS and local sound playback.
      </p>
      <div className="row" style={{ marginTop: 8, gap: 8 }}>
        <select
          className="select"
          value={audioSink}
          onChange={(e) => setAudioSink(e.target.value)}
          style={{ flex: 1 }}
        >
          <option value="">System Default (@DEFAULT_SINK@)</option>
          {audioSink && !audioSinks.some((sink) => sink.name === audioSink) ? (
            <option value={audioSink}>{audioSink} (current)</option>
          ) : null}
          {audioSinks.map((sink) => (
            <option key={sink.id} value={sink.name}>
              {sink.description || sink.name}
            </option>
          ))}
        </select>
        <button className="btn primary" type="button" onClick={() => void saveAudioSink()} style={{ flexShrink: 0 }}>
          Save
        </button>
        <button className="btn" type="button" onClick={() => void refreshAudioDevices()} style={{ flexShrink: 0 }}>
          Refresh Devices
        </button>
      </div>
      <div className="muted" style={{ marginTop: 6, fontSize: 12 }}>
        {audioSinks.length > 0 ? `Detected ${audioSinks.length} output device(s).` : "No output devices detected."}
      </div>
    </div>
    </div>
  );
}
