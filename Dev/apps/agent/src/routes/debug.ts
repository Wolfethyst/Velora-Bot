import type { FastifyInstance } from "fastify";
import { detectRunner } from "../actions/csharp.js";

type NativeChatIntakeState = {
  running: boolean;
  channelId: string | null;
  initialized: boolean;
  lastPollAt: string | null;
  lastError: string | null;
  processedMessages: number;
};

export type RegisterDebugRoutesDeps = {
  obsConnected: () => boolean;
  prisma: any;
  cooldownSize: () => number;
  getIntakeSamples: () => unknown[];
  getNativeChatState: () => NativeChatIntakeState;
  nativeChatSeenCount: () => number;
  hasActiveSession: () => boolean;
  csharpConfig: {
    enabled: boolean;
    timeoutMs: number;
    preferred: string;
  };
};

export function registerDebugRoutes(app: FastifyInstance, deps: RegisterDebugRoutesDeps): void {
  app.post("/obs/placeholder", async () => {
    return {
      ok: true,
      note: "Connect obs-websocket here",
      connected: deps.obsConnected()
    };
  });

  app.get("/debug/stats", async () => {
    const actionCount = await deps.prisma.action.count();
    const enabledCount = await deps.prisma.action.count({ where: { enabled: true } });
    const triggerMapCount = await deps.prisma.triggerMap.count();
    const logCount = await deps.prisma.logEntry.count();
    const recentLogs = await deps.prisma.logEntry.findMany({
      orderBy: { createdAt: "desc" },
      take: 5
    });

    return {
      ok: true,
      actions: {
        total: actionCount,
        enabled: enabledCount
      },
      triggers: {
        total: triggerMapCount
      },
      logs: {
        total: logCount,
        recent: recentLogs
      },
      cooldowns: {
        active: deps.cooldownSize()
      },
      uptime: process.uptime(),
      timestamp: new Date().toISOString()
    };
  });

  app.get("/debug/runtimes", async () => {
    const runner = await detectRunner().catch(() => null);

    return {
      ok: true,
      csharp: {
        enabled: deps.csharpConfig.enabled,
        timeoutMs: deps.csharpConfig.timeoutMs,
        detected: runner || "none",
        preferred: deps.csharpConfig.preferred || "auto"
      }
    };
  });

  app.get("/debug/intake-samples", async (request) => {
    const query = request.query as { limit?: string };
    const limit = Math.min(Math.max(parseInt(query.limit || "10", 10) || 10, 1), 25);

    const samples = deps.getIntakeSamples();
    return {
      ok: true,
      total: samples.length,
      samples: samples.slice(0, limit)
    };
  });

  app.get("/debug/native-chat-intake", async () => ({
    ok: true,
    state: {
      ...deps.getNativeChatState(),
      seenMessages: deps.nativeChatSeenCount(),
      connected: deps.hasActiveSession()
    }
  }));
}
