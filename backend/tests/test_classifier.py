"""
Classifier tests:
1. NoopClassifier is a pure async pass-through.
2. Provider stubs (Anthropic, OpenAI) raise NotImplementedError on complete().
3. GeminiProvider builds the correct request URL (no live network).
4. AIClassifier handles valid JSON, malformed JSON, and provider errors gracefully.
5. get_provider / get_classifier factory functions return the right types.
"""
import json
import sqlite3
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.classifier import (
    AIClassifier,
    AnthropicProvider,
    GeminiProvider,
    NoopClassifier,
    OpenAIProvider,
    get_classifier,
    get_provider,
)
from app.db.init import _create_schema
from app.models import RawItem, StoryResponse, WatchlistEntry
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


def _make_pipeline(repo: Repository) -> tuple[Pipeline, list[tuple[str, object]]]:
    events: list[tuple[str, object]] = []

    async def broadcast(event_type: str, story: object) -> None:
        events.append((event_type, story))

    return Pipeline(repo, broadcast), events


def _dummy_story() -> StoryResponse:
    return StoryResponse(
        id=1,
        headline="Federal Reserve raises interest rates 25 basis points",
        source_count=2,
        confidence="multiple",
        first_seen_at="2026-01-01T00:00:00+00:00",
        updated_at="2026-01-01T00:00:00+00:00",
        matched_watchlist_ids=[1],
    )


def _dummy_entry() -> WatchlistEntry:
    return WatchlistEntry(
        id=1,
        name="Fed Rate Decision",
        keywords=["federal reserve", "interest rate"],
        must_include=[],
        exclude=[],
        enabled=True,
        created_at="2026-01-01T00:00:00+00:00",
    )


# ── NoopClassifier ─────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_noop_returns_relevant_true():
    result = await NoopClassifier().classify(_dummy_story(), _dummy_entry())
    assert result.relevant is True


@pytest.mark.asyncio
async def test_noop_returns_empty_strings():
    result = await NoopClassifier().classify(_dummy_story(), _dummy_entry())
    assert result.intent == ""
    assert result.credibility == ""
    assert result.reason == ""
    assert result.entities == []


# ── Provider stubs ─────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_anthropic_stub_raises():
    provider = AnthropicProvider(api_key="fake", model="claude-haiku-4-5-20251001")
    with pytest.raises(NotImplementedError):
        await provider.complete("hello")


@pytest.mark.asyncio
async def test_openai_stub_raises():
    provider = OpenAIProvider(api_key="fake", model="gpt-4o-mini")
    with pytest.raises(NotImplementedError):
        await provider.complete("hello")


# ── GeminiProvider ─────────────────────────────────────────────────────────────

def test_gemini_provider_builds_correct_url():
    provider = GeminiProvider(api_key="test-key", model="gemini-2.0-flash")
    expected_base = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent"
    assert provider._BASE in expected_base
    assert provider._model == "gemini-2.0-flash"


@pytest.mark.asyncio
async def test_gemini_provider_parses_response():
    fake_response = {
        "candidates": [{"content": {"parts": [{"text": "Sunny and warm."}]}}]
    }
    mock_resp = MagicMock()
    mock_resp.json.return_value = fake_response
    mock_resp.raise_for_status = MagicMock()

    with patch("httpx.AsyncClient") as mock_client_cls:
        mock_client = AsyncMock()
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=False)
        mock_client.post = AsyncMock(return_value=mock_resp)
        mock_client_cls.return_value = mock_client

        provider = GeminiProvider(api_key="test-key", model="gemini-2.0-flash")
        result = await provider.complete("What's the weather in SF?")
        assert result == "Sunny and warm."


# ── AIClassifier ───────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_ai_classifier_parses_valid_json():
    payload = json.dumps({
        "relevant": True,
        "intent": "breaking",
        "credibility": "high",
        "reason": "Direct Fed policy announcement.",
        "entities": [{"name": "Federal Reserve", "type": "org"}, {"name": "Washington", "type": "place"}],
        "key_quote": "We remain committed to restoring price stability.",
        "has_contradiction": False,
        "contradiction_summary": None,
    })
    mock_provider = AsyncMock()
    mock_provider.complete = AsyncMock(return_value=payload)

    result = await AIClassifier(mock_provider).classify(_dummy_story(), _dummy_entry())
    assert result.relevant is True
    assert result.intent == "breaking"
    assert result.credibility == "high"
    assert "Fed" in result.reason
    assert len(result.entities) == 2
    assert result.entities[0] == {"name": "Federal Reserve", "type": "org"}
    assert result.entities[1] == {"name": "Washington", "type": "place"}
    assert result.key_quote == "We remain committed to restoring price stability."
    assert result.has_contradiction is False
    assert result.contradiction_summary is None


