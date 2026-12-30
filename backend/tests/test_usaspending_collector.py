"""USASpending collector unit tests — no live network."""
import sqlite3
from datetime import UTC, date, datetime, timedelta

import pytest

from app.collectors.usaspending import SOURCE_ID, _CONTRACT_CODES, _GRANT_CODES, _award_to_raw, _build_payload, _fmt_amount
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


def _make_pipeline(repo: Repository) -> tuple[Pipeline, list]:
    events: list = []

    async def broadcast(event_type: str, story: object) -> None:
        events.append((event_type, story))

    return Pipeline(repo, broadcast), events


def _entry() -> WatchlistEntry:
    return WatchlistEntry(
        id=1,
        name="Boeing Contracts",
        keywords=["Boeing", "aircraft", "F-15"],
        must_include=[],
        exclude=[],
        enabled=True,
        created_at="2026-01-01T00:00:00",
        custom_feeds=[],
        slack_channel="",
    )


def _fresh_award() -> dict:
    today = date.today().isoformat()
    return {
        "Award ID": "CONT_AWD_FA8625_123",
        "generated_internal_id": "CONT_AWD_FA8625_123",
        "Recipient Name": "Boeing Company",
        "Award Amount": 500_000_000,
        "Awarding Agency": "Department of Defense",
        "Award Type": "Contract",
        "Description": "F-15EX aircraft production and delivery",
        "Start Date": today,
    }


# ── _fmt_amount ────────────────────────────────────────────────────────────────

def test_fmt_amount_billions():
    assert _fmt_amount(2_500_000_000) == "$2.5B"


def test_fmt_amount_millions():
    assert _fmt_amount(500_000_000) == "$500.0M"


def test_fmt_amount_thousands():
    assert _fmt_amount(750_000) == "$750K"


def test_fmt_amount_small():
    assert _fmt_amount(500) == "$500"


def test_fmt_amount_invalid():
    assert _fmt_amount(None) == ""
    assert _fmt_amount("bad") == ""


# ── _build_payload ─────────────────────────────────────────────────────────────

def test_build_payload_includes_keywords():
    start = "2026-01-01"
    end = "2026-01-07"
    payload = _build_payload(_entry(), start, end, _CONTRACT_CODES)
    assert "Boeing" in payload["filters"]["keywords"]
    assert payload["filters"]["time_period"][0]["start_date"] == start
    assert payload["filters"]["time_period"][0]["end_date"] == end


def test_build_payload_contract_codes_only():
    payload = _build_payload(_entry(), "2026-01-01", "2026-01-07", _CONTRACT_CODES)
    codes = payload["filters"]["award_type_codes"]
    assert "A" in codes
    assert "02" not in codes  # grants must not mix with contracts


def test_build_payload_grant_codes_only():
    payload = _build_payload(_entry(), "2026-01-01", "2026-01-07", _GRANT_CODES)
    codes = payload["filters"]["award_type_codes"]
    assert "02" in codes
    assert "A" not in codes  # contracts must not mix with grants


# ── _award_to_raw ──────────────────────────────────────────────────────────────

def test_award_to_raw_extracts_fields():
    raw = _award_to_raw(_fresh_award())
    assert raw is not None
    assert raw.source == SOURCE_ID
    assert raw.source_name == "USASpending"
    assert "Boeing" in raw.title
    assert "$500.0M" in raw.title
    assert raw.url == "https://www.usaspending.gov/award/CONT_AWD_FA8625_123/"


def test_award_to_raw_contains_description_in_text():
    raw = _award_to_raw(_fresh_award())
    assert raw is not None
    assert "F-15EX" in (raw.text or "")


def test_award_to_raw_missing_id_returns_none():
    award = _fresh_award()
    del award["Award ID"]
    del award["generated_internal_id"]
    assert _award_to_raw(award) is None


def test_award_to_raw_empty_id_returns_none():
    award = _fresh_award()
    award["Award ID"] = ""
    award["generated_internal_id"] = ""
    assert _award_to_raw(award) is None


def test_award_to_raw_prefers_generated_internal_id():
    award = _fresh_award()
    award["generated_internal_id"] = "GEN_123"
    award["Award ID"] = "AWARD_456"
    raw = _award_to_raw(award)
    assert raw is not None
    assert "GEN_123" in raw.url


# ── Integration ────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_award_enters_pipeline():
    repo = _make_repo()
    pipeline, _ = _make_pipeline(repo)
    raw = _award_to_raw(_fresh_award())
    assert raw is not None
    await pipeline.ingest(raw)
    stories = repo.list_stories(limit=10)
    assert len(stories) > 0
