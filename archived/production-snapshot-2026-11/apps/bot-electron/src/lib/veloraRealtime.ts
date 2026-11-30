import { useEffect, useRef, useState } from "react";
import type { AuthStatus, RealtimeEnvelope } from "./types";

const VELORA_EVENTS_URL = "https://api.velora.tv/api/events/stream";

function parseSseFrame(frame: string, onMessage: (envelope: RealtimeEnvelope) => void): void {
  const lines = frame.split("\n");
  let eventName = "";
  const dataLines: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.replace(/\r$/, "");
    if (!line || line.startsWith(":")) {
      continue;
    }
    if (line.startsWith("event:")) {
      eventName = line.slice(6).trim();
      continue;
    }
    if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trimStart());
    }
  }

  if (dataLines.length === 0) {
    return;
  }

  const dataText = dataLines.join("\n");
  let parsedData: unknown = dataText;
  try {
    parsedData = JSON.parse(dataText);
  } catch {
    // Keep plain string payload when JSON parsing fails.
  }

  const payloadObject = parsedData && typeof parsedData === "object"
    ? (parsedData as Record<string, unknown>)
    : { data: parsedData };

  const typeFromPayload = typeof payloadObject.type === "string" ? payloadObject.type : "";
  const type = eventName || typeFromPayload || "event";

  onMessage({ type, payload: payloadObject });
}

export function useVeloraRealtime(auth: AuthStatus | null) {
  const [connected, setConnected] = useState(false);
  const [lastMessage, setLastMessage] = useState<RealtimeEnvelope | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const bufferRef = useRef("");

  const accessToken = typeof auth?.accessToken === "string" ? auth.accessToken : "";

  useEffect(() => {
    let disposed = false;
    let controller: AbortController | null = null;

    const connect = async () => {
      if (disposed || !accessToken) {
        setConnected(false);
        return;
      }

      controller = new AbortController();
      try {
        const response = await fetch(VELORA_EVENTS_URL, {
          method: "GET",
          headers: {
            accept: "text/event-stream",
            authorization: `Bearer ${accessToken}`
          },
          signal: controller.signal
        });

        if (!response.ok || !response.body) {
          throw new Error(`Velora events stream failed (${response.status})`);
        }

        setConnected(true);

        const reader = response.body.getReader();
        const decoder = new TextDecoder("utf-8");

        while (!disposed) {
          const { value, done } = await reader.read();
          if (done) {
            break;
          }

          bufferRef.current += decoder.decode(value, { stream: true });

          const frames = bufferRef.current.split("\n\n");
          bufferRef.current = frames.pop() || "";

          for (const frame of frames) {
            parseSseFrame(frame, (envelope) => setLastMessage(envelope));
          }
        }
      } catch {
        setConnected(false);
      } finally {
        if (!disposed) {
          setConnected(false);
          retryTimerRef.current = window.setTimeout(() => {
            void connect();
          }, 2000);
        }
      }
    };

    void connect();

    return () => {
      disposed = true;
      setConnected(false);
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      if (controller) {
        controller.abort();
      }
      bufferRef.current = "";
    };
  }, [accessToken]);

  return {
    connected,
    lastMessage
  };
}
