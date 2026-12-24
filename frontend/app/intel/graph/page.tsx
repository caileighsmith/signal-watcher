"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

interface GraphNode {
  id: string;
  label: string;
  type: string;
  story_count: number;
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
}

interface GraphEdge {
  source: string;
  target: string;
  weight: number;
}

interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

const plane: React.CSSProperties = {
  background: "var(--plane)",
  borderRadius: "var(--r-plane)",
  boxShadow: "0 1px 2px #00000066, 0 10px 30px -12px #00000080",
};

const ENTITY_COLORS: Record<string, string> = {
  person: "#9dc0ff",
  org: "#a5c5c9",
  place: "#b8a4d4",
  default: "#7a838b",
};

function entityColor(type: string) {
  return ENTITY_COLORS[type] ?? ENTITY_COLORS.default;
}

export default function GraphPage() {
  const router = useRouter();
  const svgRef = useRef<SVGSVGElement>(null);
  const [graph, setGraph] = useState<GraphData | null>(null);
  const [nodes, setNodes] = useState<GraphNode[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<GraphNode | null>(null);
  const [filterType, setFilterType] = useState("all");
  const [minStories, setMinStories] = useState(1);
  const [dragging, setDragging] = useState<string | null>(null);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const W = 760;
  const H = 520;

  useEffect(() => {
    setLoading(true);
    fetch("/api/intel/graph")
      .then((r) => r.json())
      .then((d: GraphData) => {
        setGraph(d);
        const placed = d.nodes.map((n) => ({
          ...n,
          x: n.x ?? Math.random() * (W - 60) + 30,
          y: n.y ?? Math.random() * (H - 60) + 30,
          vx: 0,
          vy: 0,
        }));
        setNodes(placed);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  const filteredNodes = nodes.filter((n) => {
    if (filterType !== "all" && n.type !== filterType) return false;
    if (n.story_count < minStories) return false;
    return true;
  });
  const filteredIds = new Set(filteredNodes.map((n) => n.id));
  const filteredEdges = (graph?.edges ?? []).filter((e) => filteredIds.has(e.source) && filteredIds.has(e.target));

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));

  function getSvgCoords(e: React.MouseEvent<SVGSVGElement>): { x: number; y: number } {
    const rect = svgRef.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function onNodeMouseDown(e: React.MouseEvent<SVGGElement>, id: string) {
    e.stopPropagation();
    const node = nodes.find((n) => n.id === id);
    if (!node) return;
    const { x, y } = getSvgCoords(e as unknown as React.MouseEvent<SVGSVGElement>);
    setDragging(id);
    setOffset({ x: x - (node.x ?? 0), y: y - (node.y ?? 0) });
  }

  function onMouseMove(e: React.MouseEvent<SVGSVGElement>) {
    if (!dragging) return;
    const { x, y } = getSvgCoords(e);
    setNodes((prev) => prev.map((n) => n.id === dragging ? { ...n, x: x - offset.x, y: y - offset.y } : n));
  }

  function onMouseUp() {
    setDragging(null);
  }

  const entityTypes = Array.from(new Set((graph?.nodes ?? []).map((n) => n.type)));
  const maxCount = Math.max(1, ...filteredNodes.map((n) => n.story_count));

  return (
    <div style={{ maxWidth: 1280, margin: "0 auto" }}>
      {/* Filter bar */}
      <div className="glass" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12, padding: "10px 16px", borderRadius: "var(--r-pill)", marginBottom: 16 }}>
        <div style={{ display: "inline-flex", padding: 3, borderRadius: "var(--r-pill)", background: "var(--plane-raised)" }}>
          {["all", ...entityTypes].map((t) => (
            <button key={t} type="button" onClick={() => setFilterType(t)} style={{
              height: 28, padding: "0 14px", border: 0, borderRadius: "var(--r-pill)",
              background: filterType === t ? "var(--glass-selected)" : "transparent",
              color: filterType === t ? "var(--ink)" : "var(--ink-muted)",
              fontWeight: 500, fontSize: 13, cursor: "pointer", textTransform: "capitalize",
            }}>
              {t === "all" ? "All types" : t}
            </button>
          ))}
        </div>
        <label style={{ fontSize: 13, color: "var(--ink-muted)", display: "flex", alignItems: "center", gap: 6 }}>
          Min stories:
          <input
            type="number" min={1} max={100} value={minStories}
            onChange={(e) => setMinStories(Number(e.target.value))}
            style={{ width: 52, padding: "2px 6px", border: "1px solid var(--border)", borderRadius: "var(--r-field)", background: "var(--plane-sunk)", color: "var(--ink)", fontSize: 13 }}
          />
        </label>
        <span style={{ marginLeft: "auto", fontSize: 13, color: "var(--ink-muted)" }}>
          {filteredNodes.length} entities · {filteredEdges.length} links
        </span>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 16, alignItems: "flex-start" }}>
        {/* SVG canvas */}
        <div style={{ flex: "999 1 640px", minWidth: 0, ...plane, overflow: "hidden" }}>
          {loading ? (
            <div style={{ height: H, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--ink-muted)" }}>
              Building graph…
            </div>
          ) : filteredNodes.length === 0 ? (
            <div style={{ height: H, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--ink-muted)" }}>
              No entities match the current filter. Collect some stories first, or widen the filter.
            </div>
          ) : (
            <svg
              ref={svgRef}
              width="100%" viewBox={`0 0 ${W} ${H}`}
              style={{ cursor: dragging ? "grabbing" : "default", userSelect: "none" }}
              onMouseMove={onMouseMove}
              onMouseUp={onMouseUp}
              onMouseLeave={onMouseUp}
            >
              {/* Edges */}
              {filteredEdges.map((e) => {
                const s = nodeMap.get(e.source);
                const t = nodeMap.get(e.target);
                if (!s || !t) return null;
                return (
                  <line
                    key={`${e.source}-${e.target}`}
                    x1={s.x} y1={s.y} x2={t.x} y2={t.y}
                    stroke="var(--line)" strokeWidth={Math.min(3, 1 + e.weight)}
                  />
                );
              })}
              {/* Nodes */}
              {filteredNodes.map((n) => {
                const r = 8 + (n.story_count / maxCount) * 18;
                const col = entityColor(n.type);
                const isSelected = selected?.id === n.id;
                return (
                  <g key={n.id} transform={`translate(${n.x ?? 0},${n.y ?? 0})`}
                    style={{ cursor: "grab" }}
                    onMouseDown={(e) => onNodeMouseDown(e, n.id)}
                    onClick={() => setSelected(isSelected ? null : n)}
                  >
                    <circle r={r} fill={col} fillOpacity={isSelected ? 1 : 0.7}
                      stroke={isSelected ? "var(--ink)" : col} strokeWidth={isSelected ? 2 : 0} />
                    <text y={r + 12} textAnchor="middle" fontSize={11} fill="var(--ink-muted)"
                      style={{ pointerEvents: "none" }}>
                      {n.label.length > 20 ? n.label.slice(0, 18) + "…" : n.label}
                    </text>
                  </g>
                );
              })}
            </svg>
          )}
          {/* Legend */}
          <div style={{ padding: "10px 16px", borderTop: "1px solid var(--line)", display: "flex", flexWrap: "wrap", gap: 14 }}>
            {Object.entries(ENTITY_COLORS).filter(([k]) => k !== "default").map(([type, col]) => (
              <span key={type} style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12, color: "var(--ink-muted)" }}>
                <span style={{ width: 10, height: 10, borderRadius: "50%", background: col, display: "inline-block" }} />
                {type}
              </span>
            ))}
            <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>· Node size = story count</span>
          </div>
        </div>

        {/* Selected entity aside */}
        <aside style={{ flex: "1 1 280px", minWidth: 0 }}>
          {selected ? (
            <div style={{ ...plane, padding: 20 }}>
              <div style={{ marginBottom: 12 }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: "var(--ink-muted)", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 4 }}>
                  {selected.type}
                </div>
                <h2 style={{ fontSize: 18, fontWeight: 600, margin: "0 0 4px" }}>{selected.label}</h2>
                <p style={{ fontSize: 13, color: "var(--ink-muted)", margin: 0 }}>
                  {selected.story_count} {selected.story_count === 1 ? "story" : "stories"}
                </p>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <button
                  onClick={() => router.push(`/intel/entity/${encodeURIComponent(selected.label)}`)}
                  className="btn-accent"
                  style={{ height: 36, fontSize: 13 }}
                >
                  Open entity profile →
                </button>
                <button
                  onClick={() => router.push(`/search?q=${encodeURIComponent(selected.label)}`)}
                  className="btn-ghost"
                  style={{ height: 36, fontSize: 13 }}
                >
                  Search stories
                </button>
              </div>
              {/* Co-appearing entities */}
              {filteredEdges.filter((e) => e.source === selected.id || e.target === selected.id).length > 0 && (
                <div style={{ marginTop: 16, paddingTop: 16, borderTop: "1px solid var(--line)" }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: "var(--ink-muted)", textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 10 }}>
                    Often appears with
                  </div>
                  {filteredEdges
                    .filter((e) => e.source === selected.id || e.target === selected.id)
                    .sort((a, b) => b.weight - a.weight)
                    .slice(0, 6)
                    .map((e) => {
                      const otherId = e.source === selected.id ? e.target : e.source;
                      const other = nodeMap.get(otherId);
                      if (!other) return null;
                      return (
                        <div key={otherId} style={{ display: "flex", justifyContent: "space-between", padding: "5px 0", borderBottom: "1px solid var(--line)", fontSize: 13 }}>
                          <span style={{ color: entityColor(other.type) }}>{other.label}</span>
                          <span style={{ color: "var(--ink-muted)" }}>{e.weight}×</span>
                        </div>
                      );
                    })}
                </div>
              )}
            </div>
          ) : (
            <div style={{ ...plane, padding: 20, color: "var(--ink-muted)", fontSize: 14, lineHeight: 1.6 }}>
              Click a node to see entity details and navigate to the full profile.
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
