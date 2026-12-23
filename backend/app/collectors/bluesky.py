import asyncio
import json
import logging
from typing import Any

from websockets.asyncio.client import connect

from ..collectors.base import SourceHealth
from ..keyword import find_matching_entry_ids
from ..models import RawItem
from ..pipeline import Pipeline
from ..repository import Repository

log = logging.getLogger(__name__)

SOURCE_ID = "bluesky"
SOURCE_DISPLAY = "Bluesky"
WS_URL = (
    "wss://jetstream2.us-east.bsky.network/subscribe"
    "?wantedCollections=app.bsky.feed.post"
)
MAX_BACKOFF = 60.0
WATCHLIST_REFRESH_INTERVAL = 60.0  # re-read watchlist from DB every 60s
HEALTH_HEARTBEAT_INTERVAL = 60.0   # update last_success_at even when quiet


class BlueskyCollector:
    def __init__(self, pipeline: Pipeline, repo: Repository, health: SourceHealth) -> None:
        self._pipeline = pipeline
        self._repo = repo
        self._health = health

    async def run(self) -> None:
        backoff = 1.0
        while True:
            try:
                await self._connect()
                backoff = 1.0  # reset after clean disconnect
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                self._health.record_error(str(exc))
                log.warning("bluesky disconnected (%s), retrying in %.0fs", exc, backoff)
                await asyncio.sleep(backoff)
                backoff = min(backoff * 2, MAX_BACKOFF)

    async def _connect(self) -> None:
        log.info("bluesky: connecting")
        async with connect(WS_URL, ping_interval=20, ping_timeout=20) as ws:
            self._health.record_success(0)
            log.info("bluesky: connected")

            loop = asyncio.get_event_loop()
            last_watchlist_refresh = loop.time()
            last_heartbeat = loop.time()
            entries = self._repo.get_watchlist_enabled()

            async for raw_message in ws:
                now = loop.time()

                if now - last_watchlist_refresh > WATCHLIST_REFRESH_INTERVAL:
                    entries = self._repo.get_watchlist_enabled()
                    last_watchlist_refresh = now

                if now - last_heartbeat > HEALTH_HEARTBEAT_INTERVAL:
                    self._health.record_success(0)
                    last_heartbeat = now

                try:
                    event = json.loads(raw_message)
                except (json.JSONDecodeError, TypeError):
                    continue

                raw = _event_to_raw(event)
                if raw is None:
                    continue

                # Pre-filter before any DB work — Bluesky is high volume
                if not find_matching_entry_ids(raw.title, raw.text, entries):
                    continue

                await self._pipeline.ingest(raw)
                self._health.record_success(1)


def _event_to_raw(event: dict[str, Any]) -> RawItem | None:
    if event.get("kind") != "commit":
        return None

    commit = event.get("commit", {})
    if commit.get("operation") != "create":
        return None
    if commit.get("collection") != "app.bsky.feed.post":
        return None

    record = commit.get("record", {})
    text = (record.get("text") or "").strip()
    if not text:
        return None

    did = event.get("did", "")
    rkey = commit.get("rkey", "")
    if not did or not rkey:
        return None

    url = f"https://bsky.app/profile/{did}/post/{rkey}"

    # First 200 chars become the title; remainder stored as text
    title = text[:200].strip()
    body = text[200:].strip() or None

    return RawItem(
        source=SOURCE_ID,
        source_name=SOURCE_DISPLAY,
        title=title,
        text=body,
        url=url,
        author=did,
        published_at=record.get("createdAt"),
    )
