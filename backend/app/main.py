import asyncio
import csv
import hmac
import io
import json
import logging
import logging.config
import math
import os
import xml.etree.ElementTree as ET
import zipfile
from collections.abc import AsyncGenerator, Iterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response, StreamingResponse
from sse_starlette.sse import EventSourceResponse

from .classifier import (
    CHAT_PROMPT,
    DIGEST_PROMPT,
    ENTITY_BRIEF_PROMPT,
    GENERATE_PROMPT,
    SEARCH_SYNTHESIS_PROMPT,
    SITREP_PROMPT,
    build_chat_context,
    build_history_section,
    build_memory_section,
    get_provider,
    parse_digest_response,
    parse_entity_brief_response,
    parse_generate_response,
    parse_search_synthesis,
    parse_sitrep_response,
)
from .collectors.base import SourceHealth
from .collectors.bluesky import SOURCE_DISPLAY as BS_DISPLAY
from .collectors.bluesky import SOURCE_ID as BS_ID
from .collectors.bluesky import BlueskyCollector
from .collectors.courtlistener import SOURCE_DISPLAY as CL_DISPLAY
from .collectors.courtlistener import SOURCE_ID as CL_ID
from .collectors.courtlistener import CourtListenerCollector
from .collectors.gdelt import SOURCE_DISPLAY as GDELT_DISPLAY
from .collectors.gdelt import SOURCE_ID as GDELT_ID
from .collectors.gdelt import GDELTCollector
from .collectors.telegram import SOURCE_DISPLAY as TG_DISPLAY
from .collectors.telegram import SOURCE_ID as TG_ID
from .collectors.telegram import TelegramCollector
from .collectors.usaspending import SOURCE_DISPLAY as USA_DISPLAY
from .collectors.usaspending import SOURCE_ID as USA_ID
from .collectors.usaspending import USASpendingCollector
from .collectors.github import SOURCE_DISPLAY as GITHUB_DISPLAY
from .collectors.github import SOURCE_ID as GITHUB_ID
from .collectors.github import GitHubCollector
from .collectors.google_news import SOURCE_DISPLAY as GN_DISPLAY
from .collectors.google_news import SOURCE_ID as GN_ID
from .collectors.google_news import GoogleNewsCollector
from .collectors.hacker_news import SOURCE_DISPLAY as HN_DISPLAY
from .collectors.hacker_news import SOURCE_ID as HN_ID
from .collectors.hacker_news import HackerNewsCollector
from .collectors.mastodon import SOURCE_DISPLAY as MASTODON_DISPLAY
from .collectors.mastodon import SOURCE_ID as MASTODON_ID
from .collectors.mastodon import MastodonCollector
from .collectors.rss_news import SOURCE_DISPLAY, SOURCE_ID, RSSNewsCollector
from .collectors.sec_edgar import SOURCE_DISPLAY as EDGAR_DISPLAY
from .collectors.sec_edgar import SOURCE_ID as EDGAR_ID
from .collectors.sec_edgar import SECEdgarCollector
from .collectors.wikipedia import SOURCE_DISPLAY as WIKIPEDIA_DISPLAY
from .collectors.wikipedia import SOURCE_ID as WIKIPEDIA_ID
from .collectors.wikipedia import WikipediaCollector
from .config import config
from .db.init import SCHEMA_VERSION, init_db
from .demo import FIXTURE_ITEMS, run_demo
from .embeddings import OllamaEmbedProvider, get_embed_provider
from .enrichment import fetch_ddg, fetch_wikipedia
from .models import (
    AdminAuthRequest,
    AppSettings,
    ChatRequest,
    ChatResponse,
    ChatSessionDetail,
    ChatSessionSummary,
    ChatSource,
    ChatTitleUpdate,
    DemoInjectRequest,
    DigestListItem,
    DigestResponse,
    DigestTopicResult,
    EmbeddingStatusResponse,
    EntityEnrichment,
    SearchSynthesisRequest,
    SearchSynthesisResponse,
    SilenceAlert,
    SitrepListItem,
    SitrepRequest,
    SitrepResponse,
    SourceProfileUpdate,
    SourceUpdate,
    StoryListResponse,
    StoryResponse,
    StoryWithItems,
    TagRequest,
    TrendAlert,
    WatchlistCreate,
    WatchlistEntry,
    WatchlistGenerateRequest,
    WatchlistGenerateResponse,
    WatchlistTemperature,
    WatchlistUpdate,
    WebhookUrlBody,
)
from .pipeline import Pipeline
from .repository import Repository

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger(__name__)


