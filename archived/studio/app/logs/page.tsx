"use client";

import { getExecutionLogs } from "@/lib/api";
import { useEffect, useState } from "react";

interface LogEntry {
  id: string;
  level: string;
  message: string;
  createdAt: string;
}

export default function LogsPage(): React.ReactElement {
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [selectedLevel, setSelectedLevel] = useState<string | undefined>(undefined);
  const [limit, setLimit] = useState(100);
  const [loading, setLoading] = useState(true);
  const [autoRefresh, setAutoRefresh] = useState(true);

  const fetchLogs = async () => {
    setLoading(true);
    const result = await getExecutionLogs(limit, selectedLevel);
    if (result?.logs) {
      setLogs(result.logs);
    }
    setLoading(false);
  };

  useEffect(() => {
    fetchLogs();
  }, [selectedLevel, limit]);

  useEffect(() => {
    if (!autoRefresh) return;

    const interval = setInterval(() => {
      fetchLogs();
    }, 3000);

    return () => clearInterval(interval);
  }, [selectedLevel, limit, autoRefresh]);

  const getLevelColor = (level: string): string => {
    switch (level) {
      case "error":
        return "var(--danger)";
      case "warn":
        return "var(--gold)";
      case "info":
        return "var(--blue)";
      default:
        return "var(--text)";
    }
  };

  const getLevelIcon = (level: string): string => {
    switch (level) {
      case "error":
        return "❌";
      case "warn":
        return "⚠️";
      case "info":
        return "ℹ️";
      default:
        return "📝";
    }
  };

  return (
    <div className="page-shell">
      <section className="card section-scroll">
        <h2>Logs</h2>

        <div style={{ display: "flex", gap: "1rem", alignItems: "center", marginBottom: "1.5rem", flexWrap: "wrap" }}>
          <div>
            <label style={{ fontSize: "0.9rem", marginRight: "0.5rem" }}>Filter by level:</label>
            <select
              value={selectedLevel || ""}
              onChange={(e) => setSelectedLevel(e.target.value || undefined)}
              style={{
                padding: "0.5rem",
                backgroundColor: "var(--surface)",
                border: "1px solid rgba(255, 255, 255, 0.2)",
                borderRadius: "4px",
                color: "var(--text)"
              }}
            >
              <option value="">All Levels</option>
              <option value="error">Error</option>
              <option value="warn">Warning</option>
              <option value="info">Info</option>
            </select>
          </div>

          <div>
            <label style={{ fontSize: "0.9rem", marginRight: "0.5rem" }}>Limit:</label>
            <select
              value={limit}
              onChange={(e) => setLimit(parseInt(e.target.value))}
              style={{
                padding: "0.5rem",
                backgroundColor: "var(--surface)",
                border: "1px solid rgba(255, 255, 255, 0.2)",
                borderRadius: "4px",
                color: "var(--text)"
              }}
            >
              <option value="50">50</option>
              <option value="100">100</option>
              <option value="250">250</option>
              <option value="500">500</option>
            </select>
          </div>

          <button
            onClick={() => setAutoRefresh(!autoRefresh)}
            style={{
              padding: "0.5rem 1rem",
              backgroundColor: autoRefresh ? "var(--green)" : "var(--surface)",
              border: "1px solid rgba(255, 255, 255, 0.2)",
              borderRadius: "4px",
              color: "var(--text)",
              cursor: "pointer"
            }}
          >
            {autoRefresh ? "Auto-refresh ON" : "Auto-refresh OFF"}
          </button>

          <button
            onClick={fetchLogs}
            disabled={loading}
            style={{
              padding: "0.5rem 1rem",
              backgroundColor: "var(--blue)",
              border: "none",
              borderRadius: "4px",
              color: "var(--bg)",
              cursor: loading ? "not-allowed" : "pointer",
              opacity: loading ? 0.5 : 1
            }}
          >
            {loading ? "Loading..." : "Refresh"}
          </button>
        </div>

        {logs.length === 0 ? (
          <div style={{ padding: "2rem", textAlign: "center", color: "var(--text-secondary)" }}>
            No logs.
          </div>
        ) : (
          <div style={{ maxHeight: "600px", overflowY: "auto" }}>
            {logs.map((log) => (
              <div
                key={log.id}
                style={{
                  padding: "0.75rem",
                  marginBottom: "0.5rem",
                  backgroundColor: "var(--surface)",
                  borderLeft: `3px solid ${getLevelColor(log.level)}`,
                  borderRadius: "4px",
                  fontSize: "0.9rem"
                }}
              >
                <div style={{ display: "flex", alignItems: "flex-start", gap: "0.5rem" }}>
                  <span style={{ fontSize: "1rem", minWidth: "1.5rem" }}>{getLevelIcon(log.level)}</span>
                  <div style={{ flex: 1 }}>
                    <div style={{ color: getLevelColor(log.level), fontWeight: "bold" }}>{log.level.toUpperCase()}</div>
                    <div style={{ color: "var(--text)", marginTop: "0.25rem" }}>{log.message}</div>
                    <div style={{ fontSize: "0.8rem", color: "var(--text-secondary)", marginTop: "0.25rem" }}>
                      {new Date(log.createdAt).toLocaleString()}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
