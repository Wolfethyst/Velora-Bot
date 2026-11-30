/**
 * Piper TTS sidecar server.
 *
 * Wraps the bundled piper binary in a minimal HTTP server that exposes:
 *   GET  /health  → JSON status
 *   POST /tts     → accepts {"text":"..."} returns audio/wav
 *
 * Runs entirely inside the Electron main process (Node.js) on 127.0.0.1:7861.
 */

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { app } from "electron";

let piperHttpServer: http.Server | null = null;
let piperServerPort = 7861;
let piperStartError: string | null = null;

const DEFAULT_VOICE_ID = "en_US-lessac-high";
const LEGACY_SPEAKER_ALIAS: Record<string, string> = {
  default: DEFAULT_VOICE_ID,
  ryan: "en_US-libritts-high",
  vivian: "en_US-amy-medium",
  aiden: "en_US-arctic-medium",
  serena: "en_US-amy-medium",
  dylan: "en_US-libritts-high",
  eric: "en_US-arctic-medium"
};

function getPiperResourcesDir(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, "piper");
  }
  // In dev, resources/piper/ lives two levels up from dist-electron/
  return path.join(__dirname, "..", "..", "resources", "piper");
}

export function getPiperBinaryPath(): string {
  const resourcesDir = getPiperResourcesDir();
  const binaryName = process.platform === "win32" ? "piper.exe" : "piper";
  const platformDir = process.platform === "win32" ? "win" : "linux";
  return path.join(resourcesDir, platformDir, binaryName);
}

function getBuiltInVoicesDir(): string {
  const resourcesDir = getPiperResourcesDir();
  return path.join(resourcesDir, "voices");
}

function getUserVoicesDir(): string {
  const dir = path.join(app.getPath("userData"), "piper-voices");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getPiperVoiceModelPath(voiceId?: string): string {
  const trimmed = String(voiceId || "").trim();
  const normalized = trimmed.length > 0 ? (LEGACY_SPEAKER_ALIAS[trimmed] || trimmed) : DEFAULT_VOICE_ID;

  const userCandidate = path.join(getUserVoicesDir(), `${normalized}.onnx`);
  if (fs.existsSync(userCandidate)) {
    return userCandidate;
  }

  const builtInCandidate = path.join(getBuiltInVoicesDir(), `${normalized}.onnx`);
  if (fs.existsSync(builtInCandidate)) {
    return builtInCandidate;
  }

  const userDefault = path.join(getUserVoicesDir(), `${DEFAULT_VOICE_ID}.onnx`);
  if (fs.existsSync(userDefault)) {
    return userDefault;
  }

  return path.join(getBuiltInVoicesDir(), `${DEFAULT_VOICE_ID}.onnx`);
}

function listVoiceIdsInDir(voicesDir: string): string[] {
  if (!fs.existsSync(voicesDir)) {
    return [];
  }
  return fs.readdirSync(voicesDir).filter((name) => name.endsWith(".onnx")).map((name) => name.replace(/\.onnx$/i, ""));
}

export function listInstalledVoiceIds(): string[] {
  const ids = new Set<string>([...listVoiceIdsInDir(getBuiltInVoicesDir()), ...listVoiceIdsInDir(getUserVoicesDir())]);
  return Array.from(ids).sort((a, b) => a.localeCompare(b));
}

export function importPiperVoiceModel(sourceModelPath: string): { ok: boolean; voiceId?: string; warning?: string; error?: string } {
  const source = sourceModelPath.trim();
  if (!source || !source.toLowerCase().endsWith(".onnx") || !fs.existsSync(source)) {
    return { ok: false, error: "Select a valid .onnx Piper model file." };
  }

  const baseName = path.basename(source, ".onnx");
  const safeVoiceId = baseName.replace(/[^a-zA-Z0-9._-]/g, "_");
  if (!safeVoiceId) {
    return { ok: false, error: "Voice filename is invalid." };
  }

  const targetDir = getUserVoicesDir();
  const targetModel = path.join(targetDir, `${safeVoiceId}.onnx`);
  const sourceConfig = `${source}.json`;
  const targetConfig = `${targetModel}.json`;

  fs.copyFileSync(source, targetModel);

  if (fs.existsSync(sourceConfig)) {
    fs.copyFileSync(sourceConfig, targetConfig);
    return { ok: true, voiceId: safeVoiceId };
  }

  return {
    ok: true,
    voiceId: safeVoiceId,
    warning: "Model imported, but no matching .onnx.json config was found. Use a Piper model that includes both files for best compatibility."
  };
}

function synthesizeToFile(text: string, outputPath: string, speaker?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const binary = getPiperBinaryPath();
    const modelPath = getPiperVoiceModelPath(speaker);

    if (!fs.existsSync(binary)) {
      reject(new Error(`Piper binary not found: ${binary}`));
      return;
    }

    if (!fs.existsSync(modelPath)) {
      reject(new Error(`Voice model not found: ${modelPath}`));
      return;
    }

    const configPath = modelPath + ".json";
    const args = ["--model", modelPath];
    if (fs.existsSync(configPath)) {
      args.push("--config", configPath);
    }
    args.push("--output_file", outputPath);

    const child = spawn(binary, args, {
      stdio: ["pipe", "ignore", "ignore"]
    });

    child.stdin.write(text, "utf8");
    child.stdin.end();

    child.on("error", (err) => reject(new Error(`Piper spawn error: ${err.message}`)));
    child.on("exit", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`Piper exited with code ${code}`));
      }
    });
  });
}

function handleTtsRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
  let body = "";
  req.on("data", (chunk: Buffer) => {
    body += chunk.toString("utf8");
  });
  req.on("end", () => {
    void (async () => {
      try {
        let parsed: { text?: unknown; speaker?: unknown };
        try {
          parsed = JSON.parse(body) as { text?: unknown; speaker?: unknown };
        } catch {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Invalid JSON body" }));
          return;
        }

        const text = String(parsed.text ?? "").trim();
        const speaker = String(parsed.speaker ?? "").trim();
        if (!text) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "text is required" }));
          return;
        }

        const tmpFile = path.join(os.tmpdir(), `velora-piper-${Date.now()}-${Math.random().toString(36).slice(2)}.wav`);

        try {
          await synthesizeToFile(text, tmpFile, speaker);
          const wavData = fs.readFileSync(tmpFile);
          res.writeHead(200, {
            "Content-Type": "audio/wav",
            "Content-Length": String(wavData.length)
          });
          res.end(wavData);
        } finally {
          try {
            fs.unlinkSync(tmpFile);
          } catch {
            // best effort cleanup
          }
        }
      } catch (err) {
        if (!res.headersSent) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
        }
      }
    })();
  });
}

export function startPiperServer(port = 7861): Promise<void> {
  return new Promise((resolve, reject) => {
    if (piperHttpServer?.listening) {
      resolve();
      return;
    }

    piperServerPort = port;
    piperStartError = null;

    const server = http.createServer((req, res) => {
      res.setHeader("Access-Control-Allow-Origin", "http://127.0.0.1:4317");

      if (req.method === "GET" && req.url === "/health") {
        const binary = getPiperBinaryPath();
        const model = getPiperVoiceModelPath();
        const installedVoices = listInstalledVoiceIds();
        const ready = fs.existsSync(binary) && fs.existsSync(model);
        res.writeHead(ready ? 200 : 503, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: ready,
            engine: "piper",
            model: path.basename(model, ".onnx"),
            availableVoices: installedVoices,
            ...(ready ? {} : { error: "Piper binary or voice model not found. Run prepare:piper." })
          })
        );
        return;
      }

      if (req.method === "POST" && req.url === "/tts") {
        handleTtsRequest(req, res);
        return;
      }

      res.writeHead(404);
      res.end();
    });

    server.on("error", (err) => {
      piperStartError = err.message;
      reject(err);
    });

    server.listen(port, "127.0.0.1", () => {
      piperHttpServer = server;
      resolve();
    });
  });
}

export function stopPiperServer(): Promise<void> {
  return new Promise((resolve) => {
    if (!piperHttpServer) {
      resolve();
      return;
    }
    piperHttpServer.close(() => {
      piperHttpServer = null;
      resolve();
    });
  });
}

export function getPiperServerHealth(): { running: boolean; port: number; error?: string } {
  return {
    running: Boolean(piperHttpServer?.listening),
    port: piperServerPort,
    ...(piperStartError ? { error: piperStartError } : {})
  };
}
