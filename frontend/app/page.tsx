"use client";
import { useEffect, useRef, useState } from "react";

import type {
  ItemResponse,
  StoryResponse,
  StoryWithItems,
  WatchlistEntry,
  WatchlistTemperature,
} from "@/lib/types";
import { api } from "@/lib/api";
import { confidenceStyle } from "@/components/ConfidenceCell";
import {
  type NotifyLevel,
  browserPermission,
  getSavedLevel,
  meetsThreshold,
  requestPermission,
  saveLevel,
  sendNotification,
} from "@/lib/notifications";

const PAGE_SIZE = 50;

// ── Helpers ───────────────────────────────────────────────────────

function fmtTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
}

function fmtAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function confidenceLabel(c: string): string {
  if (c === "widely_reported") return "Widely reported";
  if (c === "multiple") return "Multiple";
  return "Unconfirmed";
}

function itemKind(item: ItemResponse): "Outlet" | "Post" {
  return item.source === "bluesky" || item.source === "mastodon" ? "Post" : "Outlet";
}

// ── Side panel ────────────────────────────────────────────────────

function Panel({
  story,
  detail,
  loading,
  watchlistNames,
  onClose,
}: {
  story: StoryResponse;
  detail: StoryWithItems | null;
  loading: boolean;
  watchlistNames: Record<number, string>;
  onClose?: () => void;
}) {
  const topic =
    story.matched_watchlist_ids.length > 0
      ? (watchlistNames[story.matched_watchlist_ids[0]] ?? "")
      : "";

  const why = story.classifier_result?.reason ?? null;
  const keyQuote = story.classifier_result?.key_quote ?? null;

  const sortedItems = detail
    ? [...detail.items].sort((a, b) => {
        const ta = a.published_at ?? a.seen_at;
        const tb = b.published_at ?? b.seen_at;
        return ta.localeCompare(tb);
      })
    : null;

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 24,
        padding: 16,
        borderRadius: "var(--r-plane)",
        background: "var(--plane)",
        boxShadow: "0 1px 2px #00000066, 0 10px 30px -12px #00000080",
      }}
    >
      {/* Mobile close */}
      {onClose && (
        <button
          onClick={onClose}
          style={{
            alignSelf: "flex-start",
            padding: "4px 12px",
            border: "1px solid var(--border)",
            borderRadius: "var(--r-pill)",
            background: "transparent",
            color: "var(--ink-muted)",
            fontSize: 13,
          }}
        >
          ← Back
        </button>
      )}

      {/* Meta + headline */}
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {(topic || story.first_seen_at) && (
          <span style={{ fontSize: 12, lineHeight: "16px", color: "var(--ink-muted)" }}>
            {[topic, story.first_seen_at ? `first seen ${fmtTime(story.first_seen_at)}` : ""].filter(Boolean).join(" · ")}
          </span>
        )}
        <h2
          style={{
            margin: 0,
            fontSize: 17,
            lineHeight: "24px",
            fontWeight: 600,
            letterSpacing: "-0.01em",
            color: "var(--ink)",
          }}
        >
          {story.headline}
        </h2>
        {why && (
          <p style={{ margin: 0, fontSize: 15, lineHeight: "22px", fontWeight: 400, color: "var(--ink-muted)" }}>
            {why}
          </p>
        )}
      </div>

      {/* Trail */}
      <div>
        <h3 style={{ margin: "0 0 4px", fontSize: 14, fontWeight: 600, color: "var(--ink)" }}>
          Where it came from
        </h3>
        {loading && (
          <p style={{ margin: 0, fontSize: 13, color: "var(--ink-muted)" }}>Loading…</p>
        )}
        {sortedItems && (
          <ol style={{ margin: 0, padding: 0, listStyle: "none" }}>
            {sortedItems.map((item) => {
              const kind = itemKind(item);
              return (
                <li
                  key={item.id}
                  style={{
                    display: "flex",
                    gap: 12,
                    padding: "9px 0",
                    borderBottom: "1px solid var(--line)",
                  }}
                >
                  <span
                    style={{
                      flex: "none",
                      width: 40,
                      fontWeight: 400,
                      fontVariantNumeric: "tabular-nums",
                      color: "var(--ink-muted)",
                      fontSize: 13,
                    }}
                  >
                    {fmtTime(item.published_at ?? item.seen_at)}
                  </span>
                  <span style={{ flex: 1, minWidth: 0, fontSize: 13, color: "var(--ink)" }}>
                    {item.source_name}
                  </span>
                  <span
                    style={{
                      flex: "none",
                      fontWeight: 400,
                      fontSize: 13,
                      color: kind === "Outlet" ? "var(--conf-widely-bg)" : "var(--ink-muted)",
                    }}
                  >
                    {kind}
                  </span>
                </li>
              );
            })}
          </ol>
        )}
        {!loading && !sortedItems && (
          <p style={{ margin: 0, fontSize: 13, color: "var(--ink-muted)" }}>
            Select to load sources
          </p>
        )}
      </div>

      {/* Extra detail — kept even though design omits them */}
      {keyQuote && (
        <div>
          <h3 style={{ margin: "0 0 6px", fontSize: 14, fontWeight: 600, color: "var(--ink)" }}>
            Key quote
          </h3>
          <p style={{ margin: 0, fontSize: 13, lineHeight: "18px", color: "var(--ink-muted)", fontStyle: "italic" }}>
            "{keyQuote}"
          </p>
        </div>
      )}

      {story.entities.length > 0 && (
        <div>
          <h3 style={{ margin: "0 0 6px", fontSize: 14, fontWeight: 600, color: "var(--ink)" }}>
            Entities
          </h3>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {story.entities.map((e) => (
              <span
                key={e.name}
                style={{
                  padding: "2px 8px",
                  borderRadius: "var(--r-pill)",
                  background: "var(--plane-raised)",
                  color: "var(--ink-muted)",
                  fontSize: 12,
                }}
              >
                {e.name}
              </span>
            ))}
          </div>
        </div>
      )}

      {story.tags.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {story.tags.map((t) => (
            <span
              key={t}
              style={{
                padding: "2px 8px",
                borderRadius: "var(--r-pill)",
                background: "var(--plane-raised)",
                color: "var(--ink-muted)",
                fontSize: 12,
              }}
            >
              {t}
            </span>
          ))}
        </div>
      )}

      {story.is_embargo_release && (
        <p style={{ margin: 0, fontSize: 12, color: "var(--ink-muted)" }}>
          Coordinated release detected
        </p>
      )}
    </div>
  );
}

