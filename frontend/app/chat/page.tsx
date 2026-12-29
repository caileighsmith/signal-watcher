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
  const [memorySessionId, setMemorySessionId] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const loadSessions = useCallback(() => {
    fetch("/api/chat/sessions")
      .then((r) => r.json())
      .then(setSessions)
      .catch(() => {});
  }, []);

  useEffect(() => {
    const stored = localStorage.getItem("sw_chat_session");
    if (stored) {
      setMemorySessionId(stored);
    } else {
      const id = crypto.randomUUID();
      localStorage.setItem("sw_chat_session", id);
      setMemorySessionId(id);
    }
  }, []);

  useEffect(() => {
    fetch("/api/watchlist").then((r) => r.json()).then(setWatchlist).catch(() => {});
    fetch("/api/chat/status").then((r) => r.json()).then(setEmbedStatus).catch(() => {});
    fetch("/api/settings")
      .then((r) => r.json())
      .then((s: { mode?: string }) => {
        setAiEnabled(s.mode === "ai");
      })
      .catch(() => {});
    loadSessions();
  }, [loadSessions]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const loadSession = useCallback(async (id: number) => {
    try {
      const res = await fetch(`/api/chat/sessions/${id}`);
      if (!res.ok) return;
      const data: {
        messages: Array<{
          role: string;
          content: string;
          sources: ChatSource[];
          retrieval_method: string;
        }>;
      } = await res.json();
      setMessages(
        data.messages.map((m) => ({
          role: m.role as "user" | "assistant",
          content: m.content,
          sources: m.sources ?? [],
          retrieval_method: m.retrieval_method || undefined,
          story_count: m.sources?.length ?? 0,
        }))
      );
      setCurrentSessionId(id);
    } catch {
      /* ignore */
    }
  }, []);

  const newSession = useCallback(() => {
    setMessages([]);
    setCurrentSessionId(null);
    setTimeout(() => textareaRef.current?.focus(), 50);
  }, []);

  const send = useCallback(
    async (text: string) => {
      const q = text.trim();
      if (!q || sending) return;
      setInput("");
      setSending(true);
      const userMsg: ChatMessage = { role: "user", content: q };
      const pendingMsg: ChatMessage = { role: "assistant", content: "", pending: true };
      setMessages((prev) => [...prev, userMsg, pendingMsg]);
      const history = messages.map((m) => ({ role: m.role, content: m.content }));
      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: q,
            history,
            watchlist_id: watchlistId ? Number(watchlistId) : null,
            top_k: 5,
            session_id: currentSessionId,
            memory_session_id: memorySessionId || undefined,
          }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({ detail: "Request failed" }));
          setMessages((prev) => [
            ...prev.slice(0, -1),
            {
              role: "assistant",
              content: `Error: ${(err as { detail?: string }).detail ?? "Something went wrong."}`,
            },
          ]);
          return;
        }
        const data: {
          reply: string;
          sources: ChatSource[];
          retrieval_method: string;
          story_count: number;
          session_id: number;
        } = await res.json();
        setMessages((prev) => [
          ...prev.slice(0, -1),
          {
            role: "assistant",
            content: data.reply,
            sources: data.sources,
            retrieval_method: data.retrieval_method,
            story_count: data.story_count,
          },
        ]);
        setCurrentSessionId(data.session_id);
        loadSessions();
      } catch {
        setMessages((prev) => [
          ...prev.slice(0, -1),
          {
            role: "assistant",
            content: "Network error — check that the backend is running.",
          },
        ]);
      } finally {
        setSending(false);
        setTimeout(() => textareaRef.current?.focus(), 50);
      }
    },
    [messages, sending, watchlistId, currentSessionId, memorySessionId, loadSessions]
  );

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void send(input);
    }
  }

  const noProvider = embedStatus?.provider === "none";
  const retrievalNote = noProvider
    ? "Keyword search"
    : `${embedStatus?.provider ?? ""}/${embedStatus?.model ?? ""} · ${embedStatus?.coverage_pct ?? 0}% embedded`;
  const currentTitle =
    currentSessionId
      ? (sessions.find((s) => s.id === currentSessionId)?.title ?? "Conversation")
      : "New conversation";

  return (
    <div className="cols" style={{ flex: 1 }}>
      {/* Conversations sidebar */}
      <section
        aria-label="Conversations"
        style={{
          width: 264,
          flexShrink: 0,
          borderRight: "1px solid #1c1d20",
          display: "flex",
          flexDirection: "column",
        }}
      >
        <div className="bar">
          <h1>Chat</h1>
          <button
            className="b g x sp"
            aria-label="New conversation"
            onClick={newSession}
          >
            <svg
              className="i"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
            >
              <path d="M8 3v10M3 8h10" />
            </svg>
          </button>
        </div>
        <div className="scroll" style={{ padding: 8, flex: 1 }}>
          {sessions.length === 0 && (
            <p className="m" style={{ padding: "12px 10px", fontSize: 13 }}>
              No conversations yet
            </p>
          )}
          {sessions.map((s) => (
            <button
              key={s.id}
              className={currentSessionId === s.id ? "ses on" : "ses"}
              onClick={() => void loadSession(s.id)}
            >
              <span className="el" style={{ width: "100%", fontWeight: 500 }}>
                {s.title}
              </span>
              <span className="s f">{formatSessionDate(s.updated_at)}</span>
            </button>
          ))}
        </div>
      </section>

      {/* Conversation area */}
      <section
        aria-label="Conversation"
        style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}
      >
        <div className="bar">
          <span className="el" style={{ fontWeight: 500, flex: 1, minWidth: 0 }}>
            {currentTitle}
          </span>
          <span className="sp" />
          {watchlist.length > 0 && (
            <label>
              <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden" }}>
                Topic
              </span>
              <select
                className="b"
                value={watchlistId}
                onChange={(e) => setWatchlistId(e.target.value)}
                style={{ height: 28, padding: "0 8px" }}
              >
                <option value="">All topics</option>
                {watchlist.map((w) => (
                  <option key={w.id} value={String(w.id)}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {!aiEnabled && (
          <div
            style={{
              padding: "10px 20px",
              borderBottom: "1px solid #1c1d20",
              background: "var(--plane-raised)",
              fontSize: 13,
              color: "var(--ink-muted)",
            }}
          >
            AI mode is off — enable it in{" "}
            <Link href="/settings" style={{ color: "#ff8a5c" }}>
              settings
            </Link>{" "}
            to use the chat.
          </div>
        )}

        <div className="scroll" style={{ flex: 1 }}>
          <div
            style={{
              maxWidth: 720,
              margin: "0 auto",
              padding: "32px 24px",
              display: "flex",
              flexDirection: "column",
              gap: 28,
            }}
          >
            {messages.length === 0 && (
              <div style={{ paddingTop: 120 }}>
                <h2 style={{ fontSize: 22, fontWeight: 600, letterSpacing: "-.018em" }}>
                  Ask about what you&apos;ve collected
                </h2>
                <p className="m" style={{ margin: "4px 0 18px", fontSize: 14 }}>
                  Answers only use your stories, and cite them.
                </p>
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "flex-start",
                    gap: 8,
                  }}
                >
                  {SUGGESTIONS.map((s) => (
                    <button key={s} className="b" onClick={() => void send(s)}>
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((msg, i) => (
              <div key={i}>
                {msg.role === "user" ? (
                  <p
                    style={{
                      width: "fit-content",
                      maxWidth: "80%",
                      marginLeft: "auto",
                      padding: "9px 14px",
                      borderRadius: 12,
                      background: "#1f2024",
                      fontSize: 14,
                      lineHeight: "22px",
                      margin: "0 0 0 auto",
                    }}
                  >
                    {msg.content}
                  </p>
                ) : msg.pending ? (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 4,
                      padding: "8px 0",
                    }}
                  >
                    {[0, 150, 300].map((d) => (
                      <span
                        key={d}
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: "50%",
                          background: "#a3a7ae",
                        }}
                      />
                    ))}
                  </div>
                ) : (
                  <>
                    <p
                      style={{
                        fontSize: 15,
                        lineHeight: "24px",
                        color: "#e2e4e7",
                        whiteSpace: "pre-line",
                        margin: 0,
                      }}
                    >
                      {msg.content}
                    </p>
                    {msg.sources && msg.sources.length > 0 && (
                      <ul
                        style={{
                          marginTop: 14,
                          border: "1px solid #222327",
                          borderRadius: 9,
                          overflow: "hidden",
                          listStyle: "none",
                          padding: 0,
                        }}
                      >
                        {msg.sources.map((src) => {
                          const confCls =
                            src.confidence === "widely_reported"
                              ? "bars b3"
                              : src.confidence === "multiple"
                              ? "bars b2"
                              : "bars b1";
                          return (
                            <li key={src.id} style={{ borderBottom: "1px solid #1c1d20" }}>
                              <Link
                                href={`/?story=${src.id}`}
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: 10,
                                  minHeight: 38,
                                  padding: "6px 12px",
                                  color: "inherit",
                                }}
                              >
                                <svg
                                  className={confCls}
                                  viewBox="0 0 14 14"
                                  aria-hidden="true"
                                >
                                  <rect x="1" y="8" width="3" height="5" rx="1" />
                                  <rect x="5.5" y="5" width="3" height="8" rx="1" />
                                  <rect x="10" y="1" width="3" height="12" rx="1" />
                                </svg>
                                <span className="f num s">#{src.id}</span>
                                <span className="el" style={{ flex: 1 }}>
                                  {src.headline}
                                </span>
                                <span className="s f num">{src.source_count} sources</span>
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </>
                )}
              </div>
            ))}
            <div ref={bottomRef} />
          </div>
        </div>

        {/* Input */}
        <div
          style={{
            flexShrink: 0,
            width: "100%",
            maxWidth: 768,
            margin: "0 auto",
            padding: "0 24px 20px",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "flex-end",
              gap: 8,
              padding: 8,
              border: "1px solid #2c2d32",
              borderRadius: 12,
              background: "#17181a",
            }}
          >
            <label
              htmlFor="ask"
              style={{ position: "absolute", width: 1, height: 1, overflow: "hidden" }}
            >
              Your question
            </label>
            <textarea
              id="ask"
              ref={textareaRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={aiEnabled ? "Ask about your stories" : "Turn on AI features to chat"}
              disabled={!aiEnabled || sending}
              rows={1}
              style={{
                flex: 1,
                minWidth: 0,
                height: 36,
                padding: "0 8px",
                border: 0,
                background: "none",
                fontSize: 14,
                resize: "none",
                color: "var(--ink)",
              }}
              onInput={(e) => {
                const t = e.currentTarget;
                t.style.height = "auto";
                t.style.height = `${t.scrollHeight}px`;
              }}
            />
            <button
              className="b p x"
              aria-label="Send"
              onClick={() => void send(input)}
              disabled={!aiEnabled || sending || !input.trim()}
              style={{ width: 36, height: 36, borderRadius: 8, flexShrink: 0 }}
            >
              <svg
                className="i"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M8 13V3M4 7l4-4 4 4" />
              </svg>
            </button>
          </div>
          <p className="s f" style={{ marginTop: 8, textAlign: "center" }}>
            {retrievalNote}
          </p>
        </div>
      </section>
    </div>
  );
}
