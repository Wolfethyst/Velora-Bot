#!/usr/bin/env node

import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BOT_ROOT = path.resolve(__dirname, "..");

const requiredPaths = [
  ["agent-bundle", "dist", "apps", "agent", "src", "index.js"],
  ["agent-bundle", "prisma", "schema.prisma"],
  ["agent-bundle", "node_modules", "fastify", "package.json"],
  ["agent-bundle", "node_modules", "obs-websocket-js", "package.json"],
  ["agent-bundle", "node_modules", "@msgpack", "msgpack", "package.json"],
  ["agent-bundle", "bin", "whisper.cpp", "build", "bin", "whisper-cli"],
  ["agent-bundle", "bin", "whisper.cpp", "models", "ggml-base.en.bin"],
  ["agent-bundle", "bin", "llama.cpp", "build", "bin", "llama-server"],
  ["agent-bundle", "bin", "llama.cpp", "models", "qwen2.5-1.5b-instruct-q4_k_m.gguf"],
  ["resources", "piper", "linux", "piper"],
  ["resources", "piper", "win", "piper.exe"],
  ["resources", "piper", "voices", "en_US-lessac-high.onnx"],
  ["resources", "piper", "voices", "en_US-lessac-high.onnx.json"]
];

const missing = [];
for (const parts of requiredPaths) {
  const absolutePath = path.join(BOT_ROOT, ...parts);
  if (!existsSync(absolutePath)) {
    missing.push(parts.join("/"));
  }
}

const voicesDir = path.join(BOT_ROOT, "resources", "piper", "voices");
const voiceModels = existsSync(voicesDir)
  ? readdirSync(voicesDir).filter((name) => name.endsWith(".onnx"))
  : [];

if (voiceModels.length === 0) {
  missing.push("resources/piper/voices/*.onnx (at least one built-in voice model)");
}

if (missing.length > 0) {
  console.error("\n[verify-runtime-assets] Missing required runtime assets for portable release:");
  for (const item of missing) {
    console.error(`  - ${item}`);
  }
  console.error("\nBuild aborted to avoid shipping a broken AppImage/EXE.");
  console.error("If you intentionally want to skip AI runtimes for local testing, set VELORA_ALLOW_MISSING_RUNTIME_ASSETS=1 when running prepare scripts.");
  process.exit(1);
}

console.log("✓ Runtime asset verification passed (portable package prerequisites are present)");
