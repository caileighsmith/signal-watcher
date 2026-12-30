"""
Public Telegram channel collector.

Scrapes t.me/s/{channel} (the public channel preview endpoint) for each
configured channel. No auth required for public channels; no Telegram API key
needed. Posts are deduped by their t.me URL in the pipeline.

Configure channels in settings.sources["telegram"]["channels"]:
  ["bbcrussian", "meduzaproject", "reuters"]
"""
import asyncio
import logging
import re
from datetime import UTC, datetime, timedelta
from html.parser import HTMLParser

import httpx

from ..collectors.base import SourceHealth
from ..models import RawItem
from ..pipeline import Pipeline
from ..repository import Repository

log = logging.getLogger(__name__)

SOURCE_ID = "telegram"
SOURCE_DISPLAY = "Telegram"
DEFAULT_TIMEOUT = 20.0
DEFAULT_POLL_INTERVAL = 300

_MAX_AGE_HOURS = 24

# Browser-like UA — t.me/s returns full HTML with one
_UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/120.0.0.0 Safari/537.36"
)


# ── HTML parser ────────────────────────────────────────────────────────────────

class _TgParser(HTMLParser):
    """Minimal parser for t.me/s/{channel} HTML. Extracts post text, URL, timestamp."""

    def __init__(self, channel: str) -> None:
        super().__init__(convert_charrefs=True)
        self._channel = channel.lower()
        self._posts: list[dict] = []
        self._cur: dict | None = None
        self._text_depth = 0
        self._buf: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attr = dict(attrs)
        cls = attr.get("class") or ""

        if tag == "article":
            data_post = attr.get("data-post") or ""
            safe_url = _validate_post_url(self._channel, data_post)
            if safe_url:
                self._cur = {"url": safe_url, "published_at": None, "text": ""}
                self._text_depth = 0
                self._buf = []

        if self._cur is None:
            return

        if tag == "div" and "tgme_widget_message_text" in cls:
            self._text_depth = 1
            self._buf = []
        elif self._text_depth > 0 and tag == "div":
            self._text_depth += 1
        elif tag == "time":
            dt_str = attr.get("datetime") or ""
            if dt_str and self._cur["published_at"] is None:
                self._cur["published_at"] = dt_str

    def handle_endtag(self, tag: str) -> None:
        if self._cur is None:
            return
        if self._text_depth > 0 and tag == "div":
            self._text_depth -= 1
            if self._text_depth == 0:
                self._cur["text"] = " ".join(self._buf).strip()
        if tag == "article":
            if self._cur.get("url"):
                self._posts.append(self._cur)
            self._cur = None

    def handle_data(self, data: str) -> None:
        if self._text_depth > 0:
            stripped = data.strip()
            if stripped:
                self._buf.append(stripped)

    @property
    def posts(self) -> list[dict]:
        return self._posts


def _validate_post_url(channel: str, data_post: str) -> str | None:
    """Build a safe t.me URL from data-post attribute. Returns None if invalid."""
    parts = data_post.split("/")
    if len(parts) != 2:
        return None
    ch, post_id = parts
    if ch.lower() != channel.lower():
        return None
    if not post_id.isdigit():
        return None
    return f"https://t.me/{ch}/{post_id}"


# ── Collector ──────────────────────────────────────────────────────────────────

class TelegramCollector:
    def __init__(
        self,
        pipeline: Pipeline,
        repo: Repository,
        health: SourceHealth,
    ) -> None:
        self._pipeline = pipeline
        self._repo = repo
        self._health = health

    def _get_channels(self) -> list[str]:
        """Read channel list from settings on every poll so UI changes take effect immediately."""
        settings = self._repo.get_settings()
        src = settings.sources.get("telegram") or {}
        channels = src.get("channels") if isinstance(src, dict) else None
        return [str(c) for c in (channels or []) if str(c).strip()]

    async def run(self, poll_interval: int = DEFAULT_POLL_INTERVAL) -> None:
        async with httpx.AsyncClient(
            timeout=DEFAULT_TIMEOUT,
            follow_redirects=True,
            headers={"User-Agent": _UA},
        ) as client:
            while True:
                channels = self._get_channels()
                new_items = 0
                if not channels:
                    log.debug("telegram: no channels configured — skipping poll")
                else:
                    for i, channel in enumerate(channels):
                        try:
                            count = await self._fetch_channel(client, channel)
                            new_items += count
                        except Exception as exc:
                            self._health.record_error(f"@{channel}: {exc}")
                        if i < len(channels) - 1:
                            await asyncio.sleep(2)
                self._health.record_success(new_items)
                await asyncio.sleep(self._health.poll_interval or poll_interval)

    async def _fetch_channel(self, client: httpx.AsyncClient, channel: str) -> int:
        url = f"https://t.me/s/{channel}"
        response = await client.get(url)
        if response.status_code == 404:
            log.warning("telegram: channel @%s not found (404)", channel)
            return 0
        response.raise_for_status()

        parser = _TgParser(channel)
        parser.feed(response.text)

        cutoff = datetime.now(UTC) - timedelta(hours=_MAX_AGE_HOURS)
        count = 0
        for post in parser.posts:
            raw = _post_to_raw(post, channel, cutoff)
            if raw:
                await self._pipeline.ingest(raw)
                count += 1

        log.debug("telegram @%s: fetched %d items", channel, count)
        return count


def _post_to_raw(post: dict, channel: str, cutoff: datetime) -> RawItem | None:
    url = post.get("url", "")
    text = post.get("text", "").strip()
    published_at_str = post.get("published_at")

    if not url or not text:
        return None

    # Parse and validate timestamp
    published_at: str | None = None
    if published_at_str:
        try:
            dt = datetime.fromisoformat(published_at_str)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=UTC)
            if dt < cutoff:
                return None  # too old
            published_at = dt.isoformat()
        except ValueError:
            pass  # keep None; pipeline will accept it

    # First line/sentence becomes the title
    first_line = text.split("\n")[0].strip()
    title = first_line[:200] if first_line else text[:200]

    words = text.split()
    body = " ".join(words[:500]) if words else None

    return RawItem(
        source=SOURCE_ID,
        source_name=f"@{channel}",
        title=title,
        text=body,
        url=url,
        author=channel,
        published_at=published_at,
    )
