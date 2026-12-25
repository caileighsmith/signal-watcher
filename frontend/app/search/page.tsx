"use client";
import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { ItemResponse, StoryResponse, StoryWithItems, WatchlistEntry } from "@/lib/types";
import { useAI } from "@/lib/ai-context";

const CONF_LABEL: Record<string, string> = {
  widely_reported: "Widely reported",
  multiple: "Multiple",
  unconfirmed: "Unconfirmed",
};

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function highlight(text: string, query: string): React.ReactNode {
  if (!query.trim()) return text;
  const terms = query.trim().split(/\s+/).filter(Boolean);
  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const pattern = new RegExp(`(${escaped.join("|")})`, "gi");
  const parts = text.split(pattern);
  return parts.map((part, i) =>
    pattern.test(part) ? <mark key={i}>{part}</mark> : part
  );
}

export default function SearchPageWrapper() {
  return (
    <Suspense fallback={<div style={{ padding: 40, color: "var(--ink-muted)" }}>Loading…</div>}>
      <SearchPage />
    </Suspense>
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
  const [watchlistId, setWatchlistId] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [synthesis, setSynthesis] = useState<string | null>(null);
  const [synthLoading, setSynthLoading] = useState(false);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [itemsMap, setItemsMap] = useState<Record<number, ItemResponse[]>>({});
  const [fetchingId, setFetchingId] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const { aiEnabled } = useAI();

  useEffect(() => {
    fetch("/api/watchlist").then((r) => r.json()).then(setWatchlist).catch(() => {});
    inputRef.current?.focus();
  }, []);

  const runSearch = useCallback(
    async (q: string) => {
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
        const data = (await fetch(`/api/search?${sp}`).then((r) => r.json())) as {
          results?: StoryResponse[];
          total?: number;
        };
        const hits = data.results ?? [];
        setResults(hits);
        setTotal(data.total ?? 0);
        if (hits.length > 0 && aiEnabled) {
          setSynthLoading(true);
          fetch("/api/intel/search/synthesise", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              query: q,
              story_ids: hits.slice(0, 10).map((s) => s.id),
            }),
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((d: { synthesis?: string } | null) => {
              if (d?.synthesis) setSynthesis(d.synthesis);
            })
            .catch(() => {})
            .finally(() => setSynthLoading(false));
        }
      } catch {
        setResults([]);
      } finally {
        setLoading(false);
      }
    },
    [watchlistId, fromDate, toDate, aiEnabled]
  );

  useEffect(() => {
    if (committed) {
      void runSearch(committed);
      router.replace(`/search?q=${encodeURIComponent(committed)}`, { scroll: false });
    }
  }, [committed, runSearch, router]);

  async function toggleRow(id: number) {
    if (expandedId === id) {
      setExpandedId(null);
      return;
    }
    if (!itemsMap[id]) {
      setFetchingId(id);
      try {
        const d = (await fetch(`/api/stories/${id}`).then((r) => r.json())) as StoryWithItems;
        setItemsMap((prev) => ({ ...prev, [id]: d.items ?? [] }));
      } finally {
        setFetchingId(null);
      }
    }
    setExpandedId(id);
  }

  const watchlistNames = Object.fromEntries(watchlist.map((w) => [w.id, w.name]));

  return (
    <>
      {/* Big search row */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          flexShrink: 0,
          height: 60,
          padding: "0 20px",
          borderBottom: "1px solid #1c1d20",
        }}
      >
        <span className="m">
          <svg
            className="i"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="7" cy="7" r="4.5" />
            <path d="m10.5 10.5 3 3" />
          </svg>
        </span>
        <label
          htmlFor="q"
          style={{ position: "absolute", width: 1, height: 1, overflow: "hidden" }}
        >
          Search stories and articles
        </label>
        <input
          id="q"
          ref={inputRef}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              setCommitted(query);
            }
          }}
          placeholder="Search stories and articles"
          style={{
            flex: 1,
            minWidth: 0,
            height: 44,
            border: 0,
            outlineOffset: -2,
            background: "none",
            fontSize: 17,
            letterSpacing: "-.012em",
            color: "var(--ink)",
          }}
        />
        {query && (
          <button
            className="b g x"
            aria-label="Clear search"
            onClick={() => {
              setQuery("");
              setCommitted("");
            }}
          >
            <svg
              className="i"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
            >
              <path d="m4 4 8 8M12 4l-8 8" />
            </svg>
          </button>
        )}
      </div>

      {/* Filter bar */}
      <div className="bar" style={{ flexWrap: "wrap" }}>
        <label>
          <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden" }}>
            Topic
          </span>
          <select
            className="b"
            value={watchlistId}
            onChange={(e) => {
              setWatchlistId(e.target.value);
              setCommitted(query);
            }}
            style={{ height: 28, padding: "0 8px" }}
          >
            <option value="">All topics</option>
            {watchlist.map((w) => (
              <option key={w.id} value={String(w.id)}>
                {w.name}
              </option>
            ))}
          </select>
        </label>
        <label className="s m" style={{ display: "flex", alignItems: "center", gap: 8 }}>
          From
          <input
            className="b"
            type="date"
            value={fromDate}
            onChange={(e) => {
              setFromDate(e.target.value);
              setCommitted(query);
            }}
            style={{ height: 28, padding: "0 8px" }}
          />
        </label>
        <label className="s m" style={{ display: "flex", alignItems: "center", gap: 8 }}>
          to
          <input
            className="b"
            type="date"
            value={toDate}
            onChange={(e) => {
              setToDate(e.target.value);
              setCommitted(query);
            }}
            style={{ height: 28, padding: "0 8px" }}
          />
        </label>
        <span className="sp s m num" aria-live="polite">
          {committed && !loading
            ? total > 0
              ? `${total} ${total === 1 ? "story" : "stories"}`
              : ""
            : ""}
        </span>
      </div>

      {/* Results scroll area */}
      <div className="scroll" style={{ flex: 1 }}>
        <div style={{ maxWidth: 880, margin: "0 auto", padding: "24px 20px 48px" }}>
          {/* AI summary */}
          {aiEnabled && (synthesis || synthLoading) && committed && results.length > 0 && (
            <section
              aria-label="AI summary"
              style={{
                marginBottom: 20,
                padding: "16px 18px",
                border: "1px solid #26272b",
                borderRadius: 9,
                background: "#141517",
              }}
            >
              <h2
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  fontSize: 12,
                  fontWeight: 500,
                  color: "#ff8a5c",
                  margin: 0,
                }}
              >
                <svg
                  className="i"
                  viewBox="0 0 16 16"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path d="M8 2l1.5 4.5L14 8l-4.5 1.5L8 14l-1.5-4.5L2 8l4.5-1.5z" />
                </svg>
                Summary of these results
              </h2>
              {synthLoading && !synthesis ? (
                <p style={{ marginTop: 8, fontSize: 14, color: "#a3a7ae" }}>Analysing…</p>
              ) : (
                <p style={{ marginTop: 8, fontSize: 14, lineHeight: "22px", color: "#d6d8dc" }}>
                  {synthesis}
                </p>
              )}
            </section>
          )}

          {loading && (
            <p className="m" style={{ padding: "64px 0", textAlign: "center" }}>
              Searching…
            </p>
          )}
          {!loading && committed && results.length === 0 && (
            <p className="m" style={{ padding: "64px 0", textAlign: "center" }}>
              {`Nothing collected matches "${committed}". Try fewer words or another topic.`}
            </p>
          )}
          {!committed && !loading && (
            <p className="m" style={{ padding: "64px 0", textAlign: "center" }}>
              Search headlines and article text across every topic.
            </p>
          )}

          <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
            {results.map((story) => {
              const isOpen = expandedId === story.id;
              const topicNames = story.matched_watchlist_ids
                .map((id) => watchlistNames[id])
                .filter(Boolean)
                .join(", ");
              const confLabel = CONF_LABEL[story.confidence] ?? story.confidence;
              const confCls =
                story.confidence === "widely_reported"
                  ? "bars b3"
                  : story.confidence === "multiple"
                  ? "bars b2"
                  : "bars b1";
              return (
                <li key={story.id} className="hit">
                  <div
                    style={{
                      display: "flex",
                      gap: 12,
                      padding: "13px 10px",
                      borderRadius: 7,
                    }}
                  >
                    <span style={{ paddingTop: 3 }}>
                      <svg
                        className={confCls}
                        viewBox="0 0 14 14"
                        aria-hidden="true"
                      >
                        <rect x="1" y="8" width="3" height="5" rx="1" />
                        <rect x="5.5" y="5" width="3" height="8" rx="1" />
                        <rect x="10" y="1" width="3" height="12" rx="1" />
                      </svg>
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <a
                        href={`/?story=${story.id}`}
                        style={{ fontSize: 14, fontWeight: 500 }}
                      >
                        {highlight(story.headline, committed)}
                      </a>
                      <div
                        className="s f"
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 7,
                          marginTop: 3,
                        }}
                      >
                        {topicNames && (
                          <>
                            <span
                              className="dot"
                              style={{ width: 6, height: 6, background: "#6aa5ff" }}
                            />
                            {topicNames} ·{" "}
                          </>
                        )}
                        {confLabel} · {timeAgo(story.updated_at)}
                      </div>
                      {isOpen && (
                        <ul
                          style={{
                            marginTop: 10,
                            paddingLeft: 14,
                            borderLeft: "1px solid #28292d",
                            listStyle: "none",
                          }}
                        >
                          {fetchingId === story.id ? (
                            <li className="m s" style={{ padding: "5px 0" }}>
                              Loading…
                            </li>
                          ) : (
                            (itemsMap[story.id] ?? []).map((item) => (
                              <li
                                key={item.id}
                                style={{
                                  display: "flex",
                                  gap: 10,
                                  padding: "5px 0",
                                }}
                              >
                                <span className="k" style={{ flexShrink: 0 }}>
                                  {item.source_name}
                                </span>
                                <span className="el m">
                                  {highlight(item.title, committed)}
                                </span>
                              </li>
                            ))
                          )}
                        </ul>
                      )}
                    </div>
                    <button
                      className="b g"
                      aria-expanded={isOpen}
                      onClick={() => void toggleRow(story.id)}
                      style={{ flexShrink: 0 }}
                    >
                      {story.source_count} {story.source_count === 1 ? "source" : "sources"}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </>
  );
}
