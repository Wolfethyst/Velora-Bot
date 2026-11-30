"use client";

import { getAgentHealth, getAgentStats } from "@/lib/api";
import { useEffect, useState } from "react";

interface Stats {
  ok: boolean;
  actions: { total: number; enabled: number };
  triggers: { total: number };
  logs: { total: number; recent: { id: string; level: string; message: string; createdAt: string }[] };
  cooldowns: { active: number };
  uptime: number;
  timestamp: string;
}

export default function OverviewPage(): React.ReactElement {
  const [stats, setStats] = useState<Stats | null>(null);
  const [health, setHealth] = useState<{ ok: boolean; service: string }>({ ok: false, service: "agent" });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      const [healthResult, statsResult] = await Promise.all([getAgentHealth(), getAgentStats()]);
      setHealth(healthResult);
      setStats(statsResult);
      setLoading(false);
    })();
  }, []);

  const formatUptime = (seconds: number): string => {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    return `${hours}h ${minutes}m`;
  };

  return (
    <div className="page-shell">
      <section className="card section-scroll">
        <div className="section-header">
          <h2 className="section-title">Overview</h2>
        </div>

        <div className="stat-grid">
          <div className="stat-card">
            <div className="stat-label">Agent Status</div>
            <div className={`stat-value ${health.ok ? "status-online" : "status-offline"}`}>
              {health.ok ? "🟢 Online" : "🔴 Offline"}
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-label">Total Actions</div>
            <div className="stat-value" style={{ color: "var(--gold)" }}>{stats?.actions.total || "—"}</div>
          </div>

          <div className="stat-card">
            <div className="stat-label">Active Actions</div>
            <div className="stat-value" style={{ color: "var(--blue)" }}>{stats?.actions.enabled || "—"}</div>
          </div>

          <div className="stat-card">
            <div className="stat-label">Event Mappings</div>
            <div className="stat-value" style={{ color: "var(--purple)" }}>{stats?.triggers.total || "—"}</div>
          </div>

          <div className="stat-card">
            <div className="stat-label">Active Cooldowns</div>
            <div className="stat-value" style={{ color: "var(--green)" }}>{stats?.cooldowns.active || "—"}</div>
          </div>

          <div className="stat-card">
            <div className="stat-label">Execution Logs</div>
            <div className="stat-value" style={{ color: "var(--gold)" }}>{stats?.logs.total || "—"}</div>
          </div>

          <div className="stat-card">
            <div className="stat-label">Uptime</div>
            <div className="stat-value" style={{ color: "var(--blue)" }}>
              {stats?.uptime ? formatUptime(stats.uptime) : "—"}
            </div>
          </div>
        </div>

        {stats?.logs.recent && stats.logs.recent.length > 0 && (
          <div style={{ marginTop: "2rem" }}>
            <h3 style={{ marginBottom: "1rem" }}>Recent Executions</h3>
            <div style={{ maxHeight: "300px", overflowY: "auto" }}>
              <div className="log-list">
                {stats.logs.recent.map((log) => (
                <div key={log.id} className={`log-item ${log.level === "error" ? "log-item--error" : ""}`}>
                  <div>{log.message}</div>
                  <div className="helper-text" style={{ fontSize: "0.8rem", marginTop: "0.25rem" }}>
                    {new Date(log.createdAt).toLocaleTimeString()}
                  </div>
                </div>
              ))}
              </div>
            </div>
          </div>
        )}

        {loading ? <div className="loading-state">Loading overview data...</div> : null}
      </section>
    </div>
  );
}
