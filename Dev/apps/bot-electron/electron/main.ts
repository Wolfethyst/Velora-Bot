import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fork, spawn, type ChildProcess } from "node:child_process";
import { startPiperServer, stopPiperServer, getPiperServerHealth, getPiperBinaryPath, getPiperVoiceModelPath, importPiperVoiceModel, listInstalledVoiceIds } from "./piper-server";
import {
  app,
  BrowserWindow,
  Menu,
  desktopCapturer,
  dialog,
  ipcMain,
  screen,
  shell,
  session,
  type DesktopCapturerSource,
  type OpenDialogOptions,
  type SaveDialogOptions
} from "electron";

const isDev = !app.isPackaged;
const isLinuxWayland = process.platform === "linux" && Boolean(process.env.WAYLAND_DISPLAY);
let botWindow: BrowserWindow | null = null;
let agentProcess: ChildProcess | null = null;
let agentStartError: string | null = null;
let preferredCaptureSourceId: string | null = null;
let isShuttingDown = false;
let overlayWindow: BrowserWindow | null = null;
let packagedUiServer: http.Server | null = null;

function ensureLegacyUserDataPath(): void {
  const appDataDir = app.getPath("appData");
  const currentUserDataDir = app.getPath("userData");
  const legacyUserDataDir = path.join(appDataDir, "velora-desktop-electron");

  if (currentUserDataDir === legacyUserDataDir) {
    return;
  }

  try {
    if (!fs.existsSync(legacyUserDataDir) && fs.existsSync(currentUserDataDir)) {
      fs.cpSync(currentUserDataDir, legacyUserDataDir, { recursive: true });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    bootLog(`Failed to copy userData to legacy path: ${message}`);
  }

  app.setPath("userData", legacyUserDataDir);
}

function bootLog(message: string): void {
  const line = `[${new Date().toISOString()}] ${message}\n`;
  try {
    const bootLogPath = path.join(app.getPath("userData"), "boot.log");
    fs.appendFileSync(bootLogPath, line, "utf8");
  } catch {
    // best effort
  }
}

bootLog("Main process starting");
ensureLegacyUserDataPath();
bootLog(`Using userData path: ${app.getPath("userData")}`);

if (process.platform === "linux") {
  const ldPreload = process.env.LD_PRELOAD;
  if (ldPreload) {
    bootLog(`Detected LD_PRELOAD='${ldPreload}' - clearing for stability`);
    delete process.env.LD_PRELOAD;
  }
}

process.on("uncaughtException", (err) => {
  bootLog(`uncaughtException: ${err?.stack || err?.message || String(err)}`);
});

process.on("unhandledRejection", (reason) => {
  bootLog(`unhandledRejection: ${reason instanceof Error ? reason.stack || reason.message : String(reason)}`);
});

if (isLinuxWayland) {
  app.commandLine.appendSwitch("enable-features", "WebRTCPipeWireCapturer");
  app.commandLine.appendSwitch("ozone-platform-hint", "auto");
}

if (process.platform === "linux") {
  // Avoid GPU/Vulkan startup crashes on some Linux driver/injector combinations.
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch("disable-gpu");
  app.commandLine.appendSwitch("disable-gpu-compositing");
  app.commandLine.appendSwitch("disable-features", "Vulkan");
  bootLog("Linux safety mode enabled: GPU acceleration disabled");
}

// Local UI <-> local agent traffic should never hang on system proxy/PAC detection.
app.commandLine.appendSwitch("no-proxy-server");

app.commandLine.appendSwitch("enable-features", "WebContentsForceDark");

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  bootLog("Single-instance lock unavailable; continuing startup to avoid false crash exits.");
}

ipcMain.handle("studio:list-capture-sources", async () => {
  const sources = await desktopCapturer.getSources({
    types: ["window", "screen"],
    thumbnailSize: { width: 0, height: 0 },
    fetchWindowIcons: false
  });

  return sources.map((source) => ({ id: source.id, name: source.name }));
});

ipcMain.handle("studio:set-preferred-capture-source", async (_event, sourceId: string | null) => {
  preferredCaptureSourceId = sourceId || null;
  return { ok: true };
});

ipcMain.handle("shell:open-external", async (_event, rawUrl: string) => {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return { ok: false, error: "Only HTTP(S) links are allowed." };
    }

    await shell.openExternal(url.toString());
    return { ok: true };
  } catch {
    return { ok: false, error: "Invalid URL." };
  }
});

type AudioSink = { id: string; name: string; description: string };
type BetterTtsStatus = {
  ok: boolean;
  running: boolean;
  healthy: boolean;
  pid?: number;
  error?: string;
  details?: string;
  availableVoices?: string[];
};

function runCommandWithFallback(commands: string[], args: string[]): Promise<string> {
  return new Promise((resolve) => {
    let settled = false;
    let index = 0;

    const tryNext = () => {
      if (settled) return;
      if (index >= commands.length) {
        settled = true;
        resolve("");
        return;
      }
      const command = commands[index++];
      if (!command) {
        tryNext();
        return;
      }

      const child = spawn(command, args, {
        stdio: ["ignore", "pipe", "ignore"],
        env: {
          ...process.env,
          PATH: process.env.PATH || "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
        }
      });
      let out = "";
      child.stdout.on("data", (chunk: Buffer) => {
        out += chunk.toString();
      });
      child.on("error", () => tryNext());
      child.on("exit", (code) => {
        if (code === 0 && out.trim()) {
          settled = true;
          resolve(out);
          return;
        }
        tryNext();
      });
    };

    tryNext();
  });
}

