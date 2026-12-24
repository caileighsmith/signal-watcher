import asyncio
import logging
import re
from datetime import UTC, datetime, timedelta
from email.utils import parsedate_to_datetime
from typing import TYPE_CHECKING, Any

import feedparser
import httpx

from ..collectors.base import SourceHealth
from ..models import RawItem
from ..pipeline import Pipeline

if TYPE_CHECKING:
    from ..repository import Repository

log = logging.getLogger(__name__)

SOURCE_ID = "rss_news"
SOURCE_DISPLAY = "News RSS"
DEFAULT_TIMEOUT = 15.0
DEFAULT_POLL_INTERVAL = 300


class RSSNewsCollector:
    def __init__(self, pipeline: Pipeline, health: SourceHealth) -> None:
        self._pipeline = pipeline
        self._health = health
        self._etags: dict[str, str] = {}
        self._last_modified: dict[str, str] = {}
        self._client: httpx.AsyncClient | None = None

    async def run(
        self,
        feeds: list[dict[str, str]],
        poll_interval: int = DEFAULT_POLL_INTERVAL,
        repo: "Repository | None" = None,
    ) -> None:
        async with httpx.AsyncClient(timeout=DEFAULT_TIMEOUT, follow_redirects=True) as client:
            self._client = client
            while True:
                new_items = 0
                global_urls: set[str] = set()
                for feed_cfg in feeds:
                    name = feed_cfg.get("name", "RSS")
                    url = feed_cfg.get("url", "")
                    if not url:
                        continue
                    global_urls.add(url)
                    try:
                        count = await self._fetch_feed(name, url)
                        new_items += count
                    except Exception as exc:
                        self._health.record_error(f"{name}: {exc}")
                if repo is not None:
                    for entry in repo.get_watchlist_enabled():
                        for url in entry.custom_feeds:
                            if not url or url in global_urls:
                                continue
                            try:
                                count = await self._fetch_feed(entry.name, url)
                                new_items += count
                            except Exception as exc:
                                self._health.record_error(f"{entry.name} custom feed: {exc}")
                self._health.record_success(new_items)
                await asyncio.sleep(self._health.poll_interval or poll_interval)

    async def _fetch_feed(self, name: str, url: str) -> int:
        assert self._client is not None
        headers: dict[str, str] = {}
        if url in self._etags:
            headers["If-None-Match"] = self._etags[url]
        if url in self._last_modified:
            headers["If-Modified-Since"] = self._last_modified[url]

        response = await self._client.get(url, headers=headers)

        if response.status_code == 304:
            return 0

        response.raise_for_status()

        if etag := response.headers.get("etag"):
            self._etags[url] = etag
        if lm := response.headers.get("last-modified"):
            self._last_modified[url] = lm

        feed = feedparser.parse(response.text)
        count = 0
        for entry in feed.entries:
            raw = _entry_to_raw(name, entry)
            if raw:
                await self._pipeline.ingest(raw)
                count += 1
        return count


INGEST_CUTOFF_HOURS = 24


def _is_too_old(published_at: str | None) -> bool:
    """Return True if published_at is older than INGEST_CUTOFF_HOURS. Items with no date pass."""
    if not published_at:
        return False
    try:
        dt = datetime.fromisoformat(published_at)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=UTC)
        return dt < datetime.now(UTC) - timedelta(hours=INGEST_CUTOFF_HOURS)
    except Exception:
        return False


def _parse_pub_date(entry: Any) -> str | None:
    # feedparser normalises pubDate into entry.published_parsed (time.struct_time UTC)
    if hasattr(entry, "published") and entry.published:
        try:
            dt = parsedate_to_datetime(entry.published)
            return dt.isoformat()
        except Exception:
            pass
    if hasattr(entry, "published_parsed") and entry.published_parsed:
        try:
            import calendar
            ts = calendar.timegm(entry.published_parsed)
            from datetime import UTC, datetime
            return datetime.fromtimestamp(ts, tz=UTC).isoformat()
        except Exception:
            pass
    return None


def _entry_to_raw(source_name: str, entry: Any) -> RawItem | None:
    link = getattr(entry, "link", None) or getattr(entry, "id", None)
    title = getattr(entry, "title", None)
    if not link or not title or not (link.startswith("http://") or link.startswith("https://")):
        return None

    # Prefer full article body from entry.content[0].value; fall back to summary
    body_html = ""
    if hasattr(entry, "content") and entry.content:
        try:
            body_html = entry.content[0].value or ""
        except (IndexError, AttributeError):
            pass
    if not body_html:
        body_html = getattr(entry, "summary", None) or ""
    # Strip HTML tags — never render untrusted feed content as HTML
    stripped = re.sub(r"<[^>]+>", " ", body_html).strip()
    # Collapse whitespace then truncate to 500 words
    words = stripped.split()
    text = " ".join(words[:500]) if words else None

    pub = _parse_pub_date(entry)
    if _is_too_old(pub):
        return None
    return RawItem(
        source=SOURCE_ID,
        source_name=source_name,
        title=title.strip(),
        text=text,
        url=link.strip(),
        author=getattr(entry, "author", None),
        published_at=pub,
    )
