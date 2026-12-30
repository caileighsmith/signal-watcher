import asyncio
import logging
import urllib.parse
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx

from ..collectors.base import SourceHealth
from ..models import RawItem, WatchlistEntry
from ..pipeline import Pipeline
from ..repository import Repository

log = logging.getLogger(__name__)

SOURCE_ID = "gdelt"
SOURCE_DISPLAY = "GDELT"
DEFAULT_TIMEOUT = 20.0
DEFAULT_POLL_INTERVAL = 900  # 15 min — GDELT updates every 15 min
MAX_RECORDS = 25
TIMESPAN = "24h"
MAX_KEYWORDS_PER_QUERY = 5

_BASE_URL = "https://api.gdeltproject.org/api/v2/doc/doc"


def build_query_url(entry: WatchlistEntry) -> str:
    keywords = entry.keywords[:MAX_KEYWORDS_PER_QUERY]
    terms = [f'"{kw}"' if " " in kw else kw for kw in keywords]
    query = " OR ".join(terms)
    params = {
        "query": query,
        "mode": "artlist",
        "format": "json",
        "maxrecords": str(MAX_RECORDS),
        "timespan": TIMESPAN,
    }
    return f"{_BASE_URL}?{urllib.parse.urlencode(params)}"


class GDELTCollector:
    def __init__(self, pipeline: Pipeline, repo: Repository, health: SourceHealth) -> None:
        self._pipeline = pipeline
        self._repo = repo
        self._health = health
        self._client: httpx.AsyncClient | None = None

    async def run(self, poll_interval: int = DEFAULT_POLL_INTERVAL) -> None:
        async with httpx.AsyncClient(
            timeout=DEFAULT_TIMEOUT,
            follow_redirects=True,
            headers={"User-Agent": "SignalWatcher/1.0 (news aggregator)"},
        ) as client:
            self._client = client
            while True:
                new_items = 0
                entries = self._repo.get_watchlist_enabled()
                for i, entry in enumerate(entries):
                    url = build_query_url(entry)
                    try:
                        count = await self._fetch_articles(entry, url)
                        new_items += count
                    except Exception as exc:
                        self._health.record_error(f"{entry.name}: {exc}")
                    # brief pause between queries — GDELT has no auth but be polite
                    if i < len(entries) - 1:
                        await asyncio.sleep(2)
                self._health.record_success(new_items)
                await asyncio.sleep(self._health.poll_interval or poll_interval)

    async def _fetch_articles(self, entry: WatchlistEntry, url: str) -> int:
        assert self._client is not None
        response = await self._client.get(url)
        response.raise_for_status()
        data: dict[str, Any] = response.json()
        articles = data.get("articles") or []
        count = 0
        for article in articles:
            raw = _article_to_raw(article)
            if raw:
                await self._pipeline.ingest(raw)
                count += 1
        log.debug("gdelt %s: fetched %d items", entry.name, count)
        return count


def _parse_gdelt_date(seendate: str | None) -> str | None:
    """Parse GDELT seendate format: 20240101T120000Z → ISO 8601."""
    if not seendate:
        return None
    try:
        dt = datetime.strptime(seendate, "%Y%m%dT%H%M%SZ").replace(tzinfo=UTC)
        # Reject items older than 24 h
        if dt < datetime.now(UTC) - timedelta(hours=24):
            return None
        return dt.isoformat()
    except ValueError:
        return None


def _article_to_raw(article: dict[str, Any]) -> RawItem | None:
    url = article.get("url", "").strip()
    title = article.get("title", "").strip()
    if not url or not title or not url.startswith(("http://", "https://")):
        return None

    seendate = article.get("seendate")
    published_at = _parse_gdelt_date(seendate)
    if published_at is None and seendate:
        # Date was present but too old — skip
        return None

    domain = article.get("domain", "").strip()
    source_name = domain or SOURCE_DISPLAY

    return RawItem(
        source=SOURCE_ID,
        source_name=source_name,
        title=title,
        text=None,  # GDELT artlist API returns no body text
        url=url,
        author=None,
        published_at=published_at,
    )
