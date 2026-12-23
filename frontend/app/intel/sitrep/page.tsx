"use client";
import { useEffect, useState } from "react";
import { useAI } from "@/lib/ai-context";

interface WatchlistEntry {
  id: number;
  name: string;
}

interface SitrepResponse {
  situation: string;
  key_developments: string[];
  key_entities: string[];
  confidence_assessment: string;
  gaps: string;
  recommended_focus: string;
  story_count: number;
  generated_at: string;
}

function formatTs(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export default function SitrepPage() {
  const [days, setDays] = useState(7);
  const [watchlistId, setWatchlistId] = useState<string>("");
  const [watchlists, setWatchlists] = useState<WatchlistEntry[]>([]);
  const [result, setResult] = useState<SitrepResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { aiEnabled } = useAI();

  useEffect(() => {
    fetch("/api/watchlist")
      .then((r) => r.json())
      .then((data: WatchlistEntry[]) => setWatchlists(data))
      .catch(() => {});
  }, []);

  async function generate() {
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch("/api/intel/sitrep", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          days,
          watchlist_id: watchlistId ? Number(watchlistId) : null,
        }),
      });
      if (!res.ok) {
        const err = await res.json() as { detail?: string };
        setError(err.detail ?? "Generation failed.");
        return;
      }
      const data = await res.json() as SitrepResponse;
      setResult(data);
    } catch {
      setError("Network error — is the backend running?");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <div className="mb-6">
        <h1 className="text-lg font-semibold text-zinc-100">Situation Report</h1>
        <p className="mt-1 text-sm text-zinc-500">
          On-demand AI sitrep — summarises collected intelligence into a structured brief.
        </p>
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-end gap-3 rounded-lg border border-zinc-800 bg-zinc-900 p-4">
        <div className="flex flex-col gap-1">
          <label className="text-xs text-zinc-500">Time window</label>
          <select
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="rounded bg-zinc-800 px-3 py-1.5 text-sm text-zinc-200 outline-none focus:ring-1 focus:ring-amber-500/50"
          >
            {[1, 3, 7, 14, 30].map((d) => (
              <option key={d} value={d}>Last {d} day{d !== 1 ? "s" : ""}</option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-xs text-zinc-500">Topic (optional)</label>
          <select
            value={watchlistId}
            onChange={(e) => setWatchlistId(e.target.value)}
            className="rounded bg-zinc-800 px-3 py-1.5 text-sm text-zinc-200 outline-none focus:ring-1 focus:ring-amber-500/50"
          >
            <option value="">All topics</option>
            {watchlists.map((w) => (
              <option key={w.id} value={String(w.id)}>{w.name}</option>
            ))}
          </select>
        </div>

        <button
          onClick={void generate}
          disabled={loading || !aiEnabled}
          className="rounded bg-amber-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-amber-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          title={!aiEnabled ? "Enable AI in the nav to use this feature" : undefined}
        >
          {loading ? "Generating…" : "Generate sitrep"}
        </button>
        {!aiEnabled && (
          <span className="text-xs text-zinc-500">AI is off — toggle in nav to enable</span>
        )}
      </div>

      {error && (
        <div className="mt-4 rounded border border-red-900/50 bg-red-950/30 px-4 py-3 text-sm text-red-400">
          {error}
        </div>
      )}

      {loading && (
        <div className="mt-8 flex items-center gap-3 text-sm text-zinc-400">
          <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-zinc-600 border-t-amber-500" />
          Analysing {days}d of intelligence…
        </div>
      )}

      {result && (
        <div className="mt-6 space-y-5">
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span>Generated {formatTs(result.generated_at)}</span>
            <span>{result.story_count} stories analysed</span>
          </div>

          {/* Situation overview */}
          <section className="rounded-lg border border-zinc-800 bg-zinc-900 p-5">
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">
              Situation
            </h2>
            <p className="text-sm leading-relaxed text-zinc-200">{result.situation}</p>
          </section>

          {/* Key developments */}
          {result.key_developments.length > 0 && (
            <section className="rounded-lg border border-zinc-800 bg-zinc-900 p-5">
              <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-zinc-500">
                Key Developments
              </h2>
              <ul className="space-y-2">
                {result.key_developments.map((d, i) => (
                  <li key={i} className="flex items-start gap-2 text-sm text-zinc-300">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                    {d}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Key entities */}
          {result.key_entities.length > 0 && (
            <section className="rounded-lg border border-zinc-800 bg-zinc-900 p-5">
              <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-zinc-500">
                Key Entities
              </h2>
              <div className="flex flex-wrap gap-2">
                {result.key_entities.map((e, i) => (
                  <span
                    key={i}
                    className="rounded-full bg-zinc-800 px-3 py-0.5 text-xs text-zinc-300"
                  >
                    {e}
                  </span>
                ))}
              </div>
            </section>
          )}

          {/* Assessment grid */}
          <div className="grid gap-4 sm:grid-cols-3">
            {result.confidence_assessment && (
              <section className="rounded-lg border border-zinc-800 bg-zinc-900 p-4">
                <h2 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-zinc-500">
                  Source confidence
                </h2>
                <p className="text-xs leading-relaxed text-zinc-400">{result.confidence_assessment}</p>
              </section>
            )}
            {result.gaps && (
              <section className="rounded-lg border border-zinc-800 bg-zinc-900 p-4">
                <h2 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-zinc-500">
                  Intelligence gaps
                </h2>
                <p className="text-xs leading-relaxed text-zinc-400">{result.gaps}</p>
              </section>
            )}
            {result.recommended_focus && (
              <section className="rounded-lg border border-zinc-800 bg-zinc-900 p-4 border-amber-900/40 bg-amber-950/20">
                <h2 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-amber-600">
                  Recommended focus
                </h2>
                <p className="text-xs leading-relaxed text-zinc-300">{result.recommended_focus}</p>
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
