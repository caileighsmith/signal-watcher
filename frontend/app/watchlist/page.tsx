"use client";
import { useEffect, useState } from "react";

import type { WatchlistEntry, WatchlistStats } from "@/lib/types";
import { api } from "@/lib/api";

function parseKeywords(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function KeywordStats({
  keywords,
  stats,
}: {
  keywords: string[];
  stats: WatchlistStats;
}) {
  return (
    <div className="mt-3 border-t border-zinc-800 pt-3">
      <div className="mb-1 text-xs text-zinc-500">
        keyword hits (7d) · {stats.total_stories_7d} stories · {stats.total_items_7d} items
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {keywords.map((kw) => {
          const count = stats.keyword_counts[kw] ?? 0;
          return (
            <span
              key={kw}
              className={`text-xs ${count === 0 ? "text-red-800" : "text-zinc-300"}`}
            >
              {kw}
              <span className={`ml-1 font-mono ${count === 0 ? "text-red-700" : "text-zinc-500"}`}>
                {count}
              </span>
            </span>
          );
        })}
      </div>
    </div>
  );
}

function EntryRow({
  entry,
  onDelete,
  onToggle,
}: {
  entry: WatchlistEntry;
  onDelete: (id: number) => void;
  onToggle: (id: number, enabled: boolean) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [stats, setStats] = useState<WatchlistStats | null>(null);
  const [loadingStats, setLoadingStats] = useState(false);

  async function handleExpand() {
    if (!expanded && stats === null) {
      setLoadingStats(true);
      try {
        const data = await api.watchlist.stats(entry.id);
        setStats(data);
      } catch {
        // ignore — stats panel stays hidden
      } finally {
        setLoadingStats(false);
      }
    }
    setExpanded((v) => !v);
  }

  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            onClick={handleExpand}
            className="text-zinc-500 hover:text-zinc-300 text-xs leading-none"
            aria-label={expanded ? "Collapse" : "Expand"}
          >
            {expanded ? "▾" : "▸"}
          </button>
          <span className="font-medium text-zinc-100">{entry.name}</span>
          {!entry.enabled && (
            <span className="rounded bg-zinc-700 px-1.5 py-0.5 text-xs text-zinc-400">
              disabled
            </span>
          )}
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => onToggle(entry.id, !entry.enabled)}
            className="rounded bg-zinc-800 px-2 py-1 text-xs text-zinc-400 hover:text-zinc-200"
          >
            {entry.enabled ? "Disable" : "Enable"}
          </button>
          <button
            onClick={() => onDelete(entry.id)}
            className="rounded bg-zinc-800 px-2 py-1 text-xs text-red-400 hover:text-red-300"
          >
            Delete
          </button>
        </div>
      </div>
      <div className="mt-2 space-y-1 text-xs text-zinc-400">
        <div>
          <span className="text-zinc-500">keywords: </span>
          {entry.keywords.join(", ")}
        </div>
        {/* Reddit subreddits — hidden until OAuth credentials are configured */}
        {entry.must_include.length > 0 && (
          <div>
            <span className="text-zinc-500">must include: </span>
            {entry.must_include.join(", ")}
          </div>
        )}
        {entry.exclude.length > 0 && (
          <div>
            <span className="text-zinc-500">exclude: </span>
            {entry.exclude.join(", ")}
          </div>
        )}
        {entry.custom_feeds.length > 0 && (
          <div>
            <span className="text-zinc-500">custom feeds: </span>
            {entry.custom_feeds.join(", ")}
          </div>
        )}
        {entry.slack_channel && (
          <div>
            <span className="text-zinc-500">slack channel: </span>
            {entry.slack_channel}
          </div>
        )}
      </div>
      {expanded && (
        <div>
          {loadingStats && (
            <p className="mt-3 text-xs text-zinc-500">Loading stats…</p>
          )}
          {!loadingStats && stats && (
            <KeywordStats keywords={entry.keywords} stats={stats} />
          )}
        </div>
      )}
    </div>
  );
}

