const { app, BrowserWindow, Menu, dialog, ipcMain, desktopCapturer, session, screen, shell } = require("electron");
const { fork, spawn } = require("child_process");
const http = require("http");
const path = require("path");
const fs = require("fs");
const desktopPkg = require("./package.json");

const isDev = Boolean(process.env.ELECTRON_START_URL);

// Detect display server: Wayland needs PipeWire portal, X11 works with desktopCapturer.
const isLinuxWayland = process.platform === "linux" && Boolean(process.env.WAYLAND_DISPLAY);

if (process.platform === "linux") {
  app.commandLine.appendSwitch("enable-usermedia-screen-capturing");
  if (isLinuxWayland) {
    app.commandLine.appendSwitch("enable-features", "WebRTCPipeWireCapturer");
    app.commandLine.appendSwitch("ozone-platform-hint", "auto");
  }
}

// Enforce a single running instance. If another copy is already open,
// focus its window and quit immediately so port conflicts can never happen.
const gotTheLock = isDev ? true : app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
}
const staticServers = new Map();
let agentProcess = null;
let agentStartError = null; // tracks last agent spawn error
let isShuttingDown = false;
let botWindow = null;
let preferredCaptureSourceId = "";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8"
};

ipcMain.handle("studio:list-capture-sources", async () => {
  try {
    if (process.platform === "linux") {
      const sources = await desktopCapturer.getSources({
        types: ["screen"],
        thumbnailSize: { width: 0, height: 0 },
        fetchWindowIcons: false
      });
      return sources.map((source, index) => ({
        id: source.id,
        name: source.name || `Display ${index + 1}`,
        kind: "display",
        thumbnailDataUrl: null
      }));
    }

    const sources = await desktopCapturer.getSources({
      types: ["window", "screen"],
      // Keep scans lightweight; thumbnails/icons can significantly slow
      // enumeration on Linux while games are running.
      thumbnailSize: { width: 0, height: 0 },
      fetchWindowIcons: false
    });
    return sources.map((source) => ({
      id: source.id,
      name: source.name,
      kind: source.id.startsWith("screen:") ? "display" : "window",
      thumbnailDataUrl: source.thumbnail?.isEmpty() ? null : source.thumbnail.toDataURL()
    }));
  } catch {
    return [];
  }
});

ipcMain.handle("studio:set-preferred-capture-source", (_event, sourceId) => {
  preferredCaptureSourceId = typeof sourceId === "string" ? sourceId : "";
  return true;
});

ipcMain.handle("shell:open-external", (_event, url) => {
  if (typeof url !== "string") return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    shell.openExternal(url);
    return true;
  } catch {
    return false;
  }
});

function resolveRequestedFile(rootDir, requestUrl) {
  const parsed = new URL(requestUrl, "http://127.0.0.1");
  const pathname = decodeURIComponent(parsed.pathname);

  // Normalize path traversal attempts.
  const normalizedPath = pathname.replace(/\/+$/, "") || "/";

  if (normalizedPath === "/") {
    return path.join(rootDir, "index.html");
  }

  const absolutePath = path.join(rootDir, normalizedPath);
  const rootWithSep = rootDir.endsWith(path.sep) ? rootDir : `${rootDir}${path.sep}`;
  if (!absolutePath.startsWith(rootWithSep)) {
    return null;
  }

  if (fs.existsSync(absolutePath) && fs.statSync(absolutePath).isFile()) {
    return absolutePath;
  }

  const withIndex = path.join(rootDir, normalizedPath, "index.html");
  if (withIndex.startsWith(rootWithSep) && fs.existsSync(withIndex)) {
    return withIndex;
  }

  // SPA routes should resolve to the renderer entrypoint; asset paths keep 404 behavior.
  if (!path.extname(normalizedPath)) {
    return path.join(rootDir, "index.html");
  }

  return null;
}

