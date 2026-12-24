"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { WatchlistEntry } from "@/lib/types";

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  sources?: ChatSource[];
  retrieval_method?: string;
  story_count?: number;
  pending?: boolean;
}

interface ChatSource {
  id: number;
  headline: string;
  confidence: string;
  source_count: number;
  updated_at: string;
}

interface ChatSession {
  id: number;
  title: string;
  created_at: string;
  updated_at: string;
  message_count: number;
}

interface EmbedStatus {
  provider: string;
  model: string;
  vec_available: boolean;
  ollama_healthy: boolean;
  ollama_detail: string;
  embedded_count: number;
  total_stories: number;
  coverage_pct: number;
}

const SUGGESTIONS = [
  "What are the biggest stories right now?",
  "What's the latest on Ukraine?",
  "Summarise today's intelligence",
  "Who are the key entities in recent stories?",
];

function formatSessionDate(iso: string): string {
  const d = new Date(iso);
  const diffH = (Date.now() - d.getTime()) / 3_600_000;
  if (diffH < 1) return "just now";
  if (diffH < 24) return `${Math.floor(diffH)}h ago`;
  if (diffH < 48) return "yesterday";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

export default function ChatPage() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [watchlist, setWatchlist] = useState<WatchlistEntry[]>([]);
  const [watchlistId, setWatchlistId] = useState("");
  const [embedStatus, setEmbedStatus] = useState<EmbedStatus | null>(null);
  const [aiEnabled, setAiEnabled] = useState(false);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [currentSessionId, setCurrentSessionId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const loadSessions = useCallback(() => {
    fetch("/api/chat/sessions").then(r => r.json()).then(setSessions).catch(() => {});
  }, []);

  useEffect(() => {
    fetch("/api/watchlist").then(r => r.json()).then(setWatchlist).catch(() => {});
    fetch("/api/chat/status").then(r => r.json()).then(setEmbedStatus).catch(() => {});
    fetch("/api/settings").then(r => r.json()).then((s: { mode?: string }) => {
      setAiEnabled(s.mode === "ai");
    }).catch(() => {});
    loadSessions();
  }, [loadSessions]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const loadSession = useCallback(async (id: number) => {
    try {
      const res = await fetch(`/api/chat/sessions/${id}`);
      if (!res.ok) return;
      const data: { messages: Array<{ role: string; content: string; sources: ChatSource[]; retrieval_method: string }> } = await res.json();
      setMessages(data.messages.map(m => ({
        role: m.role as "user" | "assistant",
        content: m.content,
        sources: m.sources ?? [],
        retrieval_method: m.retrieval_method || undefined,
        story_count: m.sources?.length ?? 0,
      })));
      setCurrentSessionId(id);
    } catch { /* ignore */ }
  }, []);

  const newSession = useCallback(() => {
    setMessages([]);
    setCurrentSessionId(null);
    setTimeout(() => textareaRef.current?.focus(), 50);
  }, []);

  const deleteSession = useCallback(async (id: number) => {
    setDeletingId(id);
    try {
      await fetch(`/api/chat/sessions/${id}`, { method: "DELETE" });
      if (currentSessionId === id) { setMessages([]); setCurrentSessionId(null); }
      loadSessions();
    } finally { setDeletingId(null); }
  }, [currentSessionId, loadSessions]);

  const send = useCallback(async (text: string) => {
    const q = text.trim();
    if (!q || sending) return;
    setInput("");
    setSending(true);
    const userMsg: ChatMessage = { role: "user", content: q };
    const pendingMsg: ChatMessage = { role: "assistant", content: "", pending: true };
    setMessages(prev => [...prev, userMsg, pendingMsg]);
    const history = messages.map(m => ({ role: m.role, content: m.content }));
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: q, history, watchlist_id: watchlistId ? Number(watchlistId) : null, top_k: 5, session_id: currentSessionId }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: "Request failed" }));
        setMessages(prev => [...prev.slice(0, -1), { role: "assistant", content: `Error: ${err.detail ?? "Something went wrong."}` }]);
        return;
      }
      const data: { reply: string; sources: ChatSource[]; retrieval_method: string; story_count: number; session_id: number } = await res.json();
      setMessages(prev => [...prev.slice(0, -1), {
        role: "assistant", content: data.reply,
        sources: data.sources, retrieval_method: data.retrieval_method, story_count: data.story_count,
      }]);
      setCurrentSessionId(data.session_id);
      loadSessions();
    } catch {
      setMessages(prev => [...prev.slice(0, -1), { role: "assistant", content: "Network error — check that the backend is running." }]);
    } finally {
      setSending(false);
      setTimeout(() => textareaRef.current?.focus(), 50);
    }
  }, [messages, sending, watchlistId, currentSessionId, loadSessions]);

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(input); }
  }

  const isOllamaWarning = embedStatus?.provider === "ollama" && !embedStatus.ollama_healthy;
  const noProvider = embedStatus?.provider === "none";
  const retrievalNote = noProvider ? "Keyword search" : `${embedStatus?.provider ?? ""}/${embedStatus?.model ?? ""} · ${embedStatus?.coverage_pct ?? 0}% embedded`;
  const currentTitle = currentSessionId ? (sessions.find(s => s.id === currentSessionId)?.title ?? "Conversation") : "New conversation";

  const plane: React.CSSProperties = {
    background: "var(--plane)",
    borderRadius: "var(--r-plane)",
    boxShadow: "0 1px 2px #00000066, 0 10px 30px -12px #00000080",
  };

  return (
    <div style={{ maxWidth: 1280, margin: "0 auto" }}>
      {/* Page header */}
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 20 }}>
        <h1 style={{ fontSize: 22, fontWeight: 600, margin: 0 }}>Chat</h1>
        <button className="btn-accent" style={{ marginLeft: "auto" }} onClick={newSession}>
          New chat
        </button>
      </div>

      {/* Two-column layout */}
      <div style={{ display: "flex", gap: 20, alignItems: "stretch", height: "calc(100vh - 180px)" }}>
        {/* Sidebar */}
        <aside style={{
          flex: "1 1 280px", minWidth: 220, maxWidth: 320,
          ...plane, display: "flex", flexDirection: "column", overflow: "hidden",
        }}>
          <div style={{ padding: "16px 16px 12px", borderBottom: "1px solid var(--line)" }}>
            <h2 style={{ fontSize: 14, fontWeight: 600, margin: 0 }}>Conversations</h2>
          </div>
          <div style={{ flex: 1, overflowY: "auto", padding: 8 }}>
            {sessions.length === 0 && (
              <p style={{ fontSize: 13, color: "var(--ink-muted)", padding: "12px 8px" }}>
                No conversations yet
              </p>
            )}
            {sessions.map((s) => (
              <div key={s.id} style={{ position: "relative" }}>
                <button
                  onClick={() => void loadSession(s.id)}
                  style={{
                    width: "100%", textAlign: "left", padding: "10px 36px 10px 12px",
                    borderRadius: "var(--r-plane)", border: "none", cursor: "pointer",
                    background: currentSessionId === s.id ? "var(--plane-raised)" : "transparent",
                    color: "var(--ink)",
                  }}
                >
                  <p style={{ fontSize: 13, margin: "0 0 2px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {s.title}
                  </p>
                  <p style={{ fontSize: 11, color: "var(--ink-muted)", margin: 0 }}>
                    {formatSessionDate(s.updated_at)}
                  </p>
                </button>
                <button
                  onClick={() => void deleteSession(s.id)}
                  disabled={deletingId === s.id}
                  style={{
                    position: "absolute", right: 8, top: "50%", transform: "translateY(-50%)",
                    width: 20, height: 20, border: "none", borderRadius: 4,
                    background: "transparent", color: "var(--ink-muted)", cursor: "pointer",
                    fontSize: 14, lineHeight: 1, padding: 0,
                  }}
                  title="Delete"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        </aside>

        {/* Main chat */}
        <section style={{
          flex: "999 1 640px", minWidth: 0,
          ...plane, display: "flex", flexDirection: "column", overflow: "hidden",
        }}>
          {/* Header */}
          <div style={{
            padding: "12px 20px", borderBottom: "1px solid var(--line)",
            display: "flex", alignItems: "center", gap: 12, flexShrink: 0,
          }}>
            <h2 style={{ fontSize: 15, fontWeight: 600, margin: 0, flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {currentTitle}
            </h2>
            <span style={{ fontSize: 12, color: "var(--ink-muted)", whiteSpace: "nowrap" }}>
              {retrievalNote}
            </span>
            {watchlist.length > 0 && (
              <select
                value={watchlistId}
                onChange={(e) => setWatchlistId(e.target.value)}
                className="field"
                style={{ width: "auto", flex: "0 0 auto" }}
              >
                <option value="">All topics</option>
                {watchlist.map((w) => <option key={w.id} value={String(w.id)}>{w.name}</option>)}
              </select>
            )}
          </div>

          {/* Warning banners */}
          {!aiEnabled && (
            <div style={{ padding: "10px 20px", borderBottom: "1px solid var(--line)", background: "var(--plane-raised)", fontSize: 13, color: "var(--ink-muted)" }}>
              AI mode is off — enable it in{" "}
              <Link href="/settings" style={{ color: "var(--accent-ink)" }}>settings</Link>{" "}
              to use the chat.
            </div>
          )}
          {isOllamaWarning && (
            <div style={{ padding: "10px 20px", borderBottom: "1px solid var(--line)", background: "var(--plane-raised)", fontSize: 13, color: "var(--danger-text)" }}>
              Ollama not reachable: {embedStatus.ollama_detail}. Falling back to keyword search.
            </div>
          )}

          {/* Messages */}
          <div style={{ flex: 1, overflowY: "auto", padding: "20px" }}>
            {messages.length === 0 && (
              <div style={{ textAlign: "center", paddingTop: 40 }}>
                <p style={{ fontSize: 20, fontWeight: 600, margin: "0 0 6px" }}>Intelligence Chat</p>
                <p style={{ fontSize: 14, color: "var(--ink-muted)", margin: "0 0 24px" }}>
                  Ask questions about the stories and signals collected by your watchlists.
                </p>
                <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 8 }}>
                  {SUGGESTIONS.map((s) => (
                    <button
                      key={s}
                      onClick={() => void send(s)}
                      style={{
                        padding: "6px 14px", borderRadius: "var(--r-pill)",
                        border: "1px solid var(--border)", background: "transparent",
                        color: "var(--ink-muted)", fontSize: 13, cursor: "pointer",
                      }}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div style={{ maxWidth: 720, margin: "0 auto" }}>
              {messages.map((msg, i) =>
                msg.role === "user" ? (
                  <div key={i} style={{ display: "flex", justifyContent: "flex-end", marginBottom: 16 }}>
                    <div style={{
                      maxWidth: "75%", padding: "10px 16px", borderRadius: 18,
                      background: "#40595a", color: "var(--ink)", fontSize: 14, lineHeight: 1.5,
                    }}>
                      {msg.content}
                    </div>
                  </div>
                ) : (
                  <div key={i} style={{ display: "flex", gap: 12, marginBottom: 16 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      {msg.pending ? (
                        <div style={{ display: "flex", alignItems: "center", gap: 4, padding: "8px 0" }}>
                          {[0, 150, 300].map((delay) => (
                            <span key={delay} style={{
                              width: 6, height: 6, borderRadius: "50%", background: "var(--ink-muted)",
                              animation: `bounce 1s ease-in-out ${delay}ms infinite`,
                            }} />
                          ))}
                        </div>
                      ) : (
                        <>
                          <p style={{ fontSize: 14, lineHeight: 1.65, color: "var(--ink)", margin: "0 0 10px", whiteSpace: "pre-wrap" }}>
                            {msg.content}
                          </p>
                          {msg.sources && msg.sources.length > 0 && (
                            <div style={{
                              background: "var(--plane-sunk)", borderRadius: "var(--r-plane)",
                              padding: "10px 14px", display: "flex", flexWrap: "wrap", gap: 6,
                            }}>
                              {msg.sources.map((s) => (
                                <Link
                                  key={s.id}
                                  href={`/?story=${s.id}`}
                                  style={{
                                    display: "inline-flex", alignItems: "center", gap: 4,
                                    padding: "2px 8px", borderRadius: "var(--r-field)",
                                    background: "var(--plane-raised)",
                                    fontSize: 12, color: "var(--ink-muted)", textDecoration: "none",
                                  }}
                                >
                                  <span style={{ color: "var(--accent-ink)" }}>#{s.id}</span>
                                  <span style={{ maxWidth: 200, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                    {s.headline}
                                  </span>
                                </Link>
                              ))}
                              {msg.story_count !== undefined && msg.story_count > msg.sources.length && (
                                <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                                  +{msg.story_count - msg.sources.length} more
                                </span>
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                )
              )}
              <div ref={bottomRef} />
            </div>
          </div>

          {/* Input */}
          <div style={{ padding: 16, borderTop: "1px solid var(--line)", flexShrink: 0 }}>
            <label style={{ display: "block", fontSize: 12, color: "var(--ink-muted)", marginBottom: 6 }}>
              Ask anything about your collected intelligence · Shift+Enter for new line
            </label>
            <div style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
              <textarea
                ref={textareaRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={aiEnabled ? "Ask anything…" : "Enable AI mode in settings to chat"}
                disabled={!aiEnabled || sending}
                rows={1}
                style={{
                  flex: 1, padding: "8px 12px", border: "1px solid var(--border)",
                  borderRadius: "var(--r-field)", background: "var(--plane-sunk)",
                  color: "var(--ink)", fontSize: 14, resize: "none",
                  maxHeight: 120, overflowY: "auto",
                }}
                onInput={(e) => {
                  const t = e.currentTarget;
                  t.style.height = "auto";
                  t.style.height = `${t.scrollHeight}px`;
                }}
              />
              <button
                onClick={() => void send(input)}
                disabled={!aiEnabled || sending || !input.trim()}
                className="btn-accent"
                style={{ height: 40, padding: "0 20px", flexShrink: 0 }}
              >
                {sending ? "…" : "Send"}
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
