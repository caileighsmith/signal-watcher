"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  forceSimulation, forceLink, forceManyBody, forceCenter, forceCollide,
  type SimulationNodeDatum, type SimulationLinkDatum,
} from "d3-force";

// ── Types ────────────────────────────────────────────────────────────
interface RawNode { id: string; label: string; type: string; story_count: number; x: number; y: number; }
interface RawEdge { source: string; target: string; weight: number; }
interface GraphData { nodes: RawNode[]; edges: RawEdge[]; }

interface SimNode extends SimulationNodeDatum {
  id: string; label: string; type: string; story_count: number;
}
type SimLink = SimulationLinkDatum<SimNode> & { weight: number };

function linkId(val: string | number | SimNode): string {
  return typeof val === "object" ? val.id : String(val);
}

// ── Visual constants ─────────────────────────────────────────────────
const NODE_COLORS: Record<string, string> = {
  person: "#9dc0ff",
  org:    "#f0b34a",
  place:  "#4fbf8b",
  default:"#8b8f97",
};
function nodeColor(type: string) { return NODE_COLORS[type] ?? NODE_COLORS.default; }
function nodeRadius(n: SimNode, max: number) { return 7 + Math.sqrt(n.story_count / max) * 20; }

interface Transform { x: number; y: number; k: number; }
const INIT_XFM: Transform = { x: 0, y: 0, k: 1 };

