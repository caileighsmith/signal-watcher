import sqlite3

import pytest

from app.db.init import _create_schema
from app.models import RawItem
from app.pipeline import Pipeline
from app.repository import Repository


def _make_repo() -> Repository:
    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    _create_schema(conn)
    repo = Repository(conn)
    repo.seed_watchlist_if_empty()
    return repo


def _make_pipeline(repo: Repository) -> tuple[Pipeline, list[tuple[str, object]]]:
    events: list[tuple[str, object]] = []

    async def broadcast(event_type: str, story: object) -> None:
        events.append((event_type, story))

    return Pipeline(repo, broadcast), events


# ── De-duplication ─────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_dedup_exact_url():
    repo = _make_repo()
    pipeline, events = _make_pipeline(repo)

    item = RawItem(
        source="rss_news", source_name="BBC",
        title="Federal Reserve raises interest rates",
        url="https://example.com/story-1",
        published_at="2026-12-17T10:00:00+00:00",
    )
    await pipeline.ingest(item)
    await pipeline.ingest(item)  # exact duplicate

    assert len(events) == 1  # only one event emitted


@pytest.mark.asyncio
async def test_no_match_discards_item():
    repo = _make_repo()
    pipeline, events = _make_pipeline(repo)

    item = RawItem(
        source="rss_news", source_name="BBC",
        title="Football scores from last night",
        url="https://example.com/sports-1",
    )
    await pipeline.ingest(item)
    assert len(events) == 0


# ── Clustering ─────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_near_duplicate_clusters_into_story():
    repo = _make_repo()
    pipeline, events = _make_pipeline(repo)

    item1 = RawItem(
        source="rss_news", source_name="BBC",
        title="Federal Reserve raises interest rates by 25 basis points",
        url="https://example.com/fed-1",
        published_at="2026-12-17T10:00:00+00:00",
    )
    item2 = RawItem(
        source="rss_news", source_name="Guardian",
        title="Federal Reserve raises interest rates 25 basis points decision",
        url="https://example.com/fed-2",
        published_at="2026-12-17T10:30:00+00:00",
    )
    await pipeline.ingest(item1)
    await pipeline.ingest(item2)

    stories_in_db = repo.db.execute("SELECT COUNT(*) FROM stories").fetchone()[0]
    assert stories_in_db == 1


@pytest.mark.asyncio
async def test_unrelated_items_create_separate_stories():
    repo = _make_repo()
    pipeline, events = _make_pipeline(repo)

    item1 = RawItem(
        source="rss_news", source_name="BBC",
        title="Federal Reserve raises interest rates by 25 basis points",
        url="https://example.com/fed-1",
        published_at="2026-12-17T10:00:00+00:00",
    )
    item2 = RawItem(
        source="rss_news", source_name="Guardian",
        title="US election results certified by Congress today",
        url="https://example.com/election-1",
        published_at="2026-12-17T11:00:00+00:00",
    )
    await pipeline.ingest(item1)
    await pipeline.ingest(item2)

    stories_in_db = repo.db.execute("SELECT COUNT(*) FROM stories").fetchone()[0]
    assert stories_in_db == 2


# ── Confidence labelling ───────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_single_news_source_unconfirmed():
    repo = _make_repo()
    pipeline, events = _make_pipeline(repo)

    await pipeline.ingest(RawItem(
        source="rss_news", source_name="BBC",
        title="Federal Reserve raises interest rates by 25 basis points",
        url="https://example.com/fed-s1",
        published_at="2026-12-17T10:00:00+00:00",
    ))
    story = events[-1][1]
    assert story.confidence == "unconfirmed"
    assert story.source_count == 1


@pytest.mark.asyncio
async def test_two_news_sources_multiple():
    repo = _make_repo()
    pipeline, events = _make_pipeline(repo)

    for i, source_name in enumerate(["BBC", "Guardian"]):
        await pipeline.ingest(RawItem(
            source="rss_news", source_name=source_name,
            title=f"Federal Reserve raises interest rates by 25 basis points today {i}",
            url=f"https://example.com/fed-m{i}",
            published_at="2026-12-17T10:00:00+00:00",
        ))
    story = events[-1][1]
    assert story.confidence == "multiple"
    assert story.source_count == 2


@pytest.mark.asyncio
async def test_three_sources_widely_reported():
    repo = _make_repo()
    pipeline, events = _make_pipeline(repo)

    titles = [
        "Federal Reserve raises interest rates 25 basis points decision",
        "Federal Reserve raises interest rates by 25 basis points today announcement",
        "Federal Reserve raises interest rates basis points economic policy",
    ]
    for i, (source_name, title) in enumerate(
        zip(["BBC", "Guardian", "Al Jazeera"], titles)
    ):
        await pipeline.ingest(RawItem(
            source="rss_news", source_name=source_name,
            title=title,
            url=f"https://example.com/fed-w{i}",
            published_at="2026-12-17T10:00:00+00:00",
        ))
    story = events[-1][1]
    assert story.confidence == "widely_reported"
    assert story.source_count == 3