def _cosine_sim(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    mag_a = math.sqrt(sum(x * x for x in a))
    mag_b = math.sqrt(sum(y * y for y in b))
    if mag_a == 0.0 or mag_b == 0.0:
        return 0.0
    return dot / (mag_a * mag_b)


# ── Global state ───────────────────────────────────────────────────────────────

_sse_queues: list[asyncio.Queue[dict[str, Any]]] = []

_health_registry: dict[str, SourceHealth] = {
    SOURCE_ID: SourceHealth(source_id=SOURCE_ID, source_name=SOURCE_DISPLAY, poll_interval=300),
    GITHUB_ID: SourceHealth(source_id=GITHUB_ID, source_name=GITHUB_DISPLAY, poll_interval=600),
    GN_ID: SourceHealth(source_id=GN_ID, source_name=GN_DISPLAY, poll_interval=300),
    HN_ID: SourceHealth(source_id=HN_ID, source_name=HN_DISPLAY, poll_interval=300),
    BS_ID: SourceHealth(source_id=BS_ID, source_name=BS_DISPLAY, poll_interval=None),
    MASTODON_ID: SourceHealth(source_id=MASTODON_ID, source_name=MASTODON_DISPLAY, poll_interval=60),
    WIKIPEDIA_ID: SourceHealth(source_id=WIKIPEDIA_ID, source_name=WIKIPEDIA_DISPLAY, poll_interval=90),
    EDGAR_ID: SourceHealth(source_id=EDGAR_ID, source_name=EDGAR_DISPLAY, poll_interval=600, enabled=False),
    CL_ID: SourceHealth(source_id=CL_ID, source_name=CL_DISPLAY, poll_interval=900),
    GDELT_ID: SourceHealth(source_id=GDELT_ID, source_name=GDELT_DISPLAY, poll_interval=900),
    TG_ID: SourceHealth(source_id=TG_ID, source_name=TG_DISPLAY, poll_interval=300),
    USA_ID: SourceHealth(source_id=USA_ID, source_name=USA_DISPLAY, poll_interval=3600),
}

_collector_tasks_by_id: dict[str, asyncio.Task[None]] = {}

# In-memory digest cache (no DB) — keyed by "result" and "generated_at"
_digest_cache: dict[str, Any] = {}

# Tracks when each entity last fired a trend_alert; key = "type:name"
_trend_fired_at: dict[str, datetime] = {}

# Tracks the last "YYYY-MM-DDTHH:MM" key the daily digest was sent to prevent double-posting
_last_digest_fired_key: str = ""

# Story IDs that have already received a "went cold" Slack alert (in-memory, resets on restart)
_cold_story_alerted: set[int] = set()

# Admin: app start time for uptime reporting, and paused collector source IDs
_app_start_time: datetime = datetime.now(UTC)
_paused_collector_source_ids: set[str] = set()


_CONFIDENCE_RANK = {"unconfirmed": 0, "multiple": 1, "widely_reported": 2}

_VALID_ALERT_TYPES = {"breaking", "digest", "cold_story", "trend", "silence"}


async def _post_slack(url: str, text: str, channel: str = "", thread_ts: str = "") -> dict[str, Any]:
    payload: dict[str, Any] = {"text": text}
    if channel:
        payload["channel"] = channel
    if thread_ts:
        payload["thread_ts"] = thread_ts
    async with httpx.AsyncClient(timeout=10) as client:
        r = await client.post(url, json=payload)
        r.raise_for_status()
        try:
            return r.json()
        except Exception:
            return {}


async def _fire_and_forget_slack(url: str, text: str, channel: str = "", thread_ts: str = "") -> dict[str, Any]:
    try:
        return await _post_slack(url, text, channel, thread_ts)
    except Exception as exc:
        log.warning("slack webhook failed: %s", type(exc).__name__)
        return {}


async def _broadcast(event_type: str, story: Any) -> None:
    msg: dict[str, Any] = {"event": event_type, "data": story.model_dump()}
    dead = []
    for q in _sse_queues:
        try:
            q.put_nowait(msg)
        except asyncio.QueueFull:
            dead.append(q)
    for q in dead:
        if q in _sse_queues:
            _sse_queues.remove(q)


async def start_collector(
    source_id: str,
    settings: AppSettings,
    pipeline: Pipeline,
    repo: Repository,
) -> "asyncio.Task[None] | None":
    """Start a collector task for source_id. Returns None if not startable (e.g. missing config)."""
    if source_id == SOURCE_ID:
        rss_cfg = settings.sources.get(SOURCE_ID, {})
        health = _health_registry[SOURCE_ID]
        health.enabled = True
        health.poll_interval = int(rss_cfg.get("poll_interval", 300))
        collector = RSSNewsCollector(pipeline, health)
        feeds: list[dict[str, str]] = rss_cfg.get("feeds", [])
        task = asyncio.create_task(
            collector.run(feeds, health.poll_interval, repo=repo),
            name="rss_news_collector",
        )
        log.info("RSS news collector started, %d feeds, interval=%ds", len(feeds), health.poll_interval)
        return task

    if source_id == GN_ID:
        gn_cfg = settings.sources.get(GN_ID, {})
        health = _health_registry[GN_ID]
        health.enabled = True
        health.poll_interval = int(gn_cfg.get("poll_interval", 300))
        gn_collector = GoogleNewsCollector(pipeline, repo, health)
        task = asyncio.create_task(
            gn_collector.run(health.poll_interval),
            name="google_news_collector",
        )
        log.info("Google News collector started, interval=%ds", health.poll_interval)
        return task

    if source_id == HN_ID:
        hn_cfg = settings.sources.get(HN_ID, {})
        health = _health_registry[HN_ID]
        health.enabled = True
        health.poll_interval = int(hn_cfg.get("poll_interval", 300))
        hn_collector = HackerNewsCollector(pipeline, repo, health)
        task = asyncio.create_task(
            hn_collector.run(health.poll_interval),
            name="hacker_news_collector",
        )
        log.info("Hacker News collector started, interval=%ds", health.poll_interval)
        return task

    if source_id == BS_ID:
        health = _health_registry[BS_ID]
        health.enabled = True
        bs_collector = BlueskyCollector(pipeline, repo, health)
        task = asyncio.create_task(
            bs_collector.run(),
            name="bluesky_collector",
        )
        log.info("Bluesky collector started")
        return task

    if source_id == GITHUB_ID:
        github_cfg = settings.sources.get(GITHUB_ID, {})
        health = _health_registry[GITHUB_ID]
        health.enabled = True
        health.poll_interval = int(github_cfg.get("poll_interval", 600))
        github_collector = GitHubCollector(pipeline, repo, health, contact_email=config.contact_email)
        task = asyncio.create_task(
            github_collector.run(health.poll_interval),
            name="github_collector",
        )
        log.info("GitHub collector started, interval=%ds", health.poll_interval)
        return task

    if source_id == MASTODON_ID:
        mastodon_cfg = settings.sources.get(MASTODON_ID, {})
        health = _health_registry[MASTODON_ID]
        health.enabled = True
        health.poll_interval = int(mastodon_cfg.get("poll_interval", 60))
        mastodon_collector = MastodonCollector(pipeline, repo, health)
        task = asyncio.create_task(
            mastodon_collector.run(health.poll_interval),
            name="mastodon_collector",
        )
        log.info("Mastodon collector started, interval=%ds", health.poll_interval)
        return task

    if source_id == WIKIPEDIA_ID:
        wikipedia_cfg = settings.sources.get(WIKIPEDIA_ID, {})
        health = _health_registry[WIKIPEDIA_ID]
        health.enabled = True
        health.poll_interval = int(wikipedia_cfg.get("poll_interval", 90))
        wikipedia_collector = WikipediaCollector(pipeline, repo, health)
        task = asyncio.create_task(
            wikipedia_collector.run(health.poll_interval),
            name="wikipedia_collector",
        )
        log.info("Wikipedia collector started, interval=%ds", health.poll_interval)
        return task

    if source_id == CL_ID:
        cl_cfg = settings.sources.get(CL_ID, {})
        health = _health_registry[CL_ID]
        health.enabled = True
        health.poll_interval = int(cl_cfg.get("poll_interval", 900))
        cl_collector = CourtListenerCollector(pipeline, repo, health)
        task = asyncio.create_task(
            cl_collector.run(health.poll_interval),
            name="courtlistener_collector",
        )
        log.info("CourtListener collector started, interval=%ds", health.poll_interval)
        return task

    if source_id == GDELT_ID:
        gdelt_cfg = settings.sources.get(GDELT_ID, {})
        health = _health_registry[GDELT_ID]
        health.enabled = True
        health.poll_interval = int(gdelt_cfg.get("poll_interval", 900))
        gdelt_collector = GDELTCollector(pipeline, repo, health)
        task = asyncio.create_task(
            gdelt_collector.run(health.poll_interval),
            name="gdelt_collector",
        )
        log.info("GDELT collector started, interval=%ds", health.poll_interval)
        return task

    if source_id == TG_ID:
        tg_cfg = settings.sources.get(TG_ID, {})
        health = _health_registry[TG_ID]
        health.enabled = True
        health.poll_interval = int(tg_cfg.get("poll_interval", 300))
        tg_collector = TelegramCollector(pipeline, repo, health)
        task = asyncio.create_task(
            tg_collector.run(health.poll_interval),
            name="telegram_collector",
        )
        log.info("Telegram collector started, interval=%ds", health.poll_interval)
        return task

    if source_id == USA_ID:
        usa_cfg = settings.sources.get(USA_ID, {})
        health = _health_registry[USA_ID]
        health.enabled = True
        health.poll_interval = int(usa_cfg.get("poll_interval", 3600))
        usa_collector = USASpendingCollector(pipeline, repo, health)
        task = asyncio.create_task(
            usa_collector.run(health.poll_interval),
            name="usaspending_collector",
        )
        log.info("USASpending collector started, interval=%ds", health.poll_interval)
        return task

    if source_id == EDGAR_ID:
        if not config.contact_email:
            log.warning(
                "SEC EDGAR collector not started — set CONTACT_EMAIL in backend/.env "
                "(required by SEC for all automated requests)"
            )
            return None
        edgar_cfg = settings.sources.get(EDGAR_ID, {})
        health = _health_registry[EDGAR_ID]
        health.enabled = True
        health.poll_interval = int(edgar_cfg.get("poll_interval", 600))
        edgar_collector = SECEdgarCollector(pipeline, health, config.contact_email)
        task = asyncio.create_task(
            edgar_collector.run(health.poll_interval),
            name="sec_edgar_collector",
        )
        log.info("SEC EDGAR collector started, interval=%ds", health.poll_interval)
        return task

    return None


# ── Lifespan ───────────────────────────────────────────────────────────────────

async def _prune_loop(repo: Repository) -> None:
    await asyncio.sleep(60)  # let collectors settle on startup
    while True:
        try:
            settings = repo.get_settings()
            if settings.prune_days == 0:
                log.info("pruning disabled (prune_days=0) — skipping")
            else:
                removed = repo.prune_old_items(settings.prune_days)
                if removed:
                    log.info("pruned %d old items (retention=%d days)", removed, settings.prune_days)
        except Exception as exc:
            log.warning("prune error: %s", exc)
        await asyncio.sleep(86_400)  # run again in 24 h


async def _silence_check_loop(repo: Repository) -> None:
    await asyncio.sleep(10)  # let collectors settle on startup
    while True:
        try:
            entries = repo.get_watchlist_enabled()
            now = datetime.now(UTC)
            since_7d = (now - timedelta(days=7)).isoformat()
            since_24h = (now - timedelta(hours=24)).isoformat()
            for entry in entries:
                count_7d = repo.get_story_count_since(entry.id, since_7d)
                avg_daily = count_7d / 7
                count_today = repo.get_story_count_since(entry.id, since_24h)
                if count_today == 0 and avg_daily > 2:
                    await _broadcast(
                        "silence_alert",
                        SilenceAlert(
                            watchlist_id=entry.id,
                            watchlist_name=entry.name,
                            avg_daily=round(avg_daily, 1),
                        ),
                    )
                    log.info(
                        "silence_alert for '%s' (avg_daily=%.1f)", entry.name, avg_daily
                    )
                    silence_url = repo.get_slack_webhook("silence") or config.slack_webhook_url
                    if silence_url:
                        slack_text = (
                            f"*Silence alert — {entry.name}*\n"
                            f"No stories in last 24 h (avg {round(avg_daily, 1):.1f}/day over last 7 days)"
                        )
                        await _fire_and_forget_slack(silence_url, slack_text)
        except Exception as exc:
            log.warning("silence_check error: %s", exc)
        await asyncio.sleep(3600)


async def _trend_check_loop(repo: Repository) -> None:
    await asyncio.sleep(10)
    while True:
        try:
            now = datetime.now(UTC)
            since_2h = (now - timedelta(hours=2)).isoformat()
            trending = repo.get_trending_entities(since_2h, min_stories=5)
            # Expire cooldown entries older than 1 hour
            expired = [k for k, t in _trend_fired_at.items() if now - t >= timedelta(hours=1)]
            for k in expired:
                del _trend_fired_at[k]
            for entity in trending:
                key = f"{entity['entity_type']}:{entity['entity_name']}"
                if key not in _trend_fired_at:
                    _trend_fired_at[key] = now
                    await _broadcast(
                        "trend_alert",
                        TrendAlert(
                            entity_name=entity["entity_name"],
                            entity_type=entity["entity_type"],
                            story_count=entity["story_count"],
                            story_ids=entity["story_ids"],
                        ),
                    )
                    log.info(
                        "trend_alert: %s '%s' in %d stories",
                        entity["entity_type"],
                        entity["entity_name"],
                        entity["story_count"],
                    )
                    trend_url = repo.get_slack_webhook("trend") or config.slack_webhook_url
                    if trend_url:
                        slack_text = (
                            f"*Trending — {entity['entity_name']}* ({entity['entity_type']})\n"
                            f"{entity['story_count']} stories in the last 2 hours"
                        )
                        await _fire_and_forget_slack(trend_url, slack_text)
        except Exception as exc:
            log.warning("trend_check error: %s", exc)
        await asyncio.sleep(900)  # 15 minutes


async def _digest_scheduler_loop(repo: Repository) -> None:
    global _last_digest_fired_key
    await asyncio.sleep(5)
    while True:
        try:
            settings = repo.get_settings()
            digest_time = settings.digest_slack_time
            digest_url = repo.get_slack_webhook("digest") or config.slack_webhook_url
            if digest_time and digest_url:
                now_utc = datetime.now(UTC)
                current_hhmm = now_utc.strftime("%H:%M")
                fire_key = f"{now_utc.strftime('%Y-%m-%d')}T{current_hhmm}"
                if current_hhmm == digest_time and fire_key != _last_digest_fired_key:
                    _last_digest_fired_key = fire_key
                    provider = get_provider(
                        ai_provider=settings.ai_provider,
                        ai_model=settings.ai_model,
                        anthropic_api_key=config.anthropic_api_key,
                        openai_api_key=config.openai_api_key,
                        gemini_api_key=config.gemini_api_key,
                    )
                    if provider is None:
                        log.warning("digest scheduler: no AI provider configured, skipping")
                    else:
                        entries = repo.get_watchlist_enabled()
                        since_24h = (now_utc - timedelta(hours=24)).isoformat()
                        channel = settings.digest_slack_channel
                        posted = 0
                        for entry in entries:
                            stories = repo.get_top_stories_for_watchlist(entry.id, since_24h, limit=5)
                            if not stories:
                                continue
                            story_lines = "\n".join(
                                f"- {s.headline} ({s.confidence}, {s.source_count} source(s))"
                                for s in stories
                            )
                            prompt = DIGEST_PROMPT.format(topic=entry.name, stories=story_lines)
                            try:
                                raw = await provider.complete(prompt)
                                summary = parse_digest_response(raw)
                            except Exception as exc:
                                log.warning("digest scheduler topic '%s': %s", entry.name, exc)
                                summary = "Summary unavailable."
                            text = f"*Daily Digest — {entry.name}*\n{summary}"
                            await _fire_and_forget_slack(digest_url, text, channel)
                            posted += 1
                        log.info("digest scheduler: posted %d topic(s) to Slack at %s", posted, digest_time)
        except Exception as exc:
            log.warning("digest_scheduler_loop error: %s", exc)
        await asyncio.sleep(60)


async def _cold_story_loop(repo: Repository) -> None:
    await asyncio.sleep(60)  # let collectors settle on startup
    while True:
        try:
            cold_story_url = repo.get_slack_webhook("cold_story") or config.slack_webhook_url
            if cold_story_url:
                now = datetime.now(UTC)
                before_12h = (now - timedelta(hours=12)).isoformat()
                cold_stories = repo.get_cold_widely_reported_stories(before_12h)
                for story in cold_stories:
                    if story.id not in _cold_story_alerted:
                        _cold_story_alerted.add(story.id)
                        text = (
                            f"Story went cold: {story.headline} — "
                            f"no new sources in 12h (had {story.source_count} sources)"
                        )
                        await _fire_and_forget_slack(cold_story_url, text)
                        log.info(
                            "cold_story_alert: story_id=%d headline='%s' sources=%d",
                            story.id,
                            story.headline,
                            story.source_count,
                        )
        except Exception as exc:
            log.warning("cold_story_loop error: %s", exc)
        await asyncio.sleep(3600)  # run every hour


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    global _app_start_time
    _app_start_time = datetime.now(UTC)
    conn = init_db(config.db_path)
    repo = Repository(conn)
    repo.seed_watchlist_if_empty()

    settings = repo.get_settings()
    ai_provider = get_provider(
        ai_provider=settings.ai_provider,
        ai_model=settings.ai_model,
        anthropic_api_key=config.anthropic_api_key,
        openai_api_key=config.openai_api_key,
        gemini_api_key=config.gemini_api_key,
    )
    if ai_provider is not None:
        log.info("AI provider configured: %s / %s", settings.ai_provider, settings.ai_model)

    embed_provider = get_embed_provider(
        embedding_provider=settings.embedding_provider,
        embedding_model=settings.embedding_model,
        ollama_base_url=settings.ollama_base_url or config.ollama_base_url,
        gemini_api_key=config.gemini_api_key,
        openai_api_key=config.openai_api_key,
    )
    if embed_provider is not None:
        dim = embed_provider.dimensions
        ready = repo.ensure_vec_table(dim)
        log.info(
            "Embedding provider: %s / %s (dim=%d, vec_table=%s)",
            settings.embedding_provider, settings.embedding_model, dim, "ok" if ready else "unavailable",
        )

    async def _broadcast_with_slack(event_type: str, story: Any) -> None:
        await _broadcast(event_type, story)
        breaking_url = repo.get_slack_webhook("breaking") or config.slack_webhook_url
        if event_type not in ("story_created", "story_updated") or not breaking_url:
            return
        cfg = repo.get_settings()
        if _CONFIDENCE_RANK.get(story.confidence, 0) < _CONFIDENCE_RANK.get(cfg.webhook_threshold_confidence, 0):
            return
        intent = (story.classifier_result or {}).get("intent")
        if intent != cfg.webhook_threshold_intent:
            return
        watchlist = repo.get_watchlist()
        matched = [w for w in watchlist if w.id in story.matched_watchlist_ids]
        topic = matched[0].name if matched else "Signal"
        slack_channel = matched[0].slack_channel if matched else ""
        text = f"*{topic}* — {story.headline}\n{story.confidence} · {intent} · {story.source_count} sources"
        story_id: int = story.id
        existing_ts = repo.get_slack_thread_ts(story_id)

        async def _post_and_store_ts() -> None:
            result = await _fire_and_forget_slack(
                breaking_url, text, slack_channel, existing_ts or ""
            )
            if not existing_ts:
                ts = result.get("ts") or result.get("message", {}).get("ts")
                if ts:
                    repo.set_slack_thread_ts(story_id, str(ts))

        asyncio.create_task(_post_and_store_ts(), name="slack_alert")

    pipeline = Pipeline(repo, _broadcast_with_slack, provider=ai_provider, embed_provider=embed_provider)
    app.state.repo = repo
    app.state.pipeline = pipeline
    app.state.embed_provider = embed_provider

    if not config.demo_mode:
        for src_id in (SOURCE_ID, GN_ID, HN_ID, BS_ID, GITHUB_ID, MASTODON_ID, WIKIPEDIA_ID, EDGAR_ID, CL_ID, GDELT_ID, TG_ID, USA_ID):
            src_cfg = settings.sources.get(src_id, {})
            if src_cfg.get("enabled", True):
                task = await start_collector(src_id, settings, pipeline, repo)
                if task is not None:
                    _collector_tasks_by_id[src_id] = task

    prune_task: asyncio.Task[None] = asyncio.create_task(
        _prune_loop(repo), name="prune_scheduler"
    )
    silence_task: asyncio.Task[None] = asyncio.create_task(
        _silence_check_loop(repo), name="silence_checker"
    )
    trend_task: asyncio.Task[None] = asyncio.create_task(
        _trend_check_loop(repo), name="trend_checker"
    )
    digest_task: asyncio.Task[None] = asyncio.create_task(
        _digest_scheduler_loop(repo), name="digest_scheduler"
    )
    cold_story_task: asyncio.Task[None] = asyncio.create_task(
        _cold_story_loop(repo), name="cold_story_checker"
    )

    if config.demo_mode:
        log.info("Demo mode active")
        asyncio.create_task(run_demo(pipeline))

    yield

    for task in _collector_tasks_by_id.values():
        task.cancel()
    prune_task.cancel()
    silence_task.cancel()
    trend_task.cancel()
    digest_task.cancel()
    cold_story_task.cancel()
    await asyncio.gather(*_collector_tasks_by_id.values(), prune_task, silence_task, trend_task, digest_task, cold_story_task, return_exceptions=True)
    _collector_tasks_by_id.clear()
    log.info("Shutdown complete")


# ── App ────────────────────────────────────────────────────────────────────────

app = FastAPI(title="Signal Watcher", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:3000", "http://localhost:3000"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def _repo(request: Request) -> Repository:
    return request.app.state.repo  # type: ignore[no-any-return]


def _pipeline(request: Request) -> Pipeline:
    return request.app.state.pipeline  # type: ignore[no-any-return]


# ── Watchlist ──────────────────────────────────────────────────────────────────

@app.get("/api/watchlist", response_model=list[WatchlistEntry])
async def list_watchlist(request: Request) -> list[WatchlistEntry]:
    return _repo(request).get_watchlist()


@app.get("/api/watchlist/temperature", response_model=list[WatchlistTemperature])
async def watchlist_temperature(request: Request) -> list[WatchlistTemperature]:
    return [WatchlistTemperature(**item) for item in _repo(request).get_watchlist_temperature()]


@app.post("/api/watchlist", response_model=WatchlistEntry, status_code=201)
async def create_watchlist_entry(request: Request, body: WatchlistCreate) -> WatchlistEntry:
    return _repo(request).create_watchlist_entry(
        name=body.name,
        keywords=body.keywords,
        must_include=body.must_include,
        exclude=body.exclude,
        enabled=body.enabled,
        custom_feeds=body.custom_feeds,
        slack_channel=body.slack_channel,
    )


@app.put("/api/watchlist/{entry_id}", response_model=WatchlistEntry)
async def update_watchlist_entry(
    request: Request, entry_id: int, body: WatchlistUpdate
) -> WatchlistEntry:
    updates = body.model_dump(exclude_none=True)
    entry = _repo(request).update_watchlist_entry(entry_id, **updates)
    if entry is None:
        raise HTTPException(status_code=404, detail="Watchlist entry not found")
    return entry


@app.delete("/api/watchlist/{entry_id}", status_code=204)
async def delete_watchlist_entry(request: Request, entry_id: int) -> None:
    if not _repo(request).delete_watchlist_entry(entry_id):
        raise HTTPException(status_code=404, detail="Watchlist entry not found")


@app.get("/api/watchlist/{entry_id}/stats")
async def watchlist_entry_stats(request: Request, entry_id: int) -> dict[str, Any]:
    if _repo(request).get_watchlist_entry(entry_id) is None:
        raise HTTPException(status_code=404, detail="Watchlist entry not found")
    return _repo(request).get_watchlist_keyword_stats(entry_id)


@app.post("/api/watchlist/generate", response_model=WatchlistGenerateResponse)
async def generate_watchlist_entry(request: Request, body: WatchlistGenerateRequest) -> WatchlistGenerateResponse:
    settings = _repo(request).get_settings()
    provider = get_provider(
        ai_provider=settings.ai_provider,
        ai_model=settings.ai_model,
        anthropic_api_key=config.anthropic_api_key,
        openai_api_key=config.openai_api_key,
        gemini_api_key=config.gemini_api_key,
    )
    if provider is None:
        raise HTTPException(
            status_code=400,
            detail=f"No API key configured for provider '{settings.ai_provider}'. Add it to backend/.env.",
        )
    prompt = GENERATE_PROMPT.format(description=body.description)
    try:
        raw = await provider.complete(prompt)
        parsed = parse_generate_response(raw)
        return WatchlistGenerateResponse(**parsed)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"AI provider error: {exc}") from exc


# ── Stories ────────────────────────────────────────────────────────────────────

@app.get("/api/stories", response_model=StoryListResponse)
async def list_stories(
    request: Request,
    watchlist_id: int | None = None,
    confidence: str | None = None,
    source: str | None = None,
    since: str | None = None,
    until: str | None = None,
    story_type: str | None = None,
    page: int = 1,
    limit: int = 50,
) -> StoryListResponse:
    if page < 1:
        page = 1
    if limit < 1 or limit > 200:
        limit = 50
    stories, total = _repo(request).list_stories(
        watchlist_id=watchlist_id,
        confidence=confidence,
        source=source,
        since=since,
        until=until,
        story_type=story_type,
        page=page,
        limit=limit,
    )
    return StoryListResponse(stories=stories, total=total, page=page, limit=limit)


@app.get("/api/stories/export")
async def export_stories(
    request: Request,
    watchlist_id: int | None = None,
    from_date: str | None = None,
    to_date: str | None = None,
) -> StreamingResponse:
    repo = _repo(request)
    since = from_date or None
    # Make to_date inclusive of the full day
    until: str | None = None
    if to_date:
        until = to_date if "T" in to_date else f"{to_date}T23:59:59.999999"
    stories, _ = repo.list_stories(
        watchlist_id=watchlist_id,
        since=since,
        until=until,
        limit=10_000,
        page=1,
    )
    watchlist = repo.get_watchlist()
    name_map = {w.id: w.name for w in watchlist}

    def _rows() -> Iterator[str]:
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(["id", "headline", "confidence", "source_count", "trust_score",
                         "first_seen_at", "updated_at", "matched_topics"])
        yield buf.getvalue()
        for story in stories:
            buf = io.StringIO()
            writer = csv.writer(buf)
            topics = "|".join(name_map.get(wid, str(wid)) for wid in story.matched_watchlist_ids)
            writer.writerow([
                story.id, story.headline, story.confidence, story.source_count,
                round(story.trust_score, 4), story.first_seen_at, story.updated_at, topics,
            ])
            yield buf.getvalue()

    return StreamingResponse(
        _rows(),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=signal-watcher-export.csv"},
    )


_ATOM_NS = "http://www.w3.org/2005/Atom"
ET.register_namespace("", _ATOM_NS)


def _build_atom_feed(stories: list[Any]) -> str:
    def _el(tag: str) -> str:
        return f"{{{_ATOM_NS}}}{tag}"

    feed = ET.Element(_el("feed"))
    ET.SubElement(feed, _el("title")).text = "Signal Watcher"
    ET.SubElement(feed, _el("id")).text = "urn:signal-watcher:feed"
    updated = stories[0].updated_at if stories else datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    ET.SubElement(feed, _el("updated")).text = updated

    for story in stories:
        entry = ET.SubElement(feed, _el("entry"))
        ET.SubElement(entry, _el("title")).text = story.headline
        ET.SubElement(entry, _el("id")).text = f"urn:signal-watcher:story:{story.id}"
        ET.SubElement(entry, _el("updated")).text = story.updated_at
        ET.SubElement(entry, _el("summary")).text = f"{story.source_count} source(s) · {story.confidence}"

    return '<?xml version="1.0" encoding="utf-8"?>\n' + ET.tostring(feed, encoding="unicode")


@app.get("/api/export/rss")
async def export_rss(
    request: Request,
    confidence: str | None = None,
    watchlist_id: int | None = None,
) -> Response:
    stories, _ = _repo(request).list_stories(
        confidence=confidence,
        watchlist_id=watchlist_id,
        limit=50,
        page=1,
    )
    return Response(content=_build_atom_feed(stories), media_type="application/atom+xml")


def _obsidian_slug(headline: str) -> str:
    return headline.lower().replace(" ", "-")[:60]


def _build_obsidian_vault(
    stories: list[Any],
    watchlist_map: dict[int, str],
) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for story in stories:
            slug = _obsidian_slug(story.headline)
            filename = f"{story.id}-{slug}.md"
            topics = [watchlist_map.get(wid, str(wid)) for wid in story.matched_watchlist_ids]
            entity_names = [e["name"] for e in story.entities]
            lines: list[str] = ["---"]
            lines.append(f"confidence: {story.confidence}")
            lines.append(f"source_count: {story.source_count}")
            lines.append(f"first_seen_at: {story.first_seen_at}")
            lines.append(f"updated_at: {story.updated_at}")
            lines.append("watchlist_topics:")
            for t in topics:
                lines.append(f"  - {t}")
            lines.append("entities:")
            for e in entity_names:
                lines.append(f"  - {e}")
            lines.append("---")
            lines.append("")
            lines.append(f"## {story.headline}")
            lines.append("")
            for item in story.items:
                pub = item.published_at or item.seen_at
                lines.append(f"- {item.title} ({item.source_name}, {pub})")
            zf.writestr(filename, "\n".join(lines))
    buf.seek(0)
    return buf.read()


@app.post("/api/export/obsidian")
async def export_obsidian(
    request: Request,
    watchlist_id: int | None = None,
    hours: int = 24,
) -> Response:
    repo = _repo(request)
    since = (datetime.now(UTC) - timedelta(hours=hours)).strftime("%Y-%m-%dT%H:%M:%SZ")
    base_stories, _ = repo.list_stories(watchlist_id=watchlist_id, since=since, limit=1000)
    stories = [s for story in base_stories if (s := repo.get_story_with_items(story.id)) is not None]
    watchlist_map = {w.id: w.name for w in repo.get_watchlist()}
    zip_bytes = _build_obsidian_vault(stories, watchlist_map)
    return Response(
        content=zip_bytes,
        media_type="application/zip",
        headers={"Content-Disposition": "attachment; filename=signal-watcher-vault.zip"},
    )


@app.get("/api/stories/cold")
async def list_cold_stories(
    request: Request,
    min_hours: int = 48,
) -> list[StoryResponse]:
    if min_hours < 1:
        min_hours = 1
    before_iso = (datetime.now(UTC) - timedelta(hours=min_hours)).strftime("%Y-%m-%dT%H:%M:%SZ")
    return _repo(request).get_cold_widely_reported_stories(before_iso, limit=50)


@app.get("/api/stories/{story_id}", response_model=StoryWithItems)
async def get_story(request: Request, story_id: int) -> StoryWithItems:
    story = _repo(request).get_story_with_items(story_id)
    if story is None:
        raise HTTPException(status_code=404, detail="Story not found")
    return story


@app.get("/api/stories/{story_id}/events")
async def get_story_events(request: Request, story_id: int) -> list[dict[str, Any]]:
    repo = _repo(request)
    if repo.get_story(story_id) is None:
        raise HTTPException(status_code=404, detail="Story not found")
    return repo.get_story_events(story_id)


def _build_story_card(
    story: StoryResponse,
    sources: list[str],
    watchlist_map: dict[int, str],
) -> dict[str, Any]:
    watchlist_topics = [watchlist_map[wid] for wid in story.matched_watchlist_ids if wid in watchlist_map]
    brief = story.classifier_result.get("summary") if story.classifier_result else None
    return {
        "id": story.id,
        "headline": story.headline,
        "confidence": story.confidence,
        "first_seen_at": story.first_seen_at,
        "updated_at": story.updated_at,
        "source_count": story.source_count,
        "sources": sources,
        "entities": [{"name": e["name"], "type": e["type"]} for e in story.entities],
        "watchlist_topics": watchlist_topics,
        "brief": brief,
    }


@app.get("/api/stories/{story_id}/card")
async def get_story_card(request: Request, story_id: int) -> dict[str, Any]:
    repo = _repo(request)
    story = repo.get_story(story_id)
    if story is None:
        raise HTTPException(status_code=404, detail="Story not found")
    source_rows = repo.db.execute(
        "SELECT DISTINCT source_name FROM items WHERE story_id = ? ORDER BY source_name",
        (story_id,),
    ).fetchall()
    sources = [r["source_name"] for r in source_rows]
    watchlist_map = {e.id: e.name for e in repo.get_watchlist()}
    return _build_story_card(story, sources, watchlist_map)


# ── Search ─────────────────────────────────────────────────────────────────────

@app.get("/api/search")
async def search_stories(
    request: Request,
    q: str = "",
    watchlist_id: int | None = None,
    from_date: str | None = None,
    to_date: str | None = None,
    limit: int = 50,
) -> dict[str, Any]:
    if not q.strip():
        return {"query": q, "results": [], "total": 0}
    stories = _repo(request).search_stories(
        query=q,
        watchlist_id=watchlist_id,
        from_date=from_date,
        to_date=to_date,
        limit=min(limit, 200),
    )
    return {"query": q, "results": [s.model_dump() for s in stories], "total": len(stories)}


# ── Tags ───────────────────────────────────────────────────────────────────────

@app.get("/api/tags")
async def list_all_tags(request: Request) -> dict[str, Any]:
    return {"tags": _repo(request).list_all_tags()}


@app.get("/api/stories/tagged/{tag}")
async def stories_by_tag(request: Request, tag: str) -> dict[str, Any]:
    stories = _repo(request).list_stories_by_tag(tag)
    return {"tag": tag, "stories": [s.model_dump() for s in stories], "total": len(stories)}


@app.post("/api/stories/{story_id}/tags", status_code=201)
async def add_tag(request: Request, story_id: int, body: TagRequest) -> dict[str, Any]:
    repo = _repo(request)
    if repo.get_story(story_id) is None:
        raise HTTPException(status_code=404, detail="Story not found")
    repo.add_tag(story_id, body.tag)
    return {"story_id": story_id, "tags": repo.get_tags(story_id)}


@app.delete("/api/stories/{story_id}/tags/{tag}", status_code=200)
async def remove_tag(request: Request, story_id: int, tag: str) -> dict[str, Any]:
    repo = _repo(request)
    if repo.get_story(story_id) is None:
        raise HTTPException(status_code=404, detail="Story not found")
    repo.remove_tag(story_id, tag)
    return {"story_id": story_id, "tags": repo.get_tags(story_id)}


# ── Intel ──────────────────────────────────────────────────────────────────────

@app.get("/api/intel/activity-heatmap")
async def intel_activity_heatmap(request: Request, days: int = 7) -> dict[str, Any]:
    return _repo(request).get_activity_heatmap(days=days)


@app.get("/api/intel/story-map")
async def intel_story_map(request: Request) -> list[dict[str, Any]]:
    return _repo(request).get_story_map()


@app.get("/api/intel/story-timeline")
async def intel_story_timeline(
    request: Request,
    hours: int = 168,
    watchlist_id: int | None = None,
    limit: int = 80,
) -> list[dict[str, Any]]:
    return _repo(request).get_story_timeline(hours=hours, watchlist_id=watchlist_id, limit=limit)


@app.get("/api/intel/entity/{name}/enrich", response_model=EntityEnrichment)
async def intel_entity_enrich(
    request: Request,
    name: str,
    refresh: bool = False,
) -> EntityEnrichment:
    repo = _repo(request)
    cached = repo.get_enrichment(name)
    stale = True
    if cached and not refresh:
        fetched = datetime.fromisoformat(cached["fetched_at"]) if cached.get("fetched_at") else None
        stale = fetched is None or (datetime.now(UTC) - fetched) > timedelta(hours=24)
        if not stale:
            return EntityEnrichment(**cached, is_stale=False)

    # fetch external sources concurrently
    settings = repo.get_settings()
    ai_allowed = settings.mode == "ai"
    wiki, ddg = await asyncio.gather(
        fetch_wikipedia(name, settings.contact_email),
        fetch_ddg(name),
    )

    # pick best image: prefer Wikipedia thumbnail, fallback DDG
    image = wiki.get("image", "") or ddg.get("image", "")
    # sanitise image: only allow https URLs
    if image and not image.startswith("https://"):
        image = ""

    # generate AI brief only when AI mode is on and a provider is configured
    ai_brief = ""
    ai_generated_at = ""
    provider = get_provider(
        ai_provider=settings.ai_provider,
        ai_model=settings.ai_model,
        anthropic_api_key=config.anthropic_api_key,
        openai_api_key=config.openai_api_key,
        gemini_api_key=config.gemini_api_key,
    )
    if ai_allowed and provider is not None:
        profile = repo.get_entity_profile(name, days=7)
        story_lines = "\n".join(
            f"- {s['headline']} ({s['confidence']}, {s['source_count']} sources)"
            for s in profile["stories"][:8]
        ) or "No internal stories in the last 7 days."
        prompt = ENTITY_BRIEF_PROMPT.format(
            name=name,
            wiki_summary=wiki.get("summary", "") or "No Wikipedia entry found.",
            ddg_abstract=ddg.get("abstract", "") or "No DuckDuckGo abstract found.",
            days=7,
            story_count=len(profile["stories"]),
            story_lines=story_lines,
        )
        try:
            raw = await provider.complete(prompt)
            parsed = parse_entity_brief_response(raw)
            ai_brief = parsed.get("brief", "")
            ai_generated_at = datetime.now(UTC).isoformat()
        except Exception as exc:
            log.warning("entity brief failed for '%s': %s", name, exc)

    # determine entity type from internal DB
    entity_type = ""
    rows = _repo(request).db.execute(
        "SELECT type FROM story_entities WHERE name = ? LIMIT 1", (name,)
    ).fetchone()
    if rows:
        entity_type = rows["type"]

    repo.save_enrichment(
        entity_name=name,
        entity_type=entity_type,
        wikipedia_title=wiki.get("title", ""),
        wikipedia_summary=wiki.get("summary", ""),
        wikipedia_image=image,
        wikipedia_url=wiki.get("url", ""),
        ddg_abstract=ddg.get("abstract", ""),
        ddg_image=ddg.get("image", ""),
        ai_brief=ai_brief,
        ai_generated_at=ai_generated_at,
    )

    return EntityEnrichment(
        entity_name=name,
        entity_type=entity_type,
        wikipedia_title=wiki.get("title", ""),
        wikipedia_summary=wiki.get("summary", ""),
        wikipedia_image=image,
        wikipedia_url=wiki.get("url", ""),
        ddg_abstract=ddg.get("abstract", ""),
        ddg_image=ddg.get("image", ""),
        ai_brief=ai_brief,
        fetched_at=datetime.now(UTC).isoformat(),
        ai_generated_at=ai_generated_at,
        is_stale=stale,
    )


@app.post("/api/intel/search/synthesise", response_model=SearchSynthesisResponse)
async def intel_search_synthesise(
    request: Request, body: SearchSynthesisRequest
) -> SearchSynthesisResponse:
    settings = _repo(request).get_settings()
    if settings.mode != "ai":
        raise HTTPException(status_code=400, detail="AI mode is disabled.")
    provider = get_provider(
        ai_provider=settings.ai_provider,
        ai_model=settings.ai_model,
        anthropic_api_key=config.anthropic_api_key,
        openai_api_key=config.openai_api_key,
        gemini_api_key=config.gemini_api_key,
    )
    if provider is None:
        raise HTTPException(status_code=400, detail="No AI provider configured.")

    repo = _repo(request)
    stories = [repo.get_story(sid) for sid in body.story_ids[:10] if repo.get_story(sid)]
    if not stories:
        raise HTTPException(status_code=422, detail="No matching stories found.")

    story_lines = "\n".join(
        f"- {s.headline} ({s.confidence}, {s.source_count} sources)"
        for s in stories
    )
    prompt = SEARCH_SYNTHESIS_PROMPT.format(
        query=body.query,
        story_count=len(stories),
        stories=story_lines,
    )
    try:
        raw = await provider.complete(prompt)
        synthesis = parse_search_synthesis(raw)
    except Exception as exc:
        log.warning("search synthesis failed: %s", exc)
        raise HTTPException(status_code=500, detail="AI synthesis failed.")

    return SearchSynthesisResponse(synthesis=synthesis, story_count=len(stories))


@app.get("/api/intel/entity/{name}")
async def intel_entity_profile(request: Request, name: str, days: int = 30) -> dict[str, Any]:
    return _repo(request).get_entity_profile(name=name, days=days)


@app.get("/api/intel/entity-graph")
async def entity_graph(
    request: Request,
    days: int = 7,
    min_cooccur: int = 2,
    watchlist_id: int | None = None,
    max_nodes: int = 60,
) -> dict[str, Any]:
    return _repo(request).get_entity_graph(
        days=days,
        min_cooccur=min_cooccur,
        watchlist_id=watchlist_id,
        max_nodes=max_nodes,
    )


@app.post("/api/intel/sitrep", response_model=SitrepResponse)
async def intel_sitrep(request: Request, body: SitrepRequest) -> SitrepResponse:
    settings = _repo(request).get_settings()
    if settings.mode != "ai":
        raise HTTPException(status_code=400, detail="AI mode is disabled.")
    provider = get_provider(
        ai_provider=settings.ai_provider,
        ai_model=settings.ai_model,
        anthropic_api_key=config.anthropic_api_key,
        openai_api_key=config.openai_api_key,
        gemini_api_key=config.gemini_api_key,
    )
    if provider is None:
        raise HTTPException(
            status_code=400,
            detail=f"No API key configured for provider '{settings.ai_provider}'. Add it to backend/.env.",
        )

    repo = _repo(request)
    stories = repo.get_story_timeline(hours=body.days * 24, watchlist_id=body.watchlist_id, limit=30)
    if not stories:
        raise HTTPException(status_code=422, detail="No stories in this window to summarise.")

    shown = min(10, len(stories))
    story_lines = "\n".join(
        f"- {s['headline']} ({s['confidence']}, {s['source_count']} sources)"
        for s in stories[:shown]
    )

    # aggregate top entities
    entity_counts: dict[str, int] = {}
    for s in stories:
        for ent in repo.get_story_entities(s["id"]):
            entity_counts[ent["name"]] = entity_counts.get(ent["name"], 0) + 1
    top_entities = sorted(entity_counts, key=lambda k: -entity_counts[k])[:15]
    entities_text = ", ".join(top_entities) if top_entities else "none identified"

    watchlist_name = ""
    topic_clause = ""
    if body.watchlist_id is not None:
        entries = [e for e in repo.get_watchlist_enabled() if e.id == body.watchlist_id]
        if entries:
            watchlist_name = entries[0].name
            topic_clause = f" on topic '{watchlist_name}'"

    prompt = SITREP_PROMPT.format(
        days=body.days,
        topic_clause=topic_clause,
        story_count=len(stories),
        shown=shown,
        stories=story_lines,
        entities=entities_text,
    )

    try:
        raw = await provider.complete(prompt)
        data = parse_sitrep_response(raw)
    except Exception as exc:
        log.warning("sitrep generation failed: %s", exc)
        raise HTTPException(status_code=500, detail="AI generation failed — check provider configuration.")

    generated_at = datetime.now(UTC).isoformat()
    sitrep_id = repo.save_sitrep(
        generated_at=generated_at,
        watchlist_id=body.watchlist_id,
        watchlist_name=watchlist_name,
        days=body.days,
        situation=data.get("situation", ""),
        key_developments=data.get("key_developments", []),
        key_entities=data.get("key_entities", []),
        confidence_assessment=data.get("confidence_assessment", ""),
        gaps=data.get("gaps", ""),
        recommended_focus=data.get("recommended_focus", ""),
        story_count=len(stories),
    )
    return SitrepResponse(
        id=sitrep_id,
        situation=data.get("situation", ""),
        key_developments=data.get("key_developments", []),
        key_entities=data.get("key_entities", []),
        confidence_assessment=data.get("confidence_assessment", ""),
        gaps=data.get("gaps", ""),
        recommended_focus=data.get("recommended_focus", ""),
        story_count=len(stories),
        generated_at=generated_at,
        watchlist_id=body.watchlist_id,
        watchlist_name=watchlist_name,
    )


@app.get("/api/intel/sitrep/history", response_model=list[SitrepListItem])
async def list_sitreps(request: Request) -> list[SitrepListItem]:
    rows = _repo(request).list_sitreps(limit=60)
    return [SitrepListItem(**r) for r in rows]


@app.get("/api/intel/sitrep/{sitrep_id}", response_model=SitrepResponse)
async def get_sitrep_by_id(sitrep_id: int, request: Request) -> SitrepResponse:
    row = _repo(request).get_sitrep(sitrep_id)
    if not row:
        raise HTTPException(status_code=404, detail="Sitrep not found")
    return SitrepResponse(**row)


# ── Digest ─────────────────────────────────────────────────────────────────────

@app.get("/api/digest", response_model=DigestResponse)
async def get_digest(request: Request) -> DigestResponse:
    cached: DigestResponse | None = _digest_cache.get("result")
    if cached is not None:
        cached_at = datetime.fromisoformat(cached.generated_at)
        if datetime.now(UTC) - cached_at < timedelta(hours=1):
            return cached

    settings = _repo(request).get_settings()
    provider = get_provider(
        ai_provider=settings.ai_provider,
        ai_model=settings.ai_model,
        anthropic_api_key=config.anthropic_api_key,
        openai_api_key=config.openai_api_key,
        gemini_api_key=config.gemini_api_key,
    )
    if provider is None:
        raise HTTPException(
            status_code=400,
            detail=f"No API key configured for provider '{settings.ai_provider}'. Add it to backend/.env.",
        )

    repo = _repo(request)
    entries = repo.get_watchlist_enabled()
    since_24h = (datetime.now(UTC) - timedelta(hours=24)).isoformat()

    topics: list[DigestTopicResult] = []
    for entry in entries:
        stories = repo.get_top_stories_for_watchlist(entry.id, since_24h, limit=5)
        if not stories:
            continue
        story_lines = "\n".join(
            f"- {s.headline} ({s.confidence}, {s.source_count} source(s))"
            for s in stories
        )
        prompt = DIGEST_PROMPT.format(topic=entry.name, stories=story_lines)
        try:
            raw = await provider.complete(prompt)
            summary = parse_digest_response(raw)
        except Exception as exc:
            log.warning("digest error for topic '%s': %s", entry.name, exc)
            summary = "Summary unavailable."
        topics.append(DigestTopicResult(topic=entry.name, summary=summary, story_count=len(stories)))

    generated_at = datetime.now(UTC).isoformat()
    digest_id = _repo(request).save_digest(generated_at, [t.model_dump() for t in topics])
    result = DigestResponse(id=digest_id, topics=topics, generated_at=generated_at)
    _digest_cache["result"] = result
    return result


@app.get("/api/digest/history", response_model=list[DigestListItem])
async def list_digests(request: Request) -> list[DigestListItem]:
    rows = _repo(request).list_digests(limit=60)
    return [DigestListItem(**r) for r in rows]


@app.get("/api/digest/{digest_id}", response_model=DigestResponse)
async def get_digest_by_id(digest_id: int, request: Request) -> DigestResponse:
    row = _repo(request).get_digest(digest_id)
    if not row:
        raise HTTPException(status_code=404, detail="Digest not found")
    topics = [DigestTopicResult(**t) for t in row["topics"]]
    return DigestResponse(id=row["id"], topics=topics, generated_at=row["generated_at"])


# ── SSE stream ─────────────────────────────────────────────────────────────────

@app.get("/api/stream")
async def stream(request: Request) -> EventSourceResponse:
    q: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=200)
    _sse_queues.append(q)

    async def generator() -> AsyncGenerator[dict[str, Any], None]:
        try:
            while True:
                if await request.is_disconnected():
                    break
                try:
                    msg = await asyncio.wait_for(q.get(), timeout=25.0)
                    yield {"event": msg["event"], "data": json.dumps(msg["data"])}
                except TimeoutError:
                    yield {"event": "ping", "data": ""}
        finally:
            if q in _sse_queues:
                _sse_queues.remove(q)

    return EventSourceResponse(generator())


