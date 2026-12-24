"use client";
import { useEffect, useRef, useState } from "react";

import type { StoryResponse, WatchlistEntry, WatchlistTemperature } from "@/lib/types";
import { api } from "@/lib/api";
import { StoryCard } from "@/components/StoryCard";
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

function SocialCard({ story }: { story: StoryResponse }) {
  const [expanded, setExpanded] = useState(false);
  const [items, setItems] = useState<import("@/lib/types").ItemResponse[] | null>(null);
  const [loading, setLoading] = useState(false);

  async function toggle() {
    if (!expanded && !items) {
      setLoading(true);
      try {
        const d = await api.stories.get(story.id);
        setItems(d.items);
      } finally {
        setLoading(false);
      }
    }
    setExpanded((v) => !v);
  }

  const ago = (() => {
    const diff = Date.now() - new Date(story.updated_at).getTime();
    const m = Math.floor(diff / 60_000);
    if (m < 1) return "just now";
    if (m < 60) return `${m}m ago`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h}h ago`;
    return `${Math.floor(h / 24)}d ago`;
  })();

  return (
    <div className="rounded-lg border border-zinc-800/60 bg-zinc-900/60">
      <button
        onClick={toggle}
        className="flex w-full items-start gap-3 px-3 py-2.5 text-left"
      >
        <div className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded bg-sky-500/15 text-xs font-semibold text-sky-400">
          {story.source_count}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm text-zinc-200">{story.headline}</p>
          <p className="mt-0.5 text-xs text-zinc-500">
            {story.source_count} post{story.source_count !== 1 ? "s" : ""} · no news corroboration · {ago}
          </p>
        </div>
        <span className="mt-0.5 shrink-0 text-xs text-zinc-600">{expanded ? "▲" : "▼"}</span>
      </button>

      {expanded && (
        <div className="border-t border-zinc-800 px-3 pb-3 pt-2 space-y-2">
          {loading && <p className="text-xs text-zinc-500">Loading…</p>}
          {items && items.map((item) => (
            <div key={item.id} className="text-xs">
              <a
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-zinc-300 hover:text-white leading-snug"
              >
                {item.title}
              </a>
              <div className="mt-0.5 flex flex-wrap gap-2 text-zinc-500">
                <span>{item.source_name}</span>
                {item.author && <span>@{item.author}</span>}
                {item.published_at && (
                  <span>{(() => {
                    const diff = Date.now() - new Date(item.published_at).getTime();
                    const m = Math.floor(diff / 60_000);
                    if (m < 1) return "just now";
                    if (m < 60) return `${m}m ago`;
                    const h = Math.floor(m / 60);
                    return h < 24 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
                  })()}</span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const CONFIDENCE_OPTIONS = [
  { value: "", label: "All confidence" },
  { value: "unconfirmed", label: "Unconfirmed" },
  { value: "multiple", label: "Multiple sources" },
  { value: "widely_reported", label: "Widely reported" },
];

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
  const [showExportModal, setShowExportModal] = useState(false);
  const [exportWatchlistId, setExportWatchlistId] = useState("");
  const [exportFromDate, setExportFromDate] = useState("");
  const [exportToDate, setExportToDate] = useState("");

  const [filterConfidence, setFilterConfidence] = useState(() =>
    typeof window !== "undefined" ? (localStorage.getItem("sw_filter_confidence") ?? "") : ""
  );
  const [filterWatchlistId, setFilterWatchlistId] = useState(() =>
    typeof window !== "undefined" ? (localStorage.getItem("sw_filter_watchlist") ?? "") : ""
  );
  const [feedMode, setFeedMode] = useState<"news" | "social">(() =>
    typeof window !== "undefined"
      ? ((localStorage.getItem("sw_feed_mode") ?? "news") as "news" | "social")
      : "news"
  );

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

  // Seed notification state from localStorage / browser on mount.
  // Auto-request if the user hasn't made a decision yet (permission === "default").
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

  // Keep feedModeRef in sync so the SSE handler sees the latest value
  useEffect(() => { feedModeRef.current = feedMode; }, [feedMode]);

  // Reload stories when filters change
  useEffect(() => {
    let cancelled = false;
    filterRef.current = { confidence: filterConfidence, watchlistId: filterWatchlistId };

    const params: Record<string, string> = { limit: String(PAGE_SIZE), story_type: feedMode };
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
        setError(null);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setError(String(e));
      });

    return () => {
      cancelled = true;
    };
  }, [filterConfidence, filterWatchlistId, feedMode]);

  async function fetchTemperature() {
    try {
      const temps = await api.watchlist.temperature();
      const map: Record<number, WatchlistTemperature> = {};
      for (const t of temps) map[t.watchlist_id] = t;
      setTemperatureMap(map);
    } catch {
      // non-critical — ignore errors
    }
  }

  // Load watchlist entries for the filter chips
  useEffect(() => {
    api.watchlist.list().then((entries) => {
      setWatchlistEntries(entries as WatchlistEntry[]);
      const names = Object.fromEntries((entries as WatchlistEntry[]).map((e) => [e.id, e.name]));
      setWatchlistNames(names);
      watchlistNamesRef.current = names;
    });
    void fetchTemperature();
  }, []);

  // SSE stream — lives for the full page lifetime
  useEffect(() => {
    const es = new EventSource(api.streamUrl());

    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);

    const handleStory = (story: StoryResponse) => {
      // Notification — fire once per story when it's widely_reported + breaking.
      // initialLoadedRef prevents spamming on page load.
      if (
        initialLoadedRef.current &&
        !notifiedRef.current.has(story.id) &&
        meetsThreshold(story.confidence, notifyLevelRef.current)
      ) {
        const topicName =
          story.matched_watchlist_ids.length > 0
            ? (watchlistNamesRef.current[story.matched_watchlist_ids[0]] ?? "Signal Watcher")
            : "Signal Watcher";
        sendNotification(topicName, story.headline);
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
      const existingIds = new Set(stories.map((s) => s.id));
      const fresh = older.filter((s) => !existingIds.has(s.id));
      setStories((prev) => [...prev, ...fresh]);
      setHasMore(older.length === PAGE_SIZE);
      if (older.length > 0) cursorRef.current = older[older.length - 1].updated_at;
    } catch (e) {
      setError(String(e));
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <div>
      {/* Header */}
      <div className="mb-4 flex items-center gap-3">
        <h1 className="text-lg font-semibold">Live Feed</h1>
        <span
          className={`h-2 w-2 rounded-full ${connected ? "bg-green-500" : "bg-zinc-600"}`}
          title={connected ? "Connected" : "Disconnected"}
        />
        <span className="text-xs text-zinc-500">
          {stories.length} stor{stories.length !== 1 ? "ies" : "y"}
        </span>

        {/* News / Social toggle */}
        <div className="flex rounded bg-zinc-800 p-0.5 text-xs">
          {(["news", "social"] as const).map((mode) => (
            <button
              key={mode}
              onClick={() => {
                setFeedMode(mode);
                localStorage.setItem("sw_feed_mode", mode);
              }}
              className={`rounded px-3 py-1 font-medium transition-colors ${
                feedMode === mode
                  ? "bg-zinc-600 text-zinc-100"
                  : "text-zinc-500 hover:text-zinc-300"
              }`}
            >
              {mode === "news" ? "News" : "Social"}
            </button>
          ))}
        </div>

        <button
          onClick={() => setShowExportModal(true)}
          className="rounded bg-zinc-800 px-2 py-1 text-xs text-zinc-400 hover:bg-zinc-700 hover:text-zinc-200"
        >
          Export CSV
        </button>

        {/* Notification control */}
        <div className="ml-auto">
          {notifyPermission === "unsupported" ? null : notifyPermission === "denied" ? (
            <span className="text-xs text-zinc-600">
              Alerts blocked — allow in browser settings
            </span>
          ) : (
            <select
              value={notifyLevel}
              onChange={(e) => void handleNotifyLevel(e.target.value as NotifyLevel)}
              className="rounded bg-zinc-800 px-2 py-1 text-xs text-zinc-500 outline-none focus:ring-1 focus:ring-zinc-600"
              title="Desktop alert threshold"
            >
              <option value="off">Alerts: off</option>
              <option value="multiple">Alert: 2+ sources</option>
              <option value="widely_reported">Alert: 3+ sources</option>
            </select>
          )}
        </div>
      </div>

      {/* Filter bar */}
      <div className="mb-4 flex flex-wrap gap-2">
        <select
          value={filterConfidence}
          onChange={(e) => {
            setFilterConfidence(e.target.value);
            localStorage.setItem("sw_filter_confidence", e.target.value);
          }}
          className="rounded bg-zinc-800 px-3 py-1.5 text-xs text-zinc-300 outline-none focus:ring-1 focus:ring-zinc-600"
        >
          {CONFIDENCE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>

        {watchlistEntries.map((e) => {
          const temp = temperatureMap[e.id];
          const isActive = filterWatchlistId === String(e.id);
          return (
            <button
              key={e.id}
              onClick={() => {
                const next = isActive ? "" : String(e.id);
                setFilterWatchlistId(next);
                localStorage.setItem("sw_filter_watchlist", next);
              }}
              className={`flex items-center gap-1.5 rounded px-3 py-1.5 text-xs outline-none focus:ring-1 focus:ring-zinc-600 ${isActive ? "bg-zinc-600 text-zinc-100" : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700"}`}
            >
              {temp && temp.ratio > 2 && (
                <span className="h-1.5 w-1.5 rounded-full bg-red-500" title="Hot topic" />
              )}
              {temp && temp.ratio < 0.3 && (
                <span className="h-1.5 w-1.5 rounded-full bg-blue-400" title="Cold topic" />
              )}
              {e.name}
            </button>
          );
        })}

        {(filterConfidence || filterWatchlistId) && (
          <button
            onClick={() => {
              setFilterConfidence("");
              setFilterWatchlistId("");
              localStorage.removeItem("sw_filter_confidence");
              localStorage.removeItem("sw_filter_watchlist");
            }}
            className="rounded bg-zinc-800 px-3 py-1.5 text-xs text-zinc-500 hover:text-zinc-300"
          >
            Clear filters
          </button>
        )}
      </div>

      {trendAlerts.map((alert) => (
        <div
          key={alert.id}
          className="mb-3 flex items-center justify-between rounded bg-indigo-900/40 px-4 py-2 text-sm text-indigo-300"
        >
          <span>
            Trending: <strong>{alert.entity_name}</strong> mentioned in {alert.story_count} stories in the last 2 hours
          </span>
          <button
            onClick={() => setTrendAlerts((prev) => prev.filter((a) => a.id !== alert.id))}
            className="ml-4 text-indigo-400 hover:text-indigo-200"
          >
            ×
          </button>
        </div>
      ))}

      {silenceAlerts.map((alert) => (
        <div
          key={alert.id}
          className="mb-3 flex items-center justify-between rounded bg-amber-900/40 px-4 py-2 text-sm text-amber-300"
        >
          <span>
            No new stories for <strong>{alert.watchlist_name}</strong> — usually sees ~{Math.round(alert.avg_daily)}/day
          </span>
          <button
            onClick={() => setSilenceAlerts((prev) => prev.filter((a) => a.id !== alert.id))}
            className="ml-4 text-amber-400 hover:text-amber-200"
          >
            ×
          </button>
        </div>
      ))}

      {error && (
        <div className="mb-4 rounded bg-red-900/40 p-3 text-sm text-red-300">
          Could not load data: {error}. Is the backend running at http://127.0.0.1:8000?
        </div>
      )}

      {stories.length === 0 && !error && initialLoadedRef.current && (
        <p className="text-sm text-zinc-500">
          {feedMode === "social"
            ? "No social signals yet — Bluesky and Mastodon posts matching your watchlist will appear here."
            : "No stories yet. Start the backend and wait for items to arrive, or run "}
          {feedMode === "news" && (
            <code className="rounded bg-zinc-800 px-1 py-0.5 text-xs">make demo</code>
          )}
          {feedMode === "news" && " to inject fixture items."}
        </p>
      )}

      {feedMode === "news" && (
        <div className="space-y-3">
          {stories.map((story) => (
            <StoryCard key={story.id} story={story} watchlistNames={watchlistNames} />
          ))}
        </div>
      )}

      {feedMode === "social" && stories.length > 0 && (
        <div className="space-y-1.5">
          {stories.map((story) => (
            <SocialCard key={story.id} story={story} />
          ))}
        </div>
      )}

      {hasMore && (
        <div className="mt-6 flex justify-center">
          <button
            onClick={handleLoadMore}
            disabled={loadingMore}
            className="rounded bg-zinc-800 px-5 py-2 text-sm text-zinc-300 hover:bg-zinc-700 disabled:opacity-50"
          >
            {loadingMore ? "Loading…" : "Load more"}
          </button>
        </div>
      )}

      {!hasMore && stories.length > 0 && (
        <p className="mt-6 text-center text-xs text-zinc-600">
          {filterConfidence || filterWatchlistId ? "End of filtered results" : "All caught up"}
        </p>
      )}

      {showExportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
          <div className="w-80 rounded-lg bg-zinc-900 p-5 shadow-xl">
            <h2 className="mb-4 text-sm font-semibold text-zinc-100">Export Stories to CSV</h2>

            <div className="mb-3">
              <label className="mb-1 block text-xs text-zinc-400">Watchlist topic</label>
              <select
                value={exportWatchlistId}
                onChange={(e) => setExportWatchlistId(e.target.value)}
                className="w-full rounded bg-zinc-800 px-2 py-1.5 text-xs text-zinc-300 outline-none focus:ring-1 focus:ring-zinc-600"
              >
                <option value="">All topics</option>
                {watchlistEntries.map((e) => (
                  <option key={e.id} value={String(e.id)}>{e.name}</option>
                ))}
              </select>
            </div>

            <div className="mb-3">
              <label className="mb-1 block text-xs text-zinc-400">From date</label>
              <input
                type="date"
                value={exportFromDate}
                onChange={(e) => setExportFromDate(e.target.value)}
                className="w-full rounded bg-zinc-800 px-2 py-1.5 text-xs text-zinc-300 outline-none focus:ring-1 focus:ring-zinc-600"
              />
            </div>

            <div className="mb-5">
              <label className="mb-1 block text-xs text-zinc-400">To date</label>
              <input
                type="date"
                value={exportToDate}
                onChange={(e) => setExportToDate(e.target.value)}
                className="w-full rounded bg-zinc-800 px-2 py-1.5 text-xs text-zinc-300 outline-none focus:ring-1 focus:ring-zinc-600"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowExportModal(false)}
                className="rounded px-3 py-1.5 text-xs text-zinc-400 hover:text-zinc-200"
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
                className="rounded bg-indigo-700 px-3 py-1.5 text-xs text-white hover:bg-indigo-600"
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
