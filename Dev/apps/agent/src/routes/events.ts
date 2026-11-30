import type { FastifyInstance } from "fastify";
import type { VeloraEvent } from "@velora/shared";

type ExecutionResult = { ok: boolean } & Record<string, unknown>;

export type RegisterEventsRoutesDeps = {
  normalizeIncomingEvent: (body: unknown) => VeloraEvent;
  processIncomingEvent: (event: VeloraEvent, sampleSource: "intake" | "test", rawPayload: unknown) => Promise<unknown>;
  pushIntakeSample: (sample: {
    receivedAt: string;
    source: "test";
    raw: unknown;
    normalized: VeloraEvent;
  }) => void;
  prisma: any;
  safeJsonParse: <T>(value: string, fallback: T) => T;
  evaluateCondition: (condition: Record<string, unknown>, event: VeloraEvent) => boolean;
  executeAction: (action: any, event: VeloraEvent) => Promise<ExecutionResult[]>;
  executeAiActionRouting: (event: VeloraEvent) => Promise<any>;
  executeWakeWordAi: (event: VeloraEvent) => Promise<unknown>;
};

export function registerEventsRoutes(app: FastifyInstance, deps: RegisterEventsRoutesDeps): void {
  app.post("/events/intake", async (request, reply) => {
    const event = deps.normalizeIncomingEvent(request.body);
    const outcome = await deps.processIncomingEvent(event, "intake", request.body);
    return reply.send(outcome);
  });

  app.get("/events/types", async () => {
    return {
      ok: true,
      events: [
        { type: "chat.message", description: "A chat message was sent", example: { type: "chat.message", user: "example", message: "Hello!" } },
        { type: "voice.command", description: "The broadcaster spoke a voice command", example: { type: "voice.command", user: "broadcaster", message: "switch to brb scene", source: "voice-command" } },
        { type: "channel.follow", description: "A user followed the channel", example: { type: "channel.follow", user: "example" } },
        { type: "channel.subscribe", description: "A user subscribed to the channel", example: { type: "channel.subscribe", user: "example", tier: "1" } },
        { type: "channel.redeem", description: "A channel point redemption occurred", example: { type: "channel.redeem", user: "example", reward: "Example Reward" } },
        { type: "chat.first_words", description: "A chatter speaks for the first time this stream or ever", example: { type: "chat.first_words", user: "example", message: "Hello!", scope: "per_stream" } }
      ]
    };
  });

  app.post("/events/test", async (request, reply) => {
    const event = deps.normalizeIncomingEvent(request.body);
    deps.pushIntakeSample({
      receivedAt: new Date().toISOString(),
      source: "test",
      raw: request.body,
      normalized: event
    });

    const triggerMaps = await deps.prisma.triggerMap.findMany({
      where: { enabled: true },
      include: {
        action: {
          include: {
            subActions: {
              orderBy: { order: "asc" },
              where: { enabled: true }
            }
          }
        }
      }
    });

    const results: { triggerId: string; actionId: string; actionName: string; matched: boolean; subActionResults?: ExecutionResult[] }[] = [];

    for (const triggerMap of triggerMaps) {
      let matched = triggerMap.eventType === event.type;

      if (matched && triggerMap.condition) {
        const condition = deps.safeJsonParse<Record<string, unknown>>(triggerMap.condition, {});
        matched = deps.evaluateCondition(condition, event);
      }

      results.push({
        triggerId: triggerMap.id,
        actionId: triggerMap.action.id,
        actionName: triggerMap.action.name,
        matched
      });

      if (matched) {
        const subActionResults = await deps.executeAction({
          id: triggerMap.action.id,
          enabled: triggerMap.action.enabled,
          subActions: (triggerMap.action as any).subActions.map((sa: any) => ({
            type: sa.type,
            config: deps.safeJsonParse<any>(sa.config, {})
          }))
        }, event);

        const lastResult = results[results.length - 1];
        if (lastResult) {
          lastResult.subActionResults = subActionResults;
        }
      }
    }

    if (!results.some((result) => result.matched)) {
      const routed = await deps.executeAiActionRouting(event);
      if (routed.ok) {
        results.push({
          triggerId: "ai-route",
          actionId: routed.actionId,
          actionName: routed.actionName,
          matched: true,
          subActionResults: routed.subActionResults
        });
      }
    }

    const wakeWordResult = await deps.executeWakeWordAi(event);

    return reply.send({
      ok: true,
      event: event.type,
      matchedActions: results.filter((r) => r.matched).length,
      totalResults: results,
      wakeWordResult,
      dryRun: true
    });
  });
}
