import { createHash, randomBytes } from "node:crypto";

export type VeloraTokenResponse = {
  access_token: string;
  token_type: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
};

type AuthUrlInput = {
  authorizeUrl: string;
  clientId: string;
  redirectUri: string;
  state: string;
  scopes: string;
  codeChallenge: string;
};

type ExchangeCodeInput = {
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  code: string;
  codeVerifier: string;
};

type RefreshTokenInput = {
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
};

export function getVeloraAuthUrl(input: AuthUrlInput): string {
  const params = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: "code",
    scope: input.scopes,
    state: input.state,
    code_challenge: input.codeChallenge,
    code_challenge_method: "S256"
  });

  return `${input.authorizeUrl}?${params.toString()}`;
}

export function createPkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
  return { codeVerifier, codeChallenge };
}

export async function exchangeCodeForToken(input: ExchangeCodeInput): Promise<VeloraTokenResponse> {
  const res = await fetch(input.tokenUrl, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json"
    },
    body: JSON.stringify({
      grant_type: "authorization_code",
      code: input.code,
      redirect_uri: input.redirectUri,
      client_id: input.clientId,
      client_secret: input.clientSecret,
      code_verifier: input.codeVerifier
    })
  });

  if (!res.ok) {
    throw new Error(`Token exchange failed with status ${res.status}`);
  }

  return (await res.json()) as VeloraTokenResponse;
}

export async function refreshVeloraToken(input: RefreshTokenInput): Promise<VeloraTokenResponse> {
  const res = await fetch(input.tokenUrl, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json"
    },
    body: JSON.stringify({
      grant_type: "refresh_token",
      refresh_token: input.refreshToken,
      client_id: input.clientId,
      client_secret: input.clientSecret
    })
  });

  if (!res.ok) {
    throw new Error(`Token refresh failed with status ${res.status}`);
  }

  return (await res.json()) as VeloraTokenResponse;
}
