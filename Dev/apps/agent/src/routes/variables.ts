import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { z } from "zod";

const variableInputSchema = z.object({
  name: z.string().min(1).max(80),
  value: z.string().max(4000).default(""),
  scope: z.enum(["global", "session"]).default("global")
});

const variableUpdateSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  value: z.string().max(4000).optional(),
  scope: z.enum(["global", "session"]).optional()
});

export type RegisterVariablesRoutesDeps = {
  prisma: PrismaClient;
};

export function registerVariablesRoutes(app: FastifyInstance, deps: RegisterVariablesRoutesDeps): void {
  const { prisma } = deps;

  app.get("/variables", async () => {
    const rows = (await prisma.$queryRawUnsafe(
      `SELECT id, name, value, scope, createdAt, updatedAt FROM "Variable" ORDER BY scope ASC, name ASC`
    )) as Array<{ id: string; name: string; value: string; scope: string; createdAt: string; updatedAt: string }>;

    return {
      ok: true,
      variables: rows.map((row: { id: string; name: string; value: string; scope: string; createdAt: string; updatedAt: string }) => ({
        ...row,
        createdAt: new Date(row.createdAt).toISOString(),
        updatedAt: new Date(row.updatedAt).toISOString()
      }))
    };
  });

  app.post("/variables", async (request, reply) => {
    const input = variableInputSchema.parse(request.body);
    const now = new Date().toISOString();
    const id = randomUUID();

    try {
      await prisma.$executeRawUnsafe(
        `INSERT INTO "Variable" (id, name, value, scope, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)`,
        id,
        input.name.trim(),
        input.value,
        input.scope,
        now,
        now
      );
    } catch (error) {
      const message = error instanceof Error ? error.message.toLowerCase() : "";
      if (message.includes("unique")) {
        return reply.code(409).send({ ok: false, error: "Variable already exists in this scope" });
      }
      throw error;
    }

    return reply.code(201).send({ ok: true, id });
  });

  app.put("/variables/:id", async (request, reply) => {
    const params = request.params as { id: string };
    const input = variableUpdateSchema.parse(request.body);

    const existingRows = (await prisma.$queryRawUnsafe(
      `SELECT id, name, value, scope FROM "Variable" WHERE id = ? LIMIT 1`,
      params.id
    )) as Array<{ id: string; name: string; value: string; scope: string }>;
    const existing = existingRows[0];
    if (!existing) {
      return reply.code(404).send({ ok: false, error: "Variable not found" });
    }

    const nextName = input.name?.trim() || existing.name;
    const nextValue = input.value ?? existing.value;
    const nextScope = input.scope ?? existing.scope;

    try {
      await prisma.$executeRawUnsafe(
        `UPDATE "Variable" SET name = ?, value = ?, scope = ?, updatedAt = ? WHERE id = ?`,
        nextName,
        nextValue,
        nextScope,
        new Date().toISOString(),
        params.id
      );
    } catch (error) {
      const message = error instanceof Error ? error.message.toLowerCase() : "";
      if (message.includes("unique")) {
        return reply.code(409).send({ ok: false, error: "Variable already exists in this scope" });
      }
      throw error;
    }

    return { ok: true };
  });

  app.delete("/variables/:id", async (request, reply) => {
    const params = request.params as { id: string };
    await prisma.$executeRawUnsafe(`DELETE FROM "Variable" WHERE id = ?`, params.id);
    return reply.code(204).send();
  });
}