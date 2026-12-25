import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        // Surfaces
        ground:        "var(--ground)",
        plane:         "var(--plane)",
        "plane-raised":"var(--plane-raised)",
        "plane-sunk":  "var(--plane-sunk)",
        // Lines & text
        line:          "var(--line)",
        border:        "var(--border)",
        ink:           "var(--ink)",
        "ink-muted":   "var(--ink-muted)",
        // Actions
        accent:        "var(--accent)",
        "accent-ink":  "var(--accent-ink)",
        focus:         "var(--focus)",
        "danger-fill": "var(--danger-fill)",
        "danger-text": "var(--danger-text)",
        // Confidence
        "conf-widely": "var(--conf-widely-bg)",
        "conf-multi":  "var(--conf-multi-bg)",
        // Heatmap
        "heat-0":   "var(--heat-0)",
        "heat-1":   "var(--heat-1)",
        "heat-10":  "var(--heat-10)",
        "heat-100": "var(--heat-100)",
        "heat-400": "var(--heat-400)",
        // Graph
        "graph-people": "var(--graph-people)",
        "graph-places": "var(--graph-places)",
        "graph-org":    "var(--graph-org-bg)",
        // Glass
        "glass-fill":     "var(--glass-fill)",
        "glass-selected": "var(--glass-selected)",
        // Contour
        contour: "var(--contour-bg)",
      },
      borderRadius: {
        field: "var(--r-field)",
        plane: "var(--r-plane)",
        panel: "var(--r-panel)",
        pill:  "var(--r-pill)",
      },
      backdropBlur: {
        glass: "18px",
      },
    },
  },
  plugins: [],
};

export default config;
