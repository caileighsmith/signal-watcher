from typing import Any

from pydantic import BaseModel, field_validator

# ── Watchlist ──────────────────────────────────────────────────────────────────

class WatchlistCreate(BaseModel):
    name: str
    keywords: list[str]
    must_include: list[str] = []
    exclude: list[str] = []
    enabled: bool = True
    custom_feeds: list[str] = []
    slack_channel: str = ""

    @field_validator("keywords")
    @classmethod
    def keywords_not_empty(cls, v: list[str]) -> list[str]:
        if not v:
            raise ValueError("keywords must have at least one entry")
        return v


class WatchlistUpdate(BaseModel):
    name: str | None = None
    keywords: list[str] | None = None
    must_include: list[str] | None = None
    exclude: list[str] | None = None
    enabled: bool | None = None
    custom_feeds: list[str] | None = None
    slack_channel: str | None = None


class WatchlistEntry(BaseModel):
    id: int
    name: str
    keywords: list[str]
    must_include: list[str]
    exclude: list[str]
    enabled: bool
    created_at: str
    custom_feeds: list[str] = []
    slack_channel: str = ""


# ── Items ──────────────────────────────────────────────────────────────────────

class RawItem(BaseModel):
    """Unprocessed item from a collector."""
    source: str
    source_name: str
    title: str
    text: str | None = None
    url: str
    author: str | None = None
    published_at: str | None = None


class ItemResponse(BaseModel):
    id: str
    source: str
    source_name: str
    title: str
    text: str | None
    url: str
    author: str | None
    published_at: str | None
    seen_at: str
    latency_seconds: float | None
    matched_watchlist_ids: list[int]
    matched_keywords: list[str] = []
    story_id: int | None


# ── Stories ────────────────────────────────────────────────────────────────────

class StoryResponse(BaseModel):
    id: int
    headline: str
    source_count: int
    confidence: str
    first_seen_at: str
    updated_at: str
    matched_watchlist_ids: list[int]
    classifier_result: dict[str, Any] | None = None
    classifier_source_count: int | None = None
    trust_score: float = 0.0
    entities: list[dict] = []
    is_embargo_release: bool = False
    source_diversity: float = 1.0


class StoryWithItems(StoryResponse):
    items: list[ItemResponse]
    events: list[dict] = []


# ── Source health ──────────────────────────────────────────────────────────────

class SourceHealth(BaseModel):
    source_id: str
    source_name: str
    enabled: bool
    poll_interval: int | None
    last_success_at: str | None
    last_error: str | None
    last_error_at: str | None
    items_total: int
    items_last_hour: int


class SourceUpdate(BaseModel):
    enabled: bool | None = None
    poll_interval: int | None = None
    feeds: list[dict[str, str]] | None = None


# ── Settings ───────────────────────────────────────────────────────────────────

class SourceSettings(BaseModel):
    enabled: bool = True
    poll_interval: int = 300
    feeds: list[dict[str, str]] = []


class AppSettings(BaseModel):
    mode: str = "standard"
    ai_provider: str = "anthropic"
    ai_model: str = "claude-haiku-4-5-20251001"
    ai_daily_call_cap: int = 100
    ai_min_sources: int = 2
    prune_days: int = 14
    contact_email: str = ""
    sources: dict[str, Any] = {}
    slack_webhook_url: str = ""
    webhook_threshold_confidence: str = "widely_reported"
    webhook_threshold_intent: str = "breaking"
    digest_slack_time: str = ""
    digest_slack_channel: str = ""

    @field_validator("mode")
    @classmethod
    def valid_mode(cls, v: str) -> str:
        if v not in ("standard", "ai"):
            raise ValueError("mode must be 'standard' or 'ai'")
        return v

    @field_validator("ai_provider")
    @classmethod
    def valid_provider(cls, v: str) -> str:
        if v not in ("anthropic", "openai", "gemini"):
            raise ValueError("ai_provider must be 'anthropic', 'openai', or 'gemini'")
        return v


# ── Pagination ─────────────────────────────────────────────────────────────────

class StoryListResponse(BaseModel):
    stories: list[StoryResponse]
    total: int
    page: int
    limit: int


# ── Demo ───────────────────────────────────────────────────────────────────────

class DemoInjectRequest(BaseModel):
    items: list[RawItem]


# ── Watchlist generation ───────────────────────────────────────────────────────

class WatchlistGenerateRequest(BaseModel):
    description: str


class WatchlistGenerateResponse(BaseModel):
    name: str
    keywords: list[str]
    must_include: list[str] = []
    exclude: list[str] = []


# ── Silence alert ──────────────────────────────────────────────────────────────

class SilenceAlert(BaseModel):
    watchlist_id: int
    watchlist_name: str
    avg_daily: float


# ── Trend alert ────────────────────────────────────────────────────────────────

class TrendAlert(BaseModel):
    entity_name: str
    entity_type: str
    story_count: int
    story_ids: list[int]


# ── Digest ─────────────────────────────────────────────────────────────────────

class DigestTopicResult(BaseModel):
    topic: str
    summary: str
    story_count: int


class DigestResponse(BaseModel):
    topics: list[DigestTopicResult]
    generated_at: str


# ── Watchlist temperature ───────────────────────────────────────────────────────

class WatchlistTemperature(BaseModel):
    watchlist_id: int
    stories_last_2h: int
    avg_daily_per_2h: float
    ratio: float


# ── Admin ───────────────────────────────────────────────────────────────────────

class AdminAuthRequest(BaseModel):
    password: str


class WebhookUrlBody(BaseModel):
    url: str
