"use client";
import { useState } from "react";

import type { DigestResponse, DigestTopicResult } from "@/lib/types";
import { api } from "@/lib/api";

function minutesAgo(isoString: string): string {
  const diff = Math.floor((Date.now() - new Date(isoString).getTime()) / 60_000);
  if (diff < 1) return "just now";
  if (diff === 1) return "1 minute ago";
  return `${diff} minutes ago`;
}

function TopicCard({ item }: { item: DigestTopicResult }) {
  return (
    <div className="rounded-lg border border-zinc-700 bg-zinc-800 p-4">
      <div className="mb-2 flex items-center justify-between gap-4">
        <h2 className="font-semibold text-white">{item.topic}</h2>
        <span className="shrink-0 rounded-full bg-zinc-700 px-2 py-0.5 text-xs text-zinc-300">
          {item.story_count} {item.story_count === 1 ? "story" : "stories"}
        </span>
      </div>
      <p className="text-sm leading-relaxed text-zinc-300">{item.summary}</p>
    </div>
  );
}

export default function DigestPage() {
  const [digest, setDigest] = useState<DigestResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function generate() {
    setLoading(true);
    setError(null);
    try {
      const result = await api.digest.generate();
      setDigest(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg.includes("400") ? "No AI provider configured. Add an API key in Settings." : msg);
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-white">Daily Digest</h1>
          <p className="mt-1 text-sm text-zinc-400">
            AI-generated summaries of the top stories per watchlist topic from the last 24 hours.
          </p>
        </div>
        <button
          onClick={generate}
          disabled={loading}
          className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          {loading ? "Generating…" : digest ? "Regenerate" : "Generate digest"}
        </button>
      </div>

      {error && (
        <div className="mb-4 rounded-md border border-red-700 bg-red-900/30 px-4 py-3 text-sm text-red-300">
          {error}
        </div>
      )}

      {digest && !loading && (
        <p className="mb-4 text-xs text-zinc-500">
          Last generated {minutesAgo(digest.generated_at)}
        </p>
      )}

      {loading && (
        <div className="space-y-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-lg bg-zinc-800" />
          ))}
        </div>
      )}

      {!loading && digest && digest.topics.length === 0 && (
        <p className="text-sm text-zinc-500">No stories in the last 24 hours for any watchlist topic.</p>
      )}

      {!loading && digest && digest.topics.length > 0 && (
        <div className="space-y-4">
          {digest.topics.map((item) => (
            <TopicCard key={item.topic} item={item} />
          ))}
        </div>
      )}
    </main>
  );
}