# ── Sources / health ───────────────────────────────────────────────────────────

@app.get("/api/sources")
async def list_sources() -> list[dict[str, Any]]:
    return [
        {
            "source_id": h.source_id,
            "source_name": h.source_name,
            "enabled": h.enabled,
            "poll_interval": h.poll_interval,
            "last_success_at": h.last_success_at,
            "last_error": h.last_error,
            "last_error_at": h.last_error_at,
            "items_total": h.items_total,
            "items_last_hour": h.items_last_hour,
        }
        for h in _health_registry.values()
    ]


@app.put("/api/sources/{source_id}")
async def update_source(
    request: Request, source_id: str, body: SourceUpdate
) -> dict[str, Any]:
    repo = _repo(request)
    settings = repo.get_settings()
    src = settings.sources.get(source_id)
    if src is None:
        raise HTTPException(status_code=404, detail="Source not found")

    if body.enabled is not None:
        src["enabled"] = body.enabled
    if body.poll_interval is not None:
        src["poll_interval"] = body.poll_interval
    if body.feeds is not None:
        src["feeds"] = body.feeds
    if body.channels is not None:
        src["channels"] = [str(c).strip().lstrip("@") for c in body.channels if str(c).strip()]

    settings.sources[source_id] = src
    repo.save_settings(settings)

    if source_id in _health_registry:
        health = _health_registry[source_id]

        if body.enabled is not None:
            was_enabled = health.enabled
            if body.enabled and not was_enabled and not config.demo_mode:
                task = await start_collector(source_id, settings, _pipeline(request), repo)
                if task is not None:
                    _collector_tasks_by_id[source_id] = task
                    log.info("collector %s started via hot-toggle", source_id)
            elif not body.enabled and was_enabled:
                existing = _collector_tasks_by_id.pop(source_id, None)
                if existing is not None:
                    existing.cancel()
                    log.info("collector %s stopped via hot-toggle", source_id)
                health.enabled = False

        if body.poll_interval is not None:
            health.poll_interval = body.poll_interval

    return {"ok": True}


