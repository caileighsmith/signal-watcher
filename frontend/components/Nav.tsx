"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAI } from "@/lib/ai-context";

const LINKS = [
  { href: "/", label: "Live Feed" },
  { href: "/search", label: "Search" },
  { href: "/watchlist", label: "Watchlist" },
  { href: "/chat", label: "Chat" },
  { href: "/digest", label: "Digest" },
  { href: "/sources", label: "Sources" },
  { href: "/settings", label: "Settings" },
  { href: "/admin", label: "Admin" },
];

const INTEL_LINKS = [
  { href: "/intel/graph", label: "Graph" },
  { href: "/intel/timeline", label: "Timeline" },
  { href: "/intel/heatmap", label: "Heatmap" },
  { href: "/intel/sitrep", label: "Sitrep" },
];

export function Nav() {
  const path = usePathname();
  const isIntel = path.startsWith("/intel");
  const { aiEnabled, toggle, ready } = useAI();

  return (
    <nav className="border-b border-zinc-800 bg-zinc-900">
      <div className="mx-auto max-w-5xl px-4">
        <div className="flex items-center gap-6 py-3">
          <span className="font-bold text-white tracking-tight">Signal Watcher</span>
          {LINKS.map(({ href, label }) => (
            <Link
              key={href}
              href={href}
              className={`text-sm ${
                path === href
                  ? "text-white font-medium"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {label}
            </Link>
          ))}
          <Link
            href="/intel/graph"
            className={`text-sm ${
              isIntel ? "text-amber-400 font-medium" : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Intel ↗
          </Link>

          {/* AI toggle — far right */}
          <button
            onClick={toggle}
            disabled={!ready}
            className={`ml-auto flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors ${
              aiEnabled
                ? "bg-amber-500/15 text-amber-400 hover:bg-amber-500/25"
                : "bg-zinc-800 text-zinc-500 hover:bg-zinc-700 hover:text-zinc-400"
            } disabled:opacity-40`}
            title={aiEnabled ? "AI features on — click to disable" : "AI features off — click to enable"}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${aiEnabled ? "bg-amber-400" : "bg-zinc-600"}`} />
            AI
          </button>
        </div>
        {isIntel && (
          <div className="flex items-center gap-4 pb-2 border-t border-zinc-800 pt-2">
            <span className="text-xs text-zinc-600 uppercase tracking-wider">Intel</span>
            {INTEL_LINKS.map(({ href, label }) => (
              <Link
                key={href}
                href={href}
                className={`text-sm ${
                  path === href
                    ? "text-amber-400 font-medium"
                    : "text-zinc-500 hover:text-zinc-300"
                }`}
              >
                {label}
              </Link>
            ))}
          </div>
        )}
      </div>
    </nav>
  );
}
