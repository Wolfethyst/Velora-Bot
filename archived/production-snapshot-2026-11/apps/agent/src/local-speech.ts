// Vosk integration for offline speech-to-text
// Uses a persistent Python worker process to avoid reloading the model per request.
import { spawn, type ChildProcess } from "child_process";
import * as readline from "readline";
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const VOSK_SCRIPT = process.env.VOSK_SCRIPT_PATH || path.resolve(__dirname, "../../../scripts/vosk-transcribe.py");
const VOSK_WORKER = process.env.VOSK_WORKER_PATH || path.resolve(__dirname, "../../../scripts/vosk-worker.py");
const PYTHON_DEPS = process.env.VOSK_PYTHON_DEPS || path.resolve(__dirname, "../../../bin/vosk-python-deps");

/** Resolve the best available Vosk model directory. Prefers small model (fast), falls back to large. */
function resolveModelDir(): string {
  const small = process.env.VOSK_SMALL_MODEL_DIR || path.resolve(__dirname, "../../../bin/vosk-model-small");
  if (fs.existsSync(small)) return small;
  const large = process.env.VOSK_MODEL_DIR || path.resolve(__dirname, "../../../bin/vosk-model");
  if (fs.existsSync(large)) return large;
  return small; // Return small path for error messages even if missing
}

const MODEL_DIR = resolveModelDir();

export function isVoskAvailable(): boolean {
  return fs.existsSync(MODEL_DIR) && fs.existsSync(VOSK_SCRIPT);
}

export function ensureVoskModel(): void {
  if (!fs.existsSync(MODEL_DIR)) {
    throw new Error(
      `Vosk model not found at ${MODEL_DIR}. Download a model from https://alphacephei.com/vosk/models and extract to bin/vosk-model.`,
    );
  }
}

// ─── Persistent Vosk worker ───────────────────────────────────────────────

let worker: ChildProcess | null = null;
let workerReady = false;
let workerRL: readline.Interface | null = null;
type PendingReq = { resolve: (text: string) => void; reject: (err: Error) => void };
const pendingQueue: PendingReq[] = [];

function getWorkerScript(): string {
  // Prefer the persistent worker; fall back to single-shot script
  if (fs.existsSync(VOSK_WORKER)) return VOSK_WORKER;
  return VOSK_SCRIPT;
}

function ensureWorker(): Promise<void> {
  if (worker && workerReady) return Promise.resolve();
  if (worker) {
    // Worker is starting but not ready yet — wait for it
    return new Promise((resolve, reject) => {
      const check = setInterval(() => {
        if (workerReady) { clearInterval(check); resolve(); }
        if (!worker) { clearInterval(check); reject(new Error("Vosk worker died during startup")); }
      }, 100);
    });
  }

  ensureVoskModel();
  const script = getWorkerScript();

  // If no persistent worker script, fall back to single-shot mode
  if (script === VOSK_SCRIPT) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const pythonPath = [PYTHON_DEPS, process.env.PYTHONPATH].filter(Boolean).join(":");
    const proc = spawn("python3", [script, MODEL_DIR], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, PYTHONPATH: pythonPath },
    });

    worker = proc;

    const rl = readline.createInterface({ input: proc.stdout! });
    workerRL = rl;

    // First line should be {"ready": true}
    rl.once("line", (firstLine) => {
      try {
        const msg = JSON.parse(firstLine) as { ready?: boolean; error?: string };
        if (msg.error) {
          worker = null;
          workerReady = false;
          reject(new Error(msg.error));
          return;
        }
      } catch { /* ignore parse errors on ready line */ }

      workerReady = true;

      // Handle subsequent lines (responses to transcription requests)
      rl.on("line", (line) => {
        const pending = pendingQueue.shift();
        if (!pending) return;
        try {
          const msg = JSON.parse(line) as { text?: string; error?: string };
          if (msg.error) pending.reject(new Error(msg.error));
          else pending.resolve(msg.text ?? "");
        } catch {
          pending.resolve(line.trim());
        }
      });

      resolve();
    });

    proc.stderr!.on("data", () => { /* suppress stderr noise */ });

    proc.on("close", () => {
      worker = null;
      workerReady = false;
      workerRL = null;
      // Reject any pending requests
      while (pendingQueue.length > 0) {
        pendingQueue.shift()!.reject(new Error("Vosk worker exited"));
      }
    });

    proc.on("error", (err) => {
      worker = null;
      workerReady = false;
      reject(new Error(`Failed to start Vosk worker: ${err.message}`));
    });
  });
}

function workerTranscribe(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!worker || !worker.stdin) {
      reject(new Error("Vosk worker not running"));
      return;
    }
    pendingQueue.push({ resolve, reject });
    worker.stdin.write(filePath + "\n");
  });
}

// ─── Public API ───────────────────────────────────────────────────────────

export async function recognizeSpeechFromFile(filePath: string): Promise<string> {
  ensureVoskModel();

  // Try persistent worker first
  const script = getWorkerScript();
  if (script !== VOSK_SCRIPT) {
    await ensureWorker();
    if (workerReady && worker) {
      return workerTranscribe(filePath);
    }
  }

  // Fallback: single-shot subprocess (slow but always works)
  return new Promise((resolve, reject) => {
    const pythonPath = [PYTHON_DEPS, process.env.PYTHONPATH].filter(Boolean).join(":");
    const args = [VOSK_SCRIPT, filePath, MODEL_DIR];
    const proc = spawn("python3", args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, PYTHONPATH: pythonPath },
    });
    let stdout = "";
    let stderr = "";

    proc.stdout.on("data", (data) => {
      stdout += data.toString();
    });
    proc.stderr.on("data", (data) => {
      stderr += data.toString();
    });

    proc.on("close", (code) => {
      if (code === 0) {
        try {
          const result = JSON.parse(stdout.trim()) as { text?: string };
          resolve(result.text ?? "");
        } catch {
          resolve(stdout.trim());
        }
      } else {
        let errorMsg = "Vosk transcription failed";
        try {
          const parsed = JSON.parse(stderr.trim()) as { error?: string };
          if (parsed.error) errorMsg = parsed.error;
        } catch {
          if (stderr.trim()) errorMsg = stderr.trim();
        }
        reject(new Error(errorMsg));
      }
    });

    proc.on("error", (err) => {
      reject(new Error(`Failed to spawn Vosk process: ${err.message}`));
    });
  });
}

/** Shut down the persistent worker (call on agent shutdown). */
export function shutdownVoskWorker(): void {
  if (worker) {
    worker.stdin?.end();
    worker.kill();
    worker = null;
    workerReady = false;
  }
}

/** Pre-start the persistent Vosk worker so it's ready when the first command arrives. */
export function warmupVoskWorker(): void {
  const script = getWorkerScript();
  if (script === VOSK_SCRIPT) return; // No persistent worker available
  ensureWorker().catch(() => { /* warmup failure is non-fatal */ });
}