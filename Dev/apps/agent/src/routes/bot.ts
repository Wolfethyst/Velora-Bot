import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { VeloraToken } from "../velora/store.js";

type BotIdentityView = {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  source?: string;
};

const botSelectSchema = z.object({
  botId: z.string().min(1)
});

const botCreateSchema = z.object({
  username: z.string().min(3).max(32),
  displayName: z.string().min(1).max(64).optional()
});

const botCustomizeSchema = z.object({
  displayName: z.string().min(1).max(64)
});

const botAvatarUploadSchema = z.object({
  botId: z.string().optional(),
  fileName: z.string().min(1),
  contentType: z.string().min(1),
  dataBase64: z.string().min(1)
});

const botDeleteParamsSchema = z.object({
  botId: z.string().min(1)
});

function toBotIdentity(raw: unknown, fallbackSource?: string): BotIdentityView | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }

  const item = raw as Record<string, unknown>;
  const nestedBot = (item.bot && typeof item.bot === "object") ? (item.bot as Record<string, unknown>) : null;
  const nestedUser = (item.user && typeof item.user === "object") ? (item.user as Record<string, unknown>) : null;

  const id = String(item.id ?? item.botId ?? item._id ?? nestedBot?.id ?? nestedUser?.id ?? "").trim();
  const username = String(
    item.username ?? item.handle ?? item.login ?? nestedBot?.username ?? nestedBot?.handle ?? nestedUser?.username ?? nestedUser?.handle ?? ""
  ).trim();
  const displayName = String(
    item.displayName ?? item.display_name ?? item.name ?? nestedBot?.displayName ?? nestedBot?.name ?? nestedUser?.displayName ?? username
  ).trim();
  const avatarUrlRaw = item.avatarUrl ?? item.avatar_url ?? item.avatar ?? nestedBot?.avatarUrl ?? nestedUser?.avatarUrl ?? null;
  const avatarUrl = avatarUrlRaw ? String(avatarUrlRaw) : null;
  const source = String(item.source ?? fallbackSource ?? "").trim() || undefined;

  if (!id || !username) {
    return null;
  }

  return {
    id,
    username,
    displayName: displayName || username,
    avatarUrl,
    ...(source ? { source } : {})
  };
}

function extractBotsFromPayload(payload: unknown, fallbackSource?: string): BotIdentityView[] {
  if (Array.isArray(payload)) {
    return payload
      .map((item) => toBotIdentity(item, fallbackSource))
      .filter((item): item is BotIdentityView => Boolean(item));
  }

  if (!payload || typeof payload !== "object") {
    return [];
  }

  const obj = payload as Record<string, unknown>;
  const list = Array.isArray(obj.bots)
    ? obj.bots
    : Array.isArray(obj.items)
      ? obj.items
      : Array.isArray(obj.data)
        ? obj.data
      : Array.isArray(obj.results)
          ? obj.results
        : [];

  return list
    .map((item) => toBotIdentity(item, fallbackSource))
    .filter((item): item is BotIdentityView => Boolean(item));
}

export type RegisterBotRoutesDeps = {
  getToken: () => VeloraToken | null;
  refreshVeloraTokenIfNeeded: (force?: boolean) => Promise<boolean>;
  veloraAuthorizedRequest: (path: string, token: string, init?: RequestInit) => Promise<Response>;
  parseJsonBodySafe: (response: Response) => Promise<unknown>;
};

