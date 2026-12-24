"use client";
import { useEffect, useState } from "react";
import type { WatchlistEntry, WatchlistStats } from "@/lib/types";
import { api } from "@/lib/api";
import { useAI } from "@/lib/ai-context";

function parseKeywords(raw: string): string[] {
  return raw.split(",").map((s) => s.trim()).filter(Boolean);
}

function Toggle({ checked, onChange, disabled }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      disabled={disabled}
      aria-pressed={checked}
      style={{
        position: "relative", width: 44, height: 24,
        border: "1px solid var(--border)", borderRadius: "var(--r-pill)",
        background: checked ? "var(--accent)" : "var(--plane-sunk)",
        cursor: disabled ? "not-allowed" : "pointer",
        transition: "background 0.15s", flexShrink: 0,
        opacity: disabled ? 0.4 : 1, padding: 0,
      }}
    >
      <span style={{
        position: "absolute", top: 2,
        left: checked ? 22 : 2, width: 18, height: 18,
        borderRadius: "50%", background: "var(--ink)",
        transition: "left 0.15s",
      }} />
    </button>
  );
}

const plane: React.CSSProperties = {
  background: "var(--plane)",
  borderRadius: "var(--r-plane)",
  boxShadow: "0 1px 2px #00000066, 0 10px 30px -12px #00000080",
};