export default function WatchlistPage() {
  const [entries, setEntries] = useState<WatchlistEntry[]>([]);
  const [name, setName] = useState("");
  const [keywords, setKeywords] = useState("");
  const [mustInclude, setMustInclude] = useState("");
  const [exclude, setExclude] = useState("");
  const [customFeeds, setCustomFeeds] = useState("");
  const [slackChannel, setSlackChannel] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [showGenerate, setShowGenerate] = useState(false);
  const [generateDescription, setGenerateDescription] = useState("");
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);

  useEffect(() => {
    api.watchlist.list().then(setEntries).catch(console.error);
  }, []);

  async function handleGenerate() {
    setGenerateError(null);
    setGenerating(true);
    try {
      const result = await api.watchlist.generate({ description: generateDescription });
      setName(result.name);
      setKeywords(result.keywords.join(", "));
      setMustInclude(result.must_include.join(", "));
      setExclude(result.exclude.join(", "));
      setShowGenerate(false);
      setGenerateDescription("");
    } catch (err) {
      setGenerateError(String(err));
    } finally {
      setGenerating(false);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const kws = parseKeywords(keywords);
    if (!name.trim() || kws.length === 0) {
      setFormError("Name and at least one keyword are required.");
      return;
    }
    setSaving(true);
    try {
      const created = await api.watchlist.create({
        name: name.trim(),
        keywords: kws,
        must_include: parseKeywords(mustInclude),
        exclude: parseKeywords(exclude),
        custom_feeds: customFeeds.split("\n").map((s) => s.trim()).filter(Boolean),
        slack_channel: slackChannel.trim(),
      });
      setEntries((prev) => [...prev, created]);
      setName("");
      setKeywords("");
      setMustInclude("");
      setExclude("");
      setCustomFeeds("");
      setSlackChannel("");
    } catch (err) {
      setFormError(String(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: number) {
    await api.watchlist.delete(id);
    setEntries((prev) => prev.filter((e) => e.id !== id));
  }

  async function handleToggle(id: number, enabled: boolean) {
    const updated = await api.watchlist.update(id, { enabled });
    setEntries((prev) => prev.map((e) => (e.id === id ? updated : e)));
  }

  return (
    <div>
      <h1 className="mb-4 text-lg font-semibold">Watchlist</h1>

      {!showGenerate ? (
        <button
          type="button"
          onClick={() => setShowGenerate(true)}
          className="mb-4 text-xs text-zinc-400 hover:text-zinc-200 underline"
        >
          Generate with AI
        </button>
      ) : (
        <div className="mb-4 rounded-lg border border-zinc-700 bg-zinc-900 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-zinc-300">Generate with AI</span>
            <button
              type="button"
              onClick={() => { setShowGenerate(false); setGenerateError(null); }}
              className="text-xs text-zinc-500 hover:text-zinc-300"
            >
              close
            </button>
          </div>
          {generateError && <p className="text-xs text-red-400">{generateError}</p>}
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Describe what you want to track</label>
            <input
              value={generateDescription}
              onChange={(e) => setGenerateDescription(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && generateDescription.trim()) handleGenerate(); }}
              placeholder="e.g. Federal Reserve interest rate decisions and their market impact"
              className="w-full rounded bg-zinc-800 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 outline-none focus:ring-1 focus:ring-zinc-600"
            />
          </div>
          <button
            type="button"
            disabled={generating || !generateDescription.trim()}
            onClick={handleGenerate}
            className="rounded bg-zinc-700 px-4 py-2 text-sm font-medium text-zinc-100 hover:bg-zinc-600 disabled:opacity-50"
          >
            {generating ? "Generating…" : "Generate"}
          </button>
        </div>
      )}

      <form onSubmit={handleCreate} className="mb-6 rounded-lg border border-zinc-800 bg-zinc-900 p-4 space-y-3">
        <h2 className="text-sm font-medium text-zinc-300">Add entry</h2>
        {formError && (
          <p className="text-xs text-red-400">{formError}</p>
        )}
        <div>
          <label className="block text-xs text-zinc-400 mb-1">Name</label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Fed Rate Decision"
            className="w-full rounded bg-zinc-800 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 outline-none focus:ring-1 focus:ring-zinc-600"
          />
        </div>
        <div>
          <label className="block text-xs text-zinc-400 mb-1">
            Keywords <span className="text-zinc-600">(comma-separated, at least one required)</span>
          </label>
          <input
            value={keywords}
            onChange={(e) => setKeywords(e.target.value)}
            placeholder="federal reserve, FOMC, rate hike"
            className="w-full rounded bg-zinc-800 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 outline-none focus:ring-1 focus:ring-zinc-600"
          />
        </div>
        <div>
          <label className="block text-xs text-zinc-400 mb-1">
            Custom RSS feeds <span className="text-zinc-600">(optional, one URL per line)</span>
          </label>
          <textarea
            value={customFeeds}
            onChange={(e) => setCustomFeeds(e.target.value)}
            placeholder="https://example.com/feed.xml"
            rows={3}
            className="w-full rounded bg-zinc-800 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 outline-none focus:ring-1 focus:ring-zinc-600 resize-y"
          />
        </div>
        <div>
          <label className="block text-xs text-zinc-400 mb-1">
            Slack channel <span className="text-zinc-600">(optional)</span>
          </label>
          <input
            value={slackChannel}
            onChange={(e) => setSlackChannel(e.target.value)}
            placeholder="#signal-topic"
            className="w-full rounded bg-zinc-800 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 outline-none focus:ring-1 focus:ring-zinc-600"
          />
        </div>
        {/* Reddit subreddits field — hidden until OAuth credentials are configured */}
        <div>
          <label className="block text-xs text-zinc-400 mb-1">
            Must also contain <span className="text-zinc-600">(optional, comma-separated)</span>
          </label>
          <input
            value={mustInclude}
            onChange={(e) => setMustInclude(e.target.value)}
            placeholder=""
            className="w-full rounded bg-zinc-800 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 outline-none focus:ring-1 focus:ring-zinc-600"
          />
        </div>
        <div>
          <label className="block text-xs text-zinc-400 mb-1">
            Exclude <span className="text-zinc-600">(optional, comma-separated)</span>
          </label>
          <input
            value={exclude}
            onChange={(e) => setExclude(e.target.value)}
            placeholder=""
            className="w-full rounded bg-zinc-800 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 outline-none focus:ring-1 focus:ring-zinc-600"
          />
        </div>
        <button
          type="submit"
          disabled={saving}
          className="rounded bg-zinc-700 px-4 py-2 text-sm font-medium text-zinc-100 hover:bg-zinc-600 disabled:opacity-50"
        >
          {saving ? "Saving…" : "Add"}
        </button>
      </form>

      <div className="space-y-3">
        {entries.map((entry) => (
          <EntryRow
            key={entry.id}
            entry={entry}
            onDelete={handleDelete}
            onToggle={handleToggle}
          />
        ))}
      </div>
    </div>
  );
}
