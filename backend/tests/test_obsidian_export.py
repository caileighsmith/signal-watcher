import io
import sqlite3
import zipfile
from datetime import UTC, datetime, timedelta

from app.db.init import _apply_migrations, _create_schema
from app.main import _build_obsidian_vault, _obsidian_slug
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


def _get_stories_with_items(repo: Repository, **kwargs):  # type: ignore[no-untyped-def]
    base, _ = repo.list_stories(**kwargs)
    return [s for story in base if (s := repo.get_story_with_items(story.id)) is not None]


def test_slug_lowercases_and_replaces_spaces():
    assert _obsidian_slug("Hello World Event") == "hello-world-event"


def test_slug_truncates_to_60_chars():
    long = "a " * 40  # 80 chars
    assert len(_obsidian_slug(long)) <= 60


def test_empty_vault_produces_valid_zip():
    zip_bytes = _build_obsidian_vault([], {})
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        assert zf.namelist() == []


def test_story_becomes_md_file():
    repo = _make_repo()
    story = repo.create_story(
        headline="Test Story Obsidian",
        source="rss_news",
        source_name="Reuters",
        first_seen_at="2026-12-28T10:00:00+00:00",
        matched_watchlist_ids=[1],
    )
    stories = _get_stories_with_items(repo)
    zip_bytes = _build_obsidian_vault(stories, {1: "My Topic"})
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        names = zf.namelist()
        assert len(names) == 1
        assert names[0].startswith(f"{story.id}-")
        assert names[0].endswith(".md")


def test_md_file_has_yaml_frontmatter():
    repo = _make_repo()
    repo.create_story(
        headline="Frontmatter Test",
        source="rss_news",
        source_name="AP",
        first_seen_at="2026-12-28T10:00:00+00:00",
        matched_watchlist_ids=[1],
    )
    stories = _get_stories_with_items(repo)
    zip_bytes = _build_obsidian_vault(stories, {1: "Tech News"})
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        content = zf.read(zf.namelist()[0]).decode()
    assert content.startswith("---\n")
    assert "confidence:" in content
    assert "source_count:" in content
    assert "first_seen_at:" in content
    assert "updated_at:" in content
    assert "watchlist_topics:" in content
    assert "  - Tech News" in content
    assert "entities:" in content


def test_md_file_has_headline_and_items():
    repo = _make_repo()
    story = repo.create_story(
        headline="Story With Items",
        source="rss_news",
        source_name="BBC",
        first_seen_at="2026-12-28T10:00:00+00:00",
        matched_watchlist_ids=[1],
    )
    repo.insert_item(
        item_id="item-1",
        source="rss_news",
        source_name="BBC",
        title="Item Title One",
        text=None,
        url="https://example.com/1",
        author=None,
        published_at="2026-12-28T10:00:00+00:00",
        seen_at="2026-12-28T10:01:00+00:00",
        latency_seconds=60.0,
        matched_watchlist_ids=[1],
        matched_keywords=["test"],
        story_id=story.id,
    )
    stories = _get_stories_with_items(repo)
    zip_bytes = _build_obsidian_vault(stories, {1: "World"})
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        content = zf.read(zf.namelist()[0]).decode()
    assert "## Story With Items" in content
    assert "- Item Title One (BBC," in content


def test_hours_filter_excludes_old_stories():
    repo = _make_repo()
    old_time = (datetime.now(UTC) - timedelta(hours=48)).strftime("%Y-%m-%dT%H:%M:%SZ")
    repo.create_story(
        headline="Old story",
        source="rss_news",
        source_name="Reuters",
        first_seen_at=old_time,
        matched_watchlist_ids=[1],
    )
    since = (datetime.now(UTC) - timedelta(hours=24)).strftime("%Y-%m-%dT%H:%M:%SZ")
    stories = _get_stories_with_items(repo, since=since, limit=1000)
    zip_bytes = _build_obsidian_vault(stories, {})
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        assert zf.namelist() == []


def test_watchlist_id_filter():
    repo = _make_repo()
    repo.create_watchlist_entry(name="Second topic", keywords=["second"], must_include=[], exclude=[], enabled=True)
    repo.create_story(
        headline="Only in watchlist 1",
        source="rss_news",
        source_name="BBC",
        first_seen_at="2026-12-28T10:00:00+00:00",
        matched_watchlist_ids=[1],
    )
    # filter by watchlist_id=2 — no stories match
    stories = _get_stories_with_items(repo, watchlist_id=2, limit=1000)
    zip_bytes = _build_obsidian_vault(stories, {2: "Second topic"})
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        assert zf.namelist() == []

    # filter by watchlist_id=1 — one story matches
    stories = _get_stories_with_items(repo, watchlist_id=1, limit=1000)
    zip_bytes = _build_obsidian_vault(stories, {1: "Main topic"})
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        assert len(zf.namelist()) == 1