@pytest.mark.asyncio
async def test_ai_classifier_parses_contradiction():
    payload = json.dumps({
        "relevant": True,
        "intent": "breaking",
        "credibility": "medium",
        "reason": "Sources disagree on casualty figures.",
        "entities": [],
        "key_quote": None,
        "has_contradiction": True,
        "contradiction_summary": "Reuters reports 12 dead while AP reports 7 dead.",
    })
    mock_provider = AsyncMock()
    mock_provider.complete = AsyncMock(return_value=payload)

    result = await AIClassifier(mock_provider).classify(_dummy_story(), _dummy_entry())
    assert result.has_contradiction is True
    assert result.contradiction_summary == "Reuters reports 12 dead while AP reports 7 dead."


@pytest.mark.asyncio
async def test_ai_classifier_key_quote_null():
    payload = json.dumps({
        "relevant": True,
        "intent": "analysis",
        "credibility": "medium",
        "reason": "Analysis of rate policy.",
        "entities": [],
        "key_quote": None,
        "has_contradiction": False,
        "contradiction_summary": None,
    })
    mock_provider = AsyncMock()
    mock_provider.complete = AsyncMock(return_value=payload)

    result = await AIClassifier(mock_provider).classify(_dummy_story(), _dummy_entry())
    assert result.key_quote is None
    assert result.has_contradiction is False
    assert result.contradiction_summary is None


@pytest.mark.asyncio
async def test_ai_classifier_key_quote_missing_defaults_null():
    payload = json.dumps({
        "relevant": True,
        "intent": "analysis",
        "credibility": "medium",
        "reason": "Analysis of rate policy.",
        "entities": [],
    })
    mock_provider = AsyncMock()
    mock_provider.complete = AsyncMock(return_value=payload)

    result = await AIClassifier(mock_provider).classify(_dummy_story(), _dummy_entry())
    assert result.key_quote is None
    assert result.has_contradiction is False
    assert result.contradiction_summary is None


@pytest.mark.asyncio
async def test_ai_classifier_strips_markdown_fences():
    payload = "```json\n{\"relevant\": false, \"intent\": \"noise\", \"credibility\": \"low\", \"reason\": \"Tangential.\", \"entities\": []}\n```"
    mock_provider = AsyncMock()
    mock_provider.complete = AsyncMock(return_value=payload)

    result = await AIClassifier(mock_provider).classify(_dummy_story(), _dummy_entry())
    assert result.relevant is False
    assert result.intent == "noise"
    assert result.entities == []


@pytest.mark.asyncio
async def test_ai_classifier_falls_back_on_malformed_json():
    mock_provider = AsyncMock()
    mock_provider.complete = AsyncMock(return_value="not json at all")

    result = await AIClassifier(mock_provider).classify(_dummy_story(), _dummy_entry())
    assert result.relevant is True  # safe default


@pytest.mark.asyncio
async def test_ai_classifier_falls_back_on_provider_error():
    mock_provider = AsyncMock()
    mock_provider.complete = AsyncMock(side_effect=Exception("API down"))

    result = await AIClassifier(mock_provider).classify(_dummy_story(), _dummy_entry())
    assert result.relevant is True  # safe default


# ── get_provider factory ───────────────────────────────────────────────────────

def test_get_provider_gemini():
    p = get_provider("gemini", "gemini-2.0-flash", "", "", "my-key")
    assert isinstance(p, GeminiProvider)


def test_get_provider_anthropic():
    p = get_provider("anthropic", "claude-haiku-4-5-20251001", "my-key", "", "")
    assert isinstance(p, AnthropicProvider)


def test_get_provider_openai():
    p = get_provider("openai", "gpt-4o-mini", "", "my-key", "")
    assert isinstance(p, OpenAIProvider)


def test_get_provider_returns_none_if_no_key():
    p = get_provider("gemini", "gemini-2.0-flash", "", "", "")
    assert p is None


def test_get_provider_returns_none_for_unknown_provider():
    p = get_provider("unknown", "some-model", "", "", "")
    assert p is None


# ── get_classifier factory ─────────────────────────────────────────────────────

def test_get_classifier_standard_returns_noop():
    c = get_classifier("standard", None)
    assert isinstance(c, NoopClassifier)


