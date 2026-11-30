// whisper-worker.ts
// Serialised queue for whisper-cli GPU transcription.
// Whisper.cpp has no persistent-process mode, but the GPU Vulkan pipeline cache
// is written to disk after the first run, so every call *after the first* is fast
// (effectively just GPU inference time, ~100-300ms for a 3-4s chunk on RX 9070 XT).
import { spawn } from "child_process";
import * as os from "os";
import * as path from "path";
import * as fs from "fs";
import { writeFile, unlink, readFile } from "fs/promises";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function firstExistingPath(candidates: string[]): string {
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return candidates[0] ?? "";
}

const whisperCliCandidates = [
  process.env.WHISPER_CLI_PATH,
  // Runtime from tsx in apps/agent/src
  path.resolve(__dirname, "../../bin/whisper.cpp/build/bin/whisper-cli"),
  // Runtime from dist/apps/agent/src in monorepo
  path.resolve(__dirname, "../../../bin/whisper.cpp/build/bin/whisper-cli"),
  // Runtime from agent-bundle/dist/apps/agent/src in packaged app
  path.resolve(__dirname, "../../../../bin/whisper.cpp/build/bin/whisper-cli"),
  // Last-resort cwd-based fallbacks
  path.resolve(process.cwd(), "bin/whisper.cpp/build/bin/whisper-cli"),
  path.resolve(process.cwd(), "../bin/whisper.cpp/build/bin/whisper-cli"),
  path.resolve(process.cwd(), "../../bin/whisper.cpp/build/bin/whisper-cli")
].filter((value): value is string => Boolean(value));

const whisperModelCandidates = [
  process.env.WHISPER_MODEL_PATH,
  path.resolve(__dirname, "../../bin/whisper.cpp/models/ggml-base.en.bin"),
  path.resolve(__dirname, "../../../bin/whisper.cpp/models/ggml-base.en.bin"),
  path.resolve(__dirname, "../../../../bin/whisper.cpp/models/ggml-base.en.bin"),
  path.resolve(process.cwd(), "bin/whisper.cpp/models/ggml-base.en.bin"),
  path.resolve(process.cwd(), "../bin/whisper.cpp/models/ggml-base.en.bin"),
  path.resolve(process.cwd(), "../../bin/whisper.cpp/models/ggml-base.en.bin")
].filter((value): value is string => Boolean(value));

const WHISPER_CLI = firstExistingPath(whisperCliCandidates);
const WHISPER_MODEL = firstExistingPath(whisperModelCandidates);

export function isWhisperAvailable(): boolean {
  return fs.existsSync(WHISPER_CLI) && fs.existsSync(WHISPER_MODEL);
}

// ─── Serialised job queue ────────────────────────────────────────────────────
// We run one inference at a time to avoid competing for GPU memory.
// Jobs are Promise-chained so callers simply await the returned Promise.

let tail: Promise<void> = Promise.resolve();

function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const result = tail.then(job);
  // Keep the chain alive even if a job fails
  tail = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

// ─── Core transcription ──────────────────────────────────────────────────────

function runWhisperCli(audioPath: string, outBase: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(WHISPER_CLI)) {
      return reject(new Error(`whisper-cli not found at ${WHISPER_CLI}`));
    }
    if (!fs.existsSync(WHISPER_MODEL)) {
      return reject(new Error(`whisper model not found at ${WHISPER_MODEL}`));
    }

    // -otxt  → write plain-text transcript to <outBase>.txt
    // -of    → set output base name (without extension)
    // -nt    → no timestamps in output
    // -l en  → force English (avoids language detection overhead on GPU)
    const args = ["-m", WHISPER_MODEL, "-f", audioPath, "-nt", "-l", "en", "-otxt", "-of", outBase];

    const proc = spawn(WHISPER_CLI, args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        // Bundled whisper.cpp shared libs live next to the binary; without this,
        // packaged builds fail with "libwhisper.so.1: cannot open shared object".
        LD_LIBRARY_PATH: `${path.dirname(WHISPER_CLI)}${process.env.LD_LIBRARY_PATH ? path.delimiter + process.env.LD_LIBRARY_PATH : ""}`
      }
    });

    proc.on("close", (code) => {
      if (code === 0) resolve();
      else {
        const stderr = "";
        reject(new Error(`whisper-cli exited ${code}: ${stderr}`));
      }
    });

    proc.stderr?.on("data", () => {
      // suppress progress noise; errors are visible via close code
    });

    proc.on("error", (err) => reject(new Error(`Failed to start whisper-cli: ${err.message}`)));
  });
}

export async function transcribeAudioFile(audioPath: string): Promise<string> {
  return enqueue(async () => {
    const outBase = path.join(os.tmpdir(), `whisper_${Date.now()}_${process.pid}`);
    const outTxt = outBase + ".txt";
    try {
      await runWhisperCli(audioPath, outBase);
      const text = await readFile(outTxt, "utf8");
      return text.trim();
    } finally {
      await unlink(outTxt).catch(() => undefined);
    }
  });
}

/** Warm up: load the model onto the GPU and compile Vulkan pipelines.
 *  Call once at startup — subsequent inferences will be fast. */
export async function warmupWhisperWorker(): Promise<void> {
  if (!isWhisperAvailable()) return;

  // Run with an empty WAV (44-byte header, 0 audio samples) so
  // whisper-cli loads the model + compiles shaders without doing real work.
  const silencePath = path.join(os.tmpdir(), "whisper_warmup_silence.wav");

  // Minimal valid 16-bit mono 16kHz WAV with 0 audio samples
  const wav = Buffer.alloc(44);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36, 4);        // ChunkSize = 36 + dataSize (0)
  wav.write("WAVE", 8);
  wav.write("fmt ", 12);
  wav.writeUInt32LE(16, 16);       // Subchunk1Size
  wav.writeUInt16LE(1, 20);        // PCM
  wav.writeUInt16LE(1, 22);        // 1 channel
  wav.writeUInt32LE(16000, 24);    // 16kHz
  wav.writeUInt32LE(32000, 28);    // ByteRate = 16000 * 1 * 2
  wav.writeUInt16LE(2, 32);        // BlockAlign
  wav.writeUInt16LE(16, 34);       // BitsPerSample
  wav.write("data", 36);
  wav.writeUInt32LE(0, 40);        // Subchunk2Size = 0

  try {
    await writeFile(silencePath, wav);
    await transcribeAudioFile(silencePath);
  } catch {
    // Warmup failure is non-fatal; real transcriptions will still work
  } finally {
    await unlink(silencePath).catch(() => undefined);
  }
}