# ── Source profiles ────────────────────────────────────────────────────────────

@app.get("/api/sources/profiles")
async def list_source_profiles(request: Request) -> list[dict[str, Any]]:
    return _repo(request).get_all_source_profiles()


@app.put("/api/sources/profiles/{source_name}")
async def upsert_source_profile(
    request: Request, source_name: str, body: SourceProfileUpdate
) -> dict[str, Any]:
    return _repo(request).upsert_source_profile(
        source_name, body.lean, body.country, body.outlet_type
    )


# ── Settings ───────────────────────────────────────────────────────────────────

@app.get("/api/settings", response_model=AppSettings)
async def get_settings(request: Request) -> AppSettings:
    settings = _repo(request).get_settings()
    settings.slack_webhook_url = ""  # never expose URL to frontend
    return settings


@app.put("/api/settings", response_model=AppSettings)
async def update_settings(request: Request, body: AppSettings) -> AppSettings:
    _repo(request).save_settings(body)
    return body


@app.patch("/api/settings/mode")
async def patch_mode(request: Request, body: dict[str, str]) -> dict[str, str]:
    mode = body.get("mode", "")
    if mode not in ("standard", "ai"):
        raise HTTPException(status_code=400, detail="mode must be 'standard' or 'ai'")
    repo = _repo(request)
    settings = repo.get_settings()
    settings.mode = mode
    repo.save_settings(settings)
    return {"mode": mode}


