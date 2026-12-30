import type {
  AppSettings,
  DigestListItem,
  DigestResponse,
  SitrepListItem,
  SitrepResponse,
  SourceHealth,
  StoryCardData,
  StoryListResponse,
  StoryResponse,
  StoryWithItems,
  WatchlistCreate,
  WatchlistEntry,
  WatchlistGenerateResponse,
  WatchlistStats,
  WatchlistTemperature,
} from "./types";

// Relative path — Next.js rewrites /api/* → backend (see next.config.ts).
// This avoids cross-origin fetch issues in the browser entirely.
const BASE = "";

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`);
  if (!res.ok) throw new Error(`GET ${path} → ${res.status}`);
  return res.json() as Promise<T>;
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`POST ${path} → ${res.status}`);
  return res.json() as Promise<T>;
}

async function put<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`PUT ${path} → ${res.status}`);
  return res.json() as Promise<T>;
}

async function del(path: string): Promise<void> {
  const res = await fetch(`${BASE}${path}`, { method: "DELETE" });
  if (!res.ok) throw new Error(`DELETE ${path} → ${res.status}`);
}

export const api = {
  stories: {
    list: (params?: Record<string, string>) => {
      const qs = params ? "?" + new URLSearchParams(params).toString() : "";
      return get<StoryListResponse>(`/api/stories${qs}`);
    },
    get: (id: number) => get<StoryWithItems>(`/api/stories/${id}`),
    card: (id: number) => get<StoryCardData>(`/api/stories/${id}/card`),
    cold: (minHours = 48) =>
      get<StoryResponse[]>(`/api/stories/cold?min_hours=${minHours}`),
    exportUrl: (params: Record<string, string>) => {
      const qs = new URLSearchParams(params).toString();
      return `/api/stories/export${qs ? "?" + qs : ""}`;
    },
  },
  watchlist: {
    list: () => get<WatchlistEntry[]>("/api/watchlist"),
    temperature: () => get<WatchlistTemperature[]>("/api/watchlist/temperature"),
    create: (body: WatchlistCreate) => post<WatchlistEntry>("/api/watchlist", body),
    update: (id: number, body: Partial<WatchlistCreate & { enabled: boolean }>) =>
      put<WatchlistEntry>(`/api/watchlist/${id}`, body),
    delete: (id: number) => del(`/api/watchlist/${id}`),
    generate: (body: { description: string }) =>
      post<WatchlistGenerateResponse>("/api/watchlist/generate", body),
    stats: (id: number) => get<WatchlistStats>(`/api/watchlist/${id}/stats`),
  },
  sources: {
    list: () => get<SourceHealth[]>("/api/sources"),
    update: (id: string, body: { enabled?: boolean; poll_interval?: number; feeds?: { name: string; url: string }[]; channels?: string[] }) =>
      put<Record<string, unknown>>(`/api/sources/${id}`, body),
  },
  settings: {
    get: () => get<AppSettings>("/api/settings"),
    update: (body: AppSettings) => put<AppSettings>("/api/settings", body),
  },
  digest: {
    generate: () => get<DigestResponse>("/api/digest"),
    history: () => get<DigestListItem[]>("/api/digest/history"),
    getById: (id: number) => get<DigestResponse>(`/api/digest/${id}`),
  },
  sitrep: {
    generate: (body: { days: number; watchlist_id: number | null }) =>
      post<SitrepResponse>("/api/intel/sitrep", body),
    history: () => get<SitrepListItem[]>("/api/intel/sitrep/history"),
    getById: (id: number) => get<SitrepResponse>(`/api/intel/sitrep/${id}`),
  },
  webhooks: {
    test: () => post<{ ok: string }>("/api/webhooks/test", {}),
  },
  streamUrl: () => `${BASE}/api/stream`,
};
