import asyncio
import logging
from datetime import UTC, datetime
from typing import Any

import httpx

from ..collectors.base import SourceHealth
from ..models import RawItem, WatchlistEntry
from ..pipeline import Pipeline
from ..repository import Repository

log = logging.getLogger(__name__)

SOURCE_ID = "github"
SOURCE_DISPLAY = "GitHub"
DEFAULT_POLL_INTERVAL = 600
DEFAULT_TIMEOUT = 15.0
SEARCH_REPOS_URL = "https://api.github.com/search/repositories"
SEARCH_RELEASES_URL = "https://api.github.com/search/releases"
RATE_LIMIT_THRESHOLD = 5
MAX_RESULTS_PER_QUERY = 5


def _build_query(entry: WatchlistEntry) -> str:
    return " ".join(entry.keywords[:3])


def _rate_limit_low(response: httpx.Response) -> bool:
    remaining = response.headers.get("X-RateLimit-Remaining", "")
    try:
        return int(remaining) < RATE_LIMIT_THRESHOLD
    except (ValueError, TypeError):
        return False


class GitHubCollector:
    def __init__(
        self,
        pipeline: Pipeline,
        repo: Repository,
        health: SourceHealth,
        contact_email: str = "",
    ) -> None:
        self._pipeline = pipeline
        self._repo = repo
        self._health = health
        self._contact_email = contact_email

    async def run(self, poll_interval: int = DEFAULT_POLL_INTERVAL) -> None:
        user_agent = f"signal-watcher/1.0 ({self._contact_email})" if self._contact_email else "signal-watcher/1.0"
        async with httpx.AsyncClient(
            timeout=DEFAULT_TIMEOUT,
            follow_redirects=True,
            headers={
                "User-Agent": user_agent,
                "Accept": "application/vnd.github+json",
                "X-GitHub-Api-Version": "2022-11-28",
            },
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
                    log.warning("github fetch error: %s", exc)
                await asyncio.sleep(self._health.poll_interval or poll_interval)

    async def _fetch(self, client: httpx.AsyncClient, entries: list[Any]) -> int:
        count = 0
        seen_urls: set[str] = set()
        for entry in entries:
            query = _build_query(entry)
            if not query:
                continue

            # Search repositories
            try:
                resp = await client.get(
                    SEARCH_REPOS_URL,
                    params={"q": query, "sort": "updated", "order": "desc"},
                )
                resp.raise_for_status()
                if _rate_limit_low(resp):
                    log.warning("github: rate limit low (remaining < %d), skipping remaining polls", RATE_LIMIT_THRESHOLD)
                    return count
                for item in resp.json().get("items", [])[:MAX_RESULTS_PER_QUERY]:
                    raw = _repo_to_raw(item)
                    if raw is None or raw.url in seen_urls:
                        continue
                    seen_urls.add(raw.url)
                    await self._pipeline.ingest(raw)
                    count += 1
            except httpx.HTTPStatusError as exc:
                log.warning("github repos search error for '%s': %s", entry.name, exc)

            # Search releases
            try:
                resp = await client.get(
                    SEARCH_RELEASES_URL,
                    params={"q": query},
                )
                resp.raise_for_status()
                if _rate_limit_low(resp):
                    log.warning("github: rate limit low (remaining < %d), skipping remaining polls", RATE_LIMIT_THRESHOLD)
                    return count
                for item in resp.json().get("items", [])[:MAX_RESULTS_PER_QUERY]:
                    raw = _release_to_raw(item)
                    if raw is None or raw.url in seen_urls:
                        continue
                    seen_urls.add(raw.url)
                    await self._pipeline.ingest(raw)
                    count += 1
            except httpx.HTTPStatusError as exc:
                log.warning("github releases search error for '%s': %s", entry.name, exc)

        log.debug("github: fetched %d items", count)
        return count


def _repo_to_raw(item: dict[str, Any]) -> RawItem | None:
    full_name = (item.get("full_name") or "").strip()
    if not full_name:
        return None

    html_url = (item.get("html_url") or "").strip()
    if not html_url:
        return None

    description = (item.get("description") or "").strip()
    title = f"{full_name}: {description}" if description else full_name

    published_at = item.get("updated_at")
    if published_at:
        try:
            dt = datetime.fromisoformat(published_at.replace("Z", "+00:00"))
            published_at = dt.astimezone(UTC).isoformat()
        except ValueError:
            pass

    return RawItem(
        source=SOURCE_ID,
        source_name=SOURCE_DISPLAY,
        title=title[:300],
        text=None,
        url=html_url,
        author=None,
        published_at=published_at,
    )


def _release_to_raw(item: dict[str, Any]) -> RawItem | None:
    html_url = (item.get("html_url") or "").strip()
    if not html_url:
        return None

    name = (item.get("name") or item.get("tag_name") or "").strip()
    repo = item.get("repository") or {}
    repo_name = (repo.get("full_name") or repo.get("name") or "").strip()

    if repo_name and name:
        title = f"{repo_name} — {name}"
    elif repo_name:
        title = f"{repo_name} release"
    elif name:
        title = name
    else:
        return None

    published_at = item.get("published_at")
    if published_at:
        try:
            dt = datetime.fromisoformat(published_at.replace("Z", "+00:00"))
            published_at = dt.astimezone(UTC).isoformat()
        except ValueError:
            pass

    return RawItem(
        source=SOURCE_ID,
        source_name=SOURCE_DISPLAY,
        title=title[:300],
        text=None,
        url=html_url,
        author=None,
        published_at=published_at,
    )
