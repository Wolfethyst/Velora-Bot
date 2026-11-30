import type { FastifyInstance } from "fastify";

type ActivityFeedItem = {
  id?: string;
  eventType: string;
  timestamp: string;
  message: string;
} & Record<string, unknown>;

export type RegisterActivityRoutesDeps = {
  prisma: any;
  fetchDashboardRecentActivity: (limit: number) => Promise<ActivityFeedItem[]>;
};

export function registerActivityRoutes(app: FastifyInstance, deps: RegisterActivityRoutesDeps): void {
  app.get("/logs", async (request, reply) => {
    const query = request.query as { limit?: string; level?: string };
    const limit = Math.min(parseInt(query.limit || "100", 10), 1000);
    const level = query.level || undefined;

    const logs = await deps.prisma.logEntry.findMany({
      where: level ? { level } : {},
      orderBy: { createdAt: "desc" },
      take: limit
    });

    return reply.send({
      ok: true,
      total: logs.length,
      logs
    });
  });

  app.get("/activity/recent", async (request, reply) => {
    const query = request.query as { limit?: string };
    const parsedLimit = parseInt(query.limit || "50", 10);
    const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 200) : 50;

    const dashboardItems = await deps.fetchDashboardRecentActivity(limit);
    const deduped: ActivityFeedItem[] = [];
    const seen = new Set<string>();
    for (const item of dashboardItems) {
      const key = item.id || `${item.eventType}|${item.timestamp}|${item.message}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      deduped.push(item);
      if (deduped.length >= limit) {
        break;
      }
    }

    return reply.send({
      ok: true,
      total: deduped.length,
      items: deduped
    });
  });
}
