"""GDELT collector unit tests — no live network."""
import sqlite3
from datetime import UTC, datetime

import pytest

from app.collectors.gdelt import SOURCE_ID, _article_to_raw, _parse_gdelt_date, build_query_url
from app.db.init import _create_schema
from app.models import WatchlistEntry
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


def _entry() -> WatchlistEntry:
    return WatchlistEntry(
        id=1,
        name="Federal Reserve",
        keywords=["federal reserve", "interest rate", "FOMC"],
        must_include=[],
        exclude=[],
        enabled=True,
        created_at="2026-01-01T00:00:00",
        custom_feeds=[],
        slack_channel="",
    )


# ── build_query_url ────────────────────────────────────────────────────────────

def test_build_query_url_includes_keywords():
    url = build_query_url(_entry())
    assert "mode=artlist" in url
    assert "format=json" in url
    assert "federal+reserve" in url.lower() or "federal%20reserve" in url.lower() or "%22federal+reserve%22" in url.lower() or "federal" in url.lower()


def test_build_query_url_uses_or_operator():
    url = build_query_url(_entry())
    assert "+OR+" in url or "%20OR%20" in url


# ── _parse_gdelt_date ──────────────────────────────────────────────────────────

def test_parse_gdelt_date_valid():
    # Use a date in the last 24h relative to now
    now = datetime.now(UTC)
    seendate = now.strftime("%Y%m%dT%H%M%SZ")
    result = _parse_gdelt_date(seendate)
    assert result is not None
    assert "T" in result  # ISO format


def test_parse_gdelt_date_too_old_returns_none():
    result = _parse_gdelt_date("20200101T000000Z")
    assert result is None


def test_parse_gdelt_date_none_input():
    assert _parse_gdelt_date(None) is None


def test_parse_gdelt_date_malformed_returns_none():
    assert _parse_gdelt_date("not-a-date") is None


# ── _article_to_raw ────────────────────────────────────────────────────────────

def _fresh_article() -> dict:
    return {
        "url": "https://example.com/story/1",
        "title": "Fed raises interest rates",
        "seendate": datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ"),
        "domain": "example.com",
        "language": "English",
        "sourcecountry": "United States",
    }


def test_article_to_raw_extracts_fields():
    raw = _article_to_raw(_fresh_article())
    assert raw is not None
    assert raw.source == SOURCE_ID
    assert raw.source_name == "example.com"
    assert raw.title == "Fed raises interest rates"
    assert raw.url == "https://example.com/story/1"
    assert raw.text is None  # GDELT artlist carries no body


def test_article_to_raw_missing_url_returns_none():
    article = _fresh_article()
    del article["url"]
    assert _article_to_raw(article) is None


def test_article_to_raw_empty_url_returns_none():
    article = _fresh_article()
    article["url"] = ""
    assert _article_to_raw(article) is None


def test_article_to_raw_non_http_url_returns_none():
    article = _fresh_article()
    article["url"] = "ftp://example.com/file"
    assert _article_to_raw(article) is None


def test_article_to_raw_old_item_returns_none():
    article = _fresh_article()
    article["seendate"] = "20200101T000000Z"
    assert _article_to_raw(article) is None


def test_article_to_raw_no_domain_uses_fallback():
    article = _fresh_article()
    article["domain"] = ""
    raw = _article_to_raw(article)
    assert raw is not None
    assert raw.source_name == "GDELT"  # falls back to SOURCE_DISPLAY


# ── Integration: articles enter pipeline ──────────────────────────────────────

@pytest.mark.asyncio
async def test_articles_enter_pipeline():
    repo = _make_repo()
    pipeline, events = _make_pipeline(repo)
    article = _fresh_article()
    article["title"] = "Federal Reserve raises rates by 25 basis points"
    raw = _article_to_raw(article)
    assert raw is not None
    await pipeline.ingest(raw)
    # At least one story created
    stories = repo.list_stories(limit=10)
    assert len(stories) > 0
