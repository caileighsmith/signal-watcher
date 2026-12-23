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
  vx: number;
  vy: number;
}

interface GraphEdge {
  source: string;
  target: string;
  weight: number;
}

interface GraphData {
  nodes: Omit<GraphNode, "x" | "y" | "vx" | "vy">[];
  edges: GraphEdge[];
}

const NODE_COLORS: Record<string, string> = {
  person: "#60a5fa",
  org: "#34d399",
  place: "#fbbf24",
};

function runForce(nodes: GraphNode[], edges: GraphEdge[], W: number, H: number): void {
  const cx = W / 2;
  const cy = H / 2;
  const REPEL = 3500;
  const SPRING = 0.04;
  const GRAVITY = 0.008;
  const DAMP = 0.85;
  const ITERS = 200;

  for (let iter = 0; iter < ITERS; iter++) {
    // repulsion
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const dx = nodes[j].x - nodes[i].x;
        const dy = nodes[j].y - nodes[i].y;
        const dist2 = dx * dx + dy * dy || 1;
        const dist = Math.sqrt(dist2);
        const f = REPEL / dist2;
        nodes[i].vx -= (f * dx) / dist;
        nodes[i].vy -= (f * dy) / dist;
        nodes[j].vx += (f * dx) / dist;
        nodes[j].vy += (f * dy) / dist;
      }
    }

    // spring attraction along edges
    for (const e of edges) {
      const s = nodes.find((n) => n.id === e.source);
      const t = nodes.find((n) => n.id === e.target);
      if (!s || !t) continue;
      const dx = t.x - s.x;
      const dy = t.y - s.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const ideal = 80 + 200 / (e.weight + 1);
      const f = SPRING * (dist - ideal) * e.weight;
      s.vx += (f * dx) / dist;
      s.vy += (f * dy) / dist;
      t.vx -= (f * dx) / dist;
      t.vy -= (f * dy) / dist;
    }

    // gravity toward center
    for (const n of nodes) {
      n.vx += (cx - n.x) * GRAVITY;
      n.vy += (cy - n.y) * GRAVITY;
    }

    // integrate + dampen
    for (const n of nodes) {
      n.x += n.vx;
      n.y += n.vy;
      n.vx *= DAMP;
      n.vy *= DAMP;
    }
  }
}

function initNodes(raw: GraphData["nodes"], W: number, H: number): GraphNode[] {
  return raw.map((n, i) => {
    const angle = (2 * Math.PI * i) / raw.length;
    const r = Math.min(W, H) * 0.3;
    return {
      ...n,
      x: W / 2 + r * Math.cos(angle),
      y: H / 2 + r * Math.sin(angle),
      vx: 0,
      vy: 0,
    };
  });
}