async function listSystemAudioSinks(): Promise<AudioSink[]> {
  const sinks = new Map<string, AudioSink>();
  const upsertSink = (name: string, description?: string): void => {
    const sinkName = name.trim();
    if (!sinkName) return;
    sinks.set(sinkName, {
      id: sinkName,
      name: sinkName,
      description: (description || sinkName).trim() || sinkName
    });
  };

  const pactlShortOut = await runCommandWithFallback(["pactl", "/usr/bin/pactl", "/bin/pactl"], ["list", "short", "sinks"]);
  if (pactlShortOut) {
    for (const rawLine of pactlShortOut.split("\n")) {
      const line = rawLine.trim();
      if (!line) continue;
      const parts = line.split(/\s+/);
      const sinkName = parts.length >= 2 ? parts[1] : "";
      if (sinkName) upsertSink(sinkName, sinkName);
    }
  }

  // Enrich descriptions from pactl verbose output when available.
  const pactlVerboseOut = await runCommandWithFallback(["pactl", "/usr/bin/pactl", "/bin/pactl"], ["list", "sinks"]);
  if (pactlVerboseOut) {
    let currentName = "";
    let currentDescription = "";
    const flushCurrent = () => {
      if (currentName) {
        upsertSink(currentName, currentDescription || currentName);
      }
      currentName = "";
      currentDescription = "";
    };

    for (const rawLine of pactlVerboseOut.split("\n")) {
      const line = rawLine.trim();
      if (line.startsWith("Sink #")) {
        flushCurrent();
        continue;
      }
      if (line.startsWith("Name:")) {
        currentName = line.replace("Name:", "").trim();
        continue;
      }
      if (line.startsWith("Description:")) {
        currentDescription = line.replace("Description:", "").trim();
      }
    }
    flushCurrent();
  }

  if (sinks.size === 0) {
    const wpctlStatusOut = await runCommandWithFallback(["wpctl", "/usr/bin/wpctl", "/bin/wpctl"], ["status"]);
    if (wpctlStatusOut) {
      let inSinksSection = false;
      const sinkIds: number[] = [];
      for (const rawLine of wpctlStatusOut.split("\n")) {
        const line = rawLine.replace(/\u2502/g, " ").replace(/\*/g, " ").trim();
        if (!line) continue;
        if (line.includes("Sinks:")) {
          inSinksSection = true;
          continue;
        }
        if (inSinksSection && line.includes("Sources:")) {
          inSinksSection = false;
          continue;
        }
        if (!inSinksSection) continue;
        const idMatch = line.match(/^(\d+)\./);
        if (idMatch) {
          const id = Number(idMatch[1]);
          if (Number.isFinite(id)) sinkIds.push(id);
        }
      }
      for (const sinkId of sinkIds) {
        const inspectOut = await runCommandWithFallback(["wpctl", "/usr/bin/wpctl", "/bin/wpctl"], ["inspect", String(sinkId)]);
        if (!inspectOut) continue;
        const nameMatch = inspectOut.match(/node\.name\s*=\s*"([^"]+)"/);
        const descMatch = inspectOut.match(/node\.description\s*=\s*"([^"]+)"/);
        const sinkName = nameMatch?.[1]?.trim() || "";
        const sinkDesc = descMatch?.[1]?.trim() || sinkName;
        if (sinkName) upsertSink(sinkName, sinkDesc);
      }
    }
  }

  if (sinks.size === 0) {
    const pwDumpOut = await runCommandWithFallback(["pw-dump", "/usr/bin/pw-dump", "/bin/pw-dump"], []);
    if (pwDumpOut) {
      try {
        const parsed = JSON.parse(pwDumpOut) as unknown;
        if (Array.isArray(parsed)) {
          for (const node of parsed) {
            if (!node || typeof node !== "object") continue;
            const row = node as {
              type?: string;
              info?: { props?: Record<string, unknown> };
            };
            if (row.type !== "PipeWire:Interface:Node") continue;
            const props = row.info?.props;
            if (!props) continue;
            const mediaClass = typeof props["media.class"] === "string" ? props["media.class"] : "";
            if (mediaClass !== "Audio/Sink") continue;
            const sinkName = typeof props["node.name"] === "string" ? props["node.name"] : "";
            const sinkDesc = (typeof props["node.description"] === "string" ? props["node.description"] : "") || sinkName;
            if (sinkName) upsertSink(sinkName, sinkDesc);
          }
        }
      } catch {
        // best effort
      }
    }
  }

  if (sinks.size === 0) {
    const aplayOut = await runCommandWithFallback(["aplay", "/usr/bin/aplay", "/bin/aplay"], ["-L"]);
    if (aplayOut) {
      let currentName = "";
      for (const rawLine of aplayOut.split("\n")) {
        const line = rawLine.replace(/\r/g, "");
        if (!line.trim()) continue;
        if (!line.startsWith(" ") && !line.startsWith("\t")) {
          const candidate = line.trim();
          if (candidate.toLowerCase() === "null") {
            currentName = "";
            continue;
          }
          currentName = candidate;
          upsertSink(candidate, candidate);
          continue;
        }
        if (currentName) {
          const description = line.trim();
          if (description) upsertSink(currentName, description);
        }
      }
    }
  }

  return Array.from(sinks.values()).sort((a, b) => a.description.localeCompare(b.description));
}

