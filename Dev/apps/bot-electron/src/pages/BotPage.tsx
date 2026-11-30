import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import type { AiConfig, BotStatus } from "../lib/types";

function parseWords(input: string): string[] {
  return input
    .split(/[\n,]/)
    .map((value) => value.trim())
    .filter(Boolean);
}

type VoiceTranscribeResult = {
  ok?: boolean;
  text?: string;
  command?: string;
  wakeWordDetected?: boolean;
  reason?: string;
  error?: string;
};

function audioBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function encodeWavFromFloat32(samples: Float32Array, sampleRate: number): Blob {
  const bytesPerSample = 2;
  const dataSize = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeString = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i += 1) {
      view.setUint8(offset + i, value.charCodeAt(i));
    }
  };

  writeString(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true);
  view.setUint16(32, bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, samples[i] ?? 0));
    const int16 = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
    view.setInt16(offset, int16, true);
    offset += 2;
  }

  return new Blob([buffer], { type: "audio/wav" });
}

async function recordRendererWav(durationSec: number): Promise<Blob> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Microphone capture is not available in this environment.");
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true
    },
    video: false
  });

  const mimeCandidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/ogg;codecs=opus",
    "audio/ogg"
  ];
  const mimeType = mimeCandidates.find((candidate) => MediaRecorder.isTypeSupported(candidate));
  const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
  const chunks: BlobPart[] = [];

  try {
    await new Promise<void>((resolve, reject) => {
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunks.push(event.data);
        }
      };
      recorder.onerror = () => reject(new Error("MediaRecorder failed while recording audio."));
      recorder.onstop = () => resolve();
      recorder.start();
      window.setTimeout(() => {
        if (recorder.state !== "inactive") {
          recorder.stop();
        }
      }, Math.max(1, durationSec) * 1000);
    });
  } finally {
    stream.getTracks().forEach((track) => track.stop());
  }

  const encodedBlob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
  const encodedBuffer = await encodedBlob.arrayBuffer();
  const audioContext = new AudioContext();
  try {
    const decoded = await audioContext.decodeAudioData(encodedBuffer.slice(0));
    const targetSampleRate = 16000;
    const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * targetSampleRate), targetSampleRate);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start(0);
    const rendered = await offline.startRendering();
    const mono = rendered.getChannelData(0);
    return encodeWavFromFloat32(mono, targetSampleRate);
  } finally {
    await audioContext.close().catch(() => undefined);
  }
}

async function transcribeRendererCapture(
  durationSec: number,
  options?: { expectCommandOnly?: boolean; expectWakeOnly?: boolean }
): Promise<VoiceTranscribeResult> {
  const wavBlob = await recordRendererWav(durationSec);
  const uploadBridge = window.veloraDesktop?.transcribeVoiceUpload;
  if (!uploadBridge) {
    return api.transcribeVoice(durationSec, options);
  }

  const audioBase64 = audioBufferToBase64(await wavBlob.arrayBuffer());
  return uploadBridge({
    audioBase64,
    mimeType: "audio/wav",
    ...(options?.expectCommandOnly ? { expectCommandOnly: true } : {}),
    ...(options?.expectWakeOnly ? { expectWakeOnly: true } : {})
  });
}

