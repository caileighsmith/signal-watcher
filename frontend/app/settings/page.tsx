"use client";
import { useEffect, useState } from "react";
import type { AppSettings, SourceProfile } from "@/lib/types";
import { api } from "@/lib/api";

const CONFIDENCE_OPTIONS = ["unconfirmed", "multiple", "widely_reported"];
const INTENT_OPTIONS = ["breaking", "analysis", "rumor", "noise"];

const PROVIDER_DEFAULTS: Record<string, string> = {
  gemini: "gemini-2.0-flash",
  anthropic: "claude-haiku-4-5-20251001",
  openai: "gpt-4o-mini",
};

type SaveState = "idle" | "saving" | "saved" | "error";

function SaveStatus({ status }: { status: SaveState }) {
  if (status === "idle") return null;
  const color = status === "saving" ? "var(--ink-muted)" : status === "saved" ? "#7fa3a8" : "var(--danger-text)";
  const text = status === "saving" ? "Saving…" : status === "saved" ? "Saved" : "Error saving";
  return <span style={{ fontSize: 12, color }}>{text}</span>;
}

interface RssFeed { name: string; url: string }

const plane: React.CSSProperties = {
  background: "var(--plane)",
  borderRadius: "var(--r-plane)",
  boxShadow: "0 1px 2px #00000066, 0 10px 30px -12px #00000080",
};

function PlaneSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ ...plane, padding: 20, marginBottom: 20 }}>
      <h2 style={{ fontSize: 13, fontWeight: 600, color: "var(--ink-muted)", textTransform: "uppercase" as const, letterSpacing: "0.08em", margin: "0 0 16px" }}>
        {title}
      </h2>
      {children}
    </div>
  );
}

function FieldRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label style={{ display: "block", fontSize: 13, color: "var(--ink-muted)", marginBottom: 6 }}>{label}</label>
      {children}
    </div>
  );
}

