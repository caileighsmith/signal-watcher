import asyncio
import logging
from datetime import UTC, datetime
from typing import Any

import httpx

from ..collectors.base import SourceHealth
from ..models import RawItem
from ..pipeline import Pipeline
from ..repository import Repository

log = logging.getLogger(__name__)

SOURCE_ID = "courtlistener"
SOURCE_DISPLAY = "CourtListener"
DEFAULT_POLL_INTERVAL = 900
DEFAULT_TIMEOUT = 15.0
BASE_URL = "https://www.courtlistener.com"
DOCKETS_URL = f"{BASE_URL}/api/rest/v3/dockets/"
MAX_RESULTS_PER_QUERY = 5


class CourtListenerCollector:
    def __init__(
        self,
        pipeline: Pipeline,
        repo: Repository,
        health: SourceHealth,
    ) -> None:
        self._pipeline = pipeline
        self._repo = repo
        self._health = health

    async def run(self, poll_interval: int = DEFAULT_POLL_INTERVAL) -> None:
        async with httpx.AsyncClient(
            timeout=DEFAULT_TIMEOUT,
            follow_redirects=True,
            headers={"User-Agent": "signal-watcher/1.0"},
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
                    log.warning("courtlistener fetch error: %s", exc)
                await asyncio.sleep(self._health.poll_interval or poll_interval)

    async def _fetch(self, client: httpx.AsyncClient, entries: list[Any]) -> int:
        count = 0
        seen_urls: set[str] = set()
        for entry in entries:
            query = " ".join(entry.keywords[:3])
            if not query:
                continue
            try:
                resp = await client.get(
                    DOCKETS_URL,
                    params={"q": query, "order_by": "-date_filed", "format": "json"},
                )
                resp.raise_for_status()
                for item in resp.json().get("results", [])[:MAX_RESULTS_PER_QUERY]:
                    raw = _docket_to_raw(item)
                    if raw is None or raw.url in seen_urls:
                        continue
                    seen_urls.add(raw.url)
                    await self._pipeline.ingest(raw)
                    count += 1
            except httpx.HTTPStatusError as exc:
                log.warning("courtlistener error for '%s': %s", entry.name, exc)
        log.debug("courtlistener: fetched %d items", count)
        return count


def _docket_to_raw(item: dict[str, Any]) -> RawItem | None:
    case_name = (item.get("case_name") or "").strip()
    if not case_name:
        return None

    absolute_url = (item.get("absolute_url") or "").strip()
    if not absolute_url:
        return None

    url = f"{BASE_URL}{absolute_url}" if absolute_url.startswith("/") else absolute_url

    published_at: str | None = item.get("date_filed")
    if published_at:
        try:
            dt = datetime.fromisoformat(published_at)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=UTC)
            published_at = dt.astimezone(UTC).isoformat()
        except ValueError:
            pass

    return RawItem(
        source=SOURCE_ID,
        source_name=SOURCE_DISPLAY,
        title=case_name[:300],
        text=None,
        url=url,
        author=None,
        published_at=published_at,
    )