export function BotPage() {
  const [config, setConfig] = useState<AiConfig>({});
  const [botStatus, setBotStatus] = useState<BotStatus | null>(null);
  const [personaSummary, setPersonaSummary] = useState("");
  const [wakeWordsInput, setWakeWordsInput] = useState("");
  const [voiceDurationSec, setVoiceDurationSec] = useState(4);
  const [voiceTranscript, setVoiceTranscript] = useState("");
  const [testingVoice, setTestingVoice] = useState(false);
  const [voiceListenerActive, setVoiceListenerActive] = useState(false);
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
      setStatus("Loaded AI and bot status.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (!config.wakeVoiceEnabled || testingVoice) {
      setVoiceListenerActive(false);
      return;
    }

    let cancelled = false;
    let inFlight = false;
    let awaitingCommand = false;
    setVoiceListenerActive(true);

    const pollVoice = async () => {
      if (cancelled || inFlight) {
        return;
      }

      inFlight = true;
      try {
        const wakeListenSec = 1;
        const followupSec = Math.max(2, Math.min(8, voiceDurationSec));
        if (!awaitingCommand) {
          const wakePass = await transcribeRendererCapture(wakeListenSec, { expectWakeOnly: true });
          if (cancelled) return;

          if (wakePass.wakeWordDetected) {
            awaitingCommand = true;
            setStatus("Wake word detected. Listening for command...");
          }
          return;
        }

        const followup = await transcribeRendererCapture(followupSec, { expectCommandOnly: true });
        if (cancelled) return;

        const followupText = typeof followup.text === "string" ? followup.text.trim() : "";
        if (followupText) {
          setVoiceTranscript(followupText);
        }

        if (followup.wakeWordDetected && typeof followup.command === "string" && followup.command.trim()) {
          setStatus(`Voice command detected: ${followup.command.trim()}`);
        } else {
          setStatus("Wake word heard, but command was unclear.");
        }

        awaitingCommand = false;
      } catch (err) {
        if (!cancelled) {
          const message = err instanceof Error ? err.message : String(err);
          setStatus(`Voice listener error: ${message}`);
        }
        awaitingCommand = false;
      } finally {
        inFlight = false;
        if (!cancelled) {
          window.setTimeout(() => {
            void pollVoice();
          }, awaitingCommand ? 150 : 300);
        }
      }
    };

    void pollVoice();

    return () => {
      cancelled = true;
      setVoiceListenerActive(false);
    };
  }, [config.wakeVoiceEnabled, voiceDurationSec, testingVoice]);

  const save = async () => {
    try {
      const payload: Partial<AiConfig> = {
        ...config,
        systemPrompt: personaSummary.trim(),
        wakeWords: parseWords(wakeWordsInput),
        voiceNoiseGateRms: typeof config.voiceNoiseGateRms === "number"
          ? Math.max(0.002, Math.min(0.08, config.voiceNoiseGateRms))
          : 0.012,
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
      const result = await transcribeRendererCapture(voiceDurationSec);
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
  const selectedProvider = String(config.provider || "openai");
  const wakeDetectionEngine = String(config.wakeDetectionEngine || "whisper");
  const voiceNoiseGateRms = typeof config.voiceNoiseGateRms === "number" ? config.voiceNoiseGateRms : 0.012;
  const modelOptions = modelOptionsByProvider[selectedProvider] || [];
  const showModelPicker = selectedProvider !== "local";

  const removeWakeWord = (word: string) => {
    const next = wakeWords.filter((item) => item.toLowerCase() !== word.toLowerCase());
    setWakeWordsInput(next.join(", "));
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

        {selectedProvider !== "local" && (
          <>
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
          </>
        )}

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
          <div className="row-wrap" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <strong>Broadcaster Wake Word</strong>
            <span className="muted" style={{ fontSize: "0.85em" }}>Trained by local AI</span>
          </div>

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

          <div className="muted" style={{ marginTop: 8, fontSize: "0.9em", lineHeight: "1.4" }}>
            Train your personal wake word. After detected, the local AI executes any voice commands that follow.
            <br />
            Example: Say your wake word, then "ban that user" → AI executes the action.
          </div>

          <div className="row" style={{ marginTop: 8 }}>
            <select
              className="select"
              value={wakeDetectionEngine}
              onChange={(event) => setConfig((current) => ({ ...current, wakeDetectionEngine: event.target.value }))}
            >
              <option value="whisper">Whisper Wake Detection (current)</option>
              <option value="picovoice">Picovoice Wake Detection (experimental)</option>
            </select>
          </div>

          {wakeDetectionEngine === "picovoice" && (
            <div className="panel" style={{ marginTop: 8, padding: 8, borderLeft: "3px solid #f5c451" }}>
              <div className="muted" style={{ marginBottom: 6 }}>Picovoice setup</div>
              <div className="muted" style={{ fontSize: "0.88em", lineHeight: "1.45" }}>
                1. Create/Download your custom keyword from Picovoice Console.
                <br />
                2. Place the keyword file on disk (for example: <code>/home/you/keywords/tala.ppn</code>).
                <br />
                3. Set Access Key and optional model path below.
                <br />
                4. Save config and restart the app after installing Picovoice runtime.
              </div>
              <div className="row" style={{ marginTop: 8 }}>
                <input
                  className="input"
                  type="password"
                  value={String(config.picovoiceAccessKey || "")}
                  placeholder="Picovoice Access Key"
                  onChange={(event) => setConfig((current) => ({ ...current, picovoiceAccessKey: event.target.value }))}
                />
              </div>
              <div className="row" style={{ marginTop: 8 }}>
                <input
                  className="input"
                  value={String(config.picovoiceKeywordPath || "")}
                  placeholder="Keyword file path (.ppn)"
                  onChange={(event) => setConfig((current) => ({ ...current, picovoiceKeywordPath: event.target.value }))}
                />
              </div>
              <div className="row" style={{ marginTop: 8 }}>
                <input
                  className="input"
                  value={String(config.picovoiceModelPath || "")}
                  placeholder="Model file path (.pv, optional)"
                  onChange={(event) => setConfig((current) => ({ ...current, picovoiceModelPath: event.target.value }))}
                />
              </div>
            </div>
          )}

          {config.wakeVoiceEnabled && (
            <>
              <div className="muted" style={{ marginTop: 8, fontSize: "0.85em" }}>
                {voiceListenerActive ? "Voice listener active" : "Voice listener idle"}
              </div>

              <div className="row-wrap" style={{ marginTop: 12, gap: 8 }}>
                <label className="row">
                  Training Duration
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

              <div className="row-wrap" style={{ marginTop: 8, gap: 8, alignItems: "center" }}>
                <label className="row">
                  Noise Gate RMS
                  <input
                    className="input"
                    type="number"
                    min="0.002"
                    max="0.08"
                    step="0.002"
                    style={{ width: 110 }}
                    value={Number(voiceNoiseGateRms.toFixed(3))}
                    onChange={(event) => {
                      const value = Number.parseFloat(event.target.value);
                      const normalized = Number.isFinite(value) ? Math.max(0.002, Math.min(0.08, value)) : 0.012;
                      setConfig((current) => ({ ...current, voiceNoiseGateRms: normalized }));
                    }}
                  />
                </label>
                <span className="muted" style={{ fontSize: "0.85em" }}>
                  Higher = ignores more room noise. Lower = more sensitive to quiet speech.
                </span>
              </div>

              {voiceTranscript && (
                <div className="panel" style={{ marginTop: 8, padding: 8, borderLeft: "3px solid #4a9eff" }}>
                  <div className="muted" style={{ marginBottom: 4 }}>Detected</div>
                  <div>{voiceTranscript}</div>
                </div>
              )}
            </>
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
