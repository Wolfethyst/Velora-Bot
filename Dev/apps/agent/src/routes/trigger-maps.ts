import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "@prisma/client";
import { ZodError, z } from "zod";

const triggerConditionSchema = z.object({
  field: z.string().min(1),
  operator: z.enum(["contains", "equals", "not_equals", "starts_with", "ends_with", "regex", "gt", "gte", "lt", "lte", "exists"]),
  value: z.any().optional(),
  caseSensitive: z.boolean().optional()
});

const triggerMapInputSchema = z.object({
  actionId: z.string(),
  eventType: z.enum(["chat.message", "chat.first_words", "voice.command", "channel.follow", "channel.subscribe", "channel.redeem"]),
  condition: triggerConditionSchema.or(z.record(z.any())).optional(),
  enabled: z.boolean().default(true)
});

const triggerMapUpdateSchema = triggerMapInputSchema.partial();

function safeJsonParse<T>(value: string, fallback: T): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export type RegisterTriggerMapsRoutesDeps = {
  prisma: PrismaClient;
};

export function registerTriggerMapsRoutes(app: FastifyInstance, deps: RegisterTriggerMapsRoutesDeps): void {
  const { prisma } = deps;

  app.get("/trigger-maps", async () => {
    const maps = await prisma.triggerMap.findMany({
      orderBy: { createdAt: "desc" }
    });

    const actionIds = Array.from(new Set(maps.map((map: any) => map.actionId).filter((actionId: unknown): actionId is string => typeof actionId === "string" && actionId.length > 0)));
    const actions = actionIds.length > 0
      ? await prisma.action.findMany({
          where: { id: { in: actionIds } },
          select: { id: true, name: true }
        })
      : [];
    const actionNamesById = new Map(actions.map((action) => [action.id, action.name]));

    return maps.map((m: any) => ({
      id: m.id,
      actionId: m.actionId,
      actionName: actionNamesById.get(m.actionId) || "(deleted action)",
      eventType: m.eventType,
      condition: safeJsonParse<Record<string, unknown>>(m.condition || "{}", {}),
      enabled: m.enabled,
      createdAt: m.createdAt
    }));
  });

  app.post("/trigger-maps", async (request, reply) => {
    try {
      const input = triggerMapInputSchema.parse(request.body);

      const action = await prisma.action.findUnique({ where: { id: input.actionId } });
      if (!action) {
        return reply.code(404).send({ ok: false, error: "Action not found" });
      }

      const tm = await prisma.triggerMap.create({
        data: {
          actionId: input.actionId,
          eventType: input.eventType,
          condition: input.condition ? JSON.stringify(input.condition) : null,
          enabled: input.enabled
        }
      });

      return reply.code(201).send({ id: tm.id });
    } catch (error) {
      if (error instanceof ZodError) {
        return reply.code(400).send({ ok: false, error: "Invalid trigger payload", details: error.flatten() });
      }
      throw error;
    }
  });

  app.put("/trigger-maps/:id", async (request, reply) => {
    const params = request.params as { id: string };
    try {
      const input = triggerMapUpdateSchema.parse(request.body);

      const existing = await prisma.triggerMap.findUnique({ where: { id: params.id } });
      if (!existing) {
        return reply.code(404).send({ ok: false, error: "Trigger map not found" });
      }

      if (input.actionId) {
        const action = await prisma.action.findUnique({ where: { id: input.actionId } });
        if (!action) {
          return reply.code(404).send({ ok: false, error: "Action not found" });
        }
      }

      await prisma.triggerMap.update({
        where: { id: params.id },
        data: {
          actionId: input.actionId ?? existing.actionId,
          eventType: input.eventType ?? existing.eventType,
          condition: input.condition ? JSON.stringify(input.condition) : existing.condition,
          enabled: input.enabled ?? existing.enabled
        }
      });

      return reply.send({ ok: true });
    } catch (error) {
      if (error instanceof ZodError) {
        return reply.code(400).send({ ok: false, error: "Invalid trigger payload", details: error.flatten() });
      }
      throw error;
    }
  });

  app.delete("/trigger-maps/:id", async (request, reply) => {
    const params = request.params as { id: string };
    await prisma.triggerMap.delete({ where: { id: params.id } });
    return reply.code(204).send();
  });
}