ipcMain.handle("audio:list-devices", async () => {
  try {
    const sinks = await listSystemAudioSinks();
    return { ok: true, sinks };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err), sinks: [] as AudioSink[] };
  }
});

ipcMain.handle("bettertts:status", async () => {
  const health = getPiperServerHealth();
  const httpHealthy = await requestBetterTtsHealth();
  return {
    ok: true,
    running: health.running,
    healthy: httpHealthy,
    availableVoices: listInstalledVoiceIds(),
    ...(health.error ? { error: health.error } : {})
  } as BetterTtsStatus;
});

ipcMain.handle("bettertts:start", async () => {
  try {
    await startPiperServer(7861);
    const healthy = await waitForBetterTtsHealth();
    return { ok: true, running: true, healthy } as BetterTtsStatus;
  } catch (err) {
    return { ok: false, running: false, healthy: false, error: err instanceof Error ? err.message : String(err) } as BetterTtsStatus;
  }
});

ipcMain.handle("bettertts:stop", async () => {
  await stopPiperServer();
  return { ok: true, running: false, healthy: false, availableVoices: listInstalledVoiceIds() } as BetterTtsStatus;
});

ipcMain.handle("bettertts:import-voice", async () => {
  const owner = BrowserWindow.getFocusedWindow() ?? botWindow ?? undefined;
  const dialogOptions: OpenDialogOptions = {
    properties: ["openFile"],
    filters: [{ name: "Piper Voice Model", extensions: ["onnx"] }]
  };
  const result = owner ? await dialog.showOpenDialog(owner, dialogOptions) : await dialog.showOpenDialog(dialogOptions);

  if (result.canceled || result.filePaths.length === 0 || !result.filePaths[0]) {
    return { ok: true, canceled: true, availableVoices: listInstalledVoiceIds() };
  }

  const imported = importPiperVoiceModel(result.filePaths[0]);
  if (!imported.ok) {
    return { ok: false, error: imported.error || "Failed to import voice.", availableVoices: listInstalledVoiceIds() };
  }

  return {
    ok: true,
    voiceId: imported.voiceId,
    warning: imported.warning,
    availableVoices: listInstalledVoiceIds()
  };
});

ipcMain.handle("dialog:open-file", async (_event, filters?: { name: string; extensions: string[] }[]) => {
  const owner = BrowserWindow.getFocusedWindow() ?? botWindow ?? undefined;
  const dialogOptions: OpenDialogOptions = {
    properties: ["openFile"],
    ...(filters && filters.length > 0 ? { filters } : {})
  };
  const result = owner ? await dialog.showOpenDialog(owner, dialogOptions) : await dialog.showOpenDialog(dialogOptions);

  if (result.canceled || result.filePaths.length === 0) {
    return { canceled: true };
  }

  const filePath = result.filePaths[0];
  if (!filePath) {
    return { canceled: true };
  }
  const fileName = path.basename(filePath);
  const data = fs.readFileSync(filePath);

  return {
    canceled: false,
    fileName,
    filePath,
    base64: data.toString("base64")
  };
});

ipcMain.handle(
  "dialog:save-text-file",
  async (
    _event,
    options?: { fileName?: string; content?: string; filters?: { name: string; extensions: string[] }[] }
  ) => {
    const owner = BrowserWindow.getFocusedWindow() ?? botWindow ?? undefined;
    const dialogOptions: SaveDialogOptions = {
      defaultPath: options?.fileName && options.fileName.trim().length > 0 ? options.fileName.trim() : "velora-backup.json",
      ...(options?.filters && options.filters.length > 0 ? { filters: options.filters } : {})
    };

    const result = owner ? await dialog.showSaveDialog(owner, dialogOptions) : await dialog.showSaveDialog(dialogOptions);
    if (result.canceled || !result.filePath) {
      return { canceled: true };
    }

    fs.writeFileSync(result.filePath, options?.content ?? "", "utf8");
    return { canceled: false, filePath: result.filePath };
  }
);

