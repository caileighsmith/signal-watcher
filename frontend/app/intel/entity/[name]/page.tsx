"use client";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { useAI } from "@/lib/ai-context";

interface EntityEnrichment {
  entity_name: string;
  entity_type: string;
  wikipedia_title: string;
  wikipedia_summary: string;
  wikipedia_image: string;
  wikipedia_url: string;
  ddg_abstract: string;
  ddg_image: string;
  ai_brief: string;
  fetched_at: string;
  ai_generated_at: string;
  is_stale: boolean;
}

interface StoryBrief {
  id: number;
  headline: string;
  confidence: string;
  first_seen_at: string;
  updated_at: string;
  source_count: number;
}

interface CoEntity {
  name: string;
  type: string;
  count: number;
}

interface DailyCount {
  day: string;
  count: number;
}

interface TagCount {
  tag: string;
  count: number;
}

interface EntityProfile {
  name: string;
  type: string;
  story_count: number;
  stories: StoryBrief[];
  cooccurring: CoEntity[];
  daily_counts: DailyCount[];
  tags: TagCount[];
}

const TYPE_COLOR: Record<string, string> = {
  person: "#60a5fa",
  org: "#34d399",
  place: "#fbbf24",
};

const CONF_DOT: Record<string, string> = {
  unconfirmed: "bg-zinc-600",
  multiple: "bg-amber-600",
  widely_reported: "bg-green-600",
};

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function MiniBarChart({ data }: { data: DailyCount[] }) {
  if (data.length === 0) return null;
  const max = Math.max(...data.map((d) => d.count), 1);
  const W = 320;
  const H = 48;
  const barW = Math.max(2, W / data.length - 1);

  return (
    <svg width={W} height={H} className="mt-1">
      {data.map((d, i) => {
        const h = Math.max(2, (d.count / max) * H);
        return (
          <rect
            key={d.day}
            x={i * (barW + 1)}
            y={H - h}
            width={barW}
            height={h}
            fill="#b45309"
            opacity={0.7}
            rx={1}
          >
            <title>{d.day}: {d.count}</title>
          </rect>
        );
      })}
    </svg>
  );
}

