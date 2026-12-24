# Signal Watcher

A local-only OSINT and intelligence workbench. Collects signals from free public sources, clusters them into stories, and surfaces patterns through an interactive Intel dashboard — entity graphs, timelines, heatmaps, AI-generated briefs, and on-demand situation reports.

**Standard mode runs entirely locally — no API keys, no accounts, no cost.**

---

## Running with Docker (recommended)

```bash
docker compose up --build
```

Open **http://127.0.0.1:3000**

That's it. The database persists in `backend/data/` between runs. To stop:

```bash
docker compose down
```

### Optional: set your email for the SEC EDGAR collector

The SEC EDGAR feed requires a contact email in the request headers. Create `backend/.env` before the first build:

```bash
echo "CONTACT_EMAIL=you@example.com" > backend/.env
```

Then `docker compose up --build`. All other sources work without any configuration.

---

## Running locally (without Docker)

### Prerequisites

- Python 3.12+ and [uv](https://docs.astral.sh/uv/getting-started/installation/)
- Node.js 22+

```bash
# Install uv if not present
curl -LsSf https://astral.sh/uv/install.sh | sh

# Install all dependencies
make install

# Optional: configure environment (only needed for SEC EDGAR)
cp .env.example backend/.env
# edit backend/.env — set CONTACT_EMAIL
```

### Start both servers

```bash
make dev
```

### Demo mode (no internet needed)

```bash
make demo
```

Pre-populates the feed with fixture items so you can see the UI without waiting for live data.

---

## Tests and linting

```bash
make test    # pytest (backend)
make lint    # ruff + mypy + tsc
```

---

## AI features

The nav bar has an **AI** pill toggle. When off, no LLM calls are made anywhere in the app — enforced at the backend, not just the UI. Disabling AI never affects data collection or the Intel views (entity graph, timeline, heatmap all work without AI).

When AI is on, the following features activate:
- **Search synthesis** — 2-3 sentence summary of what your intel says about a query
- **Entity briefs** — AI paragraph combining Wikipedia/DuckDuckGo context with your internal intel
- **Sitrep** — structured on-demand situation report from collected stories
- **Story classification** — intent, credibility, key quote, named entity extraction

To use AI features, add a key to `backend/.env`:

```
GEMINI_API_KEY=...   # recommended — Gemini 2.0 Flash (fully implemented)
```

Wikipedia and DuckDuckGo enrichment on entity profile pages always works — they are free public APIs, not LLMs.

---

## Intel workbench

| Page | URL | What it shows |
|------|-----|---------------|
| Search | `/search` | FTS5 full-text search + AI synthesis |
| Graph | `/intel/graph` | Entity co-occurrence network |
| Timeline | `/intel/timeline` | Stories on a time axis — 1h to 30d window |
| Heatmap | `/intel/heatmap` | Source activity by hour of day |
| Sitrep | `/intel/sitrep` | On-demand AI situation report |
| Entity profile | `/intel/entity/{name}` | Per-entity page with external context + internal intel |

---

## Sources

| Source | Type | Poll | Requires |
|--------|------|------|---------|
| News RSS (BBC, Guardian, Al Jazeera, NPR) | RSS | 5 min | Nothing |
| Google News | RSS | 5 min | Nothing |
| Bluesky | WebSocket stream | — | Nothing |
| Reddit | REST | — | OAuth app (reddit.com/prefs/apps) — disabled until configured |
| SEC EDGAR 8-K | Atom | 10 min | CONTACT_EMAIL in .env |

---

## Project structure

```
backend/           FastAPI + Python 3.12, SQLite, uv
frontend/          Next.js 15 App Router, TypeScript, Tailwind
docker-compose.yml single command to run everything
Makefile           make dev / make demo / make test / make lint
```

### How the proxy works

The browser only ever talks to the Next.js server (`localhost:3000`). Next.js rewrites `/api/*` → `backend:8000` on the server side, so there are no cross-origin requests from the browser and the backend port never needs to be directly exposed.

---

## Confidence levels

| Label | Meaning |
|-------|---------|
| `unconfirmed` | 1 source, or social-only (Bluesky/Reddit) |
| `multiple` | 2+ sources, at least one non-social |
| `widely_reported` | 3+ sources, at least one non-social |
