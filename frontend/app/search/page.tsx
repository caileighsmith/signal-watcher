"use client";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import type { ItemResponse, StoryResponse, StoryWithItems, WatchlistEntry } from "@/lib/types";
import { useAI } from "@/lib/ai-context";

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

const CONFIDENCE_COLOURS: Record<string, string> = {
  unconfirmed: "text-zinc-500",
  multiple: "text-blue-400",
  widely_reported: "text-green-400",
};

function highlight(text: string, query: string): React.ReactNode {
  if (!query.trim()) return text;
  const terms = query.trim().split(/\s+/).filter(Boolean);
  const pattern = new RegExp(`(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  const parts = text.split(pattern);
  return parts.map((part, i) =>
    pattern.test(part) ? (
      <mark key={i} className="bg-amber-400/20 text-amber-300 rounded px-0.5">
        {part}
      </mark>
    ) : (
      part
    )
  );
}

export default function SearchPageWrapper() {
  return (
    <Suspense fallback={<div className="mx-auto max-w-5xl px-4 py-8 text-sm text-zinc-500">Loading…</div>}>
      <SearchPage />
    </Suspense>
  );
}

function timeAgoShort(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.floor(hrs / 24)}d`;
}

function ExpandableStory({ story, query, watchlistNames }: { story: StoryResponse; query: string; watchlistNames: Record<number, string> }) {
  const [expanded, setExpanded] = useState(false);
  const [items, setItems] = useState<ItemResponse[] | null>(null);
  const [fetching, setFetching] = useState(false);

  async function fetchItems(): Promise<ItemResponse[]> {
    if (items !== null) return items;
    setFetching(true);
    try {
      const d = await fetch(`/api/stories/${story.id}`).then((r) => r.json()) as StoryWithItems;
      const fetched = d.items ?? [];
      setItems(fetched);
      return fetched;
    } catch {
      setItems([]);
      return [];
    } finally {
      setFetching(false);
    }
  }

  async function openPrimary() {
    const fetched = await fetchItems();
    const primary = fetched.find((i) => !["bluesky", "mastodon"].includes(i.source)) ?? fetched[0];
    if (primary) window.open(primary.url, "_blank", "noopener,noreferrer");
  }

  async function toggleExpand(e: React.MouseEvent) {
    e.stopPropagation();
    await fetchItems();
    setExpanded((v) => !v);
  }

  const topicNames = story.matched_watchlist_ids.map((id) => watchlistNames[id]).filter(Boolean).join(", ");

  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900 overflow-hidden">
      <div className="p-4">
        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
          <span className={`font-medium ${CONFIDENCE_COLOURS[story.confidence] ?? "text-zinc-400"}`}>
            {story.confidence.replace("_", " ")}
          </span>
          {topicNames && <span className="rounded bg-zinc-800 px-2 py-0.5 text-zinc-400">{topicNames}</span>}
          <span className="ml-auto flex items-center gap-2">
            <span>{timeAgo(story.updated_at)}</span>
            <button
              onClick={toggleExpand}
              className="rounded px-1.5 py-0.5 text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800 transition-colors"
              title="Show all sources"
            >
              {fetching ? "…" : expanded ? "▲" : `▼ ${story.source_count}`}
            </button>
          </span>
        </div>

        <button
          onClick={openPrimary}
          className="mt-2 block w-full text-left text-sm font-medium text-zinc-100 hover:text-amber-300 leading-snug transition-colors"
        >
          {highlight(story.headline, query)} ↗
        </button>

        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-600">
          {story.entities.slice(0, 5).map((e) => (
            <Link
              key={e.name}
              href={`/intel/entity/${encodeURIComponent(e.name)}`}
              className="text-zinc-500 hover:text-zinc-300 transition-colors"
            >
              {e.name}
            </Link>
          ))}
        </div>
      </div>

      {expanded && items && (
        <div className="border-t border-zinc-800 px-4 pb-3 pt-2 space-y-1">
          {items.length === 0 && <p className="text-xs text-zinc-500">No items.</p>}
          {items.map((item) => (
            <a
              key={item.id}
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-2 rounded px-2 py-1.5 hover:bg-zinc-800 transition-colors group"
            >
              <span className="shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 text-xs text-zinc-400 group-hover:text-zinc-200">
                {item.source_name}
              </span>
              <span className="min-w-0 flex-1 truncate text-xs text-zinc-300 group-hover:text-white">
                {highlight(item.title, query)}
              </span>
              <span className="shrink-0 text-xs text-zinc-600 group-hover:text-zinc-400">↗</span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

function SearchPage() {
  const router = useRouter();
  const params = useSearchParams();
  const initialQ = params.get("q") ?? "";

  const [query, setQuery] = useState(initialQ);
  const [committed, setCommitted] = useState(initialQ);
  const [results, setResults] = useState<StoryResponse[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [watchlist, setWatchlist] = useState<WatchlistEntry[]>([]);
  const [watchlistId, setWatchlistId] = useState<string>("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [synthesis, setSynthesis] = useState<string | null>(null);
  const [synthLoading, setSynthLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const { aiEnabled } = useAI();

  useEffect(() => {
    fetch("/api/watchlist")
      .then((r) => r.json())
      .then(setWatchlist)
      .catch(() => undefined);
    inputRef.current?.focus();
  }, []);

  const runSearch = useCallback(async (q: string) => {
    if (!q.trim()) {
      setResults([]);
      setTotal(0);
      setSynthesis(null);
      return;
    }
    setLoading(true);
    setSynthesis(null);
    try {
      const sp = new URLSearchParams({ q, limit: "100" });
      if (watchlistId) sp.set("watchlist_id", watchlistId);
      if (fromDate) sp.set("from_date", new Date(fromDate).toISOString());
      if (toDate) sp.set("to_date", new Date(toDate).toISOString());
      const data = await fetch(`/api/search?${sp}`).then((r) => r.json()) as { results?: StoryResponse[]; total?: number };
      const hits: StoryResponse[] = data.results ?? [];
      setResults(hits);
      setTotal(data.total ?? 0);

      // kick off AI synthesis in background (silent on failure, only when AI is on)
      if (hits.length > 0 && aiEnabled) {
        setSynthLoading(true);
        fetch("/api/intel/search/synthesise", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query: q, story_ids: hits.slice(0, 10).map((s) => s.id) }),
        })
          .then((r) => r.ok ? r.json() : null)
          .then((d: { synthesis?: string } | null) => { if (d?.synthesis) setSynthesis(d.synthesis); })
          .catch(() => {})
          .finally(() => setSynthLoading(false));
      }
    } catch {
      setResults([]);
    } finally {
      setLoading(false);
    }
  }, [watchlistId, fromDate, toDate, aiEnabled]);

  useEffect(() => {
    if (committed) {
      void runSearch(committed);
      router.replace(`/search?q=${encodeURIComponent(committed)}`, { scroll: false });
    }
  }, [committed, runSearch, router]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setCommitted(query);
  }

  const watchlistNames = Object.fromEntries(watchlist.map((w) => [w.id, w.name]));

  return (
    <div className="mx-auto max-w-5xl px-4 py-8">
      {/* Search bar */}
      <form onSubmit={submit} className="flex gap-2">
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search stories and articles…"
          className="flex-1 rounded-lg bg-zinc-800 px-4 py-2.5 text-sm text-zinc-100 placeholder-zinc-500 outline-none focus:ring-2 focus:ring-amber-500/50"
        />
        <button
          type="submit"
          className="rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-medium text-zinc-900 hover:bg-amber-400"
        >
          Search
        </button>
      </form>

      {/* Filters */}
      <div className="mt-3 flex flex-wrap gap-3">
        <select
          value={watchlistId}
          onChange={(e) => { setWatchlistId(e.target.value); setCommitted(query); }}
          className="rounded bg-zinc-800 px-2 py-1 text-xs text-zinc-300 outline-none"
        >
          <option value="">All topics</option>
          {watchlist.map((w) => (
            <option key={w.id} value={w.id}>{w.name}</option>
          ))}
        </select>
        <input
          type="date"
          value={fromDate}
          onChange={(e) => { setFromDate(e.target.value); setCommitted(query); }}
          className="rounded bg-zinc-800 px-2 py-1 text-xs text-zinc-300 outline-none"
          title="From date"
        />
        <input
          type="date"
          value={toDate}
          onChange={(e) => { setToDate(e.target.value); setCommitted(query); }}
          className="rounded bg-zinc-800 px-2 py-1 text-xs text-zinc-300 outline-none"
          title="To date"
        />
        {(watchlistId || fromDate || toDate) && (
          <button
            onClick={() => { setWatchlistId(""); setFromDate(""); setToDate(""); setCommitted(query); }}
            className="text-xs text-zinc-500 hover:text-zinc-300"
          >
            Clear filters
          </button>
        )}
      </div>

      {/* Results */}
      <div className="mt-6">
        {loading && (
          <p className="text-sm text-zinc-500">Searching…</p>
        )}

        {!loading && committed && (
          <p className="mb-4 text-xs text-zinc-500">
            {total === 0 ? "No results" : `${total} result${total !== 1 ? "s" : ""}`} for{" "}
            <span className="text-zinc-300">"{committed}"</span>
          </p>
        )}

        {/* AI synthesis card */}
        {(synthLoading || synthesis) && !loading && (
          <div className="mb-5 rounded-lg border border-amber-900/30 bg-amber-950/20 px-4 py-3">
            <div className="mb-1.5 flex items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-amber-600">AI Analysis</span>
              {synthLoading && (
                <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-amber-900 border-t-amber-500" />
              )}
            </div>
            {synthesis ? (
              <p className="text-sm leading-relaxed text-zinc-200">{synthesis}</p>
            ) : (
              <p className="text-sm text-zinc-500">Analysing results…</p>
            )}
          </div>
        )}

        {!loading && results.length > 0 && (
          <div className="space-y-3">
            {results.map((story) => (
              <ExpandableStory
                key={story.id}
                story={story}
                query={committed}
                watchlistNames={watchlistNames}
              />
            ))}
          </div>
        )}

        {!loading && !committed && (
          <div className="mt-16 text-center text-zinc-600 text-sm">
            Search across all collected stories and article text
          </div>
        )}
      </div>
    </div>
  );
}
