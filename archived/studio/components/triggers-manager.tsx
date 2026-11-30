"use client";

import { useEffect, useMemo, useState } from "react";
import { createTrigger, deleteTrigger, getTriggers, updateTrigger, type AgentTrigger } from "@/lib/api";

type EventType = AgentTrigger["eventType"];
type ActionType = AgentTrigger["actionType"];

const eventTypes: EventType[] = [
  "chat.message",
  "voice.command",
  "channel.follow",
  "channel.subscribe",
  "channel.redeem"
];

const actionTypes: ActionType[] = ["chat.send", "sound.play", "webhook.post", "obs.control", "csharp.exec"];

export function TriggersManager(): React.ReactElement {
  const [items, setItems] = useState<AgentTrigger[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [name, setName] = useState("Hello Trigger");
  const [eventType, setEventType] = useState<EventType>("chat.message");
  const [containsText, setContainsText] = useState("!hello");
  const [actionType, setActionType] = useState<ActionType>("chat.send");
  const [actionValue, setActionValue] = useState("Hello from Velora Bot Studio");
  const [cooldownSec, setCooldownSec] = useState(5);

  const csharpDefault = "using System;\nConsole.WriteLine(\"Hello from C# action\");";

  const actionData = useMemo(() => {
    if (actionType === "chat.send") return { message: actionValue };
    if (actionType === "sound.play") return { path: actionValue };
    if (actionType === "webhook.post") return { url: actionValue };
    if (actionType === "csharp.exec") return { code: actionValue || csharpDefault };
    return { command: actionValue || "switchScene" };
  }, [actionType, actionValue]);

  async function load(): Promise<void> {
    setLoading(true);
    const next = await getTriggers();
    setItems(next);
    setLoading(false);
  }

  async function onCreate(): Promise<void> {
    setSaving(true);
    await createTrigger({
      name,
      eventType,
      ...(containsText ? { containsText } : {}),
      actionType,
      actionData,
      cooldownSec,
      enabled: true
    });
    await load();
    setSaving(false);
  }

  async function onToggle(item: AgentTrigger): Promise<void> {
    await updateTrigger(item.id, { enabled: !item.enabled });
    await load();
  }

  async function onDelete(item: AgentTrigger): Promise<void> {
    await deleteTrigger(item.id);
    await load();
  }

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="card" style={{ display: "grid", gap: "1rem" }}>
      <h2>Triggers</h2>
      <div style={{ display: "grid", gap: "0.5rem", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
        <label>
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} style={{ width: "100%" }} />
        </label>
        <label>
          Event
          <select value={eventType} onChange={(e) => setEventType(e.target.value as EventType)} style={{ width: "100%" }}>
            {eventTypes.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
        </label>
        <label>
          Contains Text (optional)
          <input
            value={containsText}
            onChange={(e) => setContainsText(e.target.value)}
            placeholder="!hello"
            style={{ width: "100%" }}
          />
        </label>
        <label>
          Action
          <select value={actionType} onChange={(e) => setActionType(e.target.value as ActionType)} style={{ width: "100%" }}>
            {actionTypes.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
        </label>
        <label style={{ gridColumn: "1 / -1" }}>
          Action Value
          {actionType === "csharp.exec" ? (
            <textarea
              value={actionValue}
              onChange={(e) => setActionValue(e.target.value)}
              placeholder={csharpDefault}
              rows={8}
              style={{ width: "100%", fontFamily: "monospace" }}
            />
          ) : (
            <input
              value={actionValue}
              onChange={(e) => setActionValue(e.target.value)}
              placeholder="message/path/url/command"
              style={{ width: "100%" }}
            />
          )}
        </label>
        <label>
          Cooldown (sec)
          <input
            type="number"
            value={cooldownSec}
            min={0}
            onChange={(e) => setCooldownSec(Number(e.target.value))}
            style={{ width: "100%" }}
          />
        </label>
      </div>
      <button disabled={saving} onClick={() => void onCreate()}>
        {saving ? "Saving..." : "Create Trigger"}
      </button>

      <h3>Existing</h3>
      {loading ? <p>Loading...</p> : null}
      {!loading && items.length === 0 ? <p>No triggers yet.</p> : null}
      <div style={{ display: "grid", gap: "0.75rem" }}>
        {items.map((item) => (
          <div key={item.id} className="card" style={{ border: "1px solid rgba(0,0,0,0.1)" }}>
            <p>
              <strong>{item.name}</strong> - {item.eventType}
            </p>
            <p>
              Action: {item.actionType} / Cooldown: {item.cooldownSec}s / {item.enabled ? "Enabled" : "Disabled"}
            </p>
            <div style={{ display: "flex", gap: "0.5rem" }}>
              <button onClick={() => void onToggle(item)}>{item.enabled ? "Disable" : "Enable"}</button>
              <button onClick={() => void onDelete(item)}>Delete</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
