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

const CONF_COLORS: Record<string, string> = {
  unconfirmed: "text-zinc-500",
  multiple: "text-blue-400",
  widely_reported: "text-green-400",
};

const SUGGESTIONS = [
  "What are the biggest stories right now?",
  "What's the latest on Ukraine?",
  "Summarise today's intelligence",
  "Who are the key entities in recent stories?",
];

function formatSessionDate(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const diffH = diffMs / 3_600_000;
  if (diffH < 1) return "just now";
  if (diffH < 24) return `${Math.floor(diffH)}h ago`;
  if (diffH < 48) return "yesterday";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

function SourceChip({ s }: { s: ChatSource }) {
  return (
    <Link
      href={`/?story=${s.id}`}
      className="inline-flex items-center gap-1 rounded bg-zinc-800 px-2 py-0.5 text-xs text-zinc-400 hover:text-zinc-200 hover:bg-zinc-700 transition-colors"
    >
      <span className={`${CONF_COLORS[s.confidence] ?? "text-zinc-500"} font-medium`}>#{s.id}</span>
      <span className="max-w-[200px] truncate">{s.headline}</span>
    </Link>
  );
}

function AssistantBubble({ msg }: { msg: ChatMessage }) {
  return (
    <div className="flex gap-3">
      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-500/20 text-xs font-semibold text-amber-400">
        SW
      </div>
      <div className="flex-1 min-w-0">
        {msg.pending ? (
          <div className="flex items-center gap-1.5 py-1">
            <span className="h-1.5 w-1.5 rounded-full bg-zinc-500 animate-bounce [animation-delay:-0.3s]" />
            <span className="h-1.5 w-1.5 rounded-full bg-zinc-500 animate-bounce [animation-delay:-0.15s]" />
            <span className="h-1.5 w-1.5 rounded-full bg-zinc-500 animate-bounce" />
          </div>
        ) : (
          <>
            <p className="text-sm leading-relaxed text-zinc-200 whitespace-pre-wrap">{msg.content}</p>
            {msg.sources && msg.sources.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {msg.sources.map(s => <SourceChip key={s.id} s={s} />)}
                {msg.story_count !== undefined && msg.story_count > msg.sources.length && (
                  <span className="text-xs text-zinc-600">+{msg.story_count - msg.sources.length} more</span>
                )}
                <span className="ml-auto text-xs text-zinc-700">
                  {msg.retrieval_method === "semantic" ? "⬡ semantic" : "⌕ keyword"}
                </span>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function UserBubble({ msg }: { msg: ChatMessage }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[75%] rounded-2xl rounded-tr-sm bg-zinc-800 px-4 py-2.5 text-sm text-zinc-100">
        {msg.content}
      </div>
    </div>
  );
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
      const loaded: ChatMessage[] = data.messages.map(m => ({
        role: m.role as "user" | "assistant",
        content: m.content,
        sources: m.sources ?? [],
        retrieval_method: m.retrieval_method || undefined,
        story_count: m.sources?.length ?? 0,
      }));
      setMessages(loaded);
      setCurrentSessionId(id);
    } catch {
      // ignore
    }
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
      if (currentSessionId === id) {
        setMessages([]);
        setCurrentSessionId(null);
      }
      loadSessions();
    } finally {
      setDeletingId(null);
    }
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
        body: JSON.stringify({
          message: q,
          history,
          watchlist_id: watchlistId ? Number(watchlistId) : null,
          top_k: 5,
          session_id: currentSessionId,
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({ detail: "Request failed" }));
        setMessages(prev => [
          ...prev.slice(0, -1),
          { role: "assistant", content: `Error: ${err.detail ?? "Something went wrong."}` },
        ]);
        return;
      }

      const data: { reply: string; sources: ChatSource[]; retrieval_method: string; story_count: number; session_id: number } = await res.json();
      setMessages(prev => [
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
      setMessages(prev => [
        ...prev.slice(0, -1),
        { role: "assistant", content: "Network error — check that the backend is running." },
      ]);
    } finally {
      setSending(false);
      setTimeout(() => textareaRef.current?.focus(), 50);
    }
  }, [messages, sending, watchlistId, currentSessionId, loadSessions]);

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void send(input);
    }
  }

  const isOllamaWarning = embedStatus?.provider === "ollama" && !embedStatus.ollama_healthy;
  const noProvider = embedStatus?.provider === "none";
  const lowCoverage = embedStatus && embedStatus.total_stories > 0 && embedStatus.coverage_pct < 20;

  return (
    <div className="fixed inset-x-0 top-14 bottom-0 flex">
      {/* Sessions sidebar */}
      <div className="w-52 shrink-0 border-r border-zinc-800 flex flex-col bg-zinc-950">
        <div className="p-2 border-b border-zinc-800">
          <button
            onClick={newSession}
            className="w-full rounded-lg border border-zinc-700 px-3 py-1.5 text-xs text-zinc-400 hover:text-zinc-200 hover:border-zinc-600 transition-colors text-left"
          >
            + New chat
          </button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto py-1">
          {sessions.length === 0 && (
            <p className="px-3 py-4 text-xs text-zinc-700">No conversations yet</p>
          )}
          {sessions.map(s => (
            <div key={s.id} className="group relative">
              <button
                onClick={() => void loadSession(s.id)}
                className={`w-full text-left px-3 py-2 transition-colors ${
                  currentSessionId === s.id
                    ? "bg-zinc-800"
                    : "hover:bg-zinc-900"
                }`}
              >
                <p className="truncate text-xs text-zinc-200 pr-5">{s.title}</p>
                <p className="text-xs text-zinc-600 mt-0.5">{formatSessionDate(s.updated_at)}</p>
              </button>
              <button
                onClick={() => void deleteSession(s.id)}
                disabled={deletingId === s.id}
                className="absolute right-2 top-2 hidden group-hover:flex items-center justify-center h-5 w-5 rounded text-zinc-600 hover:text-zinc-300 hover:bg-zinc-700 transition-colors text-xs"
                title="Delete"
              >
                ×
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Main chat area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Header */}
        <div className="border-b border-zinc-800 px-6 py-3 flex items-center gap-3">
          <h1 className="text-sm font-semibold text-zinc-100">
            {currentSessionId
              ? (sessions.find(s => s.id === currentSessionId)?.title ?? "Chat")
              : "Intelligence Chat"}
          </h1>
          {embedStatus && (
            <span className="text-xs text-zinc-600">
              {embedStatus.provider === "none"
                ? "keyword search"
                : `${embedStatus.provider}/${embedStatus.model} · ${embedStatus.coverage_pct}% embedded`}
            </span>
          )}
          <div className="ml-auto flex items-center gap-2">
            {watchlist.length > 0 && (
              <select
                value={watchlistId}
                onChange={e => setWatchlistId(e.target.value)}
                className="rounded bg-zinc-800 px-2 py-1 text-xs text-zinc-300 outline-none focus:ring-1 focus:ring-amber-500/50"
              >
                <option value="">All topics</option>
                {watchlist.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            )}
            <Link href="/settings" className="text-xs text-zinc-500 hover:text-zinc-300 transition-colors">
              settings →
            </Link>
          </div>
        </div>

        {/* Warning banners */}
        {!aiEnabled && (
          <div className="border-b border-amber-900/40 bg-amber-950/30 px-6 py-2.5 text-xs text-amber-400">
            AI mode is off — enable it in{" "}
            <Link href="/settings" className="underline hover:text-amber-300">settings</Link>{" "}
            to use the chat.
          </div>
        )}
        {isOllamaWarning && (
          <div className="border-b border-red-900/40 bg-red-950/20 px-6 py-2.5 text-xs text-red-400">
            Ollama not reachable: {embedStatus.ollama_detail}. Falling back to keyword search.
          </div>
        )}
        {noProvider && aiEnabled && (
          <div className="border-b border-zinc-800 bg-zinc-900 px-6 py-2.5 text-xs text-zinc-500">
            No embedding provider configured — using keyword search. Configure one in{" "}
            <Link href="/settings" className="underline hover:text-zinc-300">settings</Link>{" "}
            for semantic search.
          </div>
        )}
        {lowCoverage && !noProvider && embedStatus?.ollama_healthy && (
          <div className="border-b border-zinc-800 bg-zinc-900 px-6 py-2.5 text-xs text-zinc-500 flex items-center gap-3">
            <span>Only {embedStatus.coverage_pct}% of stories embedded ({embedStatus.embedded_count}/{embedStatus.total_stories}).</span>
            <button
              onClick={async () => {
                const r = await fetch("/api/chat/backfill", { method: "POST" });
                const d = await r.json();
                alert(d.message ?? "Backfill queued.");
              }}
              className="underline hover:text-zinc-300"
            >
              Backfill now
            </button>
          </div>
        )}

        {/* Messages */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-6">
          <div className="mx-auto max-w-2xl space-y-6">
            {messages.length === 0 && (
              <div className="mt-8 text-center">
                <p className="text-2xl font-semibold text-zinc-100 mb-1">Intelligence Chat</p>
                <p className="text-sm text-zinc-500 mb-8">
                  Ask questions about the stories and signals collected by your watchlists.
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  {SUGGESTIONS.map(s => (
                    <button
                      key={s}
                      onClick={() => void send(s)}
                      className="rounded-full border border-zinc-700 px-3 py-1.5 text-xs text-zinc-400 hover:border-zinc-500 hover:text-zinc-200 transition-colors"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((msg, i) =>
              msg.role === "user"
                ? <UserBubble key={i} msg={msg} />
                : <AssistantBubble key={i} msg={msg} />
            )}
            <div ref={bottomRef} />
          </div>
        </div>

        {/* Input */}
        <div className="border-t border-zinc-800 px-4 py-4">
          <div className="mx-auto max-w-2xl">
            <div className="flex items-end gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-3 focus-within:border-zinc-600 focus-within:ring-1 focus-within:ring-zinc-700 transition-colors">
              <textarea
                ref={textareaRef}
                value={input}
                onChange={e => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={aiEnabled ? "Ask anything about your collected intelligence…" : "Enable AI mode in settings to chat"}
                disabled={!aiEnabled || sending}
                rows={1}
                className="flex-1 resize-none bg-transparent text-sm text-zinc-100 placeholder-zinc-600 outline-none disabled:cursor-not-allowed"
                style={{ maxHeight: 120, overflowY: "auto" }}
                onInput={e => {
                  const t = e.currentTarget;
                  t.style.height = "auto";
                  t.style.height = `${t.scrollHeight}px`;
                }}
              />
              <button
                onClick={() => void send(input)}
                disabled={!aiEnabled || sending || !input.trim()}
                className="shrink-0 rounded-lg bg-amber-500 px-3 py-1.5 text-sm font-medium text-zinc-900 hover:bg-amber-400 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                {sending ? "…" : "Send"}
              </button>
            </div>
            <p className="mt-1.5 text-center text-xs text-zinc-700">
              Shift+Enter for new line · Enter to send · Answers grounded in your collected stories
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
