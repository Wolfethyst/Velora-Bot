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
  // Workspace root/bin/llama.cpp
  path.resolve(BOT_ROOT, "../../../../bin/llama.cpp"),
  // Dev/bin/llama.cpp (fallback)
  path.resolve(BOT_ROOT, "../../../bin/llama.cpp")
];

const sourceRoot = sourceCandidates.find((candidate) => existsSync(candidate));
if (!sourceRoot) {
  failOrWarn("! Llama assets not found. Build aborted so packaged app does not ship without local AI runtime.");
}

const sourceBinDir = path.join(sourceRoot, "build", "bin");
const sourceModelDir = path.join(sourceRoot, "models");
const sourceServer = path.join(sourceBinDir, "llama-server");
const sourceModel = path.join(sourceModelDir, "qwen2.5-1.5b-instruct-q4_k_m.gguf");

if (!existsSync(sourceServer) || !existsSync(sourceModel)) {
  failOrWarn("! Llama assets incomplete (missing llama-server or qwen2.5 model). Build aborted so packaged app does not ship with broken local AI runtime.");
}

const destRoot = path.join(BOT_ROOT, "agent-bundle", "bin", "llama.cpp");
const destBinDir = path.join(destRoot, "build", "bin");
const destModelDir = path.join(destRoot, "models");

mkdirSync(destBinDir, { recursive: true });
mkdirSync(destModelDir, { recursive: true });

// Copy the entire bin + models folders so dependent runtime files are preserved.
cpSync(sourceBinDir, destBinDir, { recursive: true });
cpSync(sourceModelDir, destModelDir, { recursive: true });

console.log(`✓ Llama assets copied from ${sourceRoot} to ${destRoot}`);
