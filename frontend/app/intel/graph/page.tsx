"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

interface GraphNode {
  id: string;
  label: string;
  type: string;
  story_count: number;
  x: number;
  y: number;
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

const W = 800;
const H = 540;

// Drag state lives entirely in a ref to avoid stale-closure bugs with state
interface DragState {
  id: string;
  ox: number;    // offset: pointer SVG x − node.x at drag start
  oy: number;
  startX: number;
  startY: number;
  moved: boolean; // true once pointer moves > 4px — distinguishes click from drag
}

export default function GraphPage() {
  const router = useRouter();
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<DragState | null>(null);

  const [graph, setGraph] = useState<GraphData | null>(null);
  const [nodes, setNodes] = useState<GraphNode[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<GraphNode | null>(null);
  const [filterType, setFilterType] = useState("all");
  const [minStories, setMinStories] = useState(1);
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    setLoading(true);
    fetch("/api/intel/entity-graph")
      .then((r) => r.json())
      .then((d: GraphData | null) => {
        const safe: GraphData = d && Array.isArray(d.nodes) ? d : { nodes: [], edges: [] };
        setGraph(safe);
        const count = safe.nodes.length;
        const cols = Math.max(1, Math.ceil(Math.sqrt(count * (W / H))));
        const rows = Math.max(1, Math.ceil(count / cols));
        const placed = safe.nodes.map((n, i) => ({
          ...n,
          x: (((i % cols) + 0.5) / cols) * (W - 80) + 40 + (Math.random() - 0.5) * 30,
          y: ((Math.floor(i / cols) + 0.5) / rows) * (H - 80) + 40 + (Math.random() - 0.5) * 30,
        }));
        setNodes(placed);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  function toSvgPt(clientX: number, clientY: number): { x: number; y: number } {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const { x, y } = pt.matrixTransform(svg.getScreenCTM()!.inverse());
    return { x, y };
  }

  function onNodePointerDown(e: React.PointerEvent<SVGGElement>, id: string) {
    e.stopPropagation();
    (e.currentTarget as SVGGElement).setPointerCapture(e.pointerId);
    const node = nodes.find((n) => n.id === id);
    if (!node) return;
    const { x, y } = toSvgPt(e.clientX, e.clientY);
    dragRef.current = {
      id,
      ox: x - node.x,
      oy: y - node.y,
      startX: x,
      startY: y,
      moved: false,
    };
  }

  function onNodePointerMove(e: React.PointerEvent<SVGGElement>) {
    const drag = dragRef.current;
    if (!drag) return;
    const { x, y } = toSvgPt(e.clientX, e.clientY);
    if (!drag.moved && Math.hypot(x - drag.startX, y - drag.startY) > 4) {
      drag.moved = true;
      setIsDragging(true);
    }
    if (drag.moved) {
      const nx = Math.max(10, Math.min(W - 10, x - drag.ox));
      const ny = Math.max(10, Math.min(H - 10, y - drag.oy));
      setNodes((prev) => prev.map((n) => (n.id === drag.id ? { ...n, x: nx, y: ny } : n)));
    }
  }

  function onNodePointerUp(e: React.PointerEvent<SVGGElement>, clickedNode: GraphNode) {
    const drag = dragRef.current;
    if (!drag) return;
    const wasMoved = drag.moved;
    dragRef.current = null;
    setIsDragging(false);
    if (!wasMoved) {
      // Clean click — toggle selection
      setSelected((prev) => (prev?.id === clickedNode.id ? null : clickedNode));
    }
  }

  const filteredNodes = nodes.filter((n) => {
    if (filterType !== "all" && n.type !== filterType) return false;
    if (n.story_count < minStories) return false;
    return true;
  });
  const filteredIds = new Set(filteredNodes.map((n) => n.id));
  const filteredEdges = (graph?.edges ?? []).filter(
    (e) => filteredIds.has(e.source) && filteredIds.has(e.target)
  );

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const entityTypes = Array.from(new Set((graph?.nodes ?? []).map((n) => n.type)));
  const maxCount = Math.max(1, ...filteredNodes.map((n) => n.story_count));
  const selectedNode = selected ? (filteredNodes.find((n) => n.id === selected.id) ?? null) : null;

  return (
    <>
      <div className="bar">
        <h1 style={{ fontSize: 13, fontWeight: 500, margin: 0 }}>Entity Graph</h1>
        <div className="seg">
          {["all", ...entityTypes].map((t) => (
            <button key={t} type="button" onClick={() => setFilterType(t)} className={filterType === t ? "on" : ""} style={{ textTransform: "capitalize" }}>
              {t === "all" ? "All" : t}
            </button>
          ))}
        </div>
        <label className="m s" style={{ display: "flex", alignItems: "center", gap: 6 }}>
          Min stories:
          <input
            type="number"
            min={1}
            max={100}
            value={minStories}
            onChange={(e) => { const v = parseInt(e.target.value, 10); if (!isNaN(v) && v >= 1) setMinStories(v); }}
            style={{ width: 52, padding: "2px 6px", border: "1px solid var(--border)", borderRadius: "var(--r-field)", background: "var(--plane-sunk)", color: "var(--ink)", fontSize: 13 }}
          />
        </label>
        <span className="sp m s">{filteredNodes.length} entities · {filteredEdges.length} links</span>
      </div>
      <div className="scroll" style={{ flex: 1, padding: "16px" }}>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 16, alignItems: "flex-start" }}>
        {/* SVG canvas */}
        <div style={{ flex: "999 1 600px", minWidth: 0, ...plane, overflow: "hidden" }}>
          {loading ? (
            <div style={{ height: H, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--ink-muted)" }}>
              Building graph…
            </div>
          ) : filteredNodes.length === 0 ? (
            <div style={{ height: H, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--ink-muted)", textAlign: "center", padding: 32 }}>
              {nodes.length === 0
                ? "No entities yet. Collect some stories first — entity extraction requires AI mode on."
                : "No entities match the current filter. Lower the min stories value or switch to All types."}
            </div>
          ) : (
            <svg
              ref={svgRef}
              viewBox={`0 0 ${W} ${H}`}
              style={{
                width: "100%",
                height: "auto",
                display: "block",
                cursor: isDragging ? "grabbing" : "default",
                userSelect: "none",
                touchAction: "none",
              }}
            >
              {/* Edges under nodes */}
              {filteredEdges.map((e) => {
                const s = nodeMap.get(e.source);
                const t = nodeMap.get(e.target);
                if (!s || !t) return null;
                const isHighlighted =
                  selectedNode?.id === e.source || selectedNode?.id === e.target;
                return (
                  <line
                    key={`${e.source}-${e.target}`}
                    x1={s.x} y1={s.y} x2={t.x} y2={t.y}
                    stroke={isHighlighted ? "var(--accent-ink)" : "var(--line)"}
                    strokeWidth={Math.min(4, 1 + e.weight * 0.5)}
                    strokeOpacity={isHighlighted ? 0.8 : 0.5}
                    pointerEvents="none"
                  />
                );
              })}

              {/* Nodes */}
              {filteredNodes.map((n) => {
                const r = 10 + (n.story_count / maxCount) * 16;
                const col = entityColor(n.type);
                const isSel = selectedNode?.id === n.id;
                return (
                  <g
                    key={n.id}
                    transform={`translate(${n.x},${n.y})`}
                    style={{ cursor: "grab" }}
                    onPointerDown={(e) => onNodePointerDown(e, n.id)}
                    onPointerMove={onNodePointerMove}
                    onPointerUp={(e) => onNodePointerUp(e, n)}
                  >
                    {/* Transparent hit area — easier to grab */}
                    <circle r={r + 8} fill="transparent" />
                    <circle
                      r={r}
                      fill={col}
                      fillOpacity={isSel ? 1 : 0.7}
                      stroke={isSel ? "#fff" : col}
                      strokeWidth={isSel ? 2.5 : 0}
                    />
                    <text
                      y={r + 14}
                      textAnchor="middle"
                      fontSize={10}
                      fill={isSel ? "var(--ink)" : "var(--ink-muted)"}
                      fontWeight={isSel ? 600 : 400}
                      pointerEvents="none"
                    >
                      {n.label.length > 18 ? n.label.slice(0, 16) + "…" : n.label}
                    </text>
                  </g>
                );
              })}
            </svg>
          )}

          {/* Legend */}
          <div style={{ padding: "10px 16px", borderTop: "1px solid var(--line)", display: "flex", flexWrap: "wrap", gap: 14 }}>
            {Object.entries(ENTITY_COLORS)
              .filter(([k]) => k !== "default")
              .map(([type, col]) => (
                <span key={type} style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12, color: "var(--ink-muted)", textTransform: "capitalize" }}>
                  <span style={{ width: 10, height: 10, borderRadius: "50%", background: col, display: "inline-block" }} />
                  {type}
                </span>
              ))}
            <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>· Node size = story count · drag to arrange · click to select</span>
          </div>
        </div>

        {/* Selected entity panel */}
        <aside style={{ flex: "1 1 260px", minWidth: 0 }}>
          {selectedNode ? (
            <div style={{ ...plane, padding: 20 }}>
              <div style={{ marginBottom: 14 }}>
                <div style={{
                  fontSize: 11, fontWeight: 600, color: entityColor(selectedNode.type),
                  textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 4,
                }}>
                  {selectedNode.type}
                </div>
                <h2 style={{ fontSize: 18, fontWeight: 600, margin: "0 0 4px" }}>{selectedNode.label}</h2>
                <p style={{ fontSize: 13, color: "var(--ink-muted)", margin: 0 }}>
                  {selectedNode.story_count} {selectedNode.story_count === 1 ? "story" : "stories"}
                </p>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 16 }}>
                <button
                  onClick={() => router.push(`/intel/entity/${encodeURIComponent(selectedNode.label)}`)}
                  className="btn-accent"
                  style={{ height: 36, fontSize: 13 }}
                >
                  Open entity profile →
                </button>
                <button
                  onClick={() => router.push(`/search?q=${encodeURIComponent(selectedNode.label)}`)}
                  className="btn-ghost"
                  style={{ height: 36, fontSize: 13 }}
                >
                  Search stories
                </button>
              </div>
              {/* Co-appearing entities */}
              {filteredEdges.some((e) => e.source === selectedNode.id || e.target === selectedNode.id) && (
                <div style={{ paddingTop: 14, borderTop: "1px solid var(--line)" }}>
                  <div style={{
                    fontSize: 12, fontWeight: 600, color: "var(--ink-muted)",
                    textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 10,
                  }}>
                    Often appears with
                  </div>
                  {filteredEdges
                    .filter((e) => e.source === selectedNode.id || e.target === selectedNode.id)
                    .sort((a, b) => b.weight - a.weight)
                    .slice(0, 7)
                    .map((e) => {
                      const otherId = e.source === selectedNode.id ? e.target : e.source;
                      const other = nodeMap.get(otherId);
                      if (!other) return null;
                      return (
                        <div
                          key={otherId}
                          onClick={() => setSelected(other)}
                          style={{
                            display: "flex", justifyContent: "space-between",
                            padding: "6px 0", borderBottom: "1px solid var(--line)",
                            fontSize: 13, cursor: "pointer",
                          }}
                          onMouseEnter={(e) => ((e.currentTarget as HTMLDivElement).style.opacity = "0.7")}
                          onMouseLeave={(e) => ((e.currentTarget as HTMLDivElement).style.opacity = "1")}
                        >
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
    </>
  );
}
