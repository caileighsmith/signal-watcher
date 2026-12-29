"use client";
import { useRef, useState } from "react";
import Link from "next/link";

import type { ClassifierResult, SourceProfile, StoryCardData, StoryEntity, StoryEvent, StoryResponse, StoryWithItems } from "@/lib/types";
import { api } from "@/lib/api";
import { useAI } from "@/lib/ai-context";
import { ConfidenceBadge } from "./ConfidenceBadge";

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function fmtLatency(secs: number | null): string {
  if (secs === null) return "unknown";
  if (secs < 60) return `${Math.round(secs)}s`;
  if (secs < 3600) return `${Math.round(secs / 60)}m`;
  return `${Math.round(secs / 3600)}h`;
}

const INTENT_STYLES: Record<string, string> = {
  breaking: "bg-red-900/60 text-red-300",
  analysis: "bg-blue-900/60 text-blue-300",
  rumor: "bg-yellow-900/60 text-yellow-300",
  noise: "bg-zinc-800 text-zinc-500",
};

const CREDIBILITY_DOT: Record<string, string> = {
  high: "bg-green-500",
  medium: "bg-yellow-500",
  low: "bg-red-500",
};

const ENTITY_STYLES: Record<string, string> = {
  person: "bg-blue-900/60 text-blue-300",
  org: "bg-green-900/60 text-green-300",
  place: "bg-amber-900/60 text-amber-300",
};

const EVENT_DOT: Record<string, string> = {
  source_added: "bg-teal-500",
  confidence_changed: "bg-amber-500",
  classified: "bg-purple-500",
};

export const LEAN_DOT: Record<string, string> = {
  left: "bg-blue-500",
  "centre-left": "bg-blue-400",
  centre: "bg-zinc-400",
  "centre-right": "bg-orange-400",
  right: "bg-red-500",
};

export function countryFlag(code: string): string {
  if (!code || code.length !== 2) return "";
  return Array.from(code.toUpperCase())
    .map((c) => String.fromCodePoint(0x1f1e6 - 65 + c.charCodeAt(0)))
    .join("");
}

const EVENT_LABEL: Record<string, string> = {
  source_added: "Source added",
  confidence_changed: "Confidence →",
  classified: "AI classified",
};

