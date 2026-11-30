// llama-server.ts
// Manages a local llama-server (llama.cpp) process for offline LLM inference.
// Provides an OpenAI-compatible /v1/chat/completions endpoint on a local port.
import { spawn, type ChildProcess } from "child_process";
import * as path from "path";
import * as fs from "fs";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const LLAMA_SERVER =
  process.env.LLAMA_SERVER_PATH ||
  path.resolve(__dirname, "../../../bin/llama.cpp/build/bin/llama-server");

const LLAMA_MODEL =
  process.env.LLAMA_MODEL_PATH ||
  path.resolve(__dirname, "../../../bin/llama.cpp/models/qwen2.5-1.5b-instruct-q4_k_m.gguf");

const LLAMA_PORT = Number(process.env.LLAMA_PORT) || 8787;

export const LOCAL_LLM_BASE_URL = `http://127.0.0.1:${LLAMA_PORT}/v1`;
export const LOCAL_LLM_MODEL = "local";

let serverProcess: ChildProcess | null = null;
let serverReady = false;
let startingPromise: Promise<void> | null = null;

export function isLocalLlmAvailable(): boolean {
  return fs.existsSync(LLAMA_SERVER) && fs.existsSync(LLAMA_MODEL);
}

export function isLocalLlmRunning(): boolean {
  return serverReady && serverProcess !== null && serverProcess.exitCode === null;
}

async function waitForHealth(timeoutMs = 30000): Promise<void> {
  const start = Date.now();
  const url = `http://127.0.0.1:${LLAMA_PORT}/health`;
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        const data = (await res.json()) as { status?: string };
        if (data.status === "ok") return;
      }
    } catch {
      // not ready yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("llama-server did not become healthy within timeout");
}

export async function startLocalLlm(): Promise<void> {
  if (isLocalLlmRunning()) return;
  if (startingPromise) return startingPromise;

  if (!isLocalLlmAvailable()) {
    throw new Error(
      `Local LLM not available. Ensure llama-server exists at ${LLAMA_SERVER} and model at ${LLAMA_MODEL}`
    );
  }

  // Check if an external llama-server is already running on the port
  try {
    const res = await fetch(`http://127.0.0.1:${LLAMA_PORT}/health`);
    if (res.ok) {
      const data = (await res.json()) as { status?: string };
      if (data.status === "ok") {
        serverReady = true;
        return; // Already running externally
      }
    }
  } catch {
    // Not running — proceed to spawn
  }

  startingPromise = (async () => {
    const args = [
      "-m", LLAMA_MODEL,
      "--port", String(LLAMA_PORT),
      "-ngl", "99",       // offload all layers to GPU
      "-c", "2048",       // 2K context — enough for tool dispatch + short conversations
      "--threads", "4",
      "--log-disable",
    ];

    const proc = spawn(LLAMA_SERVER, args, {
      stdio: ["ignore", "pipe", "pipe"],
    });

    serverProcess = proc;

    proc.on("close", (code) => {
      serverReady = false;
      serverProcess = null;
      startingPromise = null;
      if (code && code !== 0) {
        console.error(`[local-llm] llama-server exited with code ${code}`);
      }
    });

    proc.on("error", (err) => {
      serverReady = false;
      serverProcess = null;
      startingPromise = null;
      console.error(`[local-llm] Failed to start llama-server: ${err.message}`);
    });

    // Suppress stdout/stderr noise
    proc.stdout?.resume();
    proc.stderr?.resume();

    await waitForHealth();
    serverReady = true;
  })();

  try {
    await startingPromise;
  } finally {
    startingPromise = null;
  }
}

export function stopLocalLlm(): void {
  if (serverProcess && serverProcess.exitCode === null) {
    serverProcess.kill("SIGTERM");
  }
  serverProcess = null;
  serverReady = false;
  startingPromise = null;
}
