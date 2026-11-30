import { useEffect, useMemo, useState } from "react";
import type { AuthStatus, RealtimeEnvelope, StreamInfo } from "../lib/types";

const CATEGORY_CACHE_KEY = "velora.stream.categories.cache.v1";

type StreamInfoBarProps = {
  connected: boolean;
  realtime: RealtimeEnvelope | null;
  auth: AuthStatus | null;
};

export function StreamInfoBar({ connected, realtime, auth }: StreamInfoBarProps) {
  const [streamInfo, setStreamInfo] = useState<StreamInfo | null>(null);
  const [categories, setCategories] = useState<Array<{ slug: string; name: string }>>([]);
  const [remoteCategorySuggestions, setRemoteCategorySuggestions] = useState<Array<{ slug: string; name: string }>>([]);
  const [loadingCategories, setLoadingCategories] = useState(false);
  const [searchingCategories, setSearchingCategories] = useState(false);
  const [showCategorySuggestions, setShowCategorySuggestions] = useState(false);
  const [editing, setEditing] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [categoryDraft, setCategoryDraft] = useState("");
  const [categorySlugDraft, setCategorySlugDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [categoryQueryCache, setCategoryQueryCache] = useState<Record<string, Array<{ slug: string; name: string }>>>({});

  const accessToken = typeof auth?.accessToken === "string" ? auth.accessToken : "";

  const mergeUniqueCategories = (...groups: Array<Array<{ slug: string; name: string }>>) => {
    const merged = new Map<string, { slug: string; name: string }>();
    for (const group of groups) {
      for (const entry of group) {
        if (!entry?.slug || !entry?.name) {
          continue;
        }
        if (!merged.has(entry.slug)) {
          merged.set(entry.slug, entry);
        }
      }
    }
    return Array.from(merged.values()).sort((a, b) => a.name.localeCompare(b.name));
  };

  const readCachedCategories = () => {
    try {
      const raw = window.localStorage.getItem(CATEGORY_CACHE_KEY);
      if (!raw) {
        return [] as Array<{ slug: string; name: string }>;
      }
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) {
        return [] as Array<{ slug: string; name: string }>;
      }
      return parsed
        .filter((item): item is { slug: string; name: string } => {
          if (!item || typeof item !== "object") return false;
          const row = item as Record<string, unknown>;
          return typeof row.slug === "string" && typeof row.name === "string";
        })
        .slice(0, 25000);
    } catch {
      return [] as Array<{ slug: string; name: string }>;
    }
  };

  const writeCachedCategories = (items: Array<{ slug: string; name: string }>) => {
    try {
      window.localStorage.setItem(CATEGORY_CACHE_KEY, JSON.stringify(items.slice(0, 25000)));
    } catch {
      // Ignore localStorage failures; live state still works.
    }
  };

  const hasStreamInfoData = (info: StreamInfo | null | undefined) => {
    if (!info) {
      return false;
    }
    return Boolean(
      info.id ||
      info.username ||
      info.displayName ||
      info.title ||
      info.category ||
      info.categorySlug ||
      typeof info.viewerCount === "number" ||
      typeof info.isLive === "boolean"
    );
  };

  const veloraJson = async <T,>(path: string, init?: RequestInit): Promise<T> => {
    if (!accessToken) {
      throw new Error("Missing access token. Please sign in again.");
    }

    const response = await fetch(`https://api.velora.tv${path}`, {
      ...init,
      headers: {
        accept: "application/json",
        authorization: `Bearer ${accessToken}`,
        ...(init?.body ? { "content-type": "application/json" } : {}),
        ...(init?.headers || {})
      }
    });

    const text = await response.text();
    const payload = text ? (JSON.parse(text) as T & { error?: string }) : ({} as T & { error?: string });
    if (!response.ok) {
      throw new Error(payload?.error || `Velora API request failed (${response.status})`);
    }
    return payload as T;
  };

  const normalizeStreamInfo = (raw: Record<string, unknown> | null): StreamInfo => {
    if (!raw) {
      return {};
    }

    const channel = raw.channel && typeof raw.channel === "object" ? (raw.channel as Record<string, unknown>) : null;
    return {
      ...(typeof raw.id === "string" ? { id: raw.id } : {}),
      ...(typeof raw.username === "string" ? { username: raw.username } : typeof channel?.username === "string" ? { username: channel.username } : {}),
      ...(typeof raw.displayName === "string" ? { displayName: raw.displayName } : typeof channel?.displayName === "string" ? { displayName: channel.displayName } : {}),
      ...(typeof raw.title === "string" ? { title: raw.title } : {}),
      ...(typeof raw.category === "string" ? { category: raw.category } : {}),
      ...(typeof raw.categorySlug === "string" ? { categorySlug: raw.categorySlug } : {}),
      ...(typeof raw.viewerCount === "number" ? { viewerCount: raw.viewerCount } : {}),
      ...(typeof raw.isLive === "boolean" ? { isLive: raw.isLive } : {})
    };
  };

  const categorySuggestions = useMemo(() => {
    const query = categoryDraft.trim().toLowerCase();
    const mergeUnique = (items: Array<{ slug: string; name: string }>) => {
      const seen = new Set<string>();
      const deduped: Array<{ slug: string; name: string }> = [];
      for (const item of items) {
        if (seen.has(item.slug)) {
          continue;
        }
        seen.add(item.slug);
        deduped.push(item);
      }
      return deduped;
    };

    if (!query) {
      return mergeUnique([...remoteCategorySuggestions, ...categories]).slice(0, 12);
    }

    const startsWith = categories.filter((entry) => entry.name.toLowerCase().startsWith(query));
    const includes = categories.filter((entry) => !entry.name.toLowerCase().startsWith(query) && entry.name.toLowerCase().includes(query));

    const remoteStartsWith = remoteCategorySuggestions.filter((entry) => entry.name.toLowerCase().startsWith(query));
    const remoteIncludes = remoteCategorySuggestions.filter(
      (entry) => !entry.name.toLowerCase().startsWith(query) && entry.name.toLowerCase().includes(query)
    );

    return mergeUnique([...remoteStartsWith, ...startsWith, ...remoteIncludes, ...includes]).slice(0, 12);
  }, [categories, remoteCategorySuggestions, categoryDraft]);

  const addCategoriesFromPayload = (payload: Record<string, unknown>, merged: Map<string, { slug: string; name: string }>) => {
    const getArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
    const dataObj = payload.data && typeof payload.data === "object" ? (payload.data as Record<string, unknown>) : null;

    const candidates: unknown[] = [
      ...getArray(payload.categories),
      ...getArray(payload.items),
      ...getArray(payload.results),
      ...getArray(payload.data),
      ...(dataObj ? getArray(dataObj.categories) : []),
      ...(dataObj ? getArray(dataObj.items) : []),
      ...(dataObj ? getArray(dataObj.results) : [])
    ];

    let added = 0;
    for (const item of candidates) {
      if (!item || typeof item !== "object") {
        continue;
      }

      const row = item as Record<string, unknown>;
      const slug = typeof row.slug === "string"
        ? row.slug
        : typeof row.categorySlug === "string"
          ? row.categorySlug
          : typeof row.id === "string"
            ? row.id
            : "";
      const name = typeof row.name === "string"
        ? row.name
        : typeof row.title === "string"
          ? row.title
          : typeof row.category === "string"
            ? row.category
            : "";

      if (!slug || !name) {
        continue;
      }

      if (!merged.has(slug)) {
        merged.set(slug, { slug, name });
        added += 1;
      }
    }

    return added;
  };

  const getNextCursorFromPayload = (payload: Record<string, unknown>) => {
    const meta = payload.meta && typeof payload.meta === "object" ? (payload.meta as Record<string, unknown>) : null;
    const pagination = payload.pagination && typeof payload.pagination === "object" ? (payload.pagination as Record<string, unknown>) : null;

    if (typeof payload.nextCursor === "string" && payload.nextCursor) return payload.nextCursor;
    if (typeof payload.cursor === "string" && payload.cursor) return payload.cursor;
    if (meta && typeof meta.nextCursor === "string" && meta.nextCursor) return meta.nextCursor;
    if (meta && typeof meta.cursor === "string" && meta.cursor) return meta.cursor;
    if (pagination && typeof pagination.nextCursor === "string" && pagination.nextCursor) return pagination.nextCursor;
    if (pagination && typeof pagination.cursor === "string" && pagination.cursor) return pagination.cursor;
    return "";
  };

  const getNextPageFromPayload = (payload: Record<string, unknown>, currentPage: number) => {
    const meta = payload.meta && typeof payload.meta === "object" ? (payload.meta as Record<string, unknown>) : null;
    const pagination = payload.pagination && typeof payload.pagination === "object" ? (payload.pagination as Record<string, unknown>) : null;

    if (typeof payload.nextPage === "number" && Number.isFinite(payload.nextPage)) {
      return payload.nextPage;
    }
    if (meta && typeof meta.nextPage === "number" && Number.isFinite(meta.nextPage)) {
      return meta.nextPage;
    }
    if (meta && typeof meta.page === "number" && typeof meta.totalPages === "number") {
      return meta.page < meta.totalPages ? meta.page + 1 : null;
    }
    if (pagination && typeof pagination.nextPage === "number" && Number.isFinite(pagination.nextPage)) {
      return pagination.nextPage;
    }
    if (pagination && typeof pagination.page === "number" && typeof pagination.totalPages === "number") {
      return pagination.page < pagination.totalPages ? pagination.page + 1 : null;
    }

    return currentPage + 1;
  };

  const fetchCategoryPages = async (basePath: string, merged: Map<string, { slug: string; name: string }>) => {
    const visitedCursors = new Set<string>();
    let cursor = "";
    let pageNumber = 1;
    let stalePages = 0;

    for (let page = 0; page < 60; page += 1) {
      const query = new URLSearchParams();
      query.set("limit", "250");
      if (cursor) {
        query.set("cursor", cursor);
      } else {
        query.set("page", String(pageNumber));
      }

      const divider = basePath.includes("?") ? "&" : "?";
      const payload = await veloraJson<Record<string, unknown>>(`${basePath}${divider}${query.toString()}`);

      const addedOnPage = addCategoriesFromPayload(payload, merged);
      stalePages = addedOnPage > 0 ? 0 : stalePages + 1;

      const nextCursor = getNextCursorFromPayload(payload);
      if (nextCursor && !visitedCursors.has(nextCursor)) {
        visitedCursors.add(nextCursor);
        cursor = nextCursor;
        continue;
      }

      cursor = "";
      const nextPage = getNextPageFromPayload(payload, pageNumber);
      if (nextPage && nextPage > pageNumber) {
        pageNumber = nextPage;
      } else {
        pageNumber += 1;
      }

      if (stalePages >= 2) {
        break;
      }
    }
  };

  const fetchCategorySearchIndex = async (merged: Map<string, { slug: string; name: string }>) => {
    const prefixes = [
      ...Array.from({ length: 26 }, (_, idx) => String.fromCharCode(97 + idx)),
      ...Array.from({ length: 10 }, (_, idx) => String(idx))
    ];

    const searchPathBuilders = [
      (prefix: string, page: number) => `/api/categories/search?query=${encodeURIComponent(prefix)}&limit=250&page=${page}`,
      (prefix: string, page: number) => `/api/categories/search?q=${encodeURIComponent(prefix)}&limit=250&page=${page}`,
      (prefix: string, page: number) => `/api/categories/search?search=${encodeURIComponent(prefix)}&limit=250&page=${page}`,
      (prefix: string, page: number) => `/api/search/global?q=${encodeURIComponent(prefix)}&limit=250&page=${page}`
    ];

    for (const prefix of prefixes) {
      let endpointUsed = false;

      for (const buildPath of searchPathBuilders) {
        let stalePages = 0;
        let page = 1;

        for (let attempt = 0; attempt < 15; attempt += 1) {
          try {
            const payload = await veloraJson<Record<string, unknown>>(buildPath(prefix, page));
            endpointUsed = true;

            const added = addCategoriesFromPayload(payload, merged);
            stalePages = added > 0 ? 0 : stalePages + 1;

            const nextPage = getNextPageFromPayload(payload, page);
            if (nextPage && nextPage > page) {
              page = nextPage;
            } else {
              page += 1;
            }

            if (stalePages >= 2) {
              break;
            }
          } catch {
            break;
          }
        }

        if (endpointUsed) {
          break;
        }
      }
    }
  };

  const fetchLiveCategorySuggestions = async (query: string) => {
    const merged = new Map<string, { slug: string; name: string }>();
    const endpoints = [
      `/api/categories/search?query=${encodeURIComponent(query)}&limit=50`,
      `/api/categories/search?q=${encodeURIComponent(query)}&limit=50`,
      `/api/categories/search?search=${encodeURIComponent(query)}&limit=50`,
      `/api/search/global?q=${encodeURIComponent(query)}&limit=50`
    ];

    const addFromAnyPayload = (payload: Record<string, unknown>) => {
      const before = merged.size;
      addCategoriesFromPayload(payload, merged);

      const dataObj = payload.data && typeof payload.data === "object" ? (payload.data as Record<string, unknown>) : null;
      const categoryObjects = [
        ...(Array.isArray(payload.categories) ? payload.categories : []),
        ...(Array.isArray(payload.results) ? payload.results : []),
        ...(dataObj && Array.isArray(dataObj.categories) ? dataObj.categories : []),
        ...(dataObj && Array.isArray(dataObj.results) ? dataObj.results : [])
      ];

      for (const item of categoryObjects) {
        if (!item || typeof item !== "object") {
          continue;
        }
        const row = item as Record<string, unknown>;
        const slug = typeof row.slug === "string"
          ? row.slug
          : typeof row.categorySlug === "string"
            ? row.categorySlug
            : typeof row.id === "string"
              ? row.id
              : "";
        const name = typeof row.name === "string"
          ? row.name
          : typeof row.title === "string"
            ? row.title
            : typeof row.category === "string"
              ? row.category
              : "";
        if (slug && name && !merged.has(slug)) {
          merged.set(slug, { slug, name });
        }
      }

      return merged.size > before;
    };

    for (const endpoint of endpoints) {
      try {
        const payload = await veloraJson<Record<string, unknown>>(endpoint);
        addFromAnyPayload(payload);

        // The first endpoint usually has the highest-quality results; return early when strong.
        if (merged.size >= 10) {
          return Array.from(merged.values()).sort((a, b) => a.name.localeCompare(b.name));
        }
      } catch {
        // Continue trying alternate endpoint shapes.
      }
    }

    return Array.from(merged.values()).sort((a, b) => a.name.localeCompare(b.name));
  };

  const resolveCategoryName = async (slug: string): Promise<string> => {
    // 1. Read cache directly (bypasses stale React state on startup)
    const cached = readCachedCategories();
    const fromCache = cached.find((entry) => entry.slug === slug);
    if (fromCache) {
      return fromCache.name;
    }

    // 2. Ask the live search endpoint for this specific slug
    try {
      const results = await fetchLiveCategorySuggestions(slug);
      const match = results.find((entry) => entry.slug === slug) ?? results[0];
      if (match) {
        return match.name;
      }
    } catch {
      // Fall through — return empty string rather than crashing
    }

    return "";
  };

  const load = async () => {
    try {
      const payload = await veloraJson<Record<string, unknown>>("/api/integrations/oauth/stream/info");
      const infoRaw = (payload.info ?? payload.data ?? payload) as Record<string, unknown> | null;
      const info = normalizeStreamInfo(infoRaw);
      if (hasStreamInfoData(info)) {
        // Use the API's category name if present. If only a slug came back, resolve it
        // without depending on the React `categories` state (which may be empty on startup).
        const resolvedCategory = info.category
          || (info.categorySlug ? await resolveCategoryName(info.categorySlug) : "");

        const mergedInfo: StreamInfo = {
          ...info,
          ...(resolvedCategory ? { category: resolvedCategory } : {})
        };

        setStreamInfo(mergedInfo);
        setTitleDraft(info?.title || "");
        setCategoryDraft(resolvedCategory);
        setCategorySlugDraft(info?.categorySlug || "");
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const loadCategories = async () => {
    setLoadingCategories(true);
    try {
      const merged = new Map<string, { slug: string; name: string }>();
      for (const cached of mergeUniqueCategories(readCachedCategories(), categories)) {
        merged.set(cached.slug, cached);
      }

      const categoryPaths = [
        "/api/categories/live",
        "/api/streams/categories",
        "/api/integrations/oauth/stream/categories"
      ];

      for (const path of categoryPaths) {
        try {
          await fetchCategoryPages(path, merged);
        } catch {
          // Keep going so one endpoint failure does not block category discovery.
        }
      }

      // Keep startup lightweight; live search handles full catalog discovery while typing.

      const allCategories = Array.from(merged.values()).sort((a, b) => a.name.localeCompare(b.name));
      setCategories(allCategories);
      writeCachedCategories(allCategories);
    } catch {
      const cachedFallback = readCachedCategories();
      if (cachedFallback.length > 0) {
        setCategories(cachedFallback);
      } else {
        setCategories([]);
      }
    } finally {
      setLoadingCategories(false);
    }
  };

  useEffect(() => {
    if (!accessToken) {
      setStreamInfo(null);
      setCategories([]);
      return;
    }

    const cached = readCachedCategories();
    if (cached.length > 0) {
      setCategories(cached);
    }

    void load();
    void loadCategories();
    const timer = window.setInterval(() => {
      void load();
    }, 30000);
    return () => window.clearInterval(timer);
  }, [accessToken]);

  useEffect(() => {
    if (realtime?.type === "stream.info" || realtime?.type === "stream.updated" || realtime?.type === "stream.update") {
      const nextInfo = realtime.payload as StreamInfo;
      setStreamInfo((current) => ({
        ...(current || {}),
        ...(nextInfo || {})
      }));
      if (!editing) {
        setTitleDraft(nextInfo?.title || "");
        setCategoryDraft(nextInfo?.category || "");
        setCategorySlugDraft(nextInfo?.categorySlug || "");
      }
    }
  }, [realtime, editing]);

  useEffect(() => {
    if (!streamInfo?.categorySlug || streamInfo?.category) {
      return;
    }

    const match = categories.find((entry) => entry.slug === streamInfo.categorySlug);
    if (!match) {
      return;
    }

    setStreamInfo((current) => {
      if (!current || current.category || current.categorySlug !== match.slug) {
        return current;
      }
      return { ...current, category: match.name };
    });

    if (!editing) {
      setCategoryDraft(match.name);
    }
  }, [categories, streamInfo?.categorySlug, streamInfo?.category, editing]);

  useEffect(() => {
    if (!editing) {
      setRemoteCategorySuggestions([]);
      return;
    }

    const query = categoryDraft.trim();
    if (query.length < 2) {
      setRemoteCategorySuggestions([]);
      setSearchingCategories(false);
      return;
    }

    const cached = categoryQueryCache[query.toLowerCase()];
    if (cached && cached.length > 0) {
      setRemoteCategorySuggestions(cached);
      setSearchingCategories(false);
      return;
    }

    let cancelled = false;
    setSearchingCategories(true);

    const timer = window.setTimeout(() => {
      void fetchLiveCategorySuggestions(query)
        .then((items) => {
          if (cancelled) {
            return;
          }
          setRemoteCategorySuggestions(items);
          if (items.length > 0) {
            setCategories((prev) => {
              const merged = mergeUniqueCategories(prev, items);
              writeCachedCategories(merged);
              return merged;
            });
            setCategoryQueryCache((prev) => ({
              ...prev,
              [query.toLowerCase()]: items
            }));
          }

          const exactMatch = items.find((entry) => entry.name.toLowerCase() === query.toLowerCase())
            ?? items.find((entry) => entry.slug.toLowerCase() === query.toLowerCase());
          if (exactMatch) {
            setCategorySlugDraft(exactMatch.slug);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setRemoteCategorySuggestions([]);
          }
        })
        .finally(() => {
          if (!cancelled) {
            setSearchingCategories(false);
          }
        });
    }, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [editing, categoryDraft, categoryQueryCache]);

  const saveStreamInfo = async () => {
    try {
      const typedValue = categoryDraft.trim();
      const normalizedTyped = typedValue.toLowerCase();
      const matchedCategory = categories.find((entry) => entry.slug === categorySlugDraft)
        ?? remoteCategorySuggestions.find((entry) => entry.slug === categorySlugDraft)
        ?? remoteCategorySuggestions.find((entry) => entry.name.toLowerCase() === normalizedTyped)
        ?? remoteCategorySuggestions.find((entry) => entry.slug.toLowerCase() === normalizedTyped)
        ?? categories.find((entry) => entry.name.toLowerCase() === normalizedTyped)
        ?? categories.find((entry) => entry.slug.toLowerCase() === normalizedTyped);

      if (typedValue && !matchedCategory?.slug && !categorySlugDraft.trim()) {
        setError("Choose a valid category from suggestions.");
        return;
      }

      const payload: Partial<StreamInfo> = {
        title: titleDraft.trim(),
        ...(matchedCategory?.slug
          ? { categorySlug: matchedCategory.slug }
          : categorySlugDraft.trim()
            ? { categorySlug: categorySlugDraft.trim() }
            : {})
      };

      const result = await veloraJson<Record<string, unknown>>("/api/integrations/oauth/stream/info", {
        method: "PUT",
        body: JSON.stringify(payload)
      });

      const nextInfo = normalizeStreamInfo((result.info ?? result.data ?? result) as Record<string, unknown> | null);
      if (hasStreamInfoData(nextInfo)) {
        setStreamInfo(nextInfo);
      }
      await load();
      setEditing(false);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="panel stream-info-wrap">
      <div className="row-wrap" style={{ justifyContent: "space-between" }}>
        <div className="row-wrap">
          <div className={`status-dot ${connected ? "online" : ""}`} />
          <span>{streamInfo?.isLive ? "Live" : "Offline"}</span>
          {typeof streamInfo?.viewerCount === "number" && <span className="badge">{streamInfo.viewerCount} viewers</span>}
        </div>
        <div className="row-wrap">
          <button className="btn" type="button" onClick={() => setEditing((value) => !value)}>
            {editing ? "Cancel" : "Edit"}
          </button>
          <button className="btn" type="button" onClick={() => void load()}>
            Refresh
          </button>
        </div>
      </div>
      {editing ? (
        <div className="page-grid" style={{ marginTop: 8 }}>
          <input
            className="input"
            value={titleDraft}
            placeholder="Stream title"
            onChange={(event) => setTitleDraft(event.target.value)}
          />
          <div className="row-wrap" style={{ gap: 8 }}>
            <div style={{ flex: 1, position: "relative" }}>
              <input
                className="input"
                value={categoryDraft}
                placeholder="Type to search categories"
                onFocus={() => setShowCategorySuggestions(true)}
                onBlur={() => window.setTimeout(() => setShowCategorySuggestions(false), 120)}
                onChange={(event) => {
                  const next = event.target.value;
                  setCategoryDraft(next);
                  setShowCategorySuggestions(true);

                  const normalized = next.trim().toLowerCase();
                  const match = remoteCategorySuggestions.find((entry) => entry.name.toLowerCase() === normalized)
                    ?? remoteCategorySuggestions.find((entry) => entry.slug.toLowerCase() === normalized)
                    ?? categories.find((entry) => entry.name.toLowerCase() === normalized)
                    ?? categories.find((entry) => entry.slug.toLowerCase() === normalized);
                  setCategorySlugDraft(match?.slug || "");
                }}
                style={{ width: "100%" }}
              />
              {showCategorySuggestions && categorySuggestions.length > 0 && (
                <div
                  className="panel"
                  style={{
                    position: "absolute",
                    top: "calc(100% + 6px)",
                    left: 0,
                    right: 0,
                    zIndex: 20,
                    maxHeight: 280,
                    overflowY: "auto",
                    padding: 4
                  }}
                >
                  {categorySuggestions.map((category) => (
                    <button
                      key={category.slug}
                      type="button"
                      className="btn"
                      style={{ width: "100%", textAlign: "left", marginBottom: 4 }}
                      onClick={() => {
                        setCategoryDraft(category.name);
                        setCategorySlugDraft(category.slug);
                        setShowCategorySuggestions(false);
                      }}
                    >
                      {category.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          {(loadingCategories || searchingCategories) && (
            <div className="muted" style={{ marginTop: 4 }}>
              {loadingCategories
                ? "Loading categories from Velora..."
                : `Searching Velora categories for \"${categoryDraft.trim()}\"...`}
            </div>
          )}
          <div className="row-wrap">
            <button className="btn primary" type="button" onClick={() => void saveStreamInfo()}>
              Save Stream Info
            </button>
          </div>
        </div>
      ) : (
        <>
          <div style={{ marginTop: 8 }}>
            <strong>{streamInfo?.title || "No stream title set"}</strong>
          </div>
          <div className="muted" style={{ marginTop: 4 }}>
            {streamInfo?.category || "No category"}
          </div>
        </>
      )}
      {error && <div className="muted" style={{ marginTop: 4, color: "#ff9f9f" }}>{error}</div>}
    </div>
  );
}
