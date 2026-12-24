"use client";
import { useEffect, useRef, useState } from "react";

interface StoryEvent {
  event_type: string;
  story_id: string;
  story_title: string;
  source_name: string;
  event_at: string;
  confidence: string;
  topic: string | null;
}

interface GroupedStory {
  story_id: string;
  story_title: string;
  topic: string | null;
  events: StoryEvent[];
  firstAt: Date;
  lastAt: Date;
  finalConf: string;
}

const CONF_COLOR: Record<string, string> = {
  widely_reported: "#a5c5c9",
  multiple: "#40595a",
  unconfirmed: "#2a3a3b",
};
const CONF_LABEL: Record<string, string> = {
  widely_reported: "Widely reported",
  multiple: "Multiple",
  unconfirmed: "Unconfirmed",
};

const plane: React.CSSProperties = {
  background: "var(--plane)",
  borderRadius: "var(--r-plane)",
  boxShadow: "0 1px 2px #00000066, 0 10px 30px -12px #00000080",
};

function timeLabel(d: Date): string {
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export default function TimelinePage() {
  const [events, setEvents] = useState<StoryEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [windowH, setWindowH] = useState(48);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setLoading(true);
    fetch(`/api/intel/timeline?hours=${windowH}`)
      .then((r) => r.json())
      .then((d: StoryEvent[]) => { setEvents(d); setLoading(false); })
      .catch(() => setLoading(false));
  }, [windowH]);

  const groups = (() => {
    const map = new Map<string, GroupedStory>();
    for (const ev of events) {
      if (!map.has(ev.story_id)) {
        map.set(ev.story_id, {
          story_id: ev.story_id,
          story_title: ev.story_title,
          topic: ev.topic,
          events: [],
          firstAt: new Date(ev.event_at),
          lastAt: new Date(ev.event_at),
          finalConf: ev.confidence,
        });
      }
      const g = map.get(ev.story_id)!;
      g.events.push(ev);
      const d = new Date(ev.event_at);
      if (d < g.firstAt) g.firstAt = d;
      if (d > g.lastAt) { g.lastAt = d; g.finalConf = ev.confidence; }
    }
    return Array.from(map.values()).sort((a, b) => b.firstAt.getTime() - a.firstAt.getTime());
  })();

  const minTime = groups.length ? Math.min(...groups.map((g) => g.firstAt.getTime())) : Date.now() - windowH * 3600_000;
  const maxTime = Date.now();
  const span = Math.max(1, maxTime - minTime);

  function pct(d: Date) { return ((d.getTime() - minTime) / span) * 100; }

  function toggleExpand(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  const WINDOWS = [6, 12, 24, 48, 72];
  const topics = Array.from(new Set(groups.map((g) => g.topic).filter(Boolean))) as string[];
  const [filterTopic, setFilterTopic] = useState("all");
  const displayed = filterTopic === "all" ? groups : groups.filter((g) => g.topic === filterTopic);

  return (
    <div style={{ maxWidth: 1280, margin: "0 auto" }}>
      {/* Filter bar */}
      <div className="glass" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12, padding: "10px 16px", borderRadius: "var(--r-pill)", marginBottom: 16 }}>
        <div style={{ display: "inline-flex", padding: 3, borderRadius: "var(--r-pill)", background: "var(--plane-raised)" }}>
          {WINDOWS.map((h) => (
            <button key={h} type="button" onClick={() => setWindowH(h)} style={{
              height: 28, padding: "0 14px", border: 0, borderRadius: "var(--r-pill)",
              background: windowH === h ? "var(--glass-selected)" : "transparent",
              color: windowH === h ? "var(--ink)" : "var(--ink-muted)",
              fontWeight: 500, fontSize: 13, cursor: "pointer",
            }}>
              {h}h
            </button>
          ))}
        </div>
        {topics.length > 0 && (
          <select value={filterTopic} onChange={(e) => setFilterTopic(e.target.value)} className="field" style={{ height: 32, padding: "0 10px", fontSize: 13 }}>
            <option value="all">All topics</option>
            {topics.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        )}
        <span style={{ marginLeft: "auto", fontSize: 13, color: "var(--ink-muted)" }}>
          {displayed.length} stories
        </span>
      </div>

      {loading && <div style={{ ...plane, padding: 32, textAlign: "center", color: "var(--ink-muted)" }}>Loading timeline…</div>}

      {!loading && displayed.length === 0 && (
        <div style={{ ...plane, padding: 32, textAlign: "center", color: "var(--ink-muted)" }}>
          No events in the last {windowH}h. Try collecting more stories or widening the window.
        </div>
      )}

      {!loading && displayed.length > 0 && (
        <div ref={containerRef} style={{ ...plane, overflow: "hidden" }}>
          {/* Timeline ruler */}
          <div style={{ padding: "10px 20px 0", display: "flex", justifyContent: "space-between" }}>
            {[0, 25, 50, 75, 100].map((p) => {
              const t = new Date(minTime + (span * p) / 100);
              return (
                <span key={p} style={{ fontSize: 11, color: "var(--ink-muted)" }}>
                  {p === 100 ? "now" : timeLabel(t)}
                </span>
              );
            })}
          </div>

          {/* Story rows */}
          {displayed.map((g) => {
            const isExp = expanded.has(g.story_id);
            const left = pct(g.firstAt);
            const right = 100 - pct(g.lastAt);
            const barColor = CONF_COLOR[g.finalConf] ?? "var(--ink-muted)";
            return (
              <div key={g.story_id} style={{ borderTop: "1px solid var(--line)" }}>
                <div
                  onClick={() => toggleExpand(g.story_id)}
                  style={{ padding: "12px 20px", cursor: "pointer", display: "flex", flexDirection: "column", gap: 8 }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span style={{
                      fontSize: 11, fontWeight: 600, padding: "1px 7px", borderRadius: "var(--r-pill)",
                      background: barColor, color: g.finalConf === "widely_reported" ? "#14191c" : "var(--ink)",
                    }}>
                      {CONF_LABEL[g.finalConf] ?? g.finalConf}
                    </span>
                    {g.topic && <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>{g.topic}</span>}
                    <span style={{ fontSize: 14, fontWeight: 500, flex: 1, minWidth: 0 }}>{g.story_title}</span>
                    <span style={{ fontSize: 11, color: "var(--ink-muted)", flexShrink: 0 }}>
                      {g.events.length} event{g.events.length !== 1 ? "s" : ""}
                    </span>
                    <span style={{ fontSize: 11, color: "var(--ink-muted)", flexShrink: 0 }}>{isExp ? "▲" : "▼"}</span>
                  </div>
                  {/* Gantt bar */}
                  <div style={{ position: "relative", height: 8, background: "var(--plane-sunk)", borderRadius: "var(--r-pill)" }}>
                    <div style={{
                      position: "absolute", top: 0, bottom: 0,
                      left: `${left}%`, right: `${right}%`,
                      background: barColor, borderRadius: "var(--r-pill)",
                      minWidth: 4,
                    }} />
                    {/* Event ticks */}
                    {g.events.map((ev, i) => (
                      <div key={i} style={{
                        position: "absolute", top: -2, bottom: -2, width: 2,
                        left: `${pct(new Date(ev.event_at))}%`,
                        background: "var(--ink)", borderRadius: 1, opacity: 0.5,
                      }} />
                    ))}
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "var(--ink-muted)" }}>
                    <span>First: {timeLabel(g.firstAt)}</span>
                    <span>Latest: {timeLabel(g.lastAt)}</span>
                  </div>
                </div>

                {/* Expanded event list */}
                {isExp && (
                  <div style={{ background: "var(--plane-sunk)", padding: "0 20px 12px" }}>
                    {g.events
                      .slice()
                      .sort((a, b) => new Date(a.event_at).getTime() - new Date(b.event_at).getTime())
                      .map((ev, i) => (
                        <div key={i} style={{ display: "flex", gap: 10, padding: "6px 0", borderBottom: "1px solid var(--line)", fontSize: 13, alignItems: "baseline" }}>
                          <span style={{ width: 44, flexShrink: 0, fontWeight: 500 }}>{timeLabel(new Date(ev.event_at))}</span>
                          <span style={{ color: CONF_COLOR[ev.confidence] ?? "var(--ink-muted)", width: 110, flexShrink: 0 }}>
                            {CONF_LABEL[ev.confidence] ?? ev.confidence}
                          </span>
                          <span style={{ color: "var(--ink-muted)" }}>{ev.source_name}</span>
                          <span style={{ marginLeft: "auto", color: "var(--ink-muted)", fontSize: 11 }}>{ev.event_type}</span>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            );
          })}

          {/* Legend */}
          <div style={{ padding: "10px 20px", borderTop: "1px solid var(--line)", display: "flex", gap: 16, flexWrap: "wrap" }}>
            {Object.entries(CONF_LABEL).map(([k, v]) => (
              <span key={k} style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12, color: "var(--ink-muted)" }}>
                <span style={{ width: 12, height: 8, borderRadius: 2, background: CONF_COLOR[k], display: "inline-block" }} />
                {v}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
