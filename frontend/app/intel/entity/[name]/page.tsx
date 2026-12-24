"use client";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { useAI } from "@/lib/ai-context";
import { confidenceStyle } from "@/components/ConfidenceCell";

interface EntityStory {
  story_id: string;
  title: string;
  source_count: number;
  confidence: string;
  topic: string | null;
  updated_at: string;
  url: string | null;
}

interface RelatedEntity {
  name: string;
  type: string;
  co_occurrence: number;
}

interface EntityProfile {
  name: string;
  type: string;
  story_count: number;
  first_seen: string;
  last_seen: string;
  image_url: string | null;
  wikipedia_summary: string | null;
  ai_brief: string | null;
  stories: EntityStory[];
  related: RelatedEntity[];
}

const plane: React.CSSProperties = {
  background: "var(--plane)",
  borderRadius: "var(--r-plane)",
  boxShadow: "0 1px 2px #00000066, 0 10px 30px -12px #00000080",
};

const CONF_LABEL: Record<string, string> = {
  widely_reported: "Widely",
  multiple: "Multiple",
  unconfirmed: "Unconfirmed",
};

function timeAgo(iso: string): string {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

const ENTITY_COLORS: Record<string, string> = {
  person: "#9dc0ff",
  org: "#a5c5c9",
  place: "#b8a4d4",
  default: "#7a838b",
};

export default function EntityPage() {
  const params = useParams();
  const { aiEnabled } = useAI();
  const name = decodeURIComponent(params.name as string);
  const [profile, setProfile] = useState<EntityProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [enriching, setEnriching] = useState(false);
  const [enrichError, setEnrichError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    fetch(`/api/intel/entity/${encodeURIComponent(name)}`)
      .then((r) => r.json())
      .then((d: EntityProfile) => { setProfile(d); setLoading(false); })
      .catch(() => setLoading(false));
  }, [name]);

  async function enrich() {
    if (!aiEnabled) return;
    setEnriching(true);
    setEnrichError(null);
    try {
      const r = await fetch(`/api/intel/entity/${encodeURIComponent(name)}/enrich`, { method: "POST" });
      if (!r.ok) {
        const d = await r.json() as { detail?: string };
        throw new Error(d.detail ?? "Unknown error");
      }
      const d = await r.json() as EntityProfile;
      setProfile(d);
    } catch (err) {
      setEnrichError(err instanceof Error ? err.message : String(err));
    } finally {
      setEnriching(false);
    }
  }

  const thBase: React.CSSProperties = {
    padding: "8px 16px", fontSize: 12, fontWeight: 500, color: "var(--ink-muted)",
    borderBottom: "1px solid var(--line)", textAlign: "left" as const,
    background: "var(--plane-raised)", whiteSpace: "nowrap" as const,
  };
  const tdBase: React.CSSProperties = {
    padding: "10px 16px", borderBottom: "1px solid var(--line)", verticalAlign: "middle" as const,
  };

  if (loading) {
    return (
      <div style={{ maxWidth: 1280, margin: "0 auto" }}>
        <div style={{ ...plane, padding: 32, textAlign: "center", color: "var(--ink-muted)" }}>Loading…</div>
      </div>
    );
  }

  if (!profile) {
    return (
      <div style={{ maxWidth: 1280, margin: "0 auto" }}>
        <Link href="/intel/graph" style={{ fontSize: 13, color: "var(--accent-ink)" }}>← Back to graph</Link>
        <div style={{ ...plane, padding: 32, marginTop: 16, textAlign: "center", color: "var(--ink-muted)" }}>
          Entity not found.
        </div>
      </div>
    );
  }

  const entityColor = ENTITY_COLORS[profile.type] ?? ENTITY_COLORS.default;

  return (
    <div style={{ maxWidth: 1280, margin: "0 auto" }}>
      <div style={{ marginBottom: 16 }}>
        <Link href="/intel/graph" style={{ fontSize: 13, color: "var(--accent-ink)" }}>← Back to graph</Link>
      </div>

      {/* Profile header */}
      <div style={{ ...plane, padding: 24, marginBottom: 20 }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 20, alignItems: "flex-start" }}>
          {/* Photo or placeholder */}
          <div style={{
            width: 72, height: 72, borderRadius: "var(--r-plane)", flexShrink: 0, overflow: "hidden",
            background: "var(--plane-sunk)", display: "flex", alignItems: "center", justifyContent: "center",
          }}>
            {profile.image_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={profile.image_url} alt={profile.name} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
            ) : (
              <span style={{ fontSize: 32, color: entityColor, fontWeight: 700 }}>{profile.name[0]?.toUpperCase()}</span>
            )}
          </div>

          <div style={{ flex: 1 }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap", marginBottom: 4 }}>
              <h1 style={{ fontSize: 24, fontWeight: 700, margin: 0 }}>{profile.name}</h1>
              <span style={{
                fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: "var(--r-pill)",
                background: entityColor + "33", color: entityColor, textTransform: "capitalize",
              }}>
                {profile.type}
              </span>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 16, fontSize: 13, color: "var(--ink-muted)" }}>
              <span><strong style={{ color: "var(--ink)", fontSize: 17, fontWeight: 600 }}>{profile.story_count}</strong> stories</span>
              <span>First seen {timeAgo(profile.first_seen)}</span>
              <span>Last seen {timeAgo(profile.last_seen)}</span>
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
            <Link
              href={`/search?q=${encodeURIComponent(profile.name)}`}
              className="btn-ghost"
              style={{ height: 36, padding: "0 16px", fontSize: 13, lineHeight: "36px", textDecoration: "none" }}
            >
              Search stories
            </Link>
            {aiEnabled && (
              <button
                onClick={() => void enrich()}
                disabled={enriching}
                className="btn-accent"
                style={{ height: 36, padding: "0 16px", fontSize: 13 }}
              >
                {enriching ? "Enriching…" : "Enrich with AI"}
              </button>
            )}
          </div>
        </div>

        {enrichError && (
          <div style={{ marginTop: 12, fontSize: 13, color: "var(--danger-text)", padding: "8px 12px", background: "rgba(201,52,67,0.1)", borderRadius: "var(--r-plane)" }}>
            {enrichError}
          </div>
        )}
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 20, alignItems: "flex-start" }}>
        {/* Stories table */}
        <section style={{ flex: "999 1 600px", minWidth: 0 }}>
          {/* Wikipedia / AI brief */}
          {(profile.wikipedia_summary || profile.ai_brief) && (
            <div style={{ ...plane, padding: 20, marginBottom: 20 }}>
              {profile.wikipedia_summary && (
                <p style={{ fontSize: 14, lineHeight: 1.7, color: "var(--ink)", margin: "0 0 12px" }}>
                  {profile.wikipedia_summary}
                </p>
              )}
              {profile.ai_brief && (
                <>
                  <div style={{ fontSize: 12, fontWeight: 600, color: "var(--ink-muted)", textTransform: "uppercase" as const, letterSpacing: "0.08em", marginBottom: 8 }}>
                    AI brief
                  </div>
                  <p style={{ fontSize: 14, lineHeight: 1.7, color: "var(--ink)", margin: 0 }}>
                    {profile.ai_brief}
                  </p>
                  <p style={{ fontSize: 11, color: "var(--ink-muted)", margin: "8px 0 0" }}>AI-generated. Verify independently.</p>
                </>
              )}
            </div>
          )}

          <div style={{ ...plane, overflow: "hidden" }}>
            <div style={{ overflowX: "auto" }}>
              <table className="feed-table">
                <thead>
                  <tr>
                    <th style={thBase}>Story</th>
                    <th style={{ ...thBase, width: 80, textAlign: "right" as const }}>Sources</th>
                    <th style={{ ...thBase, width: 100 }}>Confidence</th>
                    <th style={{ ...thBase, width: 90 }}>Topic</th>
                    <th style={{ ...thBase, width: 80, textAlign: "right" as const }}>Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {profile.stories.length === 0 ? (
                    <tr>
                      <td colSpan={5} style={{ ...tdBase, textAlign: "center", color: "var(--ink-muted)" }}>
                        No stories found.
                      </td>
                    </tr>
                  ) : (
                    profile.stories.map((s) => (
                      <tr key={s.story_id}>
                        <td style={tdBase}>
                          {s.url ? (
                            <a href={s.url} target="_blank" rel="noreferrer" style={{ color: "var(--ink)", textDecoration: "none", fontSize: 14 }}>
                              {s.title}
                            </a>
                          ) : (
                            <span style={{ fontSize: 14 }}>{s.title}</span>
                          )}
                        </td>
                        <td style={{ ...tdBase, textAlign: "right" as const }}>
                          <span style={{ fontSize: 17, fontWeight: 600 }}>{s.source_count}</span>
                        </td>
                        <td style={tdBase}>
                          <span style={{
                            ...confidenceStyle(s.confidence),
                            fontSize: 12, fontWeight: 600, padding: "2px 8px",
                            borderRadius: "var(--r-pill)",
                          }}>
                            {CONF_LABEL[s.confidence] ?? s.confidence}
                          </span>
                        </td>
                        <td style={{ ...tdBase, fontSize: 13, color: "var(--ink-muted)" }}>
                          {s.topic ?? "—"}
                        </td>
                        <td style={{ ...tdBase, fontSize: 13, color: "var(--ink-muted)", textAlign: "right" as const, whiteSpace: "nowrap" as const }}>
                          {timeAgo(s.updated_at)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* Related entities aside */}
        <aside style={{ flex: "1 1 280px", minWidth: 0 }}>
          <div style={{ ...plane, padding: 20 }}>
            <h2 style={{ fontSize: 13, fontWeight: 600, color: "var(--ink-muted)", textTransform: "uppercase" as const, letterSpacing: "0.08em", margin: "0 0 14px" }}>
              Often appears with
            </h2>
            {profile.related.length === 0 ? (
              <p style={{ fontSize: 13, color: "var(--ink-muted)", margin: 0 }}>No co-occurring entities yet.</p>
            ) : (
              <div>
                {profile.related.slice(0, 10).map((rel) => {
                  const col = ENTITY_COLORS[rel.type] ?? ENTITY_COLORS.default;
                  return (
                    <Link
                      key={rel.name}
                      href={`/intel/entity/${encodeURIComponent(rel.name)}`}
                      style={{ textDecoration: "none" }}
                    >
                      <div style={{
                        display: "flex", justifyContent: "space-between", alignItems: "center",
                        padding: "8px 10px", borderRadius: "var(--r-plane)", marginBottom: 4,
                        cursor: "pointer",
                      }}
                        onMouseEnter={(e) => ((e.currentTarget as HTMLDivElement).style.background = "var(--plane-raised)")}
                        onMouseLeave={(e) => ((e.currentTarget as HTMLDivElement).style.background = "transparent")}
                      >
                        <div>
                          <div style={{ fontSize: 14, fontWeight: 500, color: "var(--ink)" }}>{rel.name}</div>
                          <div style={{ fontSize: 11, color: col, textTransform: "capitalize" }}>{rel.type}</div>
                        </div>
                        <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>{rel.co_occurrence}×</span>
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
