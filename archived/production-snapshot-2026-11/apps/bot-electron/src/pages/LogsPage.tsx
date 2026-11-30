import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import type { LogEntry } from "../lib/types";

function summarizeActivity(item: Record<string, unknown>): Array<[string, string]> {
  return Object.entries(item)
    .filter(([key]) => !["id", "timestamp", "eventType", "type"].includes(key))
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

export function LogsPage() {
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [activityItems, setActivityItems] = useState<Array<Record<string, unknown>>>([]);
  const [levelFilter, setLevelFilter] = useState<string>("");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [status, setStatus] = useState("Ready");

  const load = async () => {
    try {
      const [logsPayload, activityPayload] = await Promise.all([api.getLogs(), api.getRecentActivity()]);
      setLogs(logsPayload.logs || []);
      setActivityItems(activityPayload.items || []);
      setStatus(`Loaded ${logsPayload.logs?.length || 0} logs`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (!autoRefresh) {
      return;
    }

    const timer = window.setInterval(() => {
      void load();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [autoRefresh]);

  const filteredLogs = useMemo(() => {
    if (!levelFilter) {
      return logs;
    }
    return logs.filter((entry) => entry.level.toLowerCase() === levelFilter.toLowerCase());
  }, [logs, levelFilter]);

  return (
    <div className="page-grid grid-two">
      <div className="panel">
        <div className="row-wrap" style={{ justifyContent: "space-between" }}>
          <strong>Logs</strong>
          <span className="muted">{status}</span>
        </div>

        <div className="row-wrap" style={{ marginTop: 10 }}>
          <select className="select" style={{ maxWidth: 180 }} value={levelFilter} onChange={(event) => setLevelFilter(event.target.value)}>
            <option value="">All levels</option>
            <option value="info">Info</option>
            <option value="warn">Warn</option>
            <option value="error">Error</option>
            <option value="debug">Debug</option>
          </select>

          <label className="row">
            <input type="checkbox" checked={autoRefresh} onChange={(event) => setAutoRefresh(event.target.checked)} />
            Auto-refresh
          </label>

          <button className="btn" type="button" onClick={() => void load()}>
            Refresh
          </button>
        </div>

        <div className="list" style={{ marginTop: 10, maxHeight: 580, overflow: "auto" }}>
          {filteredLogs.map((entry, index) => (
            <div key={`${entry.id || entry.timestamp || "log"}-${index}`} className="list-item">
              <div className="row-wrap" style={{ justifyContent: "space-between" }}>
                <span className="badge">{entry.level}</span>
                <span className="muted">{entry.timestamp ? new Date(entry.timestamp).toLocaleString() : ""}</span>
              </div>
              <div style={{ marginTop: 6 }}>{entry.message}</div>
              {entry.source && <div className="muted" style={{ marginTop: 4 }}>{entry.source}</div>}
            </div>
          ))}
          {filteredLogs.length === 0 && <div className="muted">No logs in current filter.</div>}
        </div>
      </div>

      <div className="panel">
        <strong>Recent Activity</strong>
        <div className="list" style={{ marginTop: 10, maxHeight: 580, overflow: "auto" }}>
          {activityItems.map((item, index) => (
            <div key={`${String(item.id || item.timestamp || "activity")}-${index}`} className="list-item">
              <div className="row-wrap" style={{ justifyContent: "space-between" }}>
                <strong>{String(item.eventType || item.type || "event")}</strong>
                <span className="muted">{String(item.timestamp || "")}</span>
              </div>
              <div className="list" style={{ marginTop: 8 }}>
                {summarizeActivity(item).map(([key, value]) => (
                  <div key={`${String(item.id || index)}-${key}`} className="row-wrap" style={{ justifyContent: "space-between" }}>
                    <span className="muted">{key}</span>
                    <strong>{value}</strong>
                  </div>
                ))}
              </div>
            </div>
          ))}
          {activityItems.length === 0 && <div className="muted">No recent activity.</div>}
        </div>
      </div>
    </div>
  );
}
