"""SEC EDGAR collector tests — no live network, parses fixture Atom XML."""
import sqlite3
from datetime import datetime
from pathlib import Path

import feedparser
import pytest

from app.collectors.sec_edgar import SOURCE_ID, _entry_to_raw, _parse_date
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


def _parse_feed() -> feedparser.FeedParserDict:
    return feedparser.parse(_load_fixture("edgar_8k.xml"))


# ── _entry_to_raw ──────────────────────────────────────────────────────────────

def test_fixture_entry_count():
    feed = _parse_feed()
    assert len(feed.entries) == 6


def test_entry_to_raw_extracts_fields():
    feed = _parse_feed()
    raw = _entry_to_raw(feed.entries[0])
    assert raw is not None
    assert raw.source == SOURCE_ID
    assert raw.source_name == "SEC EDGAR"
    assert "Federal Reserve" in raw.title
    assert raw.url.startswith("https://www.sec.gov/")


def test_entry_to_raw_strips_html_from_summary():
    feed = _parse_feed()
    for entry in feed.entries:
        raw = _entry_to_raw(entry)
        if raw and raw.text:
            assert "<" not in raw.text, f"HTML not stripped: {raw.text}"
            assert "&lt;" not in raw.text


def test_entry_to_raw_skips_missing_link():
    feed = _parse_feed()
    # 4th entry has id="not-a-url" and no valid http link
    raw = _entry_to_raw(feed.entries[3])
    assert raw is None


def test_entry_to_raw_skips_missing_title():
    feed = _parse_feed()
    # 5th entry has no title
    raw = _entry_to_raw(feed.entries[4])
    assert raw is None


def test_entry_to_raw_valid_entries():
    feed = _parse_feed()
    valid = [_entry_to_raw(e) for e in feed.entries]
    valid_items = [r for r in valid if r is not None]
    # entries 0, 1, 2, 5 are valid; entries 3 and 4 are skipped
    assert len(valid_items) == 4


# ── _parse_date ────────────────────────────────────────────────────────────────

def test_parse_date_from_updated():
    feed = _parse_feed()
    date = _parse_date(feed.entries[0])
    assert date is not None
    dt = datetime.fromisoformat(date)
    assert dt.year == 2026


def test_parse_date_fallback_to_published():
    feed = _parse_feed()
    # 6th entry has only <published>, no <updated>
    date = _parse_date(feed.entries[5])
    assert date is not None
    dt = datetime.fromisoformat(date)
    assert dt.year == 2026
    assert dt.month == 12
    assert dt.day == 18


def test_parse_date_returns_none_for_no_date():
    feed = _parse_feed()
    # 5th entry has no date fields
    date = _parse_date(feed.entries[4])
    assert date is None


# ── Integration: fixture Atom → pipeline ──────────────────────────────────────

@pytest.mark.asyncio
async def test_matching_items_enter_pipeline():
    repo = _make_repo()
    pipeline, _ = _make_pipeline(repo)

    feed = _parse_feed()
    for entry in feed.entries:
        raw = _entry_to_raw(entry)
        if raw:
            await pipeline.ingest(raw)

    items_in_db = repo.db.execute("SELECT COUNT(*) FROM items").fetchone()[0]
    # 2 items match the seed watchlist (Federal Reserve, AI regulation)
    assert items_in_db == 2


@pytest.mark.asyncio
async def test_unrelated_filing_not_ingested():
    repo = _make_repo()
    pipeline, _ = _make_pipeline(repo)

    feed = _parse_feed()
    for entry in feed.entries:
        raw = _entry_to_raw(entry)
        if raw:
            await pipeline.ingest(raw)

    urls = {
        row["url"]
        for row in repo.db.execute("SELECT url FROM items").fetchall()
    }
    assert not any("1111111" in u for u in urls), "Unrelated Acme Widgets filing should not be ingested"


@pytest.mark.asyncio
async def test_duplicate_url_not_ingested_twice():
    repo = _make_repo()
    pipeline, _ = _make_pipeline(repo)

    feed = _parse_feed()
    first_entry = feed.entries[0]
    raw = _entry_to_raw(first_entry)
    assert raw is not None

    await pipeline.ingest(raw)
    await pipeline.ingest(raw)

    count = repo.db.execute("SELECT COUNT(*) FROM items").fetchone()[0]
    assert count == 1


@pytest.mark.asyncio
async def test_matched_items_assigned_to_story():
    repo = _make_repo()
    pipeline, events = _make_pipeline(repo)

    feed = _parse_feed()
    for entry in feed.entries:
        raw = _entry_to_raw(entry)
        if raw:
            await pipeline.ingest(raw)

    stories = repo.db.execute("SELECT COUNT(*) FROM stories").fetchone()[0]
    assert stories >= 1
    assert any(e[0] == "story_created" for e in events)
