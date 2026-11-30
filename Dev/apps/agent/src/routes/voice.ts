import type { FastifyInstance } from "fastify";
import type { VeloraEvent } from "@velora/shared";
import { spawn } from "node:child_process";
import { readFile, writeFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import os from "os";

export type RegisterVoiceRoutesDeps = {
  processIncomingEvent: (event: VeloraEvent, sampleSource: "intake" | "test", rawPayload: unknown) => Promise<unknown>;
};

type TranscribeFlowOptions = {
  expectCommandOnly: boolean;
  expectWakeOnly: boolean;
};

type AudioLevelStats = {
  rms: number;
  peak: number;
  sampleCount: number;
};

function analyzeWavLevels(buffer: Buffer): AudioLevelStats | null {
  if (buffer.length < 44) {
    return null;
  }
  if (buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WAVE") {
    return null;
  }

  let dataOffset = -1;
  let dataSize = 0;
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.toString("ascii", offset, offset + 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);
    const chunkDataOffset = offset + 8;
    if (chunkId === "data") {
      dataOffset = chunkDataOffset;
      dataSize = chunkSize;
      break;
    }
    offset = chunkDataOffset + chunkSize + (chunkSize % 2);
  }

  if (dataOffset < 0 || dataSize <= 0 || dataOffset + dataSize > buffer.length) {
    return null;
  }

  const sampleBytes = dataSize - (dataSize % 2);
  const sampleCount = sampleBytes / 2;
  if (sampleCount <= 0) {
    return null;
  }

  let sumSq = 0;
  let peak = 0;
  for (let i = 0; i < sampleBytes; i += 2) {
    const value = buffer.readInt16LE(dataOffset + i) / 32768;
    const abs = Math.abs(value);
    if (abs > peak) {
      peak = abs;
    }
    sumSq += value * value;
  }

  const rms = Math.sqrt(sumSq / sampleCount);
  return { rms, peak, sampleCount };
}

/** Detect wake word in transcript and extract the command that follows.
 *  Example: "Hey Tala, ban that user" with wakeWord "Hey Tala" → returns "ban that user" */
function normalizeWakeToken(token: string): string {
  return token
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .replace(/h$/g, "")
    .replace(/(.)\1+/g, "$1");
}

function toWakeTokens(value: string): string[] {
  return String(value || "")
    .toLowerCase()
    .split(/\s+/g)
    .map(normalizeWakeToken)
    .filter(Boolean);
}