export default function SettingsPage() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [aiMode, setAiMode] = useState("standard");
  const [aiProvider, setAiProvider] = useState("gemini");
  const [aiModel, setAiModel] = useState(PROVIDER_DEFAULTS.gemini);
  const [aiStatus, setAiStatus] = useState<SaveState>("idle");

  const [embedProvider, setEmbedProvider] = useState("none");
  const [embedModel, setEmbedModel] = useState("nomic-embed-text");
  const [ollamaBaseUrl, setOllamaBaseUrl] = useState("http://localhost:11434");
  const [embedStatus, setEmbedStatus] = useState<SaveState>("idle");
  const [embedHealth, setEmbedHealth] = useState<{ ollama_healthy: boolean; ollama_detail: string; embedded_count: number; total_stories: number; coverage_pct: number } | null>(null);

  const [slackConfigured, setSlackConfigured] = useState(false);
  const [slackConfidence, setSlackConfidence] = useState("widely_reported");
  const [slackIntent, setSlackIntent] = useState("breaking");
  const [digestTime, setDigestTime] = useState("");
  const [slackSaveStatus, setSlackSaveStatus] = useState<SaveState>("idle");

  const [rssFeeds, setRssFeeds] = useState<RssFeed[]>([]);
  const [rssSaveStatus, setRssSaveStatus] = useState<SaveState>("idle");
  const [newFeedName, setNewFeedName] = useState("");
  const [newFeedUrl, setNewFeedUrl] = useState("");
  const [showAllRss, setShowAllRss] = useState(false);

  const [pruneDays, setPruneDays] = useState(14);
  const [pruneStatus, setPruneStatus] = useState<SaveState>("idle");

  const [aiTestStatus, setAiTestStatus] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [aiTestResponse, setAiTestResponse] = useState<string | null>(null);

  const [obsidianStatus, setObsidianStatus] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [clearMemoryStatus, setClearMemoryStatus] = useState<"idle" | "loading" | "done" | "error">("idle");

  const [sourceProfiles, setSourceProfiles] = useState<SourceProfile[]>([]);
  const [profileDrafts, setProfileDrafts] = useState<Record<string, SourceProfile>>({});
  const [profileSaveStatus, setProfileSaveStatus] = useState<Record<string, SaveState>>({});

  useEffect(() => {
    api.settings.get().then((s) => {
      setSettings(s);
      setPruneDays(s.prune_days);
      setAiMode(s.mode);
      setAiProvider(s.ai_provider);
      setAiModel(s.ai_model);
      setSlackConfidence(s.webhook_threshold_confidence ?? "widely_reported");
      setSlackIntent(s.webhook_threshold_intent ?? "breaking");
      setDigestTime(s.digest_slack_time ?? "");
      const extra = s as AppSettings & { embedding_provider?: string; embedding_model?: string; ollama_base_url?: string };
      setEmbedProvider(extra.embedding_provider ?? "none");
      setEmbedModel(extra.embedding_model ?? "nomic-embed-text");
      setOllamaBaseUrl(extra.ollama_base_url ?? "http://localhost:11434");
      const rssSource = s.sources["rss_news"] as { feeds?: RssFeed[] } | undefined;
      setRssFeeds(rssSource?.feeds ?? []);
    });
    fetch("/api/settings/ai-status")
      .then((r) => r.json())
      .then((d: { slack_webhook_configured?: boolean }) => { setSlackConfigured(d.slack_webhook_configured ?? false); })
      .catch(() => {});
    fetch("/api/chat/status").then(r => r.json()).then(setEmbedHealth).catch(() => {});
    fetch("/api/sources/profiles")
      .then((r) => r.json())
      .then((profiles: SourceProfile[]) => {
        setSourceProfiles(profiles);
        const drafts: Record<string, SourceProfile> = {};
        for (const p of profiles) drafts[p.source_name] = { ...p };
        setProfileDrafts(drafts);
      })
      .catch(() => {});
  }, []);

  function handleProviderChange(provider: string) {
    setAiProvider(provider);
    setAiModel(PROVIDER_DEFAULTS[provider] ?? "");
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
    } catch { setAiStatus("error"); }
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
      fetch("/api/chat/status").then(r => r.json()).then(setEmbedHealth).catch(() => {});
    } catch { setEmbedStatus("error"); }
  }

  async function saveSlackSettings() {
    if (!settings) return;
    setSlackSaveStatus("saving");
    try {
      const updated = { ...settings, webhook_threshold_confidence: slackConfidence, webhook_threshold_intent: slackIntent, digest_slack_time: digestTime };
      await api.settings.update(updated);
      setSettings(updated);
      setSlackSaveStatus("saved");
      setTimeout(() => setSlackSaveStatus("idle"), 2000);
    } catch { setSlackSaveStatus("error"); }
  }

  async function saveRssFeeds(feeds: RssFeed[]) {
    setRssSaveStatus("saving");
    try {
      await api.sources.update("rss_news", { feeds });
      setRssFeeds(feeds);
      setRssSaveStatus("saved");
      setTimeout(() => setRssSaveStatus("idle"), 2000);
    } catch { setRssSaveStatus("error"); }
  }

  async function saveProfile(sourceName: string) {
    const draft = profileDrafts[sourceName];
    if (!draft) return;
    setProfileSaveStatus((s) => ({ ...s, [sourceName]: "saving" }));
    try {
      const res = await fetch(`/api/sources/profiles/${encodeURIComponent(sourceName)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lean: draft.lean, country: draft.country, outlet_type: draft.outlet_type }),
      });
      if (!res.ok) throw new Error("failed");
      const updated = await res.json() as SourceProfile;
      setSourceProfiles((prev) => prev.map((p) => p.source_name === sourceName ? updated : p));
      setProfileDrafts((d) => ({ ...d, [sourceName]: { ...updated } }));
      setProfileSaveStatus((s) => ({ ...s, [sourceName]: "saved" }));
      setTimeout(() => setProfileSaveStatus((s) => ({ ...s, [sourceName]: "idle" })), 2000);
    } catch {
      setProfileSaveStatus((s) => ({ ...s, [sourceName]: "error" }));
    }
  }

  function addFeed() {
    const name = newFeedName.trim();
    const url = newFeedUrl.trim();
    if (!name || !url.startsWith("http")) return;
    void saveRssFeeds([...rssFeeds, { name, url }]);
    setNewFeedName("");
    setNewFeedUrl("");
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
    } catch { setPruneStatus("error"); }
  }

  async function clearChatMemory() {
    setClearMemoryStatus("loading");
    try {
      const res = await fetch("/api/intel/chat/memory", { method: "DELETE" });
      if (!res.ok) throw new Error("failed");
      setClearMemoryStatus("done");
      setTimeout(() => setClearMemoryStatus("idle"), 3000);
    } catch {
      setClearMemoryStatus("error");
    }
  }

  async function exportObsidian() {
    setObsidianStatus("loading");
    try {
      const res = await fetch("/api/export/obsidian", { method: "POST" });
      if (!res.ok) { setObsidianStatus("error"); return; }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "signal-watcher-vault.zip";
      a.click();
      URL.revokeObjectURL(url);
      setObsidianStatus("done");
      setTimeout(() => setObsidianStatus("idle"), 3000);
    } catch { setObsidianStatus("error"); }
  }

  async function runAiTest() {
    setAiTestStatus("loading");
    setAiTestResponse(null);
    try {
      const res = await fetch("/api/ai/test", { method: "POST" });
      const data = await res.json() as { response?: string; detail?: string };
      if (!res.ok) { setAiTestResponse(data.detail ?? "Unknown error"); setAiTestStatus("error"); }
      else { setAiTestResponse(data.response ?? ""); setAiTestStatus("done"); }
    } catch (err) { setAiTestResponse(String(err)); setAiTestStatus("error"); }
  }

  const displayedRss = showAllRss ? rssFeeds : rssFeeds.slice(0, 5);
  const grid2: React.CSSProperties = { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 };

  return (
    <>
      <div className="bar">
        <h1 style={{ fontSize: 13, fontWeight: 500, margin: 0 }}>Settings</h1>
      </div>
      <div className="scroll" style={{ flex: 1, padding: "16px" }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 20, alignItems: "flex-start" }}>
        {/* Left column */}
        <div style={{ flex: "1 1 520px", minWidth: 0 }}>
          <PlaneSection title="AI Provider">
            <div style={{ marginBottom: 16 }}>
              <label style={{ display: "block", fontSize: 13, color: "var(--ink-muted)", marginBottom: 6 }}>Mode</label>
              <div style={{ display: "inline-flex", padding: 4, borderRadius: "var(--r-pill)", background: "var(--plane-raised)" }}>
                {["standard", "ai"].map((m) => (
                  <button key={m} type="button" onClick={() => setAiMode(m)} style={{
                    height: 32, padding: "0 16px", border: 0, borderRadius: "var(--r-pill)",
                    background: aiMode === m ? "var(--glass-selected)" : "transparent",
                    color: "var(--ink)", fontWeight: 500, fontSize: 14, cursor: "pointer",
                  }}>
                    {m === "standard" ? "Standard" : "AI"}
                  </button>
                ))}
              </div>
            </div>
            <p style={{ fontSize: 13, color: "var(--ink-muted)", margin: "0 0 16px" }}>
              Add your API key to{" "}
              <code style={{ background: "var(--plane-raised)", padding: "1px 6px", borderRadius: 4 }}>backend/.env</code>
            </p>
            <div style={{ ...grid2, marginBottom: 12, opacity: aiMode === "standard" ? 0.4 : 1, pointerEvents: aiMode === "standard" ? "none" : undefined }}>
              <FieldRow label="Provider">
                <select value={aiProvider} onChange={(e) => handleProviderChange(e.target.value)} className="field">
                  <option value="gemini">Gemini</option>
                  <option value="anthropic">Anthropic</option>
                  <option value="openai">OpenAI</option>
                </select>
              </FieldRow>
              <FieldRow label="Model">
                <input type="text" value={aiModel} onChange={(e) => setAiModel(e.target.value)}
                  placeholder={PROVIDER_DEFAULTS[aiProvider] ?? "model-id"} className="field" />
              </FieldRow>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <button onClick={() => void saveAiSettings()} disabled={aiStatus === "saving"} className="btn-accent" style={{ height: 32, padding: "0 16px", fontSize: 13 }}>Save</button>
              <SaveStatus status={aiStatus} />
            </div>
            {aiProvider === "anthropic" && <p style={{ fontSize: 12, color: "var(--danger-text)", marginTop: 8 }}>Anthropic integration is a stub — add the anthropic SDK to activate.</p>}
            {aiProvider === "openai" && <p style={{ fontSize: 12, color: "var(--danger-text)", marginTop: 8 }}>OpenAI integration is a stub — add the openai SDK to activate.</p>}
            <div style={{ marginTop: 16, paddingTop: 16, borderTop: "1px solid var(--line)" }}>
              <button onClick={() => void runAiTest()} disabled={aiTestStatus === "loading"}
                className="btn-ghost" style={{ height: 32, padding: "0 14px", fontSize: 13 }}>
                {aiTestStatus === "loading" ? "Asking…" : "Test AI connection"}
              </button>
              {aiTestResponse && (
                <div style={{
                  marginTop: 10, padding: "10px 12px", borderRadius: "var(--r-plane)", fontSize: 13,
                  background: aiTestStatus === "error" ? "rgba(201,52,67,0.1)" : "var(--plane-raised)",
                  color: aiTestStatus === "error" ? "var(--danger-text)" : "var(--ink)", whiteSpace: "pre-wrap",
                }}>{aiTestResponse}</div>
              )}
            </div>
          </PlaneSection>

          <PlaneSection title="Embeddings (Semantic Search + Chat)">
            {embedHealth && embedProvider !== "none" && (
              <div style={{
                marginBottom: 12, padding: "8px 12px", borderRadius: "var(--r-plane)", fontSize: 13,
                background: embedHealth.ollama_healthy ? "rgba(127,163,168,0.1)" : "rgba(201,52,67,0.1)",
                color: embedHealth.ollama_healthy ? "#7fa3a8" : "var(--danger-text)",
              }}>
                {embedHealth.ollama_healthy
                  ? `Connected · ${embedHealth.embedded_count}/${embedHealth.total_stories} stories embedded (${embedHealth.coverage_pct}%)`
                  : embedHealth.ollama_detail}
              </div>
            )}
            <div style={{ ...grid2, marginBottom: 12 }}>
              <FieldRow label="Provider">
                <select value={embedProvider} onChange={(e) => {
                  setEmbedProvider(e.target.value);
                  if (e.target.value === "ollama") setEmbedModel("nomic-embed-text");
                  else if (e.target.value === "gemini") setEmbedModel("text-embedding-004");
                  else if (e.target.value === "openai") setEmbedModel("text-embedding-3-small");
                }} className="field">
                  <option value="none">Disabled</option>
                  <option value="ollama">Ollama (local)</option>
                  <option value="gemini">Gemini API</option>
                  <option value="openai">OpenAI API</option>
                </select>
              </FieldRow>
              <FieldRow label="Model">
                <input type="text" value={embedModel} onChange={(e) => setEmbedModel(e.target.value)}
                  disabled={embedProvider === "none"} className="field"
                  style={{ opacity: embedProvider === "none" ? 0.4 : 1 }} />
              </FieldRow>
            </div>
            {embedProvider === "ollama" && (
              <div style={{ marginBottom: 12 }}>
                <FieldRow label="Ollama base URL">
                  <input type="text" value={ollamaBaseUrl} onChange={(e) => setOllamaBaseUrl(e.target.value)} className="field" />
                </FieldRow>
                <p style={{ fontSize: 12, color: "var(--ink-muted)", marginTop: 6 }}>
                  Run <code style={{ background: "var(--plane-raised)", padding: "1px 4px", borderRadius: 3 }}>ollama pull nomic-embed-text</code> to get the model.
                </p>
              </div>
            )}
            {embedProvider !== "none" && embedHealth && embedHealth.total_stories > 0 && embedHealth.coverage_pct < 100 && (
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12, paddingTop: 12, borderTop: "1px solid var(--line)" }}>
                <span style={{ fontSize: 13, color: "var(--ink-muted)" }}>{embedHealth.embedded_count}/{embedHealth.total_stories} stories embedded</span>
                <button onClick={async () => {
                  const r = await fetch("/api/chat/backfill", { method: "POST" });
                  const d = await r.json() as { message?: string };
                  alert(d.message ?? "Backfill queued.");
                }} className="btn-ghost" style={{ height: 32, padding: "0 14px", fontSize: 13 }}>
                  Backfill missing →
                </button>
              </div>
            )}
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <button onClick={() => void saveEmbeddingSettings()} disabled={embedStatus === "saving"} className="btn-accent" style={{ height: 32, padding: "0 16px", fontSize: 13 }}>Save</button>
              <SaveStatus status={embedStatus} />
            </div>
          </PlaneSection>

          <PlaneSection title="Chat Memory">
            <p style={{ fontSize: 13, color: "var(--ink-muted)", margin: "0 0 12px" }}>
              The AI chat stores past exchanges so it can recall relevant context across sessions.
              Clearing removes all stored memory — the chat itself is unaffected.
            </p>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <button
                onClick={() => void clearChatMemory()}
                disabled={clearMemoryStatus === "loading"}
                className="btn-ghost"
                style={{ height: 32, padding: "0 14px", fontSize: 13 }}
              >
                {clearMemoryStatus === "loading" ? "Clearing…" : "Clear chat memory"}
              </button>
              {clearMemoryStatus === "done" && (
                <span style={{ fontSize: 12, color: "#7fa3a8" }}>Memory cleared</span>
              )}
              {clearMemoryStatus === "error" && (
                <span style={{ fontSize: 12, color: "var(--danger-text)" }}>Error clearing</span>
              )}
            </div>
          </PlaneSection>

          <PlaneSection title="Slack Alerts">
            <div style={{ fontSize: 13, marginBottom: 12 }}>
              <span style={{ color: "var(--ink-muted)" }}>Webhook: </span>
              {slackConfigured
                ? <span style={{ color: "#7fa3a8", fontWeight: 500 }}>Configured</span>
                : <span style={{ color: "var(--ink-muted)" }}>Set SLACK_WEBHOOK_URL in backend/.env</span>}
            </div>
            <div style={{ ...grid2, marginBottom: 12, opacity: slackConfigured ? 1 : 0.4, pointerEvents: slackConfigured ? undefined : "none" }}>
              <FieldRow label="Fire when confidence ≥">
                <select value={slackConfidence} onChange={(e) => setSlackConfidence(e.target.value)} className="field">
                  {CONFIDENCE_OPTIONS.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              </FieldRow>
              <FieldRow label="Fire when intent =">
                <select value={slackIntent} onChange={(e) => setSlackIntent(e.target.value)} className="field">
                  {INTENT_OPTIONS.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              </FieldRow>
              <FieldRow label="Daily digest time (UTC)">
                <input type="time" value={digestTime} onChange={(e) => setDigestTime(e.target.value)} className="field" />
              </FieldRow>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <button onClick={() => void saveSlackSettings()} disabled={!slackConfigured || slackSaveStatus === "saving"}
                className="btn-accent" style={{ height: 32, padding: "0 16px", fontSize: 13 }}>Save</button>
              <SaveStatus status={slackSaveStatus} />
            </div>
          </PlaneSection>
        </div>

        {/* Right column */}
        <div style={{ flex: "1 1 520px", minWidth: 0 }}>
          <PlaneSection title="RSS Feeds">
            <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
              <input type="text" placeholder="Name (e.g. Reuters)" value={newFeedName}
                onChange={(e) => setNewFeedName(e.target.value)} className="field" style={{ flex: "1 1 140px" }} />
              <input type="url" placeholder="https://example.com/rss.xml" value={newFeedUrl}
                onChange={(e) => setNewFeedUrl(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") addFeed(); }}
                className="field" style={{ flex: "2 1 240px" }} />
              <button onClick={addFeed} disabled={!newFeedName.trim() || !newFeedUrl.startsWith("http")}
                className="btn-ghost" style={{ height: 40, whiteSpace: "nowrap", flexShrink: 0 }}>
                Add
              </button>
            </div>
            <SaveStatus status={rssSaveStatus} />
            {rssFeeds.length === 0 ? (
              <p style={{ fontSize: 13, color: "var(--ink-muted)", margin: "8px 0 0" }}>No feeds configured.</p>
            ) : (
              <>
                <div style={{ borderTop: "1px solid var(--line)", marginTop: 8 }}>
                  {displayedRss.map((feed, i) => (
                    <div key={i} style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
                      <span style={{ width: 140, flexShrink: 0, fontSize: 13, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={feed.name}>{feed.name}</span>
                      <span style={{ flex: 1, fontSize: 12, color: "var(--ink-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={feed.url}>{feed.url}</span>
                      <button
                        onClick={() => void saveRssFeeds(rssFeeds.filter((_, idx) => idx !== i))}
                        style={{ flexShrink: 0, fontSize: 12, color: "var(--danger-text)", background: "none", border: "none", cursor: "pointer" }}
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
                {rssFeeds.length > 5 && (
                  <button onClick={() => setShowAllRss(!showAllRss)} style={{ marginTop: 8, fontSize: 13, color: "var(--accent-ink)", background: "none", border: "none", cursor: "pointer" }}>
                    {showAllRss ? "Show less" : `Show all ${rssFeeds.length}`}
                  </button>
                )}
              </>
            )}
          </PlaneSection>

          <PlaneSection title="Data Retention">
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ fontSize: 14 }}>Keep stories for</span>
              <input type="number" min={0} max={3650} value={pruneDays}
                onChange={(e) => setPruneDays(Number(e.target.value))}
                style={{
                  width: 64, padding: "4px 8px", textAlign: "center",
                  border: "1px solid var(--border)", borderRadius: "var(--r-field)",
                  background: "var(--plane-sunk)", color: "var(--ink)", fontSize: 14,
                }} />
              <span style={{ fontSize: 14 }}>days</span>
              <button onClick={() => void savePruneDays()} className="btn-ghost" style={{ height: 32, padding: "0 14px", fontSize: 13 }}>Save</button>
              <SaveStatus status={pruneStatus} />
            </div>
            <p style={{ fontSize: 13, color: "var(--ink-muted)", margin: "10px 0 0" }}>
              {pruneDays === 0
                ? "Stories are kept forever — pruning disabled. Recommended for OSINT use."
                : `Stories older than ${pruneDays} days are removed nightly.`}
            </p>
            {pruneDays > 0 && pruneDays < 30 && (
              <p style={{ fontSize: 12, color: "var(--danger-text)", margin: "6px 0 0" }}>
                Short retention limits intel value — consider 90+ days or disabling (set to 0) for OSINT use.
              </p>
            )}
          </PlaneSection>

          <PlaneSection title="RSS Export">
            <p style={{ fontSize: 13, color: "var(--ink-muted)", margin: "0 0 12px" }}>
              Subscribe to your Signal Watcher feed in any RSS/Atom reader. Returns the last 50 stories ordered by most recent.
            </p>
            <FieldRow label="Feed URL">
              <div style={{ display: "flex", gap: 8 }}>
                <input
                  type="text"
                  readOnly
                  value="http://localhost:8000/api/export/rss"
                  className="field"
                  style={{ flex: 1, cursor: "text" }}
                  onFocus={(e) => e.target.select()}
                />
                <button
                  className="btn-ghost"
                  style={{ height: 40, padding: "0 14px", fontSize: 13, flexShrink: 0 }}
                  onClick={() => void navigator.clipboard.writeText("http://localhost:8000/api/export/rss")}
                >
                  Copy
                </button>
              </div>
            </FieldRow>
            <p style={{ fontSize: 12, color: "var(--ink-muted)", margin: "8px 0 0" }}>
              Add <code style={{ background: "var(--plane-raised)", padding: "1px 4px", borderRadius: 3 }}>?confidence=widely_reported</code> or{" "}
              <code style={{ background: "var(--plane-raised)", padding: "1px 4px", borderRadius: 3 }}>?watchlist_id=1</code> to filter.
            </p>
          </PlaneSection>

          <PlaneSection title="Export">
            <p style={{ fontSize: 13, color: "var(--ink-muted)", margin: "0 0 16px" }}>
              Export stories as a zip of Markdown files formatted for Obsidian. Each story becomes one note with YAML frontmatter and a bulleted source list.
            </p>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <button
                onClick={() => void exportObsidian()}
                disabled={obsidianStatus === "loading"}
                className="btn-accent"
                style={{ height: 32, padding: "0 16px", fontSize: 13 }}
              >
                {obsidianStatus === "loading" ? "Building…" : "Download Obsidian vault"}
              </button>
              {obsidianStatus === "done" && <span style={{ fontSize: 12, color: "#7fa3a8" }}>Downloaded</span>}
              {obsidianStatus === "error" && <span style={{ fontSize: 12, color: "var(--danger-text)" }}>Export failed</span>}
            </div>
            <p style={{ fontSize: 12, color: "var(--ink-muted)", margin: "8px 0 0" }}>
              Defaults to stories from the last 24 hours. Add{" "}
              <code style={{ background: "var(--plane-raised)", padding: "1px 4px", borderRadius: 3 }}>?hours=168</code> or{" "}
              <code style={{ background: "var(--plane-raised)", padding: "1px 4px", borderRadius: 3 }}>?watchlist_id=1</code> for custom ranges.
            </p>
          </PlaneSection>

          <PlaneSection title="Source Profiles">
            <p style={{ fontSize: 13, color: "var(--ink-muted)", margin: "0 0 12px" }}>
              Political lean, country of origin, and outlet type for each known source. Shown as bias indicators on story cards.
            </p>
            {sourceProfiles.length === 0 ? (
              <p style={{ fontSize: 13, color: "var(--ink-muted)" }}>No profiles loaded.</p>
            ) : (
              <div style={{ borderTop: "1px solid var(--line)" }}>
                {sourceProfiles.map((p) => {
                  const draft = profileDrafts[p.source_name] ?? p;
                  const status = profileSaveStatus[p.source_name] ?? "idle";
                  return (
                    <div key={p.source_name} style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 0", borderBottom: "1px solid var(--line)", flexWrap: "wrap" }}>
                      <span style={{ width: 140, flexShrink: 0, fontSize: 13, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={p.source_name}>
                        {p.source_name}
                      </span>
                      <select
                        value={draft.lean}
                        onChange={(e) => setProfileDrafts((d) => ({ ...d, [p.source_name]: { ...draft, lean: e.target.value } }))}
                        className="field"
                        style={{ flex: "1 1 110px", minWidth: 90 }}
                      >
                        {["", "left", "centre-left", "centre", "centre-right", "right"].map((v) => (
                          <option key={v} value={v}>{v || "—"}</option>
                        ))}
                      </select>
                      <input
                        type="text"
                        maxLength={2}
                        placeholder="CC"
                        value={draft.country}
                        onChange={(e) => setProfileDrafts((d) => ({ ...d, [p.source_name]: { ...draft, country: e.target.value.toUpperCase() } }))}
                        className="field"
                        style={{ width: 48, textAlign: "center" }}
                        title="ISO 3166-1 alpha-2 country code"
                      />
                      <input
                        type="text"
                        placeholder="outlet type"
                        value={draft.outlet_type}
                        onChange={(e) => setProfileDrafts((d) => ({ ...d, [p.source_name]: { ...draft, outlet_type: e.target.value } }))}
                        className="field"
                        style={{ flex: "1 1 100px", minWidth: 80 }}
                      />
                      <button
                        onClick={() => void saveProfile(p.source_name)}
                        disabled={status === "saving"}
                        className="btn-ghost"
                        style={{ height: 32, padding: "0 12px", fontSize: 12, flexShrink: 0 }}
                      >
                        {status === "saving" ? "Saving…" : "Save"}
                      </button>
                      {status === "saved" && <span style={{ fontSize: 12, color: "#7fa3a8" }}>Saved</span>}
                      {status === "error" && <span style={{ fontSize: 12, color: "var(--danger-text)" }}>Error</span>}
                    </div>
                  );
                })}
              </div>
            )}
          </PlaneSection>
        </div>
      </div>
      </div>
    </>
  );
}
