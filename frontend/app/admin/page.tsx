"use client";
import { useCallback, useEffect, useState } from "react";

interface AdminStatus {
  schema_version: number;
  story_count: number;
  item_count: number;
  items_last_24h: number;
  db_size_bytes: number;
  uptime_seconds: number;
  collector_states: Record<string, "running" | "stopped">;
}

interface SourceHealth {
  source_id: string;
  source_name: string;
  enabled: boolean;
}

type Webhooks = Record<string, string>;

const ALERT_TYPES = ["breaking", "digest", "cold_story", "trend", "silence"] as const;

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

function formatUptime(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `${h}h ${m}m`;
}

export default function AdminPage() {
  const [token, setToken] = useState("");
  const [authed, setAuthed] = useState(false);
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const [status, setStatus] = useState<AdminStatus | null>(null);
  const [sources, setSources] = useState<SourceHealth[]>([]);
  const [webhooks, setWebhooks] = useState<Webhooks>({});
  const [webhookDraft, setWebhookDraft] = useState<Webhooks>({});
  const [webhookSaved, setWebhookSaved] = useState<Record<string, boolean>>({});

  const [clearBusy, setClearBusy] = useState(false);
  const [wipeBusy, setWipeBusy] = useState(false);
  const [wipeConfirm, setWipeConfirm] = useState(false);
  const [pauseBusy, setPauseBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  function adminHeaders() {
    return { "x-admin-token": token, "Content-Type": "application/json" };
  }

  const loadData = useCallback(async (tok: string) => {
    const h = { "x-admin-token": tok };
    const [st, src, wh] = await Promise.all([
      fetch("/api/admin/status", { headers: h }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/sources", { headers: h }).then((r) => (r.ok ? r.json() : [])),
      fetch("/api/admin/webhooks", { headers: h }).then((r) => (r.ok ? r.json() : {})),
    ]);
    if (st) setStatus(st as AdminStatus);
    if (Array.isArray(src)) setSources(src as SourceHealth[]);
    if (wh) {
      setWebhooks(wh as Webhooks);
      setWebhookDraft(wh as Webhooks);
    }
  }, []);

  async function signIn(e: React.FormEvent) {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      const r = await fetch("/api/admin/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (!r.ok) {
        const d = await r.json() as { detail?: string };
        setAuthError(d.detail ?? "Incorrect password");
        return;
      }
      setToken(password); // token = password (sent as x-admin-token)
      setAuthed(true);
      await loadData(password);
    } catch {
      setAuthError("Could not reach backend.");
    } finally {
      setAuthBusy(false);
    }
  }

  useEffect(() => {
    if (!authed) return;
    const id = setInterval(() => void loadData(token), 10_000);
    return () => clearInterval(id);
  }, [authed, token, loadData]);

  async function saveWebhook(type: string) {
    const url = webhookDraft[type] ?? "";
    await fetch(`/api/admin/webhooks/${type}`, {
      method: "PUT",
      headers: adminHeaders(),
      body: JSON.stringify({ url }),
    });
    setWebhooks((prev) => ({ ...prev, [type]: url }));
    setWebhookSaved((prev) => ({ ...prev, [type]: true }));
    setTimeout(() => setWebhookSaved((prev) => ({ ...prev, [type]: false })), 2000);
  }

  async function testWebhook(type: string) {
    const r = await fetch(`/api/admin/webhooks/test/${type}`, {
      method: "POST",
      headers: adminHeaders(),
    });
    const d = await r.json() as { detail?: string };
    setActionMsg(r.ok ? `Test sent for ${type}.` : (d.detail ?? "Test failed."));
    setTimeout(() => setActionMsg(null), 3000);
  }

  async function clearLabels() {
    if (!confirm("Clear all AI labels? They will be re-generated on next collection.")) return;
    setClearBusy(true);
    await fetch("/api/admin/classifier/clear-all", { method: "POST", headers: adminHeaders() });
    setClearBusy(false);
    setActionMsg("AI labels cleared.");
    setTimeout(() => setActionMsg(null), 3000);
  }

  async function wipeDatabase() {
    setWipeBusy(true);
    const r = await fetch("/api/admin/wipe", {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({ confirm: "DELETE" }),
    });
    setWipeBusy(false);
    setWipeConfirm(false);
    if (r.ok) {
      setActionMsg("Database wiped.");
      await loadData(token);
    } else {
      const d = await r.json() as { detail?: string };
      setActionMsg(`Wipe failed: ${d.detail ?? "unknown error"}`);
    }
    setTimeout(() => setActionMsg(null), 4000);
  }

  async function pauseAll() {
    setPauseBusy(true);
    await fetch("/api/admin/collectors/pause", { method: "POST", headers: adminHeaders() });
    setPauseBusy(false);
    setActionMsg("All collectors paused.");
    await loadData(token);
    setTimeout(() => setActionMsg(null), 3000);
  }

  async function resumeAll() {
    setPauseBusy(true);
    await fetch("/api/admin/collectors/resume", { method: "POST", headers: adminHeaders() });
    setPauseBusy(false);
    setActionMsg("Collectors resumed.");
    await loadData(token);
    setTimeout(() => setActionMsg(null), 3000);
  }

  const StatCard = ({ label, value }: { label: string; value: string | number }) => (
    <div style={{ ...plane, padding: "16px 20px" }}>
      <div style={{ fontSize: 32, fontWeight: 700, lineHeight: 1, margin: "0 0 4px" }}>{value}</div>
      <div style={{ fontSize: 12, color: "var(--ink-muted)", fontWeight: 500, textTransform: "uppercase" as const, letterSpacing: "0.06em" }}>{label}</div>
    </div>
  );

  if (!authed) {
    return (
      <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <div style={{ padding: 40, borderRadius: "var(--r-panel)", width: 360, maxWidth: "90vw", border: "1px solid var(--border)", background: "var(--plane)" }}>
          <h1 style={{ fontSize: 20, fontWeight: 600, margin: "0 0 24px", textAlign: "center" as const }}>Admin</h1>
          <form onSubmit={(e) => void signIn(e)}>
            <label style={{ display: "block", fontSize: 13, color: "var(--ink-muted)", marginBottom: 6 }}>
              Password
            </label>
            <input
              type="password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="field"
              style={{ marginBottom: 8 }}
              placeholder="ADMIN_PASSWORD from .env"
            />
            {authError && (
              <p style={{ fontSize: 12, color: "var(--danger-text)", margin: "0 0 10px" }}>{authError}</p>
            )}
            <button
              type="submit"
              disabled={authBusy || !password}
              className="btn-accent"
              style={{ width: "100%", height: 40 }}
            >
              {authBusy ? "Signing in…" : "Sign in"}
            </button>
          </form>
          <p style={{ marginTop: 16, fontSize: 12, color: "var(--ink-muted)", textAlign: "center" as const }}>
            Set <code style={{ background: "var(--plane-raised)", padding: "1px 4px", borderRadius: 3 }}>ADMIN_PASSWORD</code> in backend/.env
          </p>
        </div>
      </div>
    );
  }

  const allRunning = status ? Object.values(status.collector_states).every((s) => s === "running") : false;
  const anyRunning = status ? Object.values(status.collector_states).some((s) => s === "running") : false;

  return (
    <>
      <div className="bar">
        <h1 style={{ fontSize: 13, fontWeight: 500, margin: 0 }}>Admin</h1>
        <button onClick={() => { setAuthed(false); setToken(""); setPassword(""); }} className="b g">Sign out</button>
        {status && (
          <span className="sp m s">schema v{status.schema_version} · up {formatUptime(status.uptime_seconds)}</span>
        )}
      </div>
      <div className="scroll" style={{ flex: 1, padding: "16px" }}>

      {actionMsg && (
        <div style={{ ...plane, padding: "12px 16px", marginBottom: 20, fontSize: 14 }}>
          {actionMsg}
        </div>
      )}

      {/* Stats grid */}
      {status && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 12, marginBottom: 24 }}>
          <StatCard label="Stories" value={status.story_count.toLocaleString()} />
          <StatCard label="Items total" value={status.item_count.toLocaleString()} />
          <StatCard label="Items (24h)" value={status.items_last_24h.toLocaleString()} />
          <StatCard label="DB size" value={formatBytes(status.db_size_bytes)} />
          <StatCard label="Uptime" value={formatUptime(status.uptime_seconds)} />
        </div>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", gap: 20, alignItems: "flex-start" }}>
        {/* Left column */}
        <div style={{ flex: "1 1 500px", minWidth: 0 }}>
          {/* Webhooks */}
          <div style={{ ...plane, padding: 20, marginBottom: 20 }}>
            <h2 style={{ fontSize: 13, fontWeight: 600, color: "var(--ink-muted)", textTransform: "uppercase" as const, letterSpacing: "0.08em", margin: "0 0 16px" }}>
              Slack Webhooks
            </h2>
            {ALERT_TYPES.map((type) => (
              <div key={type} style={{ marginBottom: 12 }}>
                <label style={{ display: "block", fontSize: 12, color: "var(--ink-muted)", marginBottom: 4, textTransform: "capitalize" as const }}>
                  {type.replace("_", " ")}
                </label>
                <div style={{ display: "flex", gap: 6 }}>
                  <input
                    type="url"
                    value={webhookDraft[type] ?? ""}
                    onChange={(e) => setWebhookDraft((prev) => ({ ...prev, [type]: e.target.value }))}
                    placeholder="https://hooks.slack.com/services/…"
                    className="field"
                    style={{ flex: 1, fontSize: 12 }}
                  />
                  <button
                    onClick={() => void saveWebhook(type)}
                    className="btn-ghost"
                    style={{ height: 40, padding: "0 12px", fontSize: 12, flexShrink: 0 }}
                  >
                    {webhookSaved[type] ? "Saved!" : "Save"}
                  </button>
                  {webhooks[type] && (
                    <button
                      onClick={() => void testWebhook(type)}
                      style={{ height: 40, padding: "0 10px", fontSize: 12, flexShrink: 0, border: "1px solid var(--border)", borderRadius: "var(--r-pill)", background: "none", color: "var(--ink-muted)", cursor: "pointer" }}
                    >
                      Test
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Right column */}
        <div style={{ flex: "1 1 500px", minWidth: 0 }}>
          {/* Collectors */}
          {status && (
            <div style={{ ...plane, padding: 20, marginBottom: 20 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
                <h2 style={{ fontSize: 13, fontWeight: 600, color: "var(--ink-muted)", textTransform: "uppercase" as const, letterSpacing: "0.08em", margin: 0 }}>
                  Collectors
                </h2>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    onClick={() => void pauseAll()}
                    disabled={pauseBusy || !anyRunning}
                    className="btn-ghost"
                    style={{ height: 30, padding: "0 12px", fontSize: 12 }}
                  >
                    Pause all
                  </button>
                  <button
                    onClick={() => void resumeAll()}
                    disabled={pauseBusy || allRunning}
                    className="btn-ghost"
                    style={{ height: 30, padding: "0 12px", fontSize: 12 }}
                  >
                    Resume all
                  </button>
                </div>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                {sources.map((src) => {
                  const state = status.collector_states[src.source_id] ?? "stopped";
                  const running = state === "running";
                  return (
                    <div key={src.source_id} style={{
                      padding: "10px 12px", borderRadius: "var(--r-plane)",
                      border: "1px solid var(--line)",
                      background: running ? "rgba(47,105,228,0.06)" : "var(--plane-sunk)",
                    }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <span style={{ fontSize: 13, fontWeight: 500 }}>{src.source_name}</span>
                        <span style={{
                          fontSize: 10, fontWeight: 700, padding: "1px 6px", borderRadius: "var(--r-pill)",
                          background: !src.enabled ? "transparent" : running ? "rgba(47,105,228,0.2)" : "rgba(201,52,67,0.15)",
                          color: !src.enabled ? "var(--ink-muted)" : running ? "var(--accent-ink)" : "var(--danger-text)",
                          border: `1px solid ${!src.enabled ? "var(--line)" : running ? "rgba(47,105,228,0.3)" : "rgba(201,52,67,0.3)"}`,
                        }}>
                          {!src.enabled ? "Disabled" : running ? "Running" : "Stopped"}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Danger zone */}
          <div style={{ ...plane, padding: 20, border: "1px solid rgba(201,52,67,0.3)" }}>
            <h2 style={{ fontSize: 13, fontWeight: 600, color: "var(--danger-text)", textTransform: "uppercase" as const, letterSpacing: "0.08em", margin: "0 0 16px" }}>
              Danger Zone
            </h2>
            <div style={{ display: "flex", flexDirection: "column" as const, gap: 14 }}>
              <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 14, fontWeight: 500, marginBottom: 2 }}>Clear AI labels</div>
                  <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                    Remove all Gemini-assigned confidence and intent labels. Re-generated on next collection.
                  </div>
                </div>
                <button
                  onClick={() => void clearLabels()}
                  disabled={clearBusy}
                  style={{
                    flexShrink: 0, height: 32, padding: "0 14px", fontSize: 13,
                    border: "1px solid var(--danger-fill)", borderRadius: "var(--r-pill)",
                    background: "none", color: "var(--danger-text)", cursor: "pointer",
                  }}
                >
                  {clearBusy ? "Clearing…" : "Clear labels"}
                </button>
              </div>
              <div style={{ height: 1, background: "var(--line)" }} />
              <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 14, fontWeight: 500, marginBottom: 2 }}>Wipe everything</div>
                  <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                    Delete all stories, items, and clusters. Watchlist and settings are preserved. Cannot be undone.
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
    </>
  );
}
