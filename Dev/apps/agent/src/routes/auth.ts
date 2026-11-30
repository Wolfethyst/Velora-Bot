import type { FastifyInstance, FastifyReply } from "fastify";
import type { VeloraOAuthConfig, VeloraToken } from "../velora/store.js";

type OAuthStateEntry = { createdAt: number; codeVerifier: string };

type OAuthTokenResponse = {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
};

type AuthConfigInput = {
  clientId?: string | undefined;
  clientSecret?: string | undefined;
  redirectUri?: string | undefined;
  authorizeUrl?: string | undefined;
  tokenUrl?: string | undefined;
  revokeUrl?: string | undefined;
  scopes?: string | undefined;
};

export type RegisterAuthRoutesDeps = {
  authConfigUpdateSchema: { parse: (body: unknown) => AuthConfigInput };
  getOAuthConfig: () => VeloraOAuthConfig;
  setOAuthConfig: (cfg: VeloraOAuthConfig) => void;
  getToken: () => VeloraToken | null;
  setToken: (token: VeloraToken | null) => void;
  oauthStates: Map<string, OAuthStateEntry>;
  sanitizeOAuthConfig: () => Record<string, unknown>;
  persistVeloraAuthState: () => Promise<void>;
  refreshVeloraTokenIfNeeded: (force?: boolean) => Promise<boolean>;
  resolveOAuthChannelId: (accessToken: string) => Promise<string | null>;
  resolveOAuthChannelUsername: (accessToken: string) => Promise<string | null>;
  startNativeChatIntakeBridge: () => void;
  stopNativeChatIntakeBridge: () => void;
  resetNativeChatIntakeState: () => void;
  sendPostAuthPage: (reply: FastifyReply, outcome: "success" | "error", reason?: string) => void;
  createPkcePair: () => { codeVerifier: string; codeChallenge: string };
  getVeloraAuthUrl: (input: {
    authorizeUrl: string;
    clientId: string;
    redirectUri: string;
    state: string;
    scopes: string;
    codeChallenge: string;
  }) => string;
  exchangeCodeForToken: (input: {
    tokenUrl: string;
    clientId: string;
    clientSecret: string;
    redirectUri: string;
    code: string;
    codeVerifier: string;
  }) => Promise<OAuthTokenResponse>;
  refreshVeloraToken: (input: {
    tokenUrl: string;
    clientId: string;
    clientSecret: string;
    refreshToken: string;
  }) => Promise<OAuthTokenResponse>;
};

