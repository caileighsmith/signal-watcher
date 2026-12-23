"use client";
import { useEffect, useState } from "react";

interface HeatmapData {
  sources: string[];
  data: Record<string, Record<string, number>>;
}

const HOURS = Array.from({ length: 24 }, (_, i) => i);

function cellColor(value: number, max: number): string {
  if (max === 0 || value === 0) return "#18181b";
  const t = Math.sqrt(value / max);
  if (t < 0.25) return "#451a03";
  if (t < 0.5)  return "#92400e";
  if (t < 0.75) return "#d97706";
  return "#fbbf24";
}

function formatHour(h: number): string {
  if (h === 0) return "12am";
  if (h === 12) return "12pm";
  return h < 12 ? `${h}am` : `${h - 12}pm`;
}

export default function HeatmapPage() {
  const [days, setDays] = useState(7);
  const [data, setData] = useState<HeatmapData | null>(null);
  const [loading, setLoading] = useState(false);
  const [hovered, setHovered] = useState<{ source: string; hour: number; count: number } | null>(null);

  useEffect(() => {
    setLoading(true);
    fetch(`/api/intel/activity-heatmap?days=${days}`)
      .then((r) => r.json())
      .then((d: HeatmapData) => setData(d))
      .catch(() => setData({ sources: [], data: {} }))
      .finally(() => setLoading(false));
  }, [days]);

  const max = data
    ? Math.max(
        1,
        ...data.sources.flatMap((src) =>
          HOURS.map((h) => data.data[src]?.[String(h)] ?? 0)
        )
      )
    : 1;

  const CELL = 26;
  const LABEL_W = 140;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <div className="mb-4 flex flex-wrap items-center gap-4">
        <h1 className="text-lg font-semibold text-zinc-100">Activity Heatmap</h1>
        <span className="text-xs text-zinc-500">items collected by source × hour of day</span>
        <div className="ml-auto flex items-center gap-3 text-sm">
          <label className="flex items-center gap-1.5 text-zinc-400">
            Window
            <select
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
              className="rounded bg-zinc-800 px-2 py-1 text-zinc-200 outline-none focus:ring-1 focus:ring-amber-500/50"
            >
              {[1, 3, 7, 14, 30].map((d) => (
                <option key={d} value={d}>{d}d</option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg border border-zinc-800 bg-zinc-950 p-4">
        {loading && (
          <div className="flex h-32 items-center justify-center text-sm text-zinc-400">Loading…</div>
        )}

        {!loading && data && data.sources.length === 0 && (
          <div className="flex h-32 items-center justify-center text-sm text-zinc-500">
            No data in this window.
          </div>
        )}

        {!loading && data && data.sources.length > 0 && (
          <div className="relative">
            {/* hour-of-day header */}
            <div className="flex" style={{ marginLeft: LABEL_W }}>
              {HOURS.map((h) => (
                <div
                  key={h}
                  className="shrink-0 text-center text-zinc-600 select-none"
                  style={{ width: CELL, fontSize: 8 }}
                >
                  {h % 3 === 0 ? formatHour(h) : ""}
                </div>
              ))}
            </div>

            {/* rows */}
            {data.sources.map((src) => {
              const rowTotal = HOURS.reduce(
                (s, h) => s + (data.data[src]?.[String(h)] ?? 0),
                0
              );
              return (
                <div key={src} className="flex items-center mt-1">
                  <div
                    className="shrink-0 text-right text-xs text-zinc-400 pr-2 truncate"
                    style={{ width: LABEL_W }}
                    title={src}
                  >
                    {src}
                    <span className="ml-1 text-zinc-600 text-[10px]">({rowTotal})</span>
                  </div>
                  {HOURS.map((h) => {
                    const count = data.data[src]?.[String(h)] ?? 0;
                    const isHov = hovered?.source === src && hovered.hour === h;
                    return (
                      <div
                        key={h}
                        className="shrink-0 rounded-sm cursor-default transition-opacity"
                        style={{
                          width: CELL - 2,
                          height: CELL - 2,
                          marginRight: 2,
                          background: cellColor(count, max),
                          outline: isHov ? "1px solid #fbbf24" : undefined,
                        }}
                        onMouseEnter={() => setHovered({ source: src, hour: h, count })}
                        onMouseLeave={() => setHovered(null)}
                      />
                    );
                  })}
                </div>
              );
            })}

            {/* tooltip */}
            {hovered && hovered.count > 0 && (
              <div className="pointer-events-none fixed z-20 rounded border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-200 shadow-lg"
                style={{ bottom: 24, right: 24 }}
              >
                <span className="font-medium">{hovered.source}</span>
                <span className="mx-1 text-zinc-500">·</span>
                {formatHour(hovered.hour)}
                <span className="mx-1 text-zinc-500">·</span>
                <span className="text-amber-400">{hovered.count} items</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* colour scale legend */}
      <div className="mt-3 flex items-center gap-2 text-xs text-zinc-500">
        <span>less</span>
        {["#18181b", "#451a03", "#92400e", "#d97706", "#fbbf24"].map((c) => (
          <span key={c} className="inline-block h-3 w-5 rounded-sm" style={{ background: c }} />
        ))}
        <span>more</span>
        <span className="ml-4 text-zinc-600">Times are local browser timezone</span>
      </div>
    </div>
  );
}
