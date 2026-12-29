import sqlite3

from app.db.init import _apply_migrations, _create_schema
from app.repository import Repository


def _make_repo() -> Repository:
    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    _create_schema(conn)
    _apply_migrations(conn)
    repo = Repository(conn)
    repo.seed_watchlist_if_empty()
    return repo


# ── Repository layer ───────────────────────────────────────────────────────────

def test_record_and_get_story_events():
    repo = _make_repo()
    story = repo.create_story(
        headline="Drift Test", source="rss_news", source_name="BBC",
        first_seen_at="2026-12-29T10:00:00+00:00", matched_watchlist_ids=[1],
    )
    repo.record_story_event(story.id, "first_seen", "BBC")
    repo.record_story_event(story.id, "source_added", "Reuters")
    events = repo.get_story_events(story.id)
    assert len(events) == 2
    assert events[0]["event_type"] == "first_seen"
    assert events[1]["event_type"] == "source_added"


def test_has_narrative_shift_false_when_no_shift_event():
    repo = _make_repo()
    story = repo.create_story(
        headline="No Shift", source="rss_news", source_name="BBC",
        first_seen_at="2026-12-29T10:00:00+00:00", matched_watchlist_ids=[1],
    )
    repo.record_story_event(story.id, "first_seen", "BBC")
    repo.record_story_event(story.id, "confidence_changed", "multiple")
    refreshed = repo.get_story(story.id)
    assert refreshed is not None
    assert refreshed.has_narrative_shift is False


def test_has_narrative_shift_true_when_shift_event_exists():
    repo = _make_repo()
    story = repo.create_story(
        headline="Drift Story", source="rss_news", source_name="BBC",
        first_seen_at="2026-12-29T10:00:00+00:00", matched_watchlist_ids=[1],
    )
    repo.record_story_event(story.id, "narrative_shift", "breaking → feature")
    refreshed = repo.get_story(story.id)
    assert refreshed is not None
    assert refreshed.has_narrative_shift is True


def test_story_timeline_includes_has_narrative_shift():
    repo = _make_repo()
    story = repo.create_story(
        headline="Timeline Shift", source="rss_news", source_name="AP",
        first_seen_at="2026-12-29T10:00:00+00:00", matched_watchlist_ids=[1],
    )
    repo.record_story_event(story.id, "narrative_shift", "breaking → analysis")
    timeline = repo.get_story_timeline(hours=48)
    match = next((s for s in timeline if s["id"] == story.id), None)
    assert match is not None
    assert match["has_narrative_shift"] is True


def test_story_timeline_has_narrative_shift_false_by_default():
    repo = _make_repo()
    story = repo.create_story(
        headline="No Drift Timeline", source="rss_news", source_name="AP",
        first_seen_at="2026-12-29T10:00:00+00:00", matched_watchlist_ids=[1],
    )
    timeline = repo.get_story_timeline(hours=48)
    match = next((s for s in timeline if s["id"] == story.id), None)
    assert match is not None
    assert match["has_narrative_shift"] is False


# ── get_story_events repository method ────────────────────────────────────────

def test_get_story_events_returns_ordered_asc():
    repo = _make_repo()
    story = repo.create_story(
        headline="Events Order Test", source="rss_news", source_name="CNN",
        first_seen_at="2026-12-29T10:00:00+00:00", matched_watchlist_ids=[1],
    )
    repo.record_story_event(story.id, "first_seen", "CNN")
    repo.record_story_event(story.id, "source_added", "AP")
    events = repo.get_story_events(story.id)
    assert isinstance(events, list)
    assert len(events) == 2
    assert events[0]["event_type"] == "first_seen"
    assert events[1]["event_type"] == "source_added"


def test_get_story_events_empty_for_unknown_story():
    repo = _make_repo()
    events = repo.get_story_events(999999)
    assert events == []


def test_story_response_has_narrative_shift_field_via_get_story():
    repo = _make_repo()
    story = repo.create_story(
        headline="Model Field Test", source="rss_news", source_name="Reuters",
        first_seen_at="2026-12-29T10:00:00+00:00", matched_watchlist_ids=[1],
    )
    result = repo.get_story(story.id)
    assert result is not None
    assert hasattr(result, "has_narrative_shift")
    assert result.has_narrative_shift is False
