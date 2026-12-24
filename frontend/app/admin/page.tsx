"use client";
import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";

// ── Types ────────────────────────────────────────────────────────────────────

interface AdminStatus {
  schema_version: number;
  story_count: number;
  item_count: number;
  items_last_24h: number;
  db_size_bytes: number;
  uptime_seconds: number;
  collector_states: Record<string, "running" | "stopped">;
}

interface WebhookUrls {
  breaking: string;
  digest: string;
  cold_story: string;
  trend: string;
  silence: string;
}

interface AiStatus {
  gemini_configured: boolean;
  anthropic_configured: boolean;
  openai_configured: boolean;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

const TOKEN_KEY = "sw_admin_token";

function getToken(): string {
  return typeof window !== "undefined" ? (localStorage.getItem(TOKEN_KEY) ?? "") : "";
}

async function adminFetch<T>(
  path: string,
  opts: RequestInit = {},
): Promise<T> {
  const token = getToken();
  const res = await fetch(path, {
    ...opts,
    headers: {
      "Content-Type": "application/json",
      "x-admin-token": token,
      ...(opts.headers as Record<string, string> | undefined),
    },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({})) as { detail?: string };
    throw new Error(body.detail ?? `${res.status}`);
  }
  return res.json() as Promise<T>;
}

function formatBytes(b: number): string {
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(1)} MB`;
}

function formatUptime(s: number): string {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

// ── Sub-components ───────────────────────────────────────────────────────────

function StatusDot({ running }: { running: boolean }) {
  return (
    <span
      className={`inline-block h-2 w-2 rounded-full ${running ? "bg-green-500" : "bg-red-500"}`}
    />
  );
}

function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="mb-3 text-sm font-medium text-zinc-400 uppercase tracking-wider">
      {children}
    </h2>
  );
}

// ── Login Screen ─────────────────────────────────────────────────────────────

function LoginForm({ onLogin }: { onLogin: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await fetch("/api/admin/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      }).then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => ({})) as { detail?: string };
          throw new Error(body.detail ?? `${res.status}`);
        }
      });
      localStorage.setItem(TOKEN_KEY, password);
      onLogin();
    } catch (err) {
      setError(String(err).replace("Error: ", ""));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <form onSubmit={(e) => void submit(e)} className="w-full max-w-sm space-y-4">
        <h1 className="text-lg font-semibold">Admin</h1>
        <p className="text-sm text-zinc-500">
          Enter the admin password from{" "}
          <code className="rounded bg-zinc-800 px-1 text-zinc-400">backend/.env</code>{" "}
          (<code className="text-zinc-400">ADMIN_PASSWORD</code>).
        </p>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Password"
          autoFocus
          className="w-full rounded bg-zinc-800 px-3 py-2 text-sm text-zinc-200 placeholder-zinc-600 outline-none focus:ring-1 focus:ring-zinc-600"
        />
        {error && <p className="text-xs text-red-400">{error}</p>}
        <button
          type="submit"
          disabled={loading || !password}
          className="w-full rounded bg-zinc-700 px-4 py-2 text-sm font-medium text-zinc-100 hover:bg-zinc-600 disabled:opacity-50"
        >
          {loading ? "Checking…" : "Sign in"}
        </button>
      </form>
    </div>
  );
}

// ── Section 1: System Health ─────────────────────────────────────────────────

function HealthSection() {
  const [status, setStatus] = useState<AdminStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    adminFetch<AdminStatus>("/api/admin/status")
      .then(setStatus)
      .catch((e: unknown) => setError(String(e)));
  }, []);

  if (error) return <p className="text-xs text-red-400">{error}</p>;
  if (!status) return <p className="text-xs text-zinc-500">Loading…</p>;

  return (
    <div className="rounded-lg bg-zinc-900 px-4 py-4 space-y-3">
      <div className="grid grid-cols-2 gap-x-8 gap-y-2 text-sm sm:grid-cols-3">
        <div>
          <span className="text-zinc-500">Schema version</span>
          <span className="ml-2 text-zinc-200">{status.schema_version}</span>
        </div>
        <div>
          <span className="text-zinc-500">Stories</span>
          <span className="ml-2 text-zinc-200">{status.story_count.toLocaleString()}</span>
        </div>
        <div>
          <span className="text-zinc-500">Items (24 h)</span>
          <span className="ml-2 text-zinc-200">{status.items_last_24h.toLocaleString()}</span>
        </div>
        <div>
          <span className="text-zinc-500">DB size</span>
          <span className="ml-2 text-zinc-200">{formatBytes(status.db_size_bytes)}</span>
        </div>
        <div>
          <span className="text-zinc-500">Uptime</span>
          <span className="ml-2 text-zinc-200">{formatUptime(status.uptime_seconds)}</span>
        </div>
      </div>

      <div className="border-t border-zinc-800 pt-3">
        <p className="mb-2 text-xs text-zinc-500 uppercase tracking-wider">Collectors</p>
        <div className="flex flex-wrap gap-3">
          {Object.entries(status.collector_states).map(([id, state]) => (
            <span key={id} className="flex items-center gap-1.5 text-xs text-zinc-300">
              <StatusDot running={state === "running"} />
              {id}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

// ── Section 2: Slack Webhooks ─────────────────────────────────────────────────

const WEBHOOK_LABELS: Record<string, string> = {
  breaking: "Breaking",
  digest: "Digest",
  cold_story: "Cold Story",
  trend: "Trend",
  silence: "Silence",
};

function WebhooksSection() {
  const [webhooks, setWebhooks] = useState<WebhookUrls | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saveState, setSaveState] = useState<Record<string, "idle" | "loading" | "ok" | "error">>({});
  const [saveMsg, setSaveMsg] = useState<Record<string, string>>({});
  const [testState, setTestState] = useState<Record<string, "idle" | "loading" | "ok" | "error">>({});
  const [testMsg, setTestMsg] = useState<Record<string, string>>({});

  useEffect(() => {
    adminFetch<WebhookUrls>("/api/admin/webhooks")
      .then((data) => {
        setWebhooks(data);
        setDrafts({ ...data });
      })
      .catch(() => undefined);
  }, []);

  async function saveWebhook(type: string) {
    setSaveState((p) => ({ ...p, [type]: "loading" }));
    setSaveMsg((p) => ({ ...p, [type]: "" }));
    try {
      await adminFetch<{ ok: string }>(`/api/admin/webhooks/${type}`, {
        method: "PUT",
        body: JSON.stringify({ url: drafts[type] ?? "" }),
      });
      setWebhooks((prev) => prev ? { ...prev, [type]: drafts[type] ?? "" } : prev);
      setSaveState((p) => ({ ...p, [type]: "ok" }));
      setSaveMsg((p) => ({ ...p, [type]: "Saved" }));
    } catch (e: unknown) {
      setSaveState((p) => ({ ...p, [type]: "error" }));
      setSaveMsg((p) => ({ ...p, [type]: String(e).replace("Error: ", "") }));
    }
  }

  async function testWebhook(type: string) {
    setTestState((p) => ({ ...p, [type]: "loading" }));
    setTestMsg((p) => ({ ...p, [type]: "" }));
    try {
      await adminFetch<{ ok: string }>(`/api/admin/webhooks/test/${type}`, { method: "POST" });
      setTestState((p) => ({ ...p, [type]: "ok" }));
      setTestMsg((p) => ({ ...p, [type]: "Sent" }));
    } catch (e: unknown) {
      setTestState((p) => ({ ...p, [type]: "error" }));
      setTestMsg((p) => ({ ...p, [type]: String(e).replace("Error: ", "") }));
    }
  }

  if (!webhooks) return <p className="text-xs text-zinc-500">Loading…</p>;

  return (
    <div className="rounded-lg bg-zinc-900 divide-y divide-zinc-800">
      {(Object.keys(WEBHOOK_LABELS) as (keyof WebhookUrls)[]).map((type) => {
        const ss = saveState[type] ?? "idle";
        const ts = testState[type] ?? "idle";
        const hasUrl = !!(webhooks[type]);
        return (
          <div key={type} className="px-4 py-3 space-y-2">
            <div className="flex items-center gap-2">
              <span className="w-28 shrink-0 text-sm text-zinc-200">{WEBHOOK_LABELS[type]}</span>
              <input
                type="text"
                value={drafts[type] ?? ""}
                onChange={(e) => setDrafts((p) => ({ ...p, [type]: e.target.value }))}
                placeholder="https://hooks.slack.com/…"
                className="min-w-0 flex-1 rounded bg-zinc-800 px-2 py-1 text-xs text-zinc-200 placeholder-zinc-600 outline-none focus:ring-1 focus:ring-zinc-600"
              />
              <button
                onClick={() => void saveWebhook(type)}
                disabled={ss === "loading"}
                className="shrink-0 rounded bg-zinc-700 px-3 py-1 text-xs text-zinc-300 hover:bg-zinc-600 disabled:opacity-50"
              >
                {ss === "loading" ? "Saving…" : "Save"}
              </button>
              <button
                onClick={() => void testWebhook(type)}
                disabled={ts === "loading" || !hasUrl}
                className="shrink-0 rounded bg-zinc-700 px-3 py-1 text-xs text-zinc-300 hover:bg-zinc-600 disabled:opacity-50"
              >
                {ts === "loading" ? "Sending…" : "Test"}
              </button>
            </div>
            {(saveMsg[type] || testMsg[type]) && (
              <div className="flex gap-4 pl-[7.5rem] text-xs">
                {saveMsg[type] && (
                  <span className={ss === "error" ? "text-red-400" : "text-green-500"}>
                    {saveMsg[type]}
                  </span>
                )}
                {testMsg[type] && (
                  <span className={ts === "error" ? "text-red-400" : "text-green-500"}>
                    {testMsg[type]}
                  </span>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ── Section 3: API Keys ───────────────────────────────────────────────────────

function ApiKeysSection() {
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null);
  const [aiTestState, setAiTestState] = useState<"idle" | "loading" | "ok" | "error">("idle");
  const [aiTestMsg, setAiTestMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/settings/ai-status")
      .then((r) => r.json())
      .then((d: AiStatus) => setAiStatus(d))
      .catch(() => undefined);
  }, []);

  async function testGemini() {
    setAiTestState("loading");
    setAiTestMsg(null);
    try {
      const res = await fetch("/api/ai/test", { method: "POST" });
      const data = await res.json() as { response?: string; detail?: string };
      if (!res.ok) {
        setAiTestMsg(data.detail ?? "Unknown error");
        setAiTestState("error");
      } else {
        setAiTestMsg(data.response ?? "OK");
        setAiTestState("ok");
      }
    } catch (e: unknown) {
      setAiTestMsg(String(e));
      setAiTestState("error");
    }
  }

  const rows: Array<{ id: keyof AiStatus; label: string; testable: boolean }> = [
    { id: "gemini_configured", label: "Gemini", testable: true },
    { id: "anthropic_configured", label: "Anthropic", testable: false },
    { id: "openai_configured", label: "OpenAI", testable: false },
  ];

  return (
    <div className="rounded-lg bg-zinc-900 divide-y divide-zinc-800">
      {rows.map(({ id, label, testable }) => {
        const configured = aiStatus?.[id] ?? false;
        return (
          <div key={id} className="flex items-center gap-4 px-4 py-3">
            <span className="w-28 text-sm text-zinc-200">{label}</span>
            {configured ? (
              <span className="text-xs font-medium text-green-500">Configured</span>
            ) : (
              <span className="text-xs text-zinc-600">Not configured</span>
            )}
            {testable && configured && (
              <>
                <button
                  onClick={() => void testGemini()}
                  disabled={aiTestState === "loading"}
                  className="ml-auto rounded bg-zinc-700 px-3 py-1 text-xs text-zinc-300 hover:bg-zinc-600 disabled:opacity-50"
                >
                  {aiTestState === "loading" ? "Testing…" : "Test"}
                </button>
                {aiTestMsg && (
                  <span
                    className={`max-w-xs truncate text-xs ${
                      aiTestState === "error" ? "text-red-400" : "text-green-500"
                    }`}
                  >
                    {aiTestMsg}
                  </span>
                )}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ── Section 4: Operations ─────────────────────────────────────────────────────

function OperationsSection() {
  const [pauseState, setPauseState] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [resumeState, setResumeState] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [clearState, setClearState] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [confirmClear, setConfirmClear] = useState(false);
  const [opMsg, setOpMsg] = useState<Record<string, string>>({});

  async function pauseCollectors() {
    setPauseState("loading");
    try {
      const r = await adminFetch<{ paused: string[] }>("/api/admin/collectors/pause", { method: "POST" });
      setPauseState("done");
      setOpMsg((p) => ({ ...p, pause: `Paused: ${r.paused.join(", ") || "none"}` }));
    } catch (e: unknown) {
      setPauseState("error");
      setOpMsg((p) => ({ ...p, pause: String(e).replace("Error: ", "") }));
    }
  }

  async function resumeCollectors() {
    setResumeState("loading");
    try {
      const r = await adminFetch<{ resumed: string[] }>("/api/admin/collectors/resume", { method: "POST" });
      setResumeState("done");
      setOpMsg((p) => ({ ...p, resume: `Resumed: ${r.resumed.join(", ") || "none"}` }));
    } catch (e: unknown) {
      setResumeState("error");
      setOpMsg((p) => ({ ...p, resume: String(e).replace("Error: ", "") }));
    }
  }

  async function clearClassifications() {
    setClearState("loading");
    setConfirmClear(false);
    try {
      await adminFetch<{ ok: boolean }>("/api/admin/classifier/clear-all", { method: "POST" });
      setClearState("done");
      setOpMsg((p) => ({ ...p, clear: "All AI classifications cleared." }));
    } catch (e: unknown) {
      setClearState("error");
      setOpMsg((p) => ({ ...p, clear: String(e).replace("Error: ", "") }));
    }
  }

  return (
    <div className="rounded-lg bg-zinc-900 px-4 py-4 space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <button
          onClick={() => void pauseCollectors()}
          disabled={pauseState === "loading"}
          className="rounded bg-zinc-700 px-4 py-2 text-sm font-medium text-zinc-100 hover:bg-zinc-600 disabled:opacity-50"
        >
          {pauseState === "loading" ? "Pausing…" : "Pause all collectors"}
        </button>
        {opMsg.pause && (
          <span className={`text-xs ${pauseState === "error" ? "text-red-400" : "text-zinc-400"}`}>
            {opMsg.pause}
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          onClick={() => void resumeCollectors()}
          disabled={resumeState === "loading"}
          className="rounded bg-zinc-700 px-4 py-2 text-sm font-medium text-zinc-100 hover:bg-zinc-600 disabled:opacity-50"
        >
          {resumeState === "loading" ? "Resuming…" : "Resume all collectors"}
        </button>
        {opMsg.resume && (
          <span className={`text-xs ${resumeState === "error" ? "text-red-400" : "text-zinc-400"}`}>
            {opMsg.resume}
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {!confirmClear ? (
          <button
            onClick={() => setConfirmClear(true)}
            className="rounded bg-red-900/60 px-4 py-2 text-sm font-medium text-red-300 hover:bg-red-900"
          >
            Clear all AI classifications
          </button>
        ) : (
          <>
            <span className="text-sm text-zinc-400">Are you sure?</span>
            <button
              onClick={() => void clearClassifications()}
              disabled={clearState === "loading"}
              className="rounded bg-red-700 px-4 py-2 text-sm font-medium text-zinc-100 hover:bg-red-600 disabled:opacity-50"
            >
              {clearState === "loading" ? "Clearing…" : "Yes, clear"}
            </button>
            <button
              onClick={() => setConfirmClear(false)}
              className="rounded bg-zinc-700 px-4 py-2 text-sm font-medium text-zinc-300 hover:bg-zinc-600"
            >
              Cancel
            </button>
          </>
        )}
        {opMsg.clear && (
          <span className={`text-xs ${clearState === "error" ? "text-red-400" : "text-zinc-400"}`}>
            {opMsg.clear}
          </span>
        )}
      </div>
    </div>
  );
}

// ── Wipe Section ─────────────────────────────────────────────────────────────

function WipeSection() {
  const [confirm, setConfirm] = useState("");
  const [state, setState] = useState<"idle" | "loading" | "done">("idle");
  const [error, setError] = useState("");
  const router = useRouter();

  const ready = confirm === "DELETE";

  async function wipe() {
    if (!ready) return;
    setState("loading");
    setError("");
    try {
      await adminFetch<{ ok: boolean }>("/api/admin/wipe", {
        method: "POST",
        body: JSON.stringify({ confirm: "DELETE" }),
      });
      setState("done");
      // clear local admin token too — fresh start
      localStorage.removeItem(TOKEN_KEY);
      setTimeout(() => router.push("/"), 3000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Wipe failed");
      setState("idle");
    }
  }

  if (state === "done") {
    return (
      <div className="rounded-lg border border-red-900/40 bg-red-950/20 p-6 text-center">
        <p className="text-sm font-medium text-red-400">All data wiped.</p>
        <p className="mt-1 text-xs text-zinc-500">Redirecting to home in 3 seconds…</p>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-red-900/50 bg-red-950/10 p-5 space-y-4">
      <div>
        <p className="text-sm font-medium text-red-400">Full wipe — no recovery</p>
        <p className="mt-1 text-xs text-zinc-500 leading-relaxed">
          Permanently deletes all stories, items, watchlists, settings, webhooks, cached enrichments,
          and collected intelligence. The database is vacuumed after deletion. There is no undo.
        </p>
      </div>

      <div className="space-y-2">
        <label className="text-xs text-zinc-500">
          Type <span className="font-mono text-red-400">DELETE</span> to unlock
        </label>
        <input
          type="text"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          placeholder="DELETE"
          autoComplete="off"
          className="block w-full max-w-xs rounded bg-zinc-900 border border-zinc-700 px-3 py-1.5 font-mono text-sm text-zinc-200 outline-none focus:border-red-700 focus:ring-1 focus:ring-red-700/50"
        />
      </div>

      <button
        onClick={() => void wipe()}
        disabled={!ready || state === "loading"}
        className="rounded bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-600 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
      >
        {state === "loading" ? "Wiping…" : "Wipe everything"}
      </button>

      {error && <p className="text-xs text-red-400">{error}</p>}
    </div>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────

export default function AdminPage() {
  const [authenticated, setAuthenticated] = useState(false);
  const [checked, setChecked] = useState(false);

  const verifyToken = useCallback(async (token: string) => {
    if (!token) {
      setChecked(true);
      return;
    }
    try {
      await fetch("/api/admin/status", {
        headers: { "x-admin-token": token },
      }).then((r) => {
        if (!r.ok) throw new Error("invalid");
      });
      setAuthenticated(true);
    } catch {
      localStorage.removeItem(TOKEN_KEY);
    } finally {
      setChecked(true);
    }
  }, []);

  useEffect(() => {
    void verifyToken(getToken());
  }, [verifyToken]);

  function logout() {
    localStorage.removeItem(TOKEN_KEY);
    setAuthenticated(false);
  }

  if (!checked) return null;

  if (!authenticated) {
    return (
      <LoginForm
        onLogin={() => setAuthenticated(true)}
      />
    );
  }

  return (
    <div className="space-y-10">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold">Admin</h1>
        <button
          onClick={logout}
          className="text-xs text-zinc-500 hover:text-zinc-300"
        >
          Logout
        </button>
      </div>

      <section>
        <SectionHeading>System Health</SectionHeading>
        <HealthSection />
      </section>

      <section>
        <SectionHeading>Slack Webhooks</SectionHeading>
        <WebhooksSection />
      </section>

      <section>
        <SectionHeading>API Keys</SectionHeading>
        <ApiKeysSection />
      </section>

      <section>
        <SectionHeading>Operations</SectionHeading>
        <OperationsSection />
      </section>

      <section>
        <div className="mb-3 flex items-center gap-3">
          <span className="text-sm font-semibold text-red-500 uppercase tracking-wide">Danger Zone</span>
          <div className="flex-1 border-t border-red-900/40" />
        </div>
        <WipeSection />
      </section>
    </div>
  );
}
