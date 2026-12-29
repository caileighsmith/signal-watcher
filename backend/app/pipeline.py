import asyncio
import hashlib
import logging
import re
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta

from .classifier import LLMProvider, get_classifier
from .embeddings import EmbeddingProvider
from .keyword import (
    CLUSTER_WINDOW_HOURS,
    JACCARD_THRESHOLD,
    find_matched_keywords,
    find_matching_entry_ids,
    jaccard,
    normalize_tokens,
)
from .models import RawItem, StoryResponse
from .repository import Repository

SOCIAL_SOURCES = frozenset({"bluesky", "mastodon", "wikipedia"})
SOCIAL_JACCARD_THRESHOLD = 0.35
_URL_RE = re.compile(r"https?://\S+")

log = logging.getLogger(__name__)

BroadcastFn = Callable[[str, StoryResponse], Awaitable[None]]


def _url_id(url: str) -> str:
    return hashlib.sha256(url.encode()).hexdigest()[:16]


def _parse_latency(published_at: str | None, seen_at: str) -> float | None:
    if not published_at:
        return None
    try:
        pub = datetime.fromisoformat(published_at.replace("Z", "+00:00"))
        seen = datetime.fromisoformat(seen_at.replace("Z", "+00:00"))
        delta = (seen - pub).total_seconds()
        return max(0.0, delta)
    except (ValueError, TypeError):
        return None


