import sqlite3

from app.db.init import _apply_migrations, _create_schema
from app.main import _build_story_card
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


def test_card_returns_required_fields():
    repo = _make_repo()
    story = repo.create_story(
        headline="Card Test Story",
        source="rss_news",
        source_name="BBC",
        first_seen_at="2026-12-29T10:00:00+00:00",
        matched_watchlist_ids=[1],
    )
    watchlist_map = {e.id: e.name for e in repo.get_watchlist()}
    card = _build_story_card(story, ["BBC"], watchlist_map)

    assert card["id"] == story.id
    assert card["headline"] == "Card Test Story"
    assert card["confidence"] == story.confidence
    assert card["first_seen_at"] == story.first_seen_at
    assert card["updated_at"] == story.updated_at
    assert card["source_count"] == story.source_count
    assert "sources" in card
    assert "entities" in card
    assert "watchlist_topics" in card
    assert "brief" in card


def test_card_sources_come_from_items():
    repo = _make_repo()
    story = repo.create_story(
        headline="Multi-source story",
        source="rss_news",
        source_name="BBC",
        first_seen_at="2026-12-29T10:00:00+00:00",
        matched_watchlist_ids=[1],
    )
    repo.insert_item(
        item_id="item-1",
        source="rss_news",
        source_name="BBC",
        title="Item one",
        text=None,
        url="https://bbc.com/1",
        author=None,
        published_at=None,
        seen_at="2026-12-29T10:01:00+00:00",
        latency_seconds=60.0,
        matched_watchlist_ids=[1],
        matched_keywords=["test"],
        story_id=story.id,
    )
    repo.insert_item(
        item_id="item-2",
        source="rss_news",
        source_name="Reuters",
        title="Item two",
        text=None,
        url="https://reuters.com/1",
        author=None,
        published_at=None,
        seen_at="2026-12-29T10:02:00+00:00",
        latency_seconds=120.0,
        matched_watchlist_ids=[1],
        matched_keywords=["test"],
        story_id=story.id,
    )

    source_rows = repo.db.execute(
        "SELECT DISTINCT source_name FROM items WHERE story_id = ? ORDER BY source_name",
        (story.id,),
    ).fetchall()
    sources = [r["source_name"] for r in source_rows]
    card = _build_story_card(story, sources, {1: "Main"})

    assert sorted(card["sources"]) == ["BBC", "Reuters"]


def test_card_watchlist_topics_from_matched_ids():
    repo = _make_repo()
    # Seeded watchlist has entries at IDs 1 and 2; use both
    entries = repo.get_watchlist()
    wl_ids = [e.id for e in entries[:2]]
    wl_names = {e.id: e.name for e in entries[:2]}
    story = repo.create_story(
        headline="Dual watchlist story",
        source="rss_news",
        source_name="AP",
        first_seen_at="2026-12-29T10:00:00+00:00",
        matched_watchlist_ids=wl_ids,
    )
    watchlist_map = {e.id: e.name for e in repo.get_watchlist()}
    card = _build_story_card(story, [], watchlist_map)

    assert len(card["watchlist_topics"]) == 2
    for name in wl_names.values():
        assert name in card["watchlist_topics"]


def test_card_brief_is_null_without_classifier_result():
    repo = _make_repo()
    story = repo.create_story(
        headline="No classifier story",
        source="rss_news",
        source_name="AP",
        first_seen_at="2026-12-29T10:00:00+00:00",
        matched_watchlist_ids=[1],
    )
    card = _build_story_card(story, [], {})
    assert card["brief"] is None


def test_card_brief_from_classifier_result_summary():
    repo = _make_repo()
    story = repo.create_story(
        headline="Classified story",
        source="rss_news",
        source_name="BBC",
        first_seen_at="2026-12-29T10:00:00+00:00",
        matched_watchlist_ids=[1],
    )
    repo.db.execute(
        "UPDATE stories SET classifier_cache = ? WHERE id = ?",
        ('{"relevant": true, "intent": "breaking", "credibility": "high", "reason": "major", '
         '"key_quote": null, "entities": [], "has_contradiction": false, "contradiction_summary": null, '
         '"summary": "A key development occurred."}',
         story.id),
    )
    repo.db.commit()

    refreshed = repo.get_story(story.id)
    assert refreshed is not None
    card = _build_story_card(refreshed, [], {})
    assert card["brief"] == "A key development occurred."


def test_card_entities_shape():
    repo = _make_repo()
    story = repo.create_story(
        headline="Entity story",
        source="rss_news",
        source_name="BBC",
        first_seen_at="2026-12-29T10:00:00+00:00",
        matched_watchlist_ids=[1],
    )
    repo.db.execute(
        "INSERT INTO story_entities (story_id, name, type) VALUES (?, ?, ?)",
        (story.id, "John Doe", "person"),
    )
    repo.db.commit()

    refreshed = repo.get_story(story.id)
    assert refreshed is not None
    card = _build_story_card(refreshed, [], {})
    assert any(e["name"] == "John Doe" and e["type"] == "person" for e in card["entities"])


def test_card_404_for_missing_story():
    repo = _make_repo()
    result = repo.get_story(99999)
    assert result is None
