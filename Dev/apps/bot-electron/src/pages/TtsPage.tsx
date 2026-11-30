import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import type { AiConfig } from "../lib/types";

type PiperStatus = {
  ok: boolean;
  running: boolean;
  healthy: boolean;
  error?: string;
  availableVoices?: string[];
};

const DEFAULT_PIPER_VOICES = ["en_US-lessac-high", "en_US-libritts-high", "en_US-amy-medium", "en_US-arctic-medium"];
const BETTER_TTS_LANGUAGE_OPTIONS = ["auto", "en", "zh", "ja", "ko", "de", "fr", "ru", "pt", "es", "it"];
const BETTER_TTS_STYLE_OPTIONS = ["default", "neutral", "friendly", "energetic", "calm", "whisper"];

export function TtsPage() {
  const [config, setConfig] = useState<AiConfig>({});
  const [engines, setEngines] = useState<Array<{ id: string; name: string; available: boolean }>>([]);
  const [testText, setTestText] = useState("Hello from Velora TTS test.");
  const [testing, setTesting] = useState(false);
  const [status, setStatus] = useState("Ready");
  const [piperStatus, setPiperStatus] = useState<PiperStatus | null>(null);
  const [audioSinks, setAudioSinks] = useState<Array<{ id: string; name: string; description: string }>>([]);
  const [availablePiperVoices, setAvailablePiperVoices] = useState<string[]>(DEFAULT_PIPER_VOICES);

  const prettyVoiceName = (voiceId: string) => voiceId.replace(/_/g, " ").replace(/\b\w/g, (s) => s.toUpperCase());

  const refreshPiperStatus = async () => {
    if (!window.veloraDesktop?.getBetterTtsStatus) return;
    try {
      const result = await window.veloraDesktop.getBetterTtsStatus();
      setPiperStatus(result);
      if (result.availableVoices && result.availableVoices.length > 0) {
        setAvailablePiperVoices(result.availableVoices);
      }
    } catch (err) {
      setPiperStatus({ ok: false, running: false, healthy: false, error: err instanceof Error ? err.message : String(err) });
    }
  };

  const load = async () => {
    try {
      const [aiConfig, enginesPayload] = await Promise.all([api.getAiConfig(), api.getTtsEngines()]);
      setConfig(aiConfig);
      setEngines(enginesPayload.engines || []);
      await refreshPiperStatus();
      if (window.veloraDesktop?.listAudioDevices) {
        const devResult = await window.veloraDesktop.listAudioDevices().catch(() => ({ ok: false, sinks: [] as Array<{ id: string; name: string; description: string }> }));
        if (devResult.ok) setAudioSinks(devResult.sinks || []);
      }
      setStatus("Loaded TTS config.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const save = async () => {
    try {
      await api.updateAiConfig({
        ttsEngine: String(config.ttsEngine || "browser"),
        ttsVoiceId: String(config.ttsVoiceId || ""),
        ttsBetterTtsBaseUrl: "http://127.0.0.1:7861",
        ttsBetterTtsSpeaker: String(config.ttsBetterTtsSpeaker || ""),
        ttsBetterTtsLanguage: String(config.ttsBetterTtsLanguage || ""),
        ttsBetterTtsInstruct: String(config.ttsBetterTtsInstruct || ""),
        ttsBetterTtsManaged: true,
        ttsBetterTtsAutoStart: true,
        ttsBetterTtsLaunchCommand: "",
        ttsBetterTtsWorkingDirectory: "",
        ttsAudioSink: String(config.ttsAudioSink || ""),
        ttsSpeed: Number(config.ttsSpeed || 1),
        ttsVolume: Number(config.ttsVolume ?? 100),
        ttsElevenStability: Number(config.ttsElevenStability ?? 0.5),
        ttsElevenSimilarityBoost: Number(config.ttsElevenSimilarityBoost ?? 0.75),
        ttsElevenStyle: Number(config.ttsElevenStyle ?? 0),
        ttsElevenSpeakerBoost: Boolean(config.ttsElevenSpeakerBoost ?? true),
        ttsApiKey: String(config.ttsApiKey || "")
      });
      setStatus("TTS config saved.");
      await load();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const testSpeak = async () => {
    const text = testText.trim();
    if (!text) { setStatus("Enter test text first."); return; }

    const uiEngine = String(config.ttsEngine || "browser");
    if (uiEngine === "browser") {
      if (typeof window === "undefined" || !window.speechSynthesis) {
        setStatus("Browser speech synthesis is unavailable in this environment.");
        return;
      }
      try {
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.rate = 1;
        utterance.pitch = 1;
        utterance.volume = Math.max(0, Math.min(1, Number(config.ttsVolume ?? 100) / 100));
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(utterance);
        setStatus("Browser TTS test spoken locally.");
      } catch (err) {
        setStatus(err instanceof Error ? err.message : String(err));
      }
      return;
    }

    setTesting(true);
    try {
      await api.updateAiConfig({
        ttsEngine: String(config.ttsEngine || "browser"),
        ttsVoiceId: String(config.ttsVoiceId || ""),
        ttsBetterTtsBaseUrl: "http://127.0.0.1:7861",
        ttsBetterTtsSpeaker: String(config.ttsBetterTtsSpeaker || ""),
        ttsBetterTtsLanguage: String(config.ttsBetterTtsLanguage || ""),
        ttsBetterTtsInstruct: String(config.ttsBetterTtsInstruct || ""),
        ttsBetterTtsManaged: true,
        ttsBetterTtsAutoStart: true,
        ttsBetterTtsLaunchCommand: "",
        ttsBetterTtsWorkingDirectory: "",
        ttsAudioSink: String(config.ttsAudioSink || ""),
        ttsSpeed: Number(config.ttsSpeed || 1),
        ttsVolume: Number(config.ttsVolume ?? 100),
        ttsElevenStability: Number(config.ttsElevenStability ?? 0.5),
        ttsElevenSimilarityBoost: Number(config.ttsElevenSimilarityBoost ?? 0.75),
        ttsElevenStyle: Number(config.ttsElevenStyle ?? 0),
        ttsElevenSpeakerBoost: Boolean(config.ttsElevenSpeakerBoost ?? true),
        ttsApiKey: String(config.ttsApiKey || "")
      });
      const result = await api.ttsSpeak(text);
      if (result?.ok === false) throw new Error(result.error || "TTS test failed");
      setStatus("TTS test sent.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  };

  const restartPiper = async () => {
    if (!window.veloraDesktop?.startBetterTts) return;
    setStatus("Restarting Piper TTS...");
    try {
      const result = await window.veloraDesktop.startBetterTts({ command: "", baseUrl: "http://127.0.0.1:7861" });
      setPiperStatus(result);
      setStatus(result.healthy ? "Piper TTS ready." : "Piper TTS starting...");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const importPiperVoice = async () => {
    if (!window.veloraDesktop?.importPiperVoice) {
      setStatus("Voice import is only available in the desktop app.");
      return;
    }

    setStatus("Select a Piper .onnx voice model to import...");
    try {
      const result = await window.veloraDesktop.importPiperVoice();
      if (!result.ok) {
        setStatus(result.error || "Voice import failed.");
        return;
      }
      if (result.canceled) {
        setStatus("Voice import canceled.");
        return;
      }

      if (result.availableVoices && result.availableVoices.length > 0) {
        setAvailablePiperVoices(result.availableVoices);
      }

      const importedVoiceId = result.voiceId;
      if (typeof importedVoiceId === "string" && importedVoiceId.trim().length > 0) {
        setConfig((current) => ({ ...current, ttsBetterTtsSpeaker: importedVoiceId }));
      }

      setStatus(result.warning || `Voice imported: ${result.voiceId || "custom"}`);
      await refreshPiperStatus();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const selectableEngines = useMemo(
    () =>
      engines.length > 0
        ? engines
        : [
            { id: "browser", name: "Browser (Web Speech API)", available: true },
            { id: "bettertts", name: "Local TTS (Piper)", available: true },
            { id: "elevenlabs", name: "ElevenLabs (Cloud)", available: true }
          ],
    [engines]
  );

  const engineDisplayName = (id: string, name: string) =>
    id === "bettertts" ? "Local TTS (Piper)" : name;

  const rawSelectedEngine = String(config.ttsEngine || selectableEngines[0]?.id || "browser");
  const selectedEngine = ["browser", "bettertts", "elevenlabs"].includes(rawSelectedEngine) ? rawSelectedEngine : "browser";
  const showVoiceId = selectedEngine === "elevenlabs";
  const showBetterTts = selectedEngine === "bettertts";
  const showApiKey = selectedEngine === "elevenlabs";
  const showAudioSink = selectedEngine === "bettertts";
  const showSpeed = selectedEngine === "elevenlabs";

  const piperStateLabel = piperStatus?.healthy ? "Healthy" : piperStatus?.running ? "Starting" : "Offline";
  const piperStateBadgeColor = piperStatus?.healthy ? "#1a9e52" : piperStatus?.running ? "#b87e10" : "#666";

  return (
    <div className="page-grid grid-two">
      <div className="panel">
        <div className="row-wrap" style={{ justifyContent: "space-between" }}>
          <strong>TTS Configuration</strong>
          <span className="muted">{status}</span>
        </div>

        <div className="row" style={{ marginTop: 10 }}>
          <select
            className="select"
            value={selectedEngine}
            onChange={(event) => setConfig((current) => ({ ...current, ttsEngine: event.target.value }))}
          >
            {selectableEngines.map((engine) => (
              <option key={engine.id} value={engine.id}>
                {engineDisplayName(engine.id, engine.name)}
              </option>
            ))}
          </select>
        </div>

        {showVoiceId && (
          <div className="row" style={{ marginTop: 8 }}>
            <input
              className="input"
              value={String(config.ttsVoiceId || "")}
              placeholder="ElevenLabs Voice ID or Name"
              onChange={(event) => setConfig((current) => ({ ...current, ttsVoiceId: event.target.value }))}
            />
          </div>
        )}

        {showBetterTts && (
          <>
            <div className="list-item" style={{ marginTop: 8 }}>
              <div className="row-wrap" style={{ justifyContent: "space-between" }}>
                <strong>Piper TTS (built-in)</strong>
                <span className="badge" style={{ backgroundColor: piperStateBadgeColor }}>{piperStateLabel}</span>
              </div>
              <div className="muted" style={{ marginTop: 4 }}>
                {piperStatus?.error || "Runs locally on your machine. No internet required."}
              </div>
              <div className="row-wrap" style={{ marginTop: 8, gap: 6 }}>
                <button className="btn" type="button" onClick={() => void restartPiper()}>Restart</button>
                <button className="btn" type="button" onClick={() => void refreshPiperStatus()}>Refresh Status</button>
              </div>
            </div>

            <div className="row" style={{ marginTop: 8 }}>
              <select
                className="select"
                value={String(config.ttsBetterTtsSpeaker || availablePiperVoices[0] || "en_US-lessac-high")}
                onChange={(event) => setConfig((current) => ({ ...current, ttsBetterTtsSpeaker: event.target.value }))}
              >
                {availablePiperVoices.map((voiceId) => <option key={voiceId} value={voiceId}>{prettyVoiceName(voiceId)}</option>)}
              </select>
            </div>
            <div className="row-wrap" style={{ marginTop: 8, gap: 6 }}>
              <button className="btn" type="button" onClick={() => void importPiperVoice()}>Import Voice (.onnx)</button>
              <span className="muted" style={{ fontSize: 12 }}>
                Piper voices come from rhasspy/piper-voices on Hugging Face.
              </span>
            </div>

            <div className="row" style={{ marginTop: 8 }}>
              <select
                className="select"
                value={String(config.ttsBetterTtsLanguage || "auto")}
                onChange={(event) => setConfig((current) => ({ ...current, ttsBetterTtsLanguage: event.target.value }))}
              >
                {BETTER_TTS_LANGUAGE_OPTIONS.map((l) => <option key={l} value={l}>{l}</option>)}
              </select>
            </div>

            <div className="row" style={{ marginTop: 8 }}>
              <select
                className="select"
                value={String(config.ttsBetterTtsInstruct || "default")}
                onChange={(event) => setConfig((current) => ({ ...current, ttsBetterTtsInstruct: event.target.value }))}
              >
                {BETTER_TTS_STYLE_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
          </>
        )}

        {showAudioSink && (
          <div className="row" style={{ marginTop: 8 }}>
            <select
              className="select"
              value={String(config.ttsAudioSink || "")}
              onChange={(event) => setConfig((current) => ({ ...current, ttsAudioSink: event.target.value }))}
            >
              <option value="">System Default</option>
              {config.ttsAudioSink && !audioSinks.some((s) => s.id === config.ttsAudioSink) && (
                <option value={String(config.ttsAudioSink)}>{config.ttsAudioSink} (current)</option>
              )}
              {audioSinks.map((sink) => (
                <option key={sink.id} value={sink.id}>{sink.description || sink.name}</option>
              ))}
            </select>
          </div>
        )}

        {showSpeed && (
          <div className="row" style={{ marginTop: 8 }}>
            <div style={{ width: "100%" }}>
              <div className="row-wrap" style={{ justifyContent: "space-between", marginBottom: 4 }}>
                <span className="muted">ElevenLabs Speed</span>
                <span className="muted">{Number(config.ttsSpeed || 1).toFixed(2)}</span>
              </div>
              <input
                className="input"
                type="range"
                step="0.01"
                min="0.5"
                max="2"
                value={Number(config.ttsSpeed || 1)}
                onChange={(event) => setConfig((current) => ({ ...current, ttsSpeed: Number(event.target.value) || 1 }))}
              />
            </div>
          </div>
        )}

        <div className="row" style={{ marginTop: 8 }}>
          <div style={{ width: "100%" }}>
            <div className="row-wrap" style={{ justifyContent: "space-between", marginBottom: 4 }}>
              <span className="muted">TTS Volume</span>
              <span className="muted">{Math.round(Number(config.ttsVolume ?? 100))}%</span>
            </div>
            <input
              className="input"
              type="range"
              min="0"
              max="100"
              step="1"
              value={Math.round(Number(config.ttsVolume ?? 100))}
              onChange={(event) => setConfig((current) => ({ ...current, ttsVolume: Number(event.target.value) || 0 }))}
            />
          </div>
        </div>

        {showVoiceId && (
          <>
            <div className="row" style={{ marginTop: 8 }}>
              <div style={{ width: "100%" }}>
                <div className="row-wrap" style={{ justifyContent: "space-between", marginBottom: 4 }}>
                  <span className="muted">Stability</span>
                  <span className="muted">{Number(config.ttsElevenStability ?? 0.5).toFixed(2)}</span>
                </div>
                <input
                  className="input"
                  type="range"
                  min="0"
                  max="1"
                  step="0.01"
                  value={Number(config.ttsElevenStability ?? 0.5)}
                  onChange={(event) => setConfig((current) => ({ ...current, ttsElevenStability: Number(event.target.value) }))}
                />
              </div>
            </div>

            <div className="row" style={{ marginTop: 8 }}>
              <div style={{ width: "100%" }}>
                <div className="row-wrap" style={{ justifyContent: "space-between", marginBottom: 4 }}>
                  <span className="muted">Similarity Boost</span>
                  <span className="muted">{Number(config.ttsElevenSimilarityBoost ?? 0.75).toFixed(2)}</span>
                </div>
                <input
                  className="input"
                  type="range"
                  min="0"
                  max="1"
                  step="0.01"
                  value={Number(config.ttsElevenSimilarityBoost ?? 0.75)}
                  onChange={(event) => setConfig((current) => ({ ...current, ttsElevenSimilarityBoost: Number(event.target.value) }))}
                />
              </div>
            </div>

            <div className="row" style={{ marginTop: 8 }}>
              <div style={{ width: "100%" }}>
                <div className="row-wrap" style={{ justifyContent: "space-between", marginBottom: 4 }}>
                  <span className="muted">Style / Exaggeration</span>
                  <span className="muted">{Number(config.ttsElevenStyle ?? 0).toFixed(2)}</span>
                </div>
                <input
                  className="input"
                  type="range"
                  min="0"
                  max="1"
                  step="0.01"
                  value={Number(config.ttsElevenStyle ?? 0)}
                  onChange={(event) => setConfig((current) => ({ ...current, ttsElevenStyle: Number(event.target.value) }))}
                />
              </div>
            </div>

            <div className="row" style={{ marginTop: 8, alignItems: "center", gap: 8 }}>
              <input
                id="tts-eleven-speaker-boost"
                type="checkbox"
                checked={Boolean(config.ttsElevenSpeakerBoost ?? true)}
                onChange={(event) => setConfig((current) => ({ ...current, ttsElevenSpeakerBoost: event.target.checked }))}
              />
              <label htmlFor="tts-eleven-speaker-boost" className="muted">Enable Speaker Boost</label>
            </div>
          </>
        )}

        {showApiKey && (
          <div className="row" style={{ marginTop: 8 }}>
            <input
              className="input"
              type="password"
              value={String(config.ttsApiKey || "")}
              placeholder="TTS API key"
              onChange={(event) => setConfig((current) => ({ ...current, ttsApiKey: event.target.value }))}
            />
          </div>
        )}

        <div className="row" style={{ marginTop: 8 }}>
          <input
            className="input"
            value={testText}
            placeholder="Test text"
            onChange={(event) => setTestText(event.target.value)}
          />
        </div>

        <div className="row-wrap" style={{ marginTop: 10 }}>
          <button className="btn primary" type="button" onClick={() => void save()}>
            Save TTS
          </button>
          <button className="btn" type="button" onClick={() => void testSpeak()} disabled={testing}>
            {testing ? "Testing..." : "Test TTS"}
          </button>
          <button className="btn" type="button" onClick={() => void load()}>
            Reload
          </button>
        </div>
      </div>

      <div className="panel">
        <strong>Detected Engines</strong>
        <div className="list" style={{ marginTop: 10 }}>
          {selectableEngines.map((engine) => (
            <div key={engine.id} className="list-item">
              <div className="row-wrap" style={{ justifyContent: "space-between" }}>
                <strong>{engineDisplayName(engine.id, engine.name)}</strong>
                <span className="badge">{engine.available ? "Available" : "Unavailable"}</span>
              </div>
              <div className="muted">Engine ID: {engine.id}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

