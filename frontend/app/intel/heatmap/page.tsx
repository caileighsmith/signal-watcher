"use client";
import { useEffect, useState } from "react";

interface HeatmapResponse {
  sources: string[];
  data: Record<string, Record<string, number>>;
}

const HOURS = Array.from({ length: 24 }, (_, i) => i);
const RAMP = ["#17181b", "#3a2a24", "#6b4030", "#a35a3d", "#d9734c", "#ff9a70"];
const WINDOWS = [
  { value: 1, label: "1d" },
  { value: 7, label: "7d" },
  { value: 30, label: "30d" },
];

function shade(v: number): string {
  if (v < 1) return RAMP[0];
  if (v < 6) return RAMP[1];
  if (v < 30) return RAMP[2];
  if (v < 100) return RAMP[3];
  if (v < 300) return RAMP[4];
  return RAMP[5];
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export default function HeatmapPage() {
  const [data, setData] = useState<HeatmapResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [windowDays, setWindowDays] = useState(7);
  const [hover, setHover] = useState<string>("");

  useEffect(() => {
    setLoading(true);
    fetch(`/api/intel/activity-heatmap?days=${windowDays}`)
      .then((r) => r.json())
      .then((d: HeatmapResponse | null) => {
        setData(d ?? null);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [windowDays]);

  const sources = data?.sources ?? [];

  function getVal(source: string, hour: number): number {
    return data?.data?.[source]?.[String(hour)] ?? data?.data?.[source]?.[hour] ?? 0;
  }

  const hourTotals = HOURS.map((h) => sources.reduce((s, src) => s + getVal(src, h), 0));
  const peakTotal = Math.max(1, ...hourTotals);

  return (
    <>
      <div className="bar">
        <h1>Heatmap</h1>
        <span className="s f">Items collected by source and hour</span>
        <span className="sp" />
        <div className="seg" role="group" aria-label="Days">
          {WINDOWS.map((w) => (
            <button
              key={w.value}
              type="button"
              className={windowDays === w.value ? "on" : ""}
              onClick={() => setWindowDays(w.value)}
            >
              {w.label}
            </button>
          ))}
        </div>
      </div>

      <div className="scroll" style={{ flex: 1, padding: 24 }}>
        {loading && (
          <p className="m" style={{ padding: "64px 0", textAlign: "center" }}>Loading…</p>
        )}

        {!loading && sources.length === 0 && (
          <p className="m" style={{ padding: "64px 0", textAlign: "center" }}>
            No data yet. Start collecting first.
          </p>
        )}

        {!loading && sources.length > 0 && (
          <div style={{ overflowX: "auto", padding: 2 }}>
            {/* Header row */}
            <div className="hm num">
              <span />
              {HOURS.map((h) => (
                <span key={h} className="s f" style={{ textAlign: "center" }}>{pad(h)}</span>
              ))}
              <span className="s f" style={{ textAlign: "right" }}>Total</span>
            </div>

            {/* Source rows */}
            {sources.map((source) => {
              const rowTotal = HOURS.reduce((s, h) => s + getVal(source, h), 0);
              return (
                <div key={source} className="hm num" style={{ marginTop: 3 }}>
                  <span style={{ fontWeight: 500 }}>{source}</span>
                  {HOURS.map((h) => {
                    const v = getVal(source, h);
                    const label = `${source}, ${pad(h)}:00 to ${pad((h + 1) % 24)}:00: ${v} items`;
                    return (
                      <button
                        key={h}
                        type="button"
                        className="hc"
                        aria-label={label}
                        style={{ background: shade(v) }}
                        onMouseEnter={() => setHover(label)}
                      />
                    );
                  })}
                  <span className="m" style={{ textAlign: "right" }}>{rowTotal.toLocaleString("en-GB")}</span>
                </div>
              );
            })}

            {/* Legend + hover text */}
            <div className="s m" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 18 }}>
              <span>Fewer</span>
              {RAMP.map((bg, i) => (
                <span key={i} style={{ width: 20, height: 12, borderRadius: 3, background: bg, display: "inline-block" }} />
              ))}
              <span>More</span>
              {hover && (
                <span className="sp num" aria-live="polite" style={{ color: "#eeeff1" }}>{hover}</span>
              )}
            </div>

            {/* Bar chart: all sources by hour */}
            <section style={{ marginTop: 40 }}>
              <h2 style={{ fontSize: 13, fontWeight: 500 }}>All sources by hour</h2>
              <div
                className="hm"
                style={{ marginTop: 14, height: 170, alignItems: "flex-end", borderBottom: "1px solid #28292d" }}
              >
                <span />
                {HOURS.map((h) => {
                  const v = hourTotals[h];
                  const heightPx = Math.max(2, (v / peakTotal) * 168);
                  const color = v === peakTotal ? "#ff8a5c" : "#4a4d55";
                  return (
                    <span
                      key={h}
                      style={{ height: heightPx, borderRadius: "3px 3px 0 0", background: color }}
                    />
                  );
                })}
                <span />
              </div>
            </section>
          </div>
        )}
      </div>
    </>
  );
}
