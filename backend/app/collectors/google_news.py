import asyncio
import logging
import re
import urllib.parse
from typing import Any

import feedparser
import httpx

from ..collectors.base import SourceHealth
from ..collectors.rss_news import _is_too_old, _parse_pub_date
from ..models import RawItem, WatchlistEntry
from ..pipeline import Pipeline
from ..repository import Repository

log = logging.getLogger(__name__)

SOURCE_ID = "google_news"
SOURCE_DISPLAY = "Google News"
DEFAULT_TIMEOUT = 15.0
DEFAULT_POLL_INTERVAL = 300
MAX_KEYWORDS_PER_QUERY = 5


def build_search_url(entry: WatchlistEntry) -> str:
    """Build a Google News RSS search URL from a watchlist entry's keywords."""
    keywords = entry.keywords[:MAX_KEYWORDS_PER_QUERY]
    # Quote multi-word phrases; leave single words bare
    terms = [f'"{kw}"' if " " in kw else kw for kw in keywords]
    query = " OR ".join(terms)
    encoded = urllib.parse.quote_plus(query)
    return f"https://news.google.com/rss/search?q={encoded}&hl=en-US&gl=US&ceid=US:en"


class GoogleNewsCollector:
    def __init__(self, pipeline: Pipeline, repo: Repository, health: SourceHealth) -> None:
        self._pipeline = pipeline
        self._repo = repo
        self._health = health
        self._etags: dict[str, str] = {}
        self._last_modified: dict[str, str] = {}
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
                for entry in entries:
                    url = build_search_url(entry)
                    try:
                        count = await self._fetch_feed(entry.name, url)
                        new_items += count
                    except Exception as exc:
                        self._health.record_error(f"{entry.name}: {exc}")
                self._health.record_success(new_items)
                await asyncio.sleep(self._health.poll_interval or poll_interval)

    async def _fetch_feed(self, entry_name: str, url: str) -> int:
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
        for feed_entry in feed.entries:
            raw = _entry_to_raw_google(feed_entry)
            if raw:
                await self._pipeline.ingest(raw)
                count += 1
        log.debug("google_news %s: fetched %d items", entry_name, count)
        return count


def _extract_publisher(title: str) -> tuple[str, str]:
    """Split 'Headline text - Publisher Name' into (headline, publisher).
    Returns (original_title, SOURCE_DISPLAY) if the pattern isn't found."""
    idx = title.rfind(" - ")
    if idx > 0:
        return title[:idx].strip(), title[idx + 3:].strip()
    return title, SOURCE_DISPLAY


def _entry_to_raw_google(entry: Any) -> RawItem | None:
    link = getattr(entry, "link", None) or getattr(entry, "id", None)
    title = getattr(entry, "title", None)
    if not link or not title or not link.startswith(("http://", "https://")):
        return None
    body_html = ""
    if hasattr(entry, "content") and entry.content:
        try:
            body_html = entry.content[0].value or ""
        except (IndexError, AttributeError):
            pass
    if not body_html:
        body_html = getattr(entry, "summary", None) or ""
    stripped = re.sub(r"<[^>]+>", " ", body_html).strip()
    words = stripped.split()
    text = " ".join(words[:500]) if words else None
    pub = _parse_pub_date(entry)
    if _is_too_old(pub):
        return None
    clean_title, publisher = _extract_publisher(title.strip())
    return RawItem(
        source=SOURCE_ID,
        source_name=publisher,
        title=clean_title,
        text=text,
        url=link.strip(),
        author=getattr(entry, "author", None),
        published_at=pub,
    )
