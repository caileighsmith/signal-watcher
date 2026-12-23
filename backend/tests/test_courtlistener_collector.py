"""CourtListener collector tests — no live network, parses fixture JSON."""
import json
import sqlite3
from pathlib import Path

import pytest

from app.collectors.courtlistener import SOURCE_ID, _docket_to_raw
from app.db.init import _create_schema
from app.pipeline import Pipeline
from app.repository import Repository

FIXTURES = Path(__file__).parent / "fixtures"


def _load_fixture() -> dict:
    return json.loads((FIXTURES / "courtlistener_dockets.json").read_text())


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


def _items() -> list[dict]:
    return _load_fixture()["results"]


# ── _docket_to_raw ─────────────────────────────────────────────────────────────

def test_docket_to_raw_extracts_fields():
    raw = _docket_to_raw(_items()[0])
    assert raw is not None
    assert raw.source == SOURCE_ID
    assert raw.source_name == "CourtListener"
    assert raw.title == "AI Regulation Coalition v. Federal Trade Commission"
    assert raw.url == "https://www.courtlistener.com/docket/12345/ai-regulation-coalition-v-federal-trade-commission/"
    assert raw.published_at is not None


def test_docket_to_raw_skips_empty_case_name():
    raw = _docket_to_raw(_items()[3])
    assert raw is None


def test_docket_to_raw_skips_missing_url():
    raw = _docket_to_raw(_items()[4])
    assert raw is None


def test_docket_to_raw_absolute_url_joined_to_base():
    raw = _docket_to_raw(_items()[1])
    assert raw is not None
    assert raw.url.startswith("https://www.courtlistener.com/")


# ── Integration: fixture JSON → pipeline ──────────────────────────────────────

@pytest.mark.asyncio
async def test_matching_docket_items_enter_pipeline():
    repo = _make_repo()
    pipeline, _ = _make_pipeline(repo)

    for item in _items():
        raw = _docket_to_raw(item)
        if raw:
            await pipeline.ingest(raw)

    items_in_db = repo.db.execute("SELECT COUNT(*) FROM items").fetchone()[0]
    assert items_in_db >= 1


@pytest.mark.asyncio
async def test_duplicate_not_ingested_twice():
    repo = _make_repo()
    pipeline, _ = _make_pipeline(repo)

    raw = _docket_to_raw(_items()[0])
    assert raw is not None
    await pipeline.ingest(raw)
    await pipeline.ingest(raw)

    count = repo.db.execute("SELECT COUNT(*) FROM items").fetchone()[0]
    assert count == 1
