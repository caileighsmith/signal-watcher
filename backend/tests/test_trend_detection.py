import sqlite3
from datetime import UTC, datetime, timedelta

from app.db.init import _create_schema
from app.repository import Repository


def _make_repo() -> Repository:
    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    _create_schema(conn)
    return Repository(conn)


def _insert_story(repo: Repository, updated_at: str) -> int:
    cur = repo.db.execute(
        "INSERT INTO stories (headline, source_count, confidence, first_seen_at, updated_at, matched_watchlist_ids) VALUES (?, 1, 'unconfirmed', ?, ?, '[]')",
        ("Test headline", updated_at, updated_at),
    )
    repo.db.commit()
    return cur.lastrowid  # type: ignore[return-value]


def _insert_entity(repo: Repository, story_id: int, name: str, etype: str) -> None:
    repo.db.execute(
        "INSERT INTO story_entities (story_id, name, type) VALUES (?, ?, ?)",
        (story_id, name, etype),
    )
    repo.db.commit()


def test_trending_entity_above_threshold():
    repo = _make_repo()
    now = datetime.now(UTC)
    since_2h = (now - timedelta(hours=2)).isoformat()
    recent = (now - timedelta(hours=1)).isoformat()

    # Insert 5 recent stories all mentioning the same person
    for _ in range(5):
        sid = _insert_story(repo, recent)
        _insert_entity(repo, sid, "Jane Doe", "person")

    results = repo.get_trending_entities(since_2h, min_stories=5)
    assert len(results) == 1
    assert results[0]["entity_name"] == "Jane Doe"
    assert results[0]["entity_type"] == "person"
    assert results[0]["story_count"] == 5
    assert len(results[0]["story_ids"]) == 5


def test_below_threshold_not_returned():
    repo = _make_repo()
    now = datetime.now(UTC)
    since_2h = (now - timedelta(hours=2)).isoformat()
    recent = (now - timedelta(hours=1)).isoformat()

    for _ in range(4):
        sid = _insert_story(repo, recent)
        _insert_entity(repo, sid, "John Smith", "person")

    results = repo.get_trending_entities(since_2h, min_stories=5)
    assert results == []


def test_place_entity_excluded():
    repo = _make_repo()
    now = datetime.now(UTC)
    since_2h = (now - timedelta(hours=2)).isoformat()
    recent = (now - timedelta(hours=1)).isoformat()

    for _ in range(5):
        sid = _insert_story(repo, recent)
        _insert_entity(repo, sid, "New York", "place")

    results = repo.get_trending_entities(since_2h, min_stories=5)
    assert results == []


def test_old_stories_excluded():
    repo = _make_repo()
    now = datetime.now(UTC)
    since_2h = (now - timedelta(hours=2)).isoformat()
    old = (now - timedelta(hours=3)).isoformat()

    for _ in range(5):
        sid = _insert_story(repo, old)
        _insert_entity(repo, sid, "Acme Corp", "org")

    results = repo.get_trending_entities(since_2h, min_stories=5)
    assert results == []


def test_org_entity_included():
    repo = _make_repo()
    now = datetime.now(UTC)
    since_2h = (now - timedelta(hours=2)).isoformat()
    recent = (now - timedelta(hours=1)).isoformat()

    for _ in range(6):
        sid = _insert_story(repo, recent)
        _insert_entity(repo, sid, "Acme Corp", "org")

    results = repo.get_trending_entities(since_2h, min_stories=5)
    assert len(results) == 1
    assert results[0]["entity_type"] == "org"
    assert results[0]["story_count"] == 6


def test_duplicate_entities_per_story_counted_once():
    repo = _make_repo()
    now = datetime.now(UTC)
    since_2h = (now - timedelta(hours=2)).isoformat()
    recent = (now - timedelta(hours=1)).isoformat()

    # Same entity appears twice in the same story — should count as 1
    sid = _insert_story(repo, recent)
    _insert_entity(repo, sid, "Jane Doe", "person")
    _insert_entity(repo, sid, "Jane Doe", "person")

    # 4 more stories with 1 mention each → 5 stories total (not 6 from double-counting)
    for _ in range(4):
        s = _insert_story(repo, recent)
        _insert_entity(repo, s, "Jane Doe", "person")

    results = repo.get_trending_entities(since_2h, min_stories=5)
    assert len(results) == 1
    assert results[0]["story_count"] == 5
