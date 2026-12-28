"use client";
import "leaflet/dist/leaflet.css";
import { useEffect, useRef, useState } from "react";

interface StoryMapEntry {
  story_id: number;
  headline: string;
  confidence: "unconfirmed" | "multiple" | "widely_reported";
  lat: number;
  lng: number;
  place_name: string;
}

const CONF_COLOR: Record<string, string> = {
  unconfirmed:     "#6b7280",
  multiple:        "#e5e7eb",
  widely_reported: "#f97316",
};

export default function MapPage() {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<import("leaflet").Map | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [count, setCount] = useState(0);

  useEffect(() => {
    let destroyed = false;

    async function init() {
      const [data] = await Promise.all([
        fetch("/api/intel/story-map").then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.json() as Promise<StoryMapEntry[]>;
        }),
      ]);

      if (destroyed || !containerRef.current) return;

      const L = (await import("leaflet")).default;

      if (destroyed || !containerRef.current || mapRef.current) return;

      const map = L.map(containerRef.current, {
        center: [20, 0],
        zoom: 2,
        minZoom: 1,
      });

      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        maxZoom: 18,
      }).addTo(map);

      for (const entry of data) {
        const color = CONF_COLOR[entry.confidence] ?? CONF_COLOR.unconfirmed;
        const marker = L.circleMarker([entry.lat, entry.lng], {
          radius: 8,
          fillColor: color,
          color: "#1a1b1e",
          weight: 1.5,
          fillOpacity: 0.85,
        });

        const popupHtml = `
          <div style="max-width:220px;line-height:1.4">
            <div style="font-weight:600;margin-bottom:4px">${escHtml(entry.headline)}</div>
            <div style="color:#9ca3af;font-size:12px;margin-bottom:6px">${escHtml(entry.place_name)}</div>
            <a href="/?story=${entry.story_id}" style="color:#60a5fa;font-size:12px">Open story</a>
          </div>
        `;
        marker.bindPopup(popupHtml);
        marker.addTo(map);
      }

      mapRef.current = map;
      setCount(data.length);
      setLoading(false);
    }

    init().catch((err) => {
      if (!destroyed) {
        setError(String(err));
        setLoading(false);
      }
    });

    return () => {
      destroyed = true;
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, []);

  return (
    <div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 16,
        }}
      >
        <h1 style={{ margin: 0, fontSize: 20, fontWeight: 600 }}>Story Map</h1>
        {!loading && !error && (
          <span style={{ color: "var(--ink-muted)", fontSize: 13 }}>
            {count} {count === 1 ? "story" : "stories"} placed
          </span>
        )}
      </div>

      {/* Legend */}
      <div
        style={{
          display: "flex",
          gap: 16,
          marginBottom: 12,
          fontSize: 12,
          color: "var(--ink-muted)",
        }}
      >
        {(
          [
            ["unconfirmed", "Unconfirmed"],
            ["multiple", "Multiple sources"],
            ["widely_reported", "Widely reported"],
          ] as const
        ).map(([key, label]) => (
          <span key={key} style={{ display: "flex", alignItems: "center", gap: 5 }}>
            <span
              style={{
                display: "inline-block",
                width: 10,
                height: 10,
                borderRadius: "50%",
                background: CONF_COLOR[key],
                border: "1.5px solid #1a1b1e",
                flexShrink: 0,
              }}
            />
            {label}
          </span>
        ))}
      </div>

      {error && (
        <p style={{ color: "var(--ink-muted)" }}>Failed to load map data: {error}</p>
      )}

      <div
        ref={containerRef}
        style={{
          width: "100%",
          height: 520,
          borderRadius: "var(--r-panel)",
          overflow: "hidden",
          background: "#17181b",
          opacity: loading ? 0 : 1,
          transition: "opacity 0.3s",
        }}
      />

      {loading && !error && (
        <p style={{ color: "var(--ink-muted)", marginTop: 8, fontSize: 13 }}>
          Loading map…
        </p>
      )}
    </div>
  );
}

function escHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
