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
MAX_HASHTAGS = 30  # cap per poll cycle to avoid hammering the instance
TAG_LIMIT = 20     # posts per hashtag request


def _strip_html(text: str) -> str:
    return re.sub(r"<[^>]+>", " ", text).strip()


def _keywords_to_hashtags(entries: list[Any]) -> list[str]:
    """Derive unique hashtag-safe strings from watchlist names + keywords."""
    seen: set[str] = set()
    tags: list[str] = []
    for entry in entries:
        candidates = [entry.name, *entry.keywords]
        for kw in candidates:
            # hashtags are alphanumeric only, case-insensitive
            tag = re.sub(r"[^a-z0-9]", "", kw.lower())
            if tag and tag not in seen:
                seen.add(tag)
                tags.append(tag)
            if len(tags) >= MAX_HASHTAGS:
                return tags
    return tags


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
        if not entries:
            return 0

        tags = _keywords_to_hashtags(entries)
        if not tags:
            return 0

        seen_urls: set[str] = set()
        count = 0

        for tag in tags:
            url = f"https://mastodon.social/api/v1/timelines/tag/{tag}?limit={TAG_LIMIT}"
            try:
                response = await client.get(url)
                response.raise_for_status()
            except httpx.HTTPStatusError as exc:
                log.debug("mastodon tag %r: %s", tag, exc)
                continue

            for post in response.json():
                raw = _post_to_raw(post)
                if raw is None or raw.url in seen_urls:
                    continue
                seen_urls.add(raw.url)
                if not find_matching_entry_ids(raw.title, raw.text, entries):
                    continue
                await self._pipeline.ingest(raw)
                count += 1

            # gentle rate limiting between hashtag requests
            await asyncio.sleep(0.5)

        log.debug("mastodon: %d matching items across %d hashtags", count, len(tags))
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
