import asyncio
import logging
import re
from datetime import UTC, datetime
from typing import Any

import httpx

from ..collectors.base import SourceHealth
from ..keyword import find_matching_entry_ids
from ..models import RawItem
from ..pipeline import Pipeline
from ..repository import Repository

log = logging.getLogger(__name__)

SOURCE_ID = "mastodon"
SOURCE_DISPLAY = "Mastodon"
DEFAULT_POLL_INTERVAL = 60
DEFAULT_TIMEOUT = 15.0
PUBLIC_TIMELINE_URL = "https://mastodon.social/api/v1/timelines/public?limit=40"


def _strip_html(text: str) -> str:
    return re.sub(r"<[^>]+>", " ", text).strip()


class MastodonCollector:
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
                    log.warning("mastodon fetch error: %s", exc)
                await asyncio.sleep(self._health.poll_interval or poll_interval)

    async def _fetch(self, client: httpx.AsyncClient, entries: list[Any]) -> int:
        response = await client.get(PUBLIC_TIMELINE_URL)
        response.raise_for_status()
        posts = response.json()
        count = 0
        for post in posts:
            raw = _post_to_raw(post)
            if raw is None:
                continue
            if not find_matching_entry_ids(raw.title, raw.text, entries):
                continue
            await self._pipeline.ingest(raw)
            count += 1
        log.debug("mastodon: fetched %d matching items from %d posts", count, len(posts))
        return count


def _post_to_raw(post: dict[str, Any]) -> RawItem | None:
    content = (post.get("content") or "").strip()
    if not content:
        return None

    text = _strip_html(content)
    if not text:
        return None

    url = post.get("url")
    if not url:
        return None

    title = text[:200].strip()
    body = text[200:].strip() or None

    account = post.get("account") or {}
    author = account.get("acct") or account.get("username")

    published_at = post.get("created_at")
    if published_at:
        try:
            dt = datetime.fromisoformat(published_at.replace("Z", "+00:00"))
            published_at = dt.astimezone(UTC).isoformat()
        except ValueError:
            pass

    return RawItem(
        source=SOURCE_ID,
        source_name=SOURCE_DISPLAY,
        title=title,
        text=body,
        url=url,
        author=author,
        published_at=published_at,
    )