async function startStaticServer(rootDir) {
  const existing = staticServers.get(rootDir);
  if (existing) {
    return existing.url;
  }

  const activeSockets = new Set();

  const server = http.createServer((req, res) => {
    const filePath = resolveRequestedFile(rootDir, req.url || "/");
    if (!filePath) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const mime = MIME_TYPES[ext] || "application/octet-stream";

    try {
      const content = fs.readFileSync(filePath);
      res.writeHead(200, { "content-type": mime });
      res.end(content);
    } catch (error) {
      res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      res.end("Failed to read file");
    }
  });

  const url = await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("Failed to bind static server"));
        return;
      }
      resolve(`http://127.0.0.1:${address.port}`);
    });
  });

  server.on("connection", (socket) => {
    activeSockets.add(socket);
    socket.on("close", () => activeSockets.delete(socket));
  });

  staticServers.set(rootDir, { server, url, activeSockets });
  return url;
}

function stopAgentProcess(timeoutMs = 2500) {
  return new Promise((resolve) => {
    if (!agentProcess) {
      resolve();
      return;
    }

    const child = agentProcess;
    agentProcess = null;
    let settled = false;

    const finish = () => {
      if (settled) {
        return;
      }
      settled = true;
      resolve();
    };

    child.once("exit", finish);

    try {
      if (typeof child.disconnect === "function") {
        child.disconnect();
      }
    } catch {
      // Ignore disconnect errors during shutdown.
    }

    try {
      child.kill("SIGTERM");
    } catch {
      finish();
      return;
    }

    const hardStopTimer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // Ignore force-kill errors during shutdown.
      }
      finish();
    }, timeoutMs);

    if (typeof hardStopTimer.unref === "function") {
      hardStopTimer.unref();
    }
  });
}

function stopStaticServer(timeoutMs = 1500) {
  const servers = Array.from(staticServers.values());
  staticServers.clear();

  return Promise.allSettled(
    servers.map(
      (current) =>
        new Promise((resolve) => {
          let settled = false;

          const finish = () => {
            if (settled) {
              return;
            }
            settled = true;
            resolve();
          };

          try {
            current.activeSockets.forEach((socket) => {
              try {
                socket.destroy();
              } catch {
                // Ignore socket destroy errors during shutdown.
              }
            });
          } catch {
            // Ignore socket cleanup errors.
          }

          try {
            current.server.close(() => finish());
          } catch {
            finish();
            return;
          }

          const closeTimer = setTimeout(finish, timeoutMs);
          if (typeof closeTimer.unref === "function") {
            closeTimer.unref();
          }
        })
    )
  ).then(() => undefined);
}

async function shutdownDesktopServices() {
  await Promise.allSettled([stopAgentProcess(), stopStaticServer()]);
}

function normalizeUiUrl(baseUrl) {
  return baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
}

function getDesktopNavigationRewrite(targetUrl, uiUrl) {
  try {
    const parsed = new URL(targetUrl);
    if (parsed.protocol !== "file:") {
      return null;
    }

    const normalizedPath = parsed.pathname.replace(/\/+/g, "/");
    if (!normalizedPath.startsWith("/")) {
      return null;
    }

    return `${normalizeUiUrl(uiUrl)}${normalizedPath}${parsed.search}${parsed.hash}`;
  } catch {
    return null;
  }
}

function attachDesktopNavigationGuard(win, uiUrl) {
  win.webContents.on("will-navigate", (event, targetUrl) => {
    const rewriteUrl = getDesktopNavigationRewrite(targetUrl, uiUrl);
    if (!rewriteUrl) {
      return;
    }

    event.preventDefault();
    win.loadURL(rewriteUrl);
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    const rewriteUrl = getDesktopNavigationRewrite(url, uiUrl);
    if (rewriteUrl) {
      void win.loadURL(rewriteUrl);
      return { action: "deny" };
    }

    return {
      action: "allow",
      overrideBrowserWindowOptions: {
        width: 560,
        height: 960,
        minWidth: 420,
        minHeight: 640,
        autoHideMenuBar: true,
        backgroundColor: "#050915",
        webPreferences: {
          preload: path.join(__dirname, "preload.cjs"),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true
        }
      }
    };
  });
}

