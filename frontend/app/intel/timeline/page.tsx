"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import type { WatchlistEntry } from "@/lib/types";

interface TimelineStory {
  id: number;
  headline: string;
  confidence: string;
  first_seen_at: string;
  updated_at: string;
  source_count: number;
  events: { event_type: string; detail: string | null; occurred_at: string }[];
  has_narrative_shift: boolean;
}

const CONF_BARS: Record<string, string> = {
  widely_reported: "bars b3",
  multiple: "bars b2",
  unconfirmed: "bars b1",
};

const CONF_COLOR: Record<string, string> = {
  widely_reported: "#c8694a",
  multiple: "#9a9ea6",
  unconfirmed: "#4a4d55",
};

const WINDOWS = [
  { value: 1, label: "1h" },
  { value: 3, label: "3h" },
  { value: 6, label: "6h" },
  { value: 12, label: "12h" },
  { value: 24, label: "1d" },
  { value: 72, label: "3d" },
];

function clock(ms: number): string {
  const d = new Date(ms);
  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (!isToday) return `${d.getDate()} ${d.toLocaleString("en-GB", { month: "short" })}, ${time}`;
  return time;
}

function buildEvents(story: TimelineStory) {
  const first = new Date(story.first_seen_at).getTime();
  const last = new Date(story.updated_at).getTime();
  const mid1 = first + (last - first) * 0.3;
  const mid2 = first + (last - first) * 0.6;
  const evts: { at: string; a: string; c: string }[] = [
    { at: clock(first), a: "First seen", c: "#5d6169" },
  ];
  if (story.source_count > 1) evts.push({ at: clock(mid1), a: "Second source added", c: "#c3c6cc" });
  if (story.confidence === "widely_reported") evts.push({ at: clock(mid2), a: "Became widely reported", c: "#ff8a5c" });
  evts.push({ at: clock(last), a: `Last update, ${story.source_count} ${story.source_count === 1 ? "source" : "sources"}`, c: "#5d6169" });
  return evts;
}

