import sqlite3
from datetime import UTC, datetime, timedelta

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


def _force_cold(repo: Repository, story_id: int, hours_ago: int) -> None:
    """Set a story to widely_reported with updated_at in the past."""
    past = (datetime.now(UTC) - timedelta(hours=hours_ago)).strftime("%Y-%m-%dT%H:%M:%SZ")
    repo.db.execute(
        "UPDATE stories SET confidence = 'widely_reported', updated_at = ? WHERE id = ?",
        (past, story_id),
    )
    repo.db.commit()


def test_empty_returns_no_stories():
    repo = _make_repo()
    before = (datetime.now(UTC) - timedelta(hours=48)).strftime("%Y-%m-%dT%H:%M:%SZ")
    assert repo.get_cold_widely_reported_stories(before) == []


def test_returns_widely_reported_older_than_threshold():
    repo = _make_repo()
    story = repo.create_story(
        headline="Cold case story",
        source="rss_news",
        source_name="BBC",
        first_seen_at="2026-12-27T10:00:00+00:00",
        matched_watchlist_ids=[1],
    )
    _force_cold(repo, story.id, hours_ago=72)

    before_48h = (datetime.now(UTC) - timedelta(hours=48)).strftime("%Y-%m-%dT%H:%M:%SZ")
    results = repo.get_cold_widely_reported_stories(before_48h)
    assert len(results) == 1
    assert results[0].id == story.id
    assert results[0].confidence == "widely_reported"


def test_excludes_recently_active_story():
    repo = _make_repo()
    story = repo.create_story(
        headline="Still active story",
        source="rss_news",
        source_name="Reuters",
        first_seen_at="2026-12-29T08:00:00+00:00",
        matched_watchlist_ids=[1],
    )
    # 10 hours old — not cold enough for a 48h threshold
    _force_cold(repo, story.id, hours_ago=10)

    before_48h = (datetime.now(UTC) - timedelta(hours=48)).strftime("%Y-%m-%dT%H:%M:%SZ")
    results = repo.get_cold_widely_reported_stories(before_48h)
    assert results == []


def test_excludes_non_widely_reported():
    repo = _make_repo()
    story = repo.create_story(
        headline="Unconfirmed old story",
        source="rss_news",
        source_name="AP",
        first_seen_at="2026-12-25T10:00:00+00:00",
        matched_watchlist_ids=[1],
    )
    # Leave confidence as 'unconfirmed' — only change updated_at
    past = (datetime.now(UTC) - timedelta(hours=72)).strftime("%Y-%m-%dT%H:%M:%SZ")
    repo.db.execute("UPDATE stories SET updated_at = ? WHERE id = ?", (past, story.id))
    repo.db.commit()

    before_48h = (datetime.now(UTC) - timedelta(hours=48)).strftime("%Y-%m-%dT%H:%M:%SZ")
    results = repo.get_cold_widely_reported_stories(before_48h)
    assert results == []


def test_ordered_by_updated_at_desc():
    repo = _make_repo()
    s1 = repo.create_story(
        headline="Older cold story",
        source="rss_news",
        source_name="BBC",
        first_seen_at="2026-12-20T10:00:00+00:00",
        matched_watchlist_ids=[1],
    )
    s2 = repo.create_story(
        headline="Newer cold story",
        source="rss_news",
        source_name="Reuters",
        first_seen_at="2026-12-25T10:00:00+00:00",
        matched_watchlist_ids=[1],
    )
    _force_cold(repo, s1.id, hours_ago=120)
    _force_cold(repo, s2.id, hours_ago=72)

    before_48h = (datetime.now(UTC) - timedelta(hours=48)).strftime("%Y-%m-%dT%H:%M:%SZ")
    results = repo.get_cold_widely_reported_stories(before_48h)
    assert len(results) == 2
    # DESC: most recently updated cold story first (72h ago before 120h ago)
    assert results[0].id == s2.id
    assert results[1].id == s1.id


def test_limit_caps_results():
    repo = _make_repo()
    for i in range(5):
        story = repo.create_story(
            headline=f"Cold story {i}",
            source="rss_news",
            source_name="BBC",
            first_seen_at="2026-12-20T10:00:00+00:00",
            matched_watchlist_ids=[1],
        )
        _force_cold(repo, story.id, hours_ago=100 + i)

    before_48h = (datetime.now(UTC) - timedelta(hours=48)).strftime("%Y-%m-%dT%H:%M:%SZ")
    results = repo.get_cold_widely_reported_stories(before_48h, limit=3)
    assert len(results) == 3