function detectWakeAndCommand(
  transcript: string,
  wakeWordName: string,
  aliases: string[] = []
): { wakeDetected: boolean; command: string | null } {
  if (!transcript) return { wakeDetected: false, command: null };

  const transcriptTokens: Array<{ norm: string; end: number }> = [];
  const tokenRegex = /[a-z0-9']+/gi;
  let match: RegExpExecArray | null = null;
  while ((match = tokenRegex.exec(transcript)) !== null) {
    const raw = match[0] ?? "";
    const norm = normalizeWakeToken(raw);
    if (!norm) continue;
    transcriptTokens.push({ norm, end: tokenRegex.lastIndex });
  }

  if (transcriptTokens.length === 0) return { wakeDetected: false, command: null };

  const wakeCandidates = Array.from(
    new Set([wakeWordName, ...aliases].map((value) => String(value || "").trim()).filter(Boolean))
  );

  const wakeTokenSets = wakeCandidates
    .map(toWakeTokens)
    .filter((tokens) => tokens.length > 0)
    .sort((a, b) => b.length - a.length);

  if (wakeTokenSets.length === 0) return { wakeDetected: false, command: null };

  const optionalLeadWords = new Set(["hey", "hi", "yo"]);
  const candidateStartIndexes = [0, optionalLeadWords.has(transcriptTokens[0]?.norm ?? "") ? 1 : -1].filter((idx) => idx >= 0);

  for (const startIdx of candidateStartIndexes) {
    for (const wakeTokens of wakeTokenSets) {
      let matches = true;
      for (let i = 0; i < wakeTokens.length; i += 1) {
        if ((transcriptTokens[startIdx + i]?.norm ?? "") !== wakeTokens[i]) {
          matches = false;
          break;
        }
      }
      if (!matches) continue;

      const wakeEndIdx = startIdx + wakeTokens.length - 1;
      const cutAt = transcriptTokens[wakeEndIdx]?.end ?? 0;
      const command = transcript.slice(cutAt).replace(/^[\s,.:;!?-]+/, "").trim();
      return { wakeDetected: true, command: command || null };
    }
  }

  return { wakeDetected: false, command: null };
}

export function registerVoiceRoutes(app: FastifyInstance, deps: RegisterVoiceRoutesDeps): void {
  const processTranscriptionFlow = async (
    tempPath: string,
    options: TranscribeFlowOptions
  ): Promise<Record<string, unknown>> => {
    const { expectCommandOnly, expectWakeOnly } = options;
    const aiConfig = await (await import("../velora/store.js")).readAiConfig();
    const noiseGateRms = typeof aiConfig.voiceNoiseGateRms === "number"
      ? Math.max(0.002, Math.min(0.08, aiConfig.voiceNoiseGateRms))
      : 0.012;
    const recordingBuffer = await readFile(tempPath);
    const levels = analyzeWavLevels(recordingBuffer);
    if (levels && levels.sampleCount > 0 && levels.rms < noiseGateRms) {
      app.log.info({ levels, noiseGateRms }, "Voice capture ignored by noise gate");
      return { ok: true, text: "", wakeWordDetected: false, reason: "input_below_noise_gate" };
    }

    const text = await (await import("../whisper-worker.js")).transcribeAudioFile(tempPath);

    // Check if voice command mode is enabled and wake word is configured
    if (aiConfig.wakeVoiceEnabled) {
      if (expectCommandOnly) {
        const commandOnly = String(text || "").trim();
        if (commandOnly) {
          const voiceEvent: VeloraEvent = {
            type: "voice.command",
            payload: {
              message: commandOnly,
              username: "broadcaster",
              userId: "broadcaster",
              displayName: "Broadcaster",
              rawInput: text
            }
          };

          void deps.processIncomingEvent(voiceEvent, "intake", { transcript: text, command: commandOnly, mode: "command_only" })
            .then(() => {
              app.log.info({ transcript: text, command: commandOnly }, "Voice command-only follow-up dispatched");
            })
            .catch((err) => {
              app.log.error(err, "Failed to process command-only voice event");
            });

          return { ok: true, text, command: commandOnly, wakeWordDetected: true, reason: "command_only" };
        }

        app.log.info({ transcript: text }, "Voice command-only follow-up had no command text");
        return { ok: true, text, wakeWordDetected: true, reason: "command_only_empty" };
      }

      const wakeTemplate = await (await import("../velora/store.js")).readWakeWordTemplates();
      const configuredAliases = [
        typeof aiConfig.wakeVoiceName === "string" ? aiConfig.wakeVoiceName : "",
        typeof wakeTemplate?.label === "string" ? wakeTemplate.label : "",
        ...(Array.isArray((aiConfig as any).voiceWakeWords) ? (aiConfig as any).voiceWakeWords : []),
        ...(Array.isArray((aiConfig as any).wakeWords) ? (aiConfig as any).wakeWords : [])
      ]
        .map((value) => String(value || "").trim())
        .filter(Boolean);

      const primaryWakeName = configuredAliases[0] ?? "";
      if (!primaryWakeName) {
        app.log.info({ transcript: text }, "Voice transcription skipped: no wake word configured");
        return { ok: true, text, wakeWordDetected: false, reason: "no_wake_word_configured" };
      }

      const wakeDetection = detectWakeAndCommand(text, primaryWakeName, configuredAliases);
      if (expectWakeOnly) {
        if (wakeDetection.wakeDetected) {
          app.log.info({ transcript: text }, "Voice wake-only pass detected wake word");
          return { ok: true, text, wakeWordDetected: true, reason: "wake_only_detected" };
        }
        return { ok: true, text: "", wakeWordDetected: false, reason: "wake_word_not_detected" };
      }

      if (wakeDetection.wakeDetected && wakeDetection.command) {
        const command = wakeDetection.command;
        // Wake word detected, create voice.command event
        const voiceEvent: VeloraEvent = {
          type: "voice.command",
          payload: {
            message: command,
            username: "broadcaster",
            userId: "broadcaster",
            displayName: "Broadcaster",
            rawInput: text
          }
        };

        void deps.processIncomingEvent(voiceEvent, "intake", { transcript: text, command })
          .then(() => {
            app.log.info({ transcript: text, command }, "Voice wake command detected and dispatched");
          })
          .catch((err) => {
            app.log.error(err, "Failed to process voice command event");
          });

        // Return both the full transcript and detected command
        return { ok: true, text, command, wakeWordDetected: true };
      }

      if (wakeDetection.wakeDetected && !wakeDetection.command) {
        app.log.info({ transcript: text }, "Voice wake word detected; awaiting follow-up command");
        return { ok: true, text, wakeWordDetected: true, reason: "wake_detected_no_command" };
      }
    }

    app.log.info({ transcript: text }, "Voice transcription complete (no wake command)");
    return { ok: true, text, wakeWordDetected: false, reason: "wake_word_not_detected" };
  };

  app.get("/wake-word-templates", async (_request, reply) => {
    const template = await (await import("../velora/store.js")).readWakeWordTemplates();
    return reply.send({ ok: true, template });
  });

  app.post("/wake-word-templates", async (request, reply) => {
    const body = request.body as any;
    const label = typeof body?.label === "string" ? body.label.trim() : "";
    const sampleCountRaw = typeof body?.sampleCount === "number" ? body.sampleCount : Number(body?.sampleCount ?? 0);
    const sampleCount = Number.isFinite(sampleCountRaw) ? Math.max(0, Math.round(sampleCountRaw)) : 0;
    const hasMfccs = Array.isArray(body?.mfccs);
    const mfccs = hasMfccs ? (body.mfccs as number[][][]) : undefined;
    const threshold = typeof body?.threshold === "number"
      ? body.threshold
      : hasMfccs
        ? 0.35
        : undefined;

    const resolvedSampleCount = sampleCount > 0
      ? sampleCount
      : Array.isArray(mfccs)
        ? mfccs.length
        : 0;

    if (!label || resolvedSampleCount <= 0) {
      return reply.status(400).send({ ok: false, error: "Invalid template data" });
    }

    const hasMeanTemplate = Array.isArray(body?.meanTemplate);
    const template = {
      label: label.slice(0, 100),
      sampleCount: resolvedSampleCount,
      ...(Array.isArray(mfccs) ? { mfccs } : {}),
      ...(hasMeanTemplate ? { meanTemplate: body.meanTemplate as number[][] } : {}),
      ...(threshold !== undefined ? { threshold } : {}),
      createdAt: body.createdAt ?? new Date().toISOString()
    };
    await (await import("../velora/store.js")).writeWakeWordTemplates(template);
    return reply.send({ ok: true, template });
  });

  app.delete("/wake-word-templates", async (_request, reply) => {
    await (await import("../velora/store.js")).deleteWakeWordTemplates();
    return reply.send({ ok: true });
  });

  app.post("/vosk-transcribe", async (request, reply) => {
    const parts = request.parts();
    let audioBuffer: Buffer | null = null;

    for await (const part of parts) {
      if (part.type === "file" && part.fieldname === "audio") {
        audioBuffer = await part.toBuffer();
      }
    }

    if (!audioBuffer) {
      return reply.status(400).send({ ok: false, error: "No audio file uploaded" });
    }
    const tempPath = join(os.tmpdir(), `whisper_${Date.now()}.wav`);
    let result;
    try {
      await writeFile(tempPath, audioBuffer);
      result = await (await import("../whisper-worker.js")).transcribeAudioFile(tempPath);
    } catch (err) {
      app.log.error(err, "Whisper transcription failed");
      return reply.status(500).send({ ok: false, error: err instanceof Error ? err.message : String(err) });
    } finally {
      await unlink(tempPath).catch((err) => app.log.error(err, "Failed to clean up whisper temp file"));
    }
    return reply.send({ ok: true, text: result });
  });

  app.post("/voice/transcribe", async (request, reply) => {
    const body = request.body as Record<string, unknown> | undefined;
    const durationSec = Math.max(1, Math.min(15, Number(body?.durationSec ?? 4) || 4));
    const expectCommandOnly = Boolean(body?.expectCommandOnly);
    const expectWakeOnly = Boolean(body?.expectWakeOnly);

    const tempPath = join(os.tmpdir(), `voice_rec_${Date.now()}.wav`);
    try {
      const recordingAttempts: Array<{ cmd: string; args: string[] }> = [
        {
          cmd: "arecord",
          args: ["-f", "S16_LE", "-r", "16000", "-c", "1", "-d", String(durationSec), tempPath]
        },
        {
          cmd: "pw-record",
          args: ["--rate", "16000", "--channels", "1", "--format", "s16", "--duration", String(durationSec), tempPath]
        }
      ];

      let recordError: string | null = null;
      for (const attempt of recordingAttempts) {
        try {
          await new Promise<void>((resolve, reject) => {
            const rec = spawn(attempt.cmd, attempt.args, { stdio: "ignore" });
            rec.on("close", (code) => code === 0 ? resolve() : reject(new Error(`${attempt.cmd} exited ${code}`)));
            rec.on("error", reject);
          });
          recordError = null;
          break;
        } catch (err) {
          recordError = err instanceof Error ? err.message : String(err);
        }
      }

      if (recordError) {
        throw new Error(`No supported recorder available (tried arecord, pw-record): ${recordError}`);
      }

      const result = await processTranscriptionFlow(tempPath, { expectCommandOnly, expectWakeOnly });
      return reply.send(result);
    } catch (err) {
      app.log.error(err, "Voice transcribe failed");
      return reply.status(500).send({ ok: false, error: err instanceof Error ? err.message : String(err) });
    } finally {
      await unlink(tempPath).catch(() => {});
    }
  });

  app.post("/voice/transcribe-upload", async (request, reply) => {
    const parts = request.parts();
    let audioBuffer: Buffer | null = null;
    let expectCommandOnly = false;
    let expectWakeOnly = false;

    for await (const part of parts) {
      if (part.type === "file" && part.fieldname === "audio") {
        audioBuffer = await part.toBuffer();
      } else if (part.type === "field") {
        if (part.fieldname === "expectCommandOnly") {
          expectCommandOnly = String(part.value ?? "").toLowerCase() === "true";
        }
        if (part.fieldname === "expectWakeOnly") {
          expectWakeOnly = String(part.value ?? "").toLowerCase() === "true";
        }
      }
    }

    if (!audioBuffer) {
      return reply.status(400).send({ ok: false, error: "No audio file uploaded" });
    }

    const tempPath = join(os.tmpdir(), `voice_upload_${Date.now()}.wav`);
    try {
      await writeFile(tempPath, audioBuffer);
      const result = await processTranscriptionFlow(tempPath, { expectCommandOnly, expectWakeOnly });
      return reply.send(result);
    } catch (err) {
      app.log.error(err, "Voice upload transcribe failed");
      return reply.status(500).send({ ok: false, error: err instanceof Error ? err.message : String(err) });
    } finally {
      await unlink(tempPath).catch(() => {});
    }
  });
}
