"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

interface GraphNode {
  id: string;
  label: string;
  type: string;
  story_count: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  pinned?: boolean;
}

interface GraphEdge {
  source: string;
  target: string;
  weight: number;
}

interface WatchlistEntry { id: number; name: string }

const NODE_COLORS: Record<string, string> = {
  person: "#60a5fa",
  org: "#34d399",
  place: "#fbbf24",
};

const W = 920;
const H = 600;

function forceStep(nodes: GraphNode[], edges: GraphEdge[], alpha: number): void {
  const cx = W / 2, cy = H / 2;
  const REPEL = 4500, SPRING = 0.05, GRAVITY = 0.012, DAMP = 0.78;
  const edgeMap = new Map<string, GraphNode>();
  for (const n of nodes) edgeMap.set(n.id, n);

  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i], b = nodes[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      const dist2 = Math.max(dx * dx + dy * dy, 1);
      const dist = Math.sqrt(dist2);
      const f = (REPEL * alpha) / dist2;
      const fx = (f * dx) / dist, fy = (f * dy) / dist;
      if (!a.pinned) { a.vx -= fx; a.vy -= fy; }
      if (!b.pinned) { b.vx += fx; b.vy += fy; }
    }
  }

  for (const e of edges) {
    const s = edgeMap.get(e.source), t = edgeMap.get(e.target);
    if (!s || !t) continue;
    const dx = t.x - s.x, dy = t.y - s.y;
    const dist = Math.sqrt(dx * dx + dy * dy) || 1;
    const ideal = 90 + 160 / (e.weight + 1);
    const f = SPRING * (dist - ideal) * e.weight * alpha;
    const fx = (f * dx) / dist, fy = (f * dy) / dist;
    if (!s.pinned) { s.vx += fx; s.vy += fy; }
    if (!t.pinned) { t.vx -= fx; t.vy -= fy; }
  }

  for (const n of nodes) {
    if (n.pinned) { n.vx = 0; n.vy = 0; continue; }
    n.vx += (cx - n.x) * GRAVITY * alpha;
    n.vy += (cy - n.y) * GRAVITY * alpha;
    n.x += n.vx; n.y += n.vy;
    n.vx *= DAMP; n.vy *= DAMP;
  }
}

