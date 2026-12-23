"use client";
import { useEffect, useState } from "react";

import type { SourceHealth } from "@/lib/types";
import { api } from "@/lib/api";

function timeAgo(iso: string | null): string {
  if (!iso) return "never";
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function statusColor(s: SourceHealth): string {
  if (!s.enabled) return "bg-zinc-700";
  const hasRecentError =
    s.last_error &&
    (!s.last_success_at ||
      new Date(s.last_error_at ?? 0) > new Date(s.last_success_at));
  if (hasRecentError) return "bg-red-500";
  if (!s.last_success_at) return "bg-zinc-600";
  const minsAgo = (Date.now() - new Date(s.last_success_at).getTime()) / 60_000;
  const threshold = s.poll_interval ? (s.poll_interval / 60) * 2.5 : 10;
  return minsAgo <= threshold ? "bg-green-500" : "bg-yellow-500";
}

function pollLabel(s: SourceHealth): string {
  if (!s.enabled) return "Disabled";
  if (s.poll_interval === null) return "Stream";
  return `Every ${s.poll_interval / 60}m`;
}

export default function SourcesPage() {
  const [sources, setSources] = useState<SourceHealth[]>([]);
  const [lastRefreshed, setLastRefreshed] = useState<Date | null>(null);

  function load() {
    api.sources.list().then((data) => {
      setSources(data);
      setLastRefreshed(new Date());
    });
  }

  useEffect(() => {
    load();
    const id = setInterval(load, 30_000);
    return () => clearInterval(id);
  }, []);

  return (
    <div>
      <div className="mb-6 flex items-center gap-3">
        <h1 className="text-lg font-semibold">Sources</h1>
        {lastRefreshed && (
          <span className="ml-auto text-xs text-zinc-600">
            Refreshed {timeAgo(lastRefreshed.toISOString())} · auto-updates every 30s
          </span>
        )}
      </div>

      <div className="space-y-3">
        {sources.map((s) => (
          <div key={s.source_id} className="rounded-lg bg-zinc-900 p-4">
            <div className="flex items-start gap-3">
              {/* Status dot */}
              <span
                className={`mt-1 h-2.5 w-2.5 flex-shrink-0 rounded-full ${statusColor(s)}`}
                title={s.enabled ? (s.last_error ?? "OK") : "Disabled"}
              />

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="font-medium text-zinc-100">{s.source_name}</span>
                  <span className="text-xs text-zinc-500">{pollLabel(s)}</span>
                  <span className="ml-auto text-xs text-zinc-500">
                    {s.items_total.toLocaleString()} total ·{" "}
                    {s.items_last_hour.toLocaleString()}/hr
                  </span>
                </div>

                <div className="mt-1 text-xs text-zinc-500">
                  Last success:{" "}
                  <span className={s.last_success_at ? "text-zinc-400" : ""}>
                    {timeAgo(s.last_success_at)}
                  </span>
                </div>

                {s.last_error && (
                  <div className="mt-2 rounded bg-red-950/60 px-3 py-2 text-xs text-red-400">
                    {s.last_error}
                  </div>
                )}
              </div>
            </div>
          </div>
        ))}

        {sources.length === 0 && (
          <p className="text-sm text-zinc-500">
            No sources found. Is the backend running?
          </p>
        )}
      </div>
    </div>
  );
}