@pytest.mark.asyncio
async def test_social_only_stays_unconfirmed():
    repo = _make_repo()
    pipeline, events = _make_pipeline(repo)

    titles = [
        "Federal Reserve raises interest rates 25 basis points decision",
        "Federal Reserve interest rates announcement 25 basis points hike",
        "Federal Reserve raises interest rates economic impact points",
    ]
    for i, (source, source_name, title) in enumerate(
        zip(["bluesky", "bluesky", "bluesky"], ["Bluesky", "Bluesky", "Bluesky"], titles)
    ):
        await pipeline.ingest(RawItem(
            source=source, source_name=source_name,
            title=title,
            url=f"https://example.com/social-{i}",
            published_at="2026-12-17T10:00:00+00:00",
        ))
    story = events[-1][1]
    assert story.confidence == "unconfirmed"


@pytest.mark.asyncio
async def test_social_plus_news_promotes_confidence():
    repo = _make_repo()
    pipeline, events = _make_pipeline(repo)

    items = [
        RawItem(
            source="bluesky", source_name="Bluesky",
            title="Federal Reserve raises interest rates 25 basis points decision",
            url="https://example.com/social-rss-1",
            published_at="2026-12-17T10:00:00+00:00",
        ),
        RawItem(
            source="rss_news", source_name="BBC",
            title="Federal Reserve raises interest rates 25 basis points announced",
            url="https://example.com/social-rss-2",
            published_at="2026-12-17T10:00:00+00:00",
        ),
    ]
    for item in items:
        await pipeline.ingest(item)

    story = events[-1][1]
    # Bluesky + 1 news source = amplification, not corroboration.
    # Confidence requires 2+ independent non-social sources → still unconfirmed.
    assert story.confidence == "unconfirmed"


# ── SSE events ─────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_first_item_emits_story_created():
    repo = _make_repo()
    pipeline, events = _make_pipeline(repo)

    await pipeline.ingest(RawItem(
        source="rss_news", source_name="BBC",
        title="Federal Reserve raises interest rates by 25 basis points",
        url="https://example.com/sse-1",
        published_at="2026-12-17T10:00:00+00:00",
    ))
    assert events[0][0] == "story_created"


@pytest.mark.asyncio
async def test_second_item_to_story_emits_story_updated():
    repo = _make_repo()
    pipeline, events = _make_pipeline(repo)

    titles = [
        "Federal Reserve raises interest rates 25 basis points decision",
        "Federal Reserve raises interest rates by 25 basis points today",
    ]
    for i, (source_name, title) in enumerate(zip(["BBC", "Guardian"], titles)):
        await pipeline.ingest(RawItem(
            source="rss_news", source_name=source_name,
            title=title,
            url=f"https://example.com/sse-upd-{i}",
            published_at="2026-12-17T10:00:00+00:00",
        ))

    assert events[0][0] == "story_created"
    assert events[1][0] == "story_updated"


# ── Latency ────────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_latency_recorded_when_published_at_known():
    repo = _make_repo()
    pipeline, _ = _make_pipeline(repo)

    await pipeline.ingest(RawItem(
        source="rss_news", source_name="BBC",
        title="Federal Reserve raises interest rates by 25 basis points",
        url="https://example.com/lat-1",
        published_at="2026-12-17T10:00:00+00:00",
    ))
    row = repo.db.execute("SELECT latency_seconds FROM items").fetchone()
    assert row["latency_seconds"] is not None
    assert row["latency_seconds"] >= 0


@pytest.mark.asyncio
async def test_no_latency_when_no_published_at():
    repo = _make_repo()
    pipeline, _ = _make_pipeline(repo)

    await pipeline.ingest(RawItem(
        source="rss_news", source_name="BBC",
        title="Federal Reserve raises interest rates by 25 basis points",
        url="https://example.com/lat-2",
        published_at=None,
    ))
    row = repo.db.execute("SELECT latency_seconds FROM items").fetchone()
    assert row["latency_seconds"] is None


# ── Trust scoring ──────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_trust_score_reuters_plus_unknown():
    repo = _make_repo()
    pipeline, events = _make_pipeline(repo)

    titles = [
        "Federal Reserve raises interest rates 25 basis points decision",
        "Federal Reserve raises interest rates by 25 basis points today",
    ]
    for i, (source_name, title) in enumerate(zip(["Reuters", "UnknownBlog"], titles)):
        await pipeline.ingest(RawItem(
            source="rss_news", source_name=source_name,
            title=title,
            url=f"https://example.com/trust-{i}",
            published_at="2026-12-17T10:00:00+00:00",
        ))

    story = events[-1][1]
    # Reuters=1.0 + UnknownBlog=0.5 (default) = 1.5
    assert story.trust_score == pytest.approx(1.5)
