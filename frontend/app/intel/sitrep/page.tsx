"use client";
import { useEffect, useState } from "react";
import { useAI } from "@/lib/ai-context";

interface WatchlistEntry {
  id: number;
  name: string;
}

interface SitrepReport {
  id: number;
  generated_at: string;
  topic: string | null;
  content: string;
  story_count: number;
}

const plane: React.CSSProperties = {
  background: "var(--plane)",
  borderRadius: "var(--r-plane)",
  boxShadow: "0 1px 2px #00000066, 0 10px 30px -12px #00000080",
};

function timeAgo(iso: string): string {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export default function SitrepPage() {
  const { aiEnabled } = useAI();
  const [watchlist, setWatchlist] = useState<WatchlistEntry[]>([]);
  const [reports, setReports] = useState<SitrepReport[]>([]);
  const [selectedTopic, setSelectedTopic] = useState<string>("");
  const [selectedReport, setSelectedReport] = useState<SitrepReport | null>(null);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/watchlist").then((r) => r.json()).then((d: WatchlistEntry[]) => setWatchlist(d)).catch(() => {});
    fetch("/api/intel/sitrep").then((r) => r.json()).then((d: SitrepReport[]) => setReports(d)).catch(() => {});
  }, []);

  async function generate() {
    if (!aiEnabled) return;
    setGenerating(true);
    setError(null);
    try {
      const body: { topic?: string } = {};
      if (selectedTopic) body.topic = selectedTopic;
      const r = await fetch("/api/intel/sitrep", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!r.ok) {
        const d = await r.json() as { detail?: string };
        throw new Error(d.detail ?? "Unknown error");
      }
      const report = await r.json() as SitrepReport;
      setReports((prev) => [report, ...prev]);
      setSelectedReport(report);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
    }
  }

  return (
    <div style={{ maxWidth: 1280, margin: "0 auto" }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 20, alignItems: "flex-start" }}>
        {/* Write new report aside */}
        <aside style={{ flex: "1 1 300px", minWidth: 0 }}>
          <div style={{ ...plane, padding: 20 }}>
            <h2 style={{ fontSize: 15, fontWeight: 600, margin: "0 0 16px" }}>Write a new report</h2>

            {!aiEnabled ? (
              <div style={{ fontSize: 14, color: "var(--ink-muted)", lineHeight: 1.6 }}>
                Enable AI mode (toggle in nav) to generate situation reports.
              </div>
            ) : (
              <>
                <label style={{ display: "block", fontSize: 13, color: "var(--ink-muted)", marginBottom: 6 }}>
                  Topic (optional)
                </label>
                <select
                  value={selectedTopic}
                  onChange={(e) => setSelectedTopic(e.target.value)}
                  className="field"
                  style={{ marginBottom: 14 }}
                >
                  <option value="">All topics</option>
                  {watchlist.map((w) => (
                    <option key={w.id} value={w.name}>{w.name}</option>
                  ))}
                </select>

                {error && (
                  <div style={{ fontSize: 13, color: "var(--danger-text)", marginBottom: 10, padding: "8px 12px", background: "rgba(201,52,67,0.1)", borderRadius: "var(--r-plane)" }}>
                    {error}
                  </div>
                )}

                <button
                  onClick={() => void generate()}
                  disabled={generating}
                  className="btn-accent"
                  style={{ width: "100%", height: 40 }}
                >
                  {generating ? "Generating…" : "Generate sitrep"}
                </button>

                <p style={{ fontSize: 12, color: "var(--ink-muted)", margin: "10px 0 0", lineHeight: 1.5 }}>
                  Generates a structured situation report from stories collected in the last 24 hours.
                </p>
              </>
            )}

            {reports.length > 0 && (
              <div style={{ marginTop: 20, paddingTop: 20, borderTop: "1px solid var(--line)" }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: "var(--ink-muted)", textTransform: "uppercase" as const, letterSpacing: "0.08em", marginBottom: 10 }}>
                  Past reports
                </div>
                {reports.slice(0, 10).map((r) => (
                  <div
                    key={r.id}
                    onClick={() => setSelectedReport(selectedReport?.id === r.id ? null : r)}
                    style={{
                      padding: "8px 10px",
                      borderRadius: "var(--r-plane)",
                      cursor: "pointer",
                      marginBottom: 4,
                      background: selectedReport?.id === r.id ? "var(--plane-raised)" : "transparent",
                      border: selectedReport?.id === r.id ? "1px solid var(--line)" : "1px solid transparent",
                    }}
                  >
                    <div style={{ fontSize: 13, fontWeight: 500 }}>{r.topic ?? "All topics"}</div>
                    <div style={{ fontSize: 12, color: "var(--ink-muted)", marginTop: 2 }}>
                      {timeAgo(r.generated_at)} · {r.story_count} stories
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>

        {/* Report display */}
        <section style={{ flex: "999 1 600px", minWidth: 0 }}>
          {!selectedReport && !generating && (
            <div style={{ ...plane, padding: "60px 32px", textAlign: "center", color: "var(--ink-muted)" }}>
              {reports.length === 0
                ? "No reports yet. Generate your first sitrep using the panel on the left."
                : "Select a report from the list to view it."}
            </div>
          )}

          {generating && (
            <div style={{ ...plane, padding: 32 }}>
              {[1, 2, 3, 4].map((i) => (
                <div key={i} style={{
                  height: 20, borderRadius: 4, background: "var(--plane-raised)",
                  marginBottom: 10, width: `${60 + (i % 3) * 15}%`, opacity: 0.6,
                }} />
              ))}
            </div>
          )}

          {selectedReport && !generating && (
            <div style={{ ...plane, padding: 28 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 20, flexWrap: "wrap", gap: 8 }}>
                <div>
                  <h1 style={{ fontSize: 20, fontWeight: 600, margin: "0 0 4px" }}>
                    {selectedReport.topic ? `Sitrep: ${selectedReport.topic}` : "Situation Report — All Topics"}
                  </h1>
                  <p style={{ fontSize: 13, color: "var(--ink-muted)", margin: 0 }}>
                    Generated {timeAgo(selectedReport.generated_at)} · based on {selectedReport.story_count} stories
                  </p>
                </div>
                <button
                  onClick={() => {
                    void navigator.clipboard.writeText(selectedReport.content);
                  }}
                  className="btn-ghost"
                  style={{ height: 32, padding: "0 14px", fontSize: 13 }}
                >
                  Copy text
                </button>
              </div>
              <div style={{ fontSize: 14, lineHeight: 1.75, color: "var(--ink)", whiteSpace: "pre-wrap" }}>
                {selectedReport.content}
              </div>
              <p style={{ fontSize: 11, color: "var(--ink-muted)", margin: "20px 0 0", paddingTop: 16, borderTop: "1px solid var(--line)" }}>
                AI-generated summary. Verify facts with primary sources before acting on this content.
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
