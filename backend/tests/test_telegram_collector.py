"""Telegram collector tests — no live network."""
import sqlite3
from datetime import UTC, datetime

import pytest

from app.collectors.telegram import SOURCE_ID, _TgParser, _post_to_raw, _validate_post_url
from app.db.init import _create_schema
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


_SAMPLE_HTML = """
<article class="tgme_widget_message" data-post="bbcrussian/12345">
  <div class="tgme_widget_message_wrap">
    <div class="tgme_widget_message_bubble">
      <div class="tgme_widget_message_text js-message_text">
        Federal Reserve raises interest rates by 25 basis points amid inflation concerns.
        Markets react with mild selloff.
      </div>
      <div class="tgme_widget_message_footer">
        <a class="tgme_widget_message_date" href="https://t.me/bbcrussian/12345">
          <time datetime="{datetime}" class="time">12:00</time>
        </a>
      </div>
    </div>
  </div>
</article>
"""


def _fresh_html() -> str:
    now = datetime.now(UTC)
    return _SAMPLE_HTML.format(datetime=now.isoformat())


# ── _validate_post_url ─────────────────────────────────────────────────────────

def test_validate_post_url_valid():
    url = _validate_post_url("bbcrussian", "bbcrussian/12345")
    assert url == "https://t.me/bbcrussian/12345"


def test_validate_post_url_wrong_channel():
    assert _validate_post_url("bbcrussian", "otherchannel/12345") is None


def test_validate_post_url_non_numeric_post_id():
    assert _validate_post_url("bbcrussian", "bbcrussian/abc") is None


def test_validate_post_url_missing_slash():
    assert _validate_post_url("bbcrussian", "bbcrussian12345") is None


def test_validate_post_url_case_insensitive():
    url = _validate_post_url("BBCRussian", "bbcrussian/12345")
    assert url == "https://t.me/bbcrussian/12345"


# ── _TgParser ──────────────────────────────────────────────────────────────────

def test_parser_extracts_post():
    parser = _TgParser("bbcrussian")
    parser.feed(_fresh_html())
    assert len(parser.posts) == 1
    post = parser.posts[0]
    assert post["url"] == "https://t.me/bbcrussian/12345"
    assert "Federal Reserve" in post["text"]
    assert post["published_at"] is not None


def test_parser_ignores_wrong_channel():
    parser = _TgParser("otherchannel")
    parser.feed(_fresh_html())
    assert len(parser.posts) == 0


def test_parser_handles_empty_html():
    parser = _TgParser("bbcrussian")
    parser.feed("<html><body></body></html>")
    assert len(parser.posts) == 0


# ── _post_to_raw ───────────────────────────────────────────────────────────────

def test_post_to_raw_extracts_fields():
    cutoff = datetime(2000, 1, 1, tzinfo=UTC)
    post = {
        "url": "https://t.me/bbcrussian/12345",
        "text": "Federal Reserve raises rates",
        "published_at": datetime.now(UTC).isoformat(),
    }
    raw = _post_to_raw(post, "bbcrussian", cutoff)
    assert raw is not None
    assert raw.source == SOURCE_ID
    assert raw.source_name == "@bbcrussian"
    assert raw.title == "Federal Reserve raises rates"
    assert raw.url == "https://t.me/bbcrussian/12345"


def test_post_to_raw_missing_text_returns_none():
    cutoff = datetime(2000, 1, 1, tzinfo=UTC)
    post = {"url": "https://t.me/bbcrussian/1", "text": "", "published_at": None}
    assert _post_to_raw(post, "bbcrussian", cutoff) is None


def test_post_to_raw_old_post_returns_none():
    from datetime import timedelta
    cutoff = datetime.now(UTC)
    old_dt = (datetime.now(UTC) - timedelta(hours=48)).isoformat()
    post = {
        "url": "https://t.me/bbcrussian/1",
        "text": "Some old news",
        "published_at": old_dt,
    }
    assert _post_to_raw(post, "bbcrussian", cutoff) is None


# ── Integration ────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_post_enters_pipeline():
    repo = _make_repo()
    pipeline, _ = _make_pipeline(repo)
    cutoff = datetime(2000, 1, 1, tzinfo=UTC)
    post = {
        "url": "https://t.me/bbcrussian/99999",
        "text": "Federal Reserve raises interest rates to combat inflation",
        "published_at": datetime.now(UTC).isoformat(),
    }
    raw = _post_to_raw(post, "bbcrussian", cutoff)
    assert raw is not None
    await pipeline.ingest(raw)
    stories = repo.list_stories(limit=10)
    assert len(stories) > 0
