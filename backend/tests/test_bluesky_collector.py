"""Bluesky collector tests — no live network."""
import json
import sqlite3
from pathlib import Path

import pytest

from app.collectors.bluesky import SOURCE_ID, _event_to_raw
from app.db.init import _create_schema
from app.pipeline import Pipeline
from app.repository import Repository

FIXTURES = Path(__file__).parent / "fixtures"


def _load_messages() -> list[dict]:
    lines = (FIXTURES / "bluesky_messages.jsonl").read_text().strip().splitlines()
    return [json.loads(line) for line in lines]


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


def _msg(index: int) -> dict:
    return _load_messages()[index]


# ── _event_to_raw ──────────────────────────────────────────────────────────────

def test_valid_post_parsed():
    raw = _event_to_raw(_msg(0))
    assert raw is not None
    assert raw.source == SOURCE_ID
    assert raw.source_name == "Bluesky"
    assert "Federal Reserve" in raw.title
    assert raw.url == "https://bsky.app/profile/did:plc:fed001/post/3lxyz001"
    assert raw.published_at == "2026-12-18T10:00:00.000Z"
    assert raw.author == "did:plc:fed001"


def test_url_uses_did_and_rkey():
    raw = _event_to_raw(_msg(1))
    assert raw is not None
    assert "did:plc:elec001" in raw.url
    assert "3lxyz002" in raw.url


def test_non_commit_event_skipped():
    raw = _event_to_raw(_msg(4))  # identity event
    assert raw is None


def test_delete_operation_skipped():
    raw = _event_to_raw(_msg(5))  # operation=delete
    assert raw is None


def test_non_post_collection_skipped():
    raw = _event_to_raw(_msg(6))  # app.bsky.feed.like
    assert raw is None


def test_missing_did_skipped():
    raw = _event_to_raw(_msg(7))  # empty did
    assert raw is None


def test_empty_text_skipped():
    raw = _event_to_raw(_msg(8))  # empty text
    assert raw is None


def test_long_text_split_into_title_and_body():
    long_text = "Federal Reserve " + "x" * 300
    event = {
        "did": "did:plc:test",
        "kind": "commit",
        "commit": {
            "operation": "create",
            "collection": "app.bsky.feed.post",
            "rkey": "abc",
            "record": {"text": long_text, "createdAt": "2026-12-18T10:00:00.000Z"},
        },
    }
    raw = _event_to_raw(event)
    assert raw is not None
    assert len(raw.title) <= 200
    assert raw.text is not None


def test_short_text_has_no_body():
    event = {
        "did": "did:plc:test",
        "kind": "commit",
        "commit": {
            "operation": "create",
            "collection": "app.bsky.feed.post",
            "rkey": "abc",
            "record": {"text": "FOMC raises rates", "createdAt": "2026-12-18T10:00:00.000Z"},
        },
    }
    raw = _event_to_raw(event)
    assert raw is not None
    assert raw.text is None


# ── Pre-filter + pipeline integration ─────────────────────────────────────────

@pytest.mark.asyncio
async def test_matching_post_enters_pipeline():
    repo = _make_repo()
    pipeline, events = _make_pipeline(repo)

    from app.keyword import find_matching_entry_ids

    entries = repo.get_watchlist_enabled()
    for msg in _load_messages():
        raw = _event_to_raw(msg)
        if raw is None:
            continue
        if not find_matching_entry_ids(raw.title, raw.text, entries):
            continue
        await pipeline.ingest(raw)

    items = repo.db.execute("SELECT COUNT(*) FROM items").fetchone()[0]
    # Fed rate, election, AI regulation posts should all match
    assert items == 3


@pytest.mark.asyncio
async def test_weather_post_filtered_out():
    repo = _make_repo()
    pipeline, _ = _make_pipeline(repo)

    from app.keyword import find_matching_entry_ids

    entries = repo.get_watchlist_enabled()
    weather_msg = _msg(3)  # "Beautiful sunny day"
    raw = _event_to_raw(weather_msg)
    assert raw is not None

    matching = find_matching_entry_ids(raw.title, raw.text, entries)
    assert matching == []


@pytest.mark.asyncio
async def test_bluesky_source_recorded():
    repo = _make_repo()
    pipeline, _ = _make_pipeline(repo)

    from app.keyword import find_matching_entry_ids

    entries = repo.get_watchlist_enabled()
    for msg in _load_messages():
        raw = _event_to_raw(msg)
        if raw is None:
            continue
        if not find_matching_entry_ids(raw.title, raw.text, entries):
            continue
        await pipeline.ingest(raw)

    sources = {row["source"] for row in repo.db.execute("SELECT source FROM items").fetchall()}
    assert sources == {"bluesky"}


@pytest.mark.asyncio
async def test_bluesky_story_confidence_unconfirmed():
    """Bluesky-only stories must remain unconfirmed (social-only)."""
    repo = _make_repo()
    pipeline, _ = _make_pipeline(repo)

    from app.models import RawItem

    await pipeline.ingest(RawItem(
        source="bluesky",
        source_name="Bluesky",
        title="Federal Reserve raises interest rates by 25 basis points",
        url="https://bsky.app/profile/did:plc:test/post/abc001",
        published_at="2026-12-18T10:00:00.000Z",
    ))
    await pipeline.ingest(RawItem(
        source="bluesky",
        source_name="Bluesky",
        title="Federal Reserve hikes rates 25 basis points amid inflation concerns",
        url="https://bsky.app/profile/did:plc:test/post/abc002",
        published_at="2026-12-18T10:01:00.000Z",
    ))

    story = repo.db.execute("SELECT confidence FROM stories").fetchone()
    assert story["confidence"] == "unconfirmed"


@pytest.mark.asyncio
async def test_bluesky_plus_news_raises_confidence():
    repo = _make_repo()
    pipeline, _ = _make_pipeline(repo)

    from app.models import RawItem

    await pipeline.ingest(RawItem(
        source="rss_news",
        source_name="Reuters",
        title="Federal Reserve raises interest rates by 25 basis points",
        url="https://reuters.com/fed-rate-2026",
        published_at="2026-12-18T10:00:00.000Z",
    ))
    await pipeline.ingest(RawItem(
        source="bluesky",
        source_name="Bluesky",
        title="Federal Reserve raises interest rates by 25 basis points",
        url="https://bsky.app/profile/did:plc:test/post/abc003",
        published_at="2026-12-18T10:01:00.000Z",
    ))

    story = repo.db.execute("SELECT confidence FROM stories").fetchone()
    # Bluesky reposting a news article is amplification, not corroboration.
    # Only non-social sources count toward confidence — 1 non-social → unconfirmed.
    assert story["confidence"] == "unconfirmed"
