"use client";
import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";

interface AdminStats {
  total_stories: number;
  total_sources: number;
  total_watchlist: number;
  db_size_bytes: number;
  queue_depth: number;
}

interface CollectorStatus {
  source_id: string;
  source_name: string;
  enabled: boolean;
  running: boolean;
  items_total: number;
  last_success_at: string | null;
  last_error: string | null;
}

interface ApiKeyStatus {
  gemini_configured: boolean;
  anthropic_configured: boolean;
  openai_configured: boolean;
  slack_webhook_configured: boolean;
  sec_contact_email_configured: boolean;
}

const plane: React.CSSProperties = {
  background: "var(--plane)",
  borderRadius: "var(--r-plane)",
  boxShadow: "0 1px 2px #00000066, 0 10px 30px -12px #00000080",
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function timeAgo(iso: string | null): string {
  if (!iso) return "never";
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export default function AdminPage() {
  const router = useRouter();
  const [authed, setAuthed] = useState(false);
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState(false);
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [collectors, setCollectors] = useState<CollectorStatus[]>([]);
  const [apiKeys, setApiKeys] = useState<ApiKeyStatus | null>(null);
  const [slackUrl, setSlackUrl] = useState("");
  const [slackSaved, setSlackSaved] = useState(false);
  const [clearLabelsBusy, setClearLabelsBusy] = useState(false);
  const [wipeBusy, setWipeBusy] = useState(false);
  const [wipeConfirm, setWipeConfirm] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const loadData = useCallback(() => {
    const headers = { "X-Admin-Password": password };
    Promise.all([
      fetch("/api/admin/stats", { headers }).then((r) => r.json()),
      fetch("/api/admin/collectors", { headers }).then((r) => r.json()),
      fetch("/api/settings/ai-status").then((r) => r.json()),
    ]).then(([s, c, k]) => {
      setStats(s as AdminStats);
      setCollectors((c as CollectorStatus[]).sort((a, b) => a.source_name.localeCompare(b.source_name)));
      setApiKeys(k as ApiKeyStatus);
    }).catch(() => {});
  }, [password]);

  async function signIn(e: React.FormEvent) {
    e.preventDefault();
    const r = await fetch("/api/admin/stats", { headers: { "X-Admin-Password": password } });
    if (r.ok) {
      setAuthed(true);
      setAuthError(false);
    } else {
      setAuthError(true);
    }
  }

  useEffect(() => {
    if (!authed) return;
    loadData();
    const id = setInterval(loadData, 10_000);
    return () => clearInterval(id);
  }, [authed, loadData]);

  async function restartCollector(id: string) {
    await fetch(`/api/admin/collectors/${id}/restart`, {
      method: "POST",
      headers: { "X-Admin-Password": password },
    });
    loadData();
  }

  async function clearAiLabels() {
    if (!confirm("Clear all AI-assigned confidence and intent labels? They will be re-generated on next collection.")) return;
    setClearLabelsBusy(true);
    await fetch("/api/admin/clear-labels", { method: "POST", headers: { "X-Admin-Password": password } });
    setClearLabelsBusy(false);
    setActionMsg("AI labels cleared.");
    setTimeout(() => setActionMsg(null), 3000);
  }

  async function wipeDatabase() {
    setWipeBusy(true);
    await fetch("/api/admin/wipe", { method: "POST", headers: { "X-Admin-Password": password } });
    setWipeBusy(false);
    setWipeConfirm(false);
    setActionMsg("Database wiped. Reloading…");
    setTimeout(() => router.refresh(), 1500);
  }

  async function saveSlack() {
    await fetch("/api/admin/slack-webhook", {
      method: "POST",
      headers: { "X-Admin-Password": password, "Content-Type": "application/json" },
      body: JSON.stringify({ url: slackUrl }),
    });
    setSlackSaved(true);
    setTimeout(() => setSlackSaved(false), 2000);
    loadData();
  }

  const StatCard = ({ label, value }: { label: string; value: string | number }) => (
    <div style={{ ...plane, padding: "16px 20px" }}>
      <div style={{ fontSize: 32, fontWeight: 700, lineHeight: 1, margin: "0 0 4px" }}>{value}</div>
      <div style={{ fontSize: 12, color: "var(--ink-muted)", fontWeight: 500, textTransform: "uppercase" as const, letterSpacing: "0.06em" }}>{label}</div>
    </div>
  );

  if (!authed) {
    return (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "calc(100vh - 120px)" }}>
        <div className="glass" style={{ padding: 40, borderRadius: "var(--r-panel)", width: 360, maxWidth: "90vw" }}>
          <h1 style={{ fontSize: 20, fontWeight: 600, margin: "0 0 24px", textAlign: "center" as const }}>Admin</h1>
          <form onSubmit={(e) => void signIn(e)}>
            <label style={{ display: "block", fontSize: 13, color: "var(--ink-muted)", marginBottom: 6 }}>Password</label>
            <input
              type="password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="field"
              style={{ marginBottom: 8 }}
              placeholder="admin password"
            />
            {authError && (
              <p style={{ fontSize: 12, color: "var(--danger-text)", margin: "0 0 10px" }}>Incorrect password.</p>
            )}
            <button type="submit" className="btn-accent" style={{ width: "100%", height: 40 }}>
              Sign in
            </button>
          </form>
          <p style={{ marginTop: 16, fontSize: 12, color: "var(--ink-muted)", textAlign: "center" as const }}>
            Set ADMIN_PASSWORD in backend/.env
          </p>
        </div>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 1280, margin: "0 auto" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 24 }}>
        <h1 style={{ fontSize: 22, fontWeight: 600, margin: 0 }}>Admin</h1>
        <span style={{ fontSize: 13, color: "var(--ink-muted)" }}>·</span>
        <button onClick={() => { setAuthed(false); setPassword(""); }} style={{ fontSize: 13, color: "var(--accent-ink)", background: "none", border: "none", cursor: "pointer" }}>
          Sign out
        </button>
      </div>

      {actionMsg && (
        <div style={{ ...plane, padding: "12px 16px", marginBottom: 20, fontSize: 14, color: "var(--ink)" }}>
          {actionMsg}
        </div>
      )}

      {/* Stats grid */}
      {stats && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12, marginBottom: 24 }}>
          <StatCard label="Stories" value={stats.total_stories.toLocaleString()} />
          <StatCard label="Sources collected" value={stats.total_sources.toLocaleString()} />
          <StatCard label="Watchlist topics" value={stats.total_watchlist} />
          <StatCard label="DB size" value={formatBytes(stats.db_size_bytes)} />
          <StatCard label="Queue depth" value={stats.queue_depth} />
        </div>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", gap: 20, alignItems: "flex-start" }}>
        {/* Left column */}
        <div style={{ flex: "1 1 520px", minWidth: 0 }}>
          {/* Slack webhook */}
          <div style={{ ...plane, padding: 20, marginBottom: 20 }}>
            <h2 style={{ fontSize: 13, fontWeight: 600, color: "var(--ink-muted)", textTransform: "uppercase" as const, letterSpacing: "0.08em", margin: "0 0 16px" }}>
              Slack Webhook
            </h2>
            {apiKeys?.slack_webhook_configured && (
              <div style={{ marginBottom: 12, fontSize: 13 }}>
                <span style={{ color: "#7fa3a8", fontWeight: 500 }}>Webhook configured</span>
                <span style={{ color: "var(--ink-muted)" }}> · update or clear to change</span>
              </div>
            )}
            <div style={{ display: "flex", gap: 8 }}>
              <input
                type="url"
                value={slackUrl}
                onChange={(e) => setSlackUrl(e.target.value)}
                placeholder="https://hooks.slack.com/services/…"
                className="field"
                style={{ flex: 1 }}
              />
              <button
                onClick={() => void saveSlack()}
                disabled={!slackUrl.startsWith("http")}
                className="btn-accent"
                style={{ height: 40, whiteSpace: "nowrap" }}
              >
                {slackSaved ? "Saved!" : "Save"}
              </button>
            </div>
            <p style={{ fontSize: 12, color: "var(--ink-muted)", margin: "8px 0 0" }}>
              Stored in backend/.env — never persisted to the database or exposed to the browser.
            </p>
          </div>

          {/* API key status */}
          {apiKeys && (
            <div style={{ ...plane, padding: 20, marginBottom: 20 }}>
              <h2 style={{ fontSize: 13, fontWeight: 600, color: "var(--ink-muted)", textTransform: "uppercase" as const, letterSpacing: "0.08em", margin: "0 0 16px" }}>
                API Keys
              </h2>
              <table style={{ width: "100%", borderCollapse: "separate" as const, borderSpacing: 0 }}>
                <tbody>
                  {([
                    ["Gemini", apiKeys.gemini_configured],
                    ["Anthropic", apiKeys.anthropic_configured],
                    ["OpenAI", apiKeys.openai_configured],
                    ["Slack webhook", apiKeys.slack_webhook_configured],
                    ["SEC contact email", apiKeys.sec_contact_email_configured],
                  ] as [string, boolean][]).map(([name, configured]) => (
                    <tr key={name}>
                      <td style={{ padding: "8px 0", borderBottom: "1px solid var(--line)", fontSize: 14 }}>{name}</td>
                      <td style={{ padding: "8px 0", borderBottom: "1px solid var(--line)", fontSize: 13, textAlign: "right" as const, color: configured ? "#7fa3a8" : "var(--ink-muted)" }}>
                        {configured ? "Configured" : "Not set"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p style={{ fontSize: 12, color: "var(--ink-muted)", margin: "10px 0 0" }}>
                Keys are stored in backend/.env and never sent to the browser.
              </p>
            </div>
          )}
        </div>

        {/* Right column */}
        <div style={{ flex: "1 1 520px", minWidth: 0 }}>
          {/* Collectors grid */}
          <div style={{ ...plane, padding: 20, marginBottom: 20 }}>
            <h2 style={{ fontSize: 13, fontWeight: 600, color: "var(--ink-muted)", textTransform: "uppercase" as const, letterSpacing: "0.08em", margin: "0 0 16px" }}>
              Collectors
            </h2>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              {collectors.map((c) => (
                <div key={c.source_id} style={{
                  padding: 12, borderRadius: "var(--r-plane)", border: "1px solid var(--line)",
                  background: c.running ? "rgba(47,105,228,0.06)" : "var(--plane-sunk)",
                }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 4 }}>
                    <span style={{ fontSize: 13, fontWeight: 500 }}>{c.source_name}</span>
                    <span style={{
                      fontSize: 11, fontWeight: 600, padding: "1px 6px", borderRadius: "var(--r-pill)",
                      background: !c.enabled ? "var(--plane-raised)" : c.running ? "rgba(47,105,228,0.2)" : "rgba(201,52,67,0.15)",
                      color: !c.enabled ? "var(--ink-muted)" : c.running ? "var(--accent-ink)" : "var(--danger-text)",
                    }}>
                      {!c.enabled ? "Off" : c.running ? "Running" : "Stopped"}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: "var(--ink-muted)", marginBottom: 8 }}>
                    {c.items_total.toLocaleString()} items · {timeAgo(c.last_success_at)}
                  </div>
                  {c.last_error && (
                    <div style={{ fontSize: 11, color: "var(--danger-text)", marginBottom: 6, lineHeight: 1.4 }}>
                      {c.last_error}
                    </div>
                  )}
                  <button
                    onClick={() => void restartCollector(c.source_id)}
                    disabled={!c.enabled}
                    style={{
                      fontSize: 11, padding: "2px 8px", border: "1px solid var(--border)", borderRadius: "var(--r-pill)",
                      background: "none", color: "var(--ink-muted)", cursor: c.enabled ? "pointer" : "not-allowed", opacity: c.enabled ? 1 : 0.4,
                    }}
                  >
                    Restart
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Danger zone */}
          <div style={{ ...plane, padding: 20, border: "1px solid rgba(201,52,67,0.3)" }}>
            <h2 style={{ fontSize: 13, fontWeight: 600, color: "var(--danger-text)", textTransform: "uppercase" as const, letterSpacing: "0.08em", margin: "0 0 16px" }}>
              Danger Zone
            </h2>
            <div style={{ display: "flex", flexDirection: "column" as const, gap: 12 }}>
              <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 14, fontWeight: 500, marginBottom: 2 }}>Clear AI labels</div>
                  <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                    Remove all Gemini-assigned confidence and intent labels. They are re-generated on next collection run.
                  </div>
                </div>
                <button
                  onClick={() => void clearAiLabels()}
                  disabled={clearLabelsBusy}
                  style={{
                    flexShrink: 0, height: 32, padding: "0 14px", fontSize: 13,
                    border: "1px solid var(--danger-fill)", borderRadius: "var(--r-pill)",
                    background: "none", color: "var(--danger-text)", cursor: "pointer",
                  }}
                >
                  {clearLabelsBusy ? "Clearing…" : "Clear labels"}
                </button>
              </div>
              <div style={{ height: 1, background: "var(--line)" }} />
              <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 14, fontWeight: 500, marginBottom: 2 }}>Wipe everything</div>
                  <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                    Delete all stories, sources, and clusters. Watchlist and settings are preserved.
                    Cannot be undone.
                  </div>
                </div>
                {!wipeConfirm ? (
                  <button
                    onClick={() => setWipeConfirm(true)}
                    style={{
                      flexShrink: 0, height: 32, padding: "0 14px", fontSize: 13,
                      border: "1px solid var(--danger-fill)", borderRadius: "var(--r-pill)",
                      background: "rgba(201,52,67,0.12)", color: "var(--danger-text)", cursor: "pointer",
                    }}
                  >
                    Wipe data
                  </button>
                ) : (
                  <div style={{ flexShrink: 0, display: "flex", gap: 6 }}>
                    <button onClick={() => setWipeConfirm(false)} className="btn-ghost" style={{ height: 32, padding: "0 12px", fontSize: 13 }}>
                      Cancel
                    </button>
                    <button
                      onClick={() => void wipeDatabase()}
                      disabled={wipeBusy}
                      style={{
                        height: 32, padding: "0 14px", fontSize: 13, border: "none",
                        borderRadius: "var(--r-pill)", background: "var(--danger-fill)", color: "#fff", cursor: "pointer",
                      }}
                    >
                      {wipeBusy ? "Wiping…" : "Yes, wipe"}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