export function registerBotRoutes(app: FastifyInstance, deps: RegisterBotRoutesDeps): void {
  app.get("/bot/status", async (request, reply) => {
    if (!deps.getToken()?.accessToken) {
      return reply.code(401).send({ ok: false, error: "Not authenticated. Connect your Velora account first." });
    }

    await deps.refreshVeloraTokenIfNeeded();
    if (!deps.getToken()?.accessToken) {
      return reply.code(401).send({ ok: false, error: "Session expired. Reconnect your Velora account." });
    }

    let accessToken = deps.getToken()!.accessToken;

    let [currentResponse, availableResponse, accountBotsResponse] = await Promise.all([
      deps.veloraAuthorizedRequest("/api/integrations/oauth/bot/current", accessToken),
      deps.veloraAuthorizedRequest("/api/integrations/oauth/bot/available", accessToken),
      deps.veloraAuthorizedRequest("/api/bots", accessToken)
    ]);

    if (
      (currentResponse.status === 401 || availableResponse.status === 401 || accountBotsResponse.status === 401)
      && await deps.refreshVeloraTokenIfNeeded(true)
    ) {
      if (!deps.getToken()?.accessToken) {
        return reply.code(401).send({ ok: false, error: "Session expired. Reconnect your Velora account." });
      }

      accessToken = deps.getToken()!.accessToken;
      [currentResponse, availableResponse, accountBotsResponse] = await Promise.all([
        deps.veloraAuthorizedRequest("/api/integrations/oauth/bot/current", accessToken),
        deps.veloraAuthorizedRequest("/api/integrations/oauth/bot/available", accessToken),
        deps.veloraAuthorizedRequest("/api/bots", accessToken)
      ]);
    }

    if (currentResponse.status === 401 && availableResponse.status === 401 && accountBotsResponse.status === 401) {
      return reply.code(401).send({ ok: false, error: "Session expired. Reconnect your Velora account." });
    }

    const current = await deps.parseJsonBodySafe(currentResponse);
    const available = await deps.parseJsonBodySafe(availableResponse);
    const accountBots = await deps.parseJsonBodySafe(accountBotsResponse);

    const normalizedCurrent = currentResponse.ok
      ? current
      : {
          connected: false,
          bot: null
        };

    const availableBots = extractBotsFromPayload(available, "oauth-available");
    const ownedBots = extractBotsFromPayload(accountBots, "account-bots");

    const mergedBotsById = new Map<string, BotIdentityView>();
    for (const bot of [...availableBots, ...ownedBots]) {
      const existing = mergedBotsById.get(bot.id);
      if (!existing) {
        mergedBotsById.set(bot.id, bot);
        continue;
      }

      const mergedSource = [existing.source, bot.source].filter(Boolean).join("+");

      mergedBotsById.set(bot.id, {
        ...existing,
        ...bot,
        displayName: bot.displayName || existing.displayName,
        username: bot.username || existing.username,
        avatarUrl: bot.avatarUrl ?? existing.avatarUrl,
        ...(mergedSource ? { source: mergedSource } : {})
      });
    }

    const mergedBots = Array.from(mergedBotsById.values());

    return {
      ok: true,
      current: normalizedCurrent,
      available: {
        success: availableResponse.ok || accountBotsResponse.ok,
        bots: mergedBots
      },
      account: {
        success: accountBotsResponse.ok,
        bots: ownedBots
      },
      errors: {
        currentStatus: currentResponse.status,
        availableStatus: availableResponse.status,
        accountBotsStatus: accountBotsResponse.status
      }
    };
  });

  app.post("/bot/select", async (request, reply) => {
    if (!deps.getToken()?.accessToken) {
      return reply.code(401).send({ ok: false, error: "Not authenticated. Connect your Velora account first." });
    }

    const input = botSelectSchema.parse(request.body);
    const response = await deps.veloraAuthorizedRequest("/api/integrations/oauth/bot/select", deps.getToken()!.accessToken, {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify(input)
    });

    const data = await deps.parseJsonBodySafe(response);
    if (!response.ok) {
      return reply.code(response.status).send({ ok: false, error: "Failed to attach bot", details: data });
    }

    return { ok: true, result: data };
  });

  app.post("/bot/create", async (request, reply) => {
    if (!deps.getToken()?.accessToken) {
      return reply.code(401).send({ ok: false, error: "Not authenticated. Connect your Velora account first." });
    }

    const input = botCreateSchema.parse(request.body);
    const response = await deps.veloraAuthorizedRequest("/api/integrations/oauth/bot/create", deps.getToken()!.accessToken, {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify(input)
    });

    const data = await deps.parseJsonBodySafe(response);
    if (!response.ok) {
      return reply.code(response.status).send({ ok: false, error: "Failed to create bot", details: data });
    }

    return { ok: true, result: data };
  });

  app.delete("/bot/:botId", async (request, reply) => {
    if (!deps.getToken()?.accessToken) {
      return reply.code(401).send({ ok: false, error: "Not authenticated. Connect your Velora account first." });
    }

    const params = botDeleteParamsSchema.parse(request.params);
    const response = await deps.veloraAuthorizedRequest(`/api/bots/${encodeURIComponent(params.botId)}`, deps.getToken()!.accessToken, {
      method: "DELETE"
    });

    const data = await deps.parseJsonBodySafe(response);
    if (!response.ok) {
      return reply.code(response.status).send({ ok: false, error: "Failed to delete bot", details: data });
    }

    return { ok: true, result: data };
  });

  app.post("/bot/customize", async (request, reply) => {
    if (!deps.getToken()?.accessToken) {
      return reply.code(401).send({ ok: false, error: "Not authenticated. Connect your Velora account first." });
    }

    const input = botCustomizeSchema.parse(request.body);
    const response = await deps.veloraAuthorizedRequest("/api/integrations/oauth/bot/customize", deps.getToken()!.accessToken, {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify(input)
    });

    const data = await deps.parseJsonBodySafe(response);
    if (!response.ok) {
      return reply.code(response.status).send({ ok: false, error: "Failed to set custom bot name", details: data });
    }

    return { ok: true, result: data };
  });

  app.delete("/bot/customize", async (_request, reply) => {
    if (!deps.getToken()?.accessToken) {
      return reply.code(401).send({ ok: false, error: "Not authenticated. Connect your Velora account first." });
    }

    const response = await deps.veloraAuthorizedRequest("/api/integrations/oauth/bot/customize", deps.getToken()!.accessToken, {
      method: "DELETE"
    });

    const data = await deps.parseJsonBodySafe(response);
    if (!response.ok) {
      return reply.code(response.status).send({ ok: false, error: "Failed to clear custom bot name", details: data });
    }

    return { ok: true, result: data };
  });

  app.post("/bot/avatar", async (request, reply) => {
    if (!deps.getToken()?.accessToken) {
      return reply.code(401).send({ ok: false, error: "Not authenticated. Connect your Velora account first." });
    }

    const input = botAvatarUploadSchema.parse(request.body);

    let targetBotId = input.botId;
    if (!targetBotId) {
      const currentBotResponse = await deps.veloraAuthorizedRequest("/api/integrations/oauth/bot/current", deps.getToken()!.accessToken);
      const currentBotData = await deps.parseJsonBodySafe(currentBotResponse) as any;

      if (!currentBotResponse.ok) {
        return reply.code(currentBotResponse.status).send({
          ok: false,
          error: "Failed to fetch current bot before avatar upload",
          details: currentBotData
        });
      }

      targetBotId = currentBotData?.bot?.id;
    }

    if (!targetBotId) {
      return reply.code(400).send({ ok: false, error: "No bot selected. Attach or create a bot first." });
    }

    const fileBuffer = Buffer.from(input.dataBase64, "base64");
    if (!fileBuffer.length) {
      return reply.code(400).send({ ok: false, error: "Uploaded file payload is empty" });
    }

    const form = new FormData();
    form.append("file", new Blob([fileBuffer], { type: input.contentType }), input.fileName);

    const uploadResponse = await deps.veloraAuthorizedRequest(
      `/api/integrations/oauth/bot/${encodeURIComponent(targetBotId)}/avatar`,
      deps.getToken()!.accessToken,
      {
        method: "POST",
        body: form
      }
    );

    const uploadData = await deps.parseJsonBodySafe(uploadResponse);
    if (!uploadResponse.ok) {
      return reply.code(uploadResponse.status).send({ ok: false, error: "Failed to upload bot avatar", details: uploadData });
    }

    return { ok: true, result: uploadData };
  });
}
