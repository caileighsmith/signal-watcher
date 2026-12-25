"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useAI } from "@/lib/ai-context";
import type { WatchlistEntry } from "@/lib/types";

const TOPIC_COLORS = ["#6aa5ff", "#f0b34a", "#4cc3d0", "#ec7fb0", "#4fbf8b", "#b79bff"];

function topicColor(i: number) {
  return TOPIC_COLORS[i % TOPIC_COLORS.length];
}

function Logo() {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, height: 32, padding: "0 4px 0 8px", marginBottom: 8, flexShrink: 0 }}>
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18">
        <rect x="1" y="10" width="4" height="7" rx="1.2" fill="#ff8a5c" />
        <rect x="7" y="6" width="4" height="11" rx="1.2" fill="#ff8a5c" />
        <rect x="13" y="1" width="4" height="16" rx="1.2" fill="#ff8a5c" />
      </svg>
      <span style={{ fontWeight: 600, whiteSpace: "nowrap", color: "#eeeff1" }}>Signal Watcher</span>
    </div>
  );
}

function IcoFeed() {
  return <svg className="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4h12M2 8h9M2 12h6" /></svg>;
}
function IcoSearch() {
  return <svg className="i" viewBox="0 0 16 16" aria-hidden="true"><circle cx="6.5" cy="6.5" r="4" /><path d="M11 11l3 3" /></svg>;
}
function IcoChat() {
  return <svg className="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 2h12v9H9l-3 3v-3H2z" /></svg>;
}
function IcoDigest() {
  return <svg className="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 2h10v12H3zM5 6h6M5 8.5h6M5 11h4" /></svg>;
}
function IcoGraph() {
  return <svg className="i" viewBox="0 0 16 16" aria-hidden="true"><circle cx="4" cy="12" r="1.5" /><circle cx="12" cy="4" r="1.5" /><circle cx="12" cy="12" r="1.5" /><path d="M5.4 11l5.2-5.6M6 12h4" /></svg>;
}
function IcoTimeline() {
  return <svg className="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8h12M5 5l3 3-3 3" /></svg>;
}
function IcoHeatmap() {
  return <svg className="i" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2" width="4" height="4" rx="1" /><rect x="8" y="2" width="4" height="4" rx="1" /><rect x="2" y="8" width="4" height="4" rx="1" /><rect x="8" y="8" width="4" height="4" rx="1" /></svg>;
}
function IcoSitrep() {
  return <svg className="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2h8v12H4zM6 6h4M6 8.5h4M6 11h2" /></svg>;
}
function IcoWatchlist() {
  return <svg className="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3a5 5 0 1 1 0 10A5 5 0 0 1 8 3zm0 2v3l2 1" /></svg>;
}
function IcoSources() {
  return <svg className="i" viewBox="0 0 16 16" aria-hidden="true"><ellipse cx="8" cy="4" rx="5" ry="2" /><path d="M3 8c0 1.1 2.24 2 5 2s5-.9 5-2M3 4v8c0 1.1 2.24 2 5 2s5-.9 5-2V4" /></svg>;
}
function IcoSettings() {
  return <svg className="i" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="2.5" /><path d="M8 1v2M8 13v2M1 8h2M13 8h2M2.9 2.9l1.4 1.4M11.7 11.7l1.4 1.4M2.9 13.1l1.4-1.4M11.7 4.3l1.4-1.4" /></svg>;
}
function IcoAdmin() {
  return <svg className="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2l5 2.3V8c0 2.9-2.1 5.6-5 6.3C5.1 13.6 3 10.9 3 8V4.3z" /></svg>;
}
function IcoAI() {
  return <svg className="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2l1.5 4.5L14 8l-4.5 1.5L8 14l-1.5-4.5L2 8l4.5-1.5z" /></svg>;
}

export function Sidebar() {
  const path = usePathname();
  const { aiEnabled, toggle, ready } = useAI();
  const [topics, setTopics] = useState<WatchlistEntry[]>([]);

  useEffect(() => {
    fetch("/api/watchlist")
      .then((r) => r.json())
      .then((d: unknown) => {
        if (Array.isArray(d)) setTopics(d as WatchlistEntry[]);
      })
      .catch(() => {});
  }, []);

  function active(href: string) {
    if (href === "/") return path === "/";
    return path.startsWith(href);
  }

  return (
    <nav className="side">
      <Logo />

      {/* Primary navigation */}
      <Link href="/" className={active("/") ? "on" : ""}>
        <IcoFeed /> Feed
      </Link>
      <Link href="/search" className={active("/search") ? "on" : ""}>
        <IcoSearch /> Search
      </Link>
      <Link href="/chat" className={active("/chat") ? "on" : ""}>
        <IcoChat /> Chat
      </Link>
      <Link href="/digest" className={active("/digest") ? "on" : ""}>
        <IcoDigest /> Digest
      </Link>

      {/* Intel section */}
      <div className="sec">Intel</div>
      <Link href="/intel/graph" className={active("/intel/graph") ? "on" : ""}>
        <IcoGraph /> Graph
      </Link>
      <Link href="/intel/timeline" className={active("/intel/timeline") ? "on" : ""}>
        <IcoTimeline /> Timeline
      </Link>
      <Link href="/intel/heatmap" className={active("/intel/heatmap") ? "on" : ""}>
        <IcoHeatmap /> Heatmap
      </Link>
      <Link href="/intel/sitrep" className={active("/intel/sitrep") ? "on" : ""}>
        <IcoSitrep /> Sitrep
      </Link>

      {/* Watchlist topics */}
      <div className="sec">Watchlist</div>
      {topics.map((entry, i) => (
        <Link
          key={entry.id}
          href={`/search?q=${encodeURIComponent(entry.name)}`}
          style={{ gap: 8 }}
        >
          <span className="dot" style={{ background: topicColor(i) }} />
          <span className="el" style={{ flex: 1, minWidth: 0 }}>{entry.name}</span>
        </Link>
      ))}
      <Link href="/watchlist" className={active("/watchlist") ? "on" : ""} style={{ gap: 8 }}>
        <IcoWatchlist />
        <span style={{ color: "inherit" }}>{topics.length === 0 ? "Watchlist" : "Manage"}</span>
      </Link>

      {/* System links pushed to bottom */}
      <div style={{ marginTop: "auto", display: "flex", flexDirection: "column", gap: 1 }}>
        <div className="sec" style={{ paddingTop: 10 }}>System</div>
        <Link href="/sources" className={active("/sources") ? "on" : ""}>
          <IcoSources /> Sources
        </Link>
        <Link href="/settings" className={active("/settings") ? "on" : ""}>
          <IcoSettings /> Settings
        </Link>
        <Link href="/admin" className={active("/admin") ? "on" : ""}>
          <IcoAdmin /> Admin
        </Link>
      </div>

      {/* AI features toggle */}
      {ready && (
        <button type="button" className="n" onClick={toggle} style={{ marginTop: 8 }}>
          <IcoAI />
          AI features
          <span className="c" style={{ color: aiEnabled ? "#ff8a5c" : "#8b8f97" }}>
            {aiEnabled ? "On" : "Off"}
          </span>
        </button>
      )}
    </nav>
  );
}
