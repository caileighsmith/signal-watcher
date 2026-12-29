"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

import type {
  ItemResponse,
  SourceProfile,
  StoryCardData,
  StoryResponse,
  StoryWithItems,
  WatchlistEntry,
  WatchlistTemperature,
} from "@/lib/types";
import { api } from "@/lib/api";
import { useAI } from "@/lib/ai-context";
import { countryFlag, ExportCardModal } from "@/components/StoryCard";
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
const TOPIC_COLORS = ["#6aa5ff", "#f0b34a", "#4cc3d0", "#ec7fb0", "#4fbf8b", "#b79bff"];
const CONF_NAMES: Record<string, string> = {
  widely_reported: "Widely reported",
  multiple: "Multiple sources",
  unconfirmed: "Unconfirmed",
};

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

function quietForHours(iso: string): string {
  const h = Math.floor((Date.now() - new Date(iso).getTime()) / 3_600_000);
  return `quiet for ${h}h`;
}

function ConfBars({ conf }: { conf: string }) {
  const cls =
    conf === "widely_reported" ? "bars b3" : conf === "multiple" ? "bars b2" : "bars b1";
  return (
    <svg
      className={cls}
      viewBox="0 0 14 14"
      aria-hidden="true"
      style={{ marginTop: 3, flexShrink: 0 }}
    >
      <rect x="1" y="8" width="3" height="5" rx="1" />
      <rect x="5.5" y="5" width="3" height="8" rx="1" />
      <rect x="10" y="1" width="3" height="12" rx="1" />
    </svg>
  );
}

