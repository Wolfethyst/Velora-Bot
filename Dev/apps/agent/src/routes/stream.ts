import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { VeloraToken } from "../velora/store.js";

const streamInfoUpdateSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  categorySlug: z.string().trim().min(1).max(120).optional()
});

export type StreamCategoryView = {
  slug: string;
  name: string;
  thumbnailUrl?: string;
  viewerCount?: number;
};

export type RegisterStreamRoutesDeps = {
  getToken: () => VeloraToken | null;
  refreshVeloraTokenIfNeeded: (force?: boolean) => Promise<boolean>;
  veloraAuthorizedRequest: (path: string, token: string, init?: RequestInit) => Promise<Response>;
  parseJsonBodySafe: (response: Response) => Promise<unknown>;
  normalizeStreamInfo: (payload: unknown) => Record<string, unknown>;
  normalizeStreamCategories: (payload: unknown) => StreamCategoryView[];
  getNextCursor: (payload: unknown, currentCursor: string | null) => string | null;
  getNextPageNumber: (payload: unknown, currentPage: number) => number | null;
  broadcastRealtimeEvent: (type: string, payload: Record<string, unknown>) => void;
};

export function registerStreamRoutes(app: FastifyInstance, deps: RegisterStreamRoutesDeps): void {
  app.get("/stream/info", async (_request, reply) => {
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Not authenticated" });
    }

    await deps.refreshVeloraTokenIfNeeded();
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Session expired. Reconnect your Velora account." });
    }

    let response = await deps.veloraAuthorizedRequest("/api/integrations/oauth/stream/info", deps.getToken()!.accessToken);
    if (response.status === 401 && await deps.refreshVeloraTokenIfNeeded(true) && deps.getToken()?.accessToken) {
      response = await deps.veloraAuthorizedRequest("/api/integrations/oauth/stream/info", deps.getToken()!.accessToken);
    }

    const payload = await deps.parseJsonBodySafe(response);
    if (!response.ok) {
      return reply.status(response.status).send({ ok: false, error: typeof payload === "object" && payload && "message" in payload ? String((payload as Record<string, unknown>).message) : "Failed to load stream info" });
    }

    const info = deps.normalizeStreamInfo(payload);
    deps.broadcastRealtimeEvent("stream.info", info as Record<string, unknown>);
    return reply.send({ ok: true, info });
  });

  app.put("/stream/info", async (request, reply) => {
    const body = streamInfoUpdateSchema.parse(request.body);
    if (!body.title && !body.categorySlug) {
      return reply.status(400).send({ ok: false, error: "Provide a title and/or category." });
    }

    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Not authenticated" });
    }

    await deps.refreshVeloraTokenIfNeeded();
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Session expired. Reconnect your Velora account." });
    }

    const requestPayload = JSON.stringify({
      ...(body.title ? { title: body.title } : {}),
      ...(body.categorySlug ? { categorySlug: body.categorySlug } : {})
    });

    let response = await deps.veloraAuthorizedRequest("/api/integrations/oauth/stream/info", deps.getToken()!.accessToken, {
      method: "PUT",
      headers: {
        "content-type": "application/json"
      },
      body: requestPayload
    });

    if (response.status === 401 && await deps.refreshVeloraTokenIfNeeded(true) && deps.getToken()?.accessToken) {
      response = await deps.veloraAuthorizedRequest("/api/integrations/oauth/stream/info", deps.getToken()!.accessToken, {
        method: "PUT",
        headers: {
          "content-type": "application/json"
        },
        body: requestPayload
      });
    }

    const updateResult = await deps.parseJsonBodySafe(response);
    if (!response.ok) {
      return reply.status(response.status).send({ ok: false, error: typeof updateResult === "object" && updateResult && "message" in updateResult ? String((updateResult as Record<string, unknown>).message) : "Failed to update stream info" });
    }

    const refreshed = await deps.veloraAuthorizedRequest("/api/integrations/oauth/stream/info", deps.getToken()!.accessToken);
    const refreshedPayload = await deps.parseJsonBodySafe(refreshed);
    const info = deps.normalizeStreamInfo(refreshedPayload);
    deps.broadcastRealtimeEvent("stream.info", info as Record<string, unknown>);
    return reply.send({ ok: true, info });
  });

  app.get("/stream/categories", async (_request, reply) => {
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Not authenticated" });
    }

    await deps.refreshVeloraTokenIfNeeded();
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Session expired. Reconnect your Velora account." });
    }

    const merged = new Map<string, StreamCategoryView>();
    const visitedCursors = new Set<string>();
    let cursor: string | null = null;
    let pageNumber = 1;
    let usingCursorPagination = false;
    let previousCategoryCount = 0;

    for (let page = 0; page < 60; page += 1) {
      const query = new URLSearchParams();
      query.set("limit", "100");

      if (usingCursorPagination && cursor) {
        query.set("cursor", cursor);
      } else {
        query.set("page", String(pageNumber));
      }

      const path = `/api/integrations/oauth/stream/categories?${query.toString()}`;

      let response = await deps.veloraAuthorizedRequest(path, deps.getToken()!.accessToken);
      if (response.status === 401 && await deps.refreshVeloraTokenIfNeeded(true) && deps.getToken()?.accessToken) {
        response = await deps.veloraAuthorizedRequest(path, deps.getToken()!.accessToken);
      }

      const payload = await deps.parseJsonBodySafe(response);
      if (!response.ok) {
        return reply.status(response.status).send({
          ok: false,
          error:
            typeof payload === "object" && payload && "message" in payload
              ? String((payload as Record<string, unknown>).message)
              : "Failed to load categories"
        });
      }

      const pageCategories = deps.normalizeStreamCategories(payload);
      for (const category of pageCategories) {
        if (!merged.has(category.slug)) {
          merged.set(category.slug, category);
        }
      }

      const mergedSizeNow = merged.size;
      const addedOnThisPage = mergedSizeNow - previousCategoryCount;
      previousCategoryCount = mergedSizeNow;

      const nextCursor = deps.getNextCursor(payload, cursor);
      if (nextCursor && !visitedCursors.has(nextCursor)) {
        visitedCursors.add(nextCursor);
        cursor = nextCursor;
        usingCursorPagination = true;
        continue;
      }

      const nextPage = deps.getNextPageNumber(payload, pageNumber);
      if (!usingCursorPagination && nextPage && nextPage > pageNumber) {
        pageNumber = nextPage;
        continue;
      }

      if (addedOnThisPage <= 0) {
        break;
      }

      break;
    }

    return reply.send({ ok: true, categories: Array.from(merged.values()) });
  });
}
