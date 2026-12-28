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


def test_get_place_coords_known():
    repo = _make_repo()
    result = repo.get_place_coords("London")
    assert result is not None
    lat, lng = result
    assert abs(lat - 51.5074) < 0.01
    assert abs(lng - (-0.1278)) < 0.01


def test_get_place_coords_case_insensitive():
    repo = _make_repo()
    assert repo.get_place_coords("london") is not None
    assert repo.get_place_coords("LONDON") is not None


def test_get_place_coords_unknown():
    repo = _make_repo()
    assert repo.get_place_coords("Atlantis") is None


def test_get_story_map_empty():
    repo = _make_repo()
    assert repo.get_story_map() == []


def test_get_story_map_with_place_entity():
    repo = _make_repo()
    repo.seed_watchlist_if_empty()

    story = repo.create_story(
        headline="London summit on climate policy",
        source="rss_news",
        source_name="BBC",
        first_seen_at="2026-12-28T10:00:00+00:00",
        matched_watchlist_ids=[1],
    )

    # Insert a place entity
    repo.db.execute(
        "INSERT INTO story_entities (story_id, name, type) VALUES (?, ?, ?)",
        (story.id, "London", "place"),
    )
    repo.db.commit()

    results = repo.get_story_map()
    assert len(results) == 1
    r = results[0]
    assert r["story_id"] == story.id
    assert r["headline"] == "London summit on climate policy"
    assert r["confidence"] == "unconfirmed"
    assert r["place_name"] == "London"
    assert abs(r["lat"] - 51.5074) < 0.01


def test_get_story_map_excludes_non_place_entities():
    repo = _make_repo()
    repo.seed_watchlist_if_empty()

    story = repo.create_story(
        headline="Person at Unknown Place",
        source="rss_news",
        source_name="BBC",
        first_seen_at="2026-12-28T10:00:00+00:00",
        matched_watchlist_ids=[1],
    )
    # Only a person entity — no place
    repo.db.execute(
        "INSERT INTO story_entities (story_id, name, type) VALUES (?, ?, ?)",
        (story.id, "John Smith", "person"),
    )
    repo.db.commit()

    assert repo.get_story_map() == []


def test_get_story_map_excludes_unknown_places():
    repo = _make_repo()
    repo.seed_watchlist_if_empty()

    story = repo.create_story(
        headline="Story from an unknown location",
        source="rss_news",
        source_name="BBC",
        first_seen_at="2026-12-28T10:00:00+00:00",
        matched_watchlist_ids=[1],
    )
    repo.db.execute(
        "INSERT INTO story_entities (story_id, name, type) VALUES (?, ?, ?)",
        (story.id, "Atlantis", "place"),
    )
    repo.db.commit()

    assert repo.get_story_map() == []