@app.get("/api/settings/ai-status")
async def ai_status() -> dict[str, bool]:
    return {
        "anthropic_configured": config.anthropic_configured,
        "openai_configured": config.openai_configured,
        "gemini_configured": config.gemini_configured,
        "slack_webhook_configured": config.slack_webhook_configured,
    }


@app.post("/api/webhooks/test")
async def test_webhook() -> dict[str, str]:
    if not config.slack_webhook_configured:
        raise HTTPException(status_code=400, detail="Slack webhook not configured — set SLACK_WEBHOOK_URL in backend/.env")
    try:
        await _post_slack(config.slack_webhook_url, "Signal Watcher test — webhook is working")
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Webhook delivery failed: {type(exc).__name__}") from exc
    return {"ok": "true"}


@app.post("/api/ai/test")
async def test_ai_connection(request: Request) -> dict[str, str]:
    settings = _repo(request).get_settings()
    provider = get_provider(
        ai_provider=settings.ai_provider,
        ai_model=settings.ai_model,
        anthropic_api_key=config.anthropic_api_key,
        openai_api_key=config.openai_api_key,
        gemini_api_key=config.gemini_api_key,
    )
    if provider is None:
        raise HTTPException(
            status_code=400,
            detail=f"No API key configured for provider '{settings.ai_provider}'. Add it to backend/.env.",
        )
    try:
        response = await provider.complete("What is the weather like in San Francisco today?")
        return {"response": response}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