export default function GraphPage() {
  // Data
  const [graph, setGraph] = useState<GraphData | null>(null);
  const [loading, setLoading] = useState(true);
  const [filterType, setFilterType] = useState("all");
  const [minStories, setMinStories] = useState(1);
  const [selected, setSelected] = useState<SimNode | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);

  // Simulation — lives in a ref; tick state drives React re-renders
  const simRef = useRef<ReturnType<typeof forceSimulation<SimNode, SimLink>> | null>(null);
  const nodesRef = useRef<SimNode[]>([]);
  const linksRef = useRef<SimLink[]>([]);
  const rafRef   = useRef<number | null>(null);
  const [, setTick] = useState(0);
  function bumpTick() {
    if (rafRef.current != null) return;
    rafRef.current = requestAnimationFrame(() => { rafRef.current = null; setTick((t) => t + 1); });
  }

  // Pan/zoom — keep a ref alongside state to avoid stale closures in handlers
  const xfmRef = useRef<Transform>(INIT_XFM);
  const [xfm, _setXfm] = useState<Transform>(INIT_XFM);
  function setXfm(fn: (prev: Transform) => Transform) {
    const next = fn(xfmRef.current);
    xfmRef.current = next;
    _setXfm(next);
  }

  // Container size (measured by ResizeObserver)
  const [size, setSize] = useState({ w: 800, h: 540 });
  const wrapperRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  // Drag state
  const dragRef = useRef<{
    type: "node" | "pan";
    id?: string;
    ox: number; oy: number;
    startX: number; startY: number;
    moved: boolean;
  } | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  // ── ResizeObserver ───────────────────────────────────────────────
  useEffect(() => {
    if (!wrapperRef.current) return;
    const ro = new ResizeObserver((es) => {
      const e = es[0];
      if (e) setSize({ w: e.contentRect.width, h: e.contentRect.height });
    });
    ro.observe(wrapperRef.current);
    return () => ro.disconnect();
  }, []);

  // ── Re-centre when size changes ──────────────────────────────────
  useEffect(() => {
    const sim = simRef.current;
    if (!sim || size.w === 0) return;
    const cf = sim.force("center") as ReturnType<typeof forceCenter> | null;
    cf?.x(size.w / 2).y(size.h / 2);
    sim.alpha(0.2).restart();
  }, [size]);

  // ── Fetch + build simulation ─────────────────────────────────────
  useEffect(() => {
    setLoading(true);
    fetch("/api/intel/entity-graph")
      .then((r) => r.json())
      .then((d: GraphData | null) => {
        const safe = d && Array.isArray(d.nodes) ? d : { nodes: [], edges: [] };
        setGraph(safe);

        const simNodes: SimNode[] = safe.nodes.map((n) => ({ id: n.id, label: n.label, type: n.type, story_count: n.story_count }));
        const simLinks: SimLink[] = safe.edges.map((e) => ({ source: e.source, target: e.target, weight: e.weight }));
        nodesRef.current = simNodes;
        linksRef.current = simLinks;

        const max = Math.max(1, ...simNodes.map((n) => n.story_count));
        const sim = forceSimulation<SimNode, SimLink>(simNodes)
          .velocityDecay(0.65)
          .alphaDecay(0.04)
          .force("link",    forceLink<SimNode, SimLink>(simLinks).id((d) => d.id).distance(100).strength(0.15))
          .force("charge",  forceManyBody<SimNode>().strength((d) => -60 - nodeRadius(d, max) * 4))
          .force("center",  forceCenter(size.w / 2, size.h / 2).strength(0.04))
          .force("collide", forceCollide<SimNode>((d) => nodeRadius(d, max) + 8).strength(0.5))
          .on("tick", bumpTick)
          .on("end",  bumpTick);

        simRef.current = sim;
        setLoading(false);
      })
      .catch(() => setLoading(false));
    return () => {
      simRef.current?.stop();
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Coordinate helpers ───────────────────────────────────────────
  const toWorld = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const pt = svg.createSVGPoint();
    pt.x = clientX; pt.y = clientY;
    const r = pt.matrixTransform(svg.getScreenCTM()!.inverse());
    const { x: tx, y: ty, k } = xfmRef.current;
    return { x: (r.x - tx) / k, y: (r.y - ty) / k };
  }, []);

  // ── Node drag handlers (attached to each <g>) ────────────────────
  function onNodeDown(e: React.PointerEvent, id: string) {
    e.stopPropagation();
    (e.currentTarget as SVGElement).setPointerCapture(e.pointerId);
    const node = nodesRef.current.find((n) => n.id === id);
    if (!node) return;
    const { x, y } = toWorld(e.clientX, e.clientY);
    dragRef.current = { type: "node", id, ox: x - (node.x ?? 0), oy: y - (node.y ?? 0), startX: x, startY: y, moved: false };
    simRef.current?.alphaTarget(0.08).restart();
    setIsDragging(true);
  }
  function onNodeMove(e: React.PointerEvent) {
    const drag = dragRef.current;
    if (!drag || drag.type !== "node") return;
    const { x, y } = toWorld(e.clientX, e.clientY);
    if (!drag.moved && Math.hypot(x - drag.startX, y - drag.startY) > 4) drag.moved = true;
    if (drag.moved) {
      const node = nodesRef.current.find((n) => n.id === drag.id);
      if (node) { node.fx = x - drag.ox; node.fy = y - drag.oy; }
    }
  }
  function onNodeUp(e: React.PointerEvent, n: SimNode) {
    const drag = dragRef.current;
    if (!drag || drag.type !== "node") return;
    const wasMoved = drag.moved;
    dragRef.current = null;
    setIsDragging(false);
    if (!wasMoved) setSelected((prev) => prev?.id === n.id ? null : n);
    const node = nodesRef.current.find((nd) => nd.id === n.id);
    if (node) { node.fx = null; node.fy = null; }
    simRef.current?.alphaTarget(0);
  }

  // ── Background pan handlers (attached to <svg>) ──────────────────
  function onSvgDown(e: React.PointerEvent<SVGSVGElement>) {
    if ((e.target as Element).closest("[data-node]")) return;
    (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
    dragRef.current = { type: "pan", ox: e.clientX - xfmRef.current.x, oy: e.clientY - xfmRef.current.y, startX: e.clientX, startY: e.clientY, moved: false };
  }
  function onSvgMove(e: React.PointerEvent<SVGSVGElement>) {
    const drag = dragRef.current;
    if (!drag) return;
    if (drag.type === "pan") {
      if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 4) { drag.moved = true; setIsDragging(true); }
      if (drag.moved) setXfm((prev) => ({ ...prev, x: e.clientX - drag.ox, y: e.clientY - drag.oy }));
    }
  }
  function onSvgUp() {
    if (dragRef.current?.type === "pan") { dragRef.current = null; setIsDragging(false); }
  }

  // ── Wheel zoom ───────────────────────────────────────────────────
  function onWheel(e: React.WheelEvent<SVGSVGElement>) {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 0.88 : 1.12;
    const svg = svgRef.current;
    if (!svg) return;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX; pt.y = e.clientY;
    const r = pt.matrixTransform(svg.getScreenCTM()!.inverse());
    setXfm((prev) => {
      const k = Math.max(0.15, Math.min(5, prev.k * factor));
      const scale = k / prev.k;
      return { x: r.x - (r.x - prev.x) * scale, y: r.y - (r.y - prev.y) * scale, k };
    });
  }

  // ── Derived display data ─────────────────────────────────────────
  const allNodes = nodesRef.current;
  const allLinks = linksRef.current;

  const filteredNodes = allNodes.filter((n) => {
    if (filterType !== "all" && n.type !== filterType) return false;
    return n.story_count >= minStories;
  });
  const filteredIds = new Set(filteredNodes.map((n) => n.id));
  const filteredLinks = allLinks.filter(
    (e) => filteredIds.has(linkId(e.source)) && filteredIds.has(linkId(e.target))
  );

  const maxCount = Math.max(1, ...filteredNodes.map((n) => n.story_count));
  const entityTypes = Array.from(new Set(allNodes.map((n) => n.type)));
  const selectedNode = selected ? (filteredNodes.find((n) => n.id === selected.id) ?? null) : null;

  // Show labels for selected, hovered, or top-25% by story count
  const sortedCounts = filteredNodes.map((n) => n.story_count).sort((a, b) => b - a);
  const labelThreshold = sortedCounts[Math.floor(sortedCounts.length * 0.25)] ?? 1;

  return (
    <>
      <div className="bar">
        <h1>Graph</h1>
        <div className="seg">
          {["all", ...entityTypes].map((t) => (
            <button key={t} type="button" onClick={() => setFilterType(t)} className={filterType === t ? "on" : ""} style={{ textTransform: "capitalize" }}>
              {t === "all" ? "All" : t}
            </button>
          ))}
        </div>
        <label className="m s" style={{ display: "flex", alignItems: "center", gap: 6 }}>
          Min
          <input
            type="number" min={1} max={100} value={minStories}
            onChange={(e) => { const v = parseInt(e.target.value, 10); if (!isNaN(v) && v >= 1) setMinStories(v); }}
            style={{ width: 44, padding: "2px 6px", border: "1px solid #28292d", borderRadius: 5, background: "#0b0c0d", color: "var(--ink)", fontSize: 12 }}
          />
        </label>
        <span className="sp s f num">{filteredNodes.length} entities · {filteredLinks.length} links</span>
      </div>

      <div className="cols" style={{ flex: 1 }}>

        {/* ── Graph canvas ── */}
        <div ref={wrapperRef} style={{ flex: 1, minWidth: 0, position: "relative", overflow: "hidden", background: "#0a0b0c" }}>
          {loading && (
            <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
              <p className="m">Running layout…</p>
            </div>
          )}
          {!loading && filteredNodes.length === 0 && (
            <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", padding: 32 }}>
              <p className="m" style={{ textAlign: "center", maxWidth: 320 }}>
                {allNodes.length === 0
                  ? "No entities yet — entity extraction requires AI mode on."
                  : "No entities match the current filter."}
              </p>
            </div>
          )}
          {!loading && filteredNodes.length > 0 && (
            <svg
              ref={svgRef}
              width={size.w}
              height={size.h}
              style={{ display: "block", cursor: isDragging ? "grabbing" : "grab", userSelect: "none", touchAction: "none" }}
              onPointerDown={onSvgDown}
              onPointerMove={onSvgMove}
              onPointerUp={onSvgUp}
              onWheel={onWheel}
            >
              <defs>
                {/* Subtle radial gradient background */}
                <radialGradient id="bg-grad" cx="50%" cy="50%" r="60%">
                  <stop offset="0%" stopColor="#141618" />
                  <stop offset="100%" stopColor="#0a0b0c" />
                </radialGradient>
                {/* Glow filters */}
                <filter id="glow-sm" x="-50%" y="-50%" width="200%" height="200%">
                  <feGaussianBlur stdDeviation="3" result="b" />
                  <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
                </filter>
                <filter id="glow-lg" x="-80%" y="-80%" width="260%" height="260%">
                  <feGaussianBlur stdDeviation="8" result="b" />
                  <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
                </filter>
                <filter id="label-bg">
                  <feFlood floodColor="#0a0b0c" floodOpacity="0.85" result="bg" />
                  <feComposite in="bg" in2="SourceGraphic" operator="over" />
                </filter>
              </defs>

              {/* Background gradient rect */}
              <rect width={size.w} height={size.h} fill="url(#bg-grad)" />

              <g transform={`translate(${xfm.x},${xfm.y}) scale(${xfm.k})`}>

                {/* ── Edges ── */}
                <g>
                  {filteredLinks.map((link, i) => {
                    const s = typeof link.source === "object" ? link.source as SimNode : allNodes.find((n) => n.id === link.source);
                    const t = typeof link.target === "object" ? link.target as SimNode : allNodes.find((n) => n.id === link.target);
                    if (!s || !t || s.x == null || t.x == null) return null;
                    const isHighlit = selectedNode?.id === s.id || selectedNode?.id === t.id;
                    const isHov     = hovered === s.id || hovered === t.id;
                    const opacity   = isHighlit ? 0.75 : isHov ? 0.55 : 0.2;
                    const color     = isHighlit ? "#ff8a5c" : isHov ? "#c3c6cc" : "#4a4d55";
                    const w         = Math.min(3.5, 0.6 + link.weight * 0.25);
                    return (
                      <line
                        key={i}
                        x1={s.x} y1={s.y} x2={t.x} y2={t.y}
                        stroke={color}
                        strokeWidth={w}
                        strokeOpacity={opacity}
                        pointerEvents="none"
                        filter={isHighlit ? "url(#glow-sm)" : undefined}
                      />
                    );
                  })}
                </g>

                {/* ── Nodes ── */}
                <g>
                  {filteredNodes.map((n) => {
                    if (n.x == null || n.y == null) return null;
                    const r     = nodeRadius(n, maxCount);
                    const col   = nodeColor(n.type);
                    const isSel = selectedNode?.id === n.id;
                    const isHov = hovered === n.id;
                    const showLabel = isSel || isHov || n.story_count >= labelThreshold;

                    return (
                      <g
                        key={n.id}
                        data-node="1"
                        transform={`translate(${n.x},${n.y})`}
                        style={{ cursor: "grab" }}
                        onPointerDown={(e) => onNodeDown(e, n.id)}
                        onPointerMove={onNodeMove}
                        onPointerUp={(e) => onNodeUp(e, n)}
                        onPointerEnter={() => setHovered(n.id)}
                        onPointerLeave={() => setHovered(null)}
                      >
                        {/* Outer glow when selected / hovered */}
                        {(isSel || isHov) && (
                          <circle
                            r={r + 4}
                            fill={col}
                            fillOpacity={isSel ? 0.2 : 0.1}
                            filter="url(#glow-lg)"
                            pointerEvents="none"
                          />
                        )}

                        {/* Selection ring */}
                        {isSel && (
                          <circle r={r + 7} fill="none" stroke={col} strokeWidth={1.5} strokeOpacity={0.5} filter="url(#glow-sm)" />
                        )}

                        {/* Node body */}
                        <circle
                          r={r}
                          fill={col}
                          fillOpacity={isSel ? 1 : isHov ? 0.92 : 0.78}
                          stroke={isSel ? "#fff" : isHov ? col : col}
                          strokeWidth={isSel ? 2 : isHov ? 1.5 : 1}
                          strokeOpacity={isSel ? 0.9 : isHov ? 0.6 : 0.3}
                        />

                        {/* Story count badge — only on large nodes */}
                        {r > 15 && (
                          <text
                            textAnchor="middle"
                            dominantBaseline="central"
                            fontSize={Math.max(9, Math.round(r * 0.5))}
                            fill={isSel ? "#0f1011" : "#0f1011"}
                            fontWeight={700}
                            pointerEvents="none"
                          >
                            {n.story_count}
                          </text>
                        )}

                        {/* Label */}
                        {showLabel && (
                          <text
                            y={r + 14}
                            textAnchor="middle"
                            fontSize={11}
                            fontWeight={isSel ? 600 : isHov ? 500 : 400}
                            fill={isSel ? "#eeeff1" : isHov ? "#d6d8dc" : "#8b8f97"}
                            stroke="#0a0b0c"
                            strokeWidth={3}
                            strokeLinejoin="round"
                            paintOrder="stroke"
                            pointerEvents="none"
                          >
                            {n.label.length > 22 ? n.label.slice(0, 20) + "…" : n.label}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </g>

              </g>
            </svg>
          )}

          {/* Zoom controls */}
          {!loading && filteredNodes.length > 0 && (
            <div style={{ position: "absolute", bottom: 16, right: 16, display: "flex", flexDirection: "column", gap: 4 }}>
              {[{ label: "+", fn: (k: number) => k * 1.25 }, { label: "−", fn: (k: number) => k * 0.8 }].map(({ label, fn }) => (
                <button key={label} className="b g x" onClick={() => setXfm((p) => {
                  const k = Math.max(0.15, Math.min(5, fn(p.k)));
                  const cx = size.w / 2, cy = size.h / 2;
                  return { x: cx - (cx - p.x) * (k / p.k), y: cy - (cy - p.y) * (k / p.k), k };
                })}>
                  {label}
                </button>
              ))}
              <button className="b g x" title="Reset view" onClick={() => { xfmRef.current = INIT_XFM; _setXfm(INIT_XFM); }}>
                <svg className="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3H3v2M3 3l3 3M11 3h2v2M13 3l-3 3M5 13H3v-2M3 13l3-3M11 13h2v-2M13 13l-3-3" /></svg>
              </button>
            </div>
          )}

          {/* Legend */}
          {!loading && filteredNodes.length > 0 && (
            <div style={{ position: "absolute", bottom: 16, left: 16, display: "flex", gap: 10, flexWrap: "wrap" }}>
              {Object.entries(NODE_COLORS)
                .filter(([k]) => k !== "default" && entityTypes.includes(k))
                .map(([type, col]) => (
                  <span key={type} className="s f" style={{ display: "flex", alignItems: "center", gap: 5, textTransform: "capitalize" }}>
                    <span style={{ width: 8, height: 8, borderRadius: "50%", background: col, display: "inline-block", boxShadow: `0 0 6px ${col}88` }} />
                    {type}
                  </span>
                ))}
            </div>
          )}
        </div>

        {/* ── Sidebar ── */}
        <aside style={{ width: 256, flexShrink: 0, borderLeft: "1px solid #1c1d20", display: "flex", flexDirection: "column" }}>
          <div className="scroll" style={{ flex: 1, padding: 16, display: "flex", flexDirection: "column", gap: 20 }}>
            {!selectedNode ? (
              <p className="m s" style={{ marginTop: 8 }}>Click a node to see entity details.</p>
            ) : (
              <>
                <div>
                  <span
                    className="s"
                    style={{ color: nodeColor(selectedNode.type), fontWeight: 500, textTransform: "capitalize" }}
                  >
                    {selectedNode.type}
                  </span>
                  <h2 style={{ fontSize: 18, fontWeight: 600, margin: "2px 0 4px", letterSpacing: "-.012em" }}>
                    {selectedNode.label}
                  </h2>
                  <p className="m s">{selectedNode.story_count} {selectedNode.story_count === 1 ? "story" : "stories"}</p>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <Link href={`/intel/entity/${encodeURIComponent(selectedNode.label)}`} className="b p" style={{ justifyContent: "center" }}>
                    Open entity profile
                  </Link>
                  <Link href={`/search?q=${encodeURIComponent(selectedNode.label)}`} className="b" style={{ justifyContent: "center" }}>
                    Search stories
                  </Link>
                </div>

                {/* Co-appearing entities */}
                {(() => {
                  const related = filteredLinks
                    .filter((e) => linkId(e.source) === selectedNode.id || linkId(e.target) === selectedNode.id)
                    .sort((a, b) => b.weight - a.weight)
                    .slice(0, 10);
                  if (!related.length) return null;
                  return (
                    <div>
                      <h3 className="s f" style={{ fontWeight: 400, marginBottom: 8 }}>Often appears with</h3>
                      <div style={{ display: "flex", flexDirection: "column" }}>
                        {related.map((e) => {
                          const otherId = linkId(e.source) === selectedNode.id ? linkId(e.target) : linkId(e.source);
                          const other = allNodes.find((n) => n.id === otherId);
                          if (!other) return null;
                          return (
                            <button
                              key={otherId}
                              onClick={() => setSelected(other)}
                              style={{ display: "flex", justifyContent: "space-between", alignItems: "center", minHeight: 32, borderBottom: "1px solid #1c1d20" }}
                            >
                              <span style={{ color: nodeColor(other.type), fontWeight: 500 }}>{other.label}</span>
                              <span className="s f num">{e.weight}×</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}
              </>
            )}
          </div>
        </aside>

      </div>
    </>
  );
}
