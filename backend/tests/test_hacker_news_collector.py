"""Hacker News collector tests — no live network, parses fixture JSON."""
import json
import sqlite3
from pathlib import Path

import pytest

from app.collectors.hacker_news import SOURCE_ID, _hit_to_raw, build_search_url
from app.db.init import _create_schema
from app.pipeline import Pipeline
from app.repository import Repository

FIXTURES = Path(__file__).parent / "fixtures"


def _load_fixture(name: str) -> dict:
    return json.loads((FIXTURES / name).read_text())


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


def _hits() -> list[dict]:
    return _load_fixture("hn_search.json")["hits"]


# ── _hit_to_raw ────────────────────────────────────────────────────────────────

def test_hit_to_raw_extracts_fields():
    raw = _hit_to_raw(_hits()[0])
    assert raw is not None
    assert raw.source == SOURCE_ID
    assert raw.source_name == "Hacker News"
    assert "Federal Reserve" in raw.title
    assert raw.url == "https://reuters.com/article/fed-rate-2026-001"
    assert raw.author == "reuters_bot"
    assert raw.published_at == "2026-12-19T10:00:00.000Z"


def test_hit_to_raw_uses_hn_url_for_self_post():
    raw = _hit_to_raw(_hits()[1])
    assert raw is not None
    assert raw.url == "https://news.ycombinator.com/item?id=40000002"


def test_hit_to_raw_skips_missing_title():
    raw = _hit_to_raw(_hits()[4])
    assert raw is None


def test_hit_to_raw_skips_missing_object_id():
    raw = _hit_to_raw(_hits()[5])
    assert raw is None


def test_hit_to_raw_valid_count():
    valid = [_hit_to_raw(h) for h in _hits()]
    assert len([r for r in valid if r is not None]) == 4


# ── build_search_url ───────────────────────────────────────────────────────────

def test_build_search_url_contains_keywords():
    repo = _make_repo()
    entry = repo.get_watchlist_enabled()[0]
    url = build_search_url(entry)
    assert "hn.algolia.com" in url
    assert "tags=story" in url
    assert "query=" in url


def test_build_search_url_caps_keywords():
    repo = _make_repo()
    entry = repo.get_watchlist_enabled()[1]  # Fed Rate Decision — 7 keywords
    url = build_search_url(entry)
    # Only first 5 keywords should appear; keywords 6 and 7 must be absent
    assert "rate cut" not in url
    assert "basis points" not in url


# ── Integration: fixture JSON → pipeline ──────────────────────────────────────

@pytest.mark.asyncio
async def test_matching_items_enter_pipeline():
    repo = _make_repo()
    pipeline, _ = _make_pipeline(repo)

    for hit in _hits():
        raw = _hit_to_raw(hit)
        if raw:
            await pipeline.ingest(raw)

    items_in_db = repo.db.execute("SELECT COUNT(*) FROM items").fetchone()[0]
    # Fed rate (hits[0], hits[1]) and AI Act (hits[2]) match seed watchlist
    assert items_in_db == 3


@pytest.mark.asyncio
async def test_unrelated_item_not_ingested():
    repo = _make_repo()
    pipeline, _ = _make_pipeline(repo)

    for hit in _hits():
        raw = _hit_to_raw(hit)
        if raw:
            await pipeline.ingest(raw)

    urls = {
        row["url"]
        for row in repo.db.execute("SELECT url FROM items").fetchall()
    }
    assert "https://github.com/example/jsbundler" not in urls


@pytest.mark.asyncio
async def test_self_post_url_stored_as_hn_link():
    repo = _make_repo()
    pipeline, _ = _make_pipeline(repo)

    raw = _hit_to_raw(_hits()[1])
    assert raw is not None
    await pipeline.ingest(raw)

    urls = {
        row["url"]
        for row in repo.db.execute("SELECT url FROM items").fetchall()
    }
    assert "https://news.ycombinator.com/item?id=40000002" in urls


@pytest.mark.asyncio
async def test_duplicate_not_ingested_twice():
    repo = _make_repo()
    pipeline, _ = _make_pipeline(repo)

    raw = _hit_to_raw(_hits()[0])
    assert raw is not None
    await pipeline.ingest(raw)
    await pipeline.ingest(raw)

    count = repo.db.execute("SELECT COUNT(*) FROM items").fetchone()[0]
    assert count == 1


@pytest.mark.asyncio
async def test_matched_items_assigned_to_story():
    repo = _make_repo()
    pipeline, events = _make_pipeline(repo)

    for hit in _hits():
        raw = _hit_to_raw(hit)
        if raw:
            await pipeline.ingest(raw)

    assert repo.db.execute("SELECT COUNT(*) FROM stories").fetchone()[0] >= 1
    assert any(e[0] == "story_created" for e in events)
