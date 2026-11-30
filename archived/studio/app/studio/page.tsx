"use client";

import {
  detectStudioProtocols,
  getStudioConfig,
  getStudioOutputStatus,
  saveStudioConfig,
  startStudioOutput,
  stopStudioOutput,
  type SceneItem,
  type SceneItemTransform,
  type StudioConfig,
  type StudioOutputState,
  type StudioProtocol,
  type StudioProtocolInfo,
  type StudioSource,
  type StudioSourceType
} from "@/lib/api";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type CaptureSource = {
  id: string;
  name: string;
  kind: "window" | "display";
  thumbnailDataUrl: string | null;
};

type DesktopBridge = {
  platform?: string;
  displayServer?: "wayland" | "x11";
  listCaptureSources?: () => Promise<CaptureSource[]>;
  setPreferredCaptureSource?: (sourceId: string) => Promise<boolean>;
};

function makeDefaultTransform(w = 1280, h = 720): SceneItemTransform {
  return { x: 0, y: 0, width: w, height: h, rotation: 0, visible: true, locked: false, crop: { top: 0, right: 0, bottom: 0, left: 0 } };
}

function makeDefaultConfig(): StudioConfig {
  return {
    enabled: false,
    activeSceneId: "scene-main",
    scenes: [{ id: "scene-main", name: "Main Scene", items: [] }],
    sources: [],
    output: { protocol: "rtmp", width: 1280, height: 720, fps: 30 }
  };
}

