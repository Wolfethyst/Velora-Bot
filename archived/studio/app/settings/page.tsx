"use client";

import {
  getAuthStatus,
  getAuthUrl,
  exportBackup,
  importBackup,
  type BackupMode,
  type BackupPackage,
  type AuthStatus
} from "@/lib/api";
import { useEffect, useState } from "react";

export default function SettingsPage(): React.ReactElement {
  const [status, setStatus] = useState<AuthStatus>({ connected: false, expiresAt: null, configured: false });
  const [authUrl, setAuthUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupMode, setBackupMode] = useState<BackupMode>("merge");
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);

  async function loadSettings(): Promise<void> {
    const [authStatus, url] = await Promise.all([getAuthStatus(), getAuthUrl()]);

    setStatus(authStatus);
    setAuthUrl(url);
  }

  useEffect(() => {
    (async () => {
      await loadSettings();
      setLoading(false);
    })();
  }, []);

  async function handleExportBackup(): Promise<void> {
    setBackupBusy(true);
    setBackupNotice(null);
    setBackupError(null);

    try {
      const backup = await exportBackup();
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `velora-backup-${new Date().toISOString().slice(0, 10)}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      setBackupNotice("Backup exported successfully.");
    } catch (error) {
      setBackupError(error instanceof Error ? error.message : "Export failed");
    } finally {
      setBackupBusy(false);
    }
  }

  async function handleImportBackup(file: File | null): Promise<void> {
    if (!file) {
      return;
    }

    if (backupMode === "replace" && !window.confirm("Replace all existing AI settings, actions, trigger maps, and variables with this backup?")) {
      return;
    }

    setBackupBusy(true);
    setBackupNotice(null);
    setBackupError(null);

    try {
      const parsed = JSON.parse(await file.text()) as BackupPackage;
      const result = await importBackup(backupMode, parsed);
      setBackupNotice(
        `Backup imported (${result.imported.mode}). ${result.imported.actions} actions, ${result.imported.variables} variables, AI config restored.`
      );
    } catch (error) {
      setBackupError(error instanceof Error ? error.message : "Import failed");
    } finally {
      setBackupBusy(false);
    }
  }

  const timeUntilExpiry = status.expiresAt ? new Date(status.expiresAt).toLocaleString() : null;

  return (
    <div className="page-shell">
      <section className="card section-scroll">
        <div className="section-header">
          <h2 className="section-title">Settings</h2>
        </div>

        <div className="stack-lg">
          <div className="stack-md">
            <h3 style={{ marginBottom: 0 }}>Velora OAuth</h3>

            <div className="panel panel-accent stack-md">
              {!status.connected && authUrl ? (
                <div className="actions-row">
                  <a href={authUrl} className="button-link">
                    Connect your account
                  </a>
                </div>
              ) : null}

              {!status.connected && !authUrl ? (
                <div className="notice notice-error">
                  Account connection is unavailable because this build is not configured with Velora OAuth credentials.
                </div>
              ) : null}

              {status.connected ? (
                <div className="notice notice-success">Your Velora account is connected.</div>
              ) : null}
            </div>

            <div className="panel info-grid">
              <div className="info-item">
                <span className="info-label">Connection Status</span>
                <div className={`status-text ${status.connected ? "status-online" : "status-offline"}`}>
                  {status.connected ? "🟢 Connected" : "🔴 Not Connected"}
                </div>
              </div>

              {status.expiresAt && (
                <div className="info-item">
                  <span className="info-label">Token Expires</span>
                  <div className="info-value">{timeUntilExpiry}</div>
                </div>
              )}

              {status.scope && (
                <div className="info-item">
                  <span className="info-label">Scope</span>
                  <div className="info-value mono" style={{ color: "var(--gold)" }}>{status.scope}</div>
                </div>
              )}

              <div className="info-item">
                <span className="info-label">Application OAuth</span>
                <div className="info-value" style={{ color: status.configured ? "var(--green)" : "var(--danger)" }}>
                  {status.configured ? "Configured for account connection" : "Missing application credentials"}
                </div>
              </div>
            </div>
          </div>

          <div className="stack-md">
            <h3 style={{ marginBottom: 0 }}>C# Runtime</h3>
            <div className="panel" style={{ borderLeft: "3px solid var(--green)" }}>
              <div className="info-item">
                <span className="info-label">Status</span>
                <div className="info-value">Built-in</div>
              </div>
            </div>
          </div>

          <div className="stack-md">
            <h3 style={{ marginBottom: 0 }}>Backup And Import/Export</h3>
            <div className="panel stack-md" style={{ borderLeft: "3px solid var(--blue)" }}>
              <div className="helper-text">
                Export your AI settings, actions, trigger maps, and variables to a simple JSON file. Import can merge into the current setup or replace it completely.
              </div>

              {backupNotice ? <div className="notice notice-success">{backupNotice}</div> : null}
              {backupError ? <div className="notice notice-error">{backupError}</div> : null}

              <div className="actions-row">
                <button disabled={backupBusy} onClick={() => void handleExportBackup()}>
                  {backupBusy ? "Working..." : "Export Backup"}
                </button>
              </div>

              <div className="field-grid" style={{ gridTemplateColumns: "minmax(180px, 240px) 1fr" }}>
                <label className="field">
                  <span>Import Mode</span>
                  <select value={backupMode} onChange={(event) => setBackupMode(event.target.value as BackupMode)}>
                    <option value="merge">Merge With Existing</option>
                    <option value="replace">Replace Existing</option>
                  </select>
                </label>

                <label className="field">
                  <span>Import File</span>
                  <input
                    type="file"
                    accept="application/json"
                    disabled={backupBusy}
                    onChange={(event) => void handleImportBackup(event.target.files?.[0] ?? null)}
                  />
                </label>
              </div>
            </div>
          </div>

          {loading ? <div className="loading-state">Loading settings...</div> : null}
        </div>
      </section>
    </div>
  );
}
