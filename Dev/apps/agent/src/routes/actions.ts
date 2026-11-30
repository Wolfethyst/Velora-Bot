import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { veloraEventSchema } from "@velora/shared";
import type { VeloraEvent } from "@velora/shared";
import type { CooldownStore } from "../cooldown.js";

const subActionSchema = z.object({
  type: z.enum(["chat.send", "sound.play", "webhook.post", "obs.control", "clip.create", "csharp.exec", "variable.set", "variable.increment", "ai.reply", "chat.moderate", "stream.update", "overlay.alert", "overlay.image", "overlay.video", "broadcaster.jumpscare", "broadcaster.block", "broadcaster.alert", "tts.speak"]),
  config: z.record(z.any()).default({})
});

const actionInputSchema = z.object({
  name: z.string().min(1).max(100),
  groupName: z.string().max(80).optional(),
  description: z.string().max(500).optional(),
  subActions: z.array(subActionSchema).default([]),
  cooldownSec: z.coerce.number().int().nonnegative().default(0),
  enabled: z.boolean().default(true)
});

const actionUpdateSchema = actionInputSchema.partial().extend({
  subActions: z.array(subActionSchema).optional()
});

function safeJsonParse<T>(value: string, fallback: T): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export type RegisterActionsRoutesDeps = {
  prisma: PrismaClient;
  cooldown: CooldownStore;
  executeAction: (action: any, event: VeloraEvent) => Promise<unknown[]>;
};

