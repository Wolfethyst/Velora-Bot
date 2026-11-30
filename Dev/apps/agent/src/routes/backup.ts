import type { FastifyInstance } from "fastify";
import type { AiConfig } from "../velora/store.js";

export type RegisterBackupRoutesDeps = {
  prisma: any;
  readAiConfig: () => Promise<AiConfig>;
  writeAiConfig: (config: AiConfig) => Promise<void>;
  backupImportSchema: { parse: (body: unknown) => any };
  safeJsonParse: <T>(value: string, fallback: T) => T;
  buildImportedActionName: (name: string, usedNames: Set<string>) => string;
};

export function registerBackupRoutes(app: FastifyInstance, deps: RegisterBackupRoutesDeps): void {
  app.get("/backup/export", async (_request, reply) => {
    const [actions, variables, aiConfig] = await Promise.all([
      deps.prisma.action.findMany({
        include: {
          subActions: {
            orderBy: { order: "asc" }
          },
          triggers: {
            orderBy: { createdAt: "asc" }
          }
        },
        orderBy: { createdAt: "asc" }
      }),
      deps.prisma.variable.findMany({
        orderBy: [{ scope: "asc" }, { name: "asc" }]
      }),
      deps.readAiConfig()
    ]);

    const backup = {
      kind: "velora-bot-studio-backup" as const,
      version: 1 as const,
      exportedAt: new Date().toISOString(),
      data: {
        aiConfig,
        actions: actions.map((action: any) => ({
          name: action.name,
          ...(action.description ? { description: action.description } : {}),
          enabled: action.enabled,
          cooldownSec: action.cooldownSec,
          subActions: action.subActions.map((sa: any) => ({
            type: sa.type,
            config: deps.safeJsonParse<Record<string, unknown>>(sa.config, {}),
            enabled: sa.enabled
          })),
          triggers: action.triggers.map((trigger: any) => ({
            eventType: trigger.eventType,
            ...(trigger.condition ? { condition: deps.safeJsonParse<Record<string, unknown>>(trigger.condition, {}) } : {}),
            enabled: trigger.enabled
          }))
        })),
        variables: variables.map((variable: any) => ({
          name: variable.name,
          value: variable.value,
          scope: variable.scope as "global" | "session"
        }))
      }
    };

    reply.header("content-type", "application/json; charset=utf-8");
    reply.header("content-disposition", `attachment; filename="velora-backup-${new Date().toISOString().slice(0, 10)}.json"`);
    return reply.send(backup);
  });

  app.post("/backup/import", async (request, reply) => {
    const input = deps.backupImportSchema.parse(request.body);
    const backup = input.backup;
    const usedNames = new Set<string>();

    if (input.mode === "merge") {
      const existingActions = await deps.prisma.action.findMany({ select: { name: true } });
      for (const action of existingActions) {
        usedNames.add(action.name);
      }
    }

    await deps.prisma.$transaction(async (tx: any) => {
      if (input.mode === "replace") {
        await tx.cooldown.deleteMany({});
        await tx.triggerMap.deleteMany({});
        await tx.subAction.deleteMany({});
        await tx.action.deleteMany({});
        await tx.variable.deleteMany({});
      }

      for (const variable of backup.data.variables) {
        if (input.mode === "replace") {
          await tx.variable.create({
            data: {
              name: variable.name,
              value: variable.value,
              scope: variable.scope
            }
          });
          continue;
        }

        await tx.variable.upsert({
          where: {
            scope_name: {
              scope: variable.scope,
              name: variable.name
            }
          },
          update: {
            value: variable.value
          },
          create: {
            name: variable.name,
            value: variable.value,
            scope: variable.scope
          }
        });
      }

      for (const action of backup.data.actions) {
        const actionName = input.mode === "replace" ? action.name : deps.buildImportedActionName(action.name, usedNames);
        const createdAction = await tx.action.create({
          data: {
            name: actionName,
            description: action.description ?? null,
            enabled: action.enabled,
            cooldownSec: action.cooldownSec
          }
        });

        for (const [index, subAction] of action.subActions.entries()) {
          await tx.subAction.create({
            data: {
              actionId: createdAction.id,
              type: subAction.type,
              config: JSON.stringify(subAction.config),
              order: index + 1,
              enabled: subAction.enabled
            }
          });
        }

        for (const trigger of action.triggers) {
          await tx.triggerMap.create({
            data: {
              actionId: createdAction.id,
              eventType: trigger.eventType,
              condition: trigger.condition ? JSON.stringify(trigger.condition) : null,
              enabled: trigger.enabled
            }
          });
        }
      }
    });

    await deps.writeAiConfig(backup.data.aiConfig);

    return reply.send({
      ok: true,
      imported: {
        mode: input.mode,
        actions: backup.data.actions.length,
        variables: backup.data.variables.length,
        aiConfig: true
      }
    });
  });
}
