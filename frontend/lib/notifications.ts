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

export async function requestPermission(): Promise<boolean> {
  if (!("Notification" in window)) return false;
  if (Notification.permission !== "default") return Notification.permission === "granted";
  return (await Notification.requestPermission()) === "granted";
}

export function meetsThreshold(confidence: string, level: NotifyLevel): boolean {
  if (level === "off") return false;
  return (RANK[confidence] ?? 0) >= (RANK[level] ?? 999);
}

export function sendNotification(title: string, body: string): void {
  if (typeof window === "undefined" || !("Notification" in window)) return;
  if (Notification.permission !== "granted") return;
  if (document.visibilityState === "visible") return;
  const truncated = body.length > 100 ? body.slice(0, 97) + "…" : body;
  const n = new Notification(title, { body: truncated });
  n.onclick = () => {
    window.focus();
    n.close();
  };
}

export function fire(storyId: number, headline: string, confidence: string): void {
  sendNotification(`Signal Watcher · ${LABELS[confidence] ?? confidence}`, headline);
}
