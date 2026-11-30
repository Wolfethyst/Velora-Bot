#!/usr/bin/env node

import { cpSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BOT_ROOT = path.resolve(__dirname, "..");
const allowMissingRuntimeAssets = process.env.VELORA_ALLOW_MISSING_RUNTIME_ASSETS === "1";

function failOrWarn(message) {
  if (allowMissingRuntimeAssets) {
    console.warn(message);
    process.exit(0);
  }
  console.error(message);
  process.exit(1);
}

const sourceCandidates = [
  // Workspace root/bin/whisper.cpp
  path.resolve(BOT_ROOT, "../../../../bin/whisper.cpp"),
  // Dev/bin/whisper.cpp (fallback)
  path.resolve(BOT_ROOT, "../../../bin/whisper.cpp")
];

const sourceRoot = sourceCandidates.find((candidate) => existsSync(candidate));
if (!sourceRoot) {
  failOrWarn("! Whisper assets not found. Build aborted so packaged app does not ship without voice transcription runtime.");
}

const sourceBinDir = path.join(sourceRoot, "build", "bin");
const sourceModelDir = path.join(sourceRoot, "models");
const sourceCli = path.join(sourceBinDir, "whisper-cli");
const sourceModel = path.join(sourceModelDir, "ggml-base.en.bin");

if (!existsSync(sourceCli) || !existsSync(sourceModel)) {
  failOrWarn("! Whisper assets incomplete (missing whisper-cli or ggml-base.en.bin). Build aborted so packaged app does not ship with broken voice transcription runtime.");
}

const destRoot = path.join(BOT_ROOT, "agent-bundle", "bin", "whisper.cpp");
const destBinDir = path.join(destRoot, "build", "bin");
const destModelDir = path.join(destRoot, "models");

mkdirSync(destBinDir, { recursive: true });
mkdirSync(destModelDir, { recursive: true });

// Copy the entire bin + models folders so dependent runtime files are preserved.
cpSync(sourceBinDir, destBinDir, { recursive: true });
cpSync(sourceModelDir, destModelDir, { recursive: true });

console.log(`✓ Whisper assets copied from ${sourceRoot} to ${destRoot}`);
