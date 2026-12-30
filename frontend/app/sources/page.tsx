"use client";
import { useEffect, useRef, useState } from "react";
import type { AppSettings, SourceHealth } from "@/lib/types";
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
const CHANNEL_SOURCES = new Set(["telegram"]);

export default function SourcesPage() {
  const [sources, setSources] = useState<SourceHealth[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [lastRefreshed, setLastRefreshed] = useState<Date | null>(null);
  const [saveState, setSaveState] = useState<Record<string, SaveState>>({});
  const [channelInput, setChannelInput] = useState<Record<string, string>>({});

  function load() {
    api.sources.list().then((data) => {
      setSources(data);
      setLastRefreshed(new Date());
    });
    api.settings.get().then(setSettings).catch(() => {});
  }

  useEffect(() => {
    load();
    const id = setInterval(load, 30_000);
    return () => clearInterval(id);
  }, []);

  function getChannels(sourceId: string): string[] {
    if (!settings) return [];
    const src = settings.sources[sourceId] as Record<string, unknown> | undefined;
    const ch = src?.channels;
    return Array.isArray(ch) ? (ch as string[]) : [];
  }

  async function saveChannels(sourceId: string, channels: string[]) {
    setSaveState((p) => ({ ...p, [sourceId]: "saving" }));
    try {
      await api.sources.update(sourceId, { channels });
      setSettings((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          sources: {
            ...prev.sources,
            [sourceId]: { ...(prev.sources[sourceId] as object), channels },
          },
        };
      });
      setSaveState((p) => ({ ...p, [sourceId]: "saved" }));
      setTimeout(() => setSaveState((p) => ({ ...p, [sourceId]: "idle" })), 2000);
    } catch {
      setSaveState((p) => ({ ...p, [sourceId]: "error" }));
    }
  }

  function addChannel(sourceId: string) {
    const raw = (channelInput[sourceId] ?? "").trim().replace(/^@/, "");
    if (!raw) return;
    const current = getChannels(sourceId);
    if (current.includes(raw)) return;
    void saveChannels(sourceId, [...current, raw]);
    setChannelInput((p) => ({ ...p, [sourceId]: "" }));
  }

  function removeChannel(sourceId: string, channel: string) {
    void saveChannels(sourceId, getChannels(sourceId).filter((c) => c !== channel));
  }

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
    <>
      <div className="bar">
        <h1 style={{ fontSize: 13, fontWeight: 500, margin: 0 }}>Sources</h1>
        <span className="m s">{enabledCount} of {sources.length} active</span>
        {lastRefreshed && (
          <span className="m s" style={{ marginLeft: 4 }}>· {lastRefreshed.toLocaleTimeString()}</span>
        )}
      </div>
      <div className="scroll" style={{ flex: 1, padding: "16px" }}>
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
                  const isChannelSource = CHANNEL_SOURCES.has(s.source_id);
                  const mins = s.poll_interval ? Math.round(s.poll_interval / 60) : null;
                  const ss = saveState[s.source_id] ?? "idle";
                  const channels = isChannelSource ? getChannels(s.source_id) : [];
                  return [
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
                    </tr>,
                    isChannelSource && (
                      <tr key={`${s.source_id}-channels`}>
                        <td colSpan={6} style={{ ...tdBase, background: "var(--plane-sunk)", paddingTop: 10, paddingBottom: 12 }}>
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                            <span style={{ fontSize: 12, color: "var(--ink-muted)", marginRight: 2 }}>Channels:</span>
                            {channels.length === 0 && (
                              <span style={{ fontSize: 12, color: "var(--ink-muted)", fontStyle: "italic" }}>none — add one below</span>
                            )}
                            {channels.map((ch) => (
                              <span key={ch} style={{
                                display: "inline-flex", alignItems: "center", gap: 4,
                                fontSize: 12, padding: "2px 8px",
                                background: "var(--plane-raised)", border: "1px solid var(--border)",
                                borderRadius: "var(--r-pill)",
                              }}>
                                @{ch}
                                <button
                                  onClick={() => removeChannel(s.source_id, ch)}
                                  style={{ background: "none", border: "none", cursor: "pointer", color: "var(--ink-muted)", padding: 0, fontSize: 13, lineHeight: 1 }}
                                  aria-label={`Remove @${ch}`}
                                >×</button>
                              </span>
                            ))}
                            <form
                              onSubmit={(e) => { e.preventDefault(); addChannel(s.source_id); }}
                              style={{ display: "flex", gap: 4, marginLeft: 4 }}
                            >
                              <input
                                type="text"
                                placeholder="channel_name"
                                value={channelInput[s.source_id] ?? ""}
                                onChange={(e) => setChannelInput((p) => ({ ...p, [s.source_id]: e.target.value }))}
                                style={{
                                  width: 140, padding: "2px 8px", fontSize: 12,
                                  border: "1px solid var(--border)", borderRadius: "var(--r-field)",
                                  background: "var(--plane-sunk)", color: "var(--ink)",
                                }}
                              />
                              <button type="submit" className="btn-sm" style={{ fontSize: 12, padding: "2px 10px" }}>
                                Add
                              </button>
                            </form>
                          </div>
                        </td>
                      </tr>
                    ),
                  ];
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
      </div>
    </>
  );
}
