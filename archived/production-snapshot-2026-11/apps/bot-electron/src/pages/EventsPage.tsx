import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { EventTypeEntry } from "../lib/types";

function summarizeExample(example: unknown): Array<[string, string]> {
  if (!example || typeof example !== "object") {
    return [];
  }

  return Object.entries(example as Record<string, unknown>)
    .slice(0, 4)
    .map(([key, value]) => {
      if (value === null || value === undefined) {
        return [key, "Not set"];
      }
      if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
        return [key, String(value)];
      }
      if (Array.isArray(value)) {
        return [key, `${value.length} items`];
      }
      return [key, "Configured"];
    });
}

export function EventsPage() {
  const [events, setEvents] = useState<EventTypeEntry[]>([]);
  const [eventType, setEventType] = useState("chat.message");
  const [username, setUsername] = useState("test-user");
  const [message, setMessage] = useState("Hello from Electron");
  const [status, setStatus] = useState("Ready");

  const load = async () => {
    try {
      const entries = await api.getEventsTypes();
      setEvents(entries);
      if (entries[0]?.type) {
        const firstType = entries[0].type;
        setEventType((current) => current || firstType);
      }
      setStatus(`Loaded ${entries.length} event types.`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const sendTest = async () => {
    try {
      await api.fireEventTest({
        type: eventType,
        user: username,
        message,
        reward: "Test Reward",
        timestamp: new Date().toISOString()
      });
      setStatus(`Test event sent: ${eventType}`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="page-grid grid-two">
      <div className="panel">
        <div className="row-wrap" style={{ justifyContent: "space-between" }}>
          <strong>Event Tester</strong>
          <span className="muted">{status}</span>
        </div>

        <div className="row" style={{ marginTop: 10 }}>
          <select className="select" value={eventType} onChange={(event) => setEventType(event.target.value)}>
            {events.map((entry) => (
              <option key={entry.type} value={entry.type}>
                {entry.type}
              </option>
            ))}
          </select>
        </div>

        <div className="row" style={{ marginTop: 8 }}>
          <input className="input" value={username} onChange={(event) => setUsername(event.target.value)} placeholder="username" />
        </div>

        <div className="row" style={{ marginTop: 8 }}>
          <input className="input" value={message} onChange={(event) => setMessage(event.target.value)} placeholder="message" />
        </div>

        <div className="row-wrap" style={{ marginTop: 10 }}>
          <button className="btn primary" type="button" onClick={() => void sendTest()}>
            Send Test Event
          </button>
          <button className="btn" type="button" onClick={() => void load()}>
            Reload Event Types
          </button>
        </div>
      </div>

      <div className="panel">
        <strong>Available Events</strong>
        <div className="list" style={{ marginTop: 10 }}>
          {events.map((entry) => (
            <div key={entry.type} className="list-item">
              <strong>{entry.type}</strong>
              <div className="muted" style={{ marginTop: 4 }}>{entry.description || "No description"}</div>
              {entry.example && (
                <div className="row-wrap" style={{ marginTop: 8 }}>
                  {summarizeExample(entry.example).map(([key, value]) => (
                    <span key={`${entry.type}-${key}`} className="badge">{key}: {value}</span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
