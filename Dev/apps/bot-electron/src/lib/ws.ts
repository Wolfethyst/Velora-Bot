import { useEffect, useMemo, useRef, useState } from "react";
import type { RealtimeEnvelope } from "./types";

const WS_ENV = import.meta.env.VITE_AGENT_WS_URL;
const WS_CANDIDATES = WS_ENV
  ? [WS_ENV.replace(/^http/, "ws")]
  : ["ws://127.0.0.1:4319", "ws://127.0.0.1:4317/realtime"];

export function useRealtime() {
  const [connected, setConnected] = useState(false);
  const [lastMessage, setLastMessage] = useState<RealtimeEnvelope | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const endpointIndexRef = useRef(0);

  useEffect(() => {
    let disposed = false;

    const connect = () => {
      if (disposed) {
        return;
      }

      const endpoint = WS_CANDIDATES[endpointIndexRef.current % WS_CANDIDATES.length];
      if (!endpoint) return;
      const ws = new WebSocket(endpoint);
      socketRef.current = ws;

      ws.onopen = () => {
        setConnected(true);
        endpointIndexRef.current = 0;
      };

      ws.onclose = () => {
        setConnected(false);
        if (!disposed) {
          endpointIndexRef.current = (endpointIndexRef.current + 1) % WS_CANDIDATES.length;
          retryTimerRef.current = window.setTimeout(connect, 1500);
        }
      };

      ws.onerror = () => {
        ws.close();
      };

      ws.onmessage = (event) => {
        try {
          const parsed = JSON.parse(event.data) as RealtimeEnvelope;
          setLastMessage(parsed);
        } catch {
          // Ignore malformed realtime messages.
        }
      };
    };

    connect();

    return () => {
      disposed = true;
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
      }
      socketRef.current?.close();
    };
  }, []);

  const api = useMemo(
    () => ({
      connected,
      lastMessage
    }),
    [connected, lastMessage]
  );

  return api;
}
