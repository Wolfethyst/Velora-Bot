import type { FastifyInstance } from "fastify";
import type { AiConfig } from "../velora/store.js";

export type RegisterAiConfigRoutesDeps = {
  readAiConfig: () => Promise<AiConfig>;
  writeAiConfig: (config: AiConfig) => Promise<void>;
};

export function registerAiConfigRoutes(app: FastifyInstance, deps: RegisterAiConfigRoutesDeps): void {
  app.get("/ai-config", async (_request, reply) => {
    const cfg = await deps.readAiConfig();
    const { isLocalLlmAvailable, isLocalLlmRunning } = await import("../llama-server.js");
    return reply.send({
      ok: true,
      config: cfg,
      localLlmAvailable: isLocalLlmAvailable(),
      localLlmRunning: isLocalLlmRunning()
    });
  });

  app.put("/ai-config", async (request, reply) => {
    const body = request.body as Partial<AiConfig>;

    if (typeof body !== "object" || body === null) {
      return reply.status(400).send({ ok: false, error: "Invalid body" });
    }

    const current = await deps.readAiConfig();

    const validProviders = ["openai", "anthropic", "ollama", "local", "custom"] as const;
    const provider =
      validProviders.includes(body.provider as (typeof validProviders)[number])
        ? (body.provider as AiConfig["provider"])
        : current.provider;

    const wakeWords = Array.isArray(body.wakeWords)
      ? body.wakeWords.map((w) => String(w).trim()).filter(Boolean)
      : current.wakeWords ?? [];

    const voiceWakeWords = Array.isArray(body.voiceWakeWords)
      ? body.voiceWakeWords.map((w) => String(w).trim()).filter(Boolean)
      : current.voiceWakeWords ?? [];

    const voiceWakeWordAliases = body.voiceWakeWordAliases && typeof body.voiceWakeWordAliases === "object"
      ? body.voiceWakeWordAliases as Record<string, string>
      : current.voiceWakeWordAliases ?? {};

    const wakeTrainerExamples = Array.isArray(body.wakeTrainerExamples)
      ? body.wakeTrainerExamples
          .map((example) => ({
            input: String((example as any)?.input ?? "").trim(),
            idealReply: String((example as any)?.idealReply ?? "").trim()
          }))
          .filter((example) => example.input.length > 0 && example.idealReply.length > 0)
          .slice(0, 25)
      : current.wakeTrainerExamples ?? [];

    const wakeVoiceRate = typeof body.wakeVoiceRate === "number"
      ? Math.max(0.5, Math.min(2, body.wakeVoiceRate))
      : current.wakeVoiceRate;
    const wakeVoicePitch = typeof body.wakeVoicePitch === "number"
      ? Math.max(0, Math.min(2, body.wakeVoicePitch))
      : current.wakeVoicePitch;
    const aiActionRoutingMinConfidence = typeof body.aiActionRoutingMinConfidence === "number"
      ? Math.max(0, Math.min(1, body.aiActionRoutingMinConfidence))
      : current.aiActionRoutingMinConfidence;
    const voiceNoiseGateRms = typeof body.voiceNoiseGateRms === "number"
      ? Math.max(0.002, Math.min(0.08, body.voiceNoiseGateRms))
      : current.voiceNoiseGateRms;

    const updated: AiConfig = {
      enabled: typeof body.enabled === "boolean" ? body.enabled : current.enabled,
      provider,
      apiKey: typeof body.apiKey === "string" ? body.apiKey : current.apiKey,
      model: typeof body.model === "string" && body.model.trim() ? body.model.trim() : current.model,
      ...(body.baseUrl ? { baseUrl: body.baseUrl } : current.baseUrl ? { baseUrl: current.baseUrl } : {}),
      ...(body.systemPrompt ? { systemPrompt: body.systemPrompt } : current.systemPrompt ? { systemPrompt: current.systemPrompt } : {}),
      ...(typeof body.maxTokens === "number" ? { maxTokens: body.maxTokens } : current.maxTokens ? { maxTokens: current.maxTokens } : {}),
      ...(typeof body.temperature === "number" ? { temperature: body.temperature } : current.temperature !== undefined ? { temperature: current.temperature } : {}),
      wakeWordEnabled: typeof body.wakeWordEnabled === "boolean" ? body.wakeWordEnabled : (current.wakeWordEnabled ?? false),
      wakeWords,
      voiceWakeWords,
      ...(Object.keys(voiceWakeWordAliases).length > 0 ? { voiceWakeWordAliases } : {}),
      ...(typeof body.wakeReplyPrefix === "string"
        ? (body.wakeReplyPrefix.trim() ? { wakeReplyPrefix: body.wakeReplyPrefix } : {})
        : current.wakeReplyPrefix
          ? { wakeReplyPrefix: current.wakeReplyPrefix }
          : {}),
      ...(typeof body.wakeContextWindowSec === "number"
        ? { wakeContextWindowSec: body.wakeContextWindowSec }
        : current.wakeContextWindowSec
          ? { wakeContextWindowSec: current.wakeContextWindowSec }
          : {}),
      ...(typeof body.wakeMaxContextMessages === "number"
        ? { wakeMaxContextMessages: body.wakeMaxContextMessages }
        : current.wakeMaxContextMessages
          ? { wakeMaxContextMessages: current.wakeMaxContextMessages }
          : {}),
      ...(typeof body.wakeCooldownSec === "number"
        ? { wakeCooldownSec: body.wakeCooldownSec }
        : current.wakeCooldownSec !== undefined
          ? { wakeCooldownSec: current.wakeCooldownSec }
          : {}),
      ...(typeof body.wakeResponseMaxChars === "number"
        ? { wakeResponseMaxChars: body.wakeResponseMaxChars }
        : current.wakeResponseMaxChars !== undefined
          ? { wakeResponseMaxChars: current.wakeResponseMaxChars }
          : {}),
      wakeBroadcasterPersonaEnabled:
        typeof body.wakeBroadcasterPersonaEnabled === "boolean"
          ? body.wakeBroadcasterPersonaEnabled
          : current.wakeBroadcasterPersonaEnabled ?? true,
      ...(typeof body.wakeBroadcasterInstruction === "string"
        ? (body.wakeBroadcasterInstruction.trim()
            ? { wakeBroadcasterInstruction: body.wakeBroadcasterInstruction }
            : {})
        : current.wakeBroadcasterInstruction
          ? { wakeBroadcasterInstruction: current.wakeBroadcasterInstruction }
          : {}),
      ...(typeof body.wakeViewerInstruction === "string"
        ? (body.wakeViewerInstruction.trim() ? { wakeViewerInstruction: body.wakeViewerInstruction } : {})
        : current.wakeViewerInstruction
          ? { wakeViewerInstruction: current.wakeViewerInstruction }
          : {}),
      wakeTrainerEnabled:
        typeof body.wakeTrainerEnabled === "boolean"
          ? body.wakeTrainerEnabled
          : current.wakeTrainerEnabled ?? true,
      wakeTrainerExamples,
      wakeVoiceEnabled:
        typeof body.wakeVoiceEnabled === "boolean"
          ? body.wakeVoiceEnabled
          : current.wakeVoiceEnabled ?? false,
      ...(typeof body.voiceNoiseGateRms === "number"
        ? { voiceNoiseGateRms }
        : current.voiceNoiseGateRms !== undefined
          ? { voiceNoiseGateRms: current.voiceNoiseGateRms }
          : {}),
      wakeDetectionEngine:
        body.wakeDetectionEngine === "picovoice"
          ? "picovoice"
          : body.wakeDetectionEngine === "whisper"
            ? "whisper"
            : current.wakeDetectionEngine ?? "whisper",
      ...(typeof body.wakeVoiceName === "string"
        ? (body.wakeVoiceName.trim() ? { wakeVoiceName: body.wakeVoiceName } : {})
        : current.wakeVoiceName
          ? { wakeVoiceName: current.wakeVoiceName }
          : {}),
      ...(typeof body.picovoiceAccessKey === "string"
        ? (body.picovoiceAccessKey.trim() ? { picovoiceAccessKey: body.picovoiceAccessKey.trim() } : {})
        : current.picovoiceAccessKey
          ? { picovoiceAccessKey: current.picovoiceAccessKey }
          : {}),
      ...(typeof body.picovoiceKeywordPath === "string"
        ? (body.picovoiceKeywordPath.trim() ? { picovoiceKeywordPath: body.picovoiceKeywordPath.trim() } : {})
        : current.picovoiceKeywordPath
          ? { picovoiceKeywordPath: current.picovoiceKeywordPath }
          : {}),
      ...(typeof body.picovoiceModelPath === "string"
        ? (body.picovoiceModelPath.trim() ? { picovoiceModelPath: body.picovoiceModelPath.trim() } : {})
        : current.picovoiceModelPath
          ? { picovoiceModelPath: current.picovoiceModelPath }
          : {}),
      ...(typeof body.wakeVoiceRate === "number"
        ? { wakeVoiceRate }
        : current.wakeVoiceRate !== undefined
          ? { wakeVoiceRate: current.wakeVoiceRate }
          : {}),
      ...(typeof body.wakeVoicePitch === "number"
        ? { wakeVoicePitch }
        : current.wakeVoicePitch !== undefined
          ? { wakeVoicePitch: current.wakeVoicePitch }
          : {}),
      aiActionRoutingEnabled:
        typeof body.aiActionRoutingEnabled === "boolean"
          ? body.aiActionRoutingEnabled
          : current.aiActionRoutingEnabled ?? false,
      ...(typeof body.aiActionRoutingMinConfidence === "number"
        ? { aiActionRoutingMinConfidence }
        : current.aiActionRoutingMinConfidence !== undefined
          ? { aiActionRoutingMinConfidence: current.aiActionRoutingMinConfidence }
          : {}),
      aiActionRoutingAllowVoice:
        typeof body.aiActionRoutingAllowVoice === "boolean"
          ? body.aiActionRoutingAllowVoice
          : current.aiActionRoutingAllowVoice ?? true,
      aiActionRoutingAllowChat:
        typeof body.aiActionRoutingAllowChat === "boolean"
          ? body.aiActionRoutingAllowChat
          : current.aiActionRoutingAllowChat ?? true,
      aiToolsEnabled:
        typeof body.aiToolsEnabled === "boolean"
          ? body.aiToolsEnabled
          : current.aiToolsEnabled ?? true,
      ttsEngine:
        typeof body.ttsEngine === "string" && ["browser", "elevenlabs", "bettertts"].includes(body.ttsEngine)
          ? body.ttsEngine
          : current.ttsEngine ?? "browser",
      ...(typeof body.ttsApiKey === "string"
        ? (body.ttsApiKey.trim() ? { ttsApiKey: body.ttsApiKey.trim() } : {})
        : current.ttsApiKey ? { ttsApiKey: current.ttsApiKey } : {}),
      ...(typeof body.ttsVoiceId === "string"
        ? (body.ttsVoiceId.trim() ? { ttsVoiceId: body.ttsVoiceId.trim() } : {})
        : current.ttsVoiceId ? { ttsVoiceId: current.ttsVoiceId } : {}),
      ...(typeof body.ttsBetterTtsBaseUrl === "string"
        ? (body.ttsBetterTtsBaseUrl.trim() ? { ttsBetterTtsBaseUrl: body.ttsBetterTtsBaseUrl.trim() } : {})
        : current.ttsBetterTtsBaseUrl ? { ttsBetterTtsBaseUrl: current.ttsBetterTtsBaseUrl } : {}),
      ...(typeof body.ttsBetterTtsSpeaker === "string"
        ? (body.ttsBetterTtsSpeaker.trim() ? { ttsBetterTtsSpeaker: body.ttsBetterTtsSpeaker.trim() } : {})
        : current.ttsBetterTtsSpeaker ? { ttsBetterTtsSpeaker: current.ttsBetterTtsSpeaker } : {}),
      ...(typeof body.ttsBetterTtsLanguage === "string"
        ? (body.ttsBetterTtsLanguage.trim() ? { ttsBetterTtsLanguage: body.ttsBetterTtsLanguage.trim() } : {})
        : current.ttsBetterTtsLanguage ? { ttsBetterTtsLanguage: current.ttsBetterTtsLanguage } : {}),
      ...(typeof body.ttsBetterTtsInstruct === "string"
        ? (body.ttsBetterTtsInstruct.trim() ? { ttsBetterTtsInstruct: body.ttsBetterTtsInstruct.trim() } : {})
        : current.ttsBetterTtsInstruct ? { ttsBetterTtsInstruct: current.ttsBetterTtsInstruct } : {}),
      ttsBetterTtsManaged:
        typeof body.ttsBetterTtsManaged === "boolean"
          ? body.ttsBetterTtsManaged
          : current.ttsBetterTtsManaged ?? false,
      ttsBetterTtsAutoStart:
        typeof body.ttsBetterTtsAutoStart === "boolean"
          ? body.ttsBetterTtsAutoStart
          : current.ttsBetterTtsAutoStart ?? false,
      ...(typeof body.ttsBetterTtsLaunchCommand === "string"
        ? (body.ttsBetterTtsLaunchCommand.trim()
            ? { ttsBetterTtsLaunchCommand: body.ttsBetterTtsLaunchCommand.trim() }
            : {})
        : current.ttsBetterTtsLaunchCommand
          ? { ttsBetterTtsLaunchCommand: current.ttsBetterTtsLaunchCommand }
          : {}),
      ...(typeof body.ttsBetterTtsWorkingDirectory === "string"
        ? (body.ttsBetterTtsWorkingDirectory.trim()
            ? { ttsBetterTtsWorkingDirectory: body.ttsBetterTtsWorkingDirectory.trim() }
            : {})
        : current.ttsBetterTtsWorkingDirectory
          ? { ttsBetterTtsWorkingDirectory: current.ttsBetterTtsWorkingDirectory }
          : {}),
      ...(typeof body.ttsSpeed === "number"
        ? { ttsSpeed: Math.max(0.5, Math.min(2, body.ttsSpeed)) }
        : current.ttsSpeed !== undefined ? { ttsSpeed: current.ttsSpeed } : {}),
      ...(typeof body.ttsPitch === "number"
        ? { ttsPitch: Math.max(-50, Math.min(50, Math.round(body.ttsPitch))) }
        : current.ttsPitch !== undefined ? { ttsPitch: current.ttsPitch } : {}),
      ...(typeof body.ttsVolume === "number"
        ? { ttsVolume: Math.max(0, Math.min(100, Math.round(body.ttsVolume))) }
        : current.ttsVolume !== undefined ? { ttsVolume: current.ttsVolume } : {}),
      ...(typeof body.ttsElevenStability === "number"
        ? { ttsElevenStability: Math.max(0, Math.min(1, body.ttsElevenStability)) }
        : current.ttsElevenStability !== undefined ? { ttsElevenStability: current.ttsElevenStability } : {}),
      ...(typeof body.ttsElevenSimilarityBoost === "number"
        ? { ttsElevenSimilarityBoost: Math.max(0, Math.min(1, body.ttsElevenSimilarityBoost)) }
        : current.ttsElevenSimilarityBoost !== undefined ? { ttsElevenSimilarityBoost: current.ttsElevenSimilarityBoost } : {}),
      ...(typeof body.ttsElevenStyle === "number"
        ? { ttsElevenStyle: Math.max(0, Math.min(1, body.ttsElevenStyle)) }
        : current.ttsElevenStyle !== undefined ? { ttsElevenStyle: current.ttsElevenStyle } : {}),
      ttsElevenSpeakerBoost:
        typeof body.ttsElevenSpeakerBoost === "boolean"
          ? body.ttsElevenSpeakerBoost
          : current.ttsElevenSpeakerBoost ?? true,
      ...(typeof body.ttsAudioSink === "string"
        ? (body.ttsAudioSink.trim() ? { ttsAudioSink: body.ttsAudioSink.trim() } : {})
        : current.ttsAudioSink ? { ttsAudioSink: current.ttsAudioSink } : {})
    };

    await deps.writeAiConfig(updated);
    return reply.send({ ok: true, config: updated });
  });
}
