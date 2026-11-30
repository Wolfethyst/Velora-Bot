"use client";

import {
  getBotStatus,
  selectBot,
  getAiConfig,
  saveAiConfig,
  intakeEvent,
  getWakeWordTemplates,
  saveWakeWordTemplates,
  clearWakeWordTemplates,
  type AiConfig,
  type AiProvider,
  type BotStatus,
  type WakeWordTemplate,
} from "@/lib/api";
import {
  blobToMFCCs,
  computeThreshold,
  matchWakeWord,
  extractMFCCs,
  trimSilence,
  normalizeMFCCs,
} from "@/lib/wake-word-engine";
import { useEffect, useState, useRef, useCallback } from "react";

type SpeechRecognitionLike = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  onresult: ((event: any) => void) | null;
  onerror: ((event: any) => void) | null;
  onend: (() => void) | null;
};

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

const PROVIDER_LABELS: Record<AiProvider, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  ollama: "Ollama (local)",
  custom: "Custom (OpenAI-compatible)",
};

const PROVIDER_DEFAULT_MODELS: Record<AiProvider, string> = {
  openai: "gpt-4o-mini",
  anthropic: "claude-3-5-haiku-20241022",
  ollama: "llama3.2",
  custom: "",
};

const PROVIDER_DEFAULT_URLS: Record<AiProvider, string> = {
  openai: "",
  anthropic: "",
  ollama: "http://127.0.0.1:11434/v1",
  custom: "",
};

async function convertToWav(blob: Blob): Promise<Blob> {
  const arrayBuffer = await blob.arrayBuffer();
  const OfflineAudioContextClass = window.OfflineAudioContext || (window as any).webkitOfflineAudioContext;
  const tempCtx = new OfflineAudioContextClass(1, 1, 44100);
  const decoded = await tempCtx.decodeAudioData(arrayBuffer);
  const targetRate = 16000;
  const numSamples = Math.ceil(decoded.duration * targetRate);
  const offlineCtx = new OfflineAudioContextClass(1, numSamples, targetRate);
  const source = offlineCtx.createBufferSource();
  source.buffer = decoded;
  source.connect(offlineCtx.destination);
  source.start(0);
  const rendered = await offlineCtx.startRendering();
  const channelData = rendered.getChannelData(0);
  const buffer = new ArrayBuffer(44 + channelData.length * 2);
  const view = new DataView(buffer);
  const writeString = (offset: number, string: string) => {
    for (let i = 0; i < string.length; i++) view.setUint8(offset + i, string.charCodeAt(i));
  };
  writeString(0, "RIFF");
  view.setUint32(4, 36 + channelData.length * 2, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, channelData.length * 2, true);
  let offset = 44;
  for (let i = 0; i < channelData.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, channelData[i]!));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}