# ── Admin ──────────────────────────────────────────────────────────────────────

def _require_admin_token(x_admin_token: str = Header(default="", alias="x-admin-token")) -> None:
    if not config.admin_password:
        raise HTTPException(status_code=503, detail="Admin password not configured")
    if not hmac.compare_digest(x_admin_token, config.admin_password):
        raise HTTPException(status_code=401, detail="Unauthorized")


@app.post("/api/admin/auth")
async def admin_auth(body: AdminAuthRequest) -> dict[str, bool]:
    if not config.admin_password:
        raise HTTPException(status_code=503, detail="Admin password not configured")
    if not hmac.compare_digest(body.password, config.admin_password):
        raise HTTPException(status_code=401, detail="Unauthorized")
    return {"ok": True}


@app.get("/api/admin/status")
async def admin_status(
    request: Request,
    _: None = Depends(_require_admin_token),
) -> dict[str, Any]:
    repo = _repo(request)
    db = repo.db
    story_count: int = db.execute("SELECT COUNT(*) FROM stories").fetchone()[0]
    item_count: int = db.execute("SELECT COUNT(*) FROM items").fetchone()[0]
    since_24h = (datetime.now(UTC) - timedelta(hours=24)).isoformat()
    items_last_24h: int = db.execute(
        "SELECT COUNT(*) FROM items WHERE seen_at >= ?", (since_24h,)
    ).fetchone()[0]
    db_size_bytes = 0
    try:
        db_size_bytes = os.path.getsize(config.db_path)
    except OSError:
        pass
    uptime_seconds = int((datetime.now(UTC) - _app_start_time).total_seconds())
    collector_states = {
        src_id: (
            "running"
            if src_id in _collector_tasks_by_id and not _collector_tasks_by_id[src_id].done()
            else "stopped"
        )
        for src_id in _health_registry
    }
    return {
        "schema_version": SCHEMA_VERSION,
        "story_count": story_count,
        "item_count": item_count,
        "items_last_24h": items_last_24h,
        "db_size_bytes": db_size_bytes,
        "uptime_seconds": uptime_seconds,
        "collector_states": collector_states,
    }


