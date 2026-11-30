import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadEnv } from "dotenv";
import { z } from "zod";

const currentFilePath = fileURLToPath(import.meta.url);
const agentDir = resolve(dirname(currentFilePath), "..");
const envCandidatePaths = [
  // Load actual .env first (with override to ensure real values are used)
  resolve(agentDir, ".env"),
  resolve(process.cwd(), ".env"),
  // Fall back to .env.example only if no real .env exists
  resolve(agentDir, ".env.example"),
  resolve(process.cwd(), ".env.example")
];

for (const path of envCandidatePaths) {
  if (existsSync(path)) {
    loadEnv({ path });
  }
}

// In packaged desktop builds, Electron injects an explicit runtime DB URL.
// Always honor it after dotenv processing so bundled .env files cannot override it.
if (process.env.VELORA_RUNTIME_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.VELORA_RUNTIME_DATABASE_URL;
}

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "file:./dev.db";
}

const schema = z.object({
  PORT: z.coerce.number().default(4317),
  DATABASE_URL: z.string().default("file:./dev.db"),
  VELORA_CLIENT_ID: z.string().default(""),
  VELORA_CLIENT_SECRET: z.string().default(""),
  VELORA_REDIRECT_URI: z.string().url().default("http://127.0.0.1:4317/auth/callback"),
  VELORA_OAUTH_AUTHORIZE_URL: z
    .string()
    .url()
    .default("https://velora.tv/oauth/authorize"),
  VELORA_OAUTH_TOKEN_URL: z.string().url().default("https://api.velora.tv/api/developer/oauth/token"),
  VELORA_OAUTH_REVOKE_URL: z.string().url().default("https://api.velora.tv/api/developer/oauth/revoke"),
  VELORA_POST_AUTH_REDIRECT_URL: z.string().url().default("http://localhost:3000/settings"),
  VELORA_OAUTH_SCOPES: z
    .string()
    .default(
      "user:read user:write stream:read stream:write stream:key chat:read chat:write chat:moderate channel:read followers:read subscriptions:read emotes:read webhooks:manage bot:manage bot:connect bot:write bot:commands"
    ),
  VELORA_CHAT_SEND_STRATEGY: z
    .enum(["oauth-first", "streamerbot-first", "oauth-only", "streamerbot-only"])
    .default("streamerbot-only"),
  VELORA_ENFORCE_BOT_SENDER: z.coerce.boolean().default(false),
  VELORA_NATIVE_CHAT_INTAKE_ENABLED: z.coerce.boolean().default(true),
  VELORA_NATIVE_CHAT_INTAKE_INTERVAL_MS: z.coerce.number().int().min(250).max(30000).default(350),
  VELORA_NATIVE_CHAT_INTAKE_MAX_MESSAGES: z.coerce.number().int().min(5).max(100).default(30),
  ENABLE_CSHARP_ACTIONS: z.coerce.boolean().default(true),
  CSHARP_TIMEOUT_MS: z.coerce.number().int().positive().default(8000),
  CSHARP_RUNNER: z.enum(["dotnet-script", "csi"]).optional()
});

export const config = schema.parse(process.env);