export function registerAuthRoutes(app: FastifyInstance, deps: RegisterAuthRoutesDeps): void {
  app.get("/auth/config", async () => deps.sanitizeOAuthConfig());

  app.put("/auth/config", async (request) => {
    const input = deps.authConfigUpdateSchema.parse(request.body);
    const currentCfg = deps.getOAuthConfig();

    const nextCfg: VeloraOAuthConfig = {
      clientId: input.clientId ?? currentCfg.clientId,
      clientSecret: input.clientSecret && input.clientSecret.trim().length > 0 ? input.clientSecret : currentCfg.clientSecret,
      redirectUri: input.redirectUri ?? currentCfg.redirectUri,
      authorizeUrl: input.authorizeUrl ?? currentCfg.authorizeUrl,
      tokenUrl: input.tokenUrl ?? currentCfg.tokenUrl,
      revokeUrl: input.revokeUrl ?? currentCfg.revokeUrl,
      scopes: input.scopes ?? currentCfg.scopes
    };

    deps.setOAuthConfig(nextCfg);
    await deps.persistVeloraAuthState();
    return { ok: true, config: deps.sanitizeOAuthConfig() };
  });

  app.get("/auth/url", async () => {
    const oauthConfig = deps.getOAuthConfig();
    if (!oauthConfig.clientId || !oauthConfig.clientSecret) {
      return {
        url: null,
        state: null,
        configured: false
      };
    }

    const state = crypto.randomUUID();
    const pkce = deps.createPkcePair();
    deps.oauthStates.set(state, { createdAt: Date.now(), codeVerifier: pkce.codeVerifier });
    return {
      url: deps.getVeloraAuthUrl({
        authorizeUrl: oauthConfig.authorizeUrl,
        clientId: oauthConfig.clientId,
        redirectUri: oauthConfig.redirectUri,
        state,
        scopes: oauthConfig.scopes,
        codeChallenge: pkce.codeChallenge
      }),
      state,
      configured: true
    };
  });

  app.get("/auth/status", async () => {
    const token = deps.getToken();
    if (token?.refreshToken && token?.expiresAt && Date.now() >= token.expiresAt - 5_000) {
      await deps.refreshVeloraTokenIfNeeded(true);
    }

    const nextToken = deps.getToken();
    const connected = Boolean(nextToken?.accessToken) && Boolean(!nextToken?.expiresAt || Date.now() < nextToken.expiresAt - 5_000);
    let channelId: string | null = null;
    let channelUsername: string | null = null;

    if (connected && nextToken?.accessToken) {
      const [resolvedChannelId, resolvedChannelUsername] = await Promise.all([
        deps.resolveOAuthChannelId(nextToken.accessToken),
        deps.resolveOAuthChannelUsername(nextToken.accessToken)
      ]);
      channelId = resolvedChannelId;
      channelUsername = resolvedChannelUsername;
    }

    const oauthConfig = deps.getOAuthConfig();
    return {
      connected,
      expiresAt: nextToken?.expiresAt ?? null,
      scope: nextToken?.scope ?? null,
      configured: Boolean(oauthConfig.clientId && oauthConfig.clientSecret),
      channelId,
      channelUsername,
      apiBase: "https://api.velora.tv",
      ...(connected && nextToken?.accessToken ? { accessToken: nextToken.accessToken } : {})
    };
  });

  app.get("/auth/context", async (_request, reply) => {
    const token = deps.getToken();
    if (token?.refreshToken && token?.expiresAt && Date.now() >= token.expiresAt - 5_000) {
      await deps.refreshVeloraTokenIfNeeded(true);
    }

    const nextToken = deps.getToken();
    const oauthConfig = deps.getOAuthConfig();
    const connected = Boolean(nextToken?.accessToken) && Boolean(!nextToken?.expiresAt || Date.now() < nextToken.expiresAt - 5_000);
    if (!connected || !nextToken?.accessToken) {
      return reply.send({
        connected: false,
        configured: Boolean(oauthConfig.clientId && oauthConfig.clientSecret)
      });
    }

    const [channelId, channelUsername] = await Promise.all([
      deps.resolveOAuthChannelId(nextToken.accessToken),
      deps.resolveOAuthChannelUsername(nextToken.accessToken)
    ]);

    if (!channelId) {
      return reply.status(400).send({
        connected: false,
        configured: Boolean(oauthConfig.clientId && oauthConfig.clientSecret),
        error: "Could not resolve channel id"
      });
    }

    return reply.send({
      connected: true,
      configured: Boolean(oauthConfig.clientId && oauthConfig.clientSecret),
      accessToken: nextToken.accessToken,
      expiresAt: nextToken.expiresAt ?? null,
      scope: nextToken.scope ?? null,
      channelId,
      channelUsername,
      apiBase: "https://api.velora.tv"
    });
  });

  app.get("/auth/callback", async (request, reply) => {
    const query = request.query as { code?: string; state?: string };
    if (!query.code || !query.state || !deps.oauthStates.has(query.state)) {
      return deps.sendPostAuthPage(reply, "error", "invalid_state_or_code");
    }

    const oauthState = deps.oauthStates.get(query.state);
    deps.oauthStates.delete(query.state);

    if (!oauthState) {
      return deps.sendPostAuthPage(reply, "error", "missing_oauth_verifier");
    }

    const oauthConfig = deps.getOAuthConfig();
    const isMockMode = !oauthConfig.clientId || !oauthConfig.clientSecret;

    if (isMockMode) {
      deps.setToken({
        accessToken: "mocked_velora_access_token",
        refreshToken: "mocked_velora_refresh_token",
        expiresAt: Date.now() + 3600_000,
        scope: oauthConfig.scopes
      });
      await deps.persistVeloraAuthState();
      deps.startNativeChatIntakeBridge();
      return deps.sendPostAuthPage(reply, "success");
    }

    try {
      const tokenResponse = await deps.exchangeCodeForToken({
        tokenUrl: oauthConfig.tokenUrl,
        clientId: oauthConfig.clientId,
        clientSecret: oauthConfig.clientSecret,
        redirectUri: oauthConfig.redirectUri,
        code: query.code,
        codeVerifier: oauthState.codeVerifier
      });

      deps.setToken({
        accessToken: tokenResponse.access_token,
        expiresAt: Date.now() + tokenResponse.expires_in * 1000,
        ...(tokenResponse.refresh_token ? { refreshToken: tokenResponse.refresh_token } : {}),
        ...(tokenResponse.scope ? { scope: tokenResponse.scope } : {})
      });
      await deps.persistVeloraAuthState();
      deps.startNativeChatIntakeBridge();
      return deps.sendPostAuthPage(reply, "success");
    } catch (error) {
      app.log.error({ error }, "Velora token exchange failed");
      return deps.sendPostAuthPage(reply, "error", "token_exchange_failed");
    }
  });

  app.post("/auth/refresh", async (_request, reply) => {
    const token = deps.getToken();
    if (!token?.refreshToken) {
      return reply.code(400).send({ ok: false, error: "No refresh token available" });
    }

    const oauthConfig = deps.getOAuthConfig();

    try {
      const refreshed = await deps.refreshVeloraToken({
        tokenUrl: oauthConfig.tokenUrl,
        clientId: oauthConfig.clientId,
        clientSecret: oauthConfig.clientSecret,
        refreshToken: token.refreshToken
      });

      deps.setToken({
        accessToken: refreshed.access_token,
        expiresAt: Date.now() + refreshed.expires_in * 1000,
        ...((refreshed.refresh_token ?? token.refreshToken)
          ? { refreshToken: refreshed.refresh_token ?? token.refreshToken }
          : {}),
        ...(refreshed.scope ? { scope: refreshed.scope } : {})
      });
      await deps.persistVeloraAuthState();
      deps.startNativeChatIntakeBridge();
      return reply.send({ ok: true });
    } catch (error) {
      app.log.error({ error }, "Velora token refresh failed");
      deps.setToken(null);
      deps.stopNativeChatIntakeBridge();
      deps.resetNativeChatIntakeState();
      await deps.persistVeloraAuthState();
      return reply.code(401).send({ ok: false, error: "Token refresh failed. Please reconnect your Velora account." });
    }
  });

  app.post("/auth/revoke", async (_request, reply) => {
    const token = deps.getToken();
    if (!token?.accessToken) {
      return reply.code(400).send({ ok: false, error: "No access token available" });
    }

    const oauthConfig = deps.getOAuthConfig();

    try {
      const body = new URLSearchParams({
        token: token.accessToken,
        client_id: oauthConfig.clientId,
        client_secret: oauthConfig.clientSecret
      });

      const response = await fetch(oauthConfig.revokeUrl, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          accept: "application/json"
        },
        body
      });

      if (!response.ok) {
        app.log.warn({ status: response.status }, "Velora token revoke returned non-success status");
      }
    } catch (error) {
      app.log.warn({ error }, "Velora token revoke request failed, clearing local token anyway");
    }

    deps.setToken(null);
    deps.stopNativeChatIntakeBridge();
    deps.resetNativeChatIntakeState();
    await deps.persistVeloraAuthState();
    return { ok: true, connected: false };
  });
}
