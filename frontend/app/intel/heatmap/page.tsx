"use client";
import { useEffect, useState } from "react";

interface HeatmapData {
  sources: string[];
  days: string[];
  matrix: number[][];
}

const plane: React.CSSProperties = {
  background: "var(--plane)",
  borderRadius: "var(--r-plane)",
  boxShadow: "0 1px 2px #00000066, 0 10px 30px -12px #00000080",
};

const HEAT_STOPS = [
  { max: 0,   bg: "var(--plane-sunk)",      text: "var(--ink-muted)" },
  { max: 5,   bg: "#1a3040",                text: "var(--ink-muted)" },
  { max: 20,  bg: "#1e4a5a",                text: "var(--ink)" },
  { max: 60,  bg: "#2a7a8a",                text: "var(--ink)" },
  { max: Infinity, bg: "#a5c5c9",           text: "#14191c" },
];

function heatStyle(val: number): React.CSSProperties {
  const stop = HEAT_STOPS.find((s) => val <= s.max) ?? HEAT_STOPS[HEAT_STOPS.length - 1];
  return { background: stop.bg, color: stop.text };
}

const WINDOWS = [7, 14, 30, 90];

export default function HeatmapPage() {
  const [data, setData] = useState<HeatmapData | null>(null);
  const [loading, setLoading] = useState(true);
  const [windowDays, setWindowDays] = useState(14);
  const [hoveredCell, setHoveredCell] = useState<{ source: string; day: string; val: number } | null>(null);

  useEffect(() => {
    setLoading(true);
    fetch(`/api/intel/heatmap?days=${windowDays}`)
      .then((r) => r.json())
      .then((d: HeatmapData) => { setData(d); setLoading(false); })
      .catch(() => setLoading(false));
  }, [windowDays]);

  function formatDay(iso: string): string {
    const d = new Date(iso);
    return d.toLocaleDateString([], { month: "short", day: "numeric" });
  }

  const maxVal = data ? Math.max(1, ...data.matrix.flat()) : 1;

  return (
    <div style={{ maxWidth: 1280, margin: "0 auto" }}>
      {/* Filter bar */}
      <div className="glass" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12, padding: "10px 16px", borderRadius: "var(--r-pill)", marginBottom: 16 }}>
        <div style={{ display: "inline-flex", padding: 3, borderRadius: "var(--r-pill)", background: "var(--plane-raised)" }}>
          {WINDOWS.map((d) => (
            <button key={d} type="button" onClick={() => setWindowDays(d)} style={{
              height: 28, padding: "0 14px", border: 0, borderRadius: "var(--r-pill)",
              background: windowDays === d ? "var(--glass-selected)" : "transparent",
              color: windowDays === d ? "var(--ink)" : "var(--ink-muted)",
              fontWeight: 500, fontSize: 13, cursor: "pointer",
            }}>
              {d}d
            </button>
          ))}
        </div>
        <span style={{ fontSize: 13, color: "var(--ink-muted)" }}>
          Activity heatmap — items collected per source per day
        </span>
        {hoveredCell && (
          <span style={{ marginLeft: "auto", fontSize: 13, color: "var(--ink)" }}>
            {hoveredCell.source} · {hoveredCell.day}: <strong>{hoveredCell.val}</strong> items
          </span>
        )}
      </div>

      {loading && <div style={{ ...plane, padding: 32, textAlign: "center", color: "var(--ink-muted)" }}>Loading heatmap…</div>}

      {!loading && !data && (
        <div style={{ ...plane, padding: 32, textAlign: "center", color: "var(--ink-muted)" }}>
          No data available. Start collecting first.
        </div>
      )}

      {!loading && data && (
        <div style={{ ...plane, overflow: "auto" }}>
          <table style={{ borderCollapse: "collapse", minWidth: "100%" }}>
            <thead>
              <tr>
                <th style={{
                  padding: "8px 12px", textAlign: "left", fontSize: 12, fontWeight: 500,
                  color: "var(--ink-muted)", background: "var(--plane-raised)",
                  borderBottom: "1px solid var(--line)", position: "sticky", left: 0, zIndex: 1,
                  whiteSpace: "nowrap",
                }}>
                  Source
                </th>
                {data.days.map((day) => (
                  <th key={day} style={{
                    padding: "8px 6px", textAlign: "center", fontSize: 11, fontWeight: 500,
                    color: "var(--ink-muted)", background: "var(--plane-raised)",
                    borderBottom: "1px solid var(--line)", whiteSpace: "nowrap", minWidth: 44,
                  }}>
                    {formatDay(day)}
                  </th>
                ))}
                <th style={{
                  padding: "8px 12px", textAlign: "right", fontSize: 12, fontWeight: 500,
                  color: "var(--ink-muted)", background: "var(--plane-raised)",
                  borderBottom: "1px solid var(--line)", whiteSpace: "nowrap",
                }}>
                  Total
                </th>
              </tr>
            </thead>
            <tbody>
              {data.sources.map((source, si) => {
                const row = data.matrix[si] ?? [];
                const rowTotal = row.reduce((a, b) => a + b, 0);
                return (
                  <tr key={source}>
                    <td style={{
                      padding: "8px 12px", fontSize: 13, fontWeight: 500,
                      borderBottom: "1px solid var(--line)", background: "var(--plane-raised)",
                      position: "sticky", left: 0, zIndex: 1, whiteSpace: "nowrap",
                    }}>
                      {source}
                    </td>
                    {data.days.map((day, di) => {
                      const val = row[di] ?? 0;
                      const hs = heatStyle(val);
                      return (
                        <td
                          key={day}
                          onMouseEnter={() => setHoveredCell({ source, day: formatDay(day), val })}
                          onMouseLeave={() => setHoveredCell(null)}
                          style={{
                            ...hs,
                            padding: "6px",
                            textAlign: "center",
                            fontSize: 12,
                            fontWeight: val > 0 ? 500 : 400,
                            borderBottom: "1px solid var(--line)",
                            cursor: "default",
                            transition: "opacity 0.1s",
                            opacity: hoveredCell && hoveredCell.source !== source && hoveredCell.day !== formatDay(day) ? 0.6 : 1,
                            minWidth: 44,
                          }}
                        >
                          {val > 0 ? val : ""}
                        </td>
                      );
                    })}
                    <td style={{
                      padding: "8px 12px", textAlign: "right", fontSize: 17, fontWeight: 600,
                      borderBottom: "1px solid var(--line)", color: rowTotal > 0 ? "var(--ink)" : "var(--ink-muted)",
                    }}>
                      {rowTotal.toLocaleString()}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td style={{ padding: "8px 12px", fontSize: 12, fontWeight: 500, color: "var(--ink-muted)", background: "var(--plane-raised)", position: "sticky", left: 0, borderTop: "1px solid var(--line)" }}>
                  Total
                </td>
                {data.days.map((day, di) => {
                  const colTotal = data.sources.reduce((sum, _, si) => sum + (data.matrix[si]?.[di] ?? 0), 0);
                  return (
                    <td key={day} style={{ padding: "6px", textAlign: "center", fontSize: 12, fontWeight: 600, color: "var(--ink)", borderTop: "1px solid var(--line)", background: "var(--plane-raised)" }}>
                      {colTotal > 0 ? colTotal : ""}
                    </td>
                  );
                })}
                <td style={{ padding: "8px 12px", textAlign: "right", fontSize: 17, fontWeight: 700, borderTop: "1px solid var(--line)", background: "var(--plane-raised)" }}>
                  {data.matrix.flat().reduce((a, b) => a + b, 0).toLocaleString()}
                </td>
              </tr>
            </tfoot>
          </table>

          {/* Legend */}
          <div style={{ padding: "12px 16px", borderTop: "1px solid var(--line)", display: "flex", alignItems: "center", gap: 4 }}>
            <span style={{ fontSize: 12, color: "var(--ink-muted)", marginRight: 6 }}>Less</span>
            {HEAT_STOPS.map((s, i) => (
              <span key={i} style={{ width: 20, height: 14, borderRadius: 2, background: s.bg, border: "1px solid var(--line)", display: "inline-block" }} />
            ))}
            <span style={{ fontSize: 12, color: "var(--ink-muted)", marginLeft: 6 }}>More</span>
            <span style={{ fontSize: 12, color: "var(--ink-muted)", marginLeft: 20 }}>· Peak: {maxVal.toLocaleString()} items/day</span>
          </div>
        </div>
      )}
    </div>
  );
}
