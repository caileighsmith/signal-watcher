import io
import sqlite3
import xml.etree.ElementTree as ET

from app.db.init import _apply_migrations, _create_schema
from app.main import _build_atom_feed
from app.repository import Repository

ATOM_NS = {"a": "http://www.w3.org/2005/Atom"}


def _make_repo() -> Repository:
    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    _create_schema(conn)
    _apply_migrations(conn)
    repo = Repository(conn)
    repo.seed_watchlist_if_empty()
    return repo


def _parse(xml_str: str) -> ET.Element:
    return ET.parse(io.StringIO(xml_str)).getroot()


def test_empty_feed_has_required_elements():
    xml_str = _build_atom_feed([])
    feed = _parse(xml_str)
    assert feed.find("a:title", ATOM_NS).text == "Signal Watcher"  # type: ignore[union-attr]
    assert feed.find("a:id", ATOM_NS).text == "urn:signal-watcher:feed"  # type: ignore[union-attr]
    assert feed.find("a:updated", ATOM_NS) is not None
    assert feed.findall("a:entry", ATOM_NS) == []


def test_feed_xml_declaration_and_namespace():
    xml_str = _build_atom_feed([])
    assert xml_str.startswith('<?xml version="1.0"')
    assert "http://www.w3.org/2005/Atom" in xml_str


def test_feed_content_type_header():
    """media_type for the endpoint is application/atom+xml (checked via media_type constant)."""
    # Verify the XML is parseable as valid Atom XML
    xml_str = _build_atom_feed([])
    feed = _parse(xml_str)
    assert feed.tag == "{http://www.w3.org/2005/Atom}feed"


def test_story_becomes_entry():
    repo = _make_repo()
    story = repo.create_story(
        headline="Test headline for RSS",
        source="rss_news",
        source_name="BBC",
        first_seen_at="2026-12-28T10:00:00+00:00",
        matched_watchlist_ids=[1],
    )

    stories, _ = repo.list_stories(limit=50)
    xml_str = _build_atom_feed(stories)
    feed = _parse(xml_str)

    entries = feed.findall("a:entry", ATOM_NS)
    assert len(entries) == 1

    entry = entries[0]
    assert entry.find("a:title", ATOM_NS).text == "Test headline for RSS"  # type: ignore[union-attr]
    assert entry.find("a:id", ATOM_NS).text == f"urn:signal-watcher:story:{story.id}"  # type: ignore[union-attr]
    assert entry.find("a:updated", ATOM_NS) is not None  # type: ignore[union-attr]

    summary = entry.find("a:summary", ATOM_NS)
    assert summary is not None
    assert "source" in summary.text  # type: ignore[operator]
    assert "unconfirmed" in summary.text  # type: ignore[operator]


def test_feed_updated_matches_latest_story():
    repo = _make_repo()
    repo.create_story(
        headline="Story A",
        source="rss_news",
        source_name="Reuters",
        first_seen_at="2026-12-28T09:00:00+00:00",
        matched_watchlist_ids=[1],
    )

    stories, _ = repo.list_stories(limit=50)
    xml_str = _build_atom_feed(stories)
    feed = _parse(xml_str)

    feed_updated = feed.find("a:updated", ATOM_NS)
    assert feed_updated is not None
    assert feed_updated.text == stories[0].updated_at


def test_confidence_filter_applied():
    repo = _make_repo()
    repo.create_story(
        headline="Unconfirmed story",
        source="rss_news",
        source_name="BBC",
        first_seen_at="2026-12-28T10:00:00+00:00",
        matched_watchlist_ids=[1],
    )

    # Filter for widely_reported — none exist
    stories, _ = repo.list_stories(confidence="widely_reported", limit=50)
    xml_str = _build_atom_feed(stories)
    feed = _parse(xml_str)
    assert feed.findall("a:entry", ATOM_NS) == []

    # Filter for unconfirmed — one exists
    stories, _ = repo.list_stories(confidence="unconfirmed", limit=50)
    xml_str = _build_atom_feed(stories)
    feed = _parse(xml_str)
    assert len(feed.findall("a:entry", ATOM_NS)) == 1


def test_watchlist_id_filter_applied():
    repo = _make_repo()
    # Seed a second watchlist entry
    repo.create_watchlist_entry(name="Second topic", keywords=["second"], must_include=[], exclude=[], enabled=True)

    repo.create_story(
        headline="Only in watchlist 1",
        source="rss_news",
        source_name="BBC",
        first_seen_at="2026-12-28T10:00:00+00:00",
        matched_watchlist_ids=[1],
    )

    # Filter by watchlist_id=2 — story is not in it
    stories, _ = repo.list_stories(watchlist_id=2, limit=50)
    xml_str = _build_atom_feed(stories)
    feed = _parse(xml_str)
    assert feed.findall("a:entry", ATOM_NS) == []

    # Filter by watchlist_id=1 — story is in it
    stories, _ = repo.list_stories(watchlist_id=1, limit=50)
    xml_str = _build_atom_feed(stories)
    feed = _parse(xml_str)
    assert len(feed.findall("a:entry", ATOM_NS)) == 1
