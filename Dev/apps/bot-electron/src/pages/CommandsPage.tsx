import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import type { ActionItem, TriggerMap } from "../lib/types";

function extractCommand(condition: Record<string, unknown> | undefined): string {
  if (!condition) {
    return "";
  }

  if (typeof condition.startsWith === "string") {
    return condition.startsWith;
  }

  if (condition.field === "message" && condition.operator === "starts_with" && typeof condition.value === "string") {
    return condition.value;
  }

  if (typeof condition.command === "string") {
    return condition.command;
  }

  return "";
}

export function CommandsPage() {
  const [actions, setActions] = useState<ActionItem[]>([]);
  const [triggerMaps, setTriggerMaps] = useState<TriggerMap[]>([]);
  const [command, setCommand] = useState("!hello");
  const [actionId, setActionId] = useState("");
  const [status, setStatus] = useState("Ready");

  const load = async () => {
    try {
      const [actionsResult, mapsResult] = await Promise.all([api.getActions(), api.getTriggerMaps()]);
      setActions(actionsResult);
      setTriggerMaps(mapsResult);
      if (!actionId && actionsResult[0]) {
        setActionId(actionsResult[0].id);
      }
      setStatus(`Loaded ${mapsResult.length} trigger maps`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const commandMaps = useMemo(() => {
    return triggerMaps.filter((map) => {
      if (map.eventType !== "chat.message") {
        return false;
      }

      const commandValue = extractCommand(map.condition as Record<string, unknown> | undefined);
      return commandValue.startsWith("!");
    });
  }, [triggerMaps]);

  const createCommand = async () => {
    if (!actionId) {
      setStatus("Select an action first.");
      return;
    }

    const normalized = command.trim().startsWith("!") ? command.trim() : `!${command.trim()}`;
    if (normalized.length < 2) {
      setStatus("Command cannot be empty.");
      return;
    }

    try {
      await api.createTriggerMap({
        actionId,
        eventType: "chat.message",
        condition: {
          field: "message",
          operator: "starts_with",
          value: normalized
        },
        enabled: true
      });
      setStatus(`Created ${normalized}`);
      await load();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const deleteCommand = async (id: string) => {
    try {
      await api.deleteTriggerMap(id);
      setStatus("Command trigger removed.");
      await load();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="page-grid">
      <div className="panel">
        <div className="row-wrap" style={{ justifyContent: "space-between" }}>
          <strong>Quick Commands</strong>
          <span className="muted">{status}</span>
        </div>

        <div className="row-wrap" style={{ marginTop: 10 }}>
          <input
            className="input"
            style={{ maxWidth: 180 }}
            value={command}
            onChange={(event) => setCommand(event.target.value)}
            placeholder="!command"
          />
          <select className="select" style={{ minWidth: 260 }} value={actionId} onChange={(event) => setActionId(event.target.value)}>
            {actions.map((action) => (
              <option key={action.id} value={action.id}>
                {action.name}
              </option>
            ))}
          </select>
          <button className="btn primary" type="button" onClick={() => void createCommand()}>
            Create
          </button>
          <button className="btn" type="button" onClick={() => void load()}>
            Reload
          </button>
        </div>
      </div>

      <div className="panel">
        <strong>Registered Commands</strong>
        <div className="list" style={{ marginTop: 10 }}>
          {commandMaps.map((map) => (
            <div key={map.id} className="list-item">
              <div className="row-wrap" style={{ justifyContent: "space-between" }}>
                <strong>{extractCommand(map.condition as Record<string, unknown> | undefined) || "(unknown command)"}</strong>
                <span className="badge">{map.enabled ? "Enabled" : "Disabled"}</span>
              </div>
              <div className="muted" style={{ marginTop: 4 }}>
                {map.actionName || map.actionId}
              </div>
              <div style={{ marginTop: 8 }}>
                <button className="btn danger" type="button" onClick={() => void deleteCommand(map.id)}>
                  Delete
                </button>
              </div>
            </div>
          ))}
          {commandMaps.length === 0 && <div className="muted">No command trigger maps found.</div>}
        </div>
      </div>
    </div>
  );
}
