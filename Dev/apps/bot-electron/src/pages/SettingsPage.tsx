import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { AuthStatus } from "../lib/types";
import { getTheme, setTheme, THEMES, applyBrandAccent, getCachedBrandAccent, type ThemeKey } from "../lib/theme";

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

const BACKUP_FILE_FILTERS = [{ name: "Velora Backup", extensions: ["json"] }];
const DEVELOPER_CHANNEL_HANDLE = "Wolfethyst";
const DEVELOPER_CHANNEL_URL = `https://velora.tv/${encodeURIComponent(DEVELOPER_CHANNEL_HANDLE)}`;

type SettingsSection = "general" | "support";

type SettingsPageProps = {
  initialSection?: SettingsSection;
};

export function SettingsPage({ initialSection = "general" }: SettingsPageProps) {
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [activeSection, setActiveSection] = useState<SettingsSection>(initialSection);
  const [chatSettings, setChatSettings] = useState<Record<string, unknown> | null>(null);
  const [status, setStatus] = useState("Ready");
  const [audioSink, setAudioSink] = useState("");
  const [audioSinks, setAudioSinks] = useState<Array<{ id: string; name: string; description?: string }>>([]);
  const [audioSinkStatus, setAudioSinkStatus] = useState("");
  const [currentTheme, setCurrentTheme] = useState<ThemeKey>(getTheme);
  const [brandAccent, setBrandAccent] = useState<string>(() => {
    return getTheme() === "brand" ? getCachedBrandAccent() : "#888888";
  });

  useEffect(() => {
    setActiveSection(initialSection);
  }, [initialSection]);

  // On mount, if brand theme is active, fetch fresh accent color
  useEffect(() => {
    if (getTheme() === "brand") {
      void api.getBrandProfile().then((profile) => {
        if (profile.ok && profile.accentColor) {
          applyBrandAccent(profile.accentColor);
          setBrandAccent(profile.accentColor);
        }
      }).catch(() => { /* silent */ });
    }
  }, []);

  const handleThemeChange = (key: ThemeKey) => {
    setTheme(key);
    setCurrentTheme(key);
    if (key === "brand") {
      void api.getBrandProfile().then((profile) => {
        if (profile.ok && profile.accentColor) {
          applyBrandAccent(profile.accentColor);
          setBrandAccent(profile.accentColor);
        }
      }).catch(() => { /* silent */ });
    }
  };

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

  const decodeBase64Utf8 = (base64: string): string => {
    const binary = window.atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  };

  const exportAppBackup = async () => {
    try {
      setStatus("Exporting full app backup...");
      const backup = await api.exportBackup();
      const serialized = `${JSON.stringify(backup, null, 2)}\n`;
      const fileName = `velora-full-backup-${new Date().toISOString().slice(0, 10)}.json`;

      if (window.veloraDesktop?.saveTextFile) {
        const result = await window.veloraDesktop.saveTextFile({
          fileName,
          content: serialized,
          filters: BACKUP_FILE_FILTERS
        });
        if (result.canceled) {
          setStatus("Backup export canceled.");
          return;
        }
      } else {
        const blob = new Blob([serialized], { type: "application/json;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = fileName;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(url);
      }

      setStatus("Full app backup exported successfully.");
    } catch (err) {
      setStatus(err instanceof Error ? `Backup export failed: ${err.message}` : `Backup export failed: ${String(err)}`);
    }
  };

  const importAppBackup = async () => {
    if (!window.veloraDesktop?.openFile) {
      setStatus("Backup import is only available in the desktop app.");
      return;
    }

    try {
      setStatus("Select a backup file to import...");
      const selected = await window.veloraDesktop.openFile(BACKUP_FILE_FILTERS);
      if (selected.canceled) {
        setStatus("Backup import canceled.");
        return;
      }

      const raw = decodeBase64Utf8(selected.base64);
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== "object") {
        throw new Error("Backup file is invalid.");
      }

      const mode: "merge" | "replace" = window.confirm("Import mode:\nOK = Replace all settings/actions/variables\nCancel = Merge into existing")
        ? "replace"
        : "merge";

      const result = await api.importBackup(mode, parsed as Record<string, unknown>);
      if (!result.ok) {
        throw new Error("Backup import failed.");
      }

      await load();
      const importedActions = result.imported?.actions ?? 0;
      const importedVariables = result.imported?.variables ?? 0;
      setStatus(`Full app backup imported (${mode}): ${importedActions} actions, ${importedVariables} variables.`);
    } catch (err) {
      setStatus(err instanceof Error ? `Backup import failed: ${err.message}` : `Backup import failed: ${String(err)}`);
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

  const openExternalUrl = async (url: string) => {
    try {
      if (window.veloraDesktop?.openExternal) {
        await window.veloraDesktop.openExternal(url);
      } else {
        window.open(url, "_blank", "noopener,noreferrer");
      }
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, height: "100%", minHeight: 0, overflow: "auto", paddingRight: 4 }}>
      <div className="panel">
        <div className="row-wrap" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <strong>Settings</strong>
          <span className="muted">{status}</span>
        </div>
        <div className="row" style={{ gap: 8, marginTop: 10 }}>
          <button
            className="btn"
            type="button"
            onClick={() => setActiveSection("general")}
            style={activeSection === "general" ? { borderColor: "var(--accent)", color: "var(--accent)" } : undefined}
          >
            General
          </button>
          <button
            className="btn"
            type="button"
            onClick={() => setActiveSection("support")}
            style={activeSection === "support" ? { borderColor: "var(--accent)", color: "var(--accent)" } : undefined}
          >
            Support Me
          </button>
        </div>
      </div>

      {activeSection === "general" ? (
        <>

    <div className="panel">
      <strong>Appearance</strong>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 10, marginTop: 12 }}>
        {THEMES.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => handleThemeChange(t.key)}
            style={{
              border: `1px solid ${currentTheme === t.key ? "var(--accent)" : "var(--border)"}`,
              borderRadius: 10,
              background: currentTheme === t.key ? "rgba(255,255,255,0.06)" : "rgba(5, 11, 18, 0.3)",
              color: "var(--text)",
              padding: "12px 14px",
              textAlign: "left",
              cursor: "pointer",
              transition: "border-color 120ms ease, background 120ms ease",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <div style={{
                width: 11,
                height: 11,
                borderRadius: "50%",
                background: t.key === "brand" ? brandAccent : t.accentColor,
                flexShrink: 0,
                boxShadow: currentTheme === t.key ? `0 0 8px ${t.key === "brand" ? brandAccent : t.accentColor}` : "none",
              }} />
              <span style={{ fontWeight: 600, fontSize: 13 }}>{t.label}</span>
              {currentTheme === t.key && (
                <span style={{ marginLeft: "auto", fontSize: 11, color: "var(--accent)" }}>Active</span>
              )}
            </div>
            <div style={{ color: "var(--muted)", fontSize: 12, marginTop: 5, paddingLeft: 19 }}>
              {t.description}
            </div>
          </button>
        ))}
      </div>
    </div>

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

    <div className="panel">
      <div className="row-wrap" style={{ justifyContent: "space-between" }}>
        <strong>Data & Backup</strong>
        <span className="muted">{status}</span>
      </div>
      <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>
        Export your entire app configuration (actions, variables, AI settings) to restore on another machine or after system recovery.
      </p>
      <div className="row" style={{ marginTop: 12, gap: 8 }}>
        <button className="btn primary" type="button" onClick={() => void exportAppBackup()} style={{ flex: 1 }}>
          Export Full Backup
        </button>
        <button className="btn" type="button" onClick={() => void importAppBackup()} style={{ flex: 1 }}>
          Import Full Backup
        </button>
      </div>
    </div>
        </>
      ) : (
        <div className="panel">
          <div className="row-wrap" style={{ justifyContent: "space-between" }}>
            <strong>Support Me</strong>
            <span className="muted">Thank you for supporting Velora creators</span>
          </div>

          <p className="muted" style={{ marginTop: 8 }}>
            If this app helps your stream and you want to help support myself and development, you can follow my channel, come by my streams, and/or send some volts!
          </p>

          <div className="list" style={{ marginTop: 12 }}>
            <div className="list-item">
              <div className="muted">My Channel</div>
              <strong>{`velora.tv/${DEVELOPER_CHANNEL_HANDLE}`}</strong>
            </div>
          </div>

          <div className="row" style={{ marginTop: 12, gap: 8, flexWrap: "wrap" }}>
            <button className="btn primary" type="button" onClick={() => void openExternalUrl(DEVELOPER_CHANNEL_URL)}>
              Support Me
            </button>
          </div>

          <p className="muted" style={{ marginTop: 10, fontSize: 12 }}>
            Tip: Use Settings -&gt; Data & Backup to export your full app setup before moving machines.
          </p>
        </div>
      )}
    </div>
  );
}
