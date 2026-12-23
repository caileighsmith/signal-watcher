"use client";
import { createContext, useCallback, useContext, useEffect, useState } from "react";

interface AIContextValue {
  aiEnabled: boolean;
  toggle: () => void;
  ready: boolean;
}

const AIContext = createContext<AIContextValue>({
  aiEnabled: false,
  toggle: () => {},
  ready: false,
});

export function AIProvider({ children }: { children: React.ReactNode }) {
  const [aiEnabled, setAiEnabled] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    fetch("/api/settings")
      .then((r) => r.json())
      .then((s: { mode?: string }) => setAiEnabled(s.mode === "ai"))
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);

  const toggle = useCallback(() => {
    const next = !aiEnabled;
    setAiEnabled(next); // optimistic
    fetch("/api/settings/mode", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: next ? "ai" : "standard" }),
    }).catch(() => {
      setAiEnabled(!next); // revert on failure
    });
  }, [aiEnabled]);

  return (
    <AIContext.Provider value={{ aiEnabled, toggle, ready }}>
      {children}
    </AIContext.Provider>
  );
}

export function useAI(): AIContextValue {
  return useContext(AIContext);
}
