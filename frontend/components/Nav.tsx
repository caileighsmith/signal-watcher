"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useAI } from "@/lib/ai-context";

const PRIMARY_LINKS = [
  { href: "/",          label: "Feed" },
  { href: "/search",    label: "Search" },
  { href: "/watchlist", label: "Watchlist" },
  { href: "/intel/graph", label: "Intel" },
  { href: "/digest",    label: "Digest" },
];

const MORE_LINKS = [
  { href: "/chat",     label: "Chat" },
  { href: "/sources",  label: "Sources" },
  { href: "/settings", label: "Settings" },
  { href: "/admin",    label: "Admin" },
];

const INTEL_LINKS = [
  { href: "/intel/graph",    label: "Graph" },
  { href: "/intel/timeline", label: "Timeline" },
  { href: "/intel/heatmap",  label: "Heatmap" },
  { href: "/intel/sitrep",   label: "Sitrep" },
  { href: "/intel/map",      label: "Map" },
];

const BOTTOM_LINKS = [
  { href: "/",          label: "Feed" },
  { href: "/search",    label: "Search" },
  { href: "/watchlist", label: "Watchlist" },
];

function ChevronDown() {
  return (
    <svg
      aria-hidden="true"
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

export function Nav() {
  const path = usePathname();
  const isIntel = path.startsWith("/intel");
  const { aiEnabled, toggle, ready } = useAI();

  const [moreOpen, setMoreOpen] = useState(false);
  const [phoneMoreOpen, setPhoneMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);

  // Close More dropdown on outside click
  useEffect(() => {
    if (!moreOpen) return;
    function handler(e: MouseEvent) {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) {
        setMoreOpen(false);
      }
    }
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [moreOpen]);

  // Close More when route changes
  useEffect(() => {
    setMoreOpen(false);
    setPhoneMoreOpen(false);
  }, [path]);

  function isActive(href: string) {
    if (href === "/") return path === "/";
    if (href === "/intel/graph") return isIntel;
    return path === href || path.startsWith(href + "/");
  }

  const moreIsActive = MORE_LINKS.some((l) => isActive(l.href));

  return (
    <>
      {/* ── Desktop nav (hidden on small screens) ─────────────── */}
      <header
        className="relative z-20 hidden flex-wrap items-start justify-between gap-3 md:flex"
        style={{ marginBottom: 20 }}
      >
        {/* Left: glass pill with brand + primary links + More */}
        <div className="relative" ref={moreRef}>
          <nav
            className="glass flex flex-wrap items-center gap-1"
            style={{ padding: 4, borderRadius: "var(--r-panel)" }}
            aria-label="Main"
          >
            <span
              style={{
                padding: "0 16px 0 14px",
                fontSize: 17,
                lineHeight: "40px",
                fontWeight: 600,
                letterSpacing: "-0.01em",
                whiteSpace: "nowrap",
              }}
            >
              Signal Watcher
            </span>

            {PRIMARY_LINKS.map(({ href, label }) => {
              const active = isActive(href);
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  style={{
                    padding: "10px 16px",
                    borderRadius: "var(--r-pill)",
                    background: active ? "var(--glass-selected)" : "transparent",
                    color: "var(--ink)",
                    textDecoration: "none",
                    fontWeight: 500,
                    whiteSpace: "nowrap",
                  }}
                >
                  {label}
                </Link>
              );
            })}

            <button
              type="button"
              onClick={() => setMoreOpen((v) => !v)}
              aria-expanded={moreOpen}
              aria-haspopup="menu"
              style={{
                display: "flex",
                alignItems: "center",
                gap: 4,
                height: 40,
                padding: "0 14px 0 16px",
                border: 0,
                borderRadius: "var(--r-pill)",
                background: moreIsActive ? "var(--glass-selected)" : "transparent",
                color: "var(--ink)",
                fontWeight: 500,
                whiteSpace: "nowrap",
              }}
            >
              More <ChevronDown />
            </button>
          </nav>

          {/* More dropdown */}
          {moreOpen && (
            <div
              role="menu"
              style={{
                position: "absolute",
                top: "calc(100% + 8px)",
                left: 0,
                width: 200,
                boxSizing: "border-box",
                padding: 8,
                display: "flex",
                flexDirection: "column",
                borderRadius: "var(--r-panel)",
                background: "var(--plane)",
                border: "1px solid #ffffff24",
                boxShadow: "0 2px 6px #00000040, 0 16px 40px -10px #00000099",
                zIndex: 30,
              }}
            >
              {MORE_LINKS.map(({ href, label }) => {
                const active = isActive(href);
                return (
                  <Link
                    key={href}
                    href={href}
                    role="menuitem"
                    aria-current={active ? "page" : undefined}
                    style={{
                      padding: "10px 14px",
                      borderRadius: "var(--r-plane)",
                      background: active ? "var(--plane-raised)" : "transparent",
                      color: "var(--ink)",
                      textDecoration: "none",
                      fontWeight: 500,
                    }}
                  >
                    {label}
                  </Link>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: live status + AI toggle */}
        <div
          className="glass flex items-center gap-1"
          style={{ padding: 4, borderRadius: "var(--r-pill)" }}
        >
          <span
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "0 12px",
              whiteSpace: "nowrap",
            }}
          >
            <span
              aria-hidden="true"
              style={{
                width: 8,
                height: 8,
                borderRadius: "50%",
                background: "var(--conf-widely-bg)",
                flexShrink: 0,
              }}
            />
            Live
          </span>
          <button
            type="button"
            onClick={toggle}
            disabled={!ready}
            aria-pressed={aiEnabled}
            style={{
              height: 40,
              padding: "0 16px",
              border: 0,
              borderRadius: "var(--r-pill)",
              background: "var(--glass-selected)",
              color: "var(--ink)",
              fontWeight: 500,
              opacity: ready ? 1 : 0.4,
              cursor: ready ? "pointer" : "not-allowed",
              whiteSpace: "nowrap",
            }}
          >
            {aiEnabled ? "AI on" : "AI off"}
          </button>
        </div>
      </header>

      {/* ── Intel sub-nav (desktop, shown when on /intel/*) ───── */}
      {isIntel && (
        <nav
          className="relative z-10 mb-4 hidden items-center gap-1 md:flex"
          aria-label="Intel"
        >
          {INTEL_LINKS.map(({ href, label }) => {
            const active = path === href;
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                style={{
                  padding: "6px 14px",
                  borderRadius: "var(--r-pill)",
                  background: active ? "var(--glass-selected)" : "transparent",
                  color: active ? "var(--ink)" : "var(--ink-muted)",
                  textDecoration: "none",
                  fontWeight: 500,
                  fontSize: 13,
                }}
              >
                {label}
              </Link>
            );
          })}
        </nav>
      )}

      {/* ── Phone bottom bar ──────────────────────────────────── */}
      <nav
        className="glass fixed bottom-5 left-5 right-5 z-30 flex gap-1 md:hidden"
        style={{ padding: 4, borderRadius: "var(--r-pill)" }}
        aria-label="Main"
      >
        {BOTTOM_LINKS.map(({ href, label }) => {
          const active = isActive(href);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              style={{
                flex: 1,
                padding: "12px 0",
                borderRadius: "var(--r-pill)",
                background: active ? "var(--glass-selected)" : "transparent",
                color: "var(--ink)",
                textAlign: "center",
                textDecoration: "none",
                fontWeight: 500,
                fontSize: 14,
              }}
            >
              {label}
            </Link>
          );
        })}

        <button
          type="button"
          onClick={() => setPhoneMoreOpen((v) => !v)}
          aria-expanded={phoneMoreOpen}
          aria-haspopup="menu"
          style={{
            flex: 1,
            padding: "12px 0",
            border: 0,
            borderRadius: "var(--r-pill)",
            background: (phoneMoreOpen || moreIsActive) ? "var(--glass-selected)" : "transparent",
            color: "var(--ink)",
            fontWeight: 500,
            fontSize: 14,
          }}
        >
          More
        </button>
      </nav>

      {/* Phone More sheet */}
      {phoneMoreOpen && (
        <div
          className="fixed inset-0 z-40 md:hidden"
          onClick={() => setPhoneMoreOpen(false)}
        >
          <nav
            className="absolute bottom-20 left-5 right-5"
            style={{
              padding: 8,
              borderRadius: "var(--r-panel)",
              background: "var(--plane)",
              border: "1px solid #ffffff24",
              boxShadow: "0 2px 6px #00000040, 0 16px 40px -10px #00000099",
            }}
            aria-label="More"
            onClick={(e) => e.stopPropagation()}
          >
            {[...MORE_LINKS, { href: "/intel/graph", label: "Intel" }, { href: "/digest", label: "Digest" }].map(({ href, label }) => {
              const active = isActive(href);
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  style={{
                    display: "block",
                    padding: "10px 14px",
                    borderRadius: "var(--r-plane)",
                    background: active ? "var(--plane-raised)" : "transparent",
                    color: "var(--ink)",
                    textDecoration: "none",
                    fontWeight: 500,
                  }}
                >
                  {label}
                </Link>
              );
            })}
          </nav>
        </div>
      )}
    </>
  );
}
