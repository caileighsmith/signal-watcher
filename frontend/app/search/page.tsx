"use client";
import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import type { ItemResponse, StoryResponse, StoryWithItems, WatchlistEntry } from "@/lib/types";
import { confidenceStyle } from "@/components/ConfidenceCell";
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
    pattern.test(part) ? (
      <mark key={i} style={{ background: "#a5c5c9", color: "#14191c", borderRadius: 3 }}>
        {part}
      </mark>
    ) : (
      part
    )
  );
}

const plane: React.CSSProperties = {
  background: "var(--plane)",
  borderRadius: "var(--r-plane)",
  boxShadow: "0 1px 2px #00000066, 0 10px 30px -12px #00000080",
};

const thBase: React.CSSProperties = {
  padding: "10px 16px",
  fontSize: 12,
  fontWeight: 500,
  color: "var(--ink-muted)",
  borderBottom: "1px solid var(--line)",
  textAlign: "left" as const,
  background: "var(--plane-raised)",
  whiteSpace: "nowrap" as const,
};

const tdBase: React.CSSProperties = {
  padding: "10px 16px",
  borderBottom: "1px solid var(--line)",
  verticalAlign: "middle" as const,
};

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

  const runSearch = useCallback(async (q: string) => {
    if (!q.trim()) { setResults([]); setTotal(0); setSynthesis(null); return; }
    setLoading(true);
    setSynthesis(null);
    try {
      const sp = new URLSearchParams({ q, limit: "100" });
      if (watchlistId) sp.set("watchlist_id", watchlistId);
      if (fromDate) sp.set("from_date", new Date(fromDate).toISOString());
      if (toDate) sp.set("to_date", new Date(toDate).toISOString());
      const data = await fetch(`/api/search?${sp}`).then((r) => r.json()) as {
        results?: StoryResponse[]; total?: number;
      };
      const hits = data.results ?? [];
      setResults(hits);
      setTotal(data.total ?? 0);
      if (hits.length > 0 && aiEnabled) {
        setSynthLoading(true);
        fetch("/api/intel/search/synthesise", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query: q, story_ids: hits.slice(0, 10).map((s) => s.id) }),
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((d: { synthesis?: string } | null) => { if (d?.synthesis) setSynthesis(d.synthesis); })
          .catch(() => {})
          .finally(() => setSynthLoading(false));
      }
    } catch { setResults([]); }
    finally { setLoading(false); }
  }, [watchlistId, fromDate, toDate, aiEnabled]);

  useEffect(() => {
    if (committed) {
      void runSearch(committed);
      router.replace(`/search?q=${encodeURIComponent(committed)}`, { scroll: false });
    }
  }, [committed, runSearch, router]);

  function submit(e: React.FormEvent) { e.preventDefault(); setCommitted(query); }

  async function toggleRow(id: number) {
    if (expandedId === id) { setExpandedId(null); return; }
    if (!itemsMap[id]) {
      setFetchingId(id);
      try {
        const d = await fetch(`/api/stories/${id}`).then((r) => r.json()) as StoryWithItems;
        setItemsMap((prev) => ({ ...prev, [id]: d.items ?? [] }));
      } finally { setFetchingId(null); }
    }
    setExpandedId(id);
  }

  const watchlistNames = Object.fromEntries(watchlist.map((w) => [w.id, w.name]));

  return (
    <div style={{ maxWidth: 1280, margin: "0 auto" }}>
      {/* Search form */}
      <form
        onSubmit={submit}
        className="glass"
        style={{
          display: "flex", flexWrap: "wrap", gap: 8,
          padding: "12px 16px", borderRadius: "var(--r-panel)",
          marginBottom: 20, alignItems: "center",
        }}
      >
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search stories and articles…"
          className="field"
          style={{ flex: "999 1 320px" }}
        />
        <select
          value={watchlistId}
          onChange={(e) => { setWatchlistId(e.target.value); setCommitted(query); }}
          className="field"
          style={{ flex: "1 1 200px" }}
        >
          <option value="">All topics</option>
          {watchlist.map((w) => <option key={w.id} value={String(w.id)}>{w.name}</option>)}
        </select>
        <input type="date" value={fromDate} onChange={(e) => { setFromDate(e.target.value); setCommitted(query); }}
          className="field" style={{ flex: "1 1 120px" }} title="From date" />
        <input type="date" value={toDate} onChange={(e) => { setToDate(e.target.value); setCommitted(query); }}
          className="field" style={{ flex: "1 1 120px" }} title="To date" />
        <button type="submit" className="btn-accent">Search</button>
      </form>

      {/* Two-column layout */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 20, alignItems: "flex-start" }}>
        {/* Results */}
        <section style={{ flex: "999 1 640px", minWidth: 0 }}>
          {loading && <p style={{ color: "var(--ink-muted)", padding: "24px 0" }}>Searching…</p>}

          {!loading && committed && (
            <p style={{ fontSize: 13, color: "var(--ink-muted)", marginBottom: 12 }}>
              {total === 0 ? "No results" : `${total} result${total !== 1 ? "s" : ""}`} for{" "}
              <span style={{ color: "var(--ink)" }}>"{committed}"</span>
            </p>
          )}

          {!loading && committed && results.length === 0 && (
            <p style={{ color: "var(--ink-muted)", textAlign: "center", padding: "48px 0" }}>
              Nothing collected matches that. Try a shorter word, or widen the topic and dates.
            </p>
          )}

          {results.length > 0 && (
            <div style={{ ...plane, overflow: "hidden" }}>
              <div style={{ overflowX: "auto" }}>
                <table className="feed-table">
                  <thead>
                    <tr>
                      <th style={{ ...thBase, width: 110 }}>Confidence</th>
                      <th style={thBase}>Story</th>
                      <th style={{ ...thBase, width: 72, textAlign: "right" }}>Sources</th>
                      <th style={{ ...thBase, width: 110 }}>Topic</th>
                      <th style={{ ...thBase, width: 80, textAlign: "right" }}>Updated</th>
                    </tr>
                  </thead>
                  <tbody>
                    {results.flatMap((story) => {
                      const isExpanded = expandedId === story.id;
                      const topicNames = story.matched_watchlist_ids
                        .map((id) => watchlistNames[id]).filter(Boolean).join(", ");
                      const cs = confidenceStyle(story.confidence);
                      const rows = [
                        <tr key={story.id} onClick={() => void toggleRow(story.id)} style={{ cursor: "pointer" }}>
                          <td style={tdBase}>
                            <span style={{
                              display: "inline-block", padding: "2px 8px",
                              borderRadius: "var(--r-field)", fontSize: 12,
                              background: cs.background, color: cs.color,
                              border: cs.background === "transparent" ? "1px solid var(--line)" : "none",
                            }}>
                              {CONF_LABEL[story.confidence] ?? story.confidence}
                            </span>
                          </td>
                          <td style={{ ...tdBase, lineHeight: 1.4 }}>
                            <span style={{ fontSize: 14 }}>{highlight(story.headline, committed)}</span>
                            {story.entities.length > 0 && (
                              <div style={{ marginTop: 4, display: "flex", flexWrap: "wrap", gap: "2px 12px" }}>
                                {story.entities.slice(0, 5).map((e) => (
                                  <Link key={e.name} href={`/intel/entity/${encodeURIComponent(e.name)}`}
                                    onClick={(ev) => ev.stopPropagation()}
                                    style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                                    {e.name}
                                  </Link>
                                ))}
                              </div>
                            )}
                          </td>
                          <td style={{ ...tdBase, textAlign: "right" }}>
                            <span style={{ fontSize: 17, fontWeight: 600 }}>{story.source_count}</span>
                          </td>
                          <td style={{ ...tdBase, fontSize: 13, color: "var(--ink-muted)" }}>{topicNames}</td>
                          <td style={{ ...tdBase, textAlign: "right", fontSize: 13, color: "var(--ink-muted)", whiteSpace: "nowrap" }}>
                            {timeAgo(story.updated_at)}
                          </td>
                        </tr>,
                      ];
                      if (isExpanded) {
                        rows.push(
                          <tr key={`${story.id}-exp`}>
                            <td colSpan={5} style={{
                              padding: "12px 16px", background: "var(--plane-raised)",
                              borderBottom: "1px solid var(--line)",
                            }}>
                              {fetchingId === story.id ? (
                                <p style={{ fontSize: 13, color: "var(--ink-muted)" }}>Loading sources…</p>
                              ) : (itemsMap[story.id] ?? []).length === 0 ? (
                                <p style={{ fontSize: 13, color: "var(--ink-muted)" }}>No sources found.</p>
                              ) : (
                                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                  {(itemsMap[story.id] ?? []).map((item) => (
                                    <a key={item.id} href={item.url} target="_blank" rel="noopener noreferrer"
                                      style={{ display: "flex", alignItems: "center", gap: 8, textDecoration: "none" }}>
                                      <span style={{
                                        fontSize: 12, color: "var(--ink-muted)", background: "var(--plane-sunk)",
                                        padding: "1px 8px", borderRadius: "var(--r-field)", flexShrink: 0,
                                      }}>
                                        {item.source_name}
                                      </span>
                                      <span style={{
                                        fontSize: 13, color: "var(--ink)", flex: 1,
                                        whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                                      }}>
                                        {highlight(item.title, committed)}
                                      </span>
                                    </a>
                                  ))}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      }
                      return rows;
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {!committed && !loading && (
            <p style={{ color: "var(--ink-muted)", textAlign: "center", paddingTop: 60 }}>
              Search across all collected stories and article text
            </p>
          )}
        </section>

        {/* AI aside */}
        {(synthLoading || synthesis) && !loading && (
          <aside style={{ flex: "1 1 340px", minWidth: 0 }}>
            <div style={{ ...plane, padding: 20 }}>
              <h2 style={{ fontSize: 15, fontWeight: 600, marginTop: 0, marginBottom: 12 }}>
                What your stories say
              </h2>
              {synthLoading && !synthesis ? (
                <p style={{ color: "var(--ink-muted)", fontSize: 14, margin: 0 }}>Analysing results…</p>
              ) : (
                <>
                  <p style={{ fontSize: 14, lineHeight: 1.6, color: "var(--ink)", margin: 0 }}>{synthesis}</p>
                  <p style={{ marginTop: 12, marginBottom: 0, fontSize: 12, color: "var(--ink-muted)" }}>
                    AI-generated summary. Verify with the sources above.
                  </p>
                </>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