export default function LiveFeedPage() {
  const searchParams = useSearchParams();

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

  const { aiEnabled } = useAI();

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
  const [filterWatchlistId, setFilterWatchlistId] = useState(() =>
    typeof window !== "undefined" ? (localStorage.getItem("sw_filter_watchlist") ?? "") : ""
  );
  const [feedMode, setFeedMode] = useState<"news" | "social">(() =>
    typeof window !== "undefined"
      ? ((localStorage.getItem("sw_feed_mode") ?? "news") as "news" | "social")
      : "news"
  );

  // New design state
  const [filterConf, setFilterConf] = useState(0); // 0=all, 1=unconf, 2=multi, 3=widely
  const [notifyOpen, setNotifyOpen] = useState(false);
  const [localTags, setLocalTags] = useState<Record<number, string[]>>({});
  const [draftTag, setDraftTag] = useState("");

  // Cold cases
  const [coldStories, setColdStories] = useState<StoryResponse[]>([]);
  const [coldOpen, setColdOpen] = useState(() =>
    typeof window !== "undefined"
      ? localStorage.getItem("sw_cold_open") === "true"
      : false
  );

  // Story DNA card
  const [cardData, setCardData] = useState<StoryCardData | null>(null);
  const [cardOpen, setCardOpen] = useState(false);
  const [cardLoading, setCardLoading] = useState(false);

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
    .filter((s) => {
      if (filterConf === 1 && s.confidence !== "unconfirmed") return false;
      if (filterConf === 2 && s.confidence !== "multiple") return false;
      if (filterConf === 3 && s.confidence !== "widely_reported") return false;
      return true;
    })
    .sort(
      (a, b) =>
        b.source_count - a.source_count ||
        new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
    );

  const selectedStory =
    displayedStories.find((s) => s.id === selectedId) ?? displayedStories[0] ?? null;

  const panelStory = selectedStory;

  // ── Fetch detail when selection changes ──────────────────────────
  useEffect(() => {
    if (!selectedStory) return;
    if (selectedDetail?.id === selectedStory.id) return;
    setLoadingDetail(true);
    setSelectedDetail(null);
    api.stories
      .get(selectedStory.id)
      .then((d) => {
        setSelectedDetail(d);
        setLoadingDetail(false);
      })
      .catch(() => setLoadingDetail(false));
  }, [selectedStory?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Handle ?story= deep-link (from chat source citations) ───────
  useEffect(() => {
    const rawId = searchParams.get("story");
    if (!rawId) return;
    const id = parseInt(rawId, 10);
    if (isNaN(id)) return;
    setSelectedId(id);
    // If the story isn't already in the list, fetch it and inject it so the panel renders
    setStories((prev) => {
      if (prev.some((s) => s.id === id)) return prev;
      api.stories.get(id)
        .then((d) => setStories((p) => p.some((s) => s.id === id) ? p : [d, ...p]))
        .catch(() => {});
      return prev;
    });
  }, [searchParams]);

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
    setNotifyOpen(false);
  }

  useEffect(() => {
    feedModeRef.current = feedMode;
  }, [feedMode]);

  // ── Load stories ─────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    filterRef.current = { confidence: "", watchlistId: filterWatchlistId };

    const params: Record<string, string> = {
      limit: String(PAGE_SIZE),
      story_type: feedMode,
    };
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

    return () => {
      cancelled = true;
    };
  }, [filterWatchlistId, feedMode]);

  // ── Watchlist + temperature ──────────────────────────────────────
  async function fetchTemperature() {
    try {
      const temps = await api.watchlist.temperature();
      const map: Record<number, WatchlistTemperature> = {};
      for (const t of temps) map[t.watchlist_id] = t;
      setTemperatureMap(map);
    } catch {
      /* non-critical */
    }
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

  useEffect(() => {
    api.stories.cold().then(setColdStories).catch(() => {});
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

      const { watchlistId } = filterRef.current;
      if (story.story_type !== feedModeRef.current) return;
      if (watchlistId && !story.matched_watchlist_ids.includes(Number(watchlistId))) return;

      setStories((prev) =>
        prev.some((s) => s.id === story.id)
          ? prev.map((s) => (s.id === story.id ? story : s))
          : [story, ...prev]
      );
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
    setCardData(null);
    setCardOpen(false);
  }

  async function openCard() {
    if (!panelStory) return;
    setCardLoading(true);
    try {
      const data = cardData ?? await api.stories.card(panelStory.id);
      setCardData(data);
      setCardOpen(true);
    } finally {
      setCardLoading(false);
    }
  }

  // ── Grouped stories ──────────────────────────────────────────────
  const grouped = (["widely_reported", "multiple", "unconfirmed"] as const)
    .map((c) => ({
      conf: c,
      rows: displayedStories.filter((s) => s.confidence === c),
    }))
    .filter((g) => g.rows.length > 0);

  // ── Panel helpers ────────────────────────────────────────────────
  const panelTopic =
    panelStory && panelStory.matched_watchlist_ids.length > 0
      ? (watchlistNames[panelStory.matched_watchlist_ids[0]] ?? "")
      : "";

  const sortedItems = selectedDetail
    ? [...selectedDetail.items].sort((a, b) => {
        const ta = a.published_at ?? a.seen_at;
        const tb = b.published_at ?? b.seen_at;
        return ta.localeCompare(tb);
      })
    : null;

  // ── Render ───────────────────────────────────────────────────────
  return (
    <>
      {/* Bar */}
      <div className="bar">
        <h1>Feed</h1>
        <div className="seg">
          {(["news", "social"] as const).map((mode) => (
            <button
              key={mode}
              className={feedMode === mode ? "on" : ""}
              onClick={() => {
                setFeedMode(mode);
                localStorage.setItem("sw_feed_mode", mode);
              }}
            >
              {mode === "news" ? "News" : "Social"}
            </button>
          ))}
        </div>
        <span
          style={{
            display: "flex",
            alignItems: "center",
            gap: 5,
            fontSize: 12,
            color: connected ? "#4fbf8b" : "#8b8f97",
          }}
        >
          <span
            style={{
              width: 6,
              height: 6,
              borderRadius: "50%",
              background: connected ? "#4fbf8b" : "#8b8f97",
            }}
          />
          {connected ? "Live" : "Off"}
        </span>
        <span className="sp" />
        {/* Notify button */}
        {notifyPermission !== "unsupported" && notifyPermission !== "denied" && (
          <div style={{ position: "relative" }}>
            <button className="b g" onClick={() => setNotifyOpen((o) => !o)}>
              <svg
                className="i"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M4 11V7a4 4 0 0 1 8 0v4l1 1.5H3zM6.5 14h3" />
              </svg>
              {notifyLevel === "off"
                ? "Notify"
                : notifyLevel === "multiple"
                ? "2+ sources"
                : "Widely reported"}
            </button>
            {notifyOpen && (
              <div className="pop" style={{ top: 38, right: 0, width: 220 }}>
                <p className="s f" style={{ padding: "4px 8px 6px" }}>
                  Notify me in this browser
                </p>
                {(["off", "multiple", "widely_reported"] as const).map((l) => (
                  <button
                    key={l}
                    style={{ display: "flex", width: "100%", padding: "7px 12px" }}
                    onClick={() => void handleNotifyLevel(l)}
                  >
                    <span style={{ flex: 1 }}>
                      {l === "off"
                        ? "Off"
                        : l === "multiple"
                        ? "Multiple sources"
                        : "Widely reported"}
                    </span>
                    {notifyLevel === l && (
                      <span style={{ color: "#ff8a5c" }}>✓</span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        <button className="b" onClick={() => setShowExportModal(true)}>
          Export
        </button>
      </div>

      {/* Banners */}
      {trendAlerts.map((alert) => (
        <div
          key={alert.id}
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "10px 16px",
            flexShrink: 0,
            background: "#141210",
            borderBottom: "1px solid #ff8a5c44",
            fontSize: 13,
            color: "#ffc2a8",
          }}
        >
          <span>
            Trending:{" "}
            <strong style={{ color: "#eeeff1" }}>{alert.entity_name}</strong> mentioned in{" "}
            {alert.story_count} stories in the last 2 hours
          </span>
          <button
            onClick={() => setTrendAlerts((prev) => prev.filter((a) => a.id !== alert.id))}
            style={{
              marginLeft: 16,
              border: 0,
              background: "transparent",
              color: "#8b8f97",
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
            flexShrink: 0,
            background: "#0f1011",
            borderBottom: "1px solid #1c1d20",
            fontSize: 13,
            color: "#8b8f97",
          }}
        >
          <span>
            No new stories for{" "}
            <strong style={{ color: "#eeeff1" }}>{alert.watchlist_name}</strong> — usually sees ~
            {Math.round(alert.avg_daily)}/day
          </span>
          <button
            onClick={() => setSilenceAlerts((prev) => prev.filter((a) => a.id !== alert.id))}
            style={{
              marginLeft: 16,
              border: 0,
              background: "transparent",
              color: "#8b8f97",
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
            flexShrink: 0,
            background: "#0f1011",
            borderBottom: "1px solid #c9344344",
            fontSize: 13,
            color: "#f17171",
          }}
        >
          Could not load data: {error}
        </div>
      )}

      {/* Three-column layout */}
      <div className="cols" style={{ flex: 1 }}>
        {/* Column 1: Story list */}
        <section
          aria-label="Stories"
          style={{
            width: 392,
            flexShrink: 0,
            borderRight: "1px solid #1c1d20",
            display: "flex",
            flexDirection: "column",
          }}
        >
          {/* Mini toolbar */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              padding: "10px 12px",
              flexShrink: 0,
              borderBottom: "1px solid #1c1d20",
            }}
          >
            <div className="seg">
              <button
                className={filterConf === 0 ? "on" : ""}
                onClick={() => setFilterConf(0)}
              >
                All
              </button>
              <button
                className={filterConf === 1 ? "on" : ""}
                onClick={() => setFilterConf(1)}
                aria-label="Unconfirmed"
              >
                <ConfBars conf="unconfirmed" />
              </button>
              <button
                className={filterConf === 2 ? "on" : ""}
                onClick={() => setFilterConf(2)}
                aria-label="Multiple sources"
              >
                <ConfBars conf="multiple" />
              </button>
              <button
                className={filterConf === 3 ? "on" : ""}
                onClick={() => setFilterConf(3)}
                aria-label="Widely reported"
              >
                <ConfBars conf="widely_reported" />
              </button>
            </div>
            <select
              className="b sp"
              style={{ maxWidth: 128, height: 28, padding: "0 8px" }}
              value={filterWatchlistId}
              onChange={(e) => {
                setFilterWatchlistId(e.target.value);
                localStorage.setItem("sw_filter_watchlist", e.target.value);
              }}
            >
              <option value="">All topics</option>
              {watchlistEntries.map((e) => {
                const temp = temperatureMap[e.id];
                const prefix = temp
                  ? temp.ratio > 2 ? "🔴 "
                  : temp.ratio < 0.3 ? "🔵 "
                  : ""
                  : "";
                return (
                  <option key={e.id} value={String(e.id)}>
                    {prefix}{e.name}
                  </option>
                );
              })}
            </select>
          </div>

          {/* Story rows */}
          <div className="scroll" style={{ flex: 1, padding: "0 6px 8px" }}>
            {feedMode === "news" && (
              <>
                {displayedStories.length === 0 && initialLoadedRef.current && (
                  <p className="m" style={{ padding: "32px 12px" }}>
                    No stories match.{" "}
                    {filterConf !== 0 || filterWatchlistId ? (
                      <button
                        onClick={() => {
                          setFilterConf(0);
                          setFilterWatchlistId("");
                          localStorage.removeItem("sw_filter_watchlist");
                        }}
                        style={{ color: "#ff8a5c", background: "none", border: 0, padding: 0, cursor: "pointer" }}
                      >
                        Clear filters
                      </button>
                    ) : null}
                  </p>
                )}
                {grouped.map((group) => (
                  <div key={group.conf}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        padding: "12px 12px 6px",
                      }}
                    >
                      <h2 style={{ fontSize: 12, fontWeight: 500, color: "#c3c6cc", margin: 0 }}>
                        {CONF_NAMES[group.conf]}
                      </h2>
                      <span className="s f num">{group.rows.length}</span>
                    </div>
                    <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                      {group.rows.map((story) => {
                        const isOn = story.id === (panelStory?.id ?? null);
                        const wIdx = watchlistEntries.findIndex((e) =>
                          story.matched_watchlist_ids.includes(e.id)
                        );
                        const topicColor = TOPIC_COLORS[wIdx % TOPIC_COLORS.length] ?? "#6aa5ff";
                        const topic =
                          story.matched_watchlist_ids.length > 0
                            ? (watchlistNames[story.matched_watchlist_ids[0]] ?? "")
                            : "";
                        return (
                          <li key={story.id}>
                            <button
                              type="button"
                              className={isOn ? "row on" : "row"}
                              onClick={() => selectStory(story.id)}
                            >
                              <ConfBars conf={story.confidence} />
                              <span style={{ flex: 1, minWidth: 0 }}>
                                <span
                                  className="el"
                                  style={{ display: "block", fontWeight: 500 }}
                                >
                                  {story.headline}
                                </span>
                                <span
                                  className="s f"
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: 6,
                                    marginTop: 1,
                                  }}
                                >
                                  {topic && (
                                    <span
                                      className="dot"
                                      style={{
                                        width: 6,
                                        height: 6,
                                        background: topicColor,
                                        flexShrink: 0,
                                      }}
                                    />
                                  )}
                                  {topic ? `${topic} · ` : ""}
                                  {story.source_count}{" "}
                                  {story.source_count === 1 ? "source" : "sources"}
                                </span>
                              </span>
                              <span className="s f num" style={{ flexShrink: 0 }}>
                                {fmtAgo(story.updated_at)}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
                {hasMore && (
                  <div style={{ padding: "12px 12px 4px" }}>
                    <button
                      onClick={() => void handleLoadMore()}
                      disabled={loadingMore}
                      className="b g"
                    >
                      {loadingMore ? "Loading…" : "Load more"}
                    </button>
                  </div>
                )}

                {/* Cold cases */}
                {coldStories.length > 0 && (
                  <div style={{ borderTop: "1px solid #1c1d20", marginTop: 8 }}>
                    <button
                      type="button"
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        width: "100%",
                        padding: "12px 12px 6px",
                        background: "none",
                        border: 0,
                        cursor: "pointer",
                        textAlign: "left",
                      }}
                      onClick={() => {
                        const next = !coldOpen;
                        setColdOpen(next);
                        localStorage.setItem("sw_cold_open", String(next));
                      }}
                    >
                      <h2 style={{ fontSize: 12, fontWeight: 500, color: "#c3c6cc", margin: 0, flex: 1 }}>
                        Cold cases
                      </h2>
                      <span className="s f num">{coldStories.length}</span>
                      <span className="s f" style={{ marginLeft: 4 }}>{coldOpen ? "▴" : "▾"}</span>
                    </button>
                    {coldOpen && (
                      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                        {coldStories.map((story) => (
                          <li key={story.id}>
                            <button
                              type="button"
                              className={story.id === (panelStory?.id ?? null) ? "row on" : "row"}
                              onClick={() => selectStory(story.id)}
                              style={{ gap: 8 }}
                            >
                              <span style={{ flex: 1, minWidth: 0 }}>
                                <span className="el" style={{ display: "block", fontWeight: 500 }}>
                                  {story.headline}
                                </span>
                                <span className="s f" style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 1 }}>
                                  {quietForHours(story.updated_at)}
                                  <span className="f">·</span>
                                  {story.source_count} {story.source_count === 1 ? "source" : "sources"}
                                </span>
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </>
            )}

            {feedMode === "social" && (
              <>
                {displayedStories.length === 0 && initialLoadedRef.current && (
                  <p className="m" style={{ padding: "32px 12px" }}>
                    No social signals yet — Bluesky posts matching your watchlist will appear here.
                  </p>
                )}
                {displayedStories.map((story) => (
                  <button
                    key={story.id}
                    type="button"
                    className={story.id === (panelStory?.id ?? null) ? "row on" : "row"}
                    onClick={() => selectStory(story.id)}
                  >
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span className="el" style={{ display: "block", fontWeight: 500 }}>
                        {story.headline}
                      </span>
                      <span className="s f" style={{ marginTop: 1 }}>
                        {story.source_count} post{story.source_count !== 1 ? "s" : ""} ·{" "}
                        {fmtAgo(story.updated_at)}
                      </span>
                    </span>
                  </button>
                ))}
              </>
            )}
          </div>
        </section>

        {/* Column 2: Article reader */}
        <article
          className="scroll"
          style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}
        >
          {!panelStory && (
            <div
              style={{
                flex: 1,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "#8b8f97",
                fontSize: 14,
              }}
            >
              Select a story
            </div>
          )}

          {panelStory && (
            <>
              {/* Inner bar */}
              <div className="bar" style={{ borderColor: "#17181a", flexShrink: 0 }}>
                <span className="m">{panelTopic}</span>
                {panelTopic && <span className="f">/</span>}
                <span className="num">#{panelStory.id}</span>
                <span className="sp" />
                <Link href="/intel/timeline" className="b g">
                  View on timeline
                </Link>
                <button
                  className="b"
                  onClick={() => void openCard()}
                  disabled={cardLoading}
                >
                  {cardLoading ? "Loading…" : "Export card"}
                </button>
              </div>

              {/* Content */}
              <div style={{ padding: "28px 32px 40px", maxWidth: 720, width: "100%" }}>
                <h2
                  style={{
                    fontSize: 22,
                    lineHeight: "29px",
                    fontWeight: 600,
                    letterSpacing: "-.018em",
                    margin: 0,
                  }}
                >
                  {panelStory.headline}
                </h2>

                {/* Tags */}
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: 6,
                    marginTop: 14,
                  }}
                >
                  <span className="t" style={{ display: "flex", alignItems: "center", gap: 5 }}>
                    <ConfBars conf={panelStory.confidence} />
                    {CONF_NAMES[panelStory.confidence]}
                  </span>
                  {panelStory.classifier_result?.intent ? (
                    <span className="t">{panelStory.classifier_result.intent}</span>
                  ) : null}
                  {panelStory.trust_score >= 1.5 && (
                    <span className="t" title="High-trust sources" style={{ display: "flex", alignItems: "center", gap: 4 }}>
                      <span style={{ display: "inline-block", width: 7, height: 7, borderRadius: "50%", background: "#fbbf24" }} />
                      Trusted
                    </span>
                  )}
                  {panelStory.is_embargo_release && (
                    <span className="t">Coordinated release</span>
                  )}
                  {panelStory.source_diversity < 0.4 && panelStory.source_count >= 3 && (
                    <span className="t" style={{ color: "#fb923c" }}>Low diversity</span>
                  )}
                  {panelStory.has_contradiction && (
                    <span className="t" style={{ color: "#fca5a5" }}>Contradicting sources</span>
                  )}
                </div>

                {/* Alert banners */}
                {selectedDetail?.has_narrative_shift && (
                  <p style={{ marginTop: 12, padding: "8px 12px", background: "rgba(217,115,76,0.12)", borderRadius: 6, fontSize: 13, color: "#d9734c" }}>
                    Framing of this story has shifted since it first broke.
                  </p>
                )}
                {panelStory.has_contradiction && panelStory.contradiction_summary && (
                  <p style={{ marginTop: 12, padding: "8px 12px", background: "rgba(185,28,28,0.15)", borderRadius: 6, fontSize: 13, color: "#fca5a5" }}>
                    <strong>Source conflict: </strong>{panelStory.contradiction_summary}
                  </p>
                )}

                {/* AI reason */}
                {aiEnabled && panelStory.classifier_result?.reason && (
                  <p
                    style={{
                      marginTop: 20,
                      fontSize: 14,
                      lineHeight: "22px",
                      color: "#c3c6cc",
                    }}
                  >
                    {panelStory.classifier_result.reason}
                  </p>
                )}

                {/* Key quote */}
                {aiEnabled && panelStory.classifier_result?.key_quote && (
                  <p style={{ marginTop: 16, paddingLeft: 12, borderLeft: "2px solid #3f4046", fontSize: 13, fontStyle: "italic", color: "#9a9ea6", lineHeight: "20px" }}>
                    &ldquo;{panelStory.classifier_result.key_quote}&rdquo;
                  </p>
                )}

                {/* Sources */}
                <h3 style={{ marginTop: 32, fontSize: 13, fontWeight: 500, margin: "32px 0 0" }}>
                  Sources{" "}
                  <span className="f num" style={{ fontWeight: 400 }}>
                    {panelStory.source_count}
                  </span>
                </h3>
                {loadingDetail && (
                  <p className="m s" style={{ marginTop: 8 }}>
                    Loading…
                  </p>
                )}
                {sortedItems && (
                  <ul
                    style={{
                      marginTop: 8,
                      borderTop: "1px solid #1c1d20",
                      listStyle: "none",
                      padding: 0,
                      margin: "8px 0 0",
                    }}
                  >
                    {sortedItems.map((item: ItemResponse) => (
                      <li
                        key={item.id}
                        style={{ padding: "11px 0", borderBottom: "1px solid #1c1d20" }}
                      >
                        <div style={{ display: "flex", gap: 12 }}>
                          {item.url ? (
                            <a
                              href={item.url}
                              target="_blank"
                              rel="noreferrer noopener"
                              style={{ flex: 1, minWidth: 0, fontWeight: 500, fontSize: 14, color: "inherit" }}
                            >
                              {item.title}
                            </a>
                          ) : (
                            <span style={{ flex: 1, minWidth: 0, fontWeight: 500, fontSize: 14 }}>
                              {item.title}
                            </span>
                          )}
                          <span className="s f num">
                            {fmtTime(item.published_at ?? item.seen_at)}
                          </span>
                        </div>
                        <div
                          className="s"
                          style={{
                            display: "flex",
                            flexWrap: "wrap",
                            gap: "4px 8px",
                            marginTop: 4,
                          }}
                        >
                          <span className="m">{item.source_name}</span>
                          {(() => {
                            const profile: SourceProfile | undefined = selectedDetail?.source_profiles?.find((p) => p.source_name === item.source_name);
                            if (!profile) return null;
                            const dotColor: Record<string, string> = { left: "#3b82f6", "centre-left": "#60a5fa", centre: "#9ca3af", "centre-right": "#fb923c", right: "#ef4444" };
                            return (
                              <span style={{ display: "inline-flex", alignItems: "center", gap: 3, fontSize: 11, color: "#8b8f97" }}>
                                <span style={{ display: "inline-block", width: 7, height: 7, borderRadius: "50%", background: dotColor[profile.lean] ?? "#6b7280", flexShrink: 0 }} />
                                {profile.lean}{profile.country ? ` ${countryFlag(profile.country)}` : ""}
                              </span>
                            );
                          })()}
                          <span className="f">
                            {item.source === "bluesky" || item.source === "mastodon"
                              ? "Social, not counted"
                              : "News outlet"}
                          </span>
                          {panelStory.matched_watchlist_ids
                            .map((wid) => watchlistNames[wid])
                            .filter(Boolean)
                            .map((kw) => (
                              <span key={kw} className="k">
                                {kw}
                              </span>
                            ))}
                        </div>
                        {item.matched_keywords.length > 0 && (
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 4 }}>
                            {item.matched_keywords.map((kw) => (
                              <span key={kw} className="k" style={{ opacity: 0.7 }}>{kw}</span>
                            ))}
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}

                {/* Activity */}
                <h3 style={{ marginTop: 32, fontSize: 13, fontWeight: 500, margin: "32px 0 0" }}>
                  Activity
                </h3>
                {selectedDetail?.events && selectedDetail.events.length > 0 ? (
                  <ol style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 10, listStyle: "none", padding: 0 }}>
                    {selectedDetail.events.map((ev, i) => {
                      const dotColor =
                        ev.event_type === "source_added" ? "#4cc3d0"
                        : ev.event_type === "confidence_changed" ? "#ff8a5c"
                        : ev.event_type === "classified" ? "#b79bff"
                        : ev.event_type === "narrative_shift" ? "#d97706"
                        : ev.event_type === "first_seen" ? "#8b8f97"
                        : "#4a4d55";
                      const label =
                        ev.event_type === "source_added" ? `Source added`
                        : ev.event_type === "confidence_changed" ? `Confidence → ${(ev.detail ?? "").replace("_", " ")}`
                        : ev.event_type === "classified" ? `AI classified${ev.detail ? ` · ${ev.detail}` : ""}`
                        : ev.event_type === "narrative_shift" ? `Framing shifted${ev.detail ? ` · ${ev.detail}` : ""}`
                        : ev.event_type === "first_seen" ? "First seen"
                        : ev.event_type;
                      return (
                        <li key={i} style={{ display: "flex", alignItems: "center", gap: 12 }}>
                          <span className="dot" style={{ background: dotColor }} />
                          <span className="m" style={{ flex: 1 }}>
                            <span style={{ color: "#eeeff1" }}>{label}</span>
                            {ev.event_type === "source_added" && ev.detail && (
                              <span style={{ color: "#8b8f97" }}> · {ev.detail}</span>
                            )}
                          </span>
                          <span className="s f num">{fmtTime(ev.occurred_at)}</span>
                        </li>
                      );
                    })}
                  </ol>
                ) : (
                  <ol style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 12, listStyle: "none", padding: 0 }}>
                    <li style={{ display: "flex", alignItems: "center", gap: 12 }}>
                      <span className="dot" style={{ background: "#8b8f97" }} />
                      <span className="m" style={{ flex: 1 }}><span style={{ color: "#eeeff1" }}>First seen</span></span>
                      <span className="s f num">{fmtTime(panelStory.first_seen_at)}</span>
                    </li>
                    {panelStory.source_count > 1 && (
                      <li style={{ display: "flex", alignItems: "center", gap: 12 }}>
                        <span className="dot" style={{ background: "#6aa5ff" }} />
                        <span className="m" style={{ flex: 1 }}>
                          <span style={{ color: "#eeeff1" }}>{panelStory.source_count} sources</span> now carry this story
                        </span>
                        <span className="s f num">{fmtTime(panelStory.updated_at)}</span>
                      </li>
                    )}
                    {panelStory.confidence !== "unconfirmed" && (
                      <li style={{ display: "flex", alignItems: "center", gap: 12 }}>
                        <span className="dot" style={{ background: "#ff8a5c" }} />
                        <span className="m" style={{ flex: 1 }}>
                          <span style={{ color: "#eeeff1" }}>Confidence</span> changed to {panelStory.confidence.replace("_", " ")}
                        </span>
                        <span className="s f num">{fmtTime(panelStory.updated_at)}</span>
                      </li>
                    )}
                  </ol>
                )}
              </div>
            </>
          )}
        </article>

        {/* Column 3: Properties */}
        {panelStory && (
          <aside
            className="scroll"
            style={{
              width: 256,
              flexShrink: 0,
              padding: 16,
              borderLeft: "1px solid #1c1d20",
              display: "flex",
              flexDirection: "column",
              gap: 22,
            }}
          >
            <dl style={{ margin: 0 }}>
              <div className="pr">
                <dt>Sources</dt>
                <dd className="num">{panelStory.source_count}</dd>
              </div>
              <div className="pr">
                <dt>First seen</dt>
                <dd className="num">{fmtTime(panelStory.first_seen_at)}</dd>
              </div>
              <div className="pr">
                <dt>Updated</dt>
                <dd className="num">{fmtTime(panelStory.updated_at)}</dd>
              </div>
              {aiEnabled && panelStory.classifier_result?.intent && (
                <div className="pr">
                  <dt>Intent</dt>
                  <dd>{panelStory.classifier_result.intent}</dd>
                </div>
              )}
              {aiEnabled && panelStory.classifier_result?.credibility && (
                <div className="pr">
                  <dt>Credibility</dt>
                  <dd>{panelStory.classifier_result.credibility}</dd>
                </div>
              )}
            </dl>

            {panelStory.entities.length > 0 && (
              <div>
                <h3 className="s f" style={{ fontWeight: 400, marginBottom: 8, margin: "0 0 8px" }}>
                  Entities
                </h3>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {panelStory.entities.map((e) => (
                    <Link
                      key={e.name}
                      href={`/intel/entity/${encodeURIComponent(e.name)}`}
                      className="t"
                      style={{ display: "flex", alignItems: "center", gap: 4 }}
                    >
                      <span
                        className="dot"
                        style={{ width: 6, height: 6, background: "#6aa5ff" }}
                      />
                      {e.name}
                    </Link>
                  ))}
                </div>
              </div>
            )}

            <div>
              <h3 className="s f" style={{ fontWeight: 400, marginBottom: 8, margin: "0 0 8px" }}>
                Tags
              </h3>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {(localTags[panelStory.id] ?? panelStory.tags).map((tag) => (
                  <button
                    key={tag}
                    className="t"
                    onClick={() => {
                      const cur = localTags[panelStory.id] ?? panelStory.tags;
                      setLocalTags((prev) => ({
                        ...prev,
                        [panelStory.id]: cur.filter((t) => t !== tag),
                      }));
                    }}
                  >
                    {tag} <span className="f">×</span>
                  </button>
                ))}
              </div>
              <input
                className="in"
                style={{ marginTop: 8, width: "100%" }}
                placeholder="Add a tag, then Enter"
                value={draftTag}
                onChange={(e) => setDraftTag(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && draftTag.trim()) {
                    const t = draftTag.trim().toLowerCase();
                    const cur = localTags[panelStory.id] ?? panelStory.tags;
                    if (!cur.includes(t))
                      setLocalTags((prev) => ({
                        ...prev,
                        [panelStory.id]: [...cur, t],
                      }));
                    setDraftTag("");
                  }
                }}
              />
            </div>
          </aside>
        )}
      </div>

      {/* Phone panel overlay */}
      {phonePanelOpen && panelStory && (
        <div
          className="fixed inset-0 z-50 overflow-y-auto md:hidden"
          style={{ background: "var(--contour-bg)", padding: 16, paddingBottom: 100 }}
        >
          <button
            onClick={() => setPhonePanelOpen(false)}
            style={{
              marginBottom: 12,
              padding: "4px 12px",
              border: "1px solid #1c1d20",
              borderRadius: 20,
              background: "transparent",
              color: "#8b8f97",
              fontSize: 13,
            }}
          >
            ← Back
          </button>
          <h2
            style={{
              fontSize: 17,
              fontWeight: 600,
              lineHeight: "24px",
              letterSpacing: "-.01em",
            }}
          >
            {panelStory.headline}
          </h2>
          {loadingDetail && <p className="m s">Loading sources…</p>}
          {sortedItems && (
            <ul style={{ listStyle: "none", padding: 0, marginTop: 16 }}>
              {sortedItems.map((item: ItemResponse) => (
                <li
                  key={item.id}
                  style={{ padding: "9px 0", borderBottom: "1px solid #1c1d20", fontSize: 14 }}
                >
                  {item.url ? (
                    <a href={item.url} target="_blank" rel="noreferrer noopener" style={{ color: "inherit", fontWeight: 500 }}>
                      {item.title}
                    </a>
                  ) : (
                    <span style={{ fontWeight: 500 }}>{item.title}</span>
                  )}
                  <span className="s f" style={{ display: "block", marginTop: 2 }}>
                    {item.source_name} · {fmtTime(item.published_at ?? item.seen_at)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Export modal */}
      {cardOpen && cardData && (
        <ExportCardModal
          card={cardData}
          onClose={() => setCardOpen(false)}
          aiEnabled={aiEnabled}
        />
      )}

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
            <h2 style={{ margin: "0 0 16px", fontSize: 15, fontWeight: 600 }}>
              Export stories to CSV
            </h2>
            <label style={{ display: "block", marginBottom: 10 }}>
              <span
                style={{ display: "block", marginBottom: 4, fontSize: 12, color: "#8b8f97" }}
              >
                Watchlist topic
              </span>
              <select
                value={exportWatchlistId}
                onChange={(e) => setExportWatchlistId(e.target.value)}
                className="field"
              >
                <option value="">All topics</option>
                {watchlistEntries.map((e) => (
                  <option key={e.id} value={String(e.id)}>
                    {e.name}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ display: "block", marginBottom: 10 }}>
              <span
                style={{ display: "block", marginBottom: 4, fontSize: 12, color: "#8b8f97" }}
              >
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
              <span
                style={{ display: "block", marginBottom: 4, fontSize: 12, color: "#8b8f97" }}
              >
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
    </>
  );
}