@app.get("/api/admin/webhooks")
async def admin_webhooks(
    request: Request,
    _: None = Depends(_require_admin_token),
) -> dict[str, str]:
    repo = _repo(request)
    return {t: repo.get_slack_webhook(t) for t in ("breaking", "digest", "cold_story", "trend", "silence")}


@app.put("/api/admin/webhooks/{alert_type}")
async def admin_set_webhook(
    alert_type: str,
    body: WebhookUrlBody,
    request: Request,
    _: None = Depends(_require_admin_token),
) -> dict[str, str]:
    if alert_type not in _VALID_ALERT_TYPES:
        raise HTTPException(status_code=400, detail=f"Unknown alert type '{alert_type}'")
    _repo(request).set_slack_webhook(alert_type, body.url)
    return {"ok": "true"}


@app.post("/api/admin/webhooks/test/{alert_type}")
async def admin_test_webhook(
    alert_type: str,
    request: Request,
    _: None = Depends(_require_admin_token),
) -> dict[str, str]:
    if alert_type not in _VALID_ALERT_TYPES:
        raise HTTPException(status_code=400, detail=f"Unknown alert type '{alert_type}'")
    url = _repo(request).get_slack_webhook(alert_type) or config.slack_webhook_url
    if not url:
        raise HTTPException(
            status_code=400,
            detail=f"No webhook URL configured for alert type '{alert_type}'",
        )
    try:
        await _post_slack(url, f"Signal Watcher test — {alert_type} webhook is working")
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Webhook delivery failed: {type(exc).__name__}") from exc
    return {"ok": "true"}


@app.post("/api/admin/collectors/pause")
async def admin_collectors_pause(_: None = Depends(_require_admin_token)) -> dict[str, Any]:
    paused = []
    for src_id, task in list(_collector_tasks_by_id.items()):
        task.cancel()
        _paused_collector_source_ids.add(src_id)
        paused.append(src_id)
    _collector_tasks_by_id.clear()
    return {"paused": paused}


@app.post("/api/admin/collectors/resume")
async def admin_collectors_resume(
    request: Request,
    _: None = Depends(_require_admin_token),
) -> dict[str, Any]:
    settings = _repo(request).get_settings()
    resumed = []
    for src_id in list(_paused_collector_source_ids):
        task = await start_collector(src_id, settings, _pipeline(request), _repo(request))
        if task is not None:
            _collector_tasks_by_id[src_id] = task
            resumed.append(src_id)
    _paused_collector_source_ids.clear()
    return {"resumed": resumed}


@app.post("/api/admin/classifier/clear-all")
async def admin_classifier_clear_all(
    request: Request,
    _: None = Depends(_require_admin_token),
) -> dict[str, bool]:
    _repo(request).clear_all_classifier_cache()
    return {"ok": True}


@app.post("/api/admin/wipe")
async def admin_wipe(
    request: Request,
    body: dict[str, str],
    _: None = Depends(_require_admin_token),
) -> dict[str, Any]:
    if body.get("confirm") != "DELETE":
        raise HTTPException(status_code=400, detail="Confirmation required: send confirm='DELETE'")

    # pause all running collectors first
    for task in list(_collector_tasks_by_id.values()):
        task.cancel()
    _collector_tasks_by_id.clear()
    for src_id in list(_health_registry):
        _health_registry[src_id].enabled = False

    db = _repo(request).db
    db.execute("PRAGMA foreign_keys=OFF")
    try:
        db.executescript("""
            DELETE FROM stories;
            DELETE FROM items;
            DELETE FROM entity_enrichments;
            DELETE FROM watchlist;
            DELETE FROM slack_webhooks;
            DELETE FROM settings;
        """)
        # rebuild FTS indexes clean (triggers may leave orphan data after bulk delete)
        db.execute("INSERT INTO stories_fts(stories_fts) VALUES('delete-all')")
        db.execute("INSERT INTO items_fts(items_fts) VALUES('delete-all')")
        db.commit()
    finally:
        db.execute("PRAGMA foreign_keys=ON")

    # shrink WAL and DB file on disk
    db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    db.execute("VACUUM")

    # clear all in-memory state
    _digest_cache.clear()
    _trend_fired_at.clear()
    _cold_story_alerted.clear()
    global _last_digest_fired_key
    _last_digest_fired_key = ""
    for q in list(_sse_queues):
        try:
            q.put_nowait({"event": "wipe", "data": {}})
        except Exception:
            pass

    log.warning("FULL WIPE performed — all user data deleted")
    return {"ok": True, "wiped_at": datetime.now(UTC).isoformat()}


# ── Chat ──────────────────────────────────────────────────────────────────────

@app.get("/api/chat/sessions", response_model=list[ChatSessionSummary])
async def list_chat_sessions(request: Request) -> list[ChatSessionSummary]:
    return [ChatSessionSummary(**s) for s in _repo(request).list_chat_sessions()]