class Pipeline:
    def __init__(
        self,
        repo: Repository,
        broadcast: BroadcastFn,
        provider: LLMProvider | None = None,
        embed_provider: EmbeddingProvider | None = None,
    ) -> None:
        self._repo = repo
        self._broadcast = broadcast
        self._provider = provider
        self._embed_provider = embed_provider
        self._lock = asyncio.Lock()

    async def ingest(self, raw: RawItem) -> None:
        async with self._lock:
            await self._process(raw)

    async def _process(self, raw: RawItem) -> None:
        item_id = _url_id(raw.url)

        if self._repo.item_exists(item_id):
            return

        seen_at = datetime.now(UTC).isoformat()
        latency = _parse_latency(raw.published_at, seen_at)

        # Keyword match
        entries = self._repo.get_watchlist_enabled()
        matched_ids = find_matching_entry_ids(raw.title, raw.text, entries)
        if not matched_ids:
            return

        # Collect the specific keywords that triggered the match (deduplicated, order-preserving)
        haystack = f"{raw.title} {raw.text or ''}"
        seen_kws: set[str] = set()
        matched_keywords: list[str] = []
        for entry in entries:
            if entry.id in matched_ids:
                for kw in find_matched_keywords(haystack, entry):
                    if kw not in seen_kws:
                        matched_keywords.append(kw)
                        seen_kws.add(kw)

        # Find or create story cluster
        story = self._find_or_create_story(raw, matched_ids, seen_at)

        # Insert item
        self._repo.insert_item(
            item_id=item_id,
            source=raw.source,
            source_name=raw.source_name,
            title=raw.title,
            text=raw.text,
            url=raw.url,
            author=raw.author,
            published_at=raw.published_at,
            seen_at=seen_at,
            latency_seconds=latency,
            matched_watchlist_ids=matched_ids,
            matched_keywords=matched_keywords,
            story_id=story.id,
        )
        self._repo.record_story_event(story.id, "source_added", raw.source_name)

        # Recompute story stats
        prev_confidence = story.confidence
        updated_story = self._repo.refresh_story_stats(story.id)
        if updated_story.confidence != prev_confidence:
            self._repo.record_story_event(updated_story.id, "confidence_changed", updated_story.confidence)

        # Embargo detection: flag coordinated releases (5+ sources within 90s)
        if updated_story.source_count >= 5:
            is_embargo = self._repo.check_embargo(updated_story.id)
            if is_embargo != updated_story.is_embargo_release:
                self._repo.set_embargo_flag(updated_story.id, is_embargo)
                refreshed = self._repo.get_story(updated_story.id)
                if refreshed is not None:
                    updated_story = refreshed

        # Capture intent before cache clear so we can detect narrative shifts after re-classification
        prev_intent: str | None = (
            updated_story.classifier_result.get("intent")
            if updated_story.classifier_result
            else None
        )

        # Clear stale classifier cache when source_count has grown by ≥2 since last classification
        if (
            self._provider is not None
            and updated_story.classifier_result is not None
            and updated_story.classifier_source_count is not None
            and updated_story.source_count - updated_story.classifier_source_count >= 2
        ):
            settings = self._repo.get_settings()
            if settings.mode == "ai":
                self._repo.clear_classifier_cache(updated_story.id)
                refreshed = self._repo.get_story(updated_story.id)
                if refreshed is not None:
                    updated_story = refreshed

        # AI classification (opt-in — only when provider configured and mode=ai)
        if self._provider is not None and updated_story.classifier_result is None:
            settings = self._repo.get_settings()
            if settings.mode == "ai" and updated_story.source_count >= settings.ai_min_sources:
                classifier = get_classifier("ai", self._provider)
                matched_entry = next((e for e in entries if e.id in matched_ids), None)
                if matched_entry is not None:
                    known_entities = self._repo.get_known_entities_for_watchlist(matched_entry.id)
                    result = await classifier.classify(updated_story, matched_entry, body=raw.text, known_entities=known_entities)
                    result_dict = result.to_dict()
                    self._repo.update_classifier_cache(updated_story.id, result_dict, updated_story.source_count)
                    self._repo.record_story_event(
                        updated_story.id, "classified", result_dict.get("intent") or None
                    )
                    new_intent = result_dict.get("intent") or None
                    if prev_intent and new_intent and prev_intent != new_intent:
                        self._repo.record_story_event(
                            updated_story.id,
                            "narrative_shift",
                            f"{prev_intent} → {new_intent}",
                        )
                    refreshed = self._repo.get_story(updated_story.id)
                    if refreshed is not None:
                        updated_story = refreshed

        # Embed the story asynchronously (non-blocking, fail-safe)
        if self._embed_provider is not None and not self._repo.db.execute(
            "SELECT 1 FROM story_embeddings WHERE story_id = ?", (updated_story.id,)
        ).fetchone():
            asyncio.create_task(
                self._embed_story(updated_story.id, updated_story.headline, raw.text),
                name=f"embed_{updated_story.id}",
            )

        event_type = "story_created" if updated_story.source_count == 1 else "story_updated"
        await self._broadcast(event_type, updated_story)
        log.info(
            "ingested item source=%s story_id=%d confidence=%s",
            raw.source, updated_story.id, updated_story.confidence,
        )

    async def _embed_story(self, story_id: int, headline: str, body: str | None) -> None:
        if self._embed_provider is None:
            return
        try:
            words = f"{headline} {body or ''}".split()
            text = " ".join(words[:300])
            embedding = await self._embed_provider.embed(text)
            self._repo.store_embedding(story_id, embedding, self._embed_provider.model_name)
        except Exception as exc:
            log.warning("embed failed for story %d: %s", story_id, exc)

    def _find_or_create_story(
        self, raw: RawItem, matched_ids: list[int], seen_at: str
    ) -> StoryResponse:
        is_social = raw.source in SOCIAL_SOURCES

        # For social posts that contain a URL: check if that article is already
        # in a story and attach directly — handles "repost of a news article" case.
        if is_social and raw.text:
            for url in _URL_RE.findall(raw.text):
                existing = self._repo.find_story_by_item_url(url)
                if existing is not None:
                    return existing

        cutoff = (datetime.now(UTC) - timedelta(hours=CLUSTER_WINDOW_HOURS)).isoformat()
        candidates = self._repo.get_recent_stories_for_clustering(matched_ids, cutoff)

        item_tokens = normalize_tokens(raw.title)
        best_story: StoryResponse | None = None
        best_sim = 0.0

        for candidate in candidates:
            sim = jaccard(item_tokens, normalize_tokens(candidate.headline))
            if sim > best_sim:
                best_sim = sim
                best_story = candidate

        # Social posts use a lower threshold — short noisy text clusters more loosely
        threshold = SOCIAL_JACCARD_THRESHOLD if is_social else JACCARD_THRESHOLD
        if best_story and best_sim >= threshold:
            return best_story

        story = self._repo.create_story(
            headline=raw.title,
            source=raw.source,
            source_name=raw.source_name,
            first_seen_at=seen_at,
            matched_watchlist_ids=matched_ids,
        )
        self._repo.record_story_event(story.id, "first_seen", raw.source_name)
        return story