ipcMain.handle(
  "voice:transcribe-upload",
  async (
    _event,
    payload: {
      audioBase64: string;
      mimeType?: string;
      expectCommandOnly?: boolean;
      expectWakeOnly?: boolean;
    }
  ) => {
    try {
      const audioBase64 = typeof payload?.audioBase64 === "string" ? payload.audioBase64.trim() : "";
      if (!audioBase64) {
        return { ok: false, error: "Missing audio payload" };
      }

      const audioBuffer = Buffer.from(audioBase64, "base64");
      if (!audioBuffer.length) {
        return { ok: false, error: "Audio payload was empty" };
      }

      const form = new FormData();
      const mimeType = typeof payload?.mimeType === "string" && payload.mimeType.trim()
        ? payload.mimeType.trim()
        : "audio/wav";
      form.append("audio", new Blob([audioBuffer], { type: mimeType }), "voice-input.wav");
      if (payload?.expectCommandOnly) {
        form.append("expectCommandOnly", "true");
      }
      if (payload?.expectWakeOnly) {
        form.append("expectWakeOnly", "true");
      }

      const baseUrl = overlayBaseUrl();
      const response = await fetch(`${baseUrl}/voice/transcribe-upload`, {
        method: "POST",
        body: form
      });

      const text = await response.text();
      let parsed: Record<string, unknown> = {};
      if (text) {
        try {
          parsed = JSON.parse(text) as Record<string, unknown>;
        } catch {
          parsed = { ok: false, error: text };
        }
      }

      if (!response.ok) {
        return {
          ok: false,
          error: typeof parsed.error === "string" ? parsed.error : `Upload transcribe failed (${response.status})`
        };
      }

      return parsed;
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
);

function normalizeUiUrl(baseUrl: string): string {
  return baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
}

function overlayBaseUrl(): string {
  const candidate = process.env.VELORA_AGENT_URL || "http://127.0.0.1:4317";
  return normalizeUiUrl(candidate);
}

function looksLikeWorkspaceRoot(candidate: string): boolean {
  return fs.existsSync(path.join(candidate, "package.json")) && fs.existsSync(path.join(candidate, "apps", "agent", "package.json"));
}

function findWorkspaceRoot(): string | null {
  const candidates = [process.cwd(), app.getAppPath(), path.resolve(__dirname, "..", "..")];

  for (const candidate of candidates) {
    let current = candidate;
    while (current && current !== path.dirname(current)) {
      if (looksLikeWorkspaceRoot(current)) {
        return current;
      }
      current = path.dirname(current);
    }
  }

  return null;
}

function packagedAppRoot(): string {
  return app.getAppPath();
}

function requestHealth(): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get("http://127.0.0.1:4317/health", (res) => {
      resolve(res.statusCode === 200);
      res.resume();
    });

    req.on("error", () => resolve(false));
    req.setTimeout(600, () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs: number): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) {
      return null;
    }
    return (await response.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function requestAgentCompatibility(): Promise<boolean> {
  const enginesController = new AbortController();
  const enginesTimer = setTimeout(() => enginesController.abort(), 1200);
  try {
    const response = await fetch("http://127.0.0.1:4317/tts/engines", { signal: enginesController.signal });
    if (response.status === 404) {
      return false;
    }

    if (response.ok) {
      const enginesPayload = await response.json() as { engines?: Array<{ id?: string }> };
      if (!enginesPayload?.engines) {
        return false;
      }

      const engineIds = enginesPayload.engines
        .map((engine) => String(engine.id || "").trim())
        .filter(Boolean);

      if (!engineIds.includes("bettertts") || engineIds.includes("espeak") || engineIds.includes("piper")) {
        return false;
      }
    } else if (response.status !== 401) {
      return false;
    }
  } catch {
    return false;
  } finally {
    clearTimeout(enginesTimer);
  }

  const popoutResponse = await fetchJsonWithTimeout<Record<string, unknown>>("http://127.0.0.1:4317/health", 800);
  if (!popoutResponse) {
    return false;
  }

  const popoutController = new AbortController();
  const popoutTimer = setTimeout(() => popoutController.abort(), 1200);
  try {
    const response = await fetch("http://127.0.0.1:4317/popout/chat", { signal: popoutController.signal });
    return response.ok || response.status === 401;
  } catch {
    return false;
  } finally {
    clearTimeout(popoutTimer);
  }
}

function pidExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function captureCommandOutput(command: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "ignore"] });
    let out = "";

    child.stdout.on("data", (chunk: Buffer) => {
      out += chunk.toString();
    });

    child.on("error", () => resolve(""));
    child.on("exit", () => resolve(out));
  });
}

async function findPortOwnerPids(port: number): Promise<number[]> {
  if (process.platform === "win32") {
    const out = await captureCommandOutput("netstat", ["-ano", "-p", "tcp"]);
    return Array.from(
      new Set(
        out
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line.includes(`:${port}`) && /LISTENING/i.test(line))
          .map((line) => {
            const parts = line.split(/\s+/);
            return Number(parts[parts.length - 1]);
          })
          .filter((pid) => Number.isFinite(pid) && pid > 0)
      )
    );
  }

  const lsofOut = await runCommandWithFallback(["lsof", "/usr/bin/lsof", "/bin/lsof"], ["-ti", `:${port}`]);
  const pids = lsofOut
    .split(/\s+/)
    .map((value) => Number(value.trim()))
    .filter((pid) => Number.isFinite(pid) && pid > 0);

  if (pids.length > 0) {
    return Array.from(new Set(pids));
  }

  const fuserOut = await runCommandWithFallback(["fuser", "/usr/bin/fuser", "/bin/fuser"], [`${port}/tcp`]);
  return Array.from(
    new Set(
      fuserOut
        .split(/\s+/)
        .map((value) => Number(value.trim()))
        .filter((pid) => Number.isFinite(pid) && pid > 0)
    )
  );
}

async function killPortOwnerProcesses(port: number): Promise<void> {
  const pids = (await findPortOwnerPids(port)).filter((pid) => pid !== process.pid && pid !== agentProcess?.pid);
  if (pids.length === 0) {
    return;
  }

  for (const pid of pids) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // best effort
    }
  }

  await wait(600);

  for (const pid of pids) {
    if (!pidExists(pid)) {
      continue;
    }
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // best effort
    }
  }
}

