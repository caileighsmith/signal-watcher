import asyncio
import logging
import urllib.parse
from typing import Any

import httpx

from ..collectors.base import SourceHealth
from ..collectors.rss_news import _is_too_old
from ..models import RawItem, WatchlistEntry
from ..pipeline import Pipeline
from ..repository import Repository

log = logging.getLogger(__name__)

SOURCE_ID = "hacker_news"
SOURCE_DISPLAY = "Hacker News"
DEFAULT_POLL_INTERVAL = 300
DEFAULT_TIMEOUT = 15.0
ALGOLIA_URL = "https://hn.algolia.com/api/v1/search"
MAX_KEYWORDS_PER_QUERY = 5
HITS_PER_PAGE = 20


def build_search_url(entry: WatchlistEntry) -> str:
    query = " ".join(entry.keywords[:MAX_KEYWORDS_PER_QUERY])
    params = urllib.parse.urlencode({
        "query": query,
        "tags": "story",
        "hitsPerPage": HITS_PER_PAGE,
    })
    return f"{ALGOLIA_URL}?{params}"


class HackerNewsCollector:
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
                new_items = 0
                entries = self._repo.get_watchlist_enabled()
                for entry in entries:
                    url = build_search_url(entry)
                    try:
                        count = await self._fetch(client, entry.name, url)
                        new_items += count
                    except Exception as exc:
                        self._health.record_error(f"{entry.name}: {exc}")
                self._health.record_success(new_items)
                await asyncio.sleep(self._health.poll_interval or poll_interval)

    async def _fetch(self, client: httpx.AsyncClient, entry_name: str, url: str) -> int:
        response = await client.get(url)
        response.raise_for_status()
        data = response.json()
        count = 0
        for hit in data.get("hits", []):
            raw = _hit_to_raw(hit)
            if raw:
                await self._pipeline.ingest(raw)
                count += 1
        log.debug("hacker_news %s: fetched %d items", entry_name, count)
        return count


def _hit_to_raw(hit: dict[str, Any]) -> RawItem | None:
    title = hit.get("title")
    object_id = hit.get("objectID")
    if not title or not object_id:
        return None

    # External URL if available; fall back to HN discussion page for self-posts
    url = hit.get("url") or f"https://news.ycombinator.com/item?id={object_id}"
    published_at = hit.get("created_at")
    if _is_too_old(published_at):
        return None

    return RawItem(
        source=SOURCE_ID,
        source_name=SOURCE_DISPLAY,
        title=title.strip(),
        text=None,
        url=url,
        author=hit.get("author"),
        published_at=published_at,
    )