function looksLikeWorkspaceRoot(candidate) {
  return fs.existsSync(path.join(candidate, "package.json")) && fs.existsSync(path.join(candidate, "apps", "agent", "package.json"));
}

function findWorkspaceRoot() {
  const candidates = [process.cwd(), app.getAppPath(), path.resolve(__dirname, "..", "..")] ;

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

function requestHealth() {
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

async function waitForAgent(timeoutMs = 15000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (await requestHealth()) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  return false;
}

function spawnPackagedAgent(uiUrl) {
  const entry = path.join(__dirname, "agent-bundle", "dist", "apps", "agent", "src", "index.js");
  const cwd = path.join(__dirname, "agent-bundle");
  if (!fs.existsSync(entry)) {
    throw new Error(`Packaged agent entry not found at ${entry}`);
  }

  const userDataDir = app.getPath("userData");
  agentStartError = null;

  const voskSmallModelDir = path.join(__dirname, "bin", "vosk-model-small");
  const voskScript = path.join(__dirname, "scripts", "vosk-transcribe.py");
  const voskWorker = path.join(__dirname, "scripts", "vosk-worker.py");
  const voskPythonDeps = path.join(__dirname, "bin", "vosk-python-deps");

  const child = fork(entry, [], {
    cwd,
    env: {
      ...process.env,
      NODE_ENV: "production",
      DATABASE_URL: `file:${path.join(userDataDir, "velora-agent.db")}`,
      VELORA_DATA_DIR: path.join(userDataDir, "agent-data"),
      VELORA_POST_AUTH_REDIRECT_URL: `${normalizeUiUrl(uiUrl)}/settings/`,
      VOSK_SMALL_MODEL_DIR: voskSmallModelDir,
      VOSK_SCRIPT_PATH: voskScript,
      VOSK_WORKER_PATH: voskWorker,
      VOSK_PYTHON_DEPS: voskPythonDeps,
    },
    stdio: "inherit"
  });

  // Capture early startup errors so we can surface them in the UI.
  child.stderr && child.stderr.on("data", (data) => {
    const msg = data.toString().trim();
    if (msg) agentStartError = msg;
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

function spawnWorkspaceAgent(workspaceRoot, uiUrl) {
  return spawn(
    "npm",
    ["exec", "--yes", "pnpm@9.15.0", "--", "--filter", "@velora/agent", "dev"],
    {
      cwd: workspaceRoot,
      env: {
        ...process.env,
        NODE_ENV: "development",
        VELORA_POST_AUTH_REDIRECT_URL: `${normalizeUiUrl(uiUrl)}/settings/`
      },
      stdio: "ignore"
    }
  );
}

async function ensureAgentAvailable(uiUrl) {
  if (await requestHealth()) {
    return;
  }

  if (agentProcess) {
    const ready = await waitForAgent();
    if (ready) {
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

  // Even if our own spawn failed, an agent from a previous session might
  // already be healthy on that port — reuse it instead of failing.
  if (!ready) {
    ready = await requestHealth();
  }

  if (!ready) {
    const detail = agentStartError ? `\n\nDetails: ${agentStartError}` : "";
    throw new Error(`Agent failed to start within the expected time.${detail}`);
  }
}

function createDesktopWindow(options) {
  const win = new BrowserWindow(options);
  win.removeMenu();
  return win;
}

function createBotWindow() {
  return createDesktopWindow({
    width: 1560,
    height: 960,
    minWidth: 1180,
    minHeight: 600,
    title: "Velora Bot",
    autoHideMenuBar: true,
    backgroundColor: "#050915",
    icon: path.join(__dirname, "build", "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
}

async function createWindows() {
  const botWin = createBotWindow();
  botWindow = botWin;

  botWin.on("closed", () => {
    if (botWindow === botWin) {
      botWindow = null;
    }
  });

  botWin.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL) => {
    const message = [
      "Failed to load Velora Bot UI.",
      `URL: ${validatedURL}`,
      `Error ${errorCode}: ${errorDescription}`
    ].join("\n");

    dialog.showErrorBox("Velora Bot UI Load Error", message);
  });

  if (isDev) {
    const botUrl = process.env.ELECTRON_START_URL || "http://localhost:3000";
    try {
      await ensureAgentAvailable(botUrl);
    } catch (err) {
      dialog.showErrorBox(
        "Velora Agent Unavailable",
        `The agent could not start. The UI will continue to load in limited mode.\n\n${err instanceof Error ? err.message : String(err)}`
      );
    }
    attachDesktopNavigationGuard(botWin, botUrl);
    await botWin.loadURL(`${botUrl}/actions`);
    return;
  }

  const dashboardOut = path.join(__dirname, "dashboard-out");
  const dashboardIndex = path.join(dashboardOut, "index.html");

  if (!fs.existsSync(dashboardIndex)) {
    dialog.showErrorBox(
      "Velora UI Missing",
      "Packaged dashboard files were not found. Please rebuild the desktop app."
    );
    return;
  }

  const botUrl = await startStaticServer(dashboardOut);
  try {
    await ensureAgentAvailable(botUrl);
  } catch (err) {
    dialog.showErrorBox(
      "Velora Agent Unavailable",
      `The agent could not start. The UI will continue to load in limited mode.\n\n${err instanceof Error ? err.message : String(err)}`
    );
  }

  attachDesktopNavigationGuard(botWin, botUrl);
  await botWin.loadURL(`${botUrl}/actions`);
}

app.on("second-instance", () => {
  // A second instance tried to open — focus the existing window.
  if (botWindow) {
    if (botWindow.isMinimized()) botWindow.restore();
    botWindow.focus();
  }
});

app.whenReady().then(() => {
  // Enable getDisplayMedia() for the renderer.
  // On Linux, delegate to the system PipeWire/xdg-desktop-portal picker.
  // On other platforms, resolve via desktopCapturer with optional preferred source.
  const ses = session.defaultSession;
  if (isLinuxWayland) {
    // Wayland: delegate to xdg-desktop-portal / PipeWire system picker.
    ses.setDisplayMediaRequestHandler((_request, callback) => {
      callback({ video: null, audio: null });
    }, { useSystemPicker: true });
  } else {
    // X11 / macOS / Windows: resolve via desktopCapturer.
    ses.setDisplayMediaRequestHandler(
      async (_request, callback) => {
        try {
          const sources = await desktopCapturer.getSources({
            types: ["window", "screen"],
            thumbnailSize: { width: 0, height: 0 },
            fetchWindowIcons: false
          });

          const selected =
            (preferredCaptureSourceId ? sources.find((source) => source.id === preferredCaptureSourceId) : null) ||
            sources.find((source) => source.id.startsWith("window:")) ||
            sources[0] ||
            null;

          if (!selected) {
            callback({ video: null, audio: null });
            return;
          }

          callback({ video: selected, audio: false });
        } catch {
          callback({ video: null, audio: null });
        }
      },
      { useSystemPicker: false }
    );
  }

  Menu.setApplicationMenu(null);
  createWindows().catch((err) => {
    dialog.showErrorBox(
      "Velora Bot Studio — Startup Error",
      `The app failed to start.\n\n${err instanceof Error ? err.message : String(err)}\n\nPlease restart the app. If the issue persists, check that no other instance is already running.`
    );
    app.quit();
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindows().catch(() => app.quit());
    }
  });
});

app.on("before-quit", (event) => {
  if (isShuttingDown) {
    return;
  }

  isShuttingDown = true;
  event.preventDefault();
  shutdownDesktopServices()
    .catch(() => {
      // Ignore shutdown errors to avoid blocking app exit.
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