export default function StudioPage(): React.ReactElement {
  const [config, setConfig] = useState<StudioConfig>(makeDefaultConfig());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [protocols, setProtocols] = useState<StudioProtocolInfo[]>([]);
  const [recommended, setRecommended] = useState<StudioProtocol>("rtmp");
  const [detectingProtocols, setDetectingProtocols] = useState(false);

  const [captureSources, setCaptureSources] = useState<CaptureSource[]>([]);
  const [refreshingCaptureSources, setRefreshingCaptureSources] = useState(false);
  const [audioInputs, setAudioInputs] = useState<Array<{ deviceId: string; label: string }>>([]);

  const [newSceneName, setNewSceneName] = useState("");
  const [showAddSourceModal, setShowAddSourceModal] = useState(false);
  const [sourceDraftType, setSourceDraftType] = useState<StudioSourceType>("game");
  const [sourceDraftName, setSourceDraftName] = useState("Game Capture");
  const [sourceDraftCaptureSourceId, setSourceDraftCaptureSourceId] = useState("");
  const [sourceDraftAudioMode, setSourceDraftAudioMode] = useState<"system" | "microphone">("system");
  const [sourceDraftAudioDeviceId, setSourceDraftAudioDeviceId] = useState("");
  const [sourceDraftIncludeSystemAudio, setSourceDraftIncludeSystemAudio] = useState(true);

  const [previewError, setPreviewError] = useState<string | null>(null);

  const [outputBusy, setOutputBusy] = useState(false);
  const [outputState, setOutputState] = useState<StudioOutputState | null>(null);

  const [leftPanelTab, setLeftPanelTab] = useState<"scenes" | "sources">("scenes");
  const [outputCollapsed, setOutputCollapsed] = useState(false);

  /* Canvas compositor state */
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sourceVideoRefs = useRef<Map<string, HTMLVideoElement>>(new Map());
  const sourceStreamsRef = useRef<Map<string, MediaStream>>(new Map());
  const compositorRunning = useRef(false);
  const compositorFrameId = useRef(0);
  const [selectedItemSourceId, setSelectedItemSourceId] = useState<string | null>(null);
  const dragRef = useRef<{ sourceId: string; startX: number; startY: number; origX: number; origY: number; mode: "move" | "resize-br" } | null>(null);
  const desktopBridge = (window as unknown as { veloraDesktop?: DesktopBridge }).veloraDesktop;
  const usePortalCapture = desktopBridge?.platform === "linux" && desktopBridge?.displayServer === "wayland";

  const activeScene = useMemo(
    () => config.scenes.find((scene) => scene.id === config.activeSceneId) ?? config.scenes[0] ?? null,
    [config]
  );

  /* ---- Compositor render loop ---- */
  const canvasW = config.output.width ?? 1280;
  const canvasH = config.output.height ?? 720;

  const renderFrame = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.fillStyle = "#0a0a0f";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const items = activeScene?.items ?? [];
    for (const item of items) {
      if (!item.transform.visible) continue;
      const videoEl = sourceVideoRefs.current.get(item.sourceId);
      if (!videoEl || videoEl.readyState < 2) continue;
      const { x, y, width, height, rotation, crop } = item.transform;
      const sx = crop.left;
      const sy = crop.top;
      const sw = Math.max(1, videoEl.videoWidth - crop.left - crop.right);
      const sh = Math.max(1, videoEl.videoHeight - crop.top - crop.bottom);
      ctx.save();
      if (rotation !== 0) {
        const cx = x + width / 2;
        const cy = y + height / 2;
        ctx.translate(cx, cy);
        ctx.rotate((rotation * Math.PI) / 180);
        ctx.translate(-cx, -cy);
      }
      ctx.drawImage(videoEl, sx, sy, sw, sh, x, y, width, height);
      ctx.restore();
    }

    // Draw selection bounding box
    if (selectedItemSourceId) {
      const sel = items.find((it) => it.sourceId === selectedItemSourceId);
      if (sel) {
        const { x, y, width, height } = sel.transform;
        ctx.save();
        ctx.strokeStyle = "#f59e0b";
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 3]);
        ctx.strokeRect(x, y, width, height);
        ctx.setLineDash([]);
        // Resize handle (bottom-right)
        const hs = 10;
        ctx.fillStyle = "#f59e0b";
        ctx.fillRect(x + width - hs, y + height - hs, hs, hs);
        ctx.restore();
      }
    }
  }, [activeScene, selectedItemSourceId, canvasW, canvasH]);

  useEffect(() => {
    compositorRunning.current = true;
    function loop() {
      if (!compositorRunning.current) return;
      renderFrame();
      compositorFrameId.current = requestAnimationFrame(loop);
    }
    compositorFrameId.current = requestAnimationFrame(loop);
    return () => {
      compositorRunning.current = false;
      cancelAnimationFrame(compositorFrameId.current);
    };
  }, [renderFrame]);

  /* ---- Stream helpers ---- */
  function attachStream(sourceId: string, stream: MediaStream): void {
    sourceStreamsRef.current.set(sourceId, stream);
    const video = document.createElement("video");
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    void video.play();
    sourceVideoRefs.current.set(sourceId, video);
    stream.getTracks().forEach((t) => {
      t.onended = () => {
        sourceStreamsRef.current.delete(sourceId);
        sourceVideoRefs.current.delete(sourceId);
      };
    });
  }

  /* ---- Auto-acquire streams for visual sources in the active scene ---- */
  useEffect(() => {
    if (!activeScene) return;
    const needed = new Set<string>();
    for (const item of activeScene.items) {
      const src = config.sources.find((s) => s.id === item.sourceId);
      if (!src) continue;
      if (src.type === "display" || src.type === "window" || src.type === "game") {
        // On Wayland we use getDisplayMedia (requires user gesture), so only track
        // sources that already have a captureSourceId for auto-acquire.
        if (usePortalCapture || src.captureSourceId) {
          needed.add(item.sourceId);
        }
      }
    }
    // Remove stale streams
    for (const [id, stream] of sourceStreamsRef.current) {
      if (!needed.has(id)) {
        stream.getTracks().forEach((t) => t.stop());
        sourceStreamsRef.current.delete(id);
        const el = sourceVideoRefs.current.get(id);
        if (el) { el.srcObject = null; sourceVideoRefs.current.delete(id); }
      }
    }
    // Acquire missing streams (Wayland uses getDisplayMedia from user gesture)
    if (!usePortalCapture) {
      for (const sourceId of needed) {
        if (sourceStreamsRef.current.has(sourceId)) continue;
        const src = config.sources.find((s) => s.id === sourceId);
        if (!src?.captureSourceId) continue;
        acquireSourceStream(sourceId, src.captureSourceId);
      }
    }
  }, [activeScene?.items, config.sources]);

  async function acquireSourceStream(sourceId: string, captureId: string): Promise<void> {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          mandatory: {
            chromeMediaSource: "desktop",
            chromeMediaSourceId: captureId,
            maxWidth: 1920,
            maxHeight: 1080,
            maxFrameRate: 30
          }
        } as any
      } as any);
      attachStream(sourceId, stream);
    } catch {
      setPreviewError(`Failed to capture source ${sourceId}`);
    }
  }

  /** On Linux, use getDisplayMedia (PipeWire portal) — must be called from a user gesture. */
  async function captureViaPortal(sourceId: string): Promise<boolean> {
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { width: { max: 1920 }, height: { max: 1080 }, frameRate: { max: 30 } },
        audio: false
      });
      attachStream(sourceId, stream);
      setPreviewError(null);
      return true;
    } catch {
      setPreviewError("Screen sharing was cancelled or unavailable.");
      return false;
    }
  }

  function stopAllStreams(): void {
    for (const [id, stream] of sourceStreamsRef.current) {
      stream.getTracks().forEach((t) => t.stop());
      const el = sourceVideoRefs.current.get(id);
      if (el) el.srcObject = null;
    }
    sourceStreamsRef.current.clear();
    sourceVideoRefs.current.clear();
  }

  useEffect(() => {
    void bootstrap();
  }, []);

  async function bootstrap(): Promise<void> {
    setLoading(true);
    setError(null);
    try {
      const [studioConfig, protocolData] = await Promise.all([getStudioConfig(), detectStudioProtocols()]);
      setConfig(studioConfig);
      setProtocols(protocolData.protocols);
      setRecommended(protocolData.recommended);
      const status = await getStudioOutputStatus();
      setOutputState(status);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load studio config");
    } finally {
      setLoading(false);
    }
  }

  /* ---- Canvas mouse interaction for select / drag / resize ---- */
  function canvasToScene(clientX: number, clientY: number): { x: number; y: number } | null {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * canvas.width,
      y: ((clientY - rect.top) / rect.height) * canvas.height
    };
  }

  function handleCanvasMouseDown(e: React.MouseEvent<HTMLCanvasElement>): void {
    const pt = canvasToScene(e.clientX, e.clientY);
    if (!pt || !activeScene) return;
    // Hit test in reverse order (top-most first)
    const items = [...activeScene.items].reverse();
    for (const item of items) {
      if (!item.transform.visible) continue;
      const { x, y, width, height } = item.transform;
      if (pt.x >= x && pt.x <= x + width && pt.y >= y && pt.y <= y + height) {
        setSelectedItemSourceId(item.sourceId);
        if (item.transform.locked) return;
        // Check if near bottom-right corner (resize handle)
        const hs = 18 * (canvasRef.current!.width / canvasRef.current!.getBoundingClientRect().width);
        const isResize = pt.x >= x + width - hs && pt.y >= y + height - hs;
        dragRef.current = {
          sourceId: item.sourceId,
          startX: pt.x,
          startY: pt.y,
          origX: item.transform.x,
          origY: item.transform.y,
          mode: isResize ? "resize-br" : "move"
        };
        return;
      }
    }
    setSelectedItemSourceId(null);
  }

  function handleCanvasMouseMove(e: React.MouseEvent<HTMLCanvasElement>): void {
    const drag = dragRef.current;
    if (!drag) return;
    const pt = canvasToScene(e.clientX, e.clientY);
    if (!pt) return;
    const dx = pt.x - drag.startX;
    const dy = pt.y - drag.startY;
    setConfig((prev) => ({
      ...prev,
      scenes: prev.scenes.map((scene) => {
        if (scene.id !== activeScene?.id) return scene;
        return {
          ...scene,
          items: scene.items.map((item) => {
            if (item.sourceId !== drag.sourceId) return item;
            if (drag.mode === "move") {
              return { ...item, transform: { ...item.transform, x: Math.round(drag.origX + dx), y: Math.round(drag.origY + dy) } };
            }
            // resize-br
            const origItem = activeScene?.items.find((it) => it.sourceId === drag.sourceId);
            const origW = origItem?.transform.width ?? 1280;
            const origH = origItem?.transform.height ?? 720;
            return {
              ...item,
              transform: {
                ...item.transform,
                width: Math.max(32, Math.round(origW + dx)),
                height: Math.max(32, Math.round(origH + dy))
              }
            };
          })
        };
      })
    }));
  }

  function handleCanvasMouseUp(): void {
    dragRef.current = null;
  }

  async function startOutput(): Promise<void> {
    setOutputBusy(true);
    setError(null);
    try {
      const output = await startStudioOutput({
        protocol: config.output.protocol,
        ...(config.output.endpoint ? { endpoint: config.output.endpoint } : {}),
        ...(config.output.streamKey ? { streamKey: config.output.streamKey } : {}),
        ...(config.output.srtPassphrase ? { srtPassphrase: config.output.srtPassphrase } : {}),
        ...(config.output.whipToken ? { whipToken: config.output.whipToken } : {}),
        ...(config.activeSceneId ? { sceneId: config.activeSceneId } : {})
      });
      setOutputState(output);
      setNotice("Studio output started");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start output");
    } finally {
      setOutputBusy(false);
    }
  }

  async function stopOutput(): Promise<void> {
    setOutputBusy(true);
    setError(null);
    try {
      const output = await stopStudioOutput();
      setOutputState(output);
      setNotice("Studio output stopped");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to stop output");
    } finally {
      setOutputBusy(false);
    }
  }

  async function refreshCaptureSources(): Promise<CaptureSource[]> {
    setRefreshingCaptureSources(true);
    setPreviewError(null);
    try {
      const desktop = (window as unknown as { veloraDesktop?: DesktopBridge }).veloraDesktop;
      if (!desktop?.listCaptureSources) {
        setCaptureSources([]);
        return [];
      }
      const sources = await desktop.listCaptureSources();
      const resolved = Array.isArray(sources) ? sources : [];
      setCaptureSources(resolved);
      return resolved;
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : "Failed to scan capture sources");
      setCaptureSources([]);
      return [];
    } finally {
      setRefreshingCaptureSources(false);
    }
  }

  async function refreshAudioInputs(): Promise<void> {
    if (!navigator.mediaDevices?.enumerateDevices) {
      setAudioInputs([]);
      return;
    }

    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices
        .filter((device) => device.kind === "audioinput")
        .map((device, index) => ({
          deviceId: device.deviceId,
          label: device.label || `Microphone ${index + 1}`
        }));
      setAudioInputs(inputs);
      if (!sourceDraftAudioDeviceId && inputs[0]?.deviceId) {
        setSourceDraftAudioDeviceId(inputs[0].deviceId);
      }
    } catch {
      setAudioInputs([]);
    }
  }

  function isLikelyGameWindow(source: CaptureSource): boolean {
    if (source.kind !== "window") return false;
    const name = source.name.toLowerCase();
    // Common game window indicators
    const gameKeywords = [
      "steam", "epic", "unity", "unreal", "godot", "game",
      "overwatch", "valorant", "counter-strike", "dota", "league",
      "minecraft", "roblox", "fortnite", "apex", "warzone",
      "vulkan", "opengl", "directx",
      // Common window managers/wrappers
      "proton", "wine", "lutris"
    ];
    return gameKeywords.some(keyword => name.includes(keyword));
  }

  function getGameWindowsFirst(sources: CaptureSource[]): CaptureSource[] {
    const games = sources.filter(isLikelyGameWindow);
    const others = sources.filter((source) => !isLikelyGameWindow(source));
    return [...games, ...others];
  }

  async function addAutoGameCaptureSource(): Promise<void> {
    if (usePortalCapture) {
      const sourceId = `source-${Date.now()}`;
      const ok = await captureViaPortal(sourceId);
      if (!ok) return;
      const source: StudioSource = { id: sourceId, name: "Game Capture", type: "game", enabled: true };
      setConfig((prev) => ({
        ...prev,
        sources: [...prev.sources, source],
        scenes: prev.scenes.map((scene) =>
          scene.id === prev.activeSceneId
            ? { ...scene, items: [...scene.items.filter((it) => it.sourceId !== source.id), { sourceId: source.id, transform: makeDefaultTransform(canvasW, canvasH) }] }
            : scene
        )
      }));
      setNotice("Game Capture added.");
      return;
    }

    const available = captureSources.length > 0 ? captureSources : await refreshCaptureSources();
    if (available.length === 0) {
      setPreviewError("No capturable windows/displays found. Open a game first, then refresh captures.");
      return;
    }

    const gamesFirst = getGameWindowsFirst(available);
    const inUseIds = new Set(config.sources.map((source) => source.captureSourceId).filter(Boolean));
    
    const pick =
      gamesFirst.find((source) => !inUseIds.has(source.id))
      ?? gamesFirst[0]
      ?? null;

    if (!pick) {
      setPreviewError("No capture source available for auto game capture.");
      return;
    }

    const source: StudioSource = {
      id: `source-${Date.now()}`,
      name: `Game Capture · ${pick.name}`,
      type: "game",
      enabled: true,
      captureSourceId: pick.id
    };

    setConfig((prev) => ({
      ...prev,
      sources: [...prev.sources, source],
      scenes: prev.scenes.map((scene) =>
        scene.id === prev.activeSceneId
          ? { ...scene, items: [...scene.items.filter((it) => it.sourceId !== source.id), { sourceId: source.id, transform: makeDefaultTransform(canvasW, canvasH) }] }
          : scene
      )
    }));

    setNotice(`Auto capture added: ${pick.name}`);
    setPreviewError(null);
  }

  async function runProtocolDetection(): Promise<void> {
    setDetectingProtocols(true);
    setError(null);
    try {
      const result = await detectStudioProtocols();
      setProtocols(result.protocols);
      setRecommended(result.recommended);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Protocol detection failed");
    } finally {
      setDetectingProtocols(false);
    }
  }

  async function persistConfig(): Promise<void> {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await saveStudioConfig(config);
      setConfig(saved);
      setNotice("Studio configuration saved");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  function addScene(): void {
    const name = newSceneName.trim();
    if (!name) return;

    const id = `scene-${Date.now()}`;
    setConfig((prev) => ({
      ...prev,
      scenes: [...prev.scenes, { id, name, items: [] }],
      activeSceneId: id
    }));
    setNewSceneName("");
  }

  function removeScene(sceneId: string): void {
    setConfig((prev) => {
      const nextScenes = prev.scenes.filter((scene) => scene.id !== sceneId);
      const fallback = nextScenes[0]?.id;
      const resolvedActiveSceneId = nextScenes.some((scene) => scene.id === prev.activeSceneId)
        ? prev.activeSceneId
        : fallback;
      return {
        ...prev,
        scenes: nextScenes.length > 0 ? nextScenes : prev.scenes,
        ...(resolvedActiveSceneId ? { activeSceneId: resolvedActiveSceneId } : {})
      };
    });
  }

  function sourceKindFilter(type: StudioSourceType): "window" | "display" | "any" {
    if (type === "window" || type === "game") return "window";
    if (type === "display") return "display";
    return "any";
  }

  function isSelfWindowSource(source: CaptureSource): boolean {
    if (source.kind !== "window") return false;
    const name = source.name.toLowerCase();
    return name.includes("velora") || name.includes("electron") || name.includes("chromium");
  }

  function getCaptureCandidates(type: StudioSourceType): CaptureSource[] {
    const kind = sourceKindFilter(type);
    const base = kind === "any" ? captureSources : captureSources.filter((source) => source.kind === kind);
    return base.filter((source) => !isSelfWindowSource(source));
  }

  function getDefaultSourceName(type: StudioSourceType): string {
    switch (type) {
      case "game":
        return "Game Capture";
      case "window":
        return "Window Capture";
      case "display":
        return "Display Capture";
      case "audio":
        return "Audio Source";
      case "browser":
        return "Browser Source";
      case "camera":
        return "Camera Source";
      case "image":
        return "Image Source";
      case "text":
        return "Text Source";
      default:
        return "Source";
    }
  }

  async function openAddSourceModal(): Promise<void> {
    setShowAddSourceModal(true);
    setSourceDraftType("game");
    setSourceDraftName(getDefaultSourceName("game"));
    setSourceDraftCaptureSourceId("");
    setSourceDraftAudioMode("system");
    setSourceDraftIncludeSystemAudio(true);
    await refreshAudioInputs();
  }

  function closeAddSourceModal(): void {
    setShowAddSourceModal(false);
  }

  function changeDraftType(type: StudioSourceType): void {
    setSourceDraftType(type);
    setSourceDraftName(getDefaultSourceName(type));
    setSourceDraftCaptureSourceId("");
  }

  async function addSourceFromModal(): Promise<void> {
    const trimmedName = sourceDraftName.trim();
    if (!trimmedName) {
      setPreviewError("Source name is required.");
      return;
    }

    const requiresCapture = sourceDraftType === "game" || sourceDraftType === "window" || sourceDraftType === "display";

    /* --- Wayland: use getDisplayMedia (PipeWire portal) for all visual types --- */
    if (usePortalCapture && requiresCapture) {
      const sourceId = `source-${Date.now()}`;
      const ok = await captureViaPortal(sourceId);
      if (!ok) return;

      const settings: Record<string, unknown> = {};
      if (sourceDraftType === "display") {
        settings.includeSystemAudio = sourceDraftIncludeSystemAudio;
      }

      const source: StudioSource = {
        id: sourceId,
        name: trimmedName,
        type: sourceDraftType,
        enabled: true,
        ...(Object.keys(settings).length > 0 ? { settings } : {})
      };

      setConfig((prev) => ({
        ...prev,
        sources: [...prev.sources, source],
        scenes: prev.scenes.map((scene) =>
          scene.id === prev.activeSceneId
            ? { ...scene, items: [...scene.items.filter((it) => it.sourceId !== source.id), { sourceId: source.id, transform: makeDefaultTransform(canvasW, canvasH) }] }
            : scene
        )
      }));

      setNotice(`${source.name} added.`);
      closeAddSourceModal();
      return;
    }

    /* --- Non-Linux: resolve captureSourceId via desktopCapturer --- */
    let resolvedCaptureSourceId = sourceDraftCaptureSourceId;

    if (sourceDraftType === "display") {
      const available = captureSources.length > 0 ? captureSources : await refreshCaptureSources();
      const displayPick = available.find((candidate) => candidate.kind === "display") ?? null;
      if (!displayPick) {
        setPreviewError("No display source available. Connect a display and retry.");
        return;
      }
      resolvedCaptureSourceId = displayPick.id;
    }

    if (sourceDraftType === "window") {
      const available = captureSources.length > 0 ? captureSources : await refreshCaptureSources();
      const windowPick = available.find((candidate) => candidate.kind === "window" && !isSelfWindowSource(candidate)) ?? null;
      if (!windowPick) {
        setPreviewError("No safe window source available.");
        return;
      }
      resolvedCaptureSourceId = windowPick.id;
    }

    if (sourceDraftType === "game" && !resolvedCaptureSourceId) {
      const available = captureSources.length > 0 ? captureSources : await refreshCaptureSources();
      const gamesFirst = getGameWindowsFirst(available).filter((candidate) => !isSelfWindowSource(candidate));
      const gamePick = gamesFirst[0] ?? null;
      if (!gamePick) {
        setPreviewError("No capturable game/window source available.");
        return;
      }
      resolvedCaptureSourceId = gamePick.id;
    }

    if (requiresCapture && !resolvedCaptureSourceId) {
      setPreviewError("No capture source available for this source type.");
      return;
    }

    const settings: Record<string, unknown> = {};
    if (sourceDraftType === "display") {
      settings.includeSystemAudio = sourceDraftIncludeSystemAudio;
    }
    if (sourceDraftType === "audio") {
      settings.mode = sourceDraftAudioMode;
      settings.deviceId = sourceDraftAudioMode === "microphone" ? sourceDraftAudioDeviceId || null : null;
      settings.includeSystemAudio = sourceDraftAudioMode === "system";
    }

    const source: StudioSource = {
      id: `source-${Date.now()}`,
      name: trimmedName,
      type: sourceDraftType,
      enabled: true,
      ...(requiresCapture ? { captureSourceId: resolvedCaptureSourceId } : {}),
      ...(Object.keys(settings).length > 0 ? { settings } : {})
    };

    setConfig((prev) => ({
      ...prev,
      sources: [...prev.sources, source],
      scenes: prev.scenes.map((scene) =>
        scene.id === prev.activeSceneId
          ? { ...scene, items: [...scene.items.filter((it) => it.sourceId !== source.id), { sourceId: source.id, transform: makeDefaultTransform(canvasW, canvasH) }] }
          : scene
      )
    }));

    setNotice(`${source.name} added.`);
    setPreviewError(null);
    closeAddSourceModal();
  }

  function toggleSourceInActiveScene(sourceId: string): void {
    if (!activeScene) return;
    const inScene = activeScene.items.some((it) => it.sourceId === sourceId);
    if (inScene) {
      // Removing — stop stream if active
      const stream = sourceStreamsRef.current.get(sourceId);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
        sourceStreamsRef.current.delete(sourceId);
        const el = sourceVideoRefs.current.get(sourceId);
        if (el) { el.srcObject = null; sourceVideoRefs.current.delete(sourceId); }
      }
      if (selectedItemSourceId === sourceId) setSelectedItemSourceId(null);
    }
    setConfig((prev) => ({
      ...prev,
      scenes: prev.scenes.map((scene) => {
        if (scene.id !== activeScene.id) return scene;
        return {
          ...scene,
          items: inScene
            ? scene.items.filter((it) => it.sourceId !== sourceId)
            : [...scene.items, { sourceId, transform: makeDefaultTransform(canvasW, canvasH) }]
        };
      })
    }));
  }

  function moveItemZ(sourceId: string, direction: "up" | "down" | "top" | "bottom"): void {
    if (!activeScene) return;
    setConfig((prev) => ({
      ...prev,
      scenes: prev.scenes.map((scene) => {
        if (scene.id !== activeScene.id) return scene;
        const items = [...scene.items];
        const idx = items.findIndex((it) => it.sourceId === sourceId);
        if (idx < 0) return scene;
        if (direction === "top") {
          const [item] = items.splice(idx, 1);
          items.push(item);
        } else if (direction === "bottom") {
          const [item] = items.splice(idx, 1);
          items.unshift(item);
        } else if (direction === "up" && idx < items.length - 1) {
          [items[idx], items[idx + 1]] = [items[idx + 1], items[idx]];
        } else if (direction === "down" && idx > 0) {
          [items[idx], items[idx - 1]] = [items[idx - 1], items[idx]];
        }
        return { ...scene, items };
      })
    }));
  }

  if (loading) {
    return (
      <div className="studio-layout">
        <aside className="studio-sidebar">
          <div className="studio-placeholder">
            <strong>Loading...</strong>
          </div>
        </aside>
        <section className="studio-main">
          <div className="studio-canvas-wrapper">
            <div className="studio-canvas-placeholder">
              <strong>Studio is loading...</strong>
            </div>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="studio-layout">
      {/* Left Sidebar - Scenes/Sources Tabs */}
      <aside className="studio-sidebar">
        <div className="studio-sidebar__tabs">
          <button
            className={`studio-sidebar__tab${leftPanelTab === "scenes" ? " studio-sidebar__tab--active" : ""}`}
            onClick={() => setLeftPanelTab("scenes")}
          >
            Scenes
          </button>
          <button
            className={`studio-sidebar__tab${leftPanelTab === "sources" ? " studio-sidebar__tab--active" : ""}`}
            onClick={() => setLeftPanelTab("sources")}
          >
            Sources
          </button>
        </div>

        <div className="studio-sidebar__content">
          {leftPanelTab === "scenes" ? (
            <div className="studio-panel">
              <div className="actions-row" style={{ marginBottom: "1rem" }}>
                <input
                  value={newSceneName}
                  onChange={(event) => setNewSceneName(event.target.value)}
                  placeholder="New scene name"
                />
                <button className="button-secondary" onClick={addScene}>
                  Add
                </button>
              </div>
              <div className="studio-list">
                {config.scenes.map((scene) => (
                  <div
                    key={scene.id}
                    className="log-item"
                    style={{ borderLeftColor: scene.id === config.activeSceneId ? "var(--gold)" : "var(--border)" }}
                  >
                    <div className="section-header" style={{ marginBottom: 0 }}>
                      <strong>{scene.name}</strong>
                      <div className="actions-row">
                        <button
                          className="button-secondary"
                          onClick={() => setConfig((prev) => ({ ...prev, activeSceneId: scene.id }))}
                        >
                          Select
                        </button>
                        {config.scenes.length > 1 ? (
                          <button className="button-danger" onClick={() => removeScene(scene.id)}>
                            Delete
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="studio-panel" style={{ display: "grid", gridTemplateRows: "minmax(0, 1fr) auto", gap: "0.7rem", minHeight: 0 }}>
              {/* Top: Sources in active scene */}
              <div style={{ minHeight: 0, overflow: "auto" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.5rem" }}>
                  <div style={{ fontSize: "0.75rem", fontWeight: 700, color: "var(--muted)", textTransform: "uppercase" }}>
                    Scene Sources
                  </div>
                  <button className="button-secondary" style={{ padding: "0.3rem 0.55rem", minHeight: "unset" }} onClick={() => void openAddSourceModal()}>
                    +
                  </button>
                </div>
                <div className="studio-list">
                  {!activeScene || activeScene.items.length === 0 ? (
                    <div className="empty-state">No sources. Click + to add one.</div>
                  ) : (
                    activeScene.items.map((item) => {
                      const source = config.sources.find((s) => s.id === item.sourceId);
                      if (!source) return null;
                      const isSelected = selectedItemSourceId === item.sourceId;
                      const captureName = source.captureSourceId
                        ? captureSources.find((candidate) => candidate.id === source.captureSourceId)?.name || source.captureSourceId
                        : null;
                      const isVisualType = source.type === "game" || source.type === "window" || source.type === "display";
                      const hasStream = sourceStreamsRef.current.has(item.sourceId);
                      const sourceSettings = (source.settings as Record<string, unknown> | undefined) || {};
                      return (
                        <div
                          key={item.sourceId}
                          className="log-item"
                          style={{ borderLeftColor: isSelected ? "var(--gold)" : "var(--border)", cursor: "pointer" }}
                          onClick={() => setSelectedItemSourceId(item.sourceId)}
                        >
                          <div className="section-header" style={{ marginBottom: 0, alignItems: "center" }}>
                            <div style={{ flex: 1 }}>
                              <div style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
                                <span style={{ opacity: item.transform.visible ? 1 : 0.4, fontSize: "0.85rem", cursor: "pointer" }}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setConfig((prev) => ({
                                      ...prev,
                                      scenes: prev.scenes.map((sc) =>
                                        sc.id !== activeScene?.id ? sc : {
                                          ...sc,
                                          items: sc.items.map((it) =>
                                            it.sourceId !== item.sourceId ? it : { ...it, transform: { ...it.transform, visible: !it.transform.visible } }
                                          )
                                        }
                                      )
                                    }));
                                  }}
                                  title={item.transform.visible ? "Hide" : "Show"}
                                >
                                  {item.transform.visible ? "👁" : "👁‍🗨"}
                                </span>
                                <strong>{source.name}</strong>
                              </div>
                              <div className="helper-text" style={{ fontSize: "0.75rem" }}>
                                {source.type.toUpperCase()} · {Math.round(item.transform.width)}×{Math.round(item.transform.height)}
                              </div>
                              {captureName ? (
                                <div className="helper-text" style={{ fontSize: "0.72rem" }}>
                                  Capture: {captureName}
                                </div>
                              ) : null}
                              {source.type === "audio" ? (
                                <div className="helper-text" style={{ fontSize: "0.72rem" }}>
                                  Audio: {String(sourceSettings.mode || "system")} {sourceSettings.deviceId ? `(${String(sourceSettings.deviceId)})` : ""}
                                </div>
                              ) : null}
                            </div>
                            <div className="actions-row" style={{ gap: "0.25rem" }}>
                              {usePortalCapture && isVisualType ? (
                                <button className="button-secondary" style={{ padding: "0.25rem 0.4rem", fontSize: "0.7rem", minHeight: "unset" }}
                                  onClick={(e) => { e.stopPropagation(); void captureViaPortal(item.sourceId); }} title="Capture / re-capture">{hasStream ? "🔄" : "📷"}</button>
                              ) : null}
                              <button className="button-secondary" style={{ padding: "0.25rem 0.4rem", fontSize: "0.7rem", minHeight: "unset" }}
                                onClick={(e) => { e.stopPropagation(); moveItemZ(item.sourceId, "up"); }} title="Move up (forward)">▲</button>
                              <button className="button-secondary" style={{ padding: "0.25rem 0.4rem", fontSize: "0.7rem", minHeight: "unset" }}
                                onClick={(e) => { e.stopPropagation(); moveItemZ(item.sourceId, "down"); }} title="Move down (backward)">▼</button>
                              <button
                                className="button-danger"
                                style={{ padding: "0.3rem 0.5rem", fontSize: "0.72rem", minHeight: "unset" }}
                                onClick={(e) => { e.stopPropagation(); toggleSourceInActiveScene(item.sourceId); }}
                              >
                                ✕
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </aside>

      {showAddSourceModal ? (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(2, 6, 14, 0.72)",
            display: "grid",
            placeItems: "center",
            padding: "1rem",
            zIndex: 1000
          }}
        >
          <div className="panel" style={{ width: "min(760px, 100%)", display: "grid", gap: "0.85rem" }}>
            <div className="section-header" style={{ marginBottom: 0 }}>
              <h3 style={{ margin: 0 }}>Add Source</h3>
              <button className="button-secondary" onClick={closeAddSourceModal}>Close</button>
            </div>

            <div style={{ display: "grid", gap: "0.5rem", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))" }}>
              {(["game", "window", "display", "audio", "browser", "camera", "image", "text"] as StudioSourceType[]).map((type) => (
                <button
                  key={type}
                  className={sourceDraftType === type ? "" : "button-secondary"}
                  onClick={() => changeDraftType(type)}
                  style={{ textTransform: "capitalize", minHeight: "2.1rem" }}
                >
                  {type}
                </button>
              ))}
            </div>

            <label className="field">
              <span>Name</span>
              <input value={sourceDraftName} onChange={(event) => setSourceDraftName(event.target.value)} placeholder="Source name" />
            </label>

            {(sourceDraftType === "game" || sourceDraftType === "window" || sourceDraftType === "display") ? (
              <div style={{ display: "grid", gap: "0.6rem" }}>
                <strong style={{ fontSize: "0.9rem" }}>Capture Source</strong>
                <div className="helper-text" style={{ fontSize: "0.8rem" }}>
                  {usePortalCapture
                    ? "The system screen-sharing dialog will open when you click Add Source."
                    : sourceDraftType === "display"
                      ? "Display source is selected automatically."
                      : sourceDraftType === "window"
                        ? "Window source is selected automatically."
                        : "Game source is selected automatically."}
                </div>
              </div>
            ) : null}

            {sourceDraftType === "display" ? (
              <label className="field" style={{ gridAutoFlow: "column", justifyContent: "start", alignItems: "center", gap: "0.5rem" }}>
                <input
                  type="checkbox"
                  checked={sourceDraftIncludeSystemAudio}
                  onChange={(event) => setSourceDraftIncludeSystemAudio(event.target.checked)}
                />
                <span>Include system audio when available</span>
              </label>
            ) : null}

            {sourceDraftType === "audio" ? (
              <div style={{ display: "grid", gap: "0.6rem" }}>
                <label className="field">
                  <span>Audio Mode</span>
                  <select
                    value={sourceDraftAudioMode}
                    onChange={(event) => setSourceDraftAudioMode(event.target.value as "system" | "microphone")}
                  >
                    <option value="system">System Audio</option>
                    <option value="microphone">Microphone</option>
                  </select>
                </label>

                {sourceDraftAudioMode === "microphone" ? (
                  <label className="field">
                    <span>Input Device</span>
                    <select
                      value={sourceDraftAudioDeviceId}
                      onChange={(event) => setSourceDraftAudioDeviceId(event.target.value)}
                    >
                      <option value="">Default microphone</option>
                      {audioInputs.map((device) => (
                        <option key={device.deviceId} value={device.deviceId}>
                          {device.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
              </div>
            ) : null}

            <div className="actions-row">
              <button onClick={() => void addSourceFromModal()}>Add Source</button>
              <button className="button-secondary" onClick={closeAddSourceModal}>Cancel</button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Main Canvas Area */}
      <section className="studio-main">
        <div className="studio-canvas-wrapper">
          {error ? <div className="notice notice-error studio-inline-notice">{error}</div> : null}
          {previewError ? <div className="notice notice-error studio-inline-notice">{previewError}</div> : null}
          <div className="studio-canvas-info">
            <strong>Scene: {activeScene?.name ?? "None"}</strong>
            <span className={`status-chip ${outputState?.running ? "status-chip--live" : "status-chip--offline"}`}>
              {outputState?.running ? "LIVE" : "OFFLINE"}
            </span>
          </div>
          <div className="studio-canvas">
            <canvas
              ref={canvasRef}
              width={canvasW}
              height={canvasH}
              className="studio-canvas__video"
              style={{ cursor: dragRef.current ? "grabbing" : "default" }}
              onMouseDown={handleCanvasMouseDown}
              onMouseMove={handleCanvasMouseMove}
              onMouseUp={handleCanvasMouseUp}
              onMouseLeave={handleCanvasMouseUp}
            />
          </div>
        </div>

        {/* Collapsible Output Panel */}
        <div className="studio-output-panel">
          <button
            className="studio-output-toggle"
            onClick={() => setOutputCollapsed(!outputCollapsed)}
          >
            <strong>Output Settings</strong>
            <span style={{ marginLeft: "auto" }}>{outputCollapsed ? "▶" : "▼"}</span>
          </button>

          {!outputCollapsed && (
            <div className="studio-output-content">
              <div className="field-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
                <label className="field">
                  <span>Protocol</span>
                  <select
                    value={config.output.protocol}
                    onChange={(event) =>
                      setConfig((prev) => ({
                        ...prev,
                        output: { ...prev.output, protocol: event.target.value as StudioProtocol }
                      }))
                    }
                  >
                    <option value="rtmp">RTMP</option>
                    <option value="srt">SRT</option>
                    <option value="whip">WHIP</option>
                  </select>
                </label>

                <label className="field">
                  <span>Endpoint</span>
                  <input
                    value={config.output.endpoint ?? ""}
                    onChange={(event) =>
                      setConfig((prev) => ({ ...prev, output: { ...prev.output, endpoint: event.target.value } }))
                    }
                    placeholder="Ingest endpoint"
                  />
                </label>

                <label className="field">
                  <span>Stream Key</span>
                  <input
                    value={config.output.streamKey ?? ""}
                    onChange={(event) =>
                      setConfig((prev) => ({ ...prev, output: { ...prev.output, streamKey: event.target.value } }))
                    }
                    placeholder="For RTMP"
                  />
                </label>

                <label className="field">
                  <span>WHIP Token</span>
                  <input
                    value={config.output.whipToken ?? ""}
                    onChange={(event) =>
                      setConfig((prev) => ({ ...prev, output: { ...prev.output, whipToken: event.target.value } }))
                    }
                    placeholder="Bearer token"
                  />
                </label>
              </div>

              <div className="actions-row" style={{ marginTop: "1rem" }}>
                <button className="button-secondary" disabled={detectingProtocols} onClick={() => void runProtocolDetection()}>
                  {detectingProtocols ? "Detecting..." : "Auto Detect"}
                </button>
                <button className="button-secondary" disabled={saving} onClick={() => void persistConfig()}>
                  {saving ? "Saving..." : "Save"}
                </button>
                <button className="button-secondary" disabled={outputBusy} onClick={() => void startOutput()}>
                  {outputBusy ? "Starting..." : "Start"}
                </button>
                <button className="button-danger" disabled={outputBusy} onClick={() => void stopOutput()}>
                  {outputBusy ? "Stopping..." : "Stop"}
                </button>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
