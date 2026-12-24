"use client";
import { useState } from "react";
import Link from "next/link";
import type { DigestResponse, DigestTopicResult } from "@/lib/types";
import { api } from "@/lib/api";
import { useAI } from "@/lib/ai-context";

function minutesAgo(isoString: string): string {
  const diff = Math.floor((Date.now() - new Date(isoString).getTime()) / 60_000);
  if (diff < 1) return "just now";
  return `${diff} minute${diff !== 1 ? "s" : ""} ago`;
}

const plane: React.CSSProperties = {
  background: "var(--plane)",
  borderRadius: "var(--r-plane)",
  boxShadow: "0 1px 2px #00000066, 0 10px 30px -12px #00000080",
};

function DigestArticle({ item }: { item: DigestTopicResult }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 24, padding: "24px 0", borderBottom: "1px solid var(--line)" }}>
      {/* Left: topic label */}
      <div style={{ flex: "1 1 220px", minWidth: 0 }}>
        <h2 style={{ fontSize: 15, fontWeight: 600, margin: "0 0 4px" }}>{item.topic}</h2>
        <p style={{ fontSize: 13, color: "var(--ink-muted)", margin: 0 }}>
          {item.story_count} {item.story_count === 1 ? "story" : "stories"}
        </p>
      </div>
      {/* Right: summary */}
      <div style={{ flex: "999 1 460px", minWidth: 0 }}>
        <p style={{ fontSize: 14, lineHeight: 1.65, color: "var(--ink)", margin: "0 0 10px" }}>
          {item.summary}
        </p>
        <Link
          href={`/search?q=${encodeURIComponent(item.topic)}`}
          style={{ fontSize: 13, color: "var(--accent-ink)" }}
        >
          Open stories →
        </Link>
      </div>
    </div>
  );
}

export default function DigestPage() {
  const [digest, setDigest] = useState<DigestResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [digestTime, setDigestTime] = useState("");
  const [timeSaved, setTimeSaved] = useState(false);
  const { aiEnabled } = useAI();

  async function generate() {
    setLoading(true);
    setError(null);
    try {
      const result = await api.digest.generate();
      setDigest(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg.includes("400") ? "No AI provider configured. Add an API key in Settings." : msg);
    } finally {
      setLoading(false);
    }
  }

  async function saveTime() {
    try {
      await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ digest_slack_time: digestTime }),
      });
      setTimeSaved(true);
      setTimeout(() => setTimeSaved(false), 2000);
    } catch { /* ignore */ }
  }

  const topicCount = digest?.topics.length ?? 0;

  return (
    <div style={{ maxWidth: 1280, margin: "0 auto" }}>
      {/* Page header */}
      <div style={{ display: "flex", alignItems: "flex-start", gap: 12, marginBottom: 20 }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 600, margin: 0 }}>
            {digest ? `${topicCount} topic${topicCount !== 1 ? "s" : ""}, last 24 hours` : "Daily Digest"}
          </h1>
          {digest && (
            <p style={{ fontSize: 13, color: "var(--ink-muted)", margin: "4px 0 0" }}>
              Generated {minutesAgo(digest.generated_at)}
            </p>
          )}
        </div>
        <button
          onClick={() => void generate()}
          disabled={loading || !aiEnabled}
          className="btn-accent"
          style={{ marginLeft: "auto", whiteSpace: "nowrap" }}
        >
          {loading ? "Generating…" : digest ? "Generate again" : "Generate digest"}
        </button>
      </div>

      {error && (
        <div style={{
          ...plane, padding: 16, marginBottom: 20,
          border: "1px solid var(--danger-fill)", color: "var(--danger-text)",
        }}>
          {error}
        </div>
      )}

      {/* AI off state */}
      {!aiEnabled && !digest && (
        <div style={{ ...plane, padding: 24 }}>
          <p style={{ fontSize: 15, fontWeight: 500, margin: "0 0 8px" }}>The digest needs AI</p>
          <p style={{ fontSize: 14, color: "var(--ink-muted)", margin: 0 }}>
            Enable AI mode using the toggle in the top nav, then generate a digest.
          </p>
        </div>
      )}

      {/* Skeleton loading */}
      {loading && (
        <div style={{ ...plane, padding: 24 }}>
          {[1, 2, 3].map((i) => (
            <div key={i} style={{
              height: 80, borderRadius: "var(--r-plane)", background: "var(--plane-raised)",
              marginBottom: 12, opacity: 0.6,
            }} />
          ))}
        </div>
      )}

      {!loading && digest && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 20, alignItems: "flex-start" }}>
          {/* Articles section */}
          <section style={{ flex: "999 1 640px", minWidth: 0 }}>
            {digest.topics.length === 0 ? (
              <div style={{ ...plane, padding: "40px 24px", textAlign: "center", color: "var(--ink-muted)" }}>
                No stories in the last 24 hours for any watchlist topic.
              </div>
            ) : (
              <div style={{ ...plane, padding: "0 24px" }}>
                {digest.topics.map((item, i) => (
                  <DigestArticle key={item.topic + i} item={item} />
                ))}
              </div>
            )}
          </section>

          {/* Slack delivery aside */}
          <aside style={{ flex: "1 1 300px", minWidth: 0 }}>
            <div style={{ ...plane, padding: 20 }}>
              <h2 style={{ fontSize: 15, fontWeight: 600, margin: "0 0 16px" }}>Send it to Slack</h2>
              <label style={{ display: "block", fontSize: 13, color: "var(--ink-muted)", marginBottom: 6 }}>
                Daily time (UTC)
              </label>
              <input
                type="time"
                value={digestTime}
                onChange={(e) => setDigestTime(e.target.value)}
                className="field"
                style={{ marginBottom: 10 }}
              />
              <p style={{ fontSize: 12, color: "var(--ink-muted)", margin: "0 0 12px" }}>
                Leave empty to disable daily digest delivery.
              </p>
              <button
                onClick={() => void saveTime()}
                className="btn-accent"
                style={{ height: 32, padding: "0 16px", fontSize: 13 }}
              >
                {timeSaved ? "Saved!" : "Save"}
              </button>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