export default function WatchlistPage() {
  const [entries, setEntries] = useState<WatchlistEntry[]>([]);
  const [statsMap, setStatsMap] = useState<Record<number, WatchlistStats>>({});
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editingEntry, setEditingEntry] = useState<WatchlistEntry | null>(null);

  // Form state
  const [name, setName] = useState("");
  const [keywords, setKeywords] = useState("");
  const [mustInclude, setMustInclude] = useState("");
  const [exclude, setExclude] = useState("");
  const [customFeeds, setCustomFeeds] = useState("");
  const [slackChannel, setSlackChannel] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // AI generate
  const [generateDescription, setGenerateDescription] = useState("");
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const { aiEnabled } = useAI();

  useEffect(() => {
    api.watchlist.list().then(setEntries).catch(console.error);
  }, []);

  useEffect(() => {
    if (entries.length === 0) return;
    for (const entry of entries) {
      api.watchlist.stats(entry.id)
        .then((stats) => setStatsMap((prev) => ({ ...prev, [entry.id]: stats })))
        .catch(() => {});
    }
  }, [entries]);

  const selectedEntry = entries.find((e) => e.id === selectedId) ?? null;
  const selectedStats = selectedId ? statsMap[selectedId] ?? null : null;

  function openAdd() {
    setEditingEntry(null);
    setName(""); setKeywords(""); setMustInclude(""); setExclude("");
    setCustomFeeds(""); setSlackChannel(""); setFormError(null);
    setShowForm(true);
  }

  function openEdit(entry: WatchlistEntry) {
    setEditingEntry(entry);
    setName(entry.name);
    setKeywords(entry.keywords.join(", "));
    setMustInclude(entry.must_include.join(", "));
    setExclude(entry.exclude.join(", "));
    setCustomFeeds(entry.custom_feeds.join("\n"));
    setSlackChannel(entry.slack_channel ?? "");
    setFormError(null);
    setShowForm(true);
  }

  async function handleGenerate() {
    setGenerateError(null);
    setGenerating(true);
    try {
      const result = await api.watchlist.generate({ description: generateDescription });
      setName(result.name);
      setKeywords(result.keywords.join(", "));
      setMustInclude(result.must_include.join(", "));
      setExclude(result.exclude.join(", "));
      setGenerateDescription("");
    } catch (err) { setGenerateError(String(err)); }
    finally { setGenerating(false); }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const kws = parseKeywords(keywords);
    if (!name.trim() || kws.length === 0) {
      setFormError("Name and at least one keyword are required.");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: name.trim(), keywords: kws,
        must_include: parseKeywords(mustInclude),
        exclude: parseKeywords(exclude),
        custom_feeds: customFeeds.split("\n").map((s) => s.trim()).filter(Boolean),
        slack_channel: slackChannel.trim(),
      };
      if (editingEntry) {
        const updated = await api.watchlist.update(editingEntry.id, payload);
        setEntries((prev) => prev.map((e) => e.id === editingEntry.id ? updated : e));
      } else {
        const created = await api.watchlist.create(payload);
        setEntries((prev) => [...prev, created]);
      }
      setShowForm(false);
      setEditingEntry(null);
    } catch (err) { setFormError(String(err)); }
    finally { setSaving(false); }
  }

  async function handleDelete(id: number) {
    await api.watchlist.delete(id);
    setEntries((prev) => prev.filter((e) => e.id !== id));
    if (selectedId === id) setSelectedId(null);
  }

  async function handleToggle(id: number, enabled: boolean) {
    const updated = await api.watchlist.update(id, { enabled });
    setEntries((prev) => prev.map((e) => (e.id === id ? updated : e)));
  }

  const thBase: React.CSSProperties = {
    padding: "10px 16px", fontSize: 12, fontWeight: 500, color: "var(--ink-muted)",
    borderBottom: "1px solid var(--line)", textAlign: "left" as const,
    background: "var(--plane-raised)", whiteSpace: "nowrap" as const,
  };
  const tdBase: React.CSSProperties = {
    padding: "10px 16px", borderBottom: "1px solid var(--line)", verticalAlign: "middle" as const,
  };

  return (
    <div style={{ maxWidth: 1280, margin: "0 auto" }}>
      {/* Page header */}
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 20 }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 600, margin: 0 }}>
            {entries.length} topic{entries.length !== 1 ? "s" : ""} being watched
          </h1>
          <p style={{ fontSize: 14, color: "var(--ink-muted)", margin: "4px 0 0" }}>
            Track news and social signals across keyword groups
          </p>
        </div>
        <button className="btn-accent" style={{ marginLeft: "auto" }} onClick={openAdd}>
          Add topic
        </button>
      </div>

      {/* Two-column layout */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 20, alignItems: "flex-start" }}>
        {/* Table */}
        <section style={{ flex: "999 1 640px", minWidth: 0 }}>
          {entries.length === 0 ? (
            <div style={{ ...plane, padding: "40px 24px", textAlign: "center", color: "var(--ink-muted)" }}>
              No topics yet. Add one to start watching.
            </div>
          ) : (
            <div style={{ ...plane, overflow: "hidden" }}>
              <div style={{ overflowX: "auto" }}>
                <table className="feed-table">
                  <thead>
                    <tr>
                      <th style={thBase}>Topic</th>
                      <th style={{ ...thBase, width: 90, textAlign: "right" }}>Stories</th>
                      <th style={{ ...thBase, width: 90, textAlign: "right" }}>Dead kws</th>
                      <th style={{ ...thBase, width: 80, textAlign: "center" }}>Watching</th>
                    </tr>
                  </thead>
                  <tbody>
                    {entries.map((entry) => {
                      const stats = statsMap[entry.id];
                      const deadCount = stats
                        ? entry.keywords.filter((kw) => (stats.keyword_counts[kw] ?? 0) === 0).length
                        : null;
                      const isSelected = selectedId === entry.id;
                      return (
                        <tr
                          key={entry.id}
                          onClick={() => setSelectedId(isSelected ? null : entry.id)}
                          style={{
                            cursor: "pointer",
                            background: isSelected ? "var(--plane-raised)" : undefined,
                          }}
                        >
                          <td style={tdBase}>
                            <span style={{ fontSize: 14, fontWeight: isSelected ? 500 : 400 }}>
                              {entry.name}
                            </span>
                            {!entry.enabled && (
                              <span style={{
                                marginLeft: 8, fontSize: 11, color: "var(--ink-muted)",
                                background: "var(--plane-sunk)", padding: "1px 6px",
                                borderRadius: "var(--r-field)",
                              }}>
                                paused
                              </span>
                            )}
                          </td>
                          <td style={{ ...tdBase, textAlign: "right" }}>
                            {stats ? (
                              <span style={{ fontSize: 17, fontWeight: 600 }}>{stats.total_stories_7d}</span>
                            ) : (
                              <span style={{ color: "var(--ink-muted)" }}>—</span>
                            )}
                          </td>
                          <td style={{ ...tdBase, textAlign: "right", color: deadCount ? "var(--danger-text)" : "var(--ink-muted)" }}>
                            {deadCount !== null ? deadCount : "—"}
                          </td>
                          <td style={{ ...tdBase, textAlign: "center" }} onClick={(e) => e.stopPropagation()}>
                            <Toggle checked={entry.enabled} onChange={(v) => void handleToggle(entry.id, v)} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>

        {/* Aside */}
        {selectedEntry && (
          <aside style={{ flex: "1 1 380px", minWidth: 0 }}>
            <div style={{ ...plane, padding: 20 }}>
              <h2 style={{ fontSize: 16, fontWeight: 600, margin: "0 0 16px" }}>
                {selectedEntry.name}
              </h2>

              {/* Keyword bars */}
              {selectedStats && selectedEntry.keywords.length > 0 && (
                <div style={{ marginBottom: 16 }}>
                  {(() => {
                    const max = Math.max(...selectedEntry.keywords.map((kw) => selectedStats.keyword_counts[kw] ?? 0), 1);
                    return selectedEntry.keywords.map((kw) => {
                      const count = selectedStats.keyword_counts[kw] ?? 0;
                      const pct = (count / max) * 100;
                      const isDead = count === 0;
                      return (
                        <div key={kw} style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                          <span style={{
                            fontSize: 13, color: isDead ? "var(--ink-muted)" : "var(--ink)",
                            width: 100, flexShrink: 0, overflow: "hidden",
                            textOverflow: "ellipsis", whiteSpace: "nowrap",
                          }} title={kw}>{kw}</span>
                          <div style={{ flex: 1, height: 8, background: "var(--plane-sunk)", borderRadius: 4, overflow: "hidden" }}>
                            <div style={{ width: `${pct}%`, height: "100%", background: "#a5c5c9", borderRadius: 4 }} />
                          </div>
                          <span style={{ fontSize: 12, color: "var(--ink-muted)", width: 28, textAlign: "right", flexShrink: 0 }}>
                            {count}
                          </span>
                        </div>
                      );
                    });
                  })()}
                </div>
              )}

              {/* Meta */}
              <dl style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "8px 12px", fontSize: 13, margin: "0 0 16px" }}>
                {selectedEntry.must_include.length > 0 && (
                  <>
                    <dt style={{ color: "var(--ink-muted)" }}>Must include</dt>
                    <dd style={{ margin: 0 }}>{selectedEntry.must_include.join(", ")}</dd>
                  </>
                )}
                {selectedEntry.exclude.length > 0 && (
                  <>
                    <dt style={{ color: "var(--ink-muted)" }}>Exclude</dt>
                    <dd style={{ margin: 0 }}>{selectedEntry.exclude.join(", ")}</dd>
                  </>
                )}
                {selectedEntry.slack_channel && (
                  <>
                    <dt style={{ color: "var(--ink-muted)" }}>Slack</dt>
                    <dd style={{ margin: 0 }}>{selectedEntry.slack_channel}</dd>
                  </>
                )}
                {selectedEntry.custom_feeds.length > 0 && (
                  <>
                    <dt style={{ color: "var(--ink-muted)" }}>Custom feeds</dt>
                    <dd style={{ margin: 0 }}>{selectedEntry.custom_feeds.length} URL{selectedEntry.custom_feeds.length !== 1 ? "s" : ""}</dd>
                  </>
                )}
              </dl>

              {/* Actions */}
              <div style={{ display: "flex", gap: 8 }}>
                <button className="btn-ghost" style={{ height: 32, padding: "0 14px", fontSize: 13 }}
                  onClick={() => openEdit(selectedEntry)}>
                  Edit
                </button>
                <button
                  onClick={() => void handleDelete(selectedEntry.id)}
                  style={{
                    height: 32, padding: "0 14px", fontSize: 13, fontWeight: 500,
                    border: "1px solid var(--danger-fill)", borderRadius: "var(--r-pill)",
                    background: "transparent", color: "var(--danger-text)", cursor: "pointer",
                  }}
                >
                  Delete
                </button>
              </div>
            </div>
          </aside>
        )}
      </div>

      {/* Add / Edit form panel */}
      {showForm && (
        <div style={{ ...plane, marginTop: 20, padding: 24 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 16 }}>
            <h2 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>
              {editingEntry ? `Edit "${editingEntry.name}"` : "New topic"}
            </h2>
            <button
              onClick={() => setShowForm(false)}
              style={{ marginLeft: "auto", fontSize: 13, color: "var(--ink-muted)", background: "none", border: "none", cursor: "pointer" }}
            >
              Cancel
            </button>
          </div>

          {/* AI generate */}
          {aiEnabled && (
            <div style={{
              background: "var(--plane-raised)", borderRadius: "var(--r-plane)",
              padding: 16, marginBottom: 16,
            }}>
              <p style={{ fontSize: 13, color: "var(--ink-muted)", margin: "0 0 10px" }}>
                Describe it and let AI fill this in
              </p>
              {generateError && <p style={{ color: "var(--danger-text)", fontSize: 13, marginBottom: 8 }}>{generateError}</p>}
              <div style={{ display: "flex", gap: 8 }}>
                <input
                  value={generateDescription}
                  onChange={(e) => setGenerateDescription(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && generateDescription.trim()) void handleGenerate(); }}
                  placeholder="e.g. Federal Reserve interest rate decisions"
                  className="field"
                  style={{ flex: 1 }}
                />
                <button
                  type="button"
                  disabled={generating || !generateDescription.trim()}
                  onClick={() => void handleGenerate()}
                  className="btn-accent"
                  style={{ height: 40 }}
                >
                  {generating ? "Generating…" : "Generate"}
                </button>
              </div>
            </div>
          )}

          {formError && <p style={{ color: "var(--danger-text)", fontSize: 13, marginBottom: 12 }}>{formError}</p>}

          <form onSubmit={(e) => void handleSave(e)} style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <div>
              <label style={{ display: "block", fontSize: 13, color: "var(--ink-muted)", marginBottom: 6 }}>Name</label>
              <input value={name} onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Fed Rate Decision" className="field" />
            </div>
            <div>
              <label style={{ display: "block", fontSize: 13, color: "var(--ink-muted)", marginBottom: 6 }}>
                Keywords <span style={{ color: "var(--ink-muted)" }}>(comma-separated)</span>
              </label>
              <input value={keywords} onChange={(e) => setKeywords(e.target.value)}
                placeholder="federal reserve, FOMC, rate hike" className="field" />
            </div>
            <div>
              <label style={{ display: "block", fontSize: 13, color: "var(--ink-muted)", marginBottom: 6 }}>Must include</label>
              <input value={mustInclude} onChange={(e) => setMustInclude(e.target.value)}
                placeholder="" className="field" />
            </div>
            <div>
              <label style={{ display: "block", fontSize: 13, color: "var(--ink-muted)", marginBottom: 6 }}>Exclude</label>
              <input value={exclude} onChange={(e) => setExclude(e.target.value)}
                placeholder="" className="field" />
            </div>
            <div style={{ gridColumn: "1 / -1" }}>
              <label style={{ display: "block", fontSize: 13, color: "var(--ink-muted)", marginBottom: 6 }}>
                Custom RSS feeds <span style={{ color: "var(--ink-muted)" }}>(one URL per line)</span>
              </label>
              <textarea
                value={customFeeds}
                onChange={(e) => setCustomFeeds(e.target.value)}
                placeholder="https://example.com/feed.xml"
                rows={3}
                style={{
                  width: "100%", boxSizing: "border-box", padding: "8px 12px",
                  border: "1px solid var(--border)", borderRadius: "var(--r-field)",
                  background: "var(--plane-sunk)", color: "var(--ink)", fontSize: 14,
                  resize: "vertical",
                }}
              />
            </div>
            <div>
              <label style={{ display: "block", fontSize: 13, color: "var(--ink-muted)", marginBottom: 6 }}>Slack channel</label>
              <input value={slackChannel} onChange={(e) => setSlackChannel(e.target.value)}
                placeholder="#signal-topic" className="field" />
            </div>
            <div style={{ gridColumn: "1 / -1", display: "flex", gap: 8, marginTop: 4 }}>
              <button type="submit" disabled={saving} className="btn-accent">
                {saving ? "Saving…" : "Save"}
              </button>
              <button type="button" className="btn-ghost" onClick={() => setShowForm(false)}>
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
