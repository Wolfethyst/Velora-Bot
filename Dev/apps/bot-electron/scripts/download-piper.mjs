#!/usr/bin/env node
/**
 * Downloads the Piper TTS binary and a small bundle of Piper voice models into
 * resources/piper/ so electron-builder can include them as extraResources.
 *
 * Run: node scripts/download-piper.mjs
 *
 * Skips files that are already present so re-runs are fast.
 */

import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PIPER_DIR = path.join(ROOT, "resources", "piper");

// Piper release tag — update when a newer release is available
const PIPER_VERSION = "2023.11.14-2";
const LINUX_URL = `https://github.com/rhasspy/piper/releases/download/${PIPER_VERSION}/piper_linux_x86_64.tar.gz`;
const WIN_URL = `https://github.com/rhasspy/piper/releases/download/${PIPER_VERSION}/piper_windows_amd64.zip`;

// Hugging Face: rhasspy/piper-voices
const VOICE_MODELS = [
  {
    id: "en_US-lessac-high",
    base: "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/high"
  },
  {
    id: "en_US-libritts-high",
    base: "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/libritts/high"
  },
  {
    id: "en_US-amy-medium",
    base: "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/amy/medium"
  },
  {
    id: "en_US-arctic-medium",
    base: "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/arctic/medium"
  }
];

// ─── helpers ─────────────────────────────────────────────────────────────────

function run(file, args) {
  console.log(`  > ${file} ${args.join(" ")}`);
  execFileSync(file, args, { stdio: "inherit" });
}

function download(url, dest) {
  run("curl", ["-fL", "--progress-bar", "-o", dest, url]);
}

function ensureDir(...segments) {
  const dir = path.join(...segments);
  mkdirSync(dir, { recursive: true });
  return dir;
}

// ─── Linux piper binary ───────────────────────────────────────────────────────

const linuxDir = ensureDir(PIPER_DIR, "linux");
const linuxBinary = path.join(linuxDir, "piper");
const linuxHasRuntimeLibs = existsSync(linuxDir) && readdirSync(linuxDir).some((name) => name.startsWith("libonnxruntime") && name.endsWith(".so"));

if (existsSync(linuxBinary) && linuxHasRuntimeLibs) {
  console.log("✓ Linux piper runtime already present");
} else {
  console.log("\n→ Downloading Linux piper runtime…");
  const tmpTar = path.join(linuxDir, "_piper-linux.tar.gz");
  download(LINUX_URL, tmpTar);
  // The tarball contains piper/ with binary + shared libraries. We need all of it.
  run("tar", ["-xzf", tmpTar, "-C", linuxDir, "--strip-components=1"]);
  chmodSync(linuxBinary, 0o755);
  rmSync(tmpTar, { force: true });
  console.log("✓ Linux piper runtime ready");
}

// ─── Windows piper binary (+ required DLLs for onnxruntime) ──────────────────

const winDir = ensureDir(PIPER_DIR, "win");
const winBinary = path.join(winDir, "piper.exe");

if (existsSync(winBinary)) {
  console.log("✓ Windows piper binary already present");
} else {
  console.log("\n→ Downloading Windows piper binary…");
  const tmpZip = path.join(winDir, "_piper-win.zip");
  const tmpExtract = path.join(winDir, "_extract");
  download(WIN_URL, tmpZip);
  rmSync(tmpExtract, { recursive: true, force: true });
  mkdirSync(tmpExtract, { recursive: true });
  run("unzip", ["-q", tmpZip, "-d", tmpExtract]);
  // Copy exe and all DLLs that piper.exe needs at runtime
  cpSync(path.join(tmpExtract, "piper", "piper.exe"), path.join(winDir, "piper.exe"));
  for (const name of readdirSync(path.join(tmpExtract, "piper"))) {
    if (name.toLowerCase().endsWith(".dll")) {
      cpSync(path.join(tmpExtract, "piper", name), path.join(winDir, name));
    }
  }
  rmSync(tmpExtract, { recursive: true, force: true });
  rmSync(tmpZip, { force: true });
  console.log("✓ Windows piper binary ready");
}

// ─── Voice models ────────────────────────────────────────────────────────────

const voicesDir = ensureDir(PIPER_DIR, "voices");
for (const voice of VOICE_MODELS) {
  const modelFile = `${voice.id}.onnx`;
  const configFile = `${voice.id}.onnx.json`;
  const modelPath = path.join(voicesDir, modelFile);
  const configPath = path.join(voicesDir, configFile);

  if (existsSync(modelPath) && existsSync(configPath)) {
    console.log(`✓ Voice already present: ${voice.id}`);
    continue;
  }

  console.log(`\n→ Downloading voice: ${voice.id}`);
  try {
    if (!existsSync(modelPath)) {
      download(`${voice.base}/${modelFile}`, modelPath);
    }
    if (!existsSync(configPath)) {
      download(`${voice.base}/${configFile}`, configPath);
    }
    console.log(`✓ Voice ready: ${voice.id}`);
  } catch (err) {
    console.warn(`! Skipping unavailable voice ${voice.id}: ${err instanceof Error ? err.message : String(err)}`);
    try {
      rmSync(modelPath, { force: true });
      rmSync(configPath, { force: true });
    } catch {
      // best effort cleanup
    }
  }
}

console.log("\n✅ Piper resources are ready in resources/piper/");
