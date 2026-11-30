import type { FastifyInstance } from "fastify";
import { spawn } from "node:child_process";
import { z } from "zod";
import type { StudioConfig, StudioProtocol, VeloraToken } from "../velora/store.js";

const studioOutputStartSchema = z.object({
  protocol: z.enum(["rtmp", "srt", "whip"]).optional(),
  endpoint: z.string().trim().optional(),
  streamKey: z.string().trim().optional(),
  srtPassphrase: z.string().trim().optional(),
  whipToken: z.string().trim().optional(),
  sceneId: z.string().trim().optional()
});

type StudioOutputState = {
  running: boolean;
  protocol?: StudioProtocol;
  target?: string;
  startedAt?: string;
  sceneId?: string;
  mode: "simulated-adapter" | "ffmpeg-adapter" | "whip-native-adapter";
  error?: string;
  ffmpegPid?: number;
  ffmpegLogTail?: string;
  framesEncoded?: number;
  droppedFrames?: number;
  currentFps?: number;
};

type StudioProtocolInfo = {
  protocol: StudioProtocol;
  supported: boolean;
  endpoint?: string;
  reason?: string;
};

export type RegisterStudioRoutesDeps = {
  readStudioConfig: () => Promise<StudioConfig>;
  writeStudioConfig: (config: StudioConfig) => Promise<void>;
  getToken: () => VeloraToken | null;
  refreshVeloraTokenIfNeeded: (force?: boolean) => Promise<boolean>;
  veloraAuthorizedRequest: (path: string, token: string, init?: RequestInit) => Promise<Response>;
  parseJsonBodySafe: (response: Response) => Promise<unknown>;
  fetchVeloraSetup: () => Promise<any>;
  chooseRecommendedProtocol: (protocols: StudioProtocolInfo[]) => StudioProtocol;
  autoResolveStudioTargetInputs: (protocol: StudioProtocol, input: {
    endpoint?: string;
    streamKey?: string;
    srtPassphrase?: string;
    whipToken?: string;
  }) => Promise<{
    endpoint?: string;
    streamKey?: string;
    srtPassphrase?: string;
    whipToken?: string;
  }>;
  buildStudioOutputTarget: (input: {
    protocol: StudioProtocol;
    endpoint?: string;
    streamKey?: string;
    srtPassphrase?: string;
    whipToken?: string;
  }) => { ok: true; target: string } | { ok: false; error: string };
  canRunGstreamer: () => Promise<boolean>;
  hasGstreamerPlugin: (name: string) => Promise<boolean>;
  startWhipNativeStudioOutput: (input: {
    endpoint: string;
    encoder: string;
    token?: string;
    width: number;
    height: number;
    fps: number;
    videoBitrateKbps: number;
    keyframeSec: number;
    sceneId?: string;
  }) => Promise<{ ok: true } | { ok: false; error: string }>;
  startFfmpegStudioOutput: (
    args: string[],
    metadata: { protocol: StudioProtocol; target: string; sceneId?: string }
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  stopStudioOutputProcess: () => void;
  getStudioOutputState: () => StudioOutputState;
  setStudioOutputState: (next: StudioOutputState) => void;
  broadcastRealtimeEvent: (type: string, payload: Record<string, unknown>) => void;
};

export function registerStudioRoutes(app: FastifyInstance, deps: RegisterStudioRoutesDeps): void {
  app.get("/studio/encoders", async (_request, reply) => {
    const encoders: { id: string; name: string; codec: string; type: "software" | "hardware" }[] = [];

    const discoverEncoderIds = (): Promise<Set<string>> =>
      new Promise((resolve) => {
        const child = spawn("ffmpeg", ["-hide_banner", "-encoders"], {
          stdio: ["ignore", "pipe", "ignore"]
        });
        let out = "";
        child.stdout.on("data", (chunk: Buffer) => {
          out += chunk.toString();
        });
        child.on("error", () => resolve(new Set<string>()));
        child.on("exit", () => {
          const ids = new Set<string>();
          for (const rawLine of out.split("\n")) {
            const line = rawLine.trim();
            if (!line.startsWith("V")) continue;
            const parts = line.split(/\s+/);
            const encoderId = parts.length >= 2 ? parts[1] : undefined;
            if (encoderId) {
              ids.add(encoderId);
            }
          }
          resolve(ids);
        });
      });

    let gpuVendor: "amd" | "nvidia" | "intel" | "unknown" = "unknown";
    try {
      const lspci = spawn("lspci", [], { stdio: ["ignore", "pipe", "ignore"] });
      let out = "";
      lspci.stdout.on("data", (chunk: Buffer) => { out += chunk.toString(); });
      await new Promise<void>((resolve) => { lspci.on("exit", () => resolve()); lspci.on("error", () => resolve()); });
      const lower = out.toLowerCase();
      if (lower.includes("nvidia")) gpuVendor = "nvidia";
      else if (lower.includes("amd") || lower.includes("radeon")) gpuVendor = "amd";
      else if (lower.includes("intel")) gpuVendor = "intel";
    } catch {
      // ignore
    }

    const knownEncoders: { id: string; name: string; codec: string; type: "software" | "hardware" }[] = [
      { id: "libx264", name: "x264 (CPU)", codec: "h264", type: "software" },
      { id: "h264_vaapi", name: "H.264 VAAPI", codec: "h264", type: "hardware" },
      { id: "h264_nvenc", name: "H.264 NVENC", codec: "h264", type: "hardware" },
      { id: "h264_amf", name: "H.264 AMF", codec: "h264", type: "hardware" },
      { id: "h264_qsv", name: "H.264 QuickSync", codec: "h264", type: "hardware" },
      { id: "h264_vulkan", name: "H.264 Vulkan", codec: "h264", type: "hardware" },
      { id: "libx265", name: "x265 (CPU)", codec: "hevc", type: "software" },
      { id: "hevc_vaapi", name: "HEVC VAAPI", codec: "hevc", type: "hardware" },
      { id: "hevc_nvenc", name: "HEVC NVENC", codec: "hevc", type: "hardware" },
      { id: "hevc_amf", name: "HEVC AMF", codec: "hevc", type: "hardware" },
      { id: "hevc_qsv", name: "HEVC QuickSync", codec: "hevc", type: "hardware" },
      { id: "hevc_vulkan", name: "HEVC Vulkan", codec: "hevc", type: "hardware" },
      { id: "av1_vaapi", name: "AV1 VAAPI", codec: "av1", type: "hardware" },
      { id: "av1_nvenc", name: "AV1 NVENC", codec: "av1", type: "hardware" },
      { id: "av1_amf", name: "AV1 AMF", codec: "av1", type: "hardware" },
      { id: "libsvtav1", name: "SVT-AV1 (CPU)", codec: "av1", type: "software" }
    ];

    const availableIds = await discoverEncoderIds();

    const encoderMatchesVendor = (
      encoderId: string,
      vendor: "amd" | "nvidia" | "intel" | "unknown"
    ): boolean => {
      if (vendor === "unknown") return true;
      if (encoderId.endsWith("_nvenc")) return vendor === "nvidia";
      if (encoderId.endsWith("_amf")) return vendor === "amd";
      if (encoderId.endsWith("_qsv")) return vendor === "intel";
      return true;
    };

    let amfRuntimeAvail = false;
    if (gpuVendor === "amd" || gpuVendor === "unknown") {
      amfRuntimeAvail = await new Promise<boolean>((resolve) => {
        const amfProbe = spawn("ffmpeg", [
          "-hide_banner", "-loglevel", "error",
          "-f", "lavfi", "-i", "nullsrc=duration=0",
          "-frames:v", "1", "-c:v", "hevc_amf", "-f", "null", "-"
        ], { stdio: ["ignore", "ignore", "pipe"] });
        let probeStderr = "";
        amfProbe.stderr.on("data", (chunk: Buffer) => { probeStderr += chunk.toString(); });
        amfProbe.on("exit", () => {
          const dllMissing = /DLL.+failed to open/i.test(probeStderr);
          resolve(!dllMissing);
        });
        amfProbe.on("error", () => resolve(false));
      });
    }

    for (const encoder of knownEncoders) {
      if (!availableIds.has(encoder.id)) continue;
      if (!encoderMatchesVendor(encoder.id, gpuVendor)) continue;
      if (encoder.id.endsWith("_amf") && !amfRuntimeAvail) continue;
      encoders.push(encoder);
    }

    return reply.send({ ok: true, gpuVendor, encoders });
  });

  app.get("/studio/config", async (_request, reply) => {
    const config = await deps.readStudioConfig();
    return reply.send({ ok: true, config });
  });

  app.put("/studio/config", async (request, reply) => {
    const body = request.body as Partial<StudioConfig>;
    if (typeof body !== "object" || body === null) {
      return reply.status(400).send({ ok: false, error: "Invalid body" });
    }

    const current = await deps.readStudioConfig();
    const resolvedActiveSceneId = typeof body.activeSceneId === "string" ? body.activeSceneId : current.activeSceneId;

    const next: StudioConfig = {
      enabled: typeof body.enabled === "boolean" ? body.enabled : current.enabled,
      ...(resolvedActiveSceneId ? { activeSceneId: resolvedActiveSceneId } : {}),
      scenes: Array.isArray(body.scenes)
        ? body.scenes
            .map((scene) => {
              const raw = scene as any;
              const id = String(raw?.id ?? "").trim();
              const name = String(raw?.name ?? "").trim();
              const items: StudioConfig["scenes"][number]["items"] = Array.isArray(raw?.items)
                ? raw.items
                    .filter((it: any) => typeof it?.sourceId === "string" && it.sourceId.trim())
                    .map((it: any) => ({
                      sourceId: String(it.sourceId).trim(),
                      transform: {
                        x: typeof it.transform?.x === "number" ? it.transform.x : 0,
                        y: typeof it.transform?.y === "number" ? it.transform.y : 0,
                        width: typeof it.transform?.width === "number" ? it.transform.width : 1920,
                        height: typeof it.transform?.height === "number" ? it.transform.height : 1080,
                        rotation: typeof it.transform?.rotation === "number" ? it.transform.rotation : 0,
                        visible: typeof it.transform?.visible === "boolean" ? it.transform.visible : true,
                        locked: typeof it.transform?.locked === "boolean" ? it.transform.locked : false,
                        crop: {
                          top: typeof it.transform?.crop?.top === "number" ? it.transform.crop.top : 0,
                          right: typeof it.transform?.crop?.right === "number" ? it.transform.crop.right : 0,
                          bottom: typeof it.transform?.crop?.bottom === "number" ? it.transform.crop.bottom : 0,
                          left: typeof it.transform?.crop?.left === "number" ? it.transform.crop.left : 0
                        }
                      }
                    }))
                : [];
              return { id, name, items };
            })
            .filter((scene) => scene.id && scene.name)
        : current.scenes,
      sources: Array.isArray(body.sources)
        ? body.sources
            .map((source) => ({
              id: String((source as any)?.id ?? "").trim(),
              name: String((source as any)?.name ?? "").trim(),
              type: (["game", "window", "display", "camera", "image", "text", "browser", "audio"] as const).includes((source as any)?.type)
                ? ((source as any).type as StudioConfig["sources"][number]["type"])
                : "window",
              enabled: Boolean((source as any)?.enabled ?? true),
              ...(String((source as any)?.captureSourceId ?? "").trim()
                ? { captureSourceId: String((source as any).captureSourceId).trim() }
                : {}),
              ...(typeof (source as any)?.settings === "object" && (source as any)?.settings
                ? { settings: (source as any).settings as Record<string, unknown> }
                : {})
            }))
            .filter((source) => source.id && source.name)
        : current.sources,
      output: {
        protocol: (["rtmp", "srt", "whip"] as const).includes(body.output?.protocol as any)
          ? (body.output?.protocol as StudioProtocol)
          : current.output.protocol,
        ...(typeof body.output?.endpoint === "string" ? { endpoint: body.output.endpoint } : current.output.endpoint ? { endpoint: current.output.endpoint } : {}),
        ...(typeof body.output?.streamKey === "string" ? { streamKey: body.output.streamKey } : current.output.streamKey ? { streamKey: current.output.streamKey } : {}),
        ...(typeof body.output?.srtPassphrase === "string" ? { srtPassphrase: body.output.srtPassphrase } : current.output.srtPassphrase ? { srtPassphrase: current.output.srtPassphrase } : {}),
        ...(typeof body.output?.whipToken === "string" ? { whipToken: body.output.whipToken } : current.output.whipToken ? { whipToken: current.output.whipToken } : {}),
        ...(typeof body.output?.encoder === "string" && body.output.encoder.trim()
          ? { encoder: body.output.encoder.trim() }
          : current.output.encoder
            ? { encoder: current.output.encoder }
            : {}),
        ...(typeof body.output?.width === "number"
          ? { width: Math.max(320, Math.min(3840, Math.round(body.output.width))) }
          : typeof current.output.width === "number"
            ? { width: current.output.width }
            : {}),
        ...(typeof body.output?.height === "number"
          ? { height: Math.max(180, Math.min(2160, Math.round(body.output.height))) }
          : typeof current.output.height === "number"
            ? { height: current.output.height }
            : {}),
        ...(typeof body.output?.fps === "number"
          ? { fps: Math.max(15, Math.min(120, Math.round(body.output.fps))) }
          : typeof current.output.fps === "number"
            ? { fps: current.output.fps }
            : {}),
        ...(typeof body.output?.videoBitrateKbps === "number"
          ? { videoBitrateKbps: Math.max(500, Math.min(50000, Math.round(body.output.videoBitrateKbps))) }
          : typeof current.output.videoBitrateKbps === "number"
            ? { videoBitrateKbps: current.output.videoBitrateKbps }
            : {}),
        ...(typeof body.output?.audioBitrateKbps === "number"
          ? { audioBitrateKbps: Math.max(64, Math.min(512, Math.round(body.output.audioBitrateKbps))) }
          : typeof current.output.audioBitrateKbps === "number"
            ? { audioBitrateKbps: current.output.audioBitrateKbps }
            : {}),
        ...(typeof body.output?.keyframeSec === "number"
          ? { keyframeSec: Math.max(1, Math.min(10, Math.round(body.output.keyframeSec))) }
          : typeof current.output.keyframeSec === "number"
            ? { keyframeSec: current.output.keyframeSec }
            : {})
      }
    };

    await deps.writeStudioConfig(next);
    return reply.send({ ok: true, config: next });
  });

  app.get("/studio/setup-debug", async (_request, reply) => {
    if (!deps.getToken()?.accessToken) {
      return reply.send({ ok: false, error: "Not authenticated", authenticated: false });
    }
    await deps.refreshVeloraTokenIfNeeded();
    const endpoints = [
      "/api/integrations/oauth/stream/setup",
      "/api/integrations/oauth/stream/info",
      "/api/integrations/oauth/stream/key",
      "/api/users/me/stream-info",
      "/api/dashboard/stream-manager",
      "/api/users/me"
    ];
    const results: Record<string, unknown> = {};
    for (const ep of endpoints) {
      try {
        const resp = await deps.veloraAuthorizedRequest(ep, deps.getToken()!.accessToken);
        results[ep] = {
          status: resp.status,
          ok: resp.ok,
          body: resp.ok ? await deps.parseJsonBodySafe(resp) : await resp.text()
        };
      } catch (e: unknown) {
        results[ep] = { error: String(e) };
      }
    }
    return reply.send({ ok: true, authenticated: true, results });
  });

  app.get("/studio/protocols", async (_request, reply) => {
    const studioConfig = await deps.readStudioConfig();

    if (!deps.getToken()?.accessToken) {
      const configuredKey = typeof studioConfig.output.streamKey === "string" ? studioConfig.output.streamKey.trim() : "";
      const hasConfiguredKey = configuredKey && configuredKey.length >= 6;
      const protocols: StudioProtocolInfo[] = [
        { protocol: "rtmp", supported: true, reason: "Default desktop fallback" },
        hasConfiguredKey
          ? { protocol: "srt", supported: true, endpoint: `srt://publish.velora.tv:9999?streamid=default/live/${configuredKey}&mode=caller` }
          : { protocol: "srt", supported: false, reason: "Connect Velora account or provide stream key in settings" },
        hasConfiguredKey
          ? { protocol: "whip", supported: true, endpoint: `https://publish.velora.tv:3334/live/${configuredKey}/whip` }
          : { protocol: "whip", supported: false, reason: "Connect Velora account or provide stream key in settings" }
      ];
      return reply.send({ ok: true, protocols, recommended: deps.chooseRecommendedProtocol(protocols) });
    }

    await deps.refreshVeloraTokenIfNeeded();
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Session expired. Reconnect your Velora account." });
    }

    const { rtmpBase, srtBase, rawWhipUrl, streamKey: apiKey } = await deps.fetchVeloraSetup();
    const configuredKey2 = typeof studioConfig.output.streamKey === "string" ? studioConfig.output.streamKey.trim() : "";
    const streamKey = apiKey ?? (configuredKey2 && configuredKey2.length >= 6 ? configuredKey2 : undefined);

    const whipEndpoint = streamKey
      ? (rawWhipUrl
          ? rawWhipUrl.replace(/\/live\/[^/]+\/whip/, `/live/${streamKey}/whip`)
          : `https://publish.velora.tv:3334/live/${streamKey}/whip`)
      : "";

    const noKeyReason = "Stream key not available from Velora account — check your stream settings at velora.tv.";

    const protocols: StudioProtocolInfo[] = [
      { protocol: "rtmp", supported: true, ...(rtmpBase ? { endpoint: rtmpBase } : {}) },
      srtBase
        ? streamKey
          ? { protocol: "srt", supported: true, endpoint: `${srtBase}?streamid=default/live/${streamKey}&mode=caller` }
          : { protocol: "srt", supported: false, reason: noKeyReason }
        : { protocol: "srt", supported: false, reason: "Detection failed" },
      whipEndpoint
        ? { protocol: "whip", supported: true, endpoint: whipEndpoint }
        : { protocol: "whip", supported: false, reason: noKeyReason }
    ];

    return reply.send({ ok: true, protocols, recommended: deps.chooseRecommendedProtocol(protocols) });
  });

  app.get("/studio/output/status", async (_request, reply) => {
    return reply.send({ ok: true, output: deps.getStudioOutputState() });
  });

  app.post("/studio/output/start", async (request, reply) => {
    const body = studioOutputStartSchema.parse(request.body);
    const config = await deps.readStudioConfig();

    const protocol = body.protocol ?? config.output.protocol;
    const autoResolvedInput = await deps.autoResolveStudioTargetInputs(protocol, {
      ...(body.endpoint ?? config.output.endpoint ? { endpoint: body.endpoint ?? config.output.endpoint } : {}),
      ...(body.streamKey ?? config.output.streamKey ? { streamKey: body.streamKey ?? config.output.streamKey } : {}),
      ...(body.srtPassphrase ?? config.output.srtPassphrase
        ? { srtPassphrase: body.srtPassphrase ?? config.output.srtPassphrase }
        : {}),
      ...(body.whipToken ?? config.output.whipToken ? { whipToken: body.whipToken ?? config.output.whipToken } : {})
    });

    const resolved = deps.buildStudioOutputTarget({
      protocol,
      ...(autoResolvedInput.endpoint ? { endpoint: autoResolvedInput.endpoint } : {}),
      ...(autoResolvedInput.streamKey ? { streamKey: autoResolvedInput.streamKey } : {}),
      ...(autoResolvedInput.srtPassphrase ? { srtPassphrase: autoResolvedInput.srtPassphrase } : {}),
      ...(autoResolvedInput.whipToken ? { whipToken: autoResolvedInput.whipToken } : {})
    });

    if (!resolved.ok) {
      deps.stopStudioOutputProcess();
      const failedState: StudioOutputState = {
        running: false,
        mode: "simulated-adapter",
        protocol,
        ...(body.sceneId ? { sceneId: body.sceneId } : config.activeSceneId ? { sceneId: config.activeSceneId } : {}),
        error: resolved.error
      };
      deps.setStudioOutputState(failedState);
      deps.broadcastRealtimeEvent("studio.output.status", failedState as unknown as Record<string, unknown>);
      return reply.status(400).send({ ok: false, error: resolved.error, output: failedState });
    }

    const resolvedSceneId = body.sceneId ? body.sceneId : config.activeSceneId;
    const width = Math.max(320, Math.min(3840, Math.round(config.output.width ?? 1280)));
    const height = Math.max(180, Math.min(2160, Math.round(config.output.height ?? 720)));
    const fps = Math.max(15, Math.min(120, Math.round(config.output.fps ?? 30)));
    const videoBitrateKbps = Math.max(500, Math.min(50000, Math.round(config.output.videoBitrateKbps ?? 4500)));
    const audioBitrateKbps = Math.max(64, Math.min(512, Math.round(config.output.audioBitrateKbps ?? 128)));
    const keyframeSec = Math.max(1, Math.min(10, Math.round(config.output.keyframeSec ?? 2)));
    const gop = Math.max(1, fps * keyframeSec);
    const encoder = config.output.encoder?.trim() || "libx264";
    const captureDisplay = (process.env.VELORA_CAPTURE_DISPLAY ?? process.env.DISPLAY ?? "").trim();
    const captureOffset = (process.env.VELORA_CAPTURE_OFFSET ?? "0,0").trim();
    const audioSourceName = (process.env.VELORA_AUDIO_SOURCE ?? "default").trim();
    const captureAudioEnabled = audioSourceName.toLowerCase() !== "none";

    if (!captureDisplay) {
      const msg = "Desktop capture display is not configured. Set DISPLAY or VELORA_CAPTURE_DISPLAY.";
      const failedState: StudioOutputState = {
        running: false,
        mode: "ffmpeg-adapter",
        protocol,
        target: resolved.target,
        ...(resolvedSceneId ? { sceneId: resolvedSceneId } : {}),
        error: msg
      };
      deps.setStudioOutputState(failedState);
      deps.broadcastRealtimeEvent("studio.output.status", failedState as unknown as Record<string, unknown>);
      return reply.status(500).send({ ok: false, error: msg, output: failedState });
    }

    const captureInputArgs = [
      "-f", "x11grab",
      "-framerate", String(fps),
      "-video_size", `${width}x${height}`,
      "-thread_queue_size", "1024",
      "-i", `${captureDisplay}+${captureOffset}`
    ];

    const captureAudioArgs = captureAudioEnabled
      ? ["-f", "pulse", "-thread_queue_size", "1024", "-i", audioSourceName || "default"]
      : [];

    function buildEncoderArgs(enc: string): string[] {
      const isVaapi = enc.endsWith("_vaapi");
      const isNvenc = enc.endsWith("_nvenc");
      const isAmf = enc.endsWith("_amf");
      const isQsv = enc.endsWith("_qsv");
      const isVulkan = enc.endsWith("_vulkan");

      if (isVaapi) {
        return [
          "-vaapi_device", "/dev/dri/renderD128",
          ...captureInputArgs,
          ...captureAudioArgs,
          "-vf", "format=nv12,hwupload",
          "-c:v", enc,
          "-b:v", `${videoBitrateKbps}k`,
          "-maxrate", `${videoBitrateKbps}k`,
          "-g", String(gop)
        ];
      }
      if (isNvenc) {
        return [
          ...captureInputArgs,
          ...captureAudioArgs,
          "-c:v", enc,
          "-preset", "p4",
          "-tune", "ll",
          "-pix_fmt", "yuv420p",
          "-r", String(fps),
          "-b:v", `${videoBitrateKbps}k`,
          "-maxrate", `${videoBitrateKbps}k`,
          "-bufsize", `${videoBitrateKbps * 2}k`,
          "-g", String(gop)
        ];
      }
      if (isAmf) {
        return [
          ...captureInputArgs,
          ...captureAudioArgs,
          "-c:v", enc,
          "-usage", "ultralowlatency",
          "-pix_fmt", "yuv420p",
          "-r", String(fps),
          "-b:v", `${videoBitrateKbps}k`,
          "-maxrate", `${videoBitrateKbps}k`,
          "-g", String(gop)
        ];
      }
      if (isQsv) {
        return [
          ...captureInputArgs,
          ...captureAudioArgs,
          "-c:v", enc,
          "-preset", "veryfast",
          "-pix_fmt", "yuv420p",
          "-r", String(fps),
          "-b:v", `${videoBitrateKbps}k`,
          "-maxrate", `${videoBitrateKbps}k`,
          "-g", String(gop)
        ];
      }
      if (isVulkan) {
        return [
          ...captureInputArgs,
          ...captureAudioArgs,
          "-c:v", enc,
          "-pix_fmt", "yuv420p",
          "-r", String(fps),
          "-b:v", `${videoBitrateKbps}k`,
          "-g", String(gop)
        ];
      }
      return [
        ...captureInputArgs,
        ...captureAudioArgs,
        "-c:v", enc,
        ...(enc === "libx264" || enc === "libx265" ? ["-preset", "veryfast"] : []),
        ...(enc === "libx264" ? ["-tune", "zerolatency"] : []),
        "-pix_fmt", "yuv420p",
        "-r", String(fps),
        "-b:v", `${videoBitrateKbps}k`,
        "-maxrate", `${videoBitrateKbps}k`,
        "-bufsize", `${videoBitrateKbps * 2}k`,
        "-g", String(gop)
      ];
    }

    const codecOf = (enc: string): "h264" | "hevc" | "av1" | "other" => {
      if (enc.startsWith("libx264") || enc.startsWith("h264_")) return "h264";
      if (enc.startsWith("libx265") || enc.startsWith("hevc_")) return "hevc";
      if (enc.startsWith("libsvtav1") || enc.startsWith("av1_")) return "av1";
      return "other";
    };

    let started: { ok: true } | { ok: false; error: string };
    if (protocol === "whip") {
      const gstreamerAvail = await deps.canRunGstreamer();
      const whipPluginAvail = gstreamerAvail && await deps.hasGstreamerPlugin("whipclientsink");
      if (whipPluginAvail) {
        const whipToken = body.whipToken ?? config.output.whipToken ?? deps.getToken()?.accessToken ?? undefined;
        started = await deps.startWhipNativeStudioOutput({
          endpoint: resolved.target,
          encoder,
          ...(whipToken ? { token: whipToken } : {}),
          width,
          height,
          fps,
          videoBitrateKbps,
          keyframeSec,
          ...(resolvedSceneId ? { sceneId: resolvedSceneId } : {})
        });
      } else {
        if (codecOf(encoder) !== "h264") {
          started = {
            ok: false,
            error: `FFmpeg's WHIP muxer only supports H.264 (selected: ${encoder}). Switch to SRT to stream HEVC/AV1, or install gst-plugin-rs for GStreamer WHIP support.`
          };
        } else {
          started = await deps.startFfmpegStudioOutput([
            "-hide_banner", "-loglevel", "warning", "-re",
            ...buildEncoderArgs(encoder),
            ...(captureAudioEnabled ? ["-c:a", "aac", "-b:a", `${audioBitrateKbps}k`] : ["-an"]),
            "-f", "whip",
            resolved.target
          ], { protocol, target: resolved.target, ...(resolvedSceneId ? { sceneId: resolvedSceneId } : {}) });
        }
      }
    } else {
      const rtmpVideoTag = protocol === "rtmp"
        ? codecOf(encoder) === "hevc" ? ["-tag:v", "hvc1"]
        : codecOf(encoder) === "av1" ? ["-tag:v", "av01"]
        : []
        : [];
      started = await deps.startFfmpegStudioOutput([
        "-hide_banner",
        "-loglevel",
        "warning",
        "-re",
        ...buildEncoderArgs(encoder),
        ...rtmpVideoTag,
        ...(captureAudioEnabled ? ["-c:a", "aac", "-b:a", `${audioBitrateKbps}k`] : ["-an"]),
        ...(protocol === "rtmp" ? ["-f", "flv"] : ["-f", "mpegts"]),
        resolved.target
      ], {
        protocol,
        target: resolved.target,
        ...(resolvedSceneId ? { sceneId: resolvedSceneId } : {})
      });
    }

    if (!started.ok) {
      const failedState: StudioOutputState = {
        running: false,
        mode: protocol === "whip" ? "whip-native-adapter" : "ffmpeg-adapter",
        protocol,
        target: resolved.target,
        ...(resolvedSceneId ? { sceneId: resolvedSceneId } : {}),
        error: started.error
      };
      deps.setStudioOutputState(failedState);
      deps.broadcastRealtimeEvent("studio.output.status", failedState as unknown as Record<string, unknown>);
      return reply.status(500).send({ ok: false, error: started.error, output: failedState });
    }

    deps.broadcastRealtimeEvent("studio.output.status", deps.getStudioOutputState() as unknown as Record<string, unknown>);
    return reply.send({ ok: true, output: deps.getStudioOutputState() });
  });

  app.post("/studio/output/stop", async (_request, reply) => {
    deps.stopStudioOutputProcess();
    const current = deps.getStudioOutputState();
    const nextState: StudioOutputState = {
      running: false,
      mode: current.mode,
      ...(current.protocol ? { protocol: current.protocol } : {}),
      ...(current.target ? { target: current.target } : {}),
      ...(current.sceneId ? { sceneId: current.sceneId } : {}),
      ...(current.ffmpegLogTail ? { ffmpegLogTail: current.ffmpegLogTail } : {})
    };

    deps.setStudioOutputState(nextState);
    deps.broadcastRealtimeEvent("studio.output.status", nextState as unknown as Record<string, unknown>);
    return reply.send({ ok: true, output: nextState });
  });
}