function SourceBiasChips({ profiles }: { profiles: SourceProfile[] }) {
  if (profiles.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {profiles.map((p) => (
        <span
          key={p.source_name}
          className="flex items-center gap-1 rounded bg-zinc-800 px-2 py-0.5 text-xs text-zinc-300"
          title={`${p.lean} · ${p.country} · ${p.outlet_type}`}
        >
          <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${LEAN_DOT[p.lean] ?? "bg-zinc-500"}`} />
          {p.source_name}
          {p.country && <span>{countryFlag(p.country)}</span>}
        </span>
      ))}
    </div>
  );
}

function StoryTimeline({ events }: { events: StoryEvent[] }) {
  if (events.length === 0) return null;
  return (
    <div className="mt-3 border-t border-zinc-800 pt-3">
      <p className="mb-2 text-xs font-medium uppercase tracking-wide text-zinc-500">Timeline</p>
      <div className="space-y-2">
        {events.map((ev, i) => (
          <div key={i} className="flex items-start gap-2 text-xs">
            <span className={`mt-0.5 h-2 w-2 shrink-0 rounded-full ${EVENT_DOT[ev.event_type] ?? "bg-zinc-600"}`} />
            <div className="min-w-0 flex-1">
              <span className="text-zinc-400">{EVENT_LABEL[ev.event_type] ?? ev.event_type}</span>
              {ev.detail && <span className="ml-1 text-zinc-500">{ev.detail}</span>}
            </div>
            <span className="shrink-0 text-zinc-600">{timeAgo(ev.occurred_at)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function EntityChips({ entities }: { entities: StoryEntity[] }) {
  if (entities.length === 0) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
      {entities.map((e, i) => (
        <Link
          key={i}
          href={`/intel/entity/${encodeURIComponent(e.name)}`}
          className={`rounded px-2 py-0.5 font-medium hover:opacity-80 transition-opacity ${ENTITY_STYLES[e.type] ?? "bg-zinc-800 text-zinc-400"}`}
        >
          {e.name}
        </Link>
      ))}
    </div>
  );
}

function TagBar({ storyId, initialTags }: { storyId: number; initialTags: string[] }) {
  const [tags, setTags] = useState<string[]>(initialTags);
  const [input, setInput] = useState("");
  const [adding, setAdding] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  async function addTag(tag: string) {
    const t = tag.trim().toLowerCase();
    if (!t || tags.includes(t)) { setInput(""); return; }
    const res = await fetch(`/api/stories/${storyId}/tags`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tag: t }),
    });
    if (res.ok) {
      const data = await res.json() as { tags: string[] };
      setTags(data.tags);
    }
    setInput("");
    setAdding(false);
  }

  async function removeTag(tag: string) {
    const res = await fetch(`/api/stories/${storyId}/tags/${encodeURIComponent(tag)}`, { method: "DELETE" });
    if (res.ok) {
      const data = await res.json() as { tags: string[] };
      setTags(data.tags);
    }
  }

  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      {tags.map((tag) => (
        <span key={tag} className="flex items-center gap-1 rounded-full bg-zinc-800 px-2 py-0.5 text-xs text-zinc-300">
          {tag === "bookmarked" ? "🔖" : "#"}{tag}
          <button
            onClick={() => void removeTag(tag)}
            className="ml-0.5 text-zinc-500 hover:text-zinc-200 leading-none"
            aria-label={`Remove tag ${tag}`}
          >
            ×
          </button>
        </span>
      ))}
      {adding ? (
        <input
          ref={inputRef}
          autoFocus
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void addTag(input);
            if (e.key === "Escape") { setAdding(false); setInput(""); }
          }}
          onBlur={() => { if (input.trim()) void addTag(input); else setAdding(false); }}
          placeholder="tag name…"
          className="w-24 rounded-full bg-zinc-800 px-2 py-0.5 text-xs text-zinc-200 outline-none focus:ring-1 focus:ring-amber-500/50"
        />
      ) : (
        <div className="flex items-center gap-1">
          <button
            onClick={() => { setAdding(true); setTimeout(() => inputRef.current?.focus(), 0); }}
            className="rounded-full border border-zinc-700 px-2 py-0.5 text-xs text-zinc-500 hover:text-zinc-300 hover:border-zinc-500"
            title="Add tag"
          >
            + tag
          </button>
          {!tags.includes("bookmarked") && (
            <button
              onClick={() => void addTag("bookmarked")}
              className="text-zinc-600 hover:text-amber-400 text-sm"
              title="Bookmark"
            >
              🔖
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function AIBadges({ result }: { result: ClassifierResult }) {
  if (!result.intent) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
      <span className={`rounded px-2 py-0.5 font-medium ${INTENT_STYLES[result.intent] ?? "bg-zinc-800 text-zinc-400"}`}>
        {result.intent}
      </span>
      {result.credibility && (
        <span className="flex items-center gap-1 text-zinc-500">
          <span className={`inline-block h-1.5 w-1.5 rounded-full ${CREDIBILITY_DOT[result.credibility] ?? "bg-zinc-600"}`} />
          {result.credibility} credibility
        </span>
      )}
      {result.reason && (
        <span className="text-zinc-500 italic">{result.reason}</span>
      )}
    </div>
  );
}

function buildCardMarkdown(card: StoryCardData): string {
  const lines: string[] = [];
  lines.push(`## ${card.headline}`);
  lines.push("");
  lines.push("---");
  lines.push(`confidence: ${card.confidence}`);
  lines.push(`first_seen_at: ${card.first_seen_at}`);
  lines.push(`updated_at: ${card.updated_at}`);
  lines.push(`source_count: ${card.source_count}`);
  if (card.watchlist_topics.length > 0) {
    lines.push("watchlist_topics:");
    for (const t of card.watchlist_topics) lines.push(`  - ${t}`);
  }
  lines.push("---");
  lines.push("");
  if (card.sources.length > 0) {
    lines.push("### Sources");
    for (const s of card.sources) lines.push(`- ${s}`);
    lines.push("");
  }
  if (card.entities.length > 0) {
    lines.push("### Entities");
    for (const e of card.entities) lines.push(`- ${e.type}: ${e.name}`);
    lines.push("");
  }
  if (card.brief) {
    lines.push("### Brief");
    lines.push(card.brief);
  }
  return lines.join("\n");
}

export function ExportCardModal({
  card,
  onClose,
  aiEnabled,
}: {
  card: StoryCardData;
  onClose: () => void;
  aiEnabled: boolean;
}) {
  const [copiedMd, setCopiedMd] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);

  async function copyMd() {
    await navigator.clipboard.writeText(buildCardMarkdown(card));
    setCopiedMd(true);
    setTimeout(() => setCopiedMd(false), 1500);
  }

  async function copyJson() {
    await navigator.clipboard.writeText(JSON.stringify(card, null, 2));
    setCopiedJson(true);
    setTimeout(() => setCopiedJson(false), 1500);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="relative w-full max-w-lg rounded-xl border border-zinc-700 bg-zinc-900 p-5 shadow-2xl">
        <button
          onClick={onClose}
          className="absolute right-3 top-3 text-zinc-500 hover:text-zinc-200 text-lg leading-none"
          aria-label="Close"
        >
          ×
        </button>

        <p className="mb-1 text-xs font-medium uppercase tracking-wide text-zinc-500">Story DNA</p>
        <h2 className="mb-3 text-sm font-semibold text-zinc-100 leading-snug">{card.headline}</h2>

        <div className="mb-3 grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-zinc-400">
          <span>Confidence: <span className="text-zinc-200">{card.confidence}</span></span>
          <span>Sources: <span className="text-zinc-200">{card.source_count}</span></span>
          <span className="col-span-2">First seen: <span className="text-zinc-200">{card.first_seen_at}</span></span>
          <span className="col-span-2">Updated: <span className="text-zinc-200">{card.updated_at}</span></span>
          {card.watchlist_topics.length > 0 && (
            <span className="col-span-2">Topics: <span className="text-zinc-200">{card.watchlist_topics.join(", ")}</span></span>
          )}
        </div>

        {card.sources.length > 0 && (
          <div className="mb-3">
            <p className="mb-1 text-xs font-medium text-zinc-500">Sources</p>
            <ul className="space-y-0.5">
              {card.sources.map((s) => (
                <li key={s} className="text-xs text-zinc-300">· {s}</li>
              ))}
            </ul>
          </div>
        )}

        {card.entities.length > 0 && (
          <div className="mb-3">
            <p className="mb-1 text-xs font-medium text-zinc-500">Entities</p>
            <div className="flex flex-wrap gap-1.5">
              {card.entities.map((e, i) => (
                <span key={i} className={`rounded px-2 py-0.5 text-xs font-medium ${ENTITY_STYLES[e.type] ?? "bg-zinc-800 text-zinc-400"}`}>
                  {e.name}
                </span>
              ))}
            </div>
          </div>
        )}

        {aiEnabled && card.brief && (
          <div className="mb-3">
            <p className="mb-1 text-xs font-medium text-zinc-500">Brief</p>
            <p className="text-xs text-zinc-300 leading-relaxed">{card.brief}</p>
          </div>
        )}

        <div className="flex gap-2 pt-2 border-t border-zinc-800">
          <button
            onClick={() => void copyMd()}
            className="flex-1 rounded bg-zinc-800 py-1.5 text-xs font-medium text-zinc-300 hover:bg-zinc-700 hover:text-zinc-100 transition-colors"
          >
            {copiedMd ? "Copied!" : "Copy Markdown"}
          </button>
          <button
            onClick={() => void copyJson()}
            className="flex-1 rounded bg-zinc-800 py-1.5 text-xs font-medium text-zinc-300 hover:bg-zinc-700 hover:text-zinc-100 transition-colors"
          >
            {copiedJson ? "Copied!" : "Copy JSON"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function StoryCard({
  story,
  watchlistNames,
}: {
  story: StoryResponse;
  watchlistNames: Record<number, string>;
}) {
  const [expanded, setExpanded] = useState(false);
  const [detail, setDetail] = useState<StoryWithItems | null>(null);
  const [loading, setLoading] = useState(false);
  const [cardData, setCardData] = useState<StoryCardData | null>(null);
  const [cardOpen, setCardOpen] = useState(false);
  const [cardLoading, setCardLoading] = useState(false);
  const { aiEnabled } = useAI();

  async function openCard() {
    setCardLoading(true);
    try {
      const data = cardData ?? await api.stories.card(story.id);
      setCardData(data);
      setCardOpen(true);
    } finally {
      setCardLoading(false);
    }
  }

  async function toggle() {
    if (!expanded && !detail) {
      setLoading(true);
      try {
        const d = await api.stories.get(story.id);
        setDetail(d);
      } finally {
        setLoading(false);
      }
    }
    setExpanded((v) => !v);
  }

  const entryNames = story.matched_watchlist_ids
    .map((id) => watchlistNames[id])
    .filter(Boolean)
    .join(", ");

  // Latency from the best item (smallest positive)
  const latencyDisplay = fmtLatency(
    detail?.items
      .map((i) => i.latency_seconds)
      .filter((x): x is number => x !== null)
      .sort()[0] ?? null
  );

  const isIrrelevant = story.classifier_result?.relevant === false;

  const hoursStale = (Date.now() - new Date(story.updated_at).getTime()) / 3_600_000;
  const isStale = hoursStale > 6 && story.source_count < 3 && story.confidence !== "widely_reported";

  const borderClass = isIrrelevant ? "border-zinc-800/50" : "border-zinc-800";
  const opacityClass = isIrrelevant ? "opacity-60" : isStale ? "opacity-50" : "";

  return (
    <div className={`rounded-lg border bg-zinc-900 p-4 ${borderClass} ${opacityClass}`}>
      <div className="flex flex-wrap items-start gap-2">
        <ConfidenceBadge confidence={story.confidence} />
        {story.trust_score >= 1.5 && (
          <span className="inline-block h-2 w-2 rounded-full bg-yellow-400 self-center" title="Trusted sources" />
        )}
        {entryNames && (
          <span className="rounded bg-zinc-800 px-2 py-0.5 text-xs text-zinc-400">
            {entryNames}
          </span>
        )}
        {story.is_embargo_release && (
          <span className="rounded bg-zinc-700 px-2 py-0.5 text-xs text-zinc-300">
            coordinated release
          </span>
        )}
        {story.source_diversity < 0.4 && story.source_count >= 3 && (
          <span className="rounded bg-amber-900/60 px-2 py-0.5 text-xs text-amber-300">
            low diversity
          </span>
        )}
        {story.has_contradiction && (
          <span
            className="rounded bg-red-900/60 px-2 py-0.5 text-xs text-red-300"
            title={story.contradiction_summary ?? undefined}
          >
            Contradicting sources
          </span>
        )}
        <span className="ml-auto text-xs text-zinc-500">{timeAgo(story.updated_at)}</span>
      </div>

      <button
        onClick={toggle}
        className="mt-2 text-left text-sm font-medium text-zinc-100 hover:text-white leading-snug w-full"
      >
        {story.headline}
      </button>

      <div className="mt-2 flex flex-wrap gap-3 text-xs text-zinc-500">
        <span>{story.source_count} source{story.source_count !== 1 ? "s" : ""}</span>
        {latencyDisplay !== "unknown" && (
          <span>latency: {latencyDisplay}</span>
        )}
      </div>

      {story.classifier_result && <AIBadges result={story.classifier_result} />}
      {story.classifier_result?.key_quote && (
        <p className="mt-2 border-l-2 border-zinc-700 pl-3 text-xs italic text-zinc-400">
          &ldquo;{story.classifier_result.key_quote}&rdquo;
        </p>
      )}
      <EntityChips entities={story.entities} />
      <TagBar storyId={story.id} initialTags={story.tags} />

      {expanded && detail && (
        <div className="mt-3 space-y-2 border-t border-zinc-800 pt-3">
          {detail.has_narrative_shift && (
            <p className="rounded bg-amber-900/20 px-3 py-2 text-xs text-amber-300">
              Framing of this story has shifted
            </p>
          )}
          {detail.has_contradiction && detail.contradiction_summary && (
            <p className="rounded bg-red-900/20 px-3 py-2 text-xs text-red-300">
              <span className="font-medium">Source conflict:</span> {detail.contradiction_summary}
            </p>
          )}
          <SourceBiasChips profiles={detail.source_profiles ?? []} />
          {detail.items.map((item) => (
            <div key={item.id} className="text-xs">
              <a
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-zinc-300 hover:text-white"
              >
                {item.title}
              </a>
              <div className="mt-0.5 flex flex-wrap gap-2 text-zinc-500">
                <span>{item.source_name}</span>
                {item.published_at && (
                  <span>{timeAgo(item.published_at)}</span>
                )}
                {item.latency_seconds !== null && (
                  <span>latency: {fmtLatency(item.latency_seconds)}</span>
                )}
              </div>
              {item.matched_keywords.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {item.matched_keywords.map((kw) => (
                    <span key={kw} className="rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-400">
                      {kw}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
          <StoryTimeline events={detail.events} />
          <div className="pt-2">
            <button
              onClick={() => void openCard()}
              disabled={cardLoading}
              className="rounded border border-zinc-700 px-3 py-1 text-xs text-zinc-400 hover:border-zinc-500 hover:text-zinc-200 transition-colors disabled:opacity-50"
            >
              {cardLoading ? "Loading…" : "Export card"}
            </button>
          </div>
        </div>
      )}

      {expanded && loading && (
        <p className="mt-3 text-xs text-zinc-500">Loading…</p>
      )}

      {cardOpen && cardData && (
        <ExportCardModal
          card={cardData}
          onClose={() => setCardOpen(false)}
          aiEnabled={aiEnabled}
        />
      )}
    </div>
  );
}
