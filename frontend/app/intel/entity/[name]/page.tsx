"use client";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { useAI } from "@/lib/ai-context";
import { confidenceStyle } from "@/components/ConfidenceCell";

// Shape from GET /api/intel/entity/{name}
interface EntityStory {
  id: number;
  headline: string;
  source_count: number;
  confidence: string;
  first_seen_at: string;
  updated_at: string;
}

interface CooccurringEntity {
  name: string;
  type: string;
  count: number;
}

interface EntityProfile {
  name: string;
  type: string;
  story_count: number;
  stories: EntityStory[];
  cooccurring: CooccurringEntity[];
  daily_counts: { day: string; count: number }[];
  tags: { tag: string; count: number }[];
}

// Shape from GET /api/intel/entity/{name}/enrich
interface EntityEnrichment {
  entity_name: string;
  entity_type: string;
  wikipedia_summary: string;
  wikipedia_image: string;
  wikipedia_url: string;
  ddg_abstract: string;
  ddg_image: string;
  ai_brief: string;
  is_stale: boolean;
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

function entityColor(type: string) {
  return ENTITY_COLORS[type] ?? ENTITY_COLORS.default;
}

export default function EntityPage() {
  const params = useParams();
  const { aiEnabled } = useAI();
  const name = decodeURIComponent(params.name as string);

  const [profile, setProfile] = useState<EntityProfile | null>(null);
  const [enrichment, setEnrichment] = useState<EntityEnrichment | null>(null);
  const [loading, setLoading] = useState(true);
  const [enriching, setEnriching] = useState(false);
  const [enrichError, setEnrichError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    fetch(`/api/intel/entity/${encodeURIComponent(name)}`)
      .then((r) => r.json())
      .then((d: EntityProfile) => {
        setProfile(d);
        setLoading(false);
      })
      .catch(() => setLoading(false));

    // Fetch cached enrichment (GET — no AI call, just cached data)
    fetch(`/api/intel/entity/${encodeURIComponent(name)}/enrich`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: EntityEnrichment | null) => { if (d) setEnrichment(d); })
      .catch(() => {});
  }, [name]);

  async function triggerEnrich() {
    if (!aiEnabled) return;
    setEnriching(true);
    setEnrichError(null);
    try {
      // GET with refresh=true forces a fresh fetch + AI brief
      const r = await fetch(`/api/intel/entity/${encodeURIComponent(name)}/enrich?refresh=true`);
      if (!r.ok) {
        const d = await r.json() as { detail?: string };
        throw new Error(d.detail ?? "Unknown error");
      }
      const d = await r.json() as EntityEnrichment;
      setEnrichment(d);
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
      <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--ink-muted)" }}>
        Loading…
      </div>
    );
  }

  if (!profile) {
    return (
      <>
        <div className="bar">
          <Link href="/intel/graph" style={{ fontSize: 13, color: "var(--accent-ink)" }}>← Graph</Link>
          <h1 style={{ fontSize: 13, fontWeight: 500, margin: 0 }}>Entity not found</h1>
        </div>
        <div className="scroll" style={{ flex: 1, padding: "16px", color: "var(--ink-muted)" }}>
          Entity not found.
        </div>
      </>
    );
  }

  const col = entityColor(profile.type);
  const image = enrichment?.wikipedia_image || enrichment?.ddg_image || null;
  const summary = enrichment?.wikipedia_summary || enrichment?.ddg_abstract || null;
  const cooccurring = profile.cooccurring ?? [];

  return (
    <>
      <div className="bar">
        <Link href="/intel/graph" style={{ fontSize: 13, color: "var(--accent-ink)" }}>← Graph</Link>
        <span style={{ color: "var(--ink-muted)" }}>/</span>
        <h1 style={{ fontSize: 13, fontWeight: 500, margin: 0 }}>{profile.name}</h1>
      </div>
      <div className="scroll" style={{ flex: 1, padding: "16px" }}>

      {/* Profile header */}
      <div style={{ ...plane, padding: 24, marginBottom: 20 }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 20, alignItems: "flex-start" }}>
          {/* Photo or initial */}
          <div style={{
            width: 72, height: 72, borderRadius: "var(--r-plane)", flexShrink: 0, overflow: "hidden",
            background: "var(--plane-sunk)", display: "flex", alignItems: "center", justifyContent: "center",
          }}>
            {image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={image} alt={profile.name} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
            ) : (
              <span style={{ fontSize: 32, color: col, fontWeight: 700 }}>
                {profile.name[0]?.toUpperCase()}
              </span>
            )}
          </div>

          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap", marginBottom: 4 }}>
              <h1 style={{ fontSize: 24, fontWeight: 700, margin: 0 }}>{profile.name}</h1>
              <span style={{
                fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: "var(--r-pill)",
                background: col + "33", color: col, textTransform: "capitalize",
              }}>
                {profile.type}
              </span>
            </div>
            <div style={{ fontSize: 13, color: "var(--ink-muted)" }}>
              <strong style={{ color: "var(--ink)", fontSize: 17, fontWeight: 600 }}>{profile.story_count}</strong>
              {" "}stories in the last 30 days
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, flexShrink: 0, flexWrap: "wrap" }}>
            <Link
              href={`/search?q=${encodeURIComponent(profile.name)}`}
              className="btn-ghost"
              style={{ height: 36, padding: "0 16px", fontSize: 13, lineHeight: "36px", textDecoration: "none" }}
            >
              Search stories
            </Link>
            {aiEnabled && (
              <button
                onClick={() => void triggerEnrich()}
                disabled={enriching}
                className="btn-accent"
                style={{ height: 36, padding: "0 16px", fontSize: 13 }}
              >
                {enriching ? "Enriching…" : enrichment ? "Refresh AI brief" : "Enrich with AI"}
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
        {/* Main column */}
        <section style={{ flex: "999 1 600px", minWidth: 0 }}>
          {/* Wikipedia / AI brief */}
          {(summary || enrichment?.ai_brief) && (
            <div style={{ ...plane, padding: 20, marginBottom: 20 }}>
              {summary && (
                <p style={{ fontSize: 14, lineHeight: 1.75, color: "var(--ink)", margin: enrichment?.ai_brief ? "0 0 16px" : 0 }}>
                  {summary}
                </p>
              )}
              {enrichment?.wikipedia_url && (
                <a href={enrichment.wikipedia_url} target="_blank" rel="noreferrer"
                  style={{ fontSize: 13, color: "var(--accent-ink)", display: "block", marginBottom: enrichment.ai_brief ? 16 : 0 }}>
                  Wikipedia →
                </a>
              )}
              {enrichment?.ai_brief && (
                <>
                  <div style={{ fontSize: 12, fontWeight: 600, color: "var(--ink-muted)", textTransform: "uppercase" as const, letterSpacing: "0.08em", marginBottom: 8, paddingTop: summary ? 16 : 0, borderTop: summary ? "1px solid var(--line)" : "none" }}>
                    AI brief
                  </div>
                  <p style={{ fontSize: 14, lineHeight: 1.75, color: "var(--ink)", margin: 0 }}>
                    {enrichment.ai_brief}
                  </p>
                  <p style={{ fontSize: 11, color: "var(--ink-muted)", margin: "8px 0 0" }}>
                    AI-generated. Verify independently.
                  </p>
                </>
              )}
            </div>
          )}

          {/* Stories table */}
          <div style={{ ...plane, overflow: "hidden" }}>
            <div style={{ overflowX: "auto" }}>
              <table className="feed-table">
                <thead>
                  <tr>
                    <th style={thBase}>Story</th>
                    <th style={{ ...thBase, width: 80, textAlign: "right" as const }}>Sources</th>
                    <th style={{ ...thBase, width: 100 }}>Confidence</th>
                    <th style={{ ...thBase, width: 80, textAlign: "right" as const }}>Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {profile.stories.length === 0 ? (
                    <tr>
                      <td colSpan={4} style={{ ...tdBase, textAlign: "center", color: "var(--ink-muted)" }}>
                        No stories in the last 30 days.
                      </td>
                    </tr>
                  ) : (
                    profile.stories.map((s) => (
                      <tr key={s.id}>
                        <td style={tdBase}>
                          <span style={{ fontSize: 14 }}>{s.headline}</span>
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

        {/* Co-occurring entities aside */}
        <aside style={{ flex: "1 1 260px", minWidth: 0 }}>
          <div style={{ ...plane, padding: 20 }}>
            <h2 style={{ fontSize: 13, fontWeight: 600, color: "var(--ink-muted)", textTransform: "uppercase" as const, letterSpacing: "0.08em", margin: "0 0 14px" }}>
              Often appears with
            </h2>
            {cooccurring.length === 0 ? (
              <p style={{ fontSize: 13, color: "var(--ink-muted)", margin: 0 }}>
                No co-occurring entities yet.
              </p>
            ) : (
              cooccurring.map((rel) => {
                const relCol = entityColor(rel.type);
                return (
                  <Link
                    key={rel.name}
                    href={`/intel/entity/${encodeURIComponent(rel.name)}`}
                    style={{ textDecoration: "none", display: "block" }}
                  >
                    <div
                      style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "7px 8px", borderRadius: "var(--r-plane)", marginBottom: 2 }}
                      onMouseEnter={(e) => ((e.currentTarget as HTMLDivElement).style.background = "var(--plane-raised)")}
                      onMouseLeave={(e) => ((e.currentTarget as HTMLDivElement).style.background = "transparent")}
                    >
                      <div>
                        <div style={{ fontSize: 14, fontWeight: 500, color: "var(--ink)" }}>{rel.name}</div>
                        <div style={{ fontSize: 11, color: relCol, textTransform: "capitalize" }}>{rel.type}</div>
                      </div>
                      <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>{rel.count}×</span>
                    </div>
                  </Link>
                );
              })
            )}
          </div>

          {/* Tags */}
          {profile.tags.length > 0 && (
            <div style={{ ...plane, padding: 20, marginTop: 16 }}>
              <h2 style={{ fontSize: 13, fontWeight: 600, color: "var(--ink-muted)", textTransform: "uppercase" as const, letterSpacing: "0.08em", margin: "0 0 12px" }}>
                Story tags
              </h2>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {profile.tags.map((t) => (
                  <span key={t.tag} style={{ fontSize: 12, padding: "2px 8px", borderRadius: "var(--r-pill)", background: "var(--plane-raised)", color: "var(--ink-muted)" }}>
                    {t.tag} <strong style={{ color: "var(--ink)" }}>{t.count}</strong>
                  </span>
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>
      </div>
    </>
  );
}
