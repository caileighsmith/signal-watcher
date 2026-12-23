# Signal Watcher

A local web app that monitors free public data sources for items matching a user-defined watchlist, clusters them into stories, and surfaces them in a live feed. Useful for following prediction markets.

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
