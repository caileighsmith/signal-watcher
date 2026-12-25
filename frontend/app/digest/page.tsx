"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { DigestListItem, DigestResponse } from "@/lib/types";
import { api } from "@/lib/api";
import { useAI } from "@/lib/ai-context";

function minutesAgo(iso: string): string {
  const diff = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (diff < 1) return "just now";
  if (diff < 60) return `Written ${diff}m ago`;
  const h = Math.floor(diff / 60);
  if (h < 24) return `Written ${h}h ago`;
  return `Written ${Math.floor(h / 24)}d ago`;
}

const TOPIC_COLORS = ["#6aa5ff", "#f0b34a", "#4cc3d0", "#ec7fb0", "#4fbf8b", "#b79bff"];

export default function DigestPage() {
  const [digest, setDigest] = useState<DigestResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { aiEnabled } = useAI();

  const loadLatest = useCallback(async () => {
    try {
      const items: DigestListItem[] = await api.digest.history();
      if (items.length > 0) {
        const d = await api.digest.getById(items[0].id);
        setDigest(d);
      }
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    void loadLatest();
  }, [loadLatest]);

  async function generate() {
    setLoading(true);
    setError(null);
    try {
      const result = await api.digest.generate();
      setDigest(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(
        msg.includes("400")
          ? "No AI provider configured. Add an API key in Settings."
          : msg
      );
    } finally {
      setLoading(false);
    }
  }

  const digestWhen = digest ? minutesAgo(digest.generated_at) : "";

  return (
    <>
      <div className="bar">
        <h1>Digest</h1>
        {digestWhen && <span className="s f num">{digestWhen}</span>}
        <span className="sp" />
        <Link href="/settings" className="b g">
          Schedule to Slack
        </Link>
        {aiEnabled && (
          <button className="b" onClick={() => void generate()} disabled={loading}>
            <svg
              className="i"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M13 8a5 5 0 1 1-1.5-3.5M13 2v3h-3" />
            </svg>
            {loading ? "Refreshing…" : "Refresh"}
          </button>
        )}
      </div>

      <div className="scroll" style={{ flex: 1 }}>
        {!aiEnabled && (
          <div
            style={{
              maxWidth: 380,
              margin: "140px auto",
              textAlign: "center",
              padding: "0 20px",
            }}
          >
            <h2 style={{ fontSize: 16, fontWeight: 600 }}>The digest needs AI</h2>
            <p className="m" style={{ margin: "6px 0 16px" }}>
              AI features are off, so nothing is sent to a model. Your feed still updates.
            </p>
            <Link
              href="/settings"
              className="b p"
              style={{ display: "inline-flex", alignItems: "center" }}
            >
              Turn on AI features
            </Link>
          </div>
        )}

        {aiEnabled && !digest && !loading && (
          <div
            style={{
              maxWidth: 380,
              margin: "140px auto",
              textAlign: "center",
              padding: "0 20px",
            }}
          >
            <p className="m">No digest yet. Hit Refresh to generate your first one.</p>
          </div>
        )}

        {aiEnabled && loading && (
          <div style={{ maxWidth: 760, margin: "0 auto", padding: "40px 24px" }}>
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                style={{
                  height: 80,
                  borderRadius: 8,
                  background: "#17181a",
                  marginBottom: 12,
                  opacity: 0.6,
                }}
              />
            ))}
          </div>
        )}

        {aiEnabled && digest && !loading && (
          <article style={{ maxWidth: 760, margin: "0 auto", padding: "40px 24px" }}>
            <h2
              style={{
                fontSize: 26,
                lineHeight: "33px",
                fontWeight: 600,
                letterSpacing: "-.022em",
                margin: 0,
              }}
            >
              {new Date(digest.generated_at).toLocaleDateString("en-GB", {
                weekday: "long",
                day: "numeric",
                month: "long",
              })}
            </h2>
            <p className="m" style={{ margin: "4px 0 26px", fontSize: 15 }}>
              The last 24 hours, by topic.
            </p>
            {error && (
              <p style={{ color: "var(--danger-text)", marginBottom: 16 }}>{error}</p>
            )}
            {digest.topics.length === 0 ? (
              <p className="m">No stories in the last 24 hours for any watchlist topic.</p>
            ) : (
              digest.topics.map((item, i) => {
                const dot = TOPIC_COLORS[i % TOPIC_COLORS.length];
                return (
                  <section
                    key={item.topic + i}
                    style={{ padding: "28px 0", borderTop: "1px solid #1c1d20" }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <span className="dot" style={{ background: dot }} />
                      <h3
                        style={{
                          fontSize: 16,
                          fontWeight: 600,
                          letterSpacing: "-.01em",
                          margin: 0,
                        }}
                      >
                        {item.topic}
                      </h3>
                      <span className="s f num">{item.story_count} stories</span>
                    </div>
                    <p
                      style={{
                        marginTop: 8,
                        fontSize: 15,
                        lineHeight: "24px",
                        color: "#d6d8dc",
                      }}
                    >
                      {item.summary}
                    </p>
                    <Link
                      href={`/search?q=${encodeURIComponent(item.topic)}`}
                      className="b g"
                      style={{ display: "inline-flex", marginTop: 10 }}
                    >
                      Search stories →
                    </Link>
                  </section>
                );
              })
            )}
          </article>
        )}
      </div>
    </>
  );
}
