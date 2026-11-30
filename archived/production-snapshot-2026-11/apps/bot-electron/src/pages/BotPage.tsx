import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import type { AiConfig, BotStatus } from "../lib/types";

function parseWords(input: string): string[] {
  return input
    .split(/[\n,]/)
    .map((value) => value.trim())
    .filter(Boolean);
}

export function BotPage() {
  const [config, setConfig] = useState<AiConfig>({});
  const [botStatus, setBotStatus] = useState<BotStatus | null>(null);
  const [personaSummary, setPersonaSummary] = useState("");
  const [wakeWordsInput, setWakeWordsInput] = useState("");
  const [voiceWakeWordsInput, setVoiceWakeWordsInput] = useState("");
  const [voiceDurationSec, setVoiceDurationSec] = useState(4);
  const [voiceTranscript, setVoiceTranscript] = useState("");
  const [testingVoice, setTestingVoice] = useState(false);
  const [status, setStatus] = useState("Ready");

  const providerOptions = [
    { value: "openai", label: "OpenAI" },
    { value: "anthropic", label: "Anthropic" },
    { value: "ollama", label: "Ollama" },
    { value: "local", label: "Local" },
    { value: "custom", label: "Custom" }
  ];

  const modelOptionsByProvider: Record<string, string[]> = {
    openai: ["gpt-4o-mini", "gpt-4.1-mini", "gpt-4.1"],
    anthropic: ["claude-3-5-haiku", "claude-3-7-sonnet"],
    ollama: ["llama3.1:8b", "qwen2.5:7b", "mistral:7b"],
    custom: []
  };

  const load = async () => {
    try {
      const [aiConfig, statusPayload] = await Promise.all([api.getAiConfig(), api.getBotStatus()]);
      setConfig(aiConfig);
      setBotStatus(statusPayload);
      setPersonaSummary(String(aiConfig.systemPrompt || ""));
      setWakeWordsInput((aiConfig.wakeWords || []).join(", "));
      setVoiceWakeWordsInput((aiConfig.voiceWakeWords || []).join(", "));
      setStatus("Loaded AI and bot status.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const save = async () => {
    try {
      const payload: Partial<AiConfig> = {
        ...config,
        systemPrompt: personaSummary.trim(),
        wakeWords: parseWords(wakeWordsInput),
        voiceWakeWords: parseWords(voiceWakeWordsInput)
      };
      await api.updateAiConfig(payload);
      setStatus("AI config saved.");
      await load();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const testVoiceCapture = async () => {
    setTestingVoice(true);
    setVoiceTranscript("");
    try {
      const result = await api.transcribeVoice(voiceDurationSec);
      if (result?.ok === false) {
        throw new Error(result.error || "Voice transcription failed");
      }
      const transcript = typeof result.text === "string" ? result.text.trim() : "";
      setVoiceTranscript(transcript || "(No speech detected)");
      setStatus("Voice transcription complete.");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setStatus(message);
      setVoiceTranscript(`Error: ${message}`);
    } finally {
      setTestingVoice(false);
    }
  };

  const availableBots = useMemo(() => botStatus?.available?.bots || [], [botStatus]);
  const wakeWords = useMemo(() => parseWords(wakeWordsInput), [wakeWordsInput]);
  const voiceWakeWords = useMemo(() => parseWords(voiceWakeWordsInput), [voiceWakeWordsInput]);
  const selectedProvider = String(config.provider || "openai");
  const modelOptions = modelOptionsByProvider[selectedProvider] || [];
  const showModelPicker = selectedProvider !== "local";

  const removeWakeWord = (word: string) => {
    const next = wakeWords.filter((item) => item.toLowerCase() !== word.toLowerCase());
    setWakeWordsInput(next.join(", "));
  };

  const removeVoiceWakeWord = (word: string) => {
    const next = voiceWakeWords.filter((item) => item.toLowerCase() !== word.toLowerCase());
    setVoiceWakeWordsInput(next.join(", "));
  };

  return (
    <div className="page-grid grid-two">
      <div className="panel">
        <div className="row-wrap" style={{ justifyContent: "space-between" }}>
          <strong>AI Configuration</strong>
          <span className="muted">{status}</span>
        </div>

        <div className="row-wrap" style={{ marginTop: 10 }}>
          <label className="row">
            <input
              type="checkbox"
              checked={Boolean(config.enabled)}
              onChange={(event) => setConfig((current) => ({ ...current, enabled: event.target.checked }))}
            />
            Enable AI Replies
          </label>
          <label className="row">
            <input
              type="checkbox"
              checked={Boolean(config.wakeWordEnabled)}
              onChange={(event) => setConfig((current) => ({ ...current, wakeWordEnabled: event.target.checked }))}
            />
            Wake Word Enabled
          </label>
          <label className="row">
            <input
              type="checkbox"
              checked={Boolean(config.aiActionRoutingEnabled)}
              onChange={(event) => setConfig((current) => ({ ...current, aiActionRoutingEnabled: event.target.checked }))}
            />
            AI Action Routing
          </label>
        </div>

        <div className="row" style={{ marginTop: 8 }}>
          <select
            className="select"
            value={selectedProvider}
            onChange={(event) => {
              const provider = event.target.value;
              setConfig((current) => ({
                ...current,
                provider,
                ...(provider === "local" ? { model: "" } : {})
              }));
            }}
          >
            {providerOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        {showModelPicker && (
          <div className="row" style={{ marginTop: 8 }}>
            {modelOptions.length > 0 ? (
              <select
                className="select"
                value={String(config.model || modelOptions[0] || "")}
                onChange={(event) => setConfig((current) => ({ ...current, model: event.target.value }))}
              >
                {modelOptions.map((model) => (
                  <option key={model} value={model}>
                    {model}
                  </option>
                ))}
              </select>
            ) : (
              <input
                className="input"
                value={String(config.model || "")}
                placeholder="Model"
                onChange={(event) => setConfig((current) => ({ ...current, model: event.target.value }))}
              />
            )}
          </div>
        )}

        <div className="row" style={{ marginTop: 8 }}>
          <input
            className="input"
            value={personaSummary}
            placeholder="Bot personality summary (friendly, hype, concise, etc.)"
            onChange={(event) => setPersonaSummary(event.target.value)}
          />
        </div>

        <div className="row" style={{ marginTop: 8 }}>
          <input
            className="input"
            type="password"
            value={String(config.apiKey || "")}
            placeholder="Provider API key"
            onChange={(event) => setConfig((current) => ({ ...current, apiKey: event.target.value }))}
          />
        </div>

        <div className="row" style={{ marginTop: 8 }}>
          <input
            className="input"
            value={String(config.baseUrl || "")}
            placeholder="Provider base URL (optional for custom/local)"
            onChange={(event) => setConfig((current) => ({ ...current, baseUrl: event.target.value }))}
          />
        </div>

        <div className="row-wrap" style={{ marginTop: 8 }}>
          <label className="row">
            <input
              type="checkbox"
              checked={Boolean(config.aiToolsEnabled ?? true)}
              onChange={(event) => setConfig((current) => ({ ...current, aiToolsEnabled: event.target.checked }))}
            />
            AI Tools Enabled (voice actions)
          </label>
        </div>

        <div className="row" style={{ marginTop: 8 }}>
          <input
            className="input"
            value={wakeWordsInput}
            placeholder="Wake words (comma separated): velora, hey velora"
            onChange={(event) => setWakeWordsInput(event.target.value)}
          />
        </div>

        <div className="row-wrap" style={{ marginTop: 8 }}>
          {wakeWords.length === 0 ? (
            <span className="muted">No wake words set.</span>
          ) : (
            wakeWords.map((word) => (
              <button key={word} className="btn" type="button" onClick={() => removeWakeWord(word)}>
                {word} x
              </button>
            ))
          )}
        </div>

        <div className="panel" style={{ marginTop: 12, padding: 10 }}>
          <strong>Broadcaster Voice Commands</strong>

          <div className="row-wrap" style={{ marginTop: 8 }}>
            <label className="row">
              <input
                type="checkbox"
                checked={Boolean(config.wakeVoiceEnabled)}
                onChange={(event) => setConfig((current) => ({ ...current, wakeVoiceEnabled: event.target.checked }))}
              />
              Enable Voice Commands
            </label>
          </div>

          <div className="row" style={{ marginTop: 8 }}>
            <input
              className="input"
              value={String(config.wakeVoiceName || "")}
              placeholder="Voice profile name"
              onChange={(event) => setConfig((current) => ({ ...current, wakeVoiceName: event.target.value }))}
            />
          </div>

          <div className="row" style={{ marginTop: 8 }}>
            <input
              className="input"
              value={voiceWakeWordsInput}
              placeholder="Voice wake words (comma separated)"
              onChange={(event) => setVoiceWakeWordsInput(event.target.value)}
            />
          </div>

          <div className="row-wrap" style={{ marginTop: 8 }}>
            {voiceWakeWords.length === 0 ? (
              <span className="muted">No voice wake words set.</span>
            ) : (
              voiceWakeWords.map((word) => (
                <button key={word} className="btn" type="button" onClick={() => removeVoiceWakeWord(word)}>
                  {word} x
                </button>
              ))
            )}
          </div>

          <div className="row-wrap" style={{ marginTop: 8, gap: 8 }}>
            <label className="row">
              Test Duration
              <input
                className="input"
                type="number"
                min="1"
                max="15"
                style={{ width: 90 }}
                value={voiceDurationSec}
                onChange={(event) => {
                  const value = Number.parseInt(event.target.value, 10);
                  setVoiceDurationSec(Number.isFinite(value) ? Math.min(15, Math.max(1, value)) : 4);
                }}
              />
            </label>
            <button className="btn" type="button" onClick={() => void testVoiceCapture()} disabled={testingVoice}>
              {testingVoice ? "Listening..." : "Test Voice Capture"}
            </button>
          </div>

          {voiceTranscript && (
            <div className="panel" style={{ marginTop: 8, padding: 8 }}>
              <div className="muted" style={{ marginBottom: 4 }}>Transcript</div>
              <div>{voiceTranscript}</div>
            </div>
          )}
        </div>

        <div className="row-wrap" style={{ marginTop: 10 }}>
          <button className="btn primary" type="button" onClick={() => void save()}>
            Save AI Config
          </button>
          <button className="btn" type="button" onClick={() => void load()}>
            Reload
          </button>
        </div>
      </div>

      <div className="panel">
        <strong>Velora Bot Identity</strong>

        <div className="list" style={{ marginTop: 10 }}>
          <div className="list-item">
            <div className="muted">Current Bot</div>
            <strong>{botStatus?.current?.bot?.displayName || botStatus?.current?.bot?.username || "Not selected"}</strong>
          </div>

          {availableBots.map((bot) => (
            <div key={bot.id} className="list-item">
              <div className="row-wrap" style={{ justifyContent: "space-between" }}>
                <strong>{bot.displayName || bot.username || bot.id}</strong>
                {bot.source && <span className="badge">{bot.source}</span>}
              </div>
              <div className="muted">{bot.username || "No username"}</div>
            </div>
          ))}

          {availableBots.length === 0 && <div className="muted">No available bots returned by API.</div>}
        </div>
      </div>
    </div>
  );
}
