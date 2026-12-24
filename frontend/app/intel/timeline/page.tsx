"use client";
import { useEffect, useRef, useState } from "react";

interface StoryEvent {
  event_type: string;
  detail: string | null;
  occurred_at: string;
}

interface TimelineStory {
  id: number;
  headline: string;
  confidence: "unconfirmed" | "multiple" | "widely_reported";
  first_seen_at: string;
  updated_at: string;
  source_count: number;
  events: StoryEvent[];
}

const CONF_COLOR: Record<string, string> = {
  unconfirmed: "#52525b",
  multiple: "#b45309",
  widely_reported: "#15803d",
};

const CONF_LABEL: Record<string, string> = {
  unconfirmed: "unconfirmed",
  multiple: "multiple",
  widely_reported: "widely reported",
};

const EVT_COLOR: Record<string, string> = {
  source_added: "#2dd4bf",
  confidence_changed: "#fbbf24",
  classified: "#a78bfa",
};

function formatTs(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatAxisLabel(ts: number, hours: number): string {
  const d = new Date(ts);
  if (hours <= 24) {
    return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  }
  if (hours <= 72) {
    return d.toLocaleDateString(undefined, { weekday: "short" }) + " " +
      d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  }
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const ROW_H = 28;
const PAD_LEFT = 180;
const PAD_RIGHT = 20;
const PAD_TOP = 36;
const PAD_BOT = 24;
const MIN_BAR_W = 6;

const WINDOW_OPTIONS = [
  { label: "1h",  hours: 1 },
  { label: "3h",  hours: 3 },
  { label: "6h",  hours: 6 },
  { label: "12h", hours: 12 },
  { label: "1d",  hours: 24 },
  { label: "3d",  hours: 72 },
  { label: "7d",  hours: 168 },
  { label: "14d", hours: 336 },
  { label: "30d", hours: 720 },
];

export default function TimelinePage() {
  const [hours, setHours] = useState(168);
  const [stories, setStories] = useState<TimelineStory[]>([]);
  const [loading, setLoading] = useState(false);
  const [hovered, setHovered] = useState<{ story: TimelineStory; x: number; y: number } | null>(null);
  const [selected, setSelected] = useState<TimelineStory | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [svgW, setSvgW] = useState(900);

  useEffect(() => {
    const obs = new ResizeObserver((entries) => {
      setSvgW(entries[0].contentRect.width || 900);
    });
    if (containerRef.current) obs.observe(containerRef.current);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    setLoading(true);
    fetch(`/api/intel/story-timeline?hours=${hours}&limit=80`)
      .then((r) => r.json())
      .then((data: TimelineStory[]) => {
        setStories(data);
        setSelected(null);
      })
      .catch(() => setStories([]))
      .finally(() => setLoading(false));
  }, [hours]);

  const now = Date.now();
  const windowStart = now - hours * 3_600_000;

  function tsToX(iso: string): number {
    const t = new Date(iso).getTime();
    const pct = (t - windowStart) / (now - windowStart);
    return PAD_LEFT + pct * (svgW - PAD_LEFT - PAD_RIGHT);
  }

  const svgH = PAD_TOP + stories.length * ROW_H + PAD_BOT;

  // axis ticks — denser for short windows
  const tickCount = hours <= 3 ? hours : hours <= 24 ? 8 : Math.min(8, Math.ceil(hours / 24) * 2);
  const ticks: number[] = [];
  for (let i = 0; i <= tickCount; i++) {
    ticks.push(windowStart + (i / tickCount) * (now - windowStart));
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <div className="mb-4 flex flex-wrap items-center gap-4">
        <h1 className="text-lg font-semibold text-zinc-100">Story Timeline</h1>
        <span className="text-xs text-zinc-500">how stories evolved over time</span>
        <div className="ml-auto flex flex-wrap items-center gap-1">
          {WINDOW_OPTIONS.map((opt) => (
            <button
              key={opt.hours}
              onClick={() => setHours(opt.hours)}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                hours === opt.hours
                  ? "bg-amber-600 text-white"
                  : "text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div
        ref={containerRef}
        className="relative overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950"
      >
        {loading && (
          <div className="flex h-32 items-center justify-center text-sm text-zinc-400">
            Loading…
          </div>
        )}

        {!loading && stories.length === 0 && (
          <div className="flex h-32 items-center justify-center text-sm text-zinc-500">
            No stories in this window.
          </div>
        )}

        {!loading && stories.length > 0 && (
          <svg
            width="100%"
            height={svgH}
            viewBox={`0 0 ${svgW} ${svgH}`}
            className="block font-sans"
          >
            {/* grid lines + axis labels */}
            {ticks.map((t, i) => {
              const x = PAD_LEFT + ((t - windowStart) / (now - windowStart)) * (svgW - PAD_LEFT - PAD_RIGHT);
              return (
                <g key={i}>
                  <line x1={x} y1={PAD_TOP - 8} x2={x} y2={svgH - PAD_BOT} stroke="#27272a" strokeWidth={1} />
                  <text x={x} y={PAD_TOP - 12} textAnchor="middle" fontSize={9} fill="#52525b">
                    {formatAxisLabel(t, hours)}
                  </text>
                </g>
              );
            })}

            {/* "now" line */}
            <line
              x1={svgW - PAD_RIGHT}
              y1={PAD_TOP - 8}
              x2={svgW - PAD_RIGHT}
              y2={svgH - PAD_BOT}
              stroke="#3f3f46"
              strokeWidth={1}
              strokeDasharray="3,3"
            />
            <text x={svgW - PAD_RIGHT} y={PAD_TOP - 12} textAnchor="end" fontSize={9} fill="#52525b">now</text>

            {/* story rows */}
            {stories.map((story, i) => {
              const y = PAD_TOP + i * ROW_H;
              const x1 = tsToX(story.first_seen_at);
              const x2 = Math.max(tsToX(story.updated_at), x1 + MIN_BAR_W);
              const barW = x2 - x1;
              const color = CONF_COLOR[story.confidence] ?? "#52525b";
              const isSelected = selected?.id === story.id;

              return (
                <g
                  key={story.id}
                  onClick={() => setSelected(isSelected ? null : story)}
                  onMouseMove={(e) => {
                    const rect = (e.currentTarget.ownerSVGElement as SVGSVGElement)
                      .getBoundingClientRect();
                    setHovered({
                      story,
                      x: e.clientX - rect.left,
                      y: e.clientY - rect.top,
                    });
                  }}
                  onMouseLeave={() => setHovered(null)}
                  className="cursor-pointer"
                >
                  {/* row bg on hover/select */}
                  {isSelected && (
                    <rect
                      x={0}
                      y={y + 2}
                      width={svgW}
                      height={ROW_H - 4}
                      fill="#27272a"
                      rx={2}
                    />
                  )}

                  {/* headline label */}
                  <text
                    x={PAD_LEFT - 6}
                    y={y + ROW_H / 2 + 4}
                    textAnchor="end"
                    fontSize={10}
                    fill={isSelected ? "#e4e4e7" : "#71717a"}
                    className="select-none"
                  >
                    {story.headline.length > 28
                      ? story.headline.slice(0, 26) + "…"
                      : story.headline}
                  </text>

                  {/* duration bar */}
                  <rect
                    x={x1}
                    y={y + 8}
                    width={barW}
                    height={ROW_H - 16}
                    fill={color}
                    fillOpacity={isSelected ? 0.95 : 0.6}
                    rx={3}
                  />

                  {/* event dots */}
                  {story.events.map((ev, j) => {
                    const ex = tsToX(ev.occurred_at);
                    if (ex < PAD_LEFT || ex > svgW - PAD_RIGHT) return null;
                    return (
                      <circle
                        key={j}
                        cx={ex}
                        cy={y + ROW_H / 2}
                        r={3}
                        fill={EVT_COLOR[ev.event_type] ?? "#a1a1aa"}
                      />
                    );
                  })}

                  {/* source count badge */}
                  {barW > 24 && (
                    <text
                      x={x1 + barW / 2}
                      y={y + ROW_H / 2 + 3.5}
                      textAnchor="middle"
                      fontSize={8}
                      fill="white"
                      fillOpacity={0.8}
                      className="select-none pointer-events-none"
                    >
                      {story.source_count}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        )}

        {/* hover tooltip */}
        {hovered && (
          <div
            className="pointer-events-none absolute z-10 max-w-xs rounded border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs shadow-lg"
            style={
              hovered.x + 12 + 280 > svgW
                ? { right: svgW - hovered.x + 12, top: hovered.y - 8 }
                : { left: hovered.x + 12, top: hovered.y - 8 }
            }
          >
            <p className="font-medium text-zinc-100">{hovered.story.headline}</p>
            <p className="mt-0.5 text-zinc-400">
              <span
                className="rounded px-1 py-0.5 mr-1"
                style={{ background: CONF_COLOR[hovered.story.confidence] + "44", color: CONF_COLOR[hovered.story.confidence] }}
              >
                {CONF_LABEL[hovered.story.confidence]}
              </span>
              {hovered.story.source_count} source{hovered.story.source_count !== 1 ? "s" : ""}
            </p>
            <p className="mt-0.5 text-zinc-500">
              {formatTs(hovered.story.first_seen_at)} → {formatTs(hovered.story.updated_at)}
            </p>
          </div>
        )}
      </div>

      {/* legend */}
      <div className="mt-3 flex flex-wrap gap-4 text-xs text-zinc-500">
        {Object.entries(CONF_COLOR).map(([k, c]) => (
          <span key={k} className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-5 rounded-sm" style={{ background: c, opacity: 0.7 }} />
            {CONF_LABEL[k]}
          </span>
        ))}
        <span className="flex items-center gap-4 ml-4">
          {Object.entries(EVT_COLOR).map(([k, c]) => (
            <span key={k} className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-full" style={{ background: c }} />
              {k.replace(/_/g, " ")}
            </span>
          ))}
        </span>
        <span className="text-zinc-600">Bar width = active duration · Number = source count · Click to expand</span>
      </div>

      {/* selected story events */}
      {selected && (
        <div className="mt-4 rounded-lg border border-zinc-800 bg-zinc-900 p-4">
          <p className="text-sm font-medium text-zinc-100">{selected.headline}</p>
          <p className="mt-1 text-xs text-zinc-500">
            First seen {formatTs(selected.first_seen_at)} · Last updated {formatTs(selected.updated_at)} · {selected.source_count} sources
          </p>
          {selected.events.length > 0 ? (
            <div className="mt-3 space-y-1.5">
              {selected.events.map((ev, i) => (
                <div key={i} className="flex items-center gap-2 text-xs">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ background: EVT_COLOR[ev.event_type] ?? "#a1a1aa" }}
                  />
                  <span className="text-zinc-400">{ev.event_type.replace(/_/g, " ")}</span>
                  {ev.detail && <span className="text-zinc-500">{ev.detail}</span>}
                  <span className="ml-auto text-zinc-600">{formatTs(ev.occurred_at)}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-2 text-xs text-zinc-600">No recorded events for this story.</p>
          )}
        </div>
      )}
    </div>
  );
}
