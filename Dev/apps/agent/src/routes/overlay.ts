import type { FastifyInstance } from "fastify";
import { spawn } from "node:child_process";
import type { AiConfig, OverlayConfig } from "../velora/store.js";

export type RegisterOverlayRoutesDeps = {
  streamOverlayHtml: string;
  broadcasterOverlayHtml: string;
  chatOverlayHtml: string;
  avatarsOverlayHtml: string;
  chatPopoutHtml: string;
  speakTtsLocal: (text: string) => Promise<{ ok: boolean; audioPath?: string; error?: string }>;
  readAiConfig: () => Promise<AiConfig>;
  readOverlayConfig: () => Promise<OverlayConfig>;
  writeOverlayConfig: (config: OverlayConfig) => Promise<void>;
  broadcastOverlayEvent: (type: string, payload: Record<string, unknown>) => void;
};

export function registerOverlayRoutes(app: FastifyInstance, deps: RegisterOverlayRoutesDeps): void {
  app.get("/overlay/stream", async (_request, reply) => {
    reply.header("content-type", "text/html");
    return reply.send(deps.streamOverlayHtml);
  });

  app.get("/overlay/broadcaster", async (_request, reply) => {
    reply.header("content-type", "text/html");
    return reply.send(deps.broadcasterOverlayHtml);
  });

  app.get("/overlay/chat", async (_request, reply) => {
    reply.header("content-type", "text/html");
    return reply.send(deps.chatOverlayHtml);
  });

  app.get("/overlay/avatars", async (_request, reply) => {
    reply.header("content-type", "text/html");
    return reply.send(deps.avatarsOverlayHtml);
  });

  app.get("/popout/chat", async (_request, reply) => {
    reply.header("content-type", "text/html");
    return reply.send(deps.chatPopoutHtml);
  });

  app.get("/audio/devices", async (_request, reply) => {
    const runCommand = (commands: string[], args: string[]): Promise<string> =>
      new Promise((resolve) => {
        let index = 0;
        let settled = false;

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
            stdio: ["ignore", "pipe", "ignore"] as const,
            env: {
              ...process.env,
              PATH: process.env.PATH || "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
            }
          });
          let out = "";

          child.stdout.on("data", (chunk: Buffer) => {
            out += chunk.toString();
          });

          child.on("error", () => {
            tryNext();
          });

          child.on("exit", (code: number | null) => {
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

    const sinks = new Map<string, { id: string; name: string; description: string }>();

    const upsertSink = (name: string, description?: string): void => {
      const sinkName = name.trim();
      if (!sinkName) return;
      sinks.set(sinkName, {
        id: sinkName,
        name: sinkName,
        description: (description || sinkName).trim() || sinkName
      });
    };

    const pactlShortOut = await runCommand(["pactl", "/usr/bin/pactl", "/bin/pactl"], ["list", "short", "sinks"]);
    if (pactlShortOut) {
      for (const rawLine of pactlShortOut.split("\n")) {
        const line = rawLine.trim();
        if (!line) continue;
        const parts = line.split(/\s+/);
        const sinkName = parts.length >= 2 ? parts[1] : "";
        if (sinkName) {
          upsertSink(sinkName, sinkName);
        }
      }
    }

    const pactlVerboseOut = await runCommand(["pactl", "/usr/bin/pactl", "/bin/pactl"], ["list", "sinks"]);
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
      const wpctlStatusOut = await runCommand(["wpctl", "/usr/bin/wpctl", "/bin/wpctl"], ["status"]);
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
          const inspectOut = await runCommand(["wpctl", "/usr/bin/wpctl", "/bin/wpctl"], ["inspect", String(sinkId)]);
          if (!inspectOut) continue;

          const nameMatch = inspectOut.match(/node\.name\s*=\s*"([^"]+)"/);
          const descMatch = inspectOut.match(/node\.description\s*=\s*"([^"]+)"/);
          const sinkName = nameMatch?.[1]?.trim() || "";
          const sinkDesc = descMatch?.[1]?.trim() || sinkName;
          if (sinkName) {
            upsertSink(sinkName, sinkDesc);
          }
        }
      }
    }

    if (sinks.size === 0) {
      const pwDumpOut = await runCommand(["pw-dump", "/usr/bin/pw-dump", "/bin/pw-dump"], []);
      if (pwDumpOut) {
        try {
          const parsed = JSON.parse(pwDumpOut) as unknown;
          if (Array.isArray(parsed)) {
            for (const node of parsed) {
              if (!node || typeof node !== "object") continue;
              const row = node as {
                type?: string;
                info?: {
                  props?: Record<string, unknown>;
                };
              };
              if (row.type !== "PipeWire:Interface:Node") continue;
              const props = row.info?.props;
              if (!props) continue;
              const mediaClass = typeof props["media.class"] === "string" ? props["media.class"] : "";
              if (mediaClass !== "Audio/Sink") continue;
              const sinkName = typeof props["node.name"] === "string" ? props["node.name"] : "";
              const sinkDesc =
                (typeof props["node.description"] === "string" ? props["node.description"] : "")
                || (typeof props["node.nick"] === "string" ? props["node.nick"] : "")
                || sinkName;
              if (sinkName) upsertSink(sinkName, sinkDesc);
            }
          }
        } catch {
          // ignore parse errors
        }
      }
    }

    if (sinks.size === 0) {
      const aplayOut = await runCommand(["aplay", "/usr/bin/aplay", "/bin/aplay"], ["-L"]);
      if (aplayOut) {
        const lines = aplayOut.split("\n");
        let currentName = "";
        for (const rawLine of lines) {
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

    const payload = Array.from(sinks.values()).sort((a, b) => a.description.localeCompare(b.description));
    return reply.send({ ok: true, sinks: payload });
  });

  app.post("/tts/speak", async (request, reply) => {
    const body = request.body as Record<string, unknown>;
    const text = String(body.text ?? "").trim();
    if (!text) return reply.status(400).send({ ok: false, error: "No text provided" });
    if (text.length > 500) return reply.status(400).send({ ok: false, error: "Text too long (max 500 chars)" });

    const result = await deps.speakTtsLocal(text);
    return reply.send(result);
  });

  app.get("/tts/engines", async (_request, reply) => {
    const engines: Array<{ id: string; name: string; available: boolean }> = [
      { id: "browser", name: "Browser (Web Speech API)", available: true }
    ];

    try {
      const cfg = await deps.readAiConfig();
      const baseUrl = (cfg.ttsBetterTtsBaseUrl || "http://127.0.0.1:7861").replace(/\/+$/, "");
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1500);
      const response = await fetch(`${baseUrl}/health`, { signal: controller.signal });
      clearTimeout(timer);
      engines.push({ id: "bettertts", name: "BetterTTS (Local HTTP)", available: response.ok });
    } catch {
      engines.push({ id: "bettertts", name: "BetterTTS (Local HTTP)", available: false });
    }

    engines.push({ id: "elevenlabs", name: "ElevenLabs (Cloud)", available: true });
    return reply.send({ ok: true, engines });
  });

  app.get("/overlay/config", async (_request, reply) => {
    const cfg = await deps.readOverlayConfig();
    return reply.send({ ok: true, config: cfg });
  });

  app.put("/overlay/config", async (request, reply) => {
    const body = request.body as Record<string, unknown>;
    const current = await deps.readOverlayConfig();
    const validPositions = ["top-left", "top-center", "top-right", "bottom-left", "bottom-center", "bottom-right", "center"];
    const validAnimations = ["fadeInUp", "slideDown", "slideLeft", "slideRight", "pop", "none"];
    const validFits = ["contain", "cover", "stretch"];
    const validAvatarFits = ["contain", "cover", "stretch"];
    const updated: OverlayConfig = {
      alertPosition: validPositions.includes(String(body.alertPosition)) ? String(body.alertPosition) : current.alertPosition,
      animationIn: validAnimations.includes(String(body.animationIn)) ? String(body.animationIn) : current.animationIn,
      alertBgColor: typeof body.alertBgColor === "string" && body.alertBgColor.trim() ? body.alertBgColor.trim() : current.alertBgColor,
      alertBorderColor: typeof body.alertBorderColor === "string" && body.alertBorderColor.trim() ? body.alertBorderColor.trim() : current.alertBorderColor,
      alertTextColor: typeof body.alertTextColor === "string" && body.alertTextColor.trim() ? body.alertTextColor.trim() : current.alertTextColor,
      alertFontSize: typeof body.alertFontSize === "number" ? Math.max(8, Math.min(48, Math.round(body.alertFontSize))) : current.alertFontSize,
      alertBorderRadius: typeof body.alertBorderRadius === "number" ? Math.max(0, Math.min(32, Math.round(body.alertBorderRadius))) : current.alertBorderRadius,
      alertDurationMs: typeof body.alertDurationMs === "number" ? Math.max(500, Math.min(30000, Math.round(body.alertDurationMs))) : current.alertDurationMs,
      jumpscareDurationMs: typeof body.jumpscareDurationMs === "number" ? Math.max(500, Math.min(30000, Math.round(body.jumpscareDurationMs))) : current.jumpscareDurationMs,
      jumpscareAudioOnly: typeof body.jumpscareAudioOnly === "boolean" ? body.jumpscareAudioOnly : current.jumpscareAudioOnly,
      jumpscareVolume: typeof body.jumpscareVolume === "number" ? Math.max(0, Math.min(1, body.jumpscareVolume)) : current.jumpscareVolume,
      jumpscareFit: validFits.includes(String(body.jumpscareFit)) ? String(body.jumpscareFit) : current.jumpscareFit,
      jumpscareBgColor: typeof body.jumpscareBgColor === "string" && body.jumpscareBgColor.trim() ? body.jumpscareBgColor.trim() : current.jumpscareBgColor,
      blockDurationMs: typeof body.blockDurationMs === "number" ? Math.max(500, Math.min(30000, Math.round(body.blockDurationMs))) : current.blockDurationMs,
      blockWidthPct: typeof body.blockWidthPct === "number" ? Math.max(0, Math.min(100, Math.round(body.blockWidthPct))) : current.blockWidthPct,
      blockHeightPct: typeof body.blockHeightPct === "number" ? Math.max(0, Math.min(100, Math.round(body.blockHeightPct))) : current.blockHeightPct,
      blockXPct: typeof body.blockXPct === "number" ? Math.max(0, Math.min(100, Math.round(body.blockXPct))) : current.blockXPct,
      blockYPct: typeof body.blockYPct === "number" ? Math.max(0, Math.min(100, Math.round(body.blockYPct))) : current.blockYPct,
      blockBgColor: typeof body.blockBgColor === "string" && body.blockBgColor.trim() ? body.blockBgColor.trim() : current.blockBgColor,
      blockText: typeof body.blockText === "string" ? body.blockText : current.blockText,
      blockFontSize: typeof body.blockFontSize === "number" ? Math.max(8, Math.min(128, Math.round(body.blockFontSize))) : current.blockFontSize,
      blockOpacity: typeof body.blockOpacity === "number" ? Math.max(0, Math.min(1, body.blockOpacity)) : current.blockOpacity,
      chatWidthPct: typeof body.chatWidthPct === "number" ? Math.max(10, Math.min(80, Math.round(body.chatWidthPct))) : current.chatWidthPct,
      chatHeightPct: typeof body.chatHeightPct === "number" ? Math.max(10, Math.min(90, Math.round(body.chatHeightPct))) : current.chatHeightPct,
      chatXPct: typeof body.chatXPct === "number" ? Math.max(0, Math.min(100, Math.round(body.chatXPct))) : current.chatXPct,
      chatYPct: typeof body.chatYPct === "number" ? Math.max(0, Math.min(100, Math.round(body.chatYPct))) : current.chatYPct,
      chatBgColor: typeof body.chatBgColor === "string" && body.chatBgColor.trim() ? body.chatBgColor.trim() : current.chatBgColor,
      chatBorderColor: typeof body.chatBorderColor === "string" && body.chatBorderColor.trim() ? body.chatBorderColor.trim() : current.chatBorderColor,
      chatTextColor: typeof body.chatTextColor === "string" && body.chatTextColor.trim() ? body.chatTextColor.trim() : current.chatTextColor,
      chatUsernameColor: typeof body.chatUsernameColor === "string" && body.chatUsernameColor.trim() ? body.chatUsernameColor.trim() : current.chatUsernameColor,
      chatMetaColor: typeof body.chatMetaColor === "string" && body.chatMetaColor.trim() ? body.chatMetaColor.trim() : current.chatMetaColor,
      chatFontSize: typeof body.chatFontSize === "number" ? Math.max(11, Math.min(28, Math.round(body.chatFontSize))) : current.chatFontSize,
      chatBorderRadius: typeof body.chatBorderRadius === "number" ? Math.max(0, Math.min(40, Math.round(body.chatBorderRadius))) : current.chatBorderRadius,
      chatTransparentBg: typeof body.chatTransparentBg === "boolean" ? body.chatTransparentBg : current.chatTransparentBg,
      chatFadeSecs: typeof body.chatFadeSecs === "number" ? Math.max(0, Math.min(300, body.chatFadeSecs)) : current.chatFadeSecs,
      audienceChatEnabled: typeof body.audienceChatEnabled === "boolean" ? body.audienceChatEnabled : current.audienceChatEnabled,
      broadcasterChatEnabled: typeof body.broadcasterChatEnabled === "boolean" ? body.broadcasterChatEnabled : current.broadcasterChatEnabled,
      avatarsEnabled: typeof body.avatarsEnabled === "boolean" ? body.avatarsEnabled : current.avatarsEnabled,
      avatarsBackgroundImage: typeof body.avatarsBackgroundImage === "string" ? body.avatarsBackgroundImage.trim() : current.avatarsBackgroundImage,
      avatarsBackgroundFit: validAvatarFits.includes(String(body.avatarsBackgroundFit)) ? String(body.avatarsBackgroundFit) : current.avatarsBackgroundFit,
      avatarsBackgroundSizePct: typeof body.avatarsBackgroundSizePct === "number" ? Math.max(10, Math.min(200, Math.round(body.avatarsBackgroundSizePct))) : current.avatarsBackgroundSizePct,
      avatarsBackgroundOpacity: typeof body.avatarsBackgroundOpacity === "number" ? Math.max(0, Math.min(1, body.avatarsBackgroundOpacity)) : current.avatarsBackgroundOpacity,
      avatarsSpriteSizePx: typeof body.avatarsSpriteSizePx === "number" ? Math.max(10, Math.min(160, Math.round(body.avatarsSpriteSizePx))) : current.avatarsSpriteSizePx,
      avatarsSpeedPxPerSec: typeof body.avatarsSpeedPxPerSec === "number" ? Math.max(10, Math.min(400, Math.round(body.avatarsSpeedPxPerSec))) : current.avatarsSpeedPxPerSec,
      avatarsLaneYPct: typeof body.avatarsLaneYPct === "number" ? Math.max(0, Math.min(100, Math.round(body.avatarsLaneYPct))) : current.avatarsLaneYPct,
      avatarsMaxViewers: typeof body.avatarsMaxViewers === "number" ? Math.max(1, Math.min(200, Math.round(body.avatarsMaxViewers))) : current.avatarsMaxViewers
    };
    await deps.writeOverlayConfig(updated);
    deps.broadcastOverlayEvent("overlay.config", updated as unknown as Record<string, unknown>);
    return reply.send({ ok: true, config: updated });
  });

  app.post("/overlay/test", async (request, reply) => {
    const body = request.body as Record<string, unknown>;
    const type = String(body.type ?? "media.image");
    const payload = (body.payload ?? {}) as Record<string, unknown>;
    deps.broadcastOverlayEvent(type, payload);
    return { ok: true, type, payload };
  });

  app.post("/overlay/refresh", async (_request, reply) => {
    deps.broadcastOverlayEvent("overlay.refresh", {});
    return reply.send({ ok: true });
  });
}