async function waitForAgent(timeoutMs = 15000): Promise<boolean> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (await requestHealth()) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  return false;
}

async function requestBetterTtsHealth(): Promise<boolean> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 1200);
  try {
    const response = await fetch("http://127.0.0.1:7861/health", { signal: controller.signal });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

async function waitForBetterTtsHealth(timeoutMs = 5000): Promise<boolean> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (await requestBetterTtsHealth()) return true;
    await wait(200);
  }
  return false;
}

async function autoStartPiperTts(): Promise<void> {
  try {
    await startPiperServer(7861);
    bootLog("Piper TTS server started on port 7861");
    bootLog(`  binary: ${getPiperBinaryPath()}`);
    bootLog(`  model:  ${getPiperVoiceModelPath()}`);
  } catch (err) {
    bootLog(`Piper TTS server failed to start: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function toPrismaSqliteFileUrl(dbPath: string): string {
  const normalized = dbPath.replace(/\\/g, "/");
  // Prisma expects a file URL. On Windows, include a leading slash before the drive letter.
  return process.platform === "win32" ? `file:/${normalized}` : `file:${normalized}`;
}

function spawnPackagedAgent(uiUrl: string): ChildProcess {
  const appRoot = packagedAppRoot();
  const cwd = path.join(appRoot, "agent-bundle");
  const entry = path.join(cwd, "dist", "apps", "agent", "src", "index.js");
  bootLog(`Resolved packaged agent root: ${cwd}`);
  if (!fs.existsSync(entry)) {
    throw new Error(`Packaged agent entry not found at ${entry}`);
  }

  const userDataDir = app.getPath("userData");
  if (!fs.existsSync(userDataDir)) {
    fs.mkdirSync(userDataDir, { recursive: true });
  }
  agentStartError = null;

  // Ensure agent-data directory exists
  const agentDataDir = path.join(userDataDir, "agent-data");
  if (!fs.existsSync(agentDataDir)) {
    fs.mkdirSync(agentDataDir, { recursive: true });
  }

  const dbPath = path.join(userDataDir, "velora-agent.db");
  const dbUrl = toPrismaSqliteFileUrl(dbPath);
  bootLog(`Using DATABASE_URL=${dbUrl}`);

  const child = fork(entry, [], {
    cwd,
    env: {
      ...process.env,
      NODE_ENV: "production",
      DATABASE_URL: dbUrl,
      VELORA_RUNTIME_DATABASE_URL: dbUrl,
      VELORA_DATA_DIR: agentDataDir,
      VELORA_POST_AUTH_REDIRECT_URL: `${normalizeUiUrl(uiUrl)}/settings`
    },
    stdio: ["ignore", "pipe", "pipe", "ipc"]
  });

  child.stdout?.on("data", (data) => {
    const msg = data.toString().trim();
    if (msg) {
      bootLog(`[agent:stdout] ${msg}`);
    }
  });

  child.stderr?.on("data", (data) => {
    const msg = data.toString().trim();
    if (msg) {
      agentStartError = msg;
      bootLog(`[agent:stderr] ${msg}`);
    }
  });

  child.on("error", (err) => {
    agentStartError = err.message;
  });

  child.on("exit", (code, signal) => {
    if (agentProcess === child) {
      agentProcess = null;
      agentStartError = agentStartError || `Agent exited unexpectedly (code ${code ?? signal})`;
    }
  });

  return child;
}

function spawnWorkspaceAgent(workspaceRoot: string, uiUrl: string): ChildProcess {
  const userDataDir = app.getPath("userData");
  if (!fs.existsSync(userDataDir)) {
    fs.mkdirSync(userDataDir, { recursive: true });
  }
  
  // Ensure agent-data directory exists
  const agentDataDir = path.join(userDataDir, "agent-data");
  if (!fs.existsSync(agentDataDir)) {
    fs.mkdirSync(agentDataDir, { recursive: true });
  }

  const dbPath = path.join(userDataDir, "velora-agent.db");
  const dbUrl = toPrismaSqliteFileUrl(dbPath);

  return spawn(
    "npm",
    ["exec", "--yes", "pnpm@9.15.0", "--", "--filter", "@velora/agent", "dev"],
    {
      cwd: workspaceRoot,
      env: {
        ...process.env,
        NODE_ENV: "development",
        DATABASE_URL: dbUrl,
        VELORA_RUNTIME_DATABASE_URL: dbUrl,
        VELORA_DATA_DIR: agentDataDir,
        VELORA_POST_AUTH_REDIRECT_URL: `${normalizeUiUrl(uiUrl)}/settings`
      },
      stdio: "ignore"
    }
  );
}

async function stopAgentProcess(): Promise<void> {
  const proc = agentProcess;
  agentProcess = null;

  if (!proc || proc.killed) {
    return;
  }

  await new Promise<void>((resolve) => {
    let finished = false;
    const finish = (): void => {
      if (finished) {
        return;
      }
      finished = true;
      resolve();
    };

    const killTimeout = setTimeout(() => {
      try {
        proc.kill("SIGKILL");
      } catch {
        // best effort
      }
      finish();
    }, 2500);

    proc.once("exit", () => {
      clearTimeout(killTimeout);
      finish();
    });

    try {
      proc.kill("SIGTERM");
    } catch {
      clearTimeout(killTimeout);
      finish();
    }
  });
}

async function ensureAgentAvailable(uiUrl: string): Promise<void> {
  if (await requestHealth()) {
    if (await requestAgentCompatibility()) {
      return;
    }

    bootLog("Existing agent is healthy but missing required features. Attempting restart.");
    if (agentProcess) {
      await stopAgentProcess();
    } else {
      await killPortOwnerProcesses(4317);
      if (await requestHealth()) {
        if (await requestAgentCompatibility()) {
          return;
        }
        throw new Error("An older Velora agent is already running on port 4317 and could not be replaced automatically. Close other Velora instances and try again.");
      }
    }
  }

  if (agentProcess) {
    const ready = await waitForAgent();
    if (ready && await requestAgentCompatibility()) {
      return;
    }
  }

  if (isDev) {
    const workspaceRoot = findWorkspaceRoot();
    if (!workspaceRoot) {
      throw new Error("Could not locate workspace root to start the agent in development mode.");
    }
    agentProcess = spawnWorkspaceAgent(workspaceRoot, uiUrl);
  } else {
    agentProcess = spawnPackagedAgent(uiUrl);
  }

  let ready = await waitForAgent();
  if (!ready) {
    ready = await requestHealth();
  }

  if (!ready) {
    const detail = agentStartError ? `\n\nDetails: ${agentStartError}` : "";
    throw new Error(`Agent failed to start within the expected time.${detail}`);
  }

  if (!(await requestAgentCompatibility())) {
    bootLog("Agent is healthy but optional compatibility checks are not ready yet. Continuing startup.");
  }
}

function contentTypeFor(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case ".html":
      return "text/html; charset=utf-8";
    case ".js":
      return "application/javascript; charset=utf-8";
    case ".css":
      return "text/css; charset=utf-8";
    case ".json":
      return "application/json; charset=utf-8";
    case ".svg":
      return "image/svg+xml";
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".webp":
      return "image/webp";
    case ".ico":
      return "image/x-icon";
    default:
      return "application/octet-stream";
  }
}

async function ensurePackagedUiServer(distDir: string): Promise<string> {
  if (packagedUiServer && packagedUiServer.listening) {
    const address = packagedUiServer.address();
    if (address && typeof address !== "string") {
      return `http://127.0.0.1:${address.port}`;
    }
  }

  packagedUiServer = http.createServer((req, res) => {
    const raw = (req.url || "/").split("?")[0] || "/";
    const requestPath = raw === "/" ? "/index.html" : raw;
    const sanitized = path.normalize(requestPath).replace(/^([\\/])+/, "");
    const target = path.join(distDir, sanitized);

    if (!target.startsWith(distDir)) {
      res.statusCode = 403;
      res.end("forbidden");
      return;
    }

    if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
      res.statusCode = 404;
      res.end("not found");
      return;
    }

    res.setHeader("content-type", contentTypeFor(target));
    fs.createReadStream(target).pipe(res);
  });

  await new Promise<void>((resolve, reject) => {
    packagedUiServer?.once("error", reject);
    packagedUiServer?.listen(0, "127.0.0.1", () => resolve());
  });

  const address = packagedUiServer.address();
  if (!address || typeof address === "string") {
    throw new Error("Failed to start packaged UI server.");
  }

  bootLog(`Packaged UI server listening on ${address.port}`);
  return `http://127.0.0.1:${address.port}`;
}

