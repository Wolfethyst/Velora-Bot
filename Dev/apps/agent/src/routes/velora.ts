import type { FastifyInstance } from "fastify";
import type { VeloraToken } from "../velora/store.js";

export type RegisterVeloraRoutesDeps = {
  getToken: () => VeloraToken | null;
  refreshVeloraTokenIfNeeded: (force?: boolean) => Promise<boolean>;
  resolveOAuthChannelId: (accessToken: string) => Promise<string | null>;
  resolveOAuthChannelUsername: (accessToken: string) => Promise<string | null>;
  veloraAuthorizedRequest: (path: string, token: string, init?: RequestInit) => Promise<Response>;
  parseJsonBodySafe: (response: Response) => Promise<unknown>;
};

export function registerVeloraRoutes(app: FastifyInstance, deps: RegisterVeloraRoutesDeps): void {
  app.get("/velora/redeems", async (_request, reply) => {
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Not authenticated" });
    }

    await deps.refreshVeloraTokenIfNeeded();
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Session expired. Reconnect your Velora account." });
    }

    let accessToken = deps.getToken()!.accessToken;
    let channelId = await deps.resolveOAuthChannelId(accessToken);
    if (!channelId && await deps.refreshVeloraTokenIfNeeded(true)) {
      if (!deps.getToken()?.accessToken) {
        return reply.status(401).send({ ok: false, error: "Session expired. Reconnect your Velora account." });
      }
      accessToken = deps.getToken()!.accessToken;
      channelId = await deps.resolveOAuthChannelId(accessToken);
    }

    if (!channelId) {
      return reply.status(401).send({ ok: false, error: "Could not resolve channel ID. Reconnect your Velora account." });
    }

    try {
      const pointsItemsRes = await fetch(
        `https://api.velora.tv/api/channel-points/${encodeURIComponent(channelId)}/items?includeDisabled=true`,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json"
          }
        }
      );

      if (pointsItemsRes.ok) {
        const pointsItems = (await pointsItemsRes.json()) as {
          items?: Array<{
            id: string;
            name: string;
            cost: number;
            enabled: boolean;
            cooldownSec?: number | null;
            cooldownSeconds?: number | null;
            builtInType?: string | null;
            description?: string | null;
            imageUrl?: string | null;
            iconUrl?: string | null;
          }>;
        };

        const redeems = (pointsItems.items ?? []).map((item) => ({
          id: item.id,
          name: item.name,
          cost: item.cost,
          enabled: item.enabled,
          cooldownSec: item.cooldownSec ?? item.cooldownSeconds ?? 0,
          ...(item.builtInType ? { builtInType: item.builtInType } : {}),
          ...(item.description ? { description: item.description } : {}),
          ...(item.imageUrl || item.iconUrl ? { imageUrl: item.imageUrl ?? item.iconUrl ?? undefined } : {})
        }));

        return reply.send({
          ok: true,
          currencyName: "Channel Points",
          redeems
        });
      }

      const monetizationRes = await fetch(
        `https://api.velora.tv/api/chat/channels/${encodeURIComponent(channelId)}/monetization`,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json"
          }
        }
      );

      if (!monetizationRes.ok) {
        return reply.status(monetizationRes.status).send({ ok: false, error: `Velora API returned ${monetizationRes.status}` });
      }

      const data = (await monetizationRes.json()) as {
        points?: {
          currencyName?: string;
          items?: Array<{
            id: string;
            name: string;
            cost: number;
            enabled: boolean;
            cooldownSec: number;
            builtInType?: string;
            description?: string;
            imageUrl?: string;
          }>;
        };
      };

      return reply.send({
        ok: true,
        currencyName: data.points?.currencyName ?? "Channel Points",
        redeems: data.points?.items ?? []
      });
    } catch (err) {
      return reply.status(500).send({ ok: false, error: err instanceof Error ? err.message : "Fetch failed" });
    }
  });

  app.get("/velora/polls/active", async (_request, reply) => {
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Not authenticated" });
    }

    await deps.refreshVeloraTokenIfNeeded();
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Session expired. Reconnect your Velora account." });
    }

    let accessToken = deps.getToken()!.accessToken;
    let channelUsername = await deps.resolveOAuthChannelUsername(accessToken);
    if (!channelUsername && await deps.refreshVeloraTokenIfNeeded(true)) {
      if (!deps.getToken()?.accessToken) {
        return reply.status(401).send({ ok: false, error: "Session expired. Reconnect your Velora account." });
      }
      accessToken = deps.getToken()!.accessToken;
      channelUsername = await deps.resolveOAuthChannelUsername(accessToken);
    }

    if (!channelUsername) {
      return reply.status(401).send({ ok: false, error: "Could not resolve channel username. Reconnect your Velora account." });
    }

    const response = await deps.veloraAuthorizedRequest(`/api/streams/${encodeURIComponent(channelUsername)}/polls/active`, accessToken);
    const payload = await deps.parseJsonBodySafe(response);
    if (!response.ok) {
      return reply.status(response.status).send({ ok: false, error: `Velora API returned ${response.status}` });
    }

    const raw = payload && typeof payload === "object"
      ? ((payload as Record<string, unknown>).poll ?? (payload as Record<string, unknown>).data ?? payload)
      : null;

    if (!raw || typeof raw !== "object") {
      return reply.send({ ok: true, poll: null });
    }

    const poll = raw as Record<string, unknown>;
    const optionsRaw = Array.isArray(poll.options) ? poll.options : [];
    const options = optionsRaw
      .map((opt, index) => {
        if (!opt || typeof opt !== "object") {
          return null;
        }
        const option = opt as Record<string, unknown>;
        const id = typeof option.id === "string" ? option.id : `option-${index}`;
        const label = typeof option.label === "string"
          ? option.label
          : typeof option.text === "string"
            ? option.text
            : typeof option.name === "string"
              ? option.name
              : `Option ${index + 1}`;
        const voteCount = typeof option.voteCount === "number"
          ? option.voteCount
          : typeof option.votes === "number"
            ? option.votes
            : 0;
        return { id, label, voteCount };
      })
      .filter((item): item is { id: string; label: string; voteCount: number } => Boolean(item));

    return reply.send({
      ok: true,
      poll: {
        id: typeof poll.id === "string" ? poll.id : "",
        question: typeof poll.question === "string" ? poll.question : "Active Poll",
        options,
        ...(typeof poll.endsAt === "string" ? { endsAt: poll.endsAt } : {}),
        ...(typeof poll.multiple === "boolean" ? { multiple: poll.multiple } : {})
      }
    });
  });

  app.post("/velora/polls", async (request, reply) => {
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Not authenticated" });
    }

    const body = (request.body || {}) as Record<string, unknown>;
    const question = typeof body.question === "string" ? body.question.trim() : "";
    const options = Array.isArray(body.options)
      ? body.options.map((item) => (typeof item === "string" ? item.trim() : "")).filter(Boolean)
      : [];
    const durationSec = typeof body.durationSec === "number" ? Math.max(10, Math.floor(body.durationSec)) : undefined;
    const multiple = typeof body.multiple === "boolean" ? body.multiple : undefined;

    if (!question || options.length < 2) {
      return reply.status(400).send({ ok: false, error: "Question and at least two options are required." });
    }

    await deps.refreshVeloraTokenIfNeeded();
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Session expired. Reconnect your Velora account." });
    }

    let accessToken = deps.getToken()!.accessToken;
    let channelUsername = await deps.resolveOAuthChannelUsername(accessToken);
    if (!channelUsername && await deps.refreshVeloraTokenIfNeeded(true)) {
      if (!deps.getToken()?.accessToken) {
        return reply.status(401).send({ ok: false, error: "Session expired. Reconnect your Velora account." });
      }
      accessToken = deps.getToken()!.accessToken;
      channelUsername = await deps.resolveOAuthChannelUsername(accessToken);
    }

    if (!channelUsername) {
      return reply.status(401).send({ ok: false, error: "Could not resolve channel username. Reconnect your Velora account." });
    }

    const response = await deps.veloraAuthorizedRequest(
      `/api/streams/${encodeURIComponent(channelUsername)}/polls`,
      accessToken,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          question,
          options,
          ...(durationSec !== undefined ? { durationSec, durationSeconds: durationSec } : {}),
          ...(multiple !== undefined ? { multiple } : {})
        })
      }
    );

    const payload = await deps.parseJsonBodySafe(response);
    if (!response.ok) {
      return reply.status(response.status).send({ ok: false, error: `Velora API returned ${response.status}` });
    }

    return reply.send({ ok: true, ...(payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {}) });
  });

  app.post("/velora/polls/vote", async (request, reply) => {
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Not authenticated" });
    }

    const body = (request.body || {}) as Record<string, unknown>;
    const pollId = typeof body.pollId === "string" ? body.pollId.trim() : "";
    const optionIds = Array.isArray(body.optionIds)
      ? body.optionIds.map((item) => (typeof item === "string" ? item.trim() : "")).filter(Boolean)
      : [];

    if (!pollId || optionIds.length === 0) {
      return reply.status(400).send({ ok: false, error: "pollId and at least one optionId are required." });
    }

    await deps.refreshVeloraTokenIfNeeded();
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Session expired. Reconnect your Velora account." });
    }

    let accessToken = deps.getToken()!.accessToken;
    let channelUsername = await deps.resolveOAuthChannelUsername(accessToken);
    if (!channelUsername && await deps.refreshVeloraTokenIfNeeded(true)) {
      if (!deps.getToken()?.accessToken) {
        return reply.status(401).send({ ok: false, error: "Session expired. Reconnect your Velora account." });
      }
      accessToken = deps.getToken()!.accessToken;
      channelUsername = await deps.resolveOAuthChannelUsername(accessToken);
    }

    if (!channelUsername) {
      return reply.status(401).send({ ok: false, error: "Could not resolve channel username. Reconnect your Velora account." });
    }

    const response = await deps.veloraAuthorizedRequest(
      `/api/streams/${encodeURIComponent(channelUsername)}/polls/${encodeURIComponent(pollId)}/vote`,
      accessToken,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ optionIds, options: optionIds })
      }
    );

    const payload = await deps.parseJsonBodySafe(response);
    if (!response.ok) {
      return reply.status(response.status).send({ ok: false, error: `Velora API returned ${response.status}` });
    }

    return reply.send({ ok: true, ...(payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {}) });
  });

  app.get("/velora/giveaways/active", async (_request, reply) => {
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Not authenticated" });
    }

    await deps.refreshVeloraTokenIfNeeded();
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Session expired. Reconnect your Velora account." });
    }

    let accessToken = deps.getToken()!.accessToken;
    let channelUsername = await deps.resolveOAuthChannelUsername(accessToken);
    if (!channelUsername && await deps.refreshVeloraTokenIfNeeded(true)) {
      if (!deps.getToken()?.accessToken) {
        return reply.status(401).send({ ok: false, error: "Session expired. Reconnect your Velora account." });
      }
      accessToken = deps.getToken()!.accessToken;
      channelUsername = await deps.resolveOAuthChannelUsername(accessToken);
    }

    if (!channelUsername) {
      return reply.status(401).send({ ok: false, error: "Could not resolve channel username. Reconnect your Velora account." });
    }

    const response = await deps.veloraAuthorizedRequest(`/api/streams/${encodeURIComponent(channelUsername)}/giveaways/active`, accessToken);
    const payload = await deps.parseJsonBodySafe(response);
    if (!response.ok) {
      return reply.status(response.status).send({ ok: false, error: `Velora API returned ${response.status}` });
    }

    const raw = payload && typeof payload === "object"
      ? ((payload as Record<string, unknown>).giveaway ?? (payload as Record<string, unknown>).data ?? payload)
      : null;

    if (!raw || typeof raw !== "object") {
      return reply.send({ ok: true, giveaway: null });
    }

    const giveaway = raw as Record<string, unknown>;
    return reply.send({
      ok: true,
      giveaway: {
        id: typeof giveaway.id === "string" ? giveaway.id : "",
        prize: typeof giveaway.prize === "string" ? giveaway.prize : "Giveaway",
        ...(typeof giveaway.entries === "number" ? { entries: giveaway.entries } : {}),
        ...(typeof giveaway.status === "string" ? { status: giveaway.status } : {}),
        ...(typeof giveaway.startsAt === "string" ? { startsAt: giveaway.startsAt } : {}),
        ...(typeof giveaway.endsAt === "string" ? { endsAt: giveaway.endsAt } : {})
      }
    });
  });

  app.post("/velora/giveaways", async (request, reply) => {
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Not authenticated" });
    }

    const body = (request.body || {}) as Record<string, unknown>;
    const prize = typeof body.prize === "string" ? body.prize.trim() : "";
    const durationSec = typeof body.durationSec === "number" ? Math.max(10, Math.floor(body.durationSec)) : undefined;
    const autoDraw = typeof body.autoDraw === "boolean" ? body.autoDraw : undefined;

    if (!prize) {
      return reply.status(400).send({ ok: false, error: "Prize is required." });
    }

    await deps.refreshVeloraTokenIfNeeded();
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Session expired. Reconnect your Velora account." });
    }

    let accessToken = deps.getToken()!.accessToken;
    let channelUsername = await deps.resolveOAuthChannelUsername(accessToken);
    if (!channelUsername && await deps.refreshVeloraTokenIfNeeded(true)) {
      if (!deps.getToken()?.accessToken) {
        return reply.status(401).send({ ok: false, error: "Session expired. Reconnect your Velora account." });
      }
      accessToken = deps.getToken()!.accessToken;
      channelUsername = await deps.resolveOAuthChannelUsername(accessToken);
    }

    if (!channelUsername) {
      return reply.status(401).send({ ok: false, error: "Could not resolve channel username. Reconnect your Velora account." });
    }

    const response = await deps.veloraAuthorizedRequest(
      `/api/streams/${encodeURIComponent(channelUsername)}/giveaways`,
      accessToken,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prize,
          ...(durationSec !== undefined ? { durationSec, durationSeconds: durationSec } : {}),
          ...(autoDraw !== undefined ? { autoDraw } : {})
        })
      }
    );

    const payload = await deps.parseJsonBodySafe(response);
    if (!response.ok) {
      return reply.status(response.status).send({ ok: false, error: `Velora API returned ${response.status}` });
    }

    return reply.send({ ok: true, ...(payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {}) });
  });

  app.post("/velora/giveaways/join", async (request, reply) => {
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Not authenticated" });
    }

    const body = (request.body || {}) as Record<string, unknown>;
    const giveawayId = typeof body.giveawayId === "string" ? body.giveawayId.trim() : "";
    if (!giveawayId) {
      return reply.status(400).send({ ok: false, error: "giveawayId is required." });
    }

    await deps.refreshVeloraTokenIfNeeded();
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Session expired. Reconnect your Velora account." });
    }

    let accessToken = deps.getToken()!.accessToken;
    let channelUsername = await deps.resolveOAuthChannelUsername(accessToken);
    if (!channelUsername && await deps.refreshVeloraTokenIfNeeded(true)) {
      if (!deps.getToken()?.accessToken) {
        return reply.status(401).send({ ok: false, error: "Session expired. Reconnect your Velora account." });
      }
      accessToken = deps.getToken()!.accessToken;
      channelUsername = await deps.resolveOAuthChannelUsername(accessToken);
    }

    if (!channelUsername) {
      return reply.status(401).send({ ok: false, error: "Could not resolve channel username. Reconnect your Velora account." });
    }

    const response = await deps.veloraAuthorizedRequest(
      `/api/streams/${encodeURIComponent(channelUsername)}/giveaways/${encodeURIComponent(giveawayId)}/join`,
      accessToken,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({})
      }
    );

    const payload = await deps.parseJsonBodySafe(response);
    if (!response.ok) {
      return reply.status(response.status).send({ ok: false, error: `Velora API returned ${response.status}` });
    }

    return reply.send({ ok: true, ...(payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {}) });
  });

  app.get("/polls/active", async (_request, reply) => {
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Not authenticated" });
    }
    await deps.refreshVeloraTokenIfNeeded();
    const username = await deps.resolveOAuthChannelUsername(deps.getToken()!.accessToken);
    if (!username) return reply.status(400).send({ ok: false, error: "Cannot resolve channel" });
    try {
      const response = await deps.veloraAuthorizedRequest(
        `/api/streams/${encodeURIComponent(username)}/polls/active`,
        deps.getToken()!.accessToken
      );
      const data = await response.json();
      if (!response.ok) return reply.send({ ok: true, poll: null });
      return reply.send({ ok: true, poll: data });
    } catch {
      return reply.status(502).send({ ok: false, error: "Failed to fetch active poll" });
    }
  });

  app.post("/polls", async (request, reply) => {
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Not authenticated" });
    }
    await deps.refreshVeloraTokenIfNeeded();
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Session expired" });
    }
    const username = await deps.resolveOAuthChannelUsername(deps.getToken()!.accessToken);
    if (!username) return reply.status(400).send({ ok: false, error: "Cannot resolve channel" });
    try {
      const response = await deps.veloraAuthorizedRequest(
        `/api/streams/${encodeURIComponent(username)}/polls`,
        deps.getToken()!.accessToken,
        { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(request.body) }
      );
      const data = await response.json();
      if (!response.ok) return reply.status(response.status).send({ ok: false, error: "Failed to create poll" });
      return reply.send({ ok: true, poll: data });
    } catch {
      return reply.status(502).send({ ok: false, error: "Failed to create poll" });
    }
  });

  app.post<{ Params: { pollId: string } }>("/polls/:pollId/end", async (request, reply) => {
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Not authenticated" });
    }
    await deps.refreshVeloraTokenIfNeeded();
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Session expired" });
    }
    const username = await deps.resolveOAuthChannelUsername(deps.getToken()!.accessToken);
    if (!username) return reply.status(400).send({ ok: false, error: "Cannot resolve channel" });
    try {
      const response = await deps.veloraAuthorizedRequest(
        `/api/streams/${encodeURIComponent(username)}/polls/${encodeURIComponent(request.params.pollId)}/end`,
        deps.getToken()!.accessToken,
        { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(request.body || {}) }
      );
      const data = await response.json();
      if (!response.ok) return reply.status(response.status).send({ ok: false, error: "Failed to end poll" });
      return reply.send({ ok: true, poll: data });
    } catch {
      return reply.status(502).send({ ok: false, error: "Failed to end poll" });
    }
  });

  app.get("/giveaways/active", async (_request, reply) => {
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Not authenticated" });
    }
    await deps.refreshVeloraTokenIfNeeded();
    const username = await deps.resolveOAuthChannelUsername(deps.getToken()!.accessToken);
    if (!username) return reply.status(400).send({ ok: false, error: "Cannot resolve channel" });
    try {
      const response = await deps.veloraAuthorizedRequest(
        `/api/streams/${encodeURIComponent(username)}/giveaways/active`,
        deps.getToken()!.accessToken
      );
      const data = await response.json();
      if (!response.ok) return reply.send({ ok: true, giveaway: null });
      return reply.send({ ok: true, giveaway: data });
    } catch {
      return reply.status(502).send({ ok: false, error: "Failed to fetch active giveaway" });
    }
  });

  app.post("/giveaways", async (request, reply) => {
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Not authenticated" });
    }
    await deps.refreshVeloraTokenIfNeeded();
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Session expired" });
    }
    const username = await deps.resolveOAuthChannelUsername(deps.getToken()!.accessToken);
    if (!username) return reply.status(400).send({ ok: false, error: "Cannot resolve channel" });
    try {
      const response = await deps.veloraAuthorizedRequest(
        `/api/streams/${encodeURIComponent(username)}/giveaways`,
        deps.getToken()!.accessToken,
        { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(request.body) }
      );
      const data = await response.json();
      if (!response.ok) return reply.status(response.status).send({ ok: false, error: "Failed to create giveaway" });
      return reply.send({ ok: true, giveaway: data });
    } catch {
      return reply.status(502).send({ ok: false, error: "Failed to create giveaway" });
    }
  });

  app.post<{ Params: { giveawayId: string } }>("/giveaways/:giveawayId/end", async (request, reply) => {
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Not authenticated" });
    }
    await deps.refreshVeloraTokenIfNeeded();
    if (!deps.getToken()?.accessToken) {
      return reply.status(401).send({ ok: false, error: "Session expired" });
    }
    const username = await deps.resolveOAuthChannelUsername(deps.getToken()!.accessToken);
    if (!username) return reply.status(400).send({ ok: false, error: "Cannot resolve channel" });
    try {
      const response = await deps.veloraAuthorizedRequest(
        `/api/streams/${encodeURIComponent(username)}/giveaways/${encodeURIComponent(request.params.giveawayId)}/end`,
        deps.getToken()!.accessToken,
        { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(request.body || {}) }
      );
      const data = await response.json();
      if (!response.ok) return reply.status(response.status).send({ ok: false, error: "Failed to end giveaway" });
      return reply.send({ ok: true, giveaway: data });
    } catch {
      return reply.status(502).send({ ok: false, error: "Failed to end giveaway" });
    }
  });
}