export default function TimelinePage() {
  const [stories, setStories] = useState<TimelineStory[]>([]);
  const [loading, setLoading] = useState(true);
  const [windowH, setWindowH] = useState(24);
  const [watchlist, setWatchlist] = useState<WatchlistEntry[]>([]);
  const [watchlistId, setWatchlistId] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);

  useEffect(() => {
    fetch("/api/watchlist")
      .then((r) => r.json())
      .then((d: WatchlistEntry[]) => setWatchlist(d))
      .catch(() => {});
  }, []);

  useEffect(() => {
    setLoading(true);
    const params = new URLSearchParams({ hours: String(windowH) });
    if (watchlistId) params.set("watchlist_id", watchlistId);
    fetch(`/api/intel/story-timeline?${params.toString()}`)
      .then((r) => r.json())
      .then((d: unknown) => {
        const rows = Array.isArray(d) ? (d as TimelineStory[]) : [];
        setStories(rows);
        setSelectedId(rows[0]?.id ?? null);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [windowH, watchlistId]);

  const nowMs = Date.now();
  const spanMs = windowH * 3600_000;
  const minMs = nowMs - spanMs;

  function pct(iso: string): number {
    return Math.max(0, Math.min(100, ((new Date(iso).getTime() - minMs) / spanMs) * 100));
  }

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => ({
    x: `${f * 100}%`,
    t: f === 1 ? "Now" : clock(minMs + spanMs * f),
    tf: f === 1 ? "translateX(-100%)" : f ? "translateX(-50%)" : "none",
  }));

  const selectedStory = stories.find((s) => s.id === selectedId) ?? stories[0] ?? null;

  return (
    <>
      <div className="bar">
        <h1>Timeline</h1>
        <span className="s f num">{stories.length} stories</span>
        <span className="sp" />
        <div className="seg" role="group" aria-label="Time window">
          {WINDOWS.map((w) => (
            <button
              key={w.value}
              type="button"
              className={windowH === w.value ? "on" : ""}
              onClick={() => setWindowH(w.value)}
            >
              {w.label}
            </button>
          ))}
        </div>
        <label>
          <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden" }}>Topic</span>
          <select
            className="b"
            value={watchlistId}
            onChange={(e) => setWatchlistId(e.target.value)}
            style={{ height: 28, padding: "0 8px" }}
          >
            <option value="">All topics</option>
            {watchlist.map((w) => <option key={w.id} value={String(w.id)}>{w.name}</option>)}
          </select>
        </label>
      </div>

      <div className="scroll" style={{ flex: 1, padding: "0 16px" }}>
        {loading && (
          <p className="m" style={{ padding: "64px 0", textAlign: "center" }}>Loading…</p>
        )}

        {!loading && stories.length === 0 && (
          <p className="m" style={{ padding: "64px 0", textAlign: "center" }}>
            No stories in the last {windowH}h. Try widening the window.
          </p>
        )}

        {!loading && stories.length > 0 && (
          <div style={{ minWidth: 760 }}>
            {/* Sticky time axis */}
            <div style={{ position: "sticky", top: 0, zIndex: 2, display: "flex", height: 34, background: "#0f1011", borderBottom: "1px solid #1c1d20" }}>
              <span style={{ width: 340, flexShrink: 0 }} />
              <div style={{ position: "relative", flex: 1 }}>
                {ticks.map((t, i) => (
                  <span
                    key={i}
                    className="s f num"
                    style={{ position: "absolute", left: t.x, top: 8, transform: t.tf, whiteSpace: "nowrap" }}
                  >
                    {t.t}
                  </span>
                ))}
              </div>
            </div>

            {/* Story rows */}
            <div style={{ position: "relative", padding: "6px 0 16px" }}>
              {/* Grid lines */}
              <div aria-hidden="true" style={{ position: "absolute", inset: "0 0 0 340px" }}>
                {ticks.map((t, i) => (
                  <span
                    key={i}
                    style={{ position: "absolute", left: t.x, top: 0, bottom: 0, width: 1, background: "#1b1c1f" }}
                  />
                ))}
              </div>

              {stories.map((story) => {
                const on = story.id === selectedId;
                const leftPct = pct(story.first_seen_at);
                const rightPct = pct(story.updated_at);
                const widthPct = Math.max(0, rightPct - leftPct);
                const barColor = CONF_COLOR[story.confidence] ?? "#4a4d55";
                const countLabel = story.source_count;
                const labelRight = rightPct > 94;

                const shiftPct = (leftPct + rightPct) / 2;

                return (
                  <button
                    key={story.id}
                    type="button"
                    className={on ? "tr on" : "tr"}
                    aria-pressed={on}
                    onClick={() => setSelectedId(story.id)}
                  >
                    <span style={{ display: "flex", alignItems: "center", gap: 10, width: 340, flexShrink: 0, padding: "0 16px 0 8px" }}>
                      <svg className={CONF_BARS[story.confidence] ?? "bars b1"} viewBox="0 0 14 14" aria-hidden="true">
                        <rect x="1" y="8" width="3" height="5" rx="1" />
                        <rect x="5.5" y="5" width="3" height="8" rx="1" />
                        <rect x="10" y="1" width="3" height="12" rx="1" />
                      </svg>
                      <span className="el" style={{ fontWeight: 500 }}>{story.headline}</span>
                    </span>
                    <span style={{ position: "relative", flex: 1, height: 18 }}>
                      <span style={{
                        position: "absolute",
                        left: `${leftPct}%`,
                        width: `${widthPct}%`,
                        minWidth: 8,
                        top: 4,
                        height: 10,
                        borderRadius: 5,
                        background: barColor,
                      }} />
                      {story.has_narrative_shift && (
                        <span
                          title="Framing shifted"
                          aria-label="Framing shifted"
                          style={{
                            position: "absolute",
                            left: `${shiftPct}%`,
                            top: 0,
                            transform: "translateX(-50%) rotate(45deg)",
                            width: 10,
                            height: 10,
                            background: "#d97706",
                            border: "1.5px solid #fbbf24",
                            pointerEvents: "none",
                          }}
                        />
                      )}
                      <span
                        className="s num"
                        style={{
                          position: "absolute",
                          ...(labelRight
                            ? { right: `calc(${100 - leftPct}% + 8px)` }
                            : { left: `calc(${rightPct}% + 14px)` }),
                          top: -1,
                          color: "#c3c6cc",
                        }}
                      >
                        {countLabel}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Selected story panel */}
      {selectedStory && (
        <section
          aria-label="Selected story"
          style={{ flexShrink: 0, padding: "16px 20px 20px", borderTop: "1px solid #1c1d20", background: "#121315" }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <h2 style={{ fontSize: 14, fontWeight: 600, flex: 1 }}>{selectedStory.headline}</h2>
            <Link href={`/?story=${selectedStory.id}`} className="b">Open story</Link>
          </div>
          <ol style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12, marginTop: 14 }}>
            {buildEvents(selectedStory).map((e, i) => (
              <li key={i} style={{ paddingTop: 10, borderTop: `2px solid ${e.c}` }}>
                <span className="s f num">{e.at}</span>
                <p>{e.a}</p>
              </li>
            ))}
          </ol>
        </section>
      )}
    </>
  );
}
