import asyncio
import logging
import urllib.parse
from datetime import UTC, datetime
from typing import Any

import httpx

from ..collectors.base import SourceHealth
from ..keyword import find_matching_entry_ids
from ..models import RawItem
from ..pipeline import Pipeline
from ..repository import Repository

log = logging.getLogger(__name__)

SOURCE_ID = "wikipedia"
SOURCE_DISPLAY = "Wikipedia"
DEFAULT_POLL_INTERVAL = 90
DEFAULT_TIMEOUT = 15.0
RECENT_CHANGES_URL = (
    "https://en.wikipedia.org/w/api.php"
    "?action=query&list=recentchanges&rctype=edit&rclimit=50"
    "&rcprop=title|timestamp|comment&format=json"
)


class WikipediaCollector:
    def __init__(self, pipeline: Pipeline, repo: Repository, health: SourceHealth) -> None:
        self._pipeline = pipeline
        self._repo = repo
        self._health = health

    async def run(self, poll_interval: int = DEFAULT_POLL_INTERVAL) -> None:
        async with httpx.AsyncClient(
            timeout=DEFAULT_TIMEOUT,
            follow_redirects=True,
            headers={"User-Agent": "SignalWatcher/1.0 (news aggregator)"},
        ) as client:
            while True:
                entries = self._repo.get_watchlist_enabled()
                try:
                    new_items = await self._fetch(client, entries)
                    self._health.record_success(new_items)
                except asyncio.CancelledError:
                    raise
                except Exception as exc:
                    self._health.record_error(str(exc))
                    log.warning("wikipedia fetch error: %s", exc)
                await asyncio.sleep(self._health.poll_interval or poll_interval)

    async def _fetch(self, client: httpx.AsyncClient, entries: list[Any]) -> int:
        response = await client.get(RECENT_CHANGES_URL)
        response.raise_for_status()
        data = response.json()
        changes = data.get("query", {}).get("recentchanges", [])
        count = 0
        for change in changes:
            raw = _change_to_raw(change)
            if raw is None:
                continue
            if not find_matching_entry_ids(raw.title, raw.text, entries):
                continue
            await self._pipeline.ingest(raw)
            count += 1
        log.debug("wikipedia: fetched %d matching items from %d changes", count, len(changes))
        return count


def _change_to_raw(change: dict[str, Any]) -> RawItem | None:
    title = (change.get("title") or "").strip()
    if not title:
        return None

    encoded_title = urllib.parse.quote(title.replace(" ", "_"))
    url = f"https://en.wikipedia.org/wiki/{encoded_title}"
    display_title = f"{title} — Wikipedia edit"

    comment = (change.get("comment") or "").strip() or None

    published_at = change.get("timestamp")
    if published_at:
        try:
            dt = datetime.fromisoformat(published_at.replace("Z", "+00:00"))
            published_at = dt.astimezone(UTC).isoformat()
        except ValueError:
            pass

    return RawItem(
        source=SOURCE_ID,
        source_name=SOURCE_DISPLAY,
        title=display_title,
        text=comment,
        url=url,
        author=None,
        published_at=published_at,
    )
