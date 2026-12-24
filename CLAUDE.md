# Signal Watcher — Claude instructions

Local-only news/social monitoring app. Surfaces free public data sources matching a watchlist into a live feed. No paid APIs, no accounts required in standard mode.

## Security rules (never break these)

- **Keys**: API keys must never be logged, stored in SQLite, or sent to the frontend. The frontend may only learn whether a key is configured (boolean). Keys live in `backend/.env` only.
- **Untrusted content**: All fetched content (RSS, Bluesky, Reddit, etc.) is untrusted text. Never render it as HTML (`dangerouslySetInnerHTML` is banned), never execute it, never put it in a shell command or file path.
- **Network binding**: Both servers bind to `127.0.0.1` only in local dev. In Docker, containers bind to `0.0.0.0` internally but ports are published to `127.0.0.1` on the host only.
- **Frontend/backend split**: The browser only ever talks to the Next.js server. Next.js rewrites `/api/*` → backend server-side. No cross-origin fetch from the browser.

## AI mode guard (never skip this)

The app has a user-controlled AI killswitch. `AppSettings.mode` is either `"standard"` (AI off) or `"ai"` (AI on). **Every backend endpoint that calls an LLM, generates a brief, synthesises text, or classifies content MUST check this before doing anything AI-related:**

```python
settings = _repo(request).get_settings()
if settings.mode != "ai":
    raise HTTPException(status_code=400, detail="AI mode is disabled.")
```

For endpoints that do useful non-AI work alongside AI work (e.g. entity enrichment fetches Wikipedia regardless), skip only the AI call — don't block the whole endpoint. The frontend checks `useAI().aiEnabled` from `AIContext` before firing AI-only endpoints, so it won't even make the request when AI is off. The backend guard is the authoritative enforcement layer.

Endpoints currently guarded: `/api/intel/search/synthesise`, `/api/intel/sitrep`, `/api/intel/entity/{name}/enrich` (AI brief section only), and the classification pipeline in the collector loop.

## Stack

**Backend**: Python 3.12, FastAPI, SQLite (`sqlite3` stdlib — no ORM), Pydantic v2, `sse-starlette`, `websockets`, `httpx`, `feedparser`. Managed with `uv`.

**Frontend**: Next.js 15 App Router, TypeScript, Tailwind CSS. API calls use relative paths — Next.js proxies to backend via rewrites in `next.config.ts`.

**Database**: Single SQLite file at `backend/data/signal_watcher.db`. WAL mode. Schema versioned in `backend/app/db/init.py` (`SCHEMA_VERSION`). Migrations are incremental `ALTER TABLE` steps — always make them idempotent (check `PRAGMA table_info` before altering).

**Package management**: Always use `uv` (not pip) for Python. `uv run` to execute, `uv sync` to install.

## Key conventions

- Confidence levels: `unconfirmed` (1 source or social-only) → `multiple` (2+ with ≥1 non-social) → `widely_reported` (3+ with ≥1 non-social). Social sources: `reddit`, `bluesky`.
- Near-duplicate clustering uses Jaccard similarity ≥ 0.6 on normalised token sets, 48 h window.
- Cursor-based pagination uses strict `<` on `updated_at` (not `<=`).
- SSE broadcast via in-process `asyncio.Queue` list — no Redis, no external broker.

## Collectors

| Source | Status | Notes |
|--------|--------|-------|
| RSS News | Active | httpx + feedparser, ETag caching |
| Google News | Active | RSS search queries per watchlist entry |
| Hacker News | Active | Algolia search API per watchlist entry, no auth |
| Bluesky | Active | Jetstream WebSocket, pre-filter before DB work |
| SEC EDGAR | Active | 8-K Atom feed, requires `CONTACT_EMAIL` in `.env` |

## Running

```bash
make dev        # local: backend :8000 + frontend :3000
make demo       # same but with fixture data injected, no internet needed
make test       # pytest (backend)
make lint       # ruff + mypy + tsc

docker compose up --build   # Docker
```

## Git workflow

- **Never commit directly to `main`**. All work goes on a feature branch.
- Branch naming: `feat/<short-description>` for features, `fix/<short-description>` for bugs.
- ralph-tui tasks use the `branchName` from `tasks/prd.json` (currently `ralph/signal-watcher-improvements`). Set `autoCommit = true` in `.ralph-tui/config.toml` to have ralph-tui commit, push, and raise PRs automatically after each story passes.
- PR before merging — even solo. Keeps history clean and makes it easy to revert.
- Commit message format: `feat:`, `fix:`, `chore:` prefix, one line summary, blank line, then detail if needed.

## UI testing

After any UI change, run `npm run test:e2e` from `frontend/` and look at the screenshots in `frontend/e2e/screenshots/`. A passing test does not mean the page looks right — always check the screenshot. Playwright uses Chromium headless with one worker; it auto-starts the dev server if not already running.

## Definition of done

- Backend changes: run `make test` (pytest), then call the affected endpoint and check the real response
- Frontend changes: run `npm run typecheck` from `frontend/`, plus the UI testing steps above
- New features and bug fixes need a test that covers them
- Never delete, skip, or weaken a test to make it pass without asking first
- When finished, show the commands run and their output. If something couldn't be checked, say so explicitly.

## What's pending

- Anthropic and OpenAI providers are stubs (Gemini is the working provider)
- Reddit collector built but disabled — needs reddit.com/prefs/apps registration
