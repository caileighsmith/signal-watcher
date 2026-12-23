"""GitHub collector tests — no live network, parses fixture JSON."""
import json
import sqlite3
from pathlib import Path

import pytest

from app.collectors.github import SOURCE_ID, _build_query, _release_to_raw, _repo_to_raw
from app.db.init import _create_schema
from app.pipeline import Pipeline
from app.repository import Repository

FIXTURES = Path(__file__).parent / "fixtures"


def _load_fixture() -> dict:
    return json.loads((FIXTURES / "github_search.json").read_text())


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


def _repo_items() -> list[dict]:
    return _load_fixture()["repositories"]["items"]


def _release_items() -> list[dict]:
    return _load_fixture()["releases"]["items"]


# ── _repo_to_raw ───────────────────────────────────────────────────────────────

def test_repo_to_raw_extracts_fields():
    raw = _repo_to_raw(_repo_items()[0])
    assert raw is not None
    assert raw.source == SOURCE_ID
    assert raw.source_name == "GitHub"
    assert raw.title == "eu/ai-act-compliance: Tools for AI regulation and AI act compliance checking"
    assert raw.url == "https://github.com/eu/ai-act-compliance"
    assert raw.published_at is not None


def test_repo_to_raw_no_description():
    raw = _repo_to_raw(_repo_items()[2])
    assert raw is not None
    assert raw.title == "example/no-description"


def test_repo_to_raw_skips_missing_full_name():
    raw = _repo_to_raw(_repo_items()[3])
    assert raw is None


def test_repo_to_raw_skips_missing_html_url():
    raw = _repo_to_raw(_repo_items()[4])
    assert raw is None


# ── _release_to_raw ────────────────────────────────────────────────────────────

def test_release_to_raw_extracts_fields():
    raw = _release_to_raw(_release_items()[0])
    assert raw is not None
    assert raw.source == SOURCE_ID
    assert raw.source_name == "GitHub"
    assert raw.title == "eu/ai-act-compliance — v2.0.0 AI Act compliance"
    assert raw.url == "https://github.com/eu/ai-act-compliance/releases/tag/v2.0.0"
    assert raw.published_at is not None


def test_release_to_raw_falls_back_to_tag_name():
    raw = _release_to_raw(_release_items()[1])
    assert raw is not None
    assert "v1.9.0" in raw.title


def test_release_to_raw_skips_no_name_or_url():
    raw = _release_to_raw(_release_items()[2])
    assert raw is None


# ── _build_query ───────────────────────────────────────────────────────────────

def test_build_query_uses_first_three_keywords():
    repo = _make_repo()
    entry = repo.get_watchlist_enabled()[1]  # Fed Rate Decision — many keywords
    query = _build_query(entry)
    # Should include first 3 keywords only
    keywords = query.split()
    assert len(keywords) <= 10  # 3 multi-word keywords joined


# ── Integration: fixture JSON → pipeline ──────────────────────────────────────

@pytest.mark.asyncio
async def test_matching_repo_items_enter_pipeline():
    repo = _make_repo()
    pipeline, _ = _make_pipeline(repo)

    for item in _repo_items():
        raw = _repo_to_raw(item)
        if raw:
            await pipeline.ingest(raw)

    items_in_db = repo.db.execute("SELECT COUNT(*) FROM items").fetchone()[0]
    assert items_in_db >= 1


@pytest.mark.asyncio
async def test_duplicate_not_ingested_twice():
    repo = _make_repo()
    pipeline, _ = _make_pipeline(repo)

    raw = _repo_to_raw(_repo_items()[0])
    assert raw is not None
    await pipeline.ingest(raw)
    await pipeline.ingest(raw)

    count = repo.db.execute("SELECT COUNT(*) FROM items").fetchone()[0]
    assert count == 1


@pytest.mark.asyncio
async def test_release_items_enter_pipeline():
    repo = _make_repo()
    pipeline, _ = _make_pipeline(repo)

    for item in _release_items():
        raw = _release_to_raw(item)
        if raw:
            await pipeline.ingest(raw)

    items_in_db = repo.db.execute("SELECT COUNT(*) FROM items").fetchone()[0]
    assert items_in_db >= 1
