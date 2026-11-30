"use client";

import { getAgentHealth, getAuthStatus, getAuthUrl } from "@/lib/api";
import { useCallback, useEffect, useRef, useState } from "react";

type GateState = "loading" | "agent-offline" | "sign-in" | "waiting" | "connected";

export function AuthGate({ children }: { children: React.ReactNode }): React.ReactElement {
  const [state, setState] = useState<GateState>("loading");
  const [authUrl, setAuthUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPolling = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const checkStatus = useCallback(async () => {
    try {
      const health = await getAgentHealth();
      if (!health.ok) {
        stopPolling();
        setState("agent-offline");
        return;
      }
      const [status, url] = await Promise.all([getAuthStatus(), getAuthUrl()]);
      setAuthUrl(url);
      if (status.connected) {
        stopPolling();
        setState("connected");
      } else {
        return "not-connected";
      }
    } catch {
      stopPolling();
      setState("agent-offline");
    }
  }, [stopPolling]);

  useEffect(() => {
    checkStatus().then((result) => {
      if (result === "not-connected") setState("sign-in");
    });
    return stopPolling;
  }, [checkStatus, stopPolling]);

  const handleSignIn = () => {
    if (!authUrl) return;
    const desktop = (window as any).veloraDesktop;
    if (desktop?.openExternal) {
      desktop.openExternal(authUrl);
    } else {
      window.open(authUrl, "_blank", "noopener");
    }
    setState("waiting");
    setError(null);
    stopPolling();
    pollRef.current = setInterval(async () => {
      try {
        const status = await getAuthStatus();
        if (status.connected) {
          stopPolling();
          setState("connected");
        }
      } catch {
        // Agent went away while waiting — keep polling
      }
    }, 2000);
  };

  const handleRetry = () => {
    setState("loading");
    setError(null);
    checkStatus().then((result) => {
      if (result === "not-connected") setState("sign-in");
    });
  };

  if (state === "loading") {
    return (
      <div className="auth-splash">
        <div className="auth-splash__card">
          <div className="loading-state">Connecting…</div>
        </div>
      </div>
    );
  }

  if (state === "agent-offline") {
    return (
      <div className="auth-splash">
        <div className="auth-splash__card">
          <div className="auth-splash__logo">⚠️</div>
          <h1 className="auth-splash__title">Agent Unavailable</h1>
          <p className="auth-splash__subtitle">
            Cannot connect to the Velora agent. Make sure the app was started correctly.
          </p>
          <button className="button-link auth-splash__btn" onClick={handleRetry}>
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  if (state === "sign-in" || state === "waiting") {
    return (
      <div className="auth-splash">
        <div className="auth-splash__card">
          <div className="auth-splash__logo">🎙</div>
          <h1 className="auth-splash__title">Velora Studio</h1>
          <p className="auth-splash__subtitle">
            Sign in to your Velora.tv account to get started.
          </p>
          {error && (
            <div className="notice notice-error auth-splash__notice">{error}</div>
          )}
          {authUrl ? (
            state === "waiting" ? (
              <div className="auth-splash__waiting">
                <div className="loading-state">Waiting for sign-in…</div>
                <button className="button-link auth-splash__btn" onClick={handleSignIn}>
                  Open Sign-In Again
                </button>
              </div>
            ) : (
              <button className="button-link auth-splash__btn" onClick={handleSignIn}>
                Sign in with Velora.tv
              </button>
            )
          ) : (
            <div className="notice notice-error auth-splash__notice">
              OAuth is not configured. Open Settings in the agent to set up your Velora.tv app credentials.
            </div>
          )}
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
