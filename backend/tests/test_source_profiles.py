import sqlite3

from app.db.init import _apply_migrations, _create_schema
from app.repository import Repository


def _make_repo() -> Repository:
    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    _create_schema(conn)
    _apply_migrations(conn)
    return Repository(conn)


def test_seed_profiles_present():
    repo = _make_repo()
    profiles = repo.get_all_source_profiles()
    names = {p["source_name"] for p in profiles}
    assert "Reuters" in names
    assert "Fox News" in names
    assert "BBC World" in names
    assert len(profiles) >= 15


def test_get_source_profile_known():
    repo = _make_repo()
    p = repo.get_source_profile("Reuters")
    assert p is not None
    assert p["lean"] == "centre"
    assert p["country"] == "GB"
    assert p["outlet_type"] == "wire"


def test_get_source_profile_unknown_returns_none():
    repo = _make_repo()
    assert repo.get_source_profile("Nonexistent Outlet") is None


def test_upsert_creates_new_profile():
    repo = _make_repo()
    result = repo.upsert_source_profile("Test Daily", "right", "AU", "newspaper")
    assert result["source_name"] == "Test Daily"
    assert result["lean"] == "right"
    assert result["country"] == "AU"
    assert result["outlet_type"] == "newspaper"
    assert repo.get_source_profile("Test Daily") is not None


def test_upsert_updates_existing_profile():
    repo = _make_repo()
    repo.upsert_source_profile("Reuters", "centre-left", "GB", "wire")
    updated = repo.get_source_profile("Reuters")
    assert updated is not None
    assert updated["lean"] == "centre-left"


def test_get_all_source_profiles_ordered():
    repo = _make_repo()
    profiles = repo.get_all_source_profiles()
    names = [p["source_name"] for p in profiles]
    assert names == sorted(names)


def test_fetch_source_profiles_in_story():
    repo = _make_repo()
    repo.seed_watchlist_if_empty()
    story = repo.create_story(
        headline="Reuters reports climate deal",
        source="rss_news",
        source_name="Reuters",
        first_seen_at="2026-12-29T10:00:00+00:00",
        matched_watchlist_ids=[1],
    )
    # Add an item from Reuters (which has a seed profile)
    repo.db.execute(
        """INSERT INTO items (id, source, source_name, title, url, seen_at,
           matched_watchlist_ids, matched_keywords, story_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        ("item-1", "rss_news", "Reuters", "Climate deal reached", "https://example.com/1",
         "2026-12-29T10:00:00+00:00", "[]", "[]", story.id),
    )
    repo.db.commit()

    stories, _ = repo.list_stories(limit=1)
    assert len(stories) == 1
    profiles = stories[0].source_profiles
    assert len(profiles) == 1
    assert profiles[0]["source_name"] == "Reuters"
    assert profiles[0]["lean"] == "centre"


def test_fetch_source_profiles_no_match_returns_empty():
    repo = _make_repo()
    repo.seed_watchlist_if_empty()
    story = repo.create_story(
        headline="Unknown blog post",
        source="rss_news",
        source_name="Some Unknown Blog",
        first_seen_at="2026-12-29T10:00:00+00:00",
        matched_watchlist_ids=[1],
    )
    repo.db.execute(
        """INSERT INTO items (id, source, source_name, title, url, seen_at,
           matched_watchlist_ids, matched_keywords, story_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        ("item-2", "rss_news", "Some Unknown Blog", "Some post", "https://example.com/2",
         "2026-12-29T10:00:00+00:00", "[]", "[]", story.id),
    )
    repo.db.commit()

    stories, _ = repo.list_stories(limit=1)
    assert stories[0].source_profiles == []