@app.get("/api/chat/sessions/{session_id}", response_model=ChatSessionDetail)
async def get_chat_session(request: Request, session_id: int) -> ChatSessionDetail:
    session = _repo(request).get_chat_session(session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    return ChatSessionDetail(**session)


@app.delete("/api/chat/sessions/{session_id}")
async def delete_chat_session(request: Request, session_id: int) -> dict[str, int]:
    _repo(request).delete_chat_session(session_id)
    return {"deleted": session_id}


@app.patch("/api/chat/sessions/{session_id}/title")
async def rename_chat_session(request: Request, session_id: int, body: ChatTitleUpdate) -> dict[str, bool]:
    _repo(request).update_chat_session_title(session_id, body.title)
    return {"ok": True}


@app.get("/api/chat/status", response_model=EmbeddingStatusResponse)
async def chat_status(request: Request) -> EmbeddingStatusResponse:
    from .db.init import is_vec_available
    settings = _repo(request).get_settings()
    counts = _repo(request).get_embedding_counts()

    # Build from current DB settings so it reflects changes without a restart
    embed_provider = get_embed_provider(
        embedding_provider=settings.embedding_provider,
        embedding_model=settings.embedding_model,
        ollama_base_url=settings.ollama_base_url or config.ollama_base_url,
        gemini_api_key=config.gemini_api_key,
        openai_api_key=config.openai_api_key,
    )

    ollama_healthy = False
    ollama_detail = ""
    if isinstance(embed_provider, OllamaEmbedProvider):
        ollama_healthy, ollama_detail = await embed_provider.health_check()
    elif embed_provider is not None:
        ollama_healthy = True
        ollama_detail = "api provider"

    embedded = counts["embedded"]
    total = counts["total"]
    return EmbeddingStatusResponse(
        provider=settings.embedding_provider,
        model=settings.embedding_model,
        vec_available=is_vec_available(),
        ollama_healthy=ollama_healthy,
        ollama_detail=ollama_detail,
        embedded_count=embedded,
        total_stories=total,
        coverage_pct=round(embedded / total * 100, 1) if total else 0.0,
    )


@app.post("/api/chat/backfill")
async def chat_backfill(request: Request) -> dict[str, Any]:
    settings = _repo(request).get_settings()
    if settings.mode != "ai":
        raise HTTPException(status_code=400, detail="AI mode is disabled.")

    # Build provider from current DB settings (no restart required after config change)
    embed_provider = get_embed_provider(
        embedding_provider=settings.embedding_provider,
        embedding_model=settings.embedding_model,
        ollama_base_url=settings.ollama_base_url or config.ollama_base_url,
        gemini_api_key=config.gemini_api_key,
        openai_api_key=config.openai_api_key,
    )
    if embed_provider is None:
        raise HTTPException(status_code=400, detail="No embedding provider configured.")

    repo = _repo(request)
    # Ensure vec table exists for this provider's dimension
    repo.ensure_vec_table(embed_provider.dimensions)

    stories = repo.get_unembedded_stories(limit=10_000)
    if not stories:
        return {"queued": 0, "message": "All stories are already embedded."}

    async def _run_backfill() -> None:
        sem = asyncio.Semaphore(4)  # max 4 concurrent Ollama requests

        async def _embed_one(story_id: int, headline: str, body: str | None) -> None:
            async with sem:
                try:
                    words = f"{headline} {body or ''}".split()
                    text = " ".join(words[:300])
                    embedding = await embed_provider.embed(text)
                    repo.store_embedding(story_id, embedding, embed_provider.model_name)
                except Exception as exc:
                    log.warning("backfill embed failed story %d: %s", story_id, exc)

        tasks = []
        for story in stories:
            body_row = repo.db.execute(
                "SELECT text FROM items WHERE story_id = ? AND text IS NOT NULL LIMIT 1", (story.id,)
            ).fetchone()
            body = body_row["text"] if body_row else None
            tasks.append(asyncio.create_task(_embed_one(story.id, story.headline, body)))

        await asyncio.gather(*tasks)
        log.info("backfill complete: embedded %d stories", len(stories))

    asyncio.create_task(_run_backfill(), name="embed_backfill")
    return {"queued": len(stories), "message": f"Embedding {len(stories)} stories in background — this may take a few minutes."}


@app.post("/api/chat", response_model=ChatResponse)
async def chat(request: Request, body: ChatRequest) -> ChatResponse:
    settings = _repo(request).get_settings()
    if settings.mode != "ai":
        raise HTTPException(status_code=400, detail="AI mode is disabled.")
    provider = get_provider(
        ai_provider=settings.ai_provider,
        ai_model=settings.ai_model,
        anthropic_api_key=config.anthropic_api_key,
        openai_api_key=config.openai_api_key,
        gemini_api_key=config.gemini_api_key,
    )
    if provider is None:
        raise HTTPException(status_code=400, detail="No AI generation provider configured.")

    repo = _repo(request)
    # Build embed provider from current DB settings (no restart needed after config change)
    embed_provider = get_embed_provider(
        embedding_provider=settings.embedding_provider,
        embedding_model=settings.embedding_model,
        ollama_base_url=settings.ollama_base_url or config.ollama_base_url,
        gemini_api_key=config.gemini_api_key,
        openai_api_key=config.openai_api_key,
    )
    retrieval_method = "fts"
    raw_sources: list[dict[str, Any]] = []

    # Semantic retrieval (preferred)
    if embed_provider is not None:
        try:
            query_embedding = await embed_provider.embed(body.message)
            raw_sources = repo.search_similar_stories(
                query_embedding, limit=body.top_k, watchlist_id=body.watchlist_id
            )
            if raw_sources:
                retrieval_method = "semantic"
        except Exception as exc:
            log.warning("embedding retrieval failed, falling back to FTS: %s", exc)

    # FTS fallback
    if not raw_sources:
        stories = repo.search_stories(
            query=body.message,
            watchlist_id=body.watchlist_id,
            limit=body.top_k,
        )
        raw_sources = [
            {
                "id": s.id,
                "headline": s.headline,
                "confidence": s.confidence,
                "source_count": s.source_count,
                "updated_at": s.updated_at,
                "entities": s.entities,
            }
            for s in stories
        ]

    # Enrich with entities if not already present (semantic search doesn't include them)
    for src in raw_sources:
        if "entities" not in src or not src["entities"]:
            story = repo.get_story(src["id"])
            src["entities"] = story.entities if story else []

    # Retrieve relevant semantic memories from past sessions
    memory_pairs: list[dict[str, str]] = []
    query_embedding: list[float] | None = None
    if body.memory_session_id and embed_provider is not None:
        try:
            query_embedding = await embed_provider.embed(body.message)
            past_user_msgs = repo.get_all_chat_memory_user_messages()
            scored: list[tuple[float, dict]] = []
            for msg in past_user_msgs:
                stored_emb: list[float] = json.loads(msg["embedding"])
                sim = _cosine_sim(query_embedding, stored_emb)
                if sim > 0.75:
                    scored.append((sim, msg))
            scored.sort(key=lambda x: x[0], reverse=True)
            for _, msg in scored[:5]:
                assistant_reply = repo.get_chat_memory_assistant_after(msg["id"], msg["session_id"])
                if assistant_reply:
                    memory_pairs.append({"q": msg["content"], "a": assistant_reply})
        except Exception as exc:
            log.warning("chat memory retrieval failed: %s", exc)

    context = build_chat_context(raw_sources)
    history_section = build_history_section([m.model_dump() for m in body.history])
    memory_section = build_memory_section(memory_pairs)

    prompt = CHAT_PROMPT.format(
        story_count=len(raw_sources),
        context=context,
        memory_section=memory_section,
        history_section=history_section,
        question=body.message,
    )
    try:
        reply = await provider.complete(prompt)
    except Exception as exc:
        log.warning("chat generation failed: %s", exc)
        raise HTTPException(status_code=500, detail=f"AI generation failed: {exc}") from exc

    sources = [
        ChatSource(
            id=s["id"],
            headline=s["headline"],
            confidence=s["confidence"],
            source_count=s["source_count"],
            updated_at=s["updated_at"],
        )
        for s in raw_sources[:5]
    ]

    # Persist to chat session
    if body.session_id is None:
        title = body.message.strip()[:60]
        if len(body.message.strip()) > 60:
            title = title.rsplit(" ", 1)[0] + "…"
        session_id = repo.create_chat_session(title or "New conversation")
    else:
        if repo.get_chat_session(body.session_id) is None:
            raise HTTPException(status_code=404, detail="Session not found")
        session_id = body.session_id

    repo.add_chat_message(session_id, "user", body.message)
    repo.add_chat_message(
        session_id, "assistant", reply.strip(),
        sources=[s.model_dump() for s in sources],
        retrieval_method=retrieval_method,
    )

    # Persist to semantic memory (if memory_session_id provided)
    if body.memory_session_id:
        repo.store_chat_memory(
            body.memory_session_id,
            "user",
            body.message,
            query_embedding,
        )
        repo.store_chat_memory(
            body.memory_session_id,
            "assistant",
            reply.strip(),
            None,
        )

    return ChatResponse(
        reply=reply.strip(),
        sources=sources,
        retrieval_method=retrieval_method,
        story_count=len(raw_sources),
        session_id=session_id,
    )


@app.delete("/api/intel/chat/memory")
async def clear_chat_memory(request: Request) -> dict[str, str]:
    _repo(request).clear_chat_memory()
    return {"status": "cleared"}


# ── Demo / test injection ──────────────────────────────────────────────────────

@app.post("/api/demo/inject", status_code=202)
async def demo_inject(request: Request, body: DemoInjectRequest) -> dict[str, Any]:
    if not config.demo_mode:
        raise HTTPException(status_code=403, detail="Demo mode is not enabled")
    pipeline = _pipeline(request)
    for raw in body.items:
        await pipeline.ingest(raw)
    return {"injected": len(body.items)}


@app.get("/api/demo/fixtures")
async def demo_fixtures() -> dict[str, Any]:
    if not config.demo_mode:
        raise HTTPException(status_code=403, detail="Demo mode is not enabled")
    return {"items": [item.model_dump() for item in FIXTURE_ITEMS]}
