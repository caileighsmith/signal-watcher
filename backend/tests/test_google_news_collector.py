"""Google News collector tests — no live network."""
import sqlite3
from pathlib import Path

import feedparser
import pytest

from app.collectors.google_news import (
    SOURCE_ID,
    _entry_to_raw_google,
    build_search_url,
)
from app.db.init import _create_schema
from app.models import WatchlistEntry
from app.pipeline import Pipeline
from app.repository import Repository

FIXTURES = Path(__file__).parent / "fixtures"


def _load_fixture(name: str) -> str:
    return (FIXTURES / name).read_text()


def _entry(id: int = 1, name: str = "Test", keywords: list[str] | None = None) -> WatchlistEntry:
    return WatchlistEntry(
        id=id,
        name=name,
        keywords=keywords or ["federal reserve"],
        must_include=[],
        exclude=[],
        enabled=True,
        created_at="2026-01-01T00:00:00+00:00",
    )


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


# ── URL generation ─────────────────────────────────────────────────────────────

def test_build_url_single_keyword():
    entry = _entry(keywords=["FOMC"])
    url = build_search_url(entry)
    assert "news.google.com/rss/search" in url
    assert "FOMC" in url


def test_build_url_phrase_is_quoted():
    entry = _entry(keywords=["federal reserve"])
    url = build_search_url(entry)
    assert "%22federal+reserve%22" in url or '"federal reserve"' in url


def test_build_url_multiple_keywords_joined_with_or():
    entry = _entry(keywords=["federal reserve", "FOMC", "rate hike"])
    url = build_search_url(entry)
    assert "OR" in url


def test_build_url_truncates_to_max_keywords():
    entry = _entry(keywords=["kw1", "kw2", "kw3", "kw4", "kw5", "kw6", "kw7"])
    url = build_search_url(entry)
    # Only first 5 should appear; kw6 and kw7 should not
    assert "kw6" not in url
    assert "kw7" not in url


def test_build_url_single_word_not_quoted():
    entry = _entry(keywords=["FOMC"])
    url = build_search_url(entry)
    # Single words should not be wrapped in quotes
    assert "%22FOMC%22" not in url


def test_build_url_includes_locale():
    entry = _entry(keywords=["election"])
    url = build_search_url(entry)
    assert "hl=en-US" in url
    assert "gl=US" in url


# ── Entry parsing ──────────────────────────────────────────────────────────────

def test_google_news_fixture_parses():
    xml = _load_fixture("google_news_rss.xml")
    feed = feedparser.parse(xml)
    assert len(feed.entries) == 4


def test_entry_to_raw_google_extracts_fields():
    xml = _load_fixture("google_news_rss.xml")
    feed = feedparser.parse(xml)
    raw = _entry_to_raw_google(feed.entries[0])
    assert raw is not None
    assert raw.source == SOURCE_ID
    assert raw.source_name == "Google News"
    assert "Federal Reserve" in raw.title
    assert raw.url.startswith("https://")
    assert raw.published_at is not None


def test_entry_to_raw_google_skips_no_link():
    xml = _load_fixture("google_news_rss.xml")
    feed = feedparser.parse(xml)
    last = feed.entries[-1]  # has guid "not-a-url"
    raw = _entry_to_raw_google(last)
    assert raw is None


def test_fixture_valid_item_count():
    xml = _load_fixture("google_news_rss.xml")
    feed = feedparser.parse(xml)
    valid = [_entry_to_raw_google(e) for e in feed.entries]
    assert len([r for r in valid if r is not None]) == 3


def test_entry_to_raw_google_strips_html():
    xml = _load_fixture("google_news_rss.xml")
    feed = feedparser.parse(xml)
    for entry in feed.entries:
        raw = _entry_to_raw_google(entry)
        if raw and raw.text:
            assert "<" not in raw.text


# ── Integration: fixture → pipeline ───────────────────────────────────────────

@pytest.mark.asyncio
async def test_google_news_items_enter_pipeline():
    repo = _make_repo()
    pipeline, events = _make_pipeline(repo)

    xml = _load_fixture("google_news_rss.xml")
    feed = feedparser.parse(xml)
    for entry in feed.entries:
        raw = _entry_to_raw_google(entry)
        if raw:
            await pipeline.ingest(raw)

    # All 3 valid items match "Fed Rate Decision" watchlist entry
    items_in_db = repo.db.execute("SELECT COUNT(*) FROM items").fetchone()[0]
    assert items_in_db == 3


@pytest.mark.asyncio
async def test_google_news_source_recorded_correctly():
    repo = _make_repo()
    pipeline, _ = _make_pipeline(repo)

    xml = _load_fixture("google_news_rss.xml")
    feed = feedparser.parse(xml)
    for entry in feed.entries:
        raw = _entry_to_raw_google(entry)
        if raw:
            await pipeline.ingest(raw)

    sources = {
        row["source"]
        for row in repo.db.execute("SELECT source FROM items").fetchall()
    }
    assert sources == {"google_news"}


@pytest.mark.asyncio
async def test_google_news_clusters_with_rss_news():
    """A Google News item about the same story as an RSS item should cluster."""
    repo = _make_repo()
    pipeline, events = _make_pipeline(repo)

    from app.models import RawItem

    # RSS item first
    await pipeline.ingest(RawItem(
        source="rss_news",
        source_name="BBC World",
        title="Federal Reserve raises interest rates by 25 basis points amid inflation",
        url="https://bbc.co.uk/news/fed-rate-001",
        published_at="2026-12-17T10:00:00+00:00",
    ))

    # Google News item — similar enough title to cluster (Jaccard ≥ 0.6)
    await pipeline.ingest(RawItem(
        source="google_news",
        source_name="Google News",
        title="Federal Reserve raises interest rates by 25 basis points economic policy",
        url="https://news.google.com/rss/articles/fed-rate-gn",
        published_at="2026-12-17T10:30:00+00:00",
    ))

    story_count = repo.db.execute("SELECT COUNT(*) FROM stories").fetchone()[0]
    assert story_count == 1

    story = repo.db.execute("SELECT * FROM stories").fetchone()
    # 2 distinct source names (BBC World + Google News) → "multiple"
    assert story["confidence"] == "multiple"