def test_get_classifier_ai_with_provider_returns_ai_classifier():
    provider = GeminiProvider(api_key="key", model="gemini-2.0-flash")
    c = get_classifier("ai", provider)
    assert isinstance(c, AIClassifier)


def test_get_classifier_ai_without_provider_returns_noop():
    c = get_classifier("ai", None)
    assert isinstance(c, NoopClassifier)


# ── Pipeline integration ───────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_pipeline_ingestion_standard_mode_no_classification():
    repo = _make_repo()
    pipeline, events = _make_pipeline(repo)

    await pipeline.ingest(RawItem(
        source="rss_news",
        source_name="BBC",
        title="Federal Reserve raises interest rates by 25 basis points",
        url="https://example.com/classifier-test",
        published_at="2026-12-17T10:00:00+00:00",
    ))

    assert repo.db.execute("SELECT COUNT(*) FROM items").fetchone()[0] == 1
    assert events[0][0] == "story_created"
    story = events[0][1]
    assert story.classifier_result is None  # standard mode, no provider


@pytest.mark.asyncio
async def test_pipeline_ai_mode_classifies_at_min_sources():
    """With provider wired and mode=ai, story gets classified once source_count >= ai_min_sources."""
    repo = _make_repo()

    # Set mode=ai and ai_min_sources=2
    settings = repo.get_settings()
    settings.mode = "ai"
    settings.ai_min_sources = 2
    repo.save_settings(settings)

    mock_provider = AsyncMock()
    mock_provider.complete = AsyncMock(return_value=json.dumps({
        "relevant": True, "intent": "analysis", "credibility": "high",
        "reason": "Direct Fed rate announcement.", "entities": [], "key_quote": None,
        "has_contradiction": False, "contradiction_summary": None,
    }))

    events: list[tuple[str, object]] = []

    async def broadcast(event_type: str, story: object) -> None:
        events.append((event_type, story))

    pipeline = Pipeline(repo, broadcast, provider=mock_provider)

    base_title = "Federal Reserve raises interest rates by 25 basis points"

    # First item — source_count=1, below min_sources=2, no classification yet
    await pipeline.ingest(RawItem(
        source="rss_news",
        source_name="BBC",
        title=base_title,
        url="https://example.com/ai-pipeline-1",
        published_at="2026-12-17T10:00:00+00:00",
    ))
    assert events[0][1].classifier_result is None  # type: ignore[union-attr]

    # Second item — same title (Jaccard=1.0 → clusters), different source/URL
    await pipeline.ingest(RawItem(
        source="google_news",
        source_name="Reuters",
        title=base_title,
        url="https://example.com/ai-pipeline-2",
        published_at="2026-12-17T10:01:00+00:00",
    ))
    story2 = events[1][1]
    assert story2.classifier_result is not None  # type: ignore[union-attr]
    assert story2.classifier_result["intent"] == "analysis"  # type: ignore[index]
    assert story2.classifier_result["credibility"] == "high"  # type: ignore[index]


@pytest.mark.asyncio
async def test_reclassification_on_source_count_growth():
    """Story classified at source_count=2 gets re-classified when source_count reaches 4."""
    repo = _make_repo()

    settings = repo.get_settings()
    settings.mode = "ai"
    settings.ai_min_sources = 2
    repo.save_settings(settings)

    call_count = 0

    async def _mock_complete(prompt: str) -> str:
        nonlocal call_count
        call_count += 1
        return json.dumps({
            "relevant": True, "intent": "breaking", "credibility": "high",
            "reason": f"Classification call #{call_count}.", "entities": [], "key_quote": None,
            "has_contradiction": False, "contradiction_summary": None,
        })

    mock_provider = AsyncMock()
    mock_provider.complete = AsyncMock(side_effect=_mock_complete)

    events: list[tuple[str, object]] = []

    async def broadcast(event_type: str, story: object) -> None:
        events.append((event_type, story))

    pipeline = Pipeline(repo, broadcast, provider=mock_provider)

    base_title = "Federal Reserve raises interest rates by 25 basis points"
    sources = [
        ("rss_news", "BBC"),
        ("google_news", "Reuters"),
        ("hacker_news", "HackerNews"),
        ("bluesky", "BlueskyUser"),
    ]
    for i, (source, source_name) in enumerate(sources):
        await pipeline.ingest(RawItem(
            source=source,
            source_name=source_name,
            title=base_title,
            url=f"https://example.com/reclass-growth-{i}",
            published_at="2026-12-17T10:00:00+00:00",
        ))

    # First classification fires at source_count=2; re-classification fires at source_count=4
    assert call_count == 2
