"use client";

import {
  getStreamCategories,
  getStreamInfo,
  updateStreamInfo,
  type StreamCategory,
  type StreamInfo
} from "@/lib/api";
import { useEffect, useMemo, useState } from "react";

function formatStartedAt(value: string | null): string {
  if (!value) return "Not live";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Not live";
  return date.toLocaleString();
}

export function StreamInfoPanel({ compact = false }: { compact?: boolean }): React.ReactElement {
  const [info, setInfo] = useState<StreamInfo | null>(null);
  const [categories, setCategories] = useState<StreamCategory[]>([]);
  const [title, setTitle] = useState("");
  const [categorySlug, setCategorySlug] = useState("");
  const [categoryInput, setCategoryInput] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function resolveCategoryValue(value: string): { slug: string; label: string } | null {
    const normalized = value.trim().toLowerCase();
    if (!normalized) return null;

    const match = categories.find((category) => {
      return category.slug.toLowerCase() === normalized || category.name.toLowerCase() === normalized;
    });

    return match ? { slug: match.slug, label: match.name } : null;
  }

  function updateCategorySelection(value: string): void {
    setCategoryInput(value);
    const match = resolveCategoryValue(value);
    setCategorySlug(match?.slug ?? "");
  }

  async function loadPanel(): Promise<void> {
    setLoading(true);
    setError(null);

    const [nextInfo, nextCategories] = await Promise.all([getStreamInfo(), getStreamCategories()]);
    setInfo(nextInfo);
    setCategories(nextCategories);

    if (nextInfo) {
      setTitle(nextInfo.title);
      setCategorySlug(nextInfo.categorySlug);
      setCategoryInput(nextInfo.categoryName || nextInfo.categorySlug);
    }

    if (!nextInfo) {
      setError("Connect Velora OAuth to edit stream info.");
    }

    setLoading(false);
  }

  useEffect(() => {
    void loadPanel();
  }, []);

  const isDirty = useMemo(() => {
    if (!info) return false;
    return title !== info.title || categorySlug !== info.categorySlug;
  }, [categorySlug, info, title]);

  async function handleSave(): Promise<void> {
    const nextTitle = title.trim();
    const resolvedCategory = resolveCategoryValue(categoryInput) ?? (categorySlug ? { slug: categorySlug, label: categoryInput || categorySlug } : null);

    if (!nextTitle && !resolvedCategory?.slug) {
      setError("Provide a title or category.");
      return;
    }

    if (categoryInput.trim() && !resolvedCategory?.slug) {
      setError("Choose a valid category from the dropdown list.");
      return;
    }

    setSaving(true);
    setError(null);
    setNotice(null);

    try {
      const nextInfo = await updateStreamInfo({
        ...(nextTitle ? { title: nextTitle } : {}),
        ...(resolvedCategory?.slug ? { categorySlug: resolvedCategory.slug } : {})
      });

      setInfo(nextInfo);
      setTitle(nextInfo.title);
      setCategorySlug(nextInfo.categorySlug);
      setCategoryInput(nextInfo.categoryName || nextInfo.categorySlug);
      setNotice("Stream info updated");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Failed to update stream info");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className={`card dock-panel stream-panel${compact ? " stream-panel--compact" : ""}`}>
      {compact ? (
        <>
          <div className="stream-panel__compact-header">
            <div className="stream-panel__compact-heading">
              <h2 className="dock-panel__title">Stream Info</h2>
            </div>

            <div className="stream-panel__compact-meta">
              <div className="stream-panel__compact-stat">
                <span className="stream-panel__compact-viewer-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" focusable="false">
                    <path d="M12 12.25a4.25 4.25 0 1 0 0-8.5 4.25 4.25 0 0 0 0 8.5Z" />
                    <path d="M5.5 20.25a6.5 6.5 0 0 1 13 0" />
                  </svg>
                </span>
                <strong>{info?.viewerCount ?? 0}</strong>
              </div>

              <div className="stream-panel__compact-status">
                <span className={`status-chip ${info?.isLive ? "status-chip--live" : "status-chip--offline"}`}>
                  {info?.isLive ? "Live" : "Offline"}
                </span>
              </div>
            </div>
          </div>

          <div className="stream-panel__compact-row">
            <div className="stream-panel__compact-fields">
              <label className="field stream-panel__compact-field stream-panel__compact-field--title">
                <span>Title</span>
                <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Update your stream title" />
              </label>

              <label className="field stream-panel__compact-field stream-panel__compact-field--category">
                <span>Category</span>
                <input
                  list="stream-category-options-compact"
                  value={categoryInput}
                  onChange={(event) => updateCategorySelection(event.target.value)}
                  placeholder="Type or choose a category"
                />
                <datalist id="stream-category-options-compact">
                  {categories.map((category) => (
                    <option key={category.slug} value={category.name} />
                  ))}
                </datalist>
              </label>
            </div>

            <div className="actions-row stream-panel__compact-actions">
              <button onClick={() => void handleSave()} disabled={!isDirty || saving}>
                {saving ? "Saving" : "Save"}
              </button>
              <button className="button-secondary" onClick={() => void loadPanel()} disabled={saving}>
                Reload
              </button>
            </div>
          </div>

          {loading ? <div className="chat-panel__notice">Loading stream info…</div> : null}
          {!loading && error ? <div className="chat-panel__notice chat-panel__notice--error">{error}</div> : null}
          {!loading && !error && notice ? <div className="chat-panel__notice">{notice}</div> : null}
        </>
      ) : (
        <>
          <div className="dock-panel__header">
            <div className="dock-panel__title-group">
              <h2 className="dock-panel__title">Stream</h2>
              <span className="dock-panel__subtitle">Title and category editor</span>
            </div>
            <span className={`status-chip ${info?.isLive ? "status-chip--live" : "status-chip--offline"}`}>
              {info?.isLive ? "Live" : "Offline"}
            </span>
          </div>

          {loading ? <div className="loading-state">Loading stream info…</div> : null}
          {!loading && error ? <div className="chat-panel__notice chat-panel__notice--error">{error}</div> : null}
          {!loading && !error && notice ? <div className="chat-panel__notice">{notice}</div> : null}

          <div className="stream-panel__stats">
            <div className="stream-panel__stat">
              <span className="stream-panel__stat-label">Category</span>
              <div className="stream-panel__stat-value">{info?.categoryName || "Unknown"}</div>
            </div>
            <div className="stream-panel__stat">
              <span className="stream-panel__stat-label">Viewers</span>
              <div className="stream-panel__stat-value">{info?.viewerCount ?? 0}</div>
            </div>
            <div className="stream-panel__stat" style={{ gridColumn: "1 / -1" }}>
              <span className="stream-panel__stat-label">Started</span>
              <div className="stream-panel__stat-value">{formatStartedAt(info?.startedAt ?? null)}</div>
            </div>
          </div>

          <div className="stream-panel__form">
            <label className="field">
              <span>Title</span>
              <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Update your stream title" />
            </label>

            <label className="field">
              <span>Category</span>
              <input
                list="stream-category-options"
                value={categoryInput}
                onChange={(event) => updateCategorySelection(event.target.value)}
                placeholder="Type or choose a category"
              />
              <datalist id="stream-category-options">
                {categories.map((category) => (
                  <option key={category.slug} value={category.name} />
                ))}
              </datalist>
            </label>

            <div className="actions-row">
              <button onClick={() => void handleSave()} disabled={!isDirty || saving}>
                {saving ? "Saving" : "Save Stream"}
              </button>
              <button className="button-secondary" onClick={() => void loadPanel()} disabled={saving}>
                Reload
              </button>
            </div>
            <p className="workspace-note">This dock stays visible across the desktop workspace so title and category edits do not interrupt automation work.</p>
          </div>
        </>
      )}
    </section>
  );
}