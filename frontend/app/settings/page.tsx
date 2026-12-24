"use client";
import { useEffect, useState } from "react";

import type { AppSettings, SourceHealth } from "@/lib/types";
import { api } from "@/lib/api";

const CONFIDENCE_OPTIONS = ["unconfirmed", "multiple", "widely_reported"];
const INTENT_OPTIONS = ["breaking", "analysis", "rumor", "noise"];

const STREAM_SOURCES = new Set(["bluesky"]);

const PROVIDER_DEFAULTS: Record<string, string> = {
  gemini: "gemini-2.0-flash",
  anthropic: "claude-haiku-4-5-20251001",
  openai: "gpt-4o-mini",
};

type SaveState = "idle" | "saving" | "saved" | "error";

function SaveStatus({ status }: { status: SaveState }) {
  if (status === "idle") return null;
  if (status === "saving") return <span className="text-xs text-zinc-500">Saving…</span>;
  if (status === "saved") return <span className="text-xs text-green-500">Saved</span>;
  return <span className="text-xs text-red-400">Error saving</span>;
}

interface RssFeed {
  name: string;
  url: string;
}

export default function SettingsPage() {
  const [sources, setSources] = useState<SourceHealth[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [sourceStatus, setSourceStatus] = useState<Record<string, SaveState>>({});
  const [pruneStatus, setPruneStatus] = useState<SaveState>("idle");
  const [pruneDays, setPruneDays] = useState<number>(14);
  const [aiMode, setAiMode] = useState<string>("standard");
  const [aiProvider, setAiProvider] = useState<string>("gemini");
  const [aiModel, setAiModel] = useState<string>(PROVIDER_DEFAULTS.gemini);
  const [aiStatus, setAiStatus] = useState<SaveState>("idle");
  const [slackConfigured, setSlackConfigured] = useState<boolean>(false);
  const [slackConfidence, setSlackConfidence] = useState<string>("widely_reported");
  const [slackIntent, setSlackIntent] = useState<string>("breaking");
  const [digestTime, setDigestTime] = useState<string>("");
  // Embedding
  const [embedProvider, setEmbedProvider] = useState<string>("none");
  const [embedModel, setEmbedModel] = useState<string>("nomic-embed-text");
  const [ollamaBaseUrl, setOllamaBaseUrl] = useState<string>("http://localhost:11434");
  const [embedStatus, setEmbedStatus] = useState<SaveState>("idle");
  const [embedHealth, setEmbedHealth] = useState<{ ollama_healthy: boolean; ollama_detail: string; embedded_count: number; total_stories: number; coverage_pct: number } | null>(null);
  const [rssFeeds, setRssFeeds] = useState<RssFeed[]>([]);
  const [rssSaveStatus, setRssSaveStatus] = useState<SaveState>("idle");
  const [newFeedName, setNewFeedName] = useState("");
  const [newFeedUrl, setNewFeedUrl] = useState("");
  const [slackSaveStatus, setSlackSaveStatus] = useState<SaveState>("idle");
  const [slackTestStatus, setSlackTestStatus] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [slackTestMsg, setSlackTestMsg] = useState<string | null>(null);

  useEffect(() => {
    api.sources.list().then(setSources);
    api.settings.get().then((s) => {
      setSettings(s);
      setPruneDays(s.prune_days);
      setAiMode(s.mode);
      setAiProvider(s.ai_provider);
      setAiModel(s.ai_model);
      setSlackConfidence(s.webhook_threshold_confidence ?? "widely_reported");
      setSlackIntent(s.webhook_threshold_intent ?? "breaking");
      setDigestTime(s.digest_slack_time ?? "");
      setEmbedProvider((s as AppSettings & { embedding_provider?: string }).embedding_provider ?? "none");
      setEmbedModel((s as AppSettings & { embedding_model?: string }).embedding_model ?? "nomic-embed-text");
      setOllamaBaseUrl((s as AppSettings & { ollama_base_url?: string }).ollama_base_url ?? "http://localhost:11434");
      const rssSource = s.sources["rss_news"] as { feeds?: RssFeed[] } | undefined;
      setRssFeeds(rssSource?.feeds ?? []);
    });
    fetch("/api/settings/ai-status")
      .then((r) => r.json())
      .then((d: { slack_webhook_configured?: boolean }) => {
        setSlackConfigured(d.slack_webhook_configured ?? false);
      })
      .catch(() => undefined);
    fetch("/api/chat/status")
      .then(r => r.json())
      .then(setEmbedHealth)
      .catch(() => undefined);
  }, []);

  function handleProviderChange(provider: string) {
    setAiProvider(provider);
    setAiModel(PROVIDER_DEFAULTS[provider] ?? "");
  }

  async function saveRssFeeds(feeds: RssFeed[]) {
    setRssSaveStatus("saving");
    try {
      await api.sources.update("rss_news", { feeds });
      setRssFeeds(feeds);
      setRssSaveStatus("saved");
      setTimeout(() => setRssSaveStatus("idle"), 2000);
    } catch {
      setRssSaveStatus("error");
    }
  }

  function addFeed() {
    const name = newFeedName.trim();
    const url = newFeedUrl.trim();
    if (!name || !url.startsWith("http")) return;
    const updated = [...rssFeeds, { name, url }];
    setNewFeedName("");
    setNewFeedUrl("");
    void saveRssFeeds(updated);
  }

  function removeFeed(index: number) {
    void saveRssFeeds(rssFeeds.filter((_, i) => i !== index));
  }

  async function toggleSource(id: string, enabled: boolean) {
    setSourceStatus((p) => ({ ...p, [id]: "saving" }));
    try {
      await api.sources.update(id, { enabled });
      setSources((prev) => prev.map((s) => s.source_id === id ? { ...s, enabled } : s));
      setSourceStatus((p) => ({ ...p, [id]: "saved" }));
      setTimeout(() => setSourceStatus((p) => ({ ...p, [id]: "idle" })), 2000);
    } catch {
      setSourceStatus((p) => ({ ...p, [id]: "error" }));
    }
  }

  async function updatePollInterval(id: string, poll_interval: number) {
    if (poll_interval < 60) return;
    setSourceStatus((p) => ({ ...p, [id]: "saving" }));
    try {
      await api.sources.update(id, { poll_interval });
      setSources((prev) => prev.map((s) => s.source_id === id ? { ...s, poll_interval } : s));
      setSourceStatus((p) => ({ ...p, [id]: "saved" }));
      setTimeout(() => setSourceStatus((p) => ({ ...p, [id]: "idle" })), 2000);
    } catch {
      setSourceStatus((p) => ({ ...p, [id]: "error" }));
    }
  }

  async function savePruneDays() {
    if (!settings) return;
    setPruneStatus("saving");
    try {
      const updated = { ...settings, prune_days: pruneDays };
      await api.settings.update(updated);
      setSettings(updated);
      setPruneStatus("saved");
      setTimeout(() => setPruneStatus("idle"), 2000);
    } catch {
      setPruneStatus("error");
    }
  }

  async function saveAiSettings() {
    if (!settings) return;
    setAiStatus("saving");
    try {
      const updated = { ...settings, mode: aiMode, ai_provider: aiProvider, ai_model: aiModel };
      await api.settings.update(updated);
      setSettings(updated);
      setAiStatus("saved");
      setTimeout(() => setAiStatus("idle"), 2000);
    } catch {
      setAiStatus("error");
    }
  }

  async function saveEmbeddingSettings() {
    if (!settings) return;
    setEmbedStatus("saving");
    try {
      const updated = { ...settings, embedding_provider: embedProvider, embedding_model: embedModel, ollama_base_url: ollamaBaseUrl };
      await api.settings.update(updated as AppSettings);
      setSettings(updated as AppSettings);
      setEmbedStatus("saved");
      setTimeout(() => setEmbedStatus("idle"), 2000);
      // Refresh health after save
      fetch("/api/chat/status").then(r => r.json()).then(setEmbedHealth).catch(() => undefined);
    } catch {
      setEmbedStatus("error");
    }
  }

  async function saveSlackSettings() {
    if (!settings) return;
    setSlackSaveStatus("saving");
    try {
      const updated = {
        ...settings,
        webhook_threshold_confidence: slackConfidence,
        webhook_threshold_intent: slackIntent,
        digest_slack_time: digestTime,
      };
      await api.settings.update(updated);
      setSettings(updated);
      setSlackSaveStatus("saved");
      setTimeout(() => setSlackSaveStatus("idle"), 2000);
    } catch {
      setSlackSaveStatus("error");
    }
  }

  async function testSlackWebhook() {
    setSlackTestStatus("loading");
    setSlackTestMsg(null);
    try {
      await api.webhooks.test();
      setSlackTestMsg("Test message sent successfully.");
      setSlackTestStatus("done");
    } catch (err) {
      setSlackTestMsg(String(err));
      setSlackTestStatus("error");
    }
  }

  const edgarSource = sources.find((s) => s.source_id === "sec_edgar");

  return (
    <div className="space-y-10">
      <h1 className="text-lg font-semibold">Settings</h1>

      {/* ── Sources ──────────────────────────────────────────────────────── */}
      <section>
        <h2 className="mb-3 text-sm font-medium text-zinc-400 uppercase tracking-wider">
          Sources
        </h2>
        <div className="space-y-2">
          {sources.map((s) => {
            const isStream = STREAM_SOURCES.has(s.source_id);
            const mins = s.poll_interval ? Math.round(s.poll_interval / 60) : null;

            return (
              <div key={s.source_id} className="flex items-center gap-4 rounded-lg bg-zinc-900 px-4 py-3">
                <span className="w-32 text-sm text-zinc-200">{s.source_name}</span>

                <button
                  onClick={() => void toggleSource(s.source_id, !s.enabled)}
                  className={`relative inline-flex h-5 w-9 flex-shrink-0 cursor-pointer rounded-full transition-colors ${
                    s.enabled ? "bg-green-600" : "bg-zinc-700"
                  }`}
                  title={s.enabled ? "Enabled — click to disable" : "Disabled — click to enable"}
                >
                  <span
                    className={`inline-block h-4 w-4 translate-y-0.5 rounded-full bg-white shadow transition-transform ${
                      s.enabled ? "translate-x-4" : "translate-x-0.5"
                    }`}
                  />
                </button>

                <span className="ml-2 w-24 text-xs text-zinc-500">
                  {isStream ? (
                    "Stream"
                  ) : (
                    <span className="flex items-center gap-1">
                      Every{" "}
                      <input
                        type="number"
                        min={1}
                        defaultValue={mins ?? 5}
                        onBlur={(e) =>
                          void updatePollInterval(s.source_id, Number(e.target.value) * 60)
                        }
                        className="w-10 rounded bg-zinc-800 px-1 py-0.5 text-center text-xs text-zinc-300 outline-none focus:ring-1 focus:ring-zinc-600"
                      />{" "}
                      min
                    </span>
                  )}
                </span>

                {s.source_id === "sec_edgar" && !s.enabled && !edgarSource?.last_success_at && (
                  <span className="text-xs text-zinc-600">
                    Set CONTACT_EMAIL in backend/.env to activate
                  </span>
                )}

                <span className="ml-auto">
                  <SaveStatus status={sourceStatus[s.source_id] ?? "idle"} />
                </span>
              </div>
            );
          })}
        </div>
      </section>

      {/* ── RSS Feeds ────────────────────────────────────────────────────── */}
      <section>
        <div className="mb-3 flex items-center gap-3">
          <h2 className="text-sm font-medium text-zinc-400 uppercase tracking-wider">RSS Feeds</h2>
          <span className="text-xs text-zinc-600">{rssFeeds.length} configured</span>
          <SaveStatus status={rssSaveStatus} />
        </div>

        {/* Add new feed */}
        <div className="mb-3 flex gap-2">
          <input
            type="text"
            placeholder="Name (e.g. Reuters)"
            value={newFeedName}
            onChange={(e) => setNewFeedName(e.target.value)}
            className="w-40 rounded bg-zinc-800 px-3 py-1.5 text-xs text-zinc-200 placeholder-zinc-600 outline-none focus:ring-1 focus:ring-zinc-600"
          />
          <input
            type="url"
            placeholder="https://example.com/rss.xml"
            value={newFeedUrl}
            onChange={(e) => setNewFeedUrl(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addFeed()}
            className="flex-1 rounded bg-zinc-800 px-3 py-1.5 text-xs text-zinc-200 placeholder-zinc-600 outline-none focus:ring-1 focus:ring-zinc-600"
          />
          <button
            onClick={addFeed}
            disabled={!newFeedName.trim() || !newFeedUrl.startsWith("http")}
            className="rounded bg-zinc-700 px-3 py-1.5 text-xs text-zinc-200 hover:bg-zinc-600 disabled:opacity-40"
          >
            Add
          </button>
        </div>

        {/* Feed list */}
        <div className="max-h-96 overflow-y-auto rounded-lg border border-zinc-800 divide-y divide-zinc-800">
          {rssFeeds.length === 0 && (
            <p className="px-4 py-4 text-xs text-zinc-600">No feeds configured.</p>
          )}
          {rssFeeds.map((feed, i) => (
            <div key={i} className="flex items-center gap-3 px-3 py-2 hover:bg-zinc-900/60">
              <span className="w-44 shrink-0 text-xs font-medium text-zinc-300 truncate" title={feed.name}>
                {feed.name}
              </span>
              <span className="flex-1 truncate text-xs text-zinc-500" title={feed.url}>
                {feed.url}
              </span>
              <button
                onClick={() => removeFeed(i)}
                className="shrink-0 text-xs text-zinc-700 hover:text-red-400 transition-colors"
                title="Remove feed"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* ── Data retention ───────────────────────────────────────────────── */}
      <section>
        <h2 className="mb-3 text-sm font-medium text-zinc-400 uppercase tracking-wider">
          Data retention
        </h2>
        <div className="rounded-lg bg-zinc-900 px-4 py-4">
          <div className="flex items-center gap-3">
            <span className="text-sm text-zinc-300">Keep stories for</span>
            <input
              type="number"
              min={0}
              max={3650}
              value={pruneDays}
              onChange={(e) => setPruneDays(Number(e.target.value))}
              className="w-16 rounded bg-zinc-800 px-2 py-1 text-center text-sm text-zinc-200 outline-none focus:ring-1 focus:ring-zinc-600"
            />
            <span className="text-sm text-zinc-300">days</span>
            <button
              onClick={() => void savePruneDays()}
              className="rounded bg-zinc-700 px-3 py-1 text-xs text-zinc-300 hover:bg-zinc-600"
            >
              Save
            </button>
            <SaveStatus status={pruneStatus} />
          </div>
          <p className="mt-2 text-xs text-zinc-600">
            {pruneDays === 0
              ? "Stories are kept forever — pruning disabled. Recommended for OSINT use."
              : `Stories older than ${settings?.prune_days ?? "—"} days are removed nightly.`}
          </p>
          {pruneDays > 0 && pruneDays < 30 && (
            <p className="mt-1 text-xs text-amber-500">
              Short retention limits intel value — consider 90+ days or disabling pruning (set to 0) for OSINT use.
            </p>
          )}
        </div>
      </section>

      {/* ── AI Provider ──────────────────────────────────────────────────── */}
      <section>
        <h2 className="mb-3 text-sm font-medium text-zinc-400 uppercase tracking-wider">
          AI Provider
        </h2>
        <div className="rounded-lg bg-zinc-900 px-4 py-4 space-y-4">
          {/* Mode toggle */}
          <div className="flex items-center gap-3">
            <span className="text-sm text-zinc-400">Mode</span>
            <div className="flex rounded-md overflow-hidden border border-zinc-700">
              {["standard", "ai"].map((m) => (
                <button
                  key={m}
                  onClick={() => setAiMode(m)}
                  className={`px-4 py-1.5 text-sm font-medium transition-colors ${
                    aiMode === m
                      ? "bg-zinc-600 text-zinc-100"
                      : "bg-zinc-800 text-zinc-500 hover:text-zinc-300"
                  }`}
                >
                  {m === "standard" ? "Standard" : "AI"}
                </button>
              ))}
            </div>
            {aiMode === "ai" && (
              <span className="text-xs text-zinc-500">
                Stories are classified after {settings?.ai_min_sources ?? 2}+ sources
              </span>
            )}
          </div>

          <p className="text-xs text-zinc-500">
            Add your API key to{" "}
            <code className="rounded bg-zinc-800 px-1 text-zinc-400">backend/.env</code>{" "}
            then select a provider and model below.
          </p>

          <div className={`flex flex-wrap items-end gap-4 transition-opacity ${aiMode === "standard" ? "opacity-40 pointer-events-none" : ""}`}>
            {/* Provider */}
            <div className="space-y-1">
              <label className="block text-xs text-zinc-400">Provider</label>
              <select
                value={aiProvider}
                onChange={(e) => handleProviderChange(e.target.value)}
                className="rounded bg-zinc-800 px-3 py-2 text-sm text-zinc-200 outline-none focus:ring-1 focus:ring-zinc-600"
              >
                <option value="gemini">Gemini</option>
                <option value="anthropic">Anthropic</option>
                <option value="openai">OpenAI</option>
              </select>
            </div>

            {/* Model */}
            <div className="space-y-1 flex-1 min-w-48">
              <label className="block text-xs text-zinc-400">Model</label>
              <input
                type="text"
                value={aiModel}
                onChange={(e) => setAiModel(e.target.value)}
                placeholder={PROVIDER_DEFAULTS[aiProvider] ?? "model-id"}
                className="w-full rounded bg-zinc-800 px-3 py-2 text-sm text-zinc-200 placeholder-zinc-600 outline-none focus:ring-1 focus:ring-zinc-600"
              />
            </div>

            <div className="flex items-center gap-3">
              <button
                onClick={() => void saveAiSettings()}
                disabled={aiStatus === "saving"}
                className="rounded bg-zinc-700 px-4 py-2 text-sm font-medium text-zinc-100 hover:bg-zinc-600 disabled:opacity-50"
              >
                Save
              </button>
              <SaveStatus status={aiStatus} />
            </div>
          </div>

          {/* Hint per provider */}
          {aiProvider === "anthropic" && (
            <p className="text-xs text-yellow-600">
              Anthropic integration is a stub — add the anthropic SDK to activate.
            </p>
          )}
          {aiProvider === "openai" && (
            <p className="text-xs text-yellow-600">
              OpenAI integration is a stub — add the openai SDK to activate.
            </p>
          )}
          {aiProvider === "gemini" && (
            <p className="text-xs text-zinc-600">
              Set <code className="text-zinc-500">GEMINI_API_KEY</code> in backend/.env.
            </p>
          )}
        </div>
      </section>

      {/* ── AI Connection Test ───────────────────────────────────────────── */}
      <section>
        <h2 className="mb-3 text-sm font-medium text-zinc-400 uppercase tracking-wider">
          AI Connection Test
        </h2>
        <AITestPanel settings={settings} />
      </section>

      {/* ── Embedding / Semantic Search ─────────────────────────────────── */}
      <section>
        <h2 className="mb-1 text-sm font-medium text-zinc-400 uppercase tracking-wider">
          Embedding (Semantic Search + Chat)
        </h2>
        <p className="mb-3 text-xs text-zinc-600">
          Embeds stories as vectors for semantic retrieval in the Chat page. Ollama runs locally (free, recommended). API providers use your existing keys.
        </p>
        <div className="rounded-lg bg-zinc-900 px-4 py-4 space-y-4">
          {/* Health status */}
          {embedHealth && embedProvider !== "none" && (
            <div className={`flex items-center gap-2 text-xs rounded px-3 py-2 ${
              embedHealth.ollama_healthy
                ? "bg-green-950/40 text-green-400"
                : "bg-red-950/40 text-red-400"
            }`}>
              <span className={`h-1.5 w-1.5 rounded-full ${embedHealth.ollama_healthy ? "bg-green-400" : "bg-red-400"}`} />
              {embedHealth.ollama_healthy
                ? `Connected · ${embedHealth.embedded_count}/${embedHealth.total_stories} stories embedded (${embedHealth.coverage_pct}%)`
                : embedHealth.ollama_detail}
            </div>
          )}

          <div className="flex flex-wrap items-end gap-4">
            {/* Provider */}
            <div className="space-y-1">
              <label className="block text-xs text-zinc-400">Provider</label>
              <select
                value={embedProvider}
                onChange={e => {
                  setEmbedProvider(e.target.value);
                  if (e.target.value === "ollama") setEmbedModel("nomic-embed-text");
                  else if (e.target.value === "gemini") setEmbedModel("text-embedding-004");
                  else if (e.target.value === "openai") setEmbedModel("text-embedding-3-small");
                }}
                className="rounded bg-zinc-800 px-3 py-2 text-sm text-zinc-200 outline-none focus:ring-1 focus:ring-zinc-600"
              >
                <option value="none">Disabled</option>
                <option value="ollama">Ollama (local)</option>
                <option value="gemini">Gemini API</option>
                <option value="openai">OpenAI API</option>
              </select>
            </div>

            {/* Model */}
            <div className="space-y-1 flex-1 min-w-48">
              <label className="block text-xs text-zinc-400">Model</label>
              <input
                type="text"
                value={embedModel}
                onChange={e => setEmbedModel(e.target.value)}
                disabled={embedProvider === "none"}
                className="w-full rounded bg-zinc-800 px-3 py-2 text-sm text-zinc-200 placeholder-zinc-600 outline-none focus:ring-1 focus:ring-zinc-600 disabled:opacity-40"
              />
            </div>

            <div className="flex items-center gap-3">
              <button
                onClick={() => void saveEmbeddingSettings()}
                disabled={embedStatus === "saving"}
                className="rounded bg-zinc-700 px-4 py-2 text-sm font-medium text-zinc-100 hover:bg-zinc-600 disabled:opacity-50"
              >
                Save
              </button>
              <SaveStatus status={embedStatus} />
            </div>
          </div>

          {/* Ollama URL */}
          {embedProvider === "ollama" && (
            <div className="space-y-1">
              <label className="block text-xs text-zinc-400">Ollama base URL</label>
              <input
                type="text"
                value={ollamaBaseUrl}
                onChange={e => setOllamaBaseUrl(e.target.value)}
                className="w-full max-w-sm rounded bg-zinc-800 px-3 py-2 text-sm text-zinc-200 outline-none focus:ring-1 focus:ring-zinc-600"
              />
              <p className="text-xs text-zinc-600">
                Default is <code className="text-zinc-500">http://localhost:11434</code>.
                Run <code className="text-zinc-500">ollama pull nomic-embed-text</code> to get the model.
              </p>
            </div>
          )}

          {embedProvider === "gemini" && (
            <p className="text-xs text-zinc-600">Uses <code className="text-zinc-500">GEMINI_API_KEY</code> from backend/.env. ~$0.00002 per story.</p>
          )}
          {embedProvider === "openai" && (
            <p className="text-xs text-zinc-600">Uses <code className="text-zinc-500">OPENAI_API_KEY</code> from backend/.env.</p>
          )}

          {/* Backfill */}
          {embedProvider !== "none" && embedHealth && embedHealth.total_stories > 0 && embedHealth.coverage_pct < 100 && (
            <div className="border-t border-zinc-800 pt-3 flex items-center gap-3">
              <span className="text-xs text-zinc-500">
                {embedHealth.embedded_count}/{embedHealth.total_stories} stories embedded
              </span>
              <button
                onClick={async () => {
                  const r = await fetch("/api/chat/backfill", { method: "POST" });
                  const d = await r.json() as { message?: string };
                  alert(d.message ?? "Backfill queued.");
                  setTimeout(() => fetch("/api/chat/status").then(r => r.json()).then(setEmbedHealth).catch(() => undefined), 3000);
                }}
                className="rounded bg-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-600"
              >
                Backfill missing →
              </button>
            </div>
          )}
        </div>
      </section>

      {/* ── Slack Alerts ────────────────────────────────────────────────── */}
      <section>
        <h2 className="mb-3 text-sm font-medium text-zinc-400 uppercase tracking-wider">
          Slack Alerts
        </h2>
        <div className="rounded-lg bg-zinc-900 px-4 py-4 space-y-4">
          <div className="flex items-center gap-2 text-sm">
            <span className="text-zinc-400">Webhook:</span>
            {slackConfigured ? (
              <span className="text-green-500 font-medium">Configured</span>
            ) : (
              <span className="text-zinc-600">
                Not configured — set <code className="rounded bg-zinc-800 px-1 text-zinc-400">SLACK_WEBHOOK_URL</code> in backend/.env
              </span>
            )}
          </div>

          <div className={`flex flex-wrap items-end gap-4 transition-opacity ${!slackConfigured ? "opacity-40 pointer-events-none" : ""}`}>
            <div className="space-y-1">
              <label className="block text-xs text-zinc-400">Fire when confidence ≥</label>
              <select
                value={slackConfidence}
                onChange={(e) => setSlackConfidence(e.target.value)}
                className="rounded bg-zinc-800 px-3 py-2 text-sm text-zinc-200 outline-none focus:ring-1 focus:ring-zinc-600"
              >
                {CONFIDENCE_OPTIONS.map((o) => (
                  <option key={o} value={o}>{o}</option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-xs text-zinc-400">Fire when intent =</label>
              <select
                value={slackIntent}
                onChange={(e) => setSlackIntent(e.target.value)}
                className="rounded bg-zinc-800 px-3 py-2 text-sm text-zinc-200 outline-none focus:ring-1 focus:ring-zinc-600"
              >
                {INTENT_OPTIONS.map((o) => (
                  <option key={o} value={o}>{o}</option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-3">
              <button
                onClick={() => void saveSlackSettings()}
                disabled={slackSaveStatus === "saving"}
                className="rounded bg-zinc-700 px-4 py-2 text-sm font-medium text-zinc-100 hover:bg-zinc-600 disabled:opacity-50"
              >
                Save
              </button>
              <SaveStatus status={slackSaveStatus} />
            </div>
          </div>

          <div className={`flex flex-wrap items-end gap-4 transition-opacity ${!slackConfigured ? "opacity-40 pointer-events-none" : ""}`}>
            <div className="space-y-1">
              <label className="block text-xs text-zinc-400">Daily digest time (UTC)</label>
              <input
                type="time"
                value={digestTime}
                onChange={(e) => setDigestTime(e.target.value)}
                className="rounded bg-zinc-800 px-3 py-2 text-sm text-zinc-200 outline-none focus:ring-1 focus:ring-zinc-600"
              />
              <p className="text-xs text-zinc-600">Leave empty to disable the daily digest.</p>
            </div>

<div className="flex items-center gap-3">
              <button
                onClick={() => void saveSlackSettings()}
                disabled={slackSaveStatus === "saving"}
                className="rounded bg-zinc-700 px-4 py-2 text-sm font-medium text-zinc-100 hover:bg-zinc-600 disabled:opacity-50"
              >
                Save
              </button>
              <SaveStatus status={slackSaveStatus} />
            </div>
          </div>

          <div className={`transition-opacity ${!slackConfigured ? "opacity-40 pointer-events-none" : ""}`}>
            <button
              onClick={() => void testSlackWebhook()}
              disabled={slackTestStatus === "loading"}
              className="rounded bg-zinc-700 px-4 py-2 text-sm font-medium text-zinc-100 hover:bg-zinc-600 disabled:opacity-50"
            >
              {slackTestStatus === "loading" ? "Sending…" : "Send test message"}
            </button>
            {slackTestMsg && (
              <p className={`mt-2 text-xs ${slackTestStatus === "error" ? "text-red-400" : "text-green-500"}`}>
                {slackTestMsg}
              </p>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

function AITestPanel({ settings }: { settings: AppSettings | null }) {
  const [status, setStatus] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [response, setResponse] = useState<string | null>(null);

  async function runTest() {
    setStatus("loading");
    setResponse(null);
    try {
      const res = await fetch("/api/ai/test", { method: "POST" });
      const data = await res.json() as { response?: string; detail?: string };
      if (!res.ok) {
        setResponse(data.detail ?? "Unknown error");
        setStatus("error");
      } else {
        setResponse(data.response ?? "");
        setStatus("done");
      }
    } catch (err) {
      setResponse(String(err));
      setStatus("error");
    }
  }

  return (
    <div className="rounded-lg bg-zinc-900 px-4 py-4 space-y-3">
      <p className="text-xs text-zinc-500">
        Fires a test prompt at your saved provider and model to confirm the key works.
      </p>
      <div className="flex items-center gap-4 text-xs text-zinc-500">
        <span>Provider: <span className="text-zinc-300">{settings?.ai_provider ?? "—"}</span></span>
        <span>Model: <span className="text-zinc-300">{settings?.ai_model ?? "—"}</span></span>
      </div>
      <button
        onClick={() => void runTest()}
        disabled={status === "loading"}
        className="rounded bg-zinc-700 px-4 py-2 text-sm font-medium text-zinc-100 hover:bg-zinc-600 disabled:opacity-50"
      >
        {status === "loading" ? "Asking…" : "Ask: what's the weather in San Francisco?"}
      </button>
      {response && (
        <div
          className={`rounded px-3 py-3 text-sm whitespace-pre-wrap ${
            status === "error" ? "bg-red-950/60 text-red-400" : "bg-zinc-800 text-zinc-300"
          }`}
        >
          {response}
        </div>
      )}
    </div>
  );
}
