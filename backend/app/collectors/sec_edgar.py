import asyncio
import calendar
import logging
import re
from datetime import UTC, datetime
from typing import Any

import feedparser
import httpx

from ..collectors.base import SourceHealth
from ..models import RawItem
from ..pipeline import Pipeline

log = logging.getLogger(__name__)

SOURCE_ID = "sec_edgar"
SOURCE_DISPLAY = "SEC EDGAR"
EDGAR_FEED_URL = (
    "https://www.sec.gov/cgi-bin/browse-edgar"
    "?action=getcurrent&type=8-K&dateb=&owner=include&count=40&output=atom"
)
DEFAULT_POLL_INTERVAL = 600
DEFAULT_TIMEOUT = 20.0


class SECEdgarCollector:
    def __init__(self, pipeline: Pipeline, health: SourceHealth, contact_email: str) -> None:
        self._pipeline = pipeline
        self._health = health
        self._contact_email = contact_email
        self._etag: str | None = None
        self._last_modified: str | None = None

    async def run(self, poll_interval: int = DEFAULT_POLL_INTERVAL) -> None:
        # SEC requires a descriptive User-Agent with a contact address
        headers = {"User-Agent": f"SignalWatcher/1.0 {self._contact_email}"}
        async with httpx.AsyncClient(
            timeout=DEFAULT_TIMEOUT,
            follow_redirects=True,
            headers=headers,
        ) as client:
            while True:
                try:
                    count = await self._fetch(client)
                    self._health.record_success(count)
                except asyncio.CancelledError:
                    raise
                except Exception as exc:
                    self._health.record_error(str(exc))
                    log.warning("sec_edgar fetch error: %s", exc)
                await asyncio.sleep(self._health.poll_interval or poll_interval)

    async def _fetch(self, client: httpx.AsyncClient) -> int:
        req_headers: dict[str, str] = {}
        if self._etag:
            req_headers["If-None-Match"] = self._etag
        if self._last_modified:
            req_headers["If-Modified-Since"] = self._last_modified

        response = await client.get(EDGAR_FEED_URL, headers=req_headers)

        if response.status_code == 304:
            return 0

        response.raise_for_status()

        if etag := response.headers.get("etag"):
            self._etag = etag
        if lm := response.headers.get("last-modified"):
            self._last_modified = lm

        feed = feedparser.parse(response.text)
        count = 0
        for entry in feed.entries:
            raw = _entry_to_raw(entry)
            if raw:
                await self._pipeline.ingest(raw)
                count += 1
        return count


def _parse_date(entry: Any) -> str | None:
    # EDGAR Atom uses 'updated'; fallback to 'published'
    for parsed_attr, str_attr in (("updated_parsed", "updated"), ("published_parsed", "published")):
        parsed = getattr(entry, parsed_attr, None)
        if parsed:
            try:
                return datetime.fromtimestamp(calendar.timegm(parsed), tz=UTC).isoformat()
            except Exception:
                pass
        raw = getattr(entry, str_attr, None)
        if raw:
            return raw
    return None


def _entry_to_raw(entry: Any) -> RawItem | None:
    title = getattr(entry, "title", None)
    # feedparser puts the href in entry.link for Atom
    link = getattr(entry, "link", None) or getattr(entry, "id", None)
    if not title or not link:
        return None
    if not (link.startswith("http://") or link.startswith("https://")):
        return None

    summary = getattr(entry, "summary", None) or ""
    text = re.sub(r"<[^>]+>", " ", summary).strip() or None

    return RawItem(
        source=SOURCE_ID,
        source_name=SOURCE_DISPLAY,
        title=title.strip(),
        text=text,
        url=link.strip(),
        author=None,
        published_at=_parse_date(entry),
    )