export default function GraphPage() {
  const [days, setDays] = useState(7);
  const [minCooccur, setMinCooccur] = useState(2);
  const [data, setData] = useState<{ nodes: GraphNode[]; edges: GraphEdge[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [hovered, setHovered] = useState<GraphNode | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const router = useRouter();
  const W = 860;
  const H = 560;

  useEffect(() => {
    setLoading(true);
    const params = new URLSearchParams({ days: String(days), min_cooccur: String(minCooccur) });
    fetch(`/api/intel/entity-graph?${params.toString()}`)
      .then((r) => r.json())
      .then((raw: GraphData) => {
        const nodes = initNodes(raw.nodes, W, H);
        runForce(nodes, raw.edges, W, H);
        setData({ nodes, edges: raw.edges });
        setSelected(null);
      })
      .catch(() => setData({ nodes: [], edges: [] }))
      .finally(() => setLoading(false));
  }, [days, minCooccur]);

  const nodeMap = new Map(data?.nodes.map((n) => [n.id, n]) ?? []);

  const selectedNeighbours = selected
    ? new Set(
        data?.edges
          .filter((e) => e.source === selected || e.target === selected)
          .flatMap((e) => [e.source, e.target]) ?? []
      )
    : null;

  const nodeRadius = (n: GraphNode) => Math.max(5, Math.min(20, 4 + n.story_count * 1.5));

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <div className="mb-4 flex flex-wrap items-center gap-4">
        <h1 className="text-lg font-semibold text-zinc-100">Entity Graph</h1>
        <span className="text-xs text-zinc-500">entity co-occurrence network</span>
        <div className="ml-auto flex flex-wrap items-center gap-3 text-sm">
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
          <label className="flex items-center gap-1.5 text-zinc-400">
            Min links
            <select
              value={minCooccur}
              onChange={(e) => setMinCooccur(Number(e.target.value))}
              className="rounded bg-zinc-800 px-2 py-1 text-zinc-200 outline-none focus:ring-1 focus:ring-amber-500/50"
            >
              {[1, 2, 3, 5].map((v) => (
                <option key={v} value={v}>{v}</option>
              ))}
            </select>
          </label>
          {selected && (
            <button
              onClick={() => setSelected(null)}
              className="rounded bg-zinc-800 px-2 py-1 text-xs text-zinc-400 hover:text-zinc-200"
            >
              clear focus
            </button>
          )}
        </div>
      </div>

      <div className="relative overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950">
        {loading && (
          <div className="absolute inset-0 flex items-center justify-center bg-zinc-950/80 z-10">
            <span className="text-sm text-zinc-400">computing layout…</span>
          </div>
        )}

        {!loading && data && data.nodes.length === 0 && (
          <div className="flex h-56 items-center justify-center text-sm text-zinc-500">
            No co-occurring entities found in this window. Try a wider time range or lower min-links.
          </div>
        )}

        {data && data.nodes.length > 0 && (
          <svg
            ref={svgRef}
            viewBox={`0 0 ${W} ${H}`}
            width="100%"
            className="block"
            style={{ height: H }}
          >
            {/* edges */}
            <g>
              {data.edges.map((e, i) => {
                const s = nodeMap.get(e.source);
                const t = nodeMap.get(e.target);
                if (!s || !t) return null;
                const isHighlit =
                  selected === null ||
                  e.source === selected ||
                  e.target === selected;
                return (
                  <line
                    key={i}
                    x1={s.x}
                    y1={s.y}
                    x2={t.x}
                    y2={t.y}
                    strokeWidth={Math.min(e.weight, 6)}
                    stroke={isHighlit ? "#52525b" : "#27272a"}
                    opacity={isHighlit ? 0.9 : 0.15}
                  />
                );
              })}
            </g>

            {/* nodes */}
            <g>
              {data.nodes.map((n) => {
                const r = nodeRadius(n);
                const isSelected = n.id === selected;
                const isFaded =
                  selected !== null &&
                  !isSelected &&
                  !(selectedNeighbours?.has(n.id) ?? false);
                const color = NODE_COLORS[n.type] ?? "#a1a1aa";
                return (
                  <g
                    key={n.id}
                    transform={`translate(${n.x},${n.y})`}
                    className="cursor-pointer"
                    onClick={() => {
                      if (n.id === selected) {
                        router.push(`/intel/entity/${encodeURIComponent(n.id)}`);
                      } else {
                        setSelected(n.id);
                      }
                    }}
                    onMouseEnter={() => setHovered(n)}
                    onMouseLeave={() => setHovered(null)}
                    opacity={isFaded ? 0.2 : 1}
                  >
                    <circle
                      r={r}
                      fill={color}
                      fillOpacity={isSelected ? 1 : 0.75}
                      stroke={isSelected ? "white" : color}
                      strokeWidth={isSelected ? 2 : 0}
                    />
                    {r >= 10 && (
                      <text
                        y={r + 10}
                        textAnchor="middle"
                        fontSize={10}
                        fill="#a1a1aa"
                        className="select-none pointer-events-none"
                      >
                        {n.label.length > 18 ? n.label.slice(0, 16) + "…" : n.label}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          </svg>
        )}

        {/* hover tooltip */}
        {hovered && (
          <div className="pointer-events-none absolute left-3 top-3 rounded bg-zinc-900 border border-zinc-700 px-3 py-2 text-xs text-zinc-200 shadow-lg">
            <span className="font-medium">{hovered.label}</span>
            <span
              className="ml-2 rounded px-1.5 py-0.5"
              style={{ background: (NODE_COLORS[hovered.type] ?? "#a1a1aa") + "33", color: NODE_COLORS[hovered.type] ?? "#a1a1aa" }}
            >
              {hovered.type}
            </span>
            <span className="ml-2 text-zinc-400">{hovered.story_count} stor{hovered.story_count === 1 ? "y" : "ies"}</span>
          </div>
        )}
      </div>

      {/* legend */}
      <div className="mt-3 flex flex-wrap gap-4 text-xs text-zinc-500">
        {Object.entries(NODE_COLORS).map(([type, color]) => (
          <span key={type} className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: color }} />
            {type}
          </span>
        ))}
        <span className="text-zinc-600">Node size = story count · Edge thickness = co-occurrence strength · Click once to focus, click again to open profile</span>
      </div>

      {/* selected entity detail */}
      {selected && data && (
        <div className="mt-4 rounded-lg border border-zinc-800 bg-zinc-900 p-4">
          <p className="text-sm font-medium text-zinc-200">{selected}</p>
          <p className="mt-1 text-xs text-zinc-500">
            Connected to:{" "}
            {data.edges
              .filter((e) => e.source === selected || e.target === selected)
              .map((e) => (e.source === selected ? e.target : e.source))
              .join(", ")}
          </p>
        </div>
      )}
    </div>
  );
}
