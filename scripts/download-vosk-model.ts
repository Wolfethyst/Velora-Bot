/**
 * Download a small Vosk model for offline speech recognition.
 * Run: npx tsx scripts/download-vosk-model.ts
 *
 * Default model: vosk-model-small-en-us-0.15 (~40 MB)
 * Override with VOSK_MODEL_URL env var.
 */

import { existsSync, mkdirSync } from "fs";
import { join, resolve } from "path";
import { execSync } from "child_process";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = join(__filename, "..");

const MODEL_URL =
  process.env.VOSK_MODEL_URL ??
  "https://alphacephei.com/vosk/models/vosk-model-small-en-us-0.15.zip";

const MODEL_DIR = resolve(__dirname, "..", "bin", "vosk-model");

if (existsSync(MODEL_DIR)) {
  console.log(`Vosk model already exists at ${MODEL_DIR} — skipping download.`);
  process.exit(0);
}

const zipPath = resolve(__dirname, "..", "bin", "vosk-model.zip");

console.log(`Downloading Vosk model from ${MODEL_URL} ...`);
mkdirSync(resolve(__dirname, "..", "bin"), { recursive: true });

try {
  execSync(`curl -fSL -o "${zipPath}" "${MODEL_URL}"`, { stdio: "inherit" });
  console.log("Extracting model...");
  execSync(`unzip -q -o "${zipPath}" -d "${resolve(__dirname, "..", "bin")}"`, {
    stdio: "inherit",
  });

  // The zip usually extracts to a named folder; rename it to vosk-model
  const fs = require("fs") as typeof import("fs");
  const binDir = resolve(__dirname, "..", "bin");
  const extracted = fs.readdirSync(binDir).find(
    (d: string) => d.startsWith("vosk-model-") && !d.endsWith(".zip"),
  );
  if (extracted && !existsSync(MODEL_DIR)) {
    fs.renameSync(join(binDir, extracted), MODEL_DIR);
  }
  fs.unlinkSync(zipPath);
  console.log(`Vosk model installed to ${MODEL_DIR}`);
} catch (err) {
  console.error("Failed to download Vosk model:", err);
  console.error(
    "You can manually download a model from https://alphacephei.com/vosk/models",
  );
  console.error(`Extract it to: ${MODEL_DIR}`);
  process.exit(1);
}
