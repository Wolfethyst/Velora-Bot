"use client";

import {
  createTriggerMap,
  deleteTriggerMap,
  getActions,
  getTriggerMaps,
  updateTriggerMap,
  type Action,
  type TriggerCondition,
  type TriggerMap,
  type TriggerMapInput
} from "@/lib/api";
import { useEffect, useMemo, useState } from "react";

function asTriggerCondition(value: unknown): TriggerCondition | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.field !== "string" || typeof raw.operator !== "string") return null;
  return {
    field: raw.field,
    operator: raw.operator as TriggerCondition["operator"],
    ...(raw.value !== undefined ? { value: String(raw.value) } : {}),
    ...(raw.caseSensitive !== undefined ? { caseSensitive: Boolean(raw.caseSensitive) } : {})
  };
}

function isCommandMap(map: TriggerMap): boolean {
  const condition = asTriggerCondition(map.condition);
  if (!condition) return false;
  const field = condition.field.trim().toLowerCase();
  const isMessageField = field === "message" || field === "payload.message" || field === "event.message";
  return map.eventType === "chat.message" && isMessageField && condition.operator === "starts_with";
}

const BADGE_CMD: React.CSSProperties = {
  display: "inline-block",
  padding: "0.15rem 0.55rem",
  borderRadius: "6px",
  fontSize: "0.72rem",
  fontWeight: 700,
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  background: "rgba(95, 209, 255, 0.18)",
  border: "1px solid rgba(95, 209, 255, 0.35)",
  color: "var(--blue)",
  marginRight: "0.6rem",
  verticalAlign: "middle"
};