function createDesktopWindow(options: Electron.BrowserWindowConstructorOptions): BrowserWindow {
  const win = new BrowserWindow(options);
  win.removeMenu();
  return win;
}

function createCrashInfoWindow(reason: string): void {
  try {
    const win = createDesktopWindow({
      width: 980,
      height: 700,
      title: "Velora Startup Error",
      backgroundColor: "#0d1724",
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });

    const html = `<!doctype html><html><head><meta charset="utf-8"/><title>Velora Bot Startup Error</title>
      <style>body{font-family:Segoe UI,Arial,sans-serif;background:#0d1724;color:#e7eff9;margin:0;padding:24px} .card{max-width:760px;margin:40px auto;padding:18px;border:1px solid #29425b;border-radius:12px;background:#142336} h1{margin:0 0 12px;font-size:20px} p{color:#8ca4bc} code{color:#f6c453;display:block;white-space:pre-wrap;word-break:break-word;margin-top:10px}</style>
      </head><body><div class="card"><h1>Velora failed to start UI</h1><p>The renderer process crashed during boot.</p><code>${reason.replace(/</g, "&lt;")}</code></div></body></html>`;
    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  } catch (err) {
    bootLog(`createCrashInfoWindow failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createOverlayWindow(url: string): BrowserWindow {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.setAlwaysOnTop(true, "screen-saver");
    overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    overlayWindow.showInactive();
    void overlayWindow.loadURL(url);
    return overlayWindow;
  }

  const display = screen.getPrimaryDisplay();
  const { x, y, width, height } = display.bounds;

  const win = createDesktopWindow({
    x,
    y,
    width,
    height,
    title: "Velora Broadcaster Overlay",
    frame: false,
    transparent: true,
    hasShadow: false,
    backgroundColor: "#00000000",
    skipTaskbar: true,
    resizable: true,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  win.setAlwaysOnTop(true, "screen-saver");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setIgnoreMouseEvents(true, { forward: true });

  win.on("closed", () => {
    if (overlayWindow === win) {
      overlayWindow = null;
    }
  });

  void win.loadURL(url);
  win.showInactive();
  overlayWindow = win;
  return win;
}

function closeOverlayWindow(): void {
  if (!overlayWindow || overlayWindow.isDestroyed()) {
    overlayWindow = null;
    return;
  }
  overlayWindow.close();
  overlayWindow = null;
}

ipcMain.handle("overlay:open-broadcaster", async () => {
  const url = `${overlayBaseUrl()}/overlay/broadcaster`;
  createOverlayWindow(url);
  return { ok: true, url };
});

ipcMain.handle("overlay:close", async () => {
  closeOverlayWindow();
  return { ok: true };
});

let chatOverlayWindow: BrowserWindow | null = null;

ipcMain.handle("overlay:open-chat", async () => {
  const url = `${overlayBaseUrl()}/overlay/chat`;
  if (chatOverlayWindow && !chatOverlayWindow.isDestroyed()) {
    chatOverlayWindow.setAlwaysOnTop(true, "screen-saver");
    chatOverlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    chatOverlayWindow.showInactive();
    void chatOverlayWindow.loadURL(url);
    return { ok: true, url };
  }
  const display = screen.getPrimaryDisplay();
  const { x, y, width, height } = display.bounds;
  const win = createDesktopWindow({
    x,
    y,
    width,
    height,
    title: "Velora Chat Overlay",
    frame: false,
    transparent: true,
    hasShadow: false,
    backgroundColor: "#00000000",
    skipTaskbar: true,
    resizable: true,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  win.setAlwaysOnTop(true, "screen-saver");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setIgnoreMouseEvents(true, { forward: true });
  win.on("closed", () => { if (chatOverlayWindow === win) chatOverlayWindow = null; });
  await win.loadURL(url);
  win.showInactive();
  chatOverlayWindow = win;
  return { ok: true, url };
});

ipcMain.handle("overlay:close-chat", async () => {
  if (chatOverlayWindow && !chatOverlayWindow.isDestroyed()) {
    chatOverlayWindow.close();
    chatOverlayWindow = null;
  }
  return { ok: true };
});

let chatWindow: BrowserWindow | null = null;
let authWindow: BrowserWindow | null = null;

function closeAuxiliaryWindows(): void {
  closeOverlayWindow();

  if (chatOverlayWindow && !chatOverlayWindow.isDestroyed()) {
    chatOverlayWindow.close();
  }
  chatOverlayWindow = null;

  if (chatWindow && !chatWindow.isDestroyed()) {
    chatWindow.close();
  }
  chatWindow = null;

  if (authWindow && !authWindow.isDestroyed()) {
    authWindow.close();
  }
  authWindow = null;
}

ipcMain.handle("auth:open-window", async (_event, rawUrl: string) => {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return { ok: false, error: "Only HTTP(S) URLs are allowed." };
    }

    if (authWindow && !authWindow.isDestroyed()) {
      authWindow.focus();
      return { ok: true };
    }

    const win = createDesktopWindow({
      width: 520,
      height: 680,
      title: "Sign in to Velora",
      backgroundColor: "#101a26",
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });

    win.on("closed", () => {
      if (authWindow === win) authWindow = null;
    });

    // Detect navigation back to the local agent callback — agent processes token, then close
    win.webContents.on("did-navigate", (_e, navUrl) => {
      if (navUrl.startsWith("http://127.0.0.1:4317") || navUrl.startsWith("http://localhost:4317")) {
        setTimeout(() => {
          try { win.close(); } catch { /* already closed */ }
        }, 600);
      }
    });

    await win.loadURL(url.toString());
    win.show();
    authWindow = win;
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});

ipcMain.handle("chat:open-popout", async () => {
  const chatUrl = `${overlayBaseUrl()}/popout/chat`;

  if (chatWindow && !chatWindow.isDestroyed()) {
    chatWindow.focus();
    return { ok: true };
  }

  const win = createDesktopWindow({
    width: 400,
    height: 700,
    minWidth: 320,
    minHeight: 400,
    title: "Velora Chat Popout",
    backgroundColor: "#101a26",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  win.on("closed", () => {
    if (chatWindow === win) chatWindow = null;
  });

  await win.loadURL(chatUrl);
  win.show();
  chatWindow = win;
  return { ok: true };
});

function createBotWindow(): BrowserWindow {
  return createDesktopWindow({
    width: 1560,
    height: 960,
    minWidth: 1180,
    minHeight: 640,
    title: "Velora Bot",
    autoHideMenuBar: true,
    backgroundColor: "#050915",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
}

async function createWindows(): Promise<void> {
  bootLog("createWindows() called");
  const botWin = createBotWindow();
  botWindow = botWin;

  const showBootFallback = async (reason: string) => {
    if (botWin.isDestroyed()) {
      bootLog(`Boot fallback skipped because window is destroyed: ${reason}`);
      return;
    }
    const html = `<!doctype html><html><head><meta charset="utf-8"/><title>Velora Bot Startup Error</title>
      <style>body{font-family:Segoe UI,Arial,sans-serif;background:#0d1724;color:#e7eff9;margin:0;padding:24px} .card{max-width:760px;margin:40px auto;padding:18px;border:1px solid #29425b;border-radius:12px;background:#142336} h1{margin:0 0 12px;font-size:20px} p{color:#8ca4bc} code{color:#f6c453;display:block;white-space:pre-wrap;word-break:break-word;margin-top:10px}</style>
      </head><body><div class="card"><h1>Velora failed to start UI</h1><p>The renderer process crashed during boot. This fallback screen prevents a full app crash.</p><code>${reason.replace(/</g, "&lt;")}</code></div></body></html>`;
    try {
      await botWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    } catch (err) {
      bootLog(`Boot fallback load failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  botWin.webContents.on("render-process-gone", (_event, details) => {
    const reason = `Renderer process gone: ${details.reason}${details.exitCode ? ` (exit ${details.exitCode})` : ""}`;
    console.error(reason);
    bootLog(reason);
    void showBootFallback(reason);
    createCrashInfoWindow(reason);
  });

  botWin.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame) {
      return;
    }
    const reason = `Load failed: [${errorCode}] ${errorDescription} URL=${validatedURL}`;
    console.error(reason);
    bootLog(reason);
    void showBootFallback(reason);
    createCrashInfoWindow(reason);
  });

  botWin.on("closed", () => {
    if (botWindow === botWin) {
      botWindow = null;
    }

    closeAuxiliaryWindows();
  });

  if (isDev) {
    const botUrl = process.env.ELECTRON_START_URL || "http://localhost:3000";
    bootLog(`Dev mode loading URL: ${botUrl}/automation`);
    await botWin.loadURL(`${botUrl}/automation`);
    void autoStartPiperTts();
    void ensureAgentAvailable(botUrl)
      .catch((err) => {
        dialog.showErrorBox(
          "Velora Agent Unavailable",
          `The agent could not start. The UI is running in limited mode.\n\n${err instanceof Error ? err.message : String(err)}`
        );
      });
    bootLog("Dev renderer loaded successfully");
    return;
  }

  const distDir = path.join(__dirname, "../dist");
  bootLog(`Prod mode loading dist directory: ${distDir}`);
  try {
    const uiBase = await ensurePackagedUiServer(distDir);
    let loaded = false;
    let lastError: string | null = null;

    for (let attempt = 1; attempt <= 3; attempt++) {
      if (botWin.isDestroyed()) {
        lastError = "Main window was destroyed during startup.";
        break;
      }

      try {
        bootLog(`Attempt ${attempt} loading packaged UI from ${uiBase}/index.html`);
        await botWin.loadURL(`${uiBase}/index.html`);
        loaded = true;
        break;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        bootLog(`Attempt ${attempt} failed: ${lastError}`);
        if (attempt < 3) {
          await wait(200 * attempt);
        }
      }
    }

    if (!loaded) {
      throw new Error(lastError || "Unknown packaged UI load failure");
    }
    void autoStartPiperTts();
    void ensureAgentAvailable("http://127.0.0.1:4317")
      .catch((err) => {
        dialog.showErrorBox(
          "Velora Agent Unavailable",
          `The agent could not start. The UI is running in limited mode.\n\n${err instanceof Error ? err.message : String(err)}`
        );
      });
    bootLog("Prod renderer loaded successfully");
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    console.error("Failed to load app UI:", reason);
    bootLog(`Failed to load app UI: ${reason}`);
    if (!botWin.isDestroyed()) {
      await showBootFallback(reason);
    }
    createCrashInfoWindow(reason);
  }
}