export default function BotPage() {
  const [botStatus, setBotStatus] = useState<BotStatus | null>(null);
  const [botLoading, setBotLoading] = useState(true);
  const [botWorking, setBotWorking] = useState(false);
  const [botError, setBotError] = useState<string | null>(null);
  const [botNotice, setBotNotice] = useState<string | null>(null);
  const [selectedBotId, setSelectedBotId] = useState("");

  const [aiConfig, setAiConfig] = useState<AiConfig>({
    enabled: false,
    provider: "openai",
    apiKey: "",
    model: "",
    wakeWordEnabled: false,
  });
  const [aiLoading, setAiLoading] = useState(true);
  const [aiSaving, setAiSaving] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiNotice, setAiNotice] = useState<string | null>(null);
  const [wakeWordNotice, setWakeWordNotice] = useState<string | null>(null);
  const [wakeWordError, setWakeWordError] = useState<string | null>(null);

  const [chatWakeWordsInput, setChatWakeWordsInput] = useState("");
  const [voiceWakeLabel, setVoiceWakeLabel] = useState("");

  // Wake word audio template training state
  const [wwTemplate, setWwTemplate] = useState<WakeWordTemplate | null>(null);
  const [wwSamples, setWwSamples] = useState<{ mfccs: number[][]; blobUrl: string }[]>([]);
  const [wwRecording, setWwRecording] = useState(false);
  const [wwTesting, setWwTesting] = useState(false);
  const [wwStatus, setWwStatus] = useState<string | null>(null);

  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceCommandBusy, setVoiceCommandBusy] = useState(false);
  const [voiceCommandText, setVoiceCommandText] = useState("");

  // ─── Always-on listening state ────────────────────────────────────────
  const [alwaysListening, setAlwaysListening] = useState(false);
  const [listenStatus, setListenStatus] = useState<string | null>(null);
  const alwaysListeningRef = useRef(false);
  const listenStreamRef = useRef<MediaStream | null>(null);
  const listenCtxRef = useRef<AudioContext | null>(null);

  async function loadBot() {
    setBotLoading(true);
    try {
      const status = await getBotStatus();
      setBotStatus(status);
      if (status?.current?.bot) {
        setSelectedBotId(status.current.bot.id);
      }
    } catch (err) {
      setBotError(err instanceof Error ? err.message : "Failed to load bot status");
    } finally {
      setBotLoading(false);
    }
  }

  async function loadAiConfig() {
    setAiLoading(true);
    try {
      const [config, templates] = await Promise.all([getAiConfig(), getWakeWordTemplates()]);
      setAiConfig(config);
      setChatWakeWordsInput(config.wakeWords?.join(", ") ?? "");
      if (templates) {
        // Recompute threshold with current algorithm (in case it changed)
        const refreshedThreshold = computeThreshold(templates.mfccs);
        setWwTemplate({ ...templates, threshold: refreshedThreshold });
        setVoiceWakeLabel(templates.label);
        // Restore sample indicators from saved MFCC arrays (audio blobs aren't persisted)
        setWwSamples(templates.mfccs.map((mfccs) => ({ mfccs, blobUrl: "" })));
      }
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "Failed to load AI config");
    } finally {
      setAiLoading(false);
    }
  }

  async function handleSaveAiConfig(isWakeWord = false) {
    setAiSaving(true);
    setAiError(null);
    setAiNotice(null);
    setWakeWordError(null);
    setWakeWordNotice(null);
    try {
      await saveAiConfig(aiConfig);
      if (isWakeWord) {
        setWakeWordNotice("Wake word config saved successfully.");
      } else {
        setAiNotice("AI config saved successfully.");
      }
      void loadAiConfig(); // Reload to get the clean version from the backend
    } catch (err) {
      if (isWakeWord) {
        setWakeWordError(err instanceof Error ? err.message : "Failed to save AI config");
      } else {
        setAiError(err instanceof Error ? err.message : "Failed to save AI config");
      }
    } finally {
      setAiSaving(false);
    }
  }

  function speakTextWithBrowserTts(payload: {
    text?: string;
    voiceName?: string;
    rate?: number;
    pitch?: number;
  }) {
    if (typeof window === "undefined" || !window.speechSynthesis) return;

    const utterance = new SpeechSynthesisUtterance(payload.text);
    if (payload.rate) utterance.rate = payload.rate;
    if (payload.pitch) utterance.pitch = payload.pitch;

    const voices = window.speechSynthesis.getVoices();
    if (payload.voiceName) {
      const voice = voices.find((v) => v.name === payload.voiceName);
      if (voice) {
        utterance.voice = voice;
      }
    }
    window.speechSynthesis.speak(utterance);
  }

  useEffect(() => {
    void loadBot();
    void loadAiConfig();
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const host = window.location.hostname || "127.0.0.1";
    const protocol = window.location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${protocol}://${host}:4318`);

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(String(event.data ?? "{}")) as {
          type?: string;
          payload?: {
            text?: string;
            voiceName?: string;
            rate?: number;
            pitch?: number;
            mode?: string;
          };
        };

        if (
          data.type === "wake.voice.speak" &&
          data.payload?.mode === "browser-tts"
        ) {
          speakTextWithBrowserTts(data.payload);
        }
      } catch {
        // ignore malformed socket events
      }
    };

    return () => {
      ws.close();
    };
  }, []);

  async function attachBot(): Promise<void> {
    if (!selectedBotId) return;
    setBotWorking(true);
    setBotError(null);
    setBotNotice(null);
    try {
      await selectBot(selectedBotId);
      await loadBot();
      setBotNotice("Bot attached successfully");
    } catch (err) {
      setBotError(err instanceof Error ? err.message : "Failed to attach bot");
    } finally {
      setBotWorking(false);
    }
  }

  function handleProviderChange(provider: AiProvider): void {
    setAiConfig((prev: AiConfig) => ({
      ...prev,
      provider,
      model: PROVIDER_DEFAULT_MODELS[provider] || prev.model,
      ...(PROVIDER_DEFAULT_URLS[provider]
        ? { baseUrl: PROVIDER_DEFAULT_URLS[provider] }
        : {}),
    }));
  }

  async function transcribeBlob(blob: Blob): Promise<string> {
    const wavBlob = blob.type === "audio/wav" ? blob : await convertToWav(blob);
    const formData = new FormData();
    formData.append("audio", wavBlob, "audio.wav");
    try {
      const transcribeUrl = import.meta.env.DEV
        ? "/vosk-transcribe"
        : "http://127.0.0.1:4317/vosk-transcribe";
      const res = await fetch(transcribeUrl, { method: "POST", body: formData });
      if (!res.ok) throw new Error("Transcription failed");
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || "Transcription error");
      return String(data.text ?? "");
    } catch (err) {
      throw err instanceof Error ? err : new Error("Transcription failed");
    }
  }

  async function recordAndTranscribe(timeoutMs = 5000): Promise<string> {
    if (typeof window === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      throw new Error("Audio recording not supported in this browser.");
    }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mediaRecorder = new window.MediaRecorder(stream, { mimeType: "audio/webm" });
    const audioChunks: Blob[] = [];
    return new Promise<string>((resolve, reject) => {
      let done = false;
      const cleanup = () => stream.getTracks().forEach((t) => t.stop());
      mediaRecorder.ondataavailable = (e) => { if (e.data.size > 0) audioChunks.push(e.data); };
      mediaRecorder.onstop = async () => {
        if (done) return;
        done = true;
        cleanup();
        try { resolve(await transcribeBlob(new Blob(audioChunks, { type: "audio/webm" }))); }
        catch (err) { reject(err); }
      };
      mediaRecorder.onerror = () => { if (done) return; done = true; cleanup(); reject(new Error("Audio recording error")); };
      mediaRecorder.start();
      setTimeout(() => { if (!done && mediaRecorder.state === "recording") mediaRecorder.stop(); }, timeoutMs);
    });
  }

  async function runVoiceCommandTranscript(transcript: string): Promise<void> {
    const text = transcript.trim();
    if (!text) return;
    setVoiceCommandBusy(true);
    setAiError(null);
    setAiNotice(null);
    try {
      await intakeEvent({
        type: "voice.command",
        payload: {
          message: text,
          username: "broadcaster",
          displayName: "Broadcaster",
          userId: "broadcaster",
          userRoles: ["broadcaster"],
          source: "voice-command",
          platform: "desktop",
        },
      });
      setAiNotice(`Voice command executed: "${text}"`);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "Voice command failed");
    } finally {
      setVoiceCommandBusy(false);
    }
  }

  async function startVoiceCapture(): Promise<void> {
    setAiError(null);
    setVoiceListening(true);
    try {
      const transcript = (await recordAndTranscribe(6000)).trim();
      setVoiceCommandText(transcript);
      if (transcript) await runVoiceCommandTranscript(transcript);
    } catch (err) {
      setAiError(`Voice capture error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setVoiceListening(false);
    }
  }

  // ─── Wake word template training ────────────────────────────────────────

  /** Record a 2-second audio sample and extract MFCCs for template training. */
  async function recordWakeWordSample(): Promise<void> {
    if (wwRecording) return;
    if (wwSamples.length >= 3) {
      setWwStatus("Already have 3 samples. Clear to re-train.");
      return;
    }
    setWwRecording(true);
    setWwStatus(`Recording sample ${wwSamples.length + 1} of 3… Speak now!`);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream, { mimeType: "audio/webm" });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };

      const blob = await new Promise<Blob>((resolve, reject) => {
        recorder.onstop = () => {
          stream.getTracks().forEach((t) => t.stop());
          resolve(new Blob(chunks, { type: "audio/webm" }));
        };
        recorder.onerror = () => {
          stream.getTracks().forEach((t) => t.stop());
          reject(new Error("Recording failed"));
        };
        recorder.start();
        setTimeout(() => { if (recorder.state === "recording") recorder.stop(); }, 2000);
      });

      setWwStatus("Processing audio…");
      const { mfccs } = await blobToMFCCs(blob);
      if (mfccs.length < 5) {
        setWwStatus("Too little audio detected. Try speaking louder or closer to the mic.");
        return;
      }
      const blobUrl = URL.createObjectURL(blob);
      const updated = [...wwSamples, { mfccs, blobUrl }];
      setWwSamples(updated);

      if (updated.length < 3) {
        setWwStatus(`Sample ${updated.length} recorded. ${3 - updated.length} more to go.`);
      } else {
        // Auto-save templates
        const label = voiceWakeLabel.trim() || "Wake Word";
        const allMfccs = updated.map((s) => s.mfccs);
        const threshold = computeThreshold(allMfccs);
        const template: WakeWordTemplate = {
          label,
          mfccs: allMfccs,
          threshold,
          createdAt: new Date().toISOString(),
        };
        await saveWakeWordTemplates(template);
        setWwTemplate(template);
        setWwStatus(`All 3 samples recorded! Wake word "${label}" trained (threshold: ${threshold.toFixed(2)}). Click Test to verify.`);
      }
    } catch (err) {
      setWwStatus(`Recording error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setWwRecording(false);
    }
  }

  /** Test the trained wake word by recording and matching. */
  async function testWakeWord(): Promise<void> {
    if (!wwTemplate) {
      setWwStatus("No trained wake word. Record 3 samples first.");
      return;
    }
    setWwTesting(true);
    setWwStatus("Listening for wake word… Speak now!");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream, { mimeType: "audio/webm" });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };

      const blob = await new Promise<Blob>((resolve, reject) => {
        recorder.onstop = () => {
          stream.getTracks().forEach((t) => t.stop());
          resolve(new Blob(chunks, { type: "audio/webm" }));
        };
        recorder.onerror = () => {
          stream.getTracks().forEach((t) => t.stop());
          reject(new Error("Recording failed"));
        };
        recorder.start();
        setTimeout(() => { if (recorder.state === "recording") recorder.stop(); }, 2500);
      });

      const { mfccs } = await blobToMFCCs(blob);
      if (mfccs.length < 5) {
        setWwStatus("No speech detected. Try again.");
        return;
      }
      const result = matchWakeWord(mfccs, wwTemplate);
      if (result.detected) {
        setWwStatus(`✅ Detected! "${wwTemplate.label}" — distance: ${result.normalizedDist.toFixed(2)} (threshold: ${wwTemplate.threshold.toFixed(2)})`);
      } else {
        setWwStatus(`❌ Not detected — distance: ${result.normalizedDist.toFixed(2)} (threshold: ${wwTemplate.threshold.toFixed(2)}). Try speaking more similarly to your training samples.`);
      }
    } catch (err) {
      setWwStatus(`Test error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setWwTesting(false);
    }
  }

  async function clearWakeWordTraining(): Promise<void> {
    wwSamples.forEach((s) => URL.revokeObjectURL(s.blobUrl));
    setWwSamples([]);
    setWwTemplate(null);
    setWwStatus(null);
    try {
      await clearWakeWordTemplates();
    } catch {
      // ignore
    }
  }

  /** Convert raw 16kHz mono Float32 PCM samples to a WAV Blob. */
  function pcmToWavBlob(samples: Float32Array, sampleRate: number): Blob {
    const numSamples = samples.length;
    const buffer = new ArrayBuffer(44 + numSamples * 2);
    const view = new DataView(buffer);

    // WAV header
    const writeString = (offset: number, str: string) => {
      for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    };
    writeString(0, "RIFF");
    view.setUint32(4, 36 + numSamples * 2, true);
    writeString(8, "WAVE");
    writeString(12, "fmt ");
    view.setUint32(16, 16, true);        // chunk size
    view.setUint16(20, 1, true);         // PCM format
    view.setUint16(22, 1, true);         // mono
    view.setUint32(24, sampleRate, true); // sample rate
    view.setUint32(28, sampleRate * 2, true); // byte rate
    view.setUint16(32, 2, true);         // block align
    view.setUint16(34, 16, true);        // bits per sample
    writeString(36, "data");
    view.setUint32(40, numSamples * 2, true);

    // Convert float32 [-1,1] to int16
    for (let i = 0; i < numSamples; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]!));
      view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
    }

    return new Blob([buffer], { type: "audio/wav" });
  }

  // ─── Always-on listening loop ─────────────────────────────────────────

  const stopListening = useCallback(() => {
    alwaysListeningRef.current = false;
    setAlwaysListening(false);
    setListenStatus(null);
    if (listenStreamRef.current) {
      listenStreamRef.current.getTracks().forEach((t) => t.stop());
      listenStreamRef.current = null;
    }
    if (listenCtxRef.current) {
      void listenCtxRef.current.close().catch(() => {});
      listenCtxRef.current = null;
    }
  }, []);

  const startListening = useCallback(async (template: WakeWordTemplate) => {
    if (alwaysListeningRef.current) return;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      listenStreamRef.current = stream;
      const audioCtx = new AudioContext({ sampleRate: 16000 });
      listenCtxRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(stream);

      // Ring buffer for wake word detection (2s windows)
      const WINDOW_SAMPLES = 16000 * 2; // 2s at 16kHz
      const ringBuffer = new Float32Array(WINDOW_SAMPLES);
      let writePos = 0;
      let samplesCollected = 0;
      let checking = false;

      // Command capture state — when wake word is detected, we capture
      // the next ~3s of audio directly from the same stream (no gap).
      const CMD_SAMPLES = 16000 * 3; // 3s at 16kHz
      let cmdBuffer: Float32Array | null = null;
      let cmdWritePos = 0;
      let capturingCommand = false;

      const processCommand = async (samples: Float32Array) => {
        setListenStatus("Transcribing command…");
        try {
          // Convert raw 16kHz PCM to WAV blob for Vosk
          const wavBlob = pcmToWavBlob(samples, 16000);
          const transcript = await transcribeBlob(wavBlob);
          const text = transcript.trim();

          if (text) {
            setListenStatus(`Command: "${text}" — Processing…`);
            setVoiceCommandText(text);
            await runVoiceCommandTranscript(text);
            setListenStatus(`✅ Executed: "${text}"`);
          } else {
            setListenStatus("No speech detected after wake word.");
          }
        } catch (err) {
          setListenStatus(`Command error: ${err instanceof Error ? err.message : String(err)}`);
        }

        // Resume listening status after a brief delay
        setTimeout(() => {
          if (alwaysListeningRef.current && wwTemplate) {
            setListenStatus(`Listening for "${wwTemplate.label}"…`);
          }
        }, 3000);
      };

      // ScriptProcessorNode for raw sample capture (4096 buffer)
      const processor = audioCtx.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = (ev) => {
        if (!alwaysListeningRef.current) return;
        const input = ev.inputBuffer.getChannelData(0);

        // If capturing a command, write into the command buffer
        if (capturingCommand && cmdBuffer) {
          for (let i = 0; i < input.length; i++) {
            if (cmdWritePos < CMD_SAMPLES) {
              cmdBuffer[cmdWritePos++] = input[i]!;
            }
          }
          // Command capture complete
          if (cmdWritePos >= CMD_SAMPLES) {
            capturingCommand = false;
            const finalBuf = cmdBuffer;
            cmdBuffer = null;
            cmdWritePos = 0;
            samplesCollected = 0; // Reset wake word detection window
            void processCommand(finalBuf);
          }
          return; // Don't check for wake word while capturing command
        }

        // Normal wake word detection: fill ring buffer
        for (let i = 0; i < input.length; i++) {
          ringBuffer[writePos] = input[i]!;
          writePos = (writePos + 1) % WINDOW_SAMPLES;
          samplesCollected++;
        }

        // Every ~2 seconds of data, check for wake word
        if (!checking && samplesCollected >= WINDOW_SAMPLES) {
          checking = true;
          samplesCollected = 0;

          // Build a contiguous buffer from the ring buffer
          const buf = new Float32Array(WINDOW_SAMPLES);
          for (let i = 0; i < WINDOW_SAMPLES; i++) {
            buf[i] = ringBuffer[(writePos + i) % WINDOW_SAMPLES]!;
          }

          const trimmed = trimSilence(buf);
          if (trimmed.length > 1600) { // At least 100ms of audio
            const mfccs = extractMFCCs(trimmed);
            if (mfccs.length >= 5) {
              const result = matchWakeWord(mfccs, template, trimmed);
              if (result.detected) {
                // Wake word detected! Start capturing command immediately
                // from the same mic stream — no gap, no new mic.
                setListenStatus("🎤 Wake word detected! Listening for command…");
                cmdBuffer = new Float32Array(CMD_SAMPLES);
                cmdWritePos = 0;
                capturingCommand = true;
              }
            }
          }
          checking = false;
        }
      };

      source.connect(processor);
      processor.connect(audioCtx.destination); // Required for ScriptProcessor to fire

      alwaysListeningRef.current = true;
      setAlwaysListening(true);
      setListenStatus(`Listening for "${template.label}"…`);
    } catch (err) {
      setListenStatus(`Mic error: ${err instanceof Error ? err.message : String(err)}`);
      stopListening();
    }
  }, [stopListening]);

  // handleWakeWordDetected is now inlined into startListening (seamless capture)

  // Auto-start always-on listening when a trained template is loaded
  const autoStartedRef = useRef(false);
  useEffect(() => {
    if (wwTemplate && wwTemplate.mfccs.length >= 3 && !alwaysListeningRef.current && !autoStartedRef.current) {
      autoStartedRef.current = true;
      void startListening(wwTemplate);
    }
  }, [wwTemplate, startListening]);

  // Clean up listening on unmount
  useEffect(() => {
    return () => {
      alwaysListeningRef.current = false;
      if (listenStreamRef.current) {
        listenStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (listenCtxRef.current) {
        void listenCtxRef.current.close().catch(() => {});
      }
    };
  }, []);

  const connectedBot = botStatus?.current?.bot ?? null;
  const connected = Boolean(botStatus?.current?.connected);
  const availableBots = botStatus?.available?.bots ?? [];
  const needsBaseUrl =
    aiConfig.provider === "ollama" || aiConfig.provider === "custom";
  const needsApiKey = aiConfig.provider !== "ollama";

  return (
    <>
      <div className="page-shell">
        <section className="card section-scroll">
          <div className="section-header">
            <h2 className="section-title">Bot</h2>
          </div>

          <div className="stack-lg">
            {/* ── Attached Bot ─────────────────────────────── */}
            <div className="panel stack-md">
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <h3 style={{ margin: 0 }}>Attached Bot</h3>
                <span
                  style={{
                    fontSize: "0.75rem",
                    padding: "2px 10px",
                    borderRadius: 999,
                    background: connected
                      ? "color-mix(in srgb, var(--green) 15%, transparent)"
                      : "color-mix(in srgb, var(--danger) 15%, transparent)",
                    color: connected ? "var(--green)" : "var(--danger)",
                    border: `1px solid ${
                      connected ? "var(--green)" : "var(--danger)"
                    }`,
                    fontWeight: 600,
                  }}
                >
                  {connected ? "Connected" : "Disconnected"}
                </span>
              </div>

              {connectedBot ? (
                <div style={{ color: "var(--fg)", fontSize: "0.9rem" }}>
                  <span style={{ fontWeight: 600 }}>
                    {connectedBot.displayName}
                  </span>
                  <span style={{ color: "var(--fg-muted)", marginLeft: 6 }}>
                    @{connectedBot.username}
                  </span>
                </div>
              ) : (
                <div style={{ color: "var(--fg-muted)", fontSize: "0.85rem" }}>
                  No bot connected
                </div>
              )}

              {botNotice ? (
                <div className="notice notice-success">{botNotice}</div>
              ) : null}
              {botError ? (
                <div className="notice notice-error">{botError}</div>
              ) : null}

              {!botLoading && availableBots.length > 0 ? (
                <div className="stack-sm">
                  <select
                    value={selectedBotId}
                    onChange={(e) => setSelectedBotId(e.target.value)}
                    disabled={botWorking}
                    style={{ width: "100%" }}
                  >
                    <option value="">Select a bot</option>
                    {availableBots.map((bot) => (
                      <option key={bot.id} value={bot.id}>
                        {bot.displayName} (@{bot.username})
                      </option>
                    ))}
                  </select>
                  <div className="actions-row">
                    <button
                      disabled={botWorking || !selectedBotId}
                      onClick={() => void attachBot()}
                    >
                      {botWorking ? "Attaching…" : "Attach Bot"}
                    </button>
                    <button disabled={botWorking} onClick={() => void loadBot()}>
                      Refresh
                    </button>
                  </div>
                </div>
              ) : !botLoading ? (
                <div style={{ color: "var(--fg-muted)", fontSize: "0.85rem" }}>
                  No bots available.{" "}
                  <a href="/settings" style={{ color: "var(--blue)" }}>
                    Configure a bot in Settings.
                  </a>
                </div>
              ) : (
                <div className="loading-state">Loading…</div>
              )}
            </div>

            {/* ── AI Settings ────────────────────────────────── */}
            {!aiLoading && (
              <div className="panel stack-md">
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <h3 style={{ margin: 0 }}>AI Settings</h3>
                  <div
                    role="switch"
                    aria-checked={aiConfig.enabled}
                    tabIndex={0}
                    onClick={() => setAiConfig(prev => ({ ...prev, enabled: !prev.enabled }))}
                    onKeyDown={e => { if (e.key === " " || e.key === "Enter") setAiConfig(prev => ({ ...prev, enabled: !prev.enabled })); }}
                    style={{ width: 40, height: 22, borderRadius: 999, background: aiConfig.enabled ? "var(--green)" : "var(--border)", position: "relative", cursor: "pointer", transition: "background 0.2s" }}
                  >
                    <div style={{ position: "absolute", top: 3, left: aiConfig.enabled ? 21 : 3, width: 16, height: 16, borderRadius: "50%", background: "#fff", transition: "left 0.2s", pointerEvents: "none" }} />
                  </div>
                </div>
                {aiConfig.enabled && (
                  <div className="stack-md">
                    {aiNotice && <div className="notice notice-success">{aiNotice}</div>}
                    {aiError && <div className="notice notice-error">{aiError}</div>}
                    <div className="field-grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
                      <div className="field">
                        <label className="field-label">Provider</label>
                        <select
                          value={aiConfig.provider}
                          onChange={(e) => handleProviderChange(e.target.value as AiProvider)}
                          style={{ width: "100%" }}
                        >
                          {Object.entries(PROVIDER_LABELS).map(([key, label]) => (
                            <option key={key} value={key}>{label}</option>
                          ))}
                        </select>
                      </div>
                      <div className="field">
                        <label className="field-label">Model</label>
                        <input
                          type="text"
                          value={aiConfig.model}
                          onChange={(e) => setAiConfig(prev => ({ ...prev, model: e.target.value }))}
                          placeholder={PROVIDER_DEFAULT_MODELS[aiConfig.provider]}
                          style={{ width: "100%" }}
                        />
                      </div>
                    </div>
                    {needsApiKey && (
                      <div className="field">
                        <label className="field-label">API Key</label>
                        <input
                          type="password"
                          value={aiConfig.apiKey}
                          onChange={(e) => setAiConfig(prev => ({ ...prev, apiKey: e.target.value }))}
                          placeholder="••••••••••••••••••••••••••••••••"
                          style={{ width: "100%" }}
                        />
                      </div>
                    )}
                    {needsBaseUrl && (
                      <div className="field">
                        <label className="field-label">Base URL</label>
                        <input
                          type="text"
                          value={aiConfig.baseUrl ?? ""}
                          onChange={(e) => setAiConfig(prev => ({ ...prev, baseUrl: e.target.value }))}
                          placeholder={PROVIDER_DEFAULT_URLS[aiConfig.provider]}
                          style={{ width: "100%" }}
                        />
                      </div>
                    )}
                    <div className="actions-row">
                      <button disabled={aiSaving} onClick={() => void handleSaveAiConfig(false)}>
                        {aiSaving ? "Saving…" : "Save AI Settings"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Wake Word Panel (moved outside bot select) */}
            {!aiLoading && aiConfig.enabled ? (
              <div className="panel stack-md wake-panel">
                <div className="stack-md" style={{ marginTop: 8 }}>
                  <div
                    style={{
                      fontSize: "0.95rem",
                      fontWeight: 700,
                      color: "var(--gold)",
                      letterSpacing: "0.02em",
                    }}
                  >
                    AI Wake Word Features
                  </div>
                </div>
                <div className="wake-panel__header">
                  <div className="wake-panel__title-group">
                    <span className="wake-panel__icon" aria-hidden="true">
                      WW
                    </span>
                    <h3 style={{ margin: 0 }}>Wake Word</h3>
                  </div>
                  <label
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      cursor: "pointer",
                      userSelect: "none",
                    }}
                  >
                    <span style={{ fontSize: "0.85rem", color: "var(--fg-muted)" }}>
                      {aiConfig.wakeWordEnabled ? "Enabled" : "Disabled"}
                    </span>
                    <div
                      role="switch"
                      aria-checked={Boolean(aiConfig.wakeWordEnabled)}
                      tabIndex={0}
                      onClick={() =>
                        setAiConfig((prev) => ({
                          ...prev,
                          wakeWordEnabled: !prev.wakeWordEnabled,
                          aiActionRoutingEnabled: !prev.wakeWordEnabled,
                          aiToolsEnabled: !prev.wakeWordEnabled,
                        }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === " " || e.key === "Enter") {
                          setAiConfig((prev) => ({
                            ...prev,
                            wakeWordEnabled: !prev.wakeWordEnabled,
                            aiActionRoutingEnabled: !prev.wakeWordEnabled,
                            aiToolsEnabled: !prev.wakeWordEnabled,
                          }));
                        }
                      }}
                      style={{
                        width: 40,
                        height: 22,
                        borderRadius: 999,
                        background: aiConfig.wakeWordEnabled
                          ? "var(--green)"
                          : "var(--border)",
                        position: "relative",
                        cursor: "pointer",
                        transition: "background 0.2s",
                      }}
                    >
                      <div
                        style={{
                          position: "absolute",
                          top: 3,
                          left: aiConfig.wakeWordEnabled ? 21 : 3,
                          width: 16,
                          height: 16,
                          borderRadius: "50%",
                          background: "#fff",
                          transition: "left 0.2s",
                          pointerEvents: "none",
                        }}
                      />
                    </div>
                  </label>
                </div>
                <div className="helper-text" style={{ marginTop: "0.25rem" }}>
                  Respond directly from chat when message contains any wake word.
                </div>
                {wakeWordNotice && <div className="notice notice-success">{wakeWordNotice}</div>}
                {wakeWordError && <div className="notice notice-error">{wakeWordError}</div>}
                {aiConfig.wakeWordEnabled && (
                  <>
                    {/* Wake Word Settings */}
                    <div
                      className="field-grid"
                      style={{ gridTemplateColumns: "1fr 1fr", gap: 24 }}
                    >
                      <div>
                        <label className="field-label">Chat Wake Words</label>
                        <input
                          type="text"
                          value={chatWakeWordsInput}
                          onChange={(e) => {
                            setChatWakeWordsInput(e.target.value)
                            setAiConfig(prev => ({
                              ...prev,
                              wakeWords: e.target.value.split(",").map(w => w.trim()).filter(Boolean),
                            }))
                          }}
                          placeholder="tala, talathyst"
                          style={{ width: "100%", boxSizing: "border-box" }}
                        />
                        <label className="field-label" style={{ marginTop: 8 }}>
                          Reply Prefix (optional)
                        </label>
                        <input
                          type="text"
                          value={aiConfig.wakeReplyPrefix ?? ""}
                          onChange={(e) =>
                            setAiConfig((prev: AiConfig) => {
                              const next = { ...prev };
                              if (e.target.value.trim())
                                next.wakeReplyPrefix = e.target.value;
                              else delete next.wakeReplyPrefix;
                              return next;
                            })
                          }
                          placeholder="@%event.username%"
                          style={{ width: "100%", boxSizing: "border-box" }}
                        />
                      </div>
                      <div>
                        <label className="field-label">
                          Voice Wake Word (broadcaster mic)
                        </label>
                        <input
                          type="text"
                          value={voiceWakeLabel}
                          onChange={(e) => setVoiceWakeLabel(e.target.value)}
                          placeholder="Hey Tala"
                          style={{ width: "100%", boxSizing: "border-box" }}
                        />
                        <div className="helper-text" style={{ marginTop: 4, marginBottom: 8 }}>
                          Record yourself saying this 3 times to train audio detection.
                        </div>

                        {/* Training samples */}
                        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                          {[0, 1, 2].map((i) => (
                            <div key={i} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "0.85rem" }}>
                              <span style={{ width: 20, textAlign: "center", color: wwSamples[i] ? "var(--green)" : "var(--fg-muted)" }}>
                                {wwSamples[i] ? "✓" : "○"}
                              </span>
                              <span style={{ color: wwSamples[i] ? "var(--fg)" : "var(--fg-muted)" }}>
                                Sample {i + 1}
                              </span>
                              {wwSamples[i] && wwSamples[i]!.blobUrl && (
                                <button
                                  className="button-secondary"
                                  style={{ padding: "2px 8px", fontSize: "0.75rem" }}
                                  onClick={() => {
                                    const audio = new Audio(wwSamples[i]!.blobUrl);
                                    void audio.play();
                                  }}
                                >
                                  ▶ Play
                                </button>
                              )}
                            </div>
                          ))}
                        </div>

                        <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10 }}>
                          <button
                            className="button-secondary"
                            disabled={wwRecording || wwTesting || wwSamples.length >= 3}
                            onClick={() => void recordWakeWordSample()}
                          >
                            {wwRecording ? "Recording…" : `Record Sample ${wwSamples.length + 1}`}
                          </button>
                          <button
                            className="button-secondary"
                            disabled={wwRecording || wwTesting || !wwTemplate}
                            onClick={() => void testWakeWord()}
                          >
                            {wwTesting ? "Listening…" : "Test"}
                          </button>
                          <button
                            className="button-secondary"
                            disabled={wwRecording || wwTesting || (wwSamples.length === 0 && !wwTemplate)}
                            onClick={() => void clearWakeWordTraining()}
                          >
                            Clear
                          </button>
                        </div>

                        {/* Always-on listening toggle */}
                        {wwTemplate && (
                          <div style={{ marginTop: 12 }}>
                            <button
                              style={{
                                background: alwaysListening ? "var(--danger)" : "var(--green)",
                                color: "#fff",
                                border: "none",
                                padding: "8px 16px",
                                borderRadius: 6,
                                fontWeight: 600,
                                cursor: "pointer",
                                fontSize: "0.85rem",
                              }}
                              onClick={() => {
                                if (alwaysListening) {
                                  stopListening();
                                } else {
                                  void startListening(wwTemplate);
                                }
                              }}
                            >
                              {alwaysListening ? "⏹ Stop Listening" : "🎙 Start Always-On Listening"}
                            </button>
                            {listenStatus && (
                              <div style={{
                                marginTop: 6,
                                fontSize: "0.85rem",
                                color: listenStatus.startsWith("✅") ? "var(--green)" : listenStatus.startsWith("🎤") ? "var(--gold)" : "var(--fg-muted)",
                              }}>
                                {listenStatus}
                              </div>
                            )}
                          </div>
                        )}

                        {wwStatus && (
                          <div className="helper-text" style={{ marginTop: 8 }}>
                            {wwStatus}
                          </div>
                        )}
                      </div>
                    </div>
                    <details style={{ marginTop: 16 }}>
                      <summary style={{ fontWeight: 600, cursor: "pointer" }}>
                        Timing & Limits
                      </summary>
                      <div
                        className="field-grid"
                        style={{
                          gridTemplateColumns:
                            "repeat(auto-fit, minmax(180px, 1fr))",
                          gap: 12,
                          marginTop: 8,
                        }}
                      >
                        <div className="field">
                          <label className="field-label">
                            Context window (seconds)
                          </label>
                          <input
                            type="number"
                            min={1}
                            value={aiConfig.wakeContextWindowSec ?? 120}
                            onChange={(e) => {
                              const value = parseInt(e.target.value, 10);
                              setAiConfig((prev: AiConfig) => {
                                const next = { ...prev };
                                if (Number.isFinite(value) && value > 0)
                                  next.wakeContextWindowSec = value;
                                else delete next.wakeContextWindowSec;
                                return next;
                              });
                            }}
                          />
                        </div>
                        <div className="field">
                          <label className="field-label">
                            Max context messages
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={50}
                            value={aiConfig.wakeMaxContextMessages ?? 10}
                            onChange={(e) => {
                              const value = parseInt(e.target.value, 10);
                              setAiConfig((prev: AiConfig) => {
                                const next = { ...prev };
                                if (Number.isFinite(value) && value > 0)
                                  next.wakeMaxContextMessages = value;
                                else delete next.wakeMaxContextMessages;
                                return next;
                              });
                            }}
                          />
                        </div>
                        <div className="field">
                          <label className="field-label">
                            Wake cooldown (seconds)
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={aiConfig.wakeCooldownSec ?? 8}
                            onChange={(e) => {
                              const value = parseInt(e.target.value, 10);
                              setAiConfig((prev: AiConfig) => {
                                const next = { ...prev };
                                if (Number.isFinite(value) && value >= 0)
                                  next.wakeCooldownSec = value;
                                else delete next.wakeCooldownSec;
                                return next;
                              });
                            }}
                          />
                        </div>
                        <div className="field">
                          <label className="field-label">
                            Response size (characters)
                          </label>
                          <input
                            type="number"
                            min={80}
                            max={500}
                            value={aiConfig.wakeResponseMaxChars ?? 280}
                            onChange={(e) => {
                              const value = parseInt(e.target.value, 10);
                              setAiConfig((prev: AiConfig) => {
                                const next = { ...prev };
                                if (
                                  Number.isFinite(value) &&
                                  value >= 80 &&
                                  value <= 500
                                )
                                  next.wakeResponseMaxChars = value;
                                else delete next.wakeResponseMaxChars;
                                return next;
                              });
                            }}
                          />
                        </div>
                      </div>
                    </details>
                    <div className="actions-row" style={{ marginTop: 16 }}>
                      <button
                        disabled={aiSaving}
                        onClick={() => void handleSaveAiConfig(true)}
                      >
                        {aiSaving ? "Saving…" : "Save Wake Word Config"}
                      </button>
                    </div>
                    {/* Persona Mode (unchanged) */}
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                      }}
                    >
                      <label
                        style={{
                          fontSize: "0.9rem",
                          color: "var(--fg)",
                          fontWeight: 700,
                        }}
                      >
                        Broadcaster Persona Mode
                      </label>
                      <input
                        type="checkbox"
                        checked={Boolean(
                          aiConfig.wakeBroadcasterPersonaEnabled ?? true,
                        )}
                        onChange={(e) =>
                          setAiConfig((prev) => ({
                            ...prev,
                            wakeBroadcasterPersonaEnabled: e.target.checked,
                          }))
                        }
                      />
                    </div>
                    <div className="helper-text">
                      When enabled, AI uses a different tone for broadcaster vs
                      viewer messages.
                    </div>

                    {Boolean(aiConfig.wakeBroadcasterPersonaEnabled ?? true) ? (
                      <div
                        className="field-grid"
                        style={{
                          gridTemplateColumns:
                            "repeat(auto-fit, minmax(260px, 1fr))",
                        }}
                      >
                        <div className="field">
                          <label className="field-label">
                            Broadcaster Tone Override (optional)
                          </label>
                          <textarea
                            rows={2}
                            value={aiConfig.wakeBroadcasterInstruction ?? ""}
                            onChange={(e) =>
                              setAiConfig((prev: AiConfig) => {
                                const next = { ...prev };
                                if (e.target.value.trim())
                                  next.wakeBroadcasterInstruction =
                                    e.target.value;
                                else delete next.wakeBroadcasterInstruction;
                                return next;
                              })
                            }
                            placeholder="Concise, tactical co-host tone"
                            style={{
                              width: "100%",
                              boxSizing: "border-box",
                              resize: "vertical",
                            }}
                          />
                        </div>
                        <div className="field">
                          <label className="field-label">
                            Viewer Tone Override (optional)
                          </label>
                          <textarea
                            rows={2}
                            value={aiConfig.wakeViewerInstruction ?? ""}
                            onChange={(e) =>
                              setAiConfig((prev: AiConfig) => {
                                const next = { ...prev };
                                if (e.target.value.trim())
                                  next.wakeViewerInstruction = e.target.value;
                                else delete next.wakeViewerInstruction;
                                return next;
                              })
                            }
                            placeholder="Warm, playful, community-first tone"
                            style={{
                              width: "100%",
                              boxSizing: "border-box",
                              resize: "vertical",
                            }}
                          />
                        </div>
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            ) : null}
          </div>
        </section>
      </div>
    </>
  );
}
