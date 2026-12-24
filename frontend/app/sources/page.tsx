"use client";
import { useEffect, useState } from "react";
import type { SourceHealth } from "@/lib/types";
import { api } from "@/lib/api";

function timeAgo(iso: string | null): string {
  if (!iso) return "never";
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function statusText(s: SourceHealth): { text: string; color: string } {
  if (!s.enabled) return { text: "Off", color: "var(--ink-muted)" };
  const hasRecentError =
    s.last_error &&
    (!s.last_success_at || new Date(s.last_error_at ?? 0) > new Date(s.last_success_at));
  if (hasRecentError) return { text: "Needs attention", color: "var(--danger-text)" };
  if (!s.last_success_at) return { text: "Not seen yet", color: "var(--ink-muted)" };
  const minsAgo = (Date.now() - new Date(s.last_success_at).getTime()) / 60_000;
  const threshold = s.poll_interval ? (s.poll_interval / 60) * 2.5 : 10;
  return minsAgo <= threshold
    ? { text: "Active", color: "var(--ink)" }
    : { text: "Stale", color: "var(--ink-muted)" };
}

function ToggleSwitch({ checked, onChange, disabled }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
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
        position: "absolute", top: 2, left: checked ? 22 : 2,
        width: 18, height: 18, borderRadius: "50%", background: "var(--ink)",
        transition: "left 0.15s",
      }} />
    </button>
  );
}

type SaveState = "idle" | "saving" | "saved" | "error";
const STREAM_SOURCES = new Set(["bluesky"]);

export default function SourcesPage() {
  const [sources, setSources] = useState<SourceHealth[]>([]);
  const [lastRefreshed, setLastRefreshed] = useState<Date | null>(null);
  const [saveState, setSaveState] = useState<Record<string, SaveState>>({});

  function load() {
    api.sources.list().then((data) => {
      setSources(data);
      setLastRefreshed(new Date());
    });
  }

  useEffect(() => {
    load();
    const id = setInterval(load, 30_000);
    return () => clearInterval(id);
  }, []);

  async function toggleSource(id: string, enabled: boolean) {
    setSaveState((p) => ({ ...p, [id]: "saving" }));
    try {
      await api.sources.update(id, { enabled });
      setSources((prev) => prev.map((s) => s.source_id === id ? { ...s, enabled } : s));
      setSaveState((p) => ({ ...p, [id]: "saved" }));
      setTimeout(() => setSaveState((p) => ({ ...p, [id]: "idle" })), 2000);
    } catch {
      setSaveState((p) => ({ ...p, [id]: "error" }));
    }
  }

  async function updatePollInterval(id: string, poll_interval: number) {
    if (poll_interval < 60) return;
    setSaveState((p) => ({ ...p, [id]: "saving" }));
    try {
      await api.sources.update(id, { poll_interval });
      setSources((prev) => prev.map((s) => s.source_id === id ? { ...s, poll_interval } : s));
      setSaveState((p) => ({ ...p, [id]: "saved" }));
      setTimeout(() => setSaveState((p) => ({ ...p, [id]: "idle" })), 2000);
    } catch {
      setSaveState((p) => ({ ...p, [id]: "error" }));
    }
  }

  const enabledCount = sources.filter((s) => s.enabled).length;

  const plane: React.CSSProperties = {
    background: "var(--plane)",
    borderRadius: "var(--r-plane)",
    boxShadow: "0 1px 2px #00000066, 0 10px 30px -12px #00000080",
  };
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
      <div style={{ marginBottom: 20 }}>
        <h1 style={{ fontSize: 22, fontWeight: 600, margin: 0 }}>
          {enabledCount} of {sources.length} sources are on
        </h1>
        {lastRefreshed && (
          <p style={{ fontSize: 13, color: "var(--ink-muted)", margin: "4px 0 0" }}>
            {lastRefreshed.toLocaleString()} · auto-updates every 30 s
          </p>
        )}
      </div>

      {sources.length === 0 && (
        <p style={{ color: "var(--ink-muted)" }}>No sources found. Is the backend running?</p>
      )}

      {sources.length > 0 && (
        <div style={{ ...plane, overflow: "hidden" }}>
          <div style={{ overflowX: "auto" }}>
            <table className="feed-table">
              <thead>
                <tr>
                  <th style={thBase}>Source</th>
                  <th style={thBase}>Status</th>
                  <th style={{ ...thBase, width: 140 }}>Checks every</th>
                  <th style={{ ...thBase, width: 90, textAlign: "right" }}>Collected</th>
                  <th style={{ ...thBase, width: 100, textAlign: "right" }}>Last item</th>
                  <th style={{ ...thBase, width: 60, textAlign: "center" }}>On</th>
                </tr>
              </thead>
              <tbody>
                {sources.map((s) => {
                  const st = statusText(s);
                  const isStream = STREAM_SOURCES.has(s.source_id);
                  const mins = s.poll_interval ? Math.round(s.poll_interval / 60) : null;
                  const ss = saveState[s.source_id] ?? "idle";
                  return (
                    <tr key={s.source_id}>
                      <td style={tdBase}>
                        <span style={{ fontSize: 14, fontWeight: 500 }}>{s.source_name}</span>
                        {s.last_error && (
                          <p style={{ fontSize: 12, color: "var(--danger-text)", margin: "2px 0 0" }}>
                            {s.last_error}
                          </p>
                        )}
                      </td>
                      <td style={{ ...tdBase, color: st.color, fontSize: 13 }}>{st.text}</td>
                      <td style={tdBase}>
                        {isStream ? (
                          <span style={{ fontSize: 13, color: "var(--ink-muted)" }}>Live</span>
                        ) : (
                          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            <input
                              type="number"
                              min={1}
                              defaultValue={mins ?? 5}
                              onBlur={(e) => void updatePollInterval(s.source_id, Number(e.target.value) * 60)}
                              style={{
                                width: 48, padding: "2px 6px", textAlign: "center",
                                border: "1px solid var(--border)", borderRadius: "var(--r-field)",
                                background: "var(--plane-sunk)", color: "var(--ink)", fontSize: 13,
                              }}
                            />
                            <span style={{ fontSize: 13, color: "var(--ink-muted)" }}>min</span>
                          </div>
                        )}
                      </td>
                      <td style={{ ...tdBase, textAlign: "right" }}>
                        <span style={{ fontSize: 17, fontWeight: 600 }}>{s.items_total.toLocaleString()}</span>
                        {ss !== "idle" && (
                          <span style={{ marginLeft: 6, fontSize: 11, color: ss === "error" ? "var(--danger-text)" : "var(--ink-muted)" }}>
                            {ss === "saving" ? "saving…" : ss === "saved" ? "saved" : "error"}
                          </span>
                        )}
                      </td>
                      <td style={{ ...tdBase, textAlign: "right", fontSize: 13, color: "var(--ink-muted)", whiteSpace: "nowrap" as const }}>
                        {timeAgo(s.last_success_at)}
                      </td>
                      <td style={{ ...tdBase, textAlign: "center" }}>
                        <ToggleSwitch
                          checked={s.enabled}
                          onChange={(v) => void toggleSource(s.source_id, v)}
                          disabled={ss === "saving"}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
