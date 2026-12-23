"""RSS collector tests — no live network, parses fixture XML files."""
import sqlite3
from pathlib import Path

import pytest

from app.collectors.rss_news import SOURCE_ID, _entry_to_raw, _parse_pub_date
from app.db.init import _create_schema
from app.pipeline import Pipeline
from app.repository import Repository

FIXTURES = Path(__file__).parent / "fixtures"


def _load_fixture(name: str) -> str:
    return (FIXTURES / name).read_text()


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


# ── feedparser parsing ─────────────────────────────────────────────────────────

def test_bbc_fixture_parses_all_items():
    import feedparser
    xml = _load_fixture("bbc_rss.xml")
    feed = feedparser.parse(xml)
    assert len(feed.entries) == 4


def test_entry_to_raw_extracts_fields():
    import feedparser
    xml = _load_fixture("bbc_rss.xml")
    feed = feedparser.parse(xml)
    entry = feed.entries[0]
    raw = _entry_to_raw("BBC World", entry)
    assert raw is not None
    assert raw.source == SOURCE_ID
    assert raw.source_name == "BBC World"
    assert "Federal Reserve" in raw.title
    assert raw.url == "https://www.bbc.co.uk/news/articles/fed-rate-001"
    assert raw.published_at is not None


def test_entry_to_raw_skips_items_without_link():
    import feedparser
    xml = _load_fixture("guardian_rss.xml")
    feed = feedparser.parse(xml)
    # Last entry has no link
    last = feed.entries[-1]
    raw = _entry_to_raw("Guardian", last)
    assert raw is None


def test_entry_to_raw_strips_html_from_description():
    import feedparser
    xml = _load_fixture("bbc_rss.xml")
    feed = feedparser.parse(xml)
    for entry in feed.entries:
        raw = _entry_to_raw("BBC World", entry)
        if raw and raw.text:
            assert "<" not in raw.text, f"HTML not stripped: {raw.text}"


def test_guardian_fixture_counts_valid_items():
    import feedparser
    xml = _load_fixture("guardian_rss.xml")
    feed = feedparser.parse(xml)
    valid = [_entry_to_raw("Guardian", e) for e in feed.entries]
    valid_items = [r for r in valid if r is not None]
    # guardian_rss.xml has 4 entries, the last lacks a link → 3 valid
    assert len(valid_items) == 3


def test_pub_date_parsed_to_iso():
    import feedparser
    xml = _load_fixture("bbc_rss.xml")
    feed = feedparser.parse(xml)
    pub = _parse_pub_date(feed.entries[0])
    assert pub is not None
    # Should be parseable as ISO 8601
    from datetime import datetime
    dt = datetime.fromisoformat(pub.replace("Z", "+00:00"))
    assert dt.year == 2026


# ── Integration: fixture XML → pipeline ───────────────────────────────────────

@pytest.mark.asyncio
async def test_bbc_fixture_matched_items_enter_pipeline():
    repo = _make_repo()
    pipeline, events = _make_pipeline(repo)

    import feedparser
    xml = _load_fixture("bbc_rss.xml")
    feed = feedparser.parse(xml)
    for entry in feed.entries:
        raw = _entry_to_raw("BBC World", entry)
        if raw:
            await pipeline.ingest(raw)

    # 3 items match (fed rate, election, AI regulation) — weather does not
    items_in_db = repo.db.execute("SELECT COUNT(*) FROM items").fetchone()[0]
    assert items_in_db == 3


@pytest.mark.asyncio
async def test_weather_item_not_ingested():
    repo = _make_repo()
    pipeline, events = _make_pipeline(repo)

    import feedparser
    xml = _load_fixture("bbc_rss.xml")
    feed = feedparser.parse(xml)
    for entry in feed.entries:
        raw = _entry_to_raw("BBC World", entry)
        if raw:
            await pipeline.ingest(raw)

    urls = {
        row["url"]
        for row in repo.db.execute("SELECT url FROM items").fetchall()
    }
    assert "https://www.bbc.co.uk/news/articles/weather-001" not in urls


@pytest.mark.asyncio
async def test_custom_feed_on_watchlist_entry_produces_attributed_item():
    """A custom feed URL on a watchlist entry is polled by the collector
    and resulting items are attributed to that watchlist entry."""
    import json
    from unittest.mock import AsyncMock, MagicMock

    from app.collectors.rss_news import RSSNewsCollector

    repo = _make_repo()
    pipeline, events = _make_pipeline(repo)

    # Attach a custom feed URL to the "Fed Rate Decision" entry
    entries = repo.get_watchlist()
    fed_entry = next(e for e in entries if e.name == "Fed Rate Decision")
    custom_url = "http://test.internal/custom-fed-rate.xml"
    repo.update_watchlist_entry(fed_entry.id, custom_feeds=[custom_url])

    # Confirm custom_feeds is persisted
    updated = repo.get_watchlist_entry(fed_entry.id)
    assert updated is not None
    assert custom_url in updated.custom_feeds

    # Mock the HTTP client to return the BBC fixture when the custom URL is fetched
    xml = _load_fixture("bbc_rss.xml")
    mock_response = MagicMock()
    mock_response.status_code = 200
    mock_response.text = xml
    mock_response.headers = {}
    mock_response.raise_for_status = MagicMock()

    mock_client = AsyncMock()
    mock_client.get = AsyncMock(return_value=mock_response)

    health = MagicMock()
    health.poll_interval = None
    collector = RSSNewsCollector(pipeline, health)
    collector._client = mock_client

    # Simulate what the collector does for custom feeds during one poll cycle
    for entry in repo.get_watchlist_enabled():
        for url in entry.custom_feeds:
            await collector._fetch_feed(entry.name, url)

    # The BBC fixture's Fed Rate article should be attributed to the Fed Rate Decision entry
    items = repo.db.execute(
        "SELECT matched_watchlist_ids FROM items WHERE source_name = ?",
        (fed_entry.name,),
    ).fetchall()
    assert len(items) > 0, "No items ingested from custom feed"
    attributed = any(
        fed_entry.id in json.loads(row["matched_watchlist_ids"]) for row in items
    )
    assert attributed, "Items from custom feed not attributed to Fed Rate Decision entry"


@pytest.mark.asyncio
async def test_cross_fixture_clustering():
    """Same story covered by BBC and Guardian should cluster into one story."""
    repo = _make_repo()
    pipeline, events = _make_pipeline(repo)

    import feedparser
    for fixture, name in [("bbc_rss.xml", "BBC World"), ("guardian_rss.xml", "Guardian")]:
        xml = _load_fixture(fixture)
        feed = feedparser.parse(xml)
        for entry in feed.entries:
            raw = _entry_to_raw(name, entry)
            if raw:
                await pipeline.ingest(raw)

    # Both BBC and Guardian cover the Fed rate story — should be one story
    stories = repo.db.execute("SELECT * FROM stories").fetchall()
    fed_stories = [
        s for s in stories
        if "Federal Reserve" in s["headline"] or "Fed" in s["headline"]
    ]
    assert len(fed_stories) == 1
    assert fed_stories[0]["source_count"] == 2
