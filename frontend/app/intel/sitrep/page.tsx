"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useAI } from "@/lib/ai-context";
import { api } from "@/lib/api";
import type { SitrepListItem, SitrepResponse, WatchlistEntry } from "@/lib/types";

function formatDate(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function timeAgo(iso: string): string {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function groupByDate(items: SitrepListItem[]): { label: string; items: SitrepListItem[] }[] {
  const groups = new Map<string, SitrepListItem[]>();
  for (const item of items) {
    const label = formatDate(item.generated_at);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label)!.push(item);
  }
  return Array.from(groups.entries()).map(([label, items]) => ({ label, items }));
}

const CONF_BARS: Record<string, string> = {
  widely_reported: "bars b3",
  multiple: "bars b2",
  unconfirmed: "bars b1",
};

const DAYS_OPTIONS = [
  { value: 1, label: "Last 1 day" },
  { value: 3, label: "Last 3 days" },
  { value: 7, label: "Last 7 days" },
  { value: 30, label: "Last 30 days" },
];

export default function SitrepPage() {
  const { aiEnabled } = useAI();
  const [watchlist, setWatchlist] = useState<WatchlistEntry[]>([]);
  const [history, setHistory] = useState<SitrepListItem[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [report, setReport] = useState<SitrepResponse | null>(null);
  const [selectedWatchlistId, setSelectedWatchlistId] = useState<number | null>(null);
  const [days, setDays] = useState(7);
  const [generating, setGenerating] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    try {
      const items = await api.sitrep.history();
      setHistory(items);
      return items;
    } catch {
      return [];
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    fetch("/api/watchlist")
      .then((r) => r.json())
      .then((d: WatchlistEntry[]) => setWatchlist(d))
      .catch(() => {});

    loadHistory().then((items) => {
      if (items.length > 0) {
        const latest = items[0];
        setSelectedId(latest.id);
        api.sitrep.getById(latest.id).then(setReport).catch(() => {});
      }
    });
  }, [loadHistory]);

  async function loadSitrep(id: number) {
    setSelectedId(id);
    setError(null);
    try {
      const d = await api.sitrep.getById(id);
      setReport(d);
    } catch {
      setError("Failed to load report.");
    }
  }

  async function generate() {
    if (!aiEnabled) return;
    setGenerating(true);
    setError(null);
    try {
      const result = await api.sitrep.generate({ days, watchlist_id: selectedWatchlistId });
      setReport(result);
      if (result.id !== undefined) setSelectedId(result.id);
      await loadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
    }
  }

  function copyText(r: SitrepResponse): string {
    const topicLabel = r.watchlist_name || "All topics";
    return [
      `Situation Report — ${topicLabel}`,
      `Generated ${timeAgo(r.generated_at)} · ${r.story_count} stories`,
      "",
      r.situation,
      "",
      "Key developments:",
      ...r.key_developments.map((d) => `• ${d}`),
      r.key_entities.length ? `\nKey entities: ${r.key_entities.join(", ")}` : "",
      r.confidence_assessment ? `\nConfidence: ${r.confidence_assessment}` : "",
      r.gaps ? `\nGaps: ${r.gaps}` : "",
      r.recommended_focus ? `\nFocus: ${r.recommended_focus}` : "",
    ].filter((l) => l !== undefined).join("\n");
  }

  const groups = groupByDate(history);

  return (
    <>
      <div className="bar">
        <h1>Situation report</h1>
        <span className="sp" />
        <label>
          <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden" }}>Time window</span>
          <select
            className="b"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            style={{ height: 28, padding: "0 8px" }}
          >
            {DAYS_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </label>
        <label>
          <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden" }}>Topic</span>
          <select
            className="b"
            value={selectedWatchlistId ?? ""}
            onChange={(e) => setSelectedWatchlistId(e.target.value ? Number(e.target.value) : null)}
            style={{ height: 28, padding: "0 8px" }}
          >
            <option value="">All topics</option>
            {watchlist.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </label>
        {aiEnabled && (
          <button onClick={() => void generate()} disabled={generating} className="b p">
            <svg className="i" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M13 8a5 5 0 1 1-1.5-3.5M13 2v3h-3" />
            </svg>
            {generating ? "Writing…" : report ? "Regenerate" : "Generate"}
          </button>
        )}
      </div>

      <div className="cols" style={{ flex: 1 }}>
        {/* History sidebar */}
        <section
          aria-label="Report history"
          style={{ width: 220, flexShrink: 0, borderRight: "1px solid #1c1d20", display: "flex", flexDirection: "column" }}
        >
          <div className="scroll" style={{ flex: 1, padding: 8 }}>
            {historyLoading && (
              <p className="m s" style={{ padding: "8px 10px" }}>Loading…</p>
            )}
            {!historyLoading && history.length === 0 && (
              <p className="m s" style={{ padding: "8px 10px" }}>No reports yet</p>
            )}
            {groups.map(({ label, items }) => (
              <div key={label}>
                <p className="s f" style={{ padding: "10px 10px 4px" }}>{label}</p>
                {items.map((item) => (
                  <button
                    key={item.id}
                    className={selectedId === item.id ? "ses on" : "ses"}
                    onClick={() => void loadSitrep(item.id)}
                  >
                    <span className="el" style={{ width: "100%", fontWeight: 500 }}>
                      {formatTime(item.generated_at)}
                      {item.watchlist_name ? ` · ${item.watchlist_name}` : ""}
                    </span>
                    <span className="s f">{item.story_count} stories</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </section>

        {/* Report content */}
        <div className="scroll" style={{ flex: 1 }}>
          {!aiEnabled && (
            <div style={{ maxWidth: 380, margin: "140px auto", textAlign: "center", padding: "0 20px" }}>
              <h2 style={{ fontSize: 16, fontWeight: 600 }}>Situation reports need AI</h2>
              <p className="m" style={{ margin: "6px 0 16px" }}>
                AI features are off. Turn them on to write a report from your stories.
              </p>
              <Link href="/settings" className="b p" style={{ display: "inline-flex", alignItems: "center" }}>
                Turn on AI features
              </Link>
            </div>
          )}

          {aiEnabled && !report && !generating && (
            <div style={{ maxWidth: 380, margin: "140px auto", textAlign: "center", padding: "0 20px" }}>
              <p className="m">
                {history.length === 0
                  ? "No reports yet. Hit Generate to write your first sitrep."
                  : "Select a report from the history."}
              </p>
            </div>
          )}

          {aiEnabled && generating && (
            <div style={{ maxWidth: 760, margin: "0 auto", padding: "40px 24px" }}>
              {[1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  style={{ height: 20, borderRadius: 4, background: "#17181a", marginBottom: 10, width: `${60 + (i % 3) * 15}%`, opacity: 0.6 }}
                />
              ))}
            </div>
          )}

          {aiEnabled && !generating && report && (
            <article style={{ maxWidth: 760, margin: "0 auto", padding: "40px 24px 56px" }}>
              <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
                <p className="s f num">
                  {new Date(report.generated_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}
                  {", "}
                  {formatTime(report.generated_at)}
                  {" · "}{report.story_count} stories
                </p>
                <button
                  onClick={() => { void navigator.clipboard.writeText(copyText(report)); }}
                  className="b g"
                  style={{ flexShrink: 0 }}
                >
                  Copy text
                </button>
              </div>

              <h2 style={{ marginTop: 6, fontSize: 26, lineHeight: "33px", fontWeight: 600, letterSpacing: "-.022em" }}>
                {report.watchlist_name ? `${report.watchlist_name} — situation report` : "Situation report — all topics"}
              </h2>

              {error && (
                <p style={{ marginTop: 12, fontSize: 13, color: "var(--danger-text)" }}>{error}</p>
              )}

              <p style={{ marginTop: 14, fontSize: 15, lineHeight: "24px", color: "#d6d8dc" }}>
                {report.situation}
              </p>

              {report.key_developments.length > 0 && (
                <>
                  <h3 style={{ marginTop: 30, fontSize: 14, fontWeight: 600 }}>Key developments</h3>
                  <ol className="dev" style={{ marginTop: 4 }}>
                    {report.key_developments.map((dev, i) => {
                      const conf = i === 0 ? "widely_reported" : i < 2 ? "multiple" : "unconfirmed";
                      return (
                        <li key={i}>
                          <span style={{ paddingTop: 4 }}>
                            <svg className={CONF_BARS[conf]} viewBox="0 0 14 14" aria-hidden="true">
                              <rect x="1" y="8" width="3" height="5" rx="1" />
                              <rect x="5.5" y="5" width="3" height="8" rx="1" />
                              <rect x="10" y="1" width="3" height="12" rx="1" />
                            </svg>
                          </span>
                          <span style={{ flex: 1, fontSize: 14, lineHeight: "22px" }}>{dev}</span>
                        </li>
                      );
                    })}
                  </ol>
                </>
              )}

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(260px, 100%), 1fr))", gap: "26px 32px", marginTop: 30 }}>
                {report.confidence_assessment && (
                  <section>
                    <h3 style={{ fontSize: 14, fontWeight: 600 }}>Confidence</h3>
                    <p className="m" style={{ marginTop: 6, fontSize: 14, lineHeight: "22px" }}>{report.confidence_assessment}</p>
                  </section>
                )}
                {report.gaps && (
                  <section>
                    <h3 style={{ fontSize: 14, fontWeight: 600 }}>What we don&apos;t know</h3>
                    <p className="m" style={{ marginTop: 6, fontSize: 14, lineHeight: "22px" }}>{report.gaps}</p>
                  </section>
                )}
                {report.recommended_focus && (
                  <section>
                    <h3 style={{ fontSize: 14, fontWeight: 600 }}>Watch next</h3>
                    <p className="m" style={{ marginTop: 6, fontSize: 14, lineHeight: "22px" }}>{report.recommended_focus}</p>
                  </section>
                )}
                {report.key_entities.length > 0 && (
                  <section>
                    <h3 style={{ fontSize: 14, fontWeight: 600 }}>Key entities</h3>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 10 }}>
                      {report.key_entities.map((e) => (
                        <Link key={e} href={`/intel/entity/${encodeURIComponent(e)}`} className="t">{e}</Link>
                      ))}
                    </div>
                  </section>
                )}
              </div>

              <p className="s f" style={{ marginTop: 32, paddingTop: 16, borderTop: "1px solid #1c1d20" }}>
                AI-generated. Verify facts with primary sources before acting on this content.
              </p>
            </article>
          )}
        </div>
      </div>
    </>
  );
}
