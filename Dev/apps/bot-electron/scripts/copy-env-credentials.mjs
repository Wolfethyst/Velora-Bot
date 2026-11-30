#!/usr/bin/env node
/**
 * Copies the agent's dev .env (containing Velora OAuth credentials) into the
 * agent-bundle so packaged builds can offer one-click "Sign in with Velora".
 *
 * The source .env is gitignored; this runs at package time only, so the
 * credentials ship inside the AppImage but never enter version control.
 *
 * Run: node scripts/copy-env-credentials.mjs
 */
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BOT_ROOT = path.resolve(__dirname, "..");
const SOURCE_ENV = path.resolve(BOT_ROOT, "../agent/.env");
const DEST_DIR = path.resolve(BOT_ROOT, "agent-bundle", "dist", "apps", "agent");
const DEST_ENV = path.join(DEST_DIR, ".env");

if (!existsSync(SOURCE_ENV)) {
  console.warn("! No agent .env found — packaged build will require manual OAuth configuration.");
  process.exit(0);
}

mkdirSync(DEST_DIR, { recursive: true });
copyFileSync(SOURCE_ENV, DEST_ENV);
console.log("✓ OAuth credentials staged into agent-bundle (dist/apps/agent/.env)");
