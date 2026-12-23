export type NotifyLevel = "off" | "multiple" | "widely_reported";

const STORAGE_KEY = "sw_notify_level";

const RANK: Record<string, number> = {
  unconfirmed: 0,
  multiple: 1,
  widely_reported: 2,
};

const LABELS: Record<string, string> = {
  multiple: "Multiple sources",
  widely_reported: "Widely reported",
};

export function getSavedLevel(): NotifyLevel {
  if (typeof window === "undefined") return "off";
  return (localStorage.getItem(STORAGE_KEY) as NotifyLevel) ?? "off";
}

export function saveLevel(level: NotifyLevel): void {
  localStorage.setItem(STORAGE_KEY, level);
}

export function browserPermission(): NotificationPermission | "unsupported" {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  return Notification.permission;
}

export async function requestPermission(): Promise<NotificationPermission> {
  if (!("Notification" in window)) return "denied";
  if (Notification.permission !== "default") return Notification.permission;
  return Notification.requestPermission();
}

export function meetsThreshold(confidence: string, level: NotifyLevel): boolean {
  if (level === "off") return false;
  return (RANK[confidence] ?? 0) >= (RANK[level] ?? 999);
}

export function fire(storyId: number, headline: string, confidence: string): void {
  if (typeof window === "undefined" || !("Notification" in window)) return;
  if (Notification.permission !== "granted") return;

  const body = headline.length > 120 ? headline.slice(0, 117) + "…" : headline;
  const n = new Notification(`Signal Watcher · ${LABELS[confidence] ?? confidence}`, {
    body,
    tag: String(storyId), // deduplicates if the same story fires twice
  });
  n.onclick = () => {
    window.focus();
    n.close();
  };
}
