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
    tags: list[str] = []
    story_type: str = "news"
    social_count: int = 0
    source_profiles: list[dict] = []
    has_contradiction: bool = False
    contradiction_summary: str | None = None
    has_narrative_shift: bool = False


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
    channels: list[str] | None = None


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
    # Embedding / semantic search
    embedding_provider: str = "none"
    embedding_model: str = "nomic-embed-text"
    ollama_base_url: str = "http://host.docker.internal:11434"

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

    @field_validator("embedding_provider")
    @classmethod
    def valid_embedding_provider(cls, v: str) -> str:
        if v not in ("none", "ollama", "gemini", "openai"):
            raise ValueError("embedding_provider must be 'none', 'ollama', 'gemini', or 'openai'")
        return v


# ── Tags ──────────────────────────────────────────────────────────────────────

class TagRequest(BaseModel):
    tag: str

    @field_validator("tag")
    @classmethod
    def tag_not_empty(cls, v: str) -> str:
        v = v.strip().lower()
        if not v:
            raise ValueError("tag must not be empty")
        if len(v) > 50:
            raise ValueError("tag must be 50 characters or fewer")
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
    id: int | None = None
    topics: list[DigestTopicResult]
    generated_at: str


class DigestListItem(BaseModel):
    id: int
    generated_at: str
    topic_count: int


# ── Watchlist temperature ───────────────────────────────────────────────────────

class WatchlistTemperature(BaseModel):
    watchlist_id: int
    stories_last_2h: int
    avg_daily_per_2h: float
    ratio: float


# ── Entity enrichment ─────────────────────────────────────────────────────────

class EntityEnrichment(BaseModel):
    entity_name: str
    entity_type: str = ""
    wikipedia_title: str = ""
    wikipedia_summary: str = ""
    wikipedia_image: str = ""
    wikipedia_url: str = ""
    ddg_abstract: str = ""
    ddg_image: str = ""
    ai_brief: str = ""
    fetched_at: str = ""
    ai_generated_at: str = ""
    is_stale: bool = False


# ── Search synthesis ───────────────────────────────────────────────────────────

class SearchSynthesisRequest(BaseModel):
    query: str
    story_ids: list[int]


class SearchSynthesisResponse(BaseModel):
    synthesis: str
    story_count: int


# ── Sitrep ─────────────────────────────────────────────────────────────────────

class SitrepRequest(BaseModel):
    days: int = 7
    watchlist_id: int | None = None


class SitrepResponse(BaseModel):
    id: int | None = None
    situation: str
    key_developments: list[str] = []
    key_entities: list[str] = []
    confidence_assessment: str = ""
    gaps: str = ""
    recommended_focus: str = ""
    story_count: int = 0
    generated_at: str
    watchlist_id: int | None = None
    watchlist_name: str = ""


class SitrepListItem(BaseModel):
    id: int
    generated_at: str
    watchlist_id: int | None
    watchlist_name: str
    story_count: int


# ── Admin ───────────────────────────────────────────────────────────────────────

class AdminAuthRequest(BaseModel):
    password: str


class WebhookUrlBody(BaseModel):
    url: str


# ── Chat ────────────────────────────────────────────────────────────────────────

class ChatMessage(BaseModel):
    role: str  # "user" | "assistant"
    content: str


class ChatRequest(BaseModel):
    message: str
    history: list[ChatMessage] = []
    watchlist_id: int | None = None
    top_k: int = 5
    session_id: int | None = None
    memory_session_id: str | None = None

    @field_validator("history")
    @classmethod
    def cap_history(cls, v: list[ChatMessage]) -> list[ChatMessage]:
        return v[-6:]


class ChatSource(BaseModel):
    id: int
    headline: str
    confidence: str
    source_count: int
    updated_at: str


class ChatResponse(BaseModel):
    reply: str
    sources: list[ChatSource]
    retrieval_method: str  # "semantic" | "fts"
    story_count: int
    session_id: int


class ChatTitleUpdate(BaseModel):
    title: str


class ChatSessionSummary(BaseModel):
    id: int
    title: str
    created_at: str
    updated_at: str
    message_count: int = 0


class ChatSessionDetail(BaseModel):
    id: int
    title: str
    created_at: str
    updated_at: str
    messages: list[dict]


class EmbeddingStatusResponse(BaseModel):
    provider: str
    model: str
    vec_available: bool
    ollama_healthy: bool
    ollama_detail: str
    embedded_count: int
    total_stories: int
    coverage_pct: float


# ── Source profiles ────────────────────────────────────────────────────────────

class SourceProfileUpdate(BaseModel):
    lean: str = ""
    country: str = ""
    outlet_type: str = ""