export default function EntityProfilePage() {
  const params = useParams<{ name: string }>();
  const entityName = decodeURIComponent(params.name);
  const [days, setDays] = useState(30);
  const [profile, setProfile] = useState<EntityProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [enrichment, setEnrichment] = useState<EntityEnrichment | null>(null);
  const [enrichLoading, setEnrichLoading] = useState(false);
  const { aiEnabled } = useAI();

  useEffect(() => {
    setLoading(true);
    fetch(`/api/intel/entity/${encodeURIComponent(entityName)}?days=${days}`)
      .then((r) => r.json())
      .then((d: EntityProfile) => setProfile(d))
      .catch(() => setProfile(null))
      .finally(() => setLoading(false));
  }, [entityName, days]);

  useEffect(() => {
    setEnrichLoading(true);
    fetch(`/api/intel/entity/${encodeURIComponent(entityName)}/enrich`)
      .then((r) => r.json())
      .then((d: EntityEnrichment) => setEnrichment(d))
      .catch(() => setEnrichment(null))
      .finally(() => setEnrichLoading(false));
  }, [entityName]);

  function refreshEnrich() {
    setEnrichLoading(true);
    fetch(`/api/intel/entity/${encodeURIComponent(entityName)}/enrich?refresh=true`)
      .then((r) => r.json())
      .then((d: EntityEnrichment) => setEnrichment(d))
      .catch(() => {})
      .finally(() => setEnrichLoading(false));
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      {/* breadcrumb */}
      <nav className="mb-4 text-xs text-zinc-500">
        <Link href="/intel/graph" className="hover:text-zinc-300">Entity Graph</Link>
        <span className="mx-1.5">›</span>
        <span className="text-zinc-300">{entityName}</span>
      </nav>

      {loading && (
        <div className="text-sm text-zinc-400">Loading…</div>
      )}

      {!loading && !profile && (
        <div className="text-sm text-zinc-500">Entity not found.</div>
      )}

      {!loading && profile && (
        <>
          {/* Header */}
          <div className="mb-6 flex flex-wrap items-center gap-3">
            <h1 className="text-xl font-semibold text-zinc-100">{profile.name}</h1>
            <span
              className="rounded-full px-2.5 py-0.5 text-xs font-medium"
              style={{
                background: (TYPE_COLOR[profile.type] ?? "#a1a1aa") + "22",
                color: TYPE_COLOR[profile.type] ?? "#a1a1aa",
              }}
            >
              {profile.type}
            </span>
            <span className="text-sm text-zinc-500">{profile.story_count} stories</span>
            <div className="ml-auto">
              <select
                value={days}
                onChange={(e) => setDays(Number(e.target.value))}
                className="rounded bg-zinc-800 px-2 py-1 text-sm text-zinc-300 outline-none focus:ring-1 focus:ring-amber-500/50"
              >
                {[7, 14, 30, 90].map((d) => (
                  <option key={d} value={d}>Last {d}d</option>
                ))}
              </select>
            </div>
          </div>

          {/* Enrichment panel */}
          {(enrichLoading || enrichment) && (
            <div className="mb-6 rounded-lg border border-zinc-800 bg-zinc-900">
              {enrichLoading && !enrichment && (
                <div className="flex items-center gap-2 px-4 py-4 text-sm text-zinc-500">
                  <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-zinc-700 border-t-amber-500" />
                  Fetching intelligence…
                </div>
              )}
              {enrichment && (
                <div className="flex flex-col gap-4 p-5 sm:flex-row">
                  {/* Profile image */}
                  {enrichment.wikipedia_image && (
                    <div className="shrink-0">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={enrichment.wikipedia_image}
                        alt={enrichment.entity_name}
                        className="h-28 w-28 rounded-lg object-cover ring-1 ring-zinc-700"
                      />
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    {/* AI brief — only shown when AI is enabled */}
                    {aiEnabled && enrichment.ai_brief && (
                      <div className="mb-3">
                        <div className="mb-1 flex items-center gap-2">
                          <span className="text-xs font-semibold uppercase tracking-wide text-amber-600">AI Brief</span>
                          {enrichment.ai_generated_at && (
                            <span className="text-xs text-zinc-600">
                              {new Date(enrichment.ai_generated_at).toLocaleDateString()}
                            </span>
                          )}
                        </div>
                        <p className="text-sm leading-relaxed text-zinc-200">{enrichment.ai_brief}</p>
                      </div>
                    )}
                    {/* Wikipedia excerpt */}
                    {enrichment.wikipedia_summary && !enrichment.ai_brief && (
                      <div className="mb-3">
                        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-zinc-500">Wikipedia</p>
                        <p className="text-sm leading-relaxed text-zinc-300 line-clamp-4">
                          {enrichment.wikipedia_summary}
                        </p>
                      </div>
                    )}
                    {/* DDG abstract if different from Wikipedia */}
                    {enrichment.ddg_abstract && enrichment.ddg_abstract !== enrichment.wikipedia_summary && !enrichment.ai_brief && (
                      <p className="mb-2 text-xs text-zinc-500 line-clamp-2">{enrichment.ddg_abstract}</p>
                    )}
                    {/* Links + refresh */}
                    <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
                      {enrichment.wikipedia_url && (
                        <a
                          href={enrichment.wikipedia_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-zinc-500 hover:text-zinc-300"
                        >
                          Wikipedia ↗
                        </a>
                      )}
                      <button
                        onClick={refreshEnrich}
                        disabled={enrichLoading}
                        className="text-zinc-600 hover:text-zinc-400 disabled:opacity-40"
                      >
                        {enrichLoading ? "refreshing…" : "refresh"}
                      </button>
                      {enrichment.is_stale && (
                        <span className="text-zinc-700">data may be stale</span>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-3">
            {/* Left column: activity + co-occurring + tags */}
            <div className="space-y-4">
              {/* Activity chart */}
              {profile.daily_counts.length > 0 && (
                <div className="rounded-lg border border-zinc-800 bg-zinc-900 p-4">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">Activity</p>
                  <MiniBarChart data={profile.daily_counts} />
                  <p className="mt-1 text-xs text-zinc-600">stories per day</p>
                </div>
              )}

              {/* Co-occurring entities */}
              {profile.cooccurring.length > 0 && (
                <div className="rounded-lg border border-zinc-800 bg-zinc-900 p-4">
                  <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-zinc-500">
                    Often appears with
                  </p>
                  <div className="space-y-2">
                    {profile.cooccurring.map((e) => (
                      <Link
                        key={e.name}
                        href={`/intel/entity/${encodeURIComponent(e.name)}`}
                        className="flex items-center justify-between gap-2 rounded px-2 py-1.5 text-xs hover:bg-zinc-800 transition-colors"
                      >
                        <span className="text-zinc-300">{e.name}</span>
                        <div className="flex items-center gap-2">
                          <span
                            className="rounded px-1.5 py-0.5"
                            style={{
                              background: (TYPE_COLOR[e.type] ?? "#a1a1aa") + "22",
                              color: TYPE_COLOR[e.type] ?? "#a1a1aa",
                            }}
                          >
                            {e.type}
                          </span>
                          <span className="text-zinc-600">{e.count}</span>
                        </div>
                      </Link>
                    ))}
                  </div>
                </div>
              )}

              {/* Tags on stories */}
              {profile.tags.length > 0 && (
                <div className="rounded-lg border border-zinc-800 bg-zinc-900 p-4">
                  <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-zinc-500">
                    Story tags
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {profile.tags.map((t) => (
                      <span
                        key={t.tag}
                        className="rounded-full bg-zinc-800 px-2.5 py-0.5 text-xs text-zinc-400"
                        title={`${t.count} stories`}
                      >
                        {t.tag === "bookmarked" ? "🔖" : "#"}{t.tag}
                        <span className="ml-1 text-zinc-600">{t.count}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Right column: stories */}
            <div className="lg:col-span-2">
              <div className="rounded-lg border border-zinc-800 bg-zinc-900">
                <div className="border-b border-zinc-800 px-4 py-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                    Stories ({profile.stories.length})
                  </p>
                </div>
                {profile.stories.length === 0 ? (
                  <p className="px-4 py-6 text-sm text-zinc-500">No stories in this window.</p>
                ) : (
                  <div className="divide-y divide-zinc-800">
                    {profile.stories.map((s) => (
                      <div key={s.id} className="px-4 py-3">
                        <div className="flex items-center gap-2 mb-1">
                          <span className={`h-1.5 w-1.5 rounded-full ${CONF_DOT[s.confidence] ?? "bg-zinc-600"}`} />
                          <span className="text-xs text-zinc-500">{s.confidence.replace("_", " ")}</span>
                          <span className="ml-auto text-xs text-zinc-600">{timeAgo(s.updated_at)}</span>
                        </div>
                        <p className="text-sm text-zinc-200 leading-snug">{s.headline}</p>
                        <p className="mt-0.5 text-xs text-zinc-600">
                          {s.source_count} source{s.source_count !== 1 ? "s" : ""}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
