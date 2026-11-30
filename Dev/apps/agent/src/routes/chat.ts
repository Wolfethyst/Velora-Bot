import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { VeloraToken } from "../velora/store.js";

const chatSendSchema = z.object({
  message: z.string().trim().min(1).max(500),
  channelId: z.string().trim().optional()
});

export type RegisterChatRoutesDeps = {
  getToken: () => VeloraToken | null;
  refreshVeloraTokenIfNeeded: (force?: boolean) => Promise<boolean>;
  resolveOAuthChannelId: (accessToken: string) => Promise<string | null>;
  veloraAuthorizedRequest: (path: string, token: string, init?: RequestInit) => Promise<Response>;
  parseJsonBodySafe: (response: Response) => Promise<unknown>;
  broadcastRealtimeEvent: (type: string, payload: Record<string, unknown>) => void;
  broadcastOverlayEvent: (type: string, payload: Record<string, unknown>) => void;
  fetchNativeChatHistory: (accessToken: string, channelId: string) => Promise<unknown[]>;
};

export function registerChatRoutes(app: FastifyInstance, deps: RegisterChatRoutesDeps): void {
  app.get("/chat/history", async (request, reply) => {
    const query = request.query as { limit?: string; channelId?: string };
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Not authenticated" });
    }

    await deps.refreshVeloraTokenIfNeeded();
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Session expired. Reconnect your Velora account." });
    }

    let accessToken = deps.getToken()!.accessToken;
    let channelId = typeof query.channelId === "string" && query.channelId.trim() ? query.channelId.trim() : await deps.resolveOAuthChannelId(accessToken);
    if (!channelId && await deps.refreshVeloraTokenIfNeeded(true)) {
      if (!deps.getToken()?.accessToken) {
        return reply.status(401).send({ ok: false, error: "Session expired. Reconnect your Velora account." });
      }
      accessToken = deps.getToken()!.accessToken;
      channelId = await deps.resolveOAuthChannelId(accessToken);
    }

    if (!channelId) {
      return reply.status(400).send({ ok: false, error: "Could not resolve channel for chat history." });
    }

    try {
      const limit = Math.min(Math.max(parseInt(query.limit || "40", 10) || 40, 1), 100);
      const messages = await deps.fetchNativeChatHistory(accessToken, channelId);
      return reply.send({ ok: true, channelId, messages: messages.slice(-limit) });
    } catch (error) {
      return reply.status(502).send({ ok: false, error: error instanceof Error ? error.message : "Failed to load chat history" });
    }
  });

  app.post("/chat/send", async (request, reply) => {
    const body = chatSendSchema.parse(request.body);
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Not authenticated" });
    }

    await deps.refreshVeloraTokenIfNeeded();
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Session expired. Reconnect your Velora account." });
    }

    try {
      const channelId = body.channelId || (await deps.resolveOAuthChannelId(deps.getToken()!.accessToken));
      if (!channelId) {
        return reply.status(400).send({ ok: false, error: "Could not resolve chat channel." });
      }

      let response = await deps.veloraAuthorizedRequest(
        `/api/integrations/oauth/chat/channels/${encodeURIComponent(channelId)}/messages`,
        deps.getToken()!.accessToken,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json"
          },
          body: JSON.stringify({ message: body.message })
        }
      );

      if (response.status === 401 && await deps.refreshVeloraTokenIfNeeded(true) && deps.getToken()?.accessToken) {
        response = await deps.veloraAuthorizedRequest(
          `/api/integrations/oauth/chat/channels/${encodeURIComponent(channelId)}/messages`,
          deps.getToken()!.accessToken,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              accept: "application/json"
            },
            body: JSON.stringify({ message: body.message })
          }
        );
      }

      const payload = await deps.parseJsonBodySafe(response);
      if (!response.ok) {
        return reply.status(response.status).send({
          ok: false,
          error:
            typeof payload === "object" && payload && "message" in payload
              ? String((payload as Record<string, unknown>).message)
              : "Failed to send chat message"
        });
      }

      return reply.send({ ok: true, channelId, transport: "oauth-broadcaster" });
    } catch (error) {
      return reply.status(502).send({ ok: false, error: error instanceof Error ? error.message : "Failed to send chat message" });
    }
  });

  app.post("/chat/moderate", async (request, reply) => {
    const body = request.body as { action?: string; username?: string; messageId?: string; durationSec?: number; reason?: string; channelId?: string };
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Not authenticated" });
    }
    await deps.refreshVeloraTokenIfNeeded();
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Session expired" });
    }

    const action = String(body.action ?? "").toLowerCase().trim();
    if (!["ban", "timeout", "unban", "delete", "pin", "unpin", "mod", "unmod", "purge"].includes(action)) {
      return reply.status(400).send({ ok: false, error: `Invalid moderation action: ${action}` });
    }

    const channelId = body.channelId || (await deps.resolveOAuthChannelId(deps.getToken()!.accessToken));
    if (!channelId) {
      return reply.status(400).send({ ok: false, error: "Could not resolve channel" });
    }

    const payload: Record<string, unknown> = { action };
    if (body.username) payload.username = body.username;
    if (body.messageId) payload.messageId = body.messageId;
    if (action === "timeout") payload.durationSec = Number(body.durationSec) || 300;
    if (body.reason) payload.reason = body.reason;

    let response = await deps.veloraAuthorizedRequest(
      `/api/integrations/oauth/chat/channels/${encodeURIComponent(channelId)}/moderate`,
      deps.getToken()!.accessToken,
      { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(payload) }
    );

    if (response.status === 401 && (await deps.refreshVeloraTokenIfNeeded(true)) && deps.getToken()?.accessToken) {
      response = await deps.veloraAuthorizedRequest(
        `/api/integrations/oauth/chat/channels/${encodeURIComponent(channelId)}/moderate`,
        deps.getToken()!.accessToken,
        { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(payload) }
      );
    }

    const data = await deps.parseJsonBodySafe(response);
    if (!response.ok) {
      return reply.status(response.status).send({
        ok: false,
        error: typeof data === "object" && data && "message" in data ? String((data as Record<string, unknown>).message) : `Moderation failed (${response.status})`
      });
    }
    return reply.send({ ok: true });
  });

  app.post("/chat/clear", async (request, reply) => {
    const body = request.body as { channelId?: string } | null;
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Not authenticated" });
    }
    await deps.refreshVeloraTokenIfNeeded();
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Session expired" });
    }

    const channelId = (body && body.channelId) || (await deps.resolveOAuthChannelId(deps.getToken()!.accessToken));
    if (!channelId) {
      return reply.status(400).send({ ok: false, error: "Could not resolve channel" });
    }

    let response = await deps.veloraAuthorizedRequest(
      `/api/chat/channels/${encodeURIComponent(channelId)}/clear`,
      deps.getToken()!.accessToken,
      { method: "POST", headers: { "content-type": "application/json", accept: "application/json" } }
    );

    if (response.status === 401 && (await deps.refreshVeloraTokenIfNeeded(true)) && deps.getToken()?.accessToken) {
      response = await deps.veloraAuthorizedRequest(
        `/api/chat/channels/${encodeURIComponent(channelId)}/clear`,
        deps.getToken()!.accessToken,
        { method: "POST", headers: { "content-type": "application/json", accept: "application/json" } }
      );
    }

    if (!response.ok) {
      const data = await deps.parseJsonBodySafe(response);
      return reply.status(response.status).send({
        ok: false,
        error: typeof data === "object" && data && "message" in data ? String((data as Record<string, unknown>).message) : `Clear chat failed (${response.status})`
      });
    }

    deps.broadcastRealtimeEvent("chat.cleared", {
      channelId,
      timestamp: new Date().toISOString()
    });
    deps.broadcastOverlayEvent("chat.cleared", {
      channelId,
      timestamp: new Date().toISOString()
    });

    return reply.send({ ok: true });
  });

  app.get("/badges/catalog", async (_request, reply) => {
    try {
      const response = await fetch("https://api.velora.tv/api/badges/catalog", {
        headers: { accept: "application/json" }
      });
      const data = await response.json();
      if (!response.ok) {
        return reply.status(response.status).send({ ok: false, error: "Failed to fetch badge catalog" });
      }
      return reply.send({ ok: true, ...data });
    } catch {
      return reply.status(502).send({ ok: false, error: "Failed to fetch badge catalog" });
    }
  });

  app.get("/chat/settings", async (_request, reply) => {
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Not authenticated" });
    }
    await deps.refreshVeloraTokenIfNeeded();
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Session expired" });
    }
    try {
      const response = await deps.veloraAuthorizedRequest("/api/creator/chat/settings", deps.getToken()!.accessToken);
      const data = await response.json();
      if (!response.ok) return reply.status(response.status).send({ ok: false, error: "Failed to fetch chat settings" });
      return reply.send({ ok: true, settings: data });
    } catch {
      return reply.status(502).send({ ok: false, error: "Failed to fetch chat settings" });
    }
  });

  app.patch("/chat/settings", async (request, reply) => {
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Not authenticated" });
    }
    await deps.refreshVeloraTokenIfNeeded();
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Session expired" });
    }
    try {
      const response = await deps.veloraAuthorizedRequest("/api/creator/chat/settings", deps.getToken()!.accessToken, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(request.body)
      });
      const data = await response.json();
      if (!response.ok) return reply.status(response.status).send({ ok: false, error: "Failed to update chat settings" });
      return reply.send({ ok: true, settings: data });
    } catch {
      return reply.status(502).send({ ok: false, error: "Failed to update chat settings" });
    }
  });
}
