import type { FastifyInstance } from "fastify";
import type { VeloraOAuthConfig, VeloraToken } from "../velora/store.js";

export type RegisterDeveloperRoutesDeps = {
  getToken: () => VeloraToken | null;
  oauthConfig: VeloraOAuthConfig;
};

export function registerDeveloperRoutes(app: FastifyInstance, deps: RegisterDeveloperRoutesDeps): void {
  app.post("/developer/grant-scopes", async (request, reply) => {
    const token = deps.getToken();
    if (!token?.accessToken) {
      return reply.code(401).send({ ok: false, error: "Not authenticated. Please connect your account first via /auth/url" });
    }

    if (!deps.oauthConfig.clientId) {
      return reply.code(400).send({ ok: false, error: "Client ID not configured" });
    }

    const scopesToGrant = ((request.body as { scopes?: string[] } | undefined)?.scopes ||
      deps.oauthConfig.scopes?.split(" ")).filter(Boolean) as string[];

    if (!scopesToGrant.length) {
      return reply.code(400).send({ ok: false, error: "No scopes to grant" });
    }

    try {
      const response = await fetch(
        `https://api.velora.tv/api/developer/apps/${deps.oauthConfig.clientId}/scopes/grants`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token.accessToken}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({ scopes: scopesToGrant })
        }
      );

      const data = await response.json() as unknown;

      if (!response.ok) {
        app.log.error({ status: response.status, data }, "Velora scope grant request failed");
        return reply.code(response.status).send({
          ok: false,
          error: `Scope grant failed: ${response.statusText}`,
          details: data
        });
      }

      app.log.info({ scopes: scopesToGrant }, "Successfully granted scopes to app");
      return { ok: true, scopes: scopesToGrant, result: data };
    } catch (error) {
      app.log.error({ error }, "Velora scope grant request error");
      return reply.code(500).send({ ok: false, error: "Failed to grant scopes", details: String(error) });
    }
  });
}