export default function GraphPage() {
  const router = useRouter();
  const svgRef = useRef<SVGSVGElement>(null);

  const [days, setDays] = useState(7);
  const [minCooccur, setMinCooccur] = useState(2);
  const [watchlistId, setWatchlistId] = useState("");
  const [watchlist, setWatchlist] = useState<WatchlistEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [shownTypes, setShownTypes] = useState(new Set(["person", "org", "place"]));

  const nodesRef = useRef<GraphNode[]>([]);
  const edgesRef = useRef<GraphEdge[]>([]);
  const alphaRef = useRef(0);
  const rafRef = useRef<number | undefined>(undefined);
  const [, forceUpdate] = useState(0);

  const [vp, setVp] = useState({ x: 0, y: 0, scale: 1 });
  const vpRef = useRef({ x: 0, y: 0, scale: 1 });
  useEffect(() => { vpRef.current = vp; }, [vp]);

  const dragRef = useRef<{ id: string; mx: number; my: number; nx: number; ny: number } | null>(null);
  const panRef = useRef<{ mx: number; my: number; vx: number; vy: number } | null>(null);
  const interactingRef = useRef(false);

  const [hovered, setHovered] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [mouse, setMouse] = useState({ x: 0, y: 0 });

  useEffect(() => {
    fetch("/api/watchlist").then(r => r.json()).then(setWatchlist).catch(() => {});
  }, []);

  const startLoop = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    function loop() {
      if (alphaRef.current < 0.004) { forceUpdate(t => t + 1); return; }
      const steps = alphaRef.current > 0.5 ? 6 : alphaRef.current > 0.15 ? 3 : 1;
      for (let i = 0; i < steps; i++) forceStep(nodesRef.current, edgesRef.current, alphaRef.current);
      alphaRef.current *= 0.96;
      forceUpdate(t => t + 1);
      rafRef.current = requestAnimationFrame(loop);
    }
    rafRef.current = requestAnimationFrame(loop);
  }, []);

  useEffect(() => {
    setLoading(true);
    const params = new URLSearchParams({ days: String(days), min_cooccur: String(minCooccur) });
    if (watchlistId) params.set("watchlist_id", watchlistId);
    fetch(`/api/intel/entity-graph?${params}`)
      .then(r => r.json())
      .then((raw: { nodes: Omit<GraphNode, "x"|"y"|"vx"|"vy">[], edges: GraphEdge[] }) => {
        const nodes: GraphNode[] = raw.nodes.map((n, i) => {
          const angle = (2 * Math.PI * i) / (raw.nodes.length || 1);
          const r = Math.min(W, H) * 0.32;
          return { ...n, x: W / 2 + r * Math.cos(angle), y: H / 2 + r * Math.sin(angle), vx: 0, vy: 0 };
        });
        nodesRef.current = nodes;
        edgesRef.current = raw.edges;
        alphaRef.current = 1;
        setSelected(null);
        setVp({ x: 0, y: 0, scale: 1 });
        startLoop();
      })
      .catch(() => { nodesRef.current = []; edgesRef.current = []; forceUpdate(t => t + 1); })
      .finally(() => setLoading(false));
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); };
  }, [days, minCooccur, watchlistId, startLoop]);

  function toSvg(e: { clientX: number; clientY: number }) {
    const rect = svgRef.current!.getBoundingClientRect();
    return { sx: (e.clientX - rect.left) * (W / rect.width), sy: (e.clientY - rect.top) * (H / rect.height) };
  }

  function handleWheel(e: React.WheelEvent) {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 0.88 : 1.14;
    const { sx, sy } = toSvg(e);
    setVp(prev => {
      const newScale = Math.min(Math.max(prev.scale * factor, 0.25), 5);
      return { scale: newScale, x: sx - (sx - prev.x) * (newScale / prev.scale), y: sy - (sy - prev.y) * (newScale / prev.scale) };
    });
  }

  function handleSvgMouseDown(e: React.MouseEvent) {
    if ((e.target as Element).closest("[data-node]")) return;
    panRef.current = { mx: e.clientX, my: e.clientY, vx: vpRef.current.x, vy: vpRef.current.y };
    interactingRef.current = true;
  }

  function handleNodeMouseDown(e: React.MouseEvent, id: string) {
    e.stopPropagation();
    const node = nodesRef.current.find(n => n.id === id);
    if (!node) return;
    dragRef.current = { id, mx: e.clientX, my: e.clientY, nx: node.x, ny: node.y };
    node.pinned = true;
    interactingRef.current = true;
    if (alphaRef.current < 0.1) { alphaRef.current = 0.25; startLoop(); }
  }

  function handleMouseMove(e: React.MouseEvent) {
    const { sx, sy } = toSvg(e);
    setMouse({ x: sx, y: sy });

    if (dragRef.current) {
      const { id, mx, my, nx, ny } = dragRef.current;
      const rect = svgRef.current!.getBoundingClientRect();
      const scl = vpRef.current.scale;
      const dx = (e.clientX - mx) * (W / rect.width) / scl;
      const dy = (e.clientY - my) * (H / rect.height) / scl;
      const node = nodesRef.current.find(n => n.id === id);
      if (node) { node.x = nx + dx; node.y = ny + dy; }
      forceUpdate(t => t + 1);
    } else if (panRef.current) {
      const { mx, my, vx, vy } = panRef.current;
      const rect = svgRef.current!.getBoundingClientRect();
      const nx = vx + (e.clientX - mx) * (W / rect.width);
      const ny = vy + (e.clientY - my) * (H / rect.height);
      setVp(prev => ({ ...prev, x: nx, y: ny }));
    }
  }

  function handleMouseUp() {
    if (dragRef.current) {
      const node = nodesRef.current.find(n => n.id === dragRef.current!.id);
      if (node) node.pinned = false;
      dragRef.current = null;
    }
    panRef.current = null;
    interactingRef.current = false;
  }

  function handleNodeClick(e: React.MouseEvent, id: string) {
    e.stopPropagation();
    setSelected(prev => (prev === id ? null : id));
  }

  function handleNodeDblClick(e: React.MouseEvent, id: string) {
    e.stopPropagation();
    router.push(`/intel/entity/${encodeURIComponent(id)}`);
  }

  const nodes = nodesRef.current;
  const edges = edgesRef.current;
  const nodeMap = new Map(nodes.map(n => [n.id, n]));

  const visibleNodes = nodes.filter(n => shownTypes.has(n.type));
  const visibleIds = new Set(visibleNodes.map(n => n.id));
  const visibleEdges = edges.filter(e => visibleIds.has(e.source) && visibleIds.has(e.target));

  const selectedNeighbours = selected
    ? new Set(visibleEdges.filter(e => e.source === selected || e.target === selected).flatMap(e => [e.source, e.target]))
    : null;

  const nodeR = (n: GraphNode) => Math.max(5, Math.min(24, 4 + n.story_count * 1.6));
  const selectedNode = selected ? nodeMap.get(selected) ?? null : null;
  const hoveredNode = hovered ? nodeMap.get(hovered) ?? null : null;

  const cursorStyle = dragRef.current || panRef.current ? "grabbing" : "grab";

  const tooltipFlip = mouse.x + 200 > W * 0.85;

  function toggleType(type: string) {
    setShownTypes(prev => { const n = new Set(prev); n.has(type) ? n.delete(type) : n.add(type); return n; });
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      {/* Header */}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-semibold text-zinc-100">Entity Graph</h1>
        <span className="text-xs text-zinc-500">co-occurrence network</span>
        <div className="ml-auto flex flex-wrap items-center gap-2 text-sm">
          {/* Type toggles */}
          <div className="flex gap-1">
            {Object.entries(NODE_COLORS).map(([type, color]) => {
              const on = shownTypes.has(type);
              return (
                <button
                  key={type}
                  onClick={() => toggleType(type)}
                  className="flex items-center gap-1 rounded px-2 py-1 text-xs transition-all"
                  style={{
                    background: on ? color + "20" : "transparent",
                    color: on ? color : "#52525b",
                    border: `1px solid ${on ? color + "50" : "#3f3f46"}`,
                  }}
                >
                  <span className="inline-block h-2 w-2 rounded-full" style={{ background: on ? color : "#52525b" }} />
                  {type}
                </button>
              );
            })}
          </div>

          <label className="flex items-center gap-1.5 text-zinc-400">
            Window
            <select value={days} onChange={e => setDays(Number(e.target.value))} className="rounded bg-zinc-800 px-2 py-1 text-zinc-200 outline-none focus:ring-1 focus:ring-amber-500/50">
              {[1, 3, 7, 14, 30].map(d => <option key={d} value={d}>{d}d</option>)}
            </select>
          </label>
          <label className="flex items-center gap-1.5 text-zinc-400">
            Min links
            <select value={minCooccur} onChange={e => setMinCooccur(Number(e.target.value))} className="rounded bg-zinc-800 px-2 py-1 text-zinc-200 outline-none focus:ring-1 focus:ring-amber-500/50">
              {[1, 2, 3, 5].map(v => <option key={v} value={v}>{v}</option>)}
            </select>
          </label>
          {watchlist.length > 0 && (
            <select value={watchlistId} onChange={e => setWatchlistId(e.target.value)} className="rounded bg-zinc-800 px-2 py-1 text-xs text-zinc-300 outline-none focus:ring-1 focus:ring-amber-500/50">
              <option value="">All topics</option>
              {watchlist.map(w => <option key={w.id} value={String(w.id)}>{w.name}</option>)}
            </select>
          )}
          <button onClick={() => setVp({ x: 0, y: 0, scale: 1 })} className="rounded bg-zinc-800 px-2 py-1 text-xs text-zinc-400 hover:text-zinc-200 transition-colors" title="Reset zoom/pan">
            ⟲ reset
          </button>
        </div>
      </div>

      {/* Canvas */}
      <div
        className="relative overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950 select-none"
        style={{ cursor: cursorStyle }}
      >
        {loading && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-zinc-950/80">
            <span className="text-sm text-zinc-400">computing layout…</span>
          </div>
        )}
        {!loading && visibleNodes.length === 0 && (
          <div className="flex h-56 items-center justify-center text-sm text-zinc-500">
            No co-occurring entities found. Try a wider time range or lower min-links.
          </div>
        )}

        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          width="100%"
          style={{ height: H, display: "block" }}
          onWheel={handleWheel}
          onMouseDown={handleSvgMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
          onClick={() => setSelected(null)}
        >
          <g transform={`translate(${vp.x},${vp.y}) scale(${vp.scale})`}>
            {/* edges */}
            {visibleEdges.map((e, i) => {
              const s = nodeMap.get(e.source), t = nodeMap.get(e.target);
              if (!s || !t) return null;
              const lit = !selected && !hovered
                || e.source === selected || e.target === selected
                || e.source === hovered || e.target === hovered;
              return (
                <line
                  key={i}
                  x1={s.x} y1={s.y} x2={t.x} y2={t.y}
                  stroke={lit ? "#52525b" : "#27272a"}
                  strokeWidth={Math.min(e.weight * 1.5, 7) / vp.scale}
                  opacity={lit ? 0.85 : 0.08}
                />
              );
            })}

            {/* edge weight labels (only when zoomed in) */}
            {vp.scale > 1.5 && visibleEdges.map((e, i) => {
              const s = nodeMap.get(e.source), t = nodeMap.get(e.target);
              if (!s || !t) return null;
              const lit = e.source === selected || e.target === selected || e.source === hovered || e.target === hovered;
              if (!lit) return null;
              return (
                <text
                  key={`lbl-${i}`}
                  x={(s.x + t.x) / 2}
                  y={(s.y + t.y) / 2}
                  fontSize={9 / vp.scale}
                  fill="#71717a"
                  textAnchor="middle"
                  className="pointer-events-none select-none"
                >
                  {e.weight}×
                </text>
              );
            })}

            {/* nodes */}
            {visibleNodes.map(n => {
              const r = nodeR(n);
              const sr = r / vp.scale;
              const isSelected = n.id === selected;
              const isHovered = n.id === hovered;
              const isFaded = selected !== null && !isSelected && !(selectedNeighbours?.has(n.id) ?? false);
              const color = NODE_COLORS[n.type] ?? "#a1a1aa";
              const fs = Math.max(7, Math.min(11, 10 / vp.scale));
              return (
                <g
                  key={n.id}
                  data-node="1"
                  transform={`translate(${n.x},${n.y})`}
                  style={{ cursor: "pointer" }}
                  opacity={isFaded ? 0.12 : 1}
                  onMouseDown={ev => handleNodeMouseDown(ev, n.id)}
                  onClick={ev => handleNodeClick(ev, n.id)}
                  onDoubleClick={ev => handleNodeDblClick(ev, n.id)}
                  onMouseEnter={() => setHovered(n.id)}
                  onMouseLeave={() => setHovered(null)}
                >
                  {/* glow ring for selected */}
                  {isSelected && (
                    <circle r={sr + 5 / vp.scale} fill="none" stroke="white" strokeWidth={1.5 / vp.scale} opacity={0.3} />
                  )}
                  <circle
                    r={isHovered ? sr * 1.18 : sr}
                    fill={color}
                    fillOpacity={isSelected ? 1 : isHovered ? 0.92 : 0.72}
                    stroke={isSelected ? "white" : isHovered ? color : "none"}
                    strokeWidth={isSelected ? 2 / vp.scale : 1 / vp.scale}
                  />
                  <text
                    y={sr + fs + 3 / vp.scale}
                    textAnchor="middle"
                    fontSize={fs}
                    fill={isSelected ? "#fff" : isHovered ? "#e4e4e7" : "#a1a1aa"}
                    fontWeight={isSelected || isHovered ? "600" : "400"}
                    className="pointer-events-none select-none"
                  >
                    {n.label.length > 22 ? n.label.slice(0, 20) + "…" : n.label}
                  </text>
                </g>
              );
            })}
          </g>

          {/* Tooltip — in raw SVG coords so it doesn't zoom with the graph */}
          {hoveredNode && !dragRef.current && (
            <g>
              <rect
                x={tooltipFlip ? mouse.x - 196 : mouse.x + 10}
                y={Math.min(mouse.y - 20, H - 56)}
                width={186}
                height={50}
                rx={5}
                fill="#18181b"
                stroke="#3f3f46"
                strokeWidth={1}
              />
              <text
                x={tooltipFlip ? mouse.x - 188 : mouse.x + 18}
                y={Math.min(mouse.y - 20, H - 56) + 17}
                fontSize={11}
                fill="#e4e4e7"
                fontWeight="600"
                className="pointer-events-none select-none"
              >
                {hoveredNode.label.length > 24 ? hoveredNode.label.slice(0, 22) + "…" : hoveredNode.label}
              </text>
              <text
                x={tooltipFlip ? mouse.x - 188 : mouse.x + 18}
                y={Math.min(mouse.y - 20, H - 56) + 34}
                fontSize={10}
                fill="#71717a"
                className="pointer-events-none select-none"
              >
                {hoveredNode.type}  ·  {hoveredNode.story_count} stor{hoveredNode.story_count === 1 ? "y" : "ies"}  ·  dbl-click to open
              </text>
            </g>
          )}
        </svg>
      </div>

      {/* Footer */}
      <div className="mt-2 flex items-center justify-between text-xs text-zinc-600">
        <span>scroll to zoom · drag canvas to pan · drag nodes to reposition · click to focus · double-click to open profile</span>
        {visibleNodes.length > 0 && (
          <span>{visibleNodes.length} nodes · {visibleEdges.length} edges{alphaRef.current > 0.01 ? " · simulating…" : ""}</span>
        )}
      </div>

      {/* Selected entity panel */}
      {selectedNode && (
        <div className="mt-4 rounded-lg border border-zinc-800 bg-zinc-900 p-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <div
                  className="h-3 w-3 rounded-full shrink-0"
                  style={{ background: NODE_COLORS[selectedNode.type] ?? "#a1a1aa" }}
                />
                <span className="text-sm font-semibold text-zinc-100">{selectedNode.label}</span>
                <span
                  className="rounded px-1.5 py-0.5 text-xs"
                  style={{ background: (NODE_COLORS[selectedNode.type] ?? "#a1a1aa") + "22", color: NODE_COLORS[selectedNode.type] ?? "#a1a1aa" }}
                >
                  {selectedNode.type}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-zinc-500">
                {selectedNode.story_count} stor{selectedNode.story_count === 1 ? "y" : "ies"} in selected window
              </p>
            </div>
            <button
              onClick={() => router.push(`/intel/entity/${encodeURIComponent(selectedNode.id)}`)}
              className="shrink-0 rounded bg-zinc-800 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-700 hover:text-white transition-colors"
            >
              Open profile →
            </button>
          </div>

          {/* Co-occurrence chips */}
          {(() => {
            const peers = visibleEdges
              .filter(e => e.source === selected || e.target === selected)
              .sort((a, b) => b.weight - a.weight)
              .map(e => ({ id: e.source === selected ? e.target : e.source, weight: e.weight }));
            if (!peers.length) return null;
            return (
              <div className="mt-3 border-t border-zinc-800 pt-3">
                <p className="mb-2 text-xs font-medium text-zinc-400">Co-occurs with</p>
                <div className="flex flex-wrap gap-1.5">
                  {peers.map(({ id, weight }) => {
                    const peer = nodeMap.get(id);
                    if (!peer) return null;
                    const color = NODE_COLORS[peer.type] ?? "#a1a1aa";
                    return (
                      <button
                        key={id}
                        onClick={() => setSelected(id)}
                        className="flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs transition-opacity hover:opacity-75"
                        style={{ background: color + "18", border: `1px solid ${color}40`, color }}
                      >
                        {id}
                        <span className="opacity-50">{weight}×</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
}