app.on("second-instance", () => {
  if (botWindow) {
    if (botWindow.isMinimized()) {
      botWindow.restore();
    }
    botWindow.focus();
  }
});

function pickCaptureSource(sources: DesktopCapturerSource[]): DesktopCapturerSource | null {
  return (
    (preferredCaptureSourceId ? sources.find((source) => source.id === preferredCaptureSourceId) : null) ||
    sources.find((source) => source.id.startsWith("window:")) ||
    sources[0] ||
    null
  );
}

app.whenReady().then(async () => {
  bootLog("app.whenReady resolved");
  const ses = session.defaultSession;
  try {
    await ses.setProxy({ mode: "direct" });
    bootLog("Electron session proxy forced to direct mode");
  } catch (error) {
    bootLog(`Failed to force direct proxy mode: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (isLinuxWayland) {
    ses.setDisplayMediaRequestHandler(
      (_request, callback) => {
        callback({});
      },
      { useSystemPicker: true }
    );
  } else {
    ses.setDisplayMediaRequestHandler(
      async (_request, callback) => {
        try {
          const sources = await desktopCapturer.getSources({
            types: ["window", "screen"],
            thumbnailSize: { width: 0, height: 0 },
            fetchWindowIcons: false
          });

          const selected = pickCaptureSource(sources);
          if (!selected) {
            callback({});
            return;
          }

          callback({ video: selected });
        } catch {
          callback({});
        }
      },
      { useSystemPicker: false }
    );
  }

  Menu.setApplicationMenu(null);
  void createWindows();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindows();
    }
  });
});

app.on("before-quit", (event) => {
  if (isShuttingDown) {
    return;
  }

  isShuttingDown = true;
  event.preventDefault();
  closeAuxiliaryWindows();
  Promise.all([stopAgentProcess(), stopPiperServer()])
    .catch(() => {
      // ignore shutdown errors
    })
    .finally(() => {
      app.exit(0);
    });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
