export interface WatchlistEntry {
  id: number;
  name: string;
  keywords: string[];
  must_include: string[];
  exclude: string[];
  enabled: boolean;
  created_at: string;
  custom_feeds: string[];
  slack_channel: string;
}

export interface WatchlistCreate {
  name: string;
  keywords: string[];
  must_include?: string[];
  exclude?: string[];
  enabled?: boolean;
  custom_feeds?: string[];
  slack_channel?: string;
}

export interface ItemResponse {
  id: string;
  source: string;
  source_name: string;
  title: string;
  text: string | null;
  url: string;
  author: string | null;
  published_at: string | null;
  seen_at: string;
  latency_seconds: number | null;
  matched_watchlist_ids: number[];
  matched_keywords: string[];
  story_id: number | null;
}

export interface ClassifierResult {
  relevant: boolean;
  intent: "breaking" | "analysis" | "rumor" | "noise" | "";
  credibility: "high" | "medium" | "low" | "";
  reason: string;
  key_quote: string | null;
}

export interface StoryEntity {
  name: string;
  type: "person" | "org" | "place";
}

export interface SourceProfile {
  source_name: string;
  lean: string;
  country: string;
  outlet_type: string;
}

export interface StoryResponse {
  id: number;
  headline: string;
  source_count: number;
  confidence: "unconfirmed" | "multiple" | "widely_reported";
  story_type: "news" | "social";
  social_count: number;
  first_seen_at: string;
  updated_at: string;
  matched_watchlist_ids: number[];
  classifier_result: ClassifierResult | null;
  trust_score: number;
  entities: StoryEntity[];
  is_embargo_release: boolean;
  source_diversity: number;
  tags: string[];
  source_profiles: SourceProfile[];
  has_contradiction: boolean;
  contradiction_summary: string | null;
  has_narrative_shift: boolean;
}

export interface StoryEvent {
  event_type: string;
  detail: string | null;
  occurred_at: string;
}

export interface StoryWithItems extends StoryResponse {
  items: ItemResponse[];
  events: StoryEvent[];
}

export interface StoryListResponse {
  stories: StoryResponse[];
  total: number;
  page: number;
  limit: number;
}

export interface SourceHealth {
  source_id: string;
  source_name: string;
  enabled: boolean;
  poll_interval: number | null;
  last_success_at: string | null;
  last_error: string | null;
  last_error_at: string | null;
  items_total: number;
  items_last_hour: number;
}

export interface AppSettings {
  mode: string;
  ai_provider: string;
  ai_model: string;
  ai_daily_call_cap: number;
  ai_min_sources: number;
  prune_days: number;
  contact_email: string;
  sources: Record<string, unknown>;
  webhook_threshold_confidence: string;
  webhook_threshold_intent: string;
  digest_slack_time: string;
  digest_slack_channel: string;
}

export interface WatchlistGenerateResponse {
  name: string;
  keywords: string[];
  must_include: string[];
  exclude: string[];
}

export interface DigestTopicResult {
  topic: string;
  summary: string;
  story_count: number;
}

export interface DigestResponse {
  id?: number;
  topics: DigestTopicResult[];
  generated_at: string;
}

export interface DigestListItem {
  id: number;
  generated_at: string;
  topic_count: number;
}

export interface SitrepResponse {
  id?: number;
  situation: string;
  key_developments: string[];
  key_entities: string[];
  confidence_assessment: string;
  gaps: string;
  recommended_focus: string;
  story_count: number;
  generated_at: string;
  watchlist_id?: number | null;
  watchlist_name?: string;
}

export interface SitrepListItem {
  id: number;
  generated_at: string;
  watchlist_id: number | null;
  watchlist_name: string;
  story_count: number;
}

export interface WatchlistTemperature {
  watchlist_id: number;
  stories_last_2h: number;
  avg_daily_per_2h: number;
  ratio: number;
}

export interface EntityEnrichment {
  entity_name: string;
  entity_type: string;
  wikipedia_title: string;
  wikipedia_summary: string;
  wikipedia_image: string;
  wikipedia_url: string;
  ddg_abstract: string;
  ddg_image: string;
  ai_brief: string;
  fetched_at: string;
  ai_generated_at: string;
  is_stale: boolean;
}

export interface SearchSynthesisResponse {
  synthesis: string;
  story_count: number;
}

export interface WatchlistStats {
  keyword_counts: Record<string, number>;
  total_stories_7d: number;
  total_items_7d: number;
}

export interface StoryCardData {
  id: number;
  headline: string;
  confidence: string;
  first_seen_at: string;
  updated_at: string;
  source_count: number;
  sources: string[];
  entities: { name: string; type: string }[];
  watchlist_topics: string[];
  brief: string | null;
}