// ── Main page ─────────────────────────────────────────────────────

export default function LiveFeedPage() {
  interface SilenceBanner {
    id: string;
    watchlist_id: number;
    watchlist_name: string;
    avg_daily: number;
  }
  interface TrendBanner {
    id: string;
    entity_name: string;
    entity_type: string;
    story_count: number;
    story_ids: number[];
  }

  // Core data
  const [stories, setStories] = useState<StoryResponse[]>([]);
  const [watchlistEntries, setWatchlistEntries] = useState<WatchlistEntry[]>([]);
  const [watchlistNames, setWatchlistNames] = useState<Record<number, string>>({});
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [silenceAlerts, setSilenceAlerts] = useState<SilenceBanner[]>([]);
  const [trendAlerts, setTrendAlerts] = useState<TrendBanner[]>([]);
  const [temperatureMap, setTemperatureMap] = useState<Record<number, WatchlistTemperature>>({});

  // Selection + side panel
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<StoryWithItems | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [phonePanelOpen, setPhonePanelOpen] = useState(false);

  // Filters
  const [filterStrength, setFilterStrength] = useState<"all" | "multi">("all");
  const [filterWatchlistId, setFilterWatchlistId] = useState(() =>
    typeof window !== "undefined" ? (localStorage.getItem("sw_filter_watchlist") ?? "") : ""
  );
  const [feedMode, setFeedMode] = useState<"news" | "social">(() =>
    typeof window !== "undefined"
      ? ((localStorage.getItem("sw_feed_mode") ?? "news") as "news" | "social")
      : "news"
  );
  const [filterConfidence, setFilterConfidence] = useState(() =>
    typeof window !== "undefined" ? (localStorage.getItem("sw_filter_confidence") ?? "") : ""
  );
  const [sort, setSort] = useState<"sources" | "updated">("sources");

  // Export modal
  const [showExportModal, setShowExportModal] = useState(false);
  const [exportWatchlistId, setExportWatchlistId] = useState("");
  const [exportFromDate, setExportFromDate] = useState("");
  const [exportToDate, setExportToDate] = useState("");

  // Notifications
  const [notifyLevel, setNotifyLevelState] = useState<NotifyLevel>("off");
  const [notifyPermission, setNotifyPermission] = useState<
    NotificationPermission | "unsupported"
  >("unsupported");
  const notifyLevelRef = useRef<NotifyLevel>("off");
  const notifiedRef = useRef<Set<number>>(new Set());
  const initialLoadedRef = useRef(false);
  const watchlistNamesRef = useRef<Record<number, string>>({});
  const cursorRef = useRef<string | null>(null);
  const filterRef = useRef({ confidence: "", watchlistId: "" });
  const feedModeRef = useRef<"news" | "social">(feedMode);

  // ── Computed display list ────────────────────────────────────────
  const displayedStories = stories
    .filter((s) => filterStrength === "all" || s.source_count >= 2)
    .sort((a, b) => {
      if (sort === "updated") {
        return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
      }
      return b.source_count - a.source_count ||
        new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
    });

  const selectedStory =
    displayedStories.find((s) => s.id === selectedId) ?? displayedStories[0] ?? null;

  const multiCount = stories.filter((s) => s.source_count >= 2).length;

  // ── Fetch detail when selection changes ──────────────────────────
  useEffect(() => {
    if (!selectedStory) return;
    if (selectedDetail?.id === selectedStory.id) return;
    setLoadingDetail(true);
    setSelectedDetail(null);
    api.stories.get(selectedStory.id).then((d) => {
      setSelectedDetail(d);
      setLoadingDetail(false);
    }).catch(() => setLoadingDetail(false));
  }, [selectedStory?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Notifications bootstrap ──────────────────────────────────────
  useEffect(() => {
    const perm = browserPermission();
    setNotifyPermission(perm);
    if (perm === "granted") {
      const saved = getSavedLevel();
      setNotifyLevelState(saved);
      notifyLevelRef.current = saved;
    } else if (perm === "default") {
      void requestPermission().then(() => setNotifyPermission(browserPermission()));
    }
  }, []);

  async function handleNotifyLevel(level: NotifyLevel) {
    if (level !== "off") {
      const granted = await requestPermission();
      setNotifyPermission(browserPermission());
      if (!granted) return;
    }
    saveLevel(level);
    setNotifyLevelState(level);
    notifyLevelRef.current = level;
  }

  useEffect(() => { feedModeRef.current = feedMode; }, [feedMode]);

  // ── Load stories ─────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    filterRef.current = { confidence: filterConfidence, watchlistId: filterWatchlistId };

    const params: Record<string, string> = {
      limit: String(PAGE_SIZE),
      story_type: feedMode,
    };
    if (filterConfidence) params.confidence = filterConfidence;
    if (filterWatchlistId) params.watchlist_id = filterWatchlistId;

    setError(null);
    api.stories
      .list(params)
      .then(({ stories: fetched }) => {
        if (cancelled) return;
        initialLoadedRef.current = true;
        setStories(fetched);
        setHasMore(fetched.length === PAGE_SIZE);
        cursorRef.current =
          fetched.length > 0 ? fetched[fetched.length - 1].updated_at : null;
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setError(String(e));
      });

    return () => { cancelled = true; };
  }, [filterConfidence, filterWatchlistId, feedMode]);

  // ── Watchlist + temperature ──────────────────────────────────────
  async function fetchTemperature() {
    try {
      const temps = await api.watchlist.temperature();
      const map: Record<number, WatchlistTemperature> = {};
      for (const t of temps) map[t.watchlist_id] = t;
      setTemperatureMap(map);
    } catch { /* non-critical */ }
  }

  useEffect(() => {
    api.watchlist.list().then((entries) => {
      setWatchlistEntries(entries as WatchlistEntry[]);
      const names = Object.fromEntries(
        (entries as WatchlistEntry[]).map((e) => [e.id, e.name])
      );
      setWatchlistNames(names);
      watchlistNamesRef.current = names;
    });
    void fetchTemperature();
  }, []);

  // ── SSE ──────────────────────────────────────────────────────────
  useEffect(() => {
    const es = new EventSource(api.streamUrl());
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);

    const handleStory = (story: StoryResponse) => {
      if (
        initialLoadedRef.current &&
        !notifiedRef.current.has(story.id) &&
        meetsThreshold(story.confidence, notifyLevelRef.current)
      ) {
        const name =
          story.matched_watchlist_ids.length > 0
            ? (watchlistNamesRef.current[story.matched_watchlist_ids[0]] ?? "Signal Watcher")
            : "Signal Watcher";
        sendNotification(name, story.headline);
        notifiedRef.current.add(story.id);
      }

      const { confidence, watchlistId } = filterRef.current;
      if (story.story_type !== feedModeRef.current) return;
      if (confidence && story.confidence !== confidence) return;
      if (watchlistId && !story.matched_watchlist_ids.includes(Number(watchlistId))) return;

      setStories((prev) =>
        prev.some((s) => s.id === story.id)
          ? prev.map((s) => (s.id === story.id ? story : s))
          : [story, ...prev]
      );
      // Refresh selected detail if the updated story is selected
      setSelectedDetail((prev) => (prev?.id === story.id ? null : prev));
    };

    es.addEventListener("story_created", (e: MessageEvent) => {
      handleStory(JSON.parse(e.data as string));
      void fetchTemperature();
    });
    es.addEventListener("story_updated", (e: MessageEvent) => {
      handleStory(JSON.parse(e.data as string));
      void fetchTemperature();
    });
    es.addEventListener("silence_alert", (e: MessageEvent) => {
      const data = JSON.parse(e.data as string) as {
        watchlist_id: number;
        watchlist_name: string;
        avg_daily: number;
      };
      const alertId = `${data.watchlist_id}-${Date.now()}`;
      setSilenceAlerts((prev) => [...prev, { ...data, id: alertId }]);
      setTimeout(() => {
        setSilenceAlerts((prev) => prev.filter((a) => a.id !== alertId));
      }, 30_000);
    });
    es.addEventListener("trend_alert", (e: MessageEvent) => {
      const data = JSON.parse(e.data as string) as {
        entity_name: string;
        entity_type: string;
        story_count: number;
        story_ids: number[];
      };
      const alertId = `${data.entity_type}:${data.entity_name}-${Date.now()}`;
      setTrendAlerts((prev) => [...prev, { ...data, id: alertId }]);
    });

    return () => es.close();
  }, []);

  // ── Load more ────────────────────────────────────────────────────
  async function handleLoadMore() {
    if (!cursorRef.current || loadingMore) return;
    setLoadingMore(true);
    const params: Record<string, string> = {
      limit: String(PAGE_SIZE),
      until: cursorRef.current,
      story_type: feedMode,
    };
    if (filterConfidence) params.confidence = filterConfidence;
    if (filterWatchlistId) params.watchlist_id = filterWatchlistId;
    try {
      const { stories: older } = await api.stories.list(params);
      const existing = new Set(stories.map((s) => s.id));
      const fresh = older.filter((s) => !existing.has(s.id));
      setStories((prev) => [...prev, ...fresh]);
      setHasMore(older.length === PAGE_SIZE);
      if (older.length > 0) cursorRef.current = older[older.length - 1].updated_at;
    } catch (e) {
      setError(String(e));
    } finally {
      setLoadingMore(false);
    }
  }

  function selectStory(id: number) {
    setSelectedId(id);
    setPhonePanelOpen(true);
  }

  // ── Render ───────────────────────────────────────────────────────

  const panelStory = selectedStory;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>

      {/* ── Title ───────────────────────────────────────────────── */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "flex-end",
          justifyContent: "space-between",
          gap: 16,
        }}
      >
        <div style={{ flex: "1 1 340px" }}>
          <h1
            style={{
              margin: 0,
              fontSize: 28,
              lineHeight: "34px",
              fontWeight: 600,
              letterSpacing: "-0.02em",
              color: "var(--ink)",
            }}
          >
            {multiCount === 1
              ? "1 story has a second outlet"
              : `${multiCount} stories have a second outlet`}
          </h1>
          <p
            style={{
              margin: "4px 0 0",
              fontSize: 15,
              lineHeight: "22px",
              fontWeight: 400,
              color: "var(--ink-muted)",
            }}
          >
            {displayedStories.length === stories.length
              ? `${stories.length} news stories`
              : `The ${displayedStories.length} strongest of ${stories.length} news stories`}
            {". Reposts and aggregators don't count as outlets."}
          </p>
        </div>

        {/* Filters */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
          {/* Corroboration */}
          <div
            className="glass"
            role="group"
            aria-label="Corroboration"
            style={{ display: "flex", gap: 4, padding: 4, borderRadius: "var(--r-pill)" }}
          >
            {(["all", "multi"] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={filterStrength === v}
                onClick={() => setFilterStrength(v)}
                style={{
                  height: 40,
                  padding: "0 16px",
                  border: 0,
                  borderRadius: "var(--r-pill)",
                  background: filterStrength === v ? "var(--glass-selected)" : "transparent",
                  color: "var(--ink)",
                  fontWeight: 500,
                }}
              >
                {v === "all" ? "All news" : "2+ outlets"}
              </button>
            ))}
          </div>

          {/* Topic chips */}
          {watchlistEntries.length > 0 && (
            <div
              className="glass"
              role="group"
              aria-label="Watchlist topic"
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 4,
                padding: 4,
                borderRadius: "var(--r-panel)",
              }}
            >
              <button
                type="button"
                aria-pressed={filterWatchlistId === ""}
                onClick={() => {
                  setFilterWatchlistId("");
                  localStorage.removeItem("sw_filter_watchlist");
                }}
                style={{
                  height: 40,
                  padding: "0 16px",
                  border: 0,
                  borderRadius: "var(--r-pill)",
                  background: filterWatchlistId === "" ? "var(--glass-selected)" : "transparent",
                  color: "var(--ink)",
                  fontWeight: 500,
                }}
              >
                All topics
              </button>
              {watchlistEntries.map((e) => {
                const temp = temperatureMap[e.id];
                const active = filterWatchlistId === String(e.id);
                return (
                  <button
                    key={e.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      const next = active ? "" : String(e.id);
                      setFilterWatchlistId(next);
                      localStorage.setItem("sw_filter_watchlist", next);
                    }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      height: 40,
                      padding: "0 16px",
                      border: 0,
                      borderRadius: "var(--r-pill)",
                      background: active ? "var(--glass-selected)" : "transparent",
                      color: "var(--ink)",
                      fontWeight: 500,
                    }}
                  >
                    {temp?.ratio > 2 && (
                      <span
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: "50%",
                          background: "var(--danger-fill)",
                          flexShrink: 0,
                        }}
                        title="Hot topic"
                      />
                    )}
                    {temp?.ratio < 0.3 && (
                      <span
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: "50%",
                          background: "var(--accent-ink)",
                          flexShrink: 0,
                        }}
                        title="Cold topic"
                      />
                    )}
                    {e.name}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* ── Toolbar (kept features not in design) ───────────────── */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 12,
          fontSize: 13,
          color: "var(--ink-muted)",
        }}
      >
        {/* Live indicator (phone) */}
        <span
          style={{ display: "flex", alignItems: "center", gap: 6 }}
          className="md:hidden"
        >
          <span
            style={{
              width: 7,
              height: 7,
              borderRadius: "50%",
              background: connected ? "var(--conf-widely-bg)" : "var(--border)",
            }}
          />
          {connected ? "Live" : "Disconnected"}
        </span>

        {/* News / Social toggle */}
        <div
          style={{
            display: "flex",
            gap: 2,
            padding: 2,
            borderRadius: "var(--r-field)",
            background: "var(--plane)",
          }}
        >
          {(["news", "social"] as const).map((mode) => (
            <button
              key={mode}
              onClick={() => {
                setFeedMode(mode);
                localStorage.setItem("sw_feed_mode", mode);
              }}
              style={{
                padding: "4px 10px",
                border: 0,
                borderRadius: 8,
                background: feedMode === mode ? "var(--plane-raised)" : "transparent",
                color: feedMode === mode ? "var(--ink)" : "var(--ink-muted)",
                fontWeight: 500,
                fontSize: 13,
              }}
            >
              {mode === "news" ? "News" : "Social"}
            </button>
          ))}
        </div>

        {/* Confidence filter */}
        <select
          value={filterConfidence}
          onChange={(e) => {
            setFilterConfidence(e.target.value);
            localStorage.setItem("sw_filter_confidence", e.target.value);
          }}
          style={{
            padding: "4px 8px",
            borderRadius: "var(--r-field)",
            background: "var(--plane)",
            border: "none",
            color: "var(--ink-muted)",
            fontSize: 13,
          }}
        >
          <option value="">All confidence</option>
          <option value="unconfirmed">Unconfirmed</option>
          <option value="multiple">Multiple</option>
          <option value="widely_reported">Widely reported</option>
        </select>

        {/* Alert threshold */}
        {notifyPermission !== "unsupported" && notifyPermission !== "denied" && (
          <select
            value={notifyLevel}
            onChange={(e) => void handleNotifyLevel(e.target.value as NotifyLevel)}
            style={{
              padding: "4px 8px",
              borderRadius: "var(--r-field)",
              background: "var(--plane)",
              border: "none",
              color: "var(--ink-muted)",
              fontSize: 13,
            }}
          >
            <option value="off">Alerts off</option>
            <option value="multiple">Alert: 2+ sources</option>
            <option value="widely_reported">Alert: 3+ sources</option>
          </select>
        )}
        {notifyPermission === "denied" && (
          <span style={{ color: "var(--ink-muted)", fontSize: 12 }}>
            Alerts blocked — allow in browser settings
          </span>
        )}

        {/* Export */}
        <button
          onClick={() => setShowExportModal(true)}
          style={{
            padding: "4px 10px",
            border: "1px solid var(--line)",
            borderRadius: "var(--r-field)",
            background: "transparent",
            color: "var(--ink-muted)",
            fontSize: 13,
          }}
        >
          Export CSV
        </button>
      </div>

      {/* ── Banners ──────────────────────────────────────────────── */}
      {trendAlerts.map((alert) => (
        <div
          key={alert.id}
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "10px 16px",
            borderRadius: "var(--r-plane)",
            background: "var(--plane)",
            border: "1px solid var(--accent)",
            fontSize: 14,
            color: "var(--accent-ink)",
          }}
        >
          <span>
            Trending: <strong style={{ color: "var(--ink)" }}>{alert.entity_name}</strong>
            {" "}mentioned in {alert.story_count} stories in the last 2 hours
          </span>
          <button
            onClick={() => setTrendAlerts((prev) => prev.filter((a) => a.id !== alert.id))}
            style={{
              marginLeft: 16,
              border: 0,
              background: "transparent",
              color: "var(--ink-muted)",
              fontSize: 18,
              lineHeight: 1,
            }}
          >
            ×
          </button>
        </div>
      ))}

      {silenceAlerts.map((alert) => (
        <div
          key={alert.id}
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "10px 16px",
            borderRadius: "var(--r-plane)",
            background: "var(--plane)",
            border: "1px solid var(--border)",
            fontSize: 14,
            color: "var(--ink-muted)",
          }}
        >
          <span>
            No new stories for{" "}
            <strong style={{ color: "var(--ink)" }}>{alert.watchlist_name}</strong>
            {" "}— usually sees ~{Math.round(alert.avg_daily)}/day
          </span>
          <button
            onClick={() => setSilenceAlerts((prev) => prev.filter((a) => a.id !== alert.id))}
            style={{
              marginLeft: 16,
              border: 0,
              background: "transparent",
              color: "var(--ink-muted)",
              fontSize: 18,
              lineHeight: 1,
            }}
          >
            ×
          </button>
        </div>
      ))}

      {error && (
        <div
          style={{
            padding: "10px 16px",
            borderRadius: "var(--r-plane)",
            background: "var(--plane)",
            border: "1px solid var(--danger-fill)",
            fontSize: 14,
            color: "var(--danger-text)",
          }}
        >
          Could not load data: {error}. Is the backend running at http://127.0.0.1:8000?
        </div>
      )}

      {/* ── Empty state ──────────────────────────────────────────── */}
      {displayedStories.length === 0 && !error && initialLoadedRef.current && (
        <p style={{ fontSize: 15, color: "var(--ink-muted)", margin: 0 }}>
          {feedMode === "social"
            ? "No social signals yet — Bluesky posts matching your watchlist will appear here."
            : "No stories yet. Start the backend and wait for items, or run make demo to inject fixtures."}
        </p>
      )}

      {/* ── Desktop: table + side panel ─────────────────────────── */}
      {feedMode === "news" && displayedStories.length > 0 && (
        <div
          className="hidden md:flex"
          style={{ flexWrap: "wrap", alignItems: "flex-start", gap: 16 }}
        >
          {/* Table */}
          <section
            aria-label="Stories"
            style={{
              flex: "999 1 640px",
              minWidth: 0,
              overflowX: "auto",
              borderRadius: "var(--r-plane)",
              background: "var(--plane)",
              boxShadow: "0 1px 2px #00000066, 0 10px 30px -12px #00000080",
            }}
          >
            <table className="feed-table">
              <thead>
                <tr>
                  <th
                    scope="col"
                    style={{
                      width: "15%",
                      padding: "9px 12px",
                      background: "var(--plane-raised)",
                      fontWeight: 500,
                      color: "var(--ink-muted)",
                      textAlign: "left",
                    }}
                  >
                    Confidence
                  </th>
                  <th
                    scope="col"
                    style={{
                      width: "49%",
                      padding: "9px 12px",
                      background: "var(--plane-raised)",
                      fontWeight: 500,
                      color: "var(--ink-muted)",
                      textAlign: "left",
                    }}
                  >
                    Story
                  </th>
                  <th
                    scope="col"
                    aria-sort={sort === "sources" ? "descending" : "none"}
                    style={{
                      width: "10%",
                      padding: "3px 12px",
                      background: "var(--plane-raised)",
                      fontWeight: 500,
                      textAlign: "left",
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => setSort("sources")}
                      style={{
                        height: 32,
                        padding: 0,
                        border: 0,
                        background: "transparent",
                        color: sort === "sources" ? "var(--accent-ink)" : "var(--ink-muted)",
                        fontWeight: 500,
                        fontSize: 14,
                      }}
                    >
                      Sources {sort === "sources" ? "↓" : ""}
                    </button>
                  </th>
                  <th
                    scope="col"
                    style={{
                      width: "15%",
                      padding: "9px 12px",
                      background: "var(--plane-raised)",
                      fontWeight: 500,
                      color: "var(--ink-muted)",
                      textAlign: "left",
                    }}
                  >
                    Topic
                  </th>
                  <th
                    scope="col"
                    aria-sort={sort === "updated" ? "descending" : "none"}
                    style={{
                      width: "11%",
                      padding: "3px 12px",
                      background: "var(--plane-raised)",
                      fontWeight: 500,
                      textAlign: "left",
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => setSort("updated")}
                      style={{
                        height: 32,
                        padding: 0,
                        border: 0,
                        background: "transparent",
                        color: sort === "updated" ? "var(--accent-ink)" : "var(--ink-muted)",
                        fontWeight: 500,
                        fontSize: 14,
                      }}
                    >
                      Updated {sort === "updated" ? "↓" : ""}
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody>
                {displayedStories.map((story) => {
                  const isSelected = story.id === (selectedStory?.id ?? null);
                  const rowBg = isSelected ? "var(--plane-raised)" : "var(--plane)";
                  const confStyle = confidenceStyle(story.confidence);
                  const topic =
                    story.matched_watchlist_ids.length > 0
                      ? (watchlistNames[story.matched_watchlist_ids[0]] ?? "")
                      : "";

                  return (
                    <tr key={story.id}>
                      {/* Confidence */}
                      <td
                        style={{
                          padding: "9px 12px",
                          borderBottom: "1px solid var(--line)",
                          background: confStyle.background || rowBg,
                          color: confStyle.color,
                          fontWeight: 500,
                          whiteSpace: "nowrap",
                        }}
                      >
                        {confidenceLabel(story.confidence)}
                      </td>

                      {/* Headline + subline */}
                      <th
                        scope="row"
                        style={{
                          padding: "7px 12px",
                          borderBottom: "1px solid var(--line)",
                          background: rowBg,
                          fontWeight: 400,
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => selectStory(story.id)}
                          aria-pressed={isSelected}
                          style={{
                            display: "block",
                            width: "100%",
                            minHeight: 24,
                            padding: 0,
                            border: 0,
                            background: "transparent",
                            color: "var(--ink)",
                            textAlign: "left",
                            fontWeight: 500,
                            fontSize: 14,
                            cursor: "pointer",
                          }}
                        >
                          {story.headline}
                        </button>
                        <span
                          style={{
                            display: "block",
                            marginTop: 2,
                            fontSize: 12,
                            lineHeight: "16px",
                            color: "var(--ink-muted)",
                          }}
                        >
                          {fmtAgo(story.updated_at)}
                        </span>
                      </th>

                      {/* Source count */}
                      <td
                        style={{
                          padding: "9px 12px",
                          borderBottom: "1px solid var(--line)",
                          background: rowBg,
                          fontSize: 17,
                          fontWeight: 600,
                          color: "var(--ink)",
                        }}
                      >
                        {story.source_count}
                      </td>

                      {/* Topic */}
                      <td
                        style={{
                          padding: "9px 12px",
                          borderBottom: "1px solid var(--line)",
                          background: rowBg,
                          fontWeight: 400,
                          color: "var(--ink-muted)",
                          fontSize: 13,
                        }}
                      >
                        {topic}
                      </td>

                      {/* Updated */}
                      <td
                        style={{
                          padding: "9px 12px",
                          borderBottom: "1px solid var(--line)",
                          background: rowBg,
                          fontWeight: 400,
                          color: "var(--ink-muted)",
                          fontSize: 13,
                          whiteSpace: "nowrap",
                        }}
                      >
                        {fmtTime(story.updated_at)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {/* Load more */}
            {hasMore && (
              <div style={{ padding: "16px 12px" }}>
                <button
                  onClick={handleLoadMore}
                  disabled={loadingMore}
                  style={{
                    padding: "8px 20px",
                    border: "1px solid var(--line)",
                    borderRadius: "var(--r-pill)",
                    background: "transparent",
                    color: "var(--ink-muted)",
                    fontSize: 13,
                    opacity: loadingMore ? 0.5 : 1,
                  }}
                >
                  {loadingMore ? "Loading…" : "Load more"}
                </button>
              </div>
            )}
          </section>

          {/* Side panel */}
          {panelStory && (
            <aside
              aria-label="Selected story"
              style={{ flex: "1 1 340px", minWidth: 0 }}
            >
              <Panel
                story={panelStory}
                detail={selectedDetail}
                loading={loadingDetail}
                watchlistNames={watchlistNames}
              />
            </aside>
          )}
        </div>
      )}

      {/* ── Phone: card list ─────────────────────────────────────── */}
      {feedMode === "news" && displayedStories.length > 0 && (
        <div className="md:hidden">
          <ul
            style={{
              margin: 0,
              padding: 0,
              listStyle: "none",
              overflow: "hidden",
              borderRadius: "var(--r-plane)",
              background: "var(--plane)",
              boxShadow: "0 1px 2px #00000066, 0 10px 30px -12px #00000080",
            }}
          >
            {displayedStories.map((story) => {
              const confStyle = confidenceStyle(story.confidence);
              const topic =
                story.matched_watchlist_ids.length > 0
                  ? (watchlistNames[story.matched_watchlist_ids[0]] ?? "")
                  : "";

              return (
                <li
                  key={story.id}
                  style={{ display: "flex", borderBottom: "1px solid var(--line)" }}
                >
                  {/* Count badge */}
                  <span
                    style={{
                      flexShrink: 0,
                      width: 52,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      background: confStyle.background || "transparent",
                      color: confStyle.background ? confStyle.color : "var(--ink-muted)",
                      fontSize: 17,
                      fontWeight: 600,
                      ...(story.confidence === "unconfirmed"
                        ? { borderRight: "1px solid var(--line)", boxSizing: "border-box" }
                        : {}),
                    }}
                  >
                    {story.source_count}
                  </span>

                  {/* Text */}
                  <button
                    type="button"
                    onClick={() => selectStory(story.id)}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      padding: 12,
                      border: 0,
                      background: "transparent",
                      textAlign: "left",
                      cursor: "pointer",
                    }}
                  >
                    <span
                      style={{
                        display: "block",
                        color: "var(--ink)",
                        fontWeight: 500,
                        fontSize: 14,
                        lineHeight: "20px",
                      }}
                    >
                      {story.headline}
                    </span>
                    <span
                      style={{
                        display: "block",
                        marginTop: 4,
                        fontSize: 12,
                        lineHeight: "16px",
                        color: "var(--ink-muted)",
                      }}
                    >
                      {[confidenceLabel(story.confidence), topic, fmtTime(story.updated_at)]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>

          {hasMore && (
            <div style={{ marginTop: 12, textAlign: "center" }}>
              <button
                onClick={handleLoadMore}
                disabled={loadingMore}
                style={{
                  padding: "8px 20px",
                  border: "1px solid var(--line)",
                  borderRadius: "var(--r-pill)",
                  background: "transparent",
                  color: "var(--ink-muted)",
                  fontSize: 13,
                }}
              >
                {loadingMore ? "Loading…" : "Load more"}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Social feed */}
      {feedMode === "social" && displayedStories.length > 0 && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 6,
            overflow: "hidden",
            borderRadius: "var(--r-plane)",
          }}
        >
          {displayedStories.map((story) => (
            <div
              key={story.id}
              style={{
                padding: "10px 14px",
                borderRadius: "var(--r-plane)",
                background: "var(--plane)",
              }}
            >
              <p style={{ margin: 0, fontSize: 14, color: "var(--ink)" }}>{story.headline}</p>
              <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--ink-muted)" }}>
                {story.source_count} post{story.source_count !== 1 ? "s" : ""} · no news corroboration · {fmtAgo(story.updated_at)}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* ── Phone panel overlay ───────────────────────────────── */}
      {phonePanelOpen && panelStory && (
        <div
          className="fixed inset-0 z-50 overflow-y-auto md:hidden"
          style={{ background: "var(--contour-bg)", padding: 16, paddingBottom: 100 }}
        >
          <Panel
            story={panelStory}
            detail={selectedDetail}
            loading={loadingDetail}
            watchlistNames={watchlistNames}
            onClose={() => setPhonePanelOpen(false)}
          />
        </div>
      )}

      {/* ── Export modal ──────────────────────────────────────── */}
      {showExportModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center"
          style={{ background: "rgba(0,0,0,0.6)" }}
        >
          <div
            style={{
              width: 320,
              padding: 20,
              borderRadius: "var(--r-panel)",
              background: "var(--plane)",
              boxShadow: "0 4px 24px #00000080",
            }}
          >
            <h2
              style={{
                margin: "0 0 16px",
                fontSize: 15,
                fontWeight: 600,
                color: "var(--ink)",
              }}
            >
              Export stories to CSV
            </h2>

            <label style={{ display: "block", marginBottom: 10 }}>
              <span style={{ display: "block", marginBottom: 4, fontSize: 12, color: "var(--ink-muted)" }}>
                Watchlist topic
              </span>
              <select
                value={exportWatchlistId}
                onChange={(e) => setExportWatchlistId(e.target.value)}
                className="field"
              >
                <option value="">All topics</option>
                {watchlistEntries.map((e) => (
                  <option key={e.id} value={String(e.id)}>{e.name}</option>
                ))}
              </select>
            </label>

            <label style={{ display: "block", marginBottom: 10 }}>
              <span style={{ display: "block", marginBottom: 4, fontSize: 12, color: "var(--ink-muted)" }}>
                From date
              </span>
              <input
                type="date"
                value={exportFromDate}
                onChange={(e) => setExportFromDate(e.target.value)}
                className="field"
              />
            </label>

            <label style={{ display: "block", marginBottom: 20 }}>
              <span style={{ display: "block", marginBottom: 4, fontSize: 12, color: "var(--ink-muted)" }}>
                To date
              </span>
              <input
                type="date"
                value={exportToDate}
                onChange={(e) => setExportToDate(e.target.value)}
                className="field"
              />
            </label>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button
                onClick={() => setShowExportModal(false)}
                className="btn-ghost"
                style={{ height: 36, padding: "0 14px", fontSize: 13 }}
              >
                Cancel
              </button>
              <a
                href={api.stories.exportUrl({
                  ...(exportWatchlistId ? { watchlist_id: exportWatchlistId } : {}),
                  ...(exportFromDate ? { from_date: exportFromDate } : {}),
                  ...(exportToDate ? { to_date: exportToDate } : {}),
                })}
                download="signal-watcher-export.csv"
                onClick={() => setShowExportModal(false)}
                className="btn-accent"
                style={{ height: 36, padding: "0 14px", fontSize: 13 }}
              >
                Download
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