export default function CommandsPage(): React.ReactElement {
  const [actions, setActions] = useState<Action[]>([]);
  const [triggerMaps, setTriggerMaps] = useState<TriggerMap[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [commandText, setCommandText] = useState("");
  const [commandActionId, setCommandActionId] = useState("");
  const [commandEnabled, setCommandEnabled] = useState(true);
  const [searchText, setSearchText] = useState("");

  const commandMaps = useMemo(() => triggerMaps.filter(isCommandMap), [triggerMaps]);

  const filteredCommands = useMemo(() => {
    if (!searchText.trim()) return commandMaps;
    const needle = searchText.toLowerCase();
    return commandMaps.filter((map) => {
      const condition = asTriggerCondition(map.condition);
      const cmd = condition?.value ?? "";
      const actionName = actions.find((a) => a.id === map.actionId)?.name ?? "";
      return cmd.toLowerCase().includes(needle) || actionName.toLowerCase().includes(needle);
    });
  }, [commandMaps, searchText, actions]);

  async function loadData(): Promise<void> {
    setLoading(true);
    try {
      const [actionsData, mapsData] = await Promise.all([getActions(), getTriggerMaps()]);
      setActions(actionsData ?? []);
      setTriggerMaps(mapsData ?? []);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
  }, []);

  function startCreate(): void {
    setEditingId(null);
    setCommandText("");
    setCommandActionId(actions[0]?.id ?? "");
    setCommandEnabled(true);
    setShowForm(true);
  }

  function startEdit(map: TriggerMap): void {
    const condition = asTriggerCondition(map.condition);
    setEditingId(map.id);
    setCommandText(condition?.value ?? "");
    setCommandActionId(map.actionId);
    setCommandEnabled(map.enabled);
    setShowForm(true);
  }

  function cancelForm(): void {
    setShowForm(false);
    setEditingId(null);
  }

  async function saveCommand(): Promise<void> {
    const trimmed = commandText.trim();
    const normalized = trimmed.startsWith("!") ? trimmed : `!${trimmed}`;
    if (!trimmed || normalized === "!") {
      alert("Command text is required");
      return;
    }
    if (!commandActionId) {
      alert("Select an action to link");
      return;
    }

    const payload: TriggerMapInput = {
      actionId: commandActionId,
      eventType: "chat.message",
      condition: {
        field: "message",
        operator: "starts_with",
        value: normalized,
        caseSensitive: false
      },
      enabled: commandEnabled
    };

    try {
      setBusy(true);
      if (editingId) {
        await updateTriggerMap(editingId, payload);
      } else {
        await createTriggerMap(payload);
      }
      cancelForm();
      await loadData();
    } catch (error) {
      alert(error instanceof Error ? error.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  async function removeCommand(id: string): Promise<void> {
    if (!window.confirm("Delete this command?")) return;
    try {
      setBusy(true);
      await deleteTriggerMap(id);
      await loadData();
    } catch {
      alert("Delete failed");
    } finally {
      setBusy(false);
    }
  }

  async function toggleCommand(map: TriggerMap): Promise<void> {
    try {
      setBusy(true);
      await updateTriggerMap(map.id, { enabled: !map.enabled });
      await loadData();
    } catch {
      alert("Toggle failed");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="page-shell">
        <section className="card section-scroll">
          <h2>Commands</h2>
          <p>Loading...</p>
        </section>
      </div>
    );
  }

  return (
    <div className="page-shell">
      <section className="card section-scroll">
        <div className="section-header">
          <h2 className="section-title">Commands</h2>
          <button onClick={startCreate}>New Command</button>
        </div>
        <div className="helper-text" style={{ marginBottom: "1rem" }}>
          Chat commands that fire actions. Type the command in chat to trigger the linked action.
        </div>

        {showForm ? (
          <div className="panel stack-md" style={{ marginBottom: "1rem" }}>
            <h3 style={{ margin: 0 }}>{editingId ? "Edit Command" : "New Command"}</h3>
            <div
              className="field-grid"
              style={{ gridTemplateColumns: "minmax(160px, 1fr) minmax(160px, 2fr) auto" }}
            >
              <label className="field">
                <span>Command</span>
                <input
                  value={commandText}
                  onChange={(e) => setCommandText(e.target.value)}
                  placeholder="!hello"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void saveCommand();
                  }}
                />
              </label>
              <label className="field">
                <span>Action</span>
                <select
                  value={commandActionId}
                  onChange={(e) => setCommandActionId(e.target.value)}
                >
                  <option value="">Select action...</option>
                  {actions.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field" style={{ alignContent: "end" }}>
                <span>Enabled</span>
                <input
                  type="checkbox"
                  checked={commandEnabled}
                  onChange={(e) => setCommandEnabled(e.target.checked)}
                />
              </label>
            </div>
            <div className="actions-row">
              <button disabled={busy} onClick={() => void saveCommand()}>
                {editingId ? "Save" : "Create"}
              </button>
              <button className="button-secondary" onClick={cancelForm}>
                Cancel
              </button>
            </div>
          </div>
        ) : null}

        <input
          value={searchText}
          onChange={(e) => setSearchText(e.target.value)}
          placeholder="Search commands or actions..."
          style={{ marginBottom: "1rem", width: "min(400px, 100%)" }}
        />

        {commandMaps.length === 0 ? (
          <div className="empty-state">
            No commands yet. Click <strong>New Command</strong> to get started.
          </div>
        ) : filteredCommands.length === 0 ? (
          <div className="empty-state">No commands match your search.</div>
        ) : (
          <div style={{ display: "grid", gap: "0.5rem" }}>
            {filteredCommands.map((map) => {
              const condition = asTriggerCondition(map.condition);
              const commandValue = condition?.value ?? "";
              const actionName = actions.find((a) => a.id === map.actionId)?.name ?? map.actionId;

              return (
                <div
                  key={map.id}
                  className="log-item"
                  style={{ borderLeftColor: map.enabled ? "var(--green)" : "var(--danger)" }}
                >
                  <div className="section-header" style={{ marginBottom: 0 }}>
                    <div style={{ display: "flex", gap: "0.75rem", alignItems: "center", flexWrap: "wrap" }}>
                      <span style={BADGE_CMD}>CMD</span>
                      <strong style={{ fontFamily: "monospace" }}>{commandValue}</strong>
                      <span className="helper-text" style={{ fontSize: "0.88rem" }}>
                        → {actionName}
                      </span>
                    </div>
                    <div className="actions-row">
                      <button
                        className="button-secondary"
                        disabled={busy}
                        onClick={() => void toggleCommand(map)}
                        style={{ fontSize: "0.85rem" }}
                      >
                        {map.enabled ? "Disable" : "Enable"}
                      </button>
                      <button onClick={() => startEdit(map)} style={{ fontSize: "0.85rem" }}>
                        Edit
                      </button>
                      <button
                        className="button-danger"
                        disabled={busy}
                        onClick={() => void removeCommand(map.id)}
                        style={{ fontSize: "0.85rem" }}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