export function registerActionsRoutes(app: FastifyInstance, deps: RegisterActionsRoutesDeps): void {
  const { prisma } = deps;

  app.get("/actions", async () => {
    const actions = await prisma.action.findMany({
      include: {
        subActions: {
          orderBy: { order: "asc" }
        },
        triggers: true
      },
      orderBy: { createdAt: "desc" }
    });

    const actionIds = actions.map((action) => action.id);
    const groupRows = actionIds.length > 0
      ? (await prisma.$queryRawUnsafe(
          `SELECT id, groupName FROM "Action" WHERE id IN (${actionIds.map(() => "?").join(",")})`,
          ...actionIds
        )) as Array<{ id: string; groupName: string | null }>
      : [];
    const groupsById = new Map(groupRows.map((row) => [row.id, row.groupName ?? ""]));

    return actions.map((action: any) => ({
      id: action.id,
      name: action.name,
      ...(groupsById.get(action.id)?.trim() ? { groupName: groupsById.get(action.id)?.trim() } : {}),
      description: action.description,
      enabled: action.enabled,
      cooldownSec: action.cooldownSec,
      subActions: action.subActions.map((sa: any) => ({
        id: sa.id,
        type: sa.type,
        config: safeJsonParse<Record<string, unknown>>(sa.config, {}),
        order: sa.order,
        enabled: sa.enabled
      })),
      triggers: action.triggers.map((t: any) => ({
        id: t.id,
        eventType: t.eventType,
        condition: safeJsonParse<Record<string, unknown>>(t.condition || "{}", {}),
        enabled: t.enabled
      })),
      createdAt: action.createdAt,
      updatedAt: action.updatedAt
    }));
  });

  app.post("/actions", async (request, reply) => {
    const input = actionInputSchema.parse(request.body);
    const groupName = typeof input.groupName === "string" ? input.groupName.trim() : "";

    const action = await prisma.action.create({
      data: {
        name: input.name,
        description: input.description || null,
        enabled: input.enabled,
        cooldownSec: input.cooldownSec,
        subActions: {
          create: input.subActions.map((sa, index) => ({
            type: sa.type,
            config: JSON.stringify(sa.config),
            order: index + 1,
            enabled: true
          }))
        }
      },
      include: {
        subActions: true
      }
    });

    if (groupName) {
      await prisma.$executeRawUnsafe(
        `UPDATE "Action" SET "groupName" = ? WHERE id = ?`,
        groupName,
        action.id
      );
    }

    return reply.code(201).send({ id: action.id });
  });

  app.get("/actions/:id", async (request, reply) => {
    const params = request.params as { id: string };
    const action = await prisma.action.findUnique({
      where: { id: params.id },
      include: {
        subActions: { orderBy: { order: "asc" } },
        triggers: true
      }
    });

    if (!action) {
      return reply.code(404).send({ ok: false, error: "Action not found" });
    }

    const groupRow = (await prisma.$queryRawUnsafe(
      `SELECT groupName FROM "Action" WHERE id = ? LIMIT 1`,
      action.id
    )) as Array<{ groupName: string | null }>;
    const groupName = (groupRow[0]?.groupName ?? "").trim();

    return reply.send({
      id: action.id,
      name: action.name,
      ...(groupName ? { groupName } : {}),
      description: action.description,
      enabled: action.enabled,
      cooldownSec: action.cooldownSec,
      subActions: (action as any).subActions.map((sa: any) => ({
        id: sa.id,
        type: sa.type,
        config: safeJsonParse<Record<string, unknown>>(sa.config, {}),
        order: sa.order,
        enabled: sa.enabled
      })),
      triggers: (action as any).triggers.map((t: any) => ({
        id: t.id,
        eventType: t.eventType,
        condition: safeJsonParse<Record<string, unknown>>(t.condition || "{}", {}),
        enabled: t.enabled
      })),
      createdAt: action.createdAt,
      updatedAt: action.updatedAt
    });
  });

  app.put("/actions/:id", async (request, reply) => {
    const params = request.params as { id: string };
    const input = actionUpdateSchema.parse(request.body);

    const existing = await prisma.action.findUnique({ where: { id: params.id } });
    if (!existing) {
      return reply.code(404).send({ ok: false, error: "Action not found" });
    }

    if (input.subActions !== undefined) {
      await prisma.subAction.deleteMany({ where: { actionId: params.id } });

      for (const sa of input.subActions) {
        await prisma.subAction.create({
          data: {
            actionId: params.id,
            type: sa.type,
            config: JSON.stringify(sa.config),
            order: input.subActions.indexOf(sa) + 1,
            enabled: true
          }
        });
      }
    }

    await prisma.action.update({
      where: { id: params.id },
      data: {
        name: input.name ?? existing.name,
        description: input.description !== undefined ? (input.description || null) : existing.description,
        enabled: input.enabled ?? existing.enabled,
        cooldownSec: input.cooldownSec ?? existing.cooldownSec
      }
    });

    if (input.groupName !== undefined) {
      const trimmedGroup = String(input.groupName || "").trim();
      await prisma.$executeRawUnsafe(
        `UPDATE "Action" SET "groupName" = ? WHERE id = ?`,
        trimmedGroup || null,
        params.id
      );
    }

    return reply.send({ ok: true });
  });

  app.delete("/actions/:id", async (request, reply) => {
    const params = request.params as { id: string };
    await prisma.action.delete({ where: { id: params.id } });
    return reply.code(204).send();
  });

  app.post("/actions/:id/test", async (request, reply) => {
    const params = request.params as { id: string };
    const eventInput = request.body as Partial<VeloraEvent>;

    const action = await prisma.action.findUnique({
      where: { id: params.id },
      include: {
        subActions: { orderBy: { order: "asc" }, where: { enabled: true } }
      }
    });

    if (!action) {
      return reply.code(404).send({ ok: false, error: "Action not found" });
    }

    const firstTrigger = await prisma.triggerMap.findFirst({
      where: { actionId: params.id }
    });

    const testEvent = {
      type: (firstTrigger?.eventType || "chat.message") as "chat.message" | "chat.first_words" | "voice.command" | "channel.follow" | "channel.subscribe" | "channel.redeem",
      payload: {},
      ...(eventInput as any)
    };

    const parsedEvent = veloraEventSchema.safeParse(testEvent);
    if (!parsedEvent.success) {
      return reply.code(400).send({
        ok: false,
        error: "Invalid test event payload",
        details: parsedEvent.error.format()
      });
    }

    const validEvent = parsedEvent.data as VeloraEvent;

    const subActionResults = await deps.executeAction({
      id: action.id,
      enabled: action.enabled,
      subActions: (action as any).subActions.map((sa: any) => ({
        type: sa.type,
        config: safeJsonParse<Record<string, unknown>>(sa.config, {})
      }))
    }, validEvent);

    return reply.send({
      ok: true,
      actionName: action.name,
      event: validEvent,
      subActionResults,
      dryRun: true
    });
  });

  app.get("/actions/:id/history", async (request, reply) => {
    const params = request.params as { id: string };
    const query = request.query as { limit?: string };

    const action = await prisma.action.findUnique({ where: { id: params.id } });
    if (!action) {
      return reply.code(404).send({ ok: false, error: "Action not found" });
    }

    const limit = Math.min(parseInt(query.limit || "50"), 500);

    const logs = await prisma.logEntry.findMany({
      where: {
        message: {
          contains: `Action ${params.id}`
        }
      },
      orderBy: { createdAt: "desc" },
      take: limit
    });

    return reply.send({
      ok: true,
      actionId: params.id,
      actionName: action.name,
      executionHistory: logs,
      total: logs.length
    });
  });
}