"""
AI classification layer.

Architecture: each LLM provider implements the LLMProvider protocol (one async
method: complete(prompt) -> str). The AIClassifier wraps any provider and applies
the Signal Watcher classification prompt. Adding a new provider = one new class.

Opt-in: Pipeline only classifies when settings.mode == "ai" and a provider is configured.
Results are stored in stories.classifier_cache (JSON) and broadcast via SSE.
"""
from __future__ import annotations

import json
import logging
from typing import Any, Protocol, runtime_checkable

import httpx

from .models import StoryResponse, WatchlistEntry

log = logging.getLogger(__name__)


# ── Output schema ──────────────────────────────────────────────────────────────

class ClassifyResultDict:
    def __init__(self, relevant: bool, intent: str, credibility: str, reason: str, entities: list[dict] | None = None, key_quote: str | None = None, has_contradiction: bool = False, contradiction_summary: str | None = None) -> None:
        self.relevant = relevant
        self.intent = intent
        self.credibility = credibility
        self.reason = reason
        self.entities: list[dict] = entities or []
        self.key_quote = key_quote
        self.has_contradiction = has_contradiction
        self.contradiction_summary = contradiction_summary

    def to_dict(self) -> dict[str, Any]:
        return {
            "relevant": self.relevant,
            "intent": self.intent,
            "credibility": self.credibility,
            "reason": self.reason,
            "entities": self.entities,
            "key_quote": self.key_quote,
            "has_contradiction": self.has_contradiction,
            "contradiction_summary": self.contradiction_summary,
        }


# ── Provider protocol ──────────────────────────────────────────────────────────

@runtime_checkable
class LLMProvider(Protocol):
    async def complete(self, prompt: str) -> str: ...


# ── Gemini (implemented) ───────────────────────────────────────────────────────

class GeminiProvider:
    _BASE = "https://generativelanguage.googleapis.com/v1beta/models"

    def __init__(self, api_key: str, model: str = "gemini-2.0-flash") -> None:
        self._api_key = api_key
        self._model = model

    async def complete(self, prompt: str) -> str:
        url = f"{self._BASE}/{self._model}:generateContent"
        payload = {"contents": [{"parts": [{"text": prompt}]}]}
        async with httpx.AsyncClient(timeout=30.0) as client:
            response = await client.post(url, json=payload, params={"key": self._api_key})
            response.raise_for_status()
            data = response.json()
            return data["candidates"][0]["content"]["parts"][0]["text"]


# ── Anthropic (stub) ───────────────────────────────────────────────────────────

class AnthropicProvider:
    """Install the `anthropic` package and implement complete() to activate."""

    def __init__(self, api_key: str, model: str = "claude-haiku-4-5-20251001") -> None:
        self._api_key = api_key
        self._model = model

    async def complete(self, prompt: str) -> str:
        raise NotImplementedError(
            "AnthropicProvider: add `anthropic` to pyproject.toml and implement."
        )


# ── OpenAI (stub) ──────────────────────────────────────────────────────────────

class OpenAIProvider:
    """Install the `openai` package and implement complete() to activate."""

    def __init__(self, api_key: str, model: str = "gpt-4o-mini") -> None:
        self._api_key = api_key
        self._model = model

    async def complete(self, prompt: str) -> str:
        raise NotImplementedError(
            "OpenAIProvider: add `openai` to pyproject.toml and implement."
        )


# ── Classifiers ────────────────────────────────────────────────────────────────

CLASSIFY_PROMPT = """\
You are a news relevance classifier for a prediction market research tool.

Watchlist topic: {topic}
Keywords: {keywords}

Story headline: {headline}
Story sources: {source_count} source(s)
Story body (excerpt): {body}
{known_entities_section}
Classify this story and respond with ONLY valid JSON in this exact shape:
{{
  "relevant": true or false,
  "intent": "breaking" | "analysis" | "rumor" | "noise",
  "credibility": "high" | "medium" | "low",
  "reason": "one sentence explanation",
  "entities": [{{"name": "entity name", "type": "person|org|place"}}],
  "key_quote": "the single most newsworthy direct quote from the body, or null if none",
  "has_contradiction": true or false,
  "contradiction_summary": "one sentence describing the conflicting claims, or null if none"
}}

Rules:
- relevant=true only if the story directly affects the watchlist topic
- intent=noise if only tangentially related
- credibility=high requires multiple independent non-social sources
- entities: extract named people, organisations, and places mentioned; use type "person", "org", or "place"; always use the full official name and expand all acronyms and abbreviations (e.g. "Donald Trump" not "Trump"; "Turning Point USA" not "TPUSA"; "World Health Organization" not "WHO"; "Federal Bureau of Investigation" not "FBI"; "United Kingdom" not "UK"); if an entity matches or is an alias of one in the Known Entities list above, use that exact name; if the full expansion of an unknown acronym is unclear, keep it as-is
- key_quote: a verbatim direct quote from the body excerpt (not a paraphrase); null if no direct quote is present
- has_contradiction: true if different sources in this story make directly conflicting factual claims (e.g. different casualty counts, contradictory attributions, opposite outcomes); false otherwise
- contradiction_summary: if has_contradiction=true, one sentence summarising the specific conflict; null if has_contradiction=false
- Never include anything outside the JSON object
"""


class NoopClassifier:
    """Standard-mode pass-through. Every matched story is considered relevant."""

    async def classify(self, story: StoryResponse, entry: WatchlistEntry, body: str | None = None, known_entities: list[dict] | None = None) -> ClassifyResultDict:
        return ClassifyResultDict(relevant=True, intent="", credibility="", reason="", entities=[])


class AIClassifier:
    def __init__(self, provider: LLMProvider) -> None:
        self._provider = provider

    async def classify(
        self,
        story: StoryResponse,
        entry: WatchlistEntry,
        body: str | None = None,
        known_entities: list[dict] | None = None,
    ) -> ClassifyResultDict:
        words = body.split() if body else []
        body_excerpt = " ".join(words[:500]) if words else "not available"
        if known_entities:
            lines = "\n".join(f'  - {e["name"]} ({e["type"]})' for e in known_entities)
            known_entities_section = f"Known entities for this topic (use these exact names where applicable):\n{lines}\n"
        else:
            known_entities_section = ""
        prompt = CLASSIFY_PROMPT.format(
            topic=entry.name,
            keywords=", ".join(entry.keywords[:5]),
            headline=story.headline,
            source_count=story.source_count,
            body=body_excerpt,
            known_entities_section=known_entities_section,
        )
        try:
            raw = await self._provider.complete(prompt)
            # Strip markdown code fences if the model wrapped the JSON
            raw = raw.strip().removeprefix("```json").removeprefix("```").removesuffix("```").strip()
            data = json.loads(raw)
            raw_entities = data.get("entities", [])
            entities = [e for e in raw_entities if isinstance(e, dict)]
            raw_quote = data.get("key_quote")
            key_quote = str(raw_quote) if raw_quote is not None and str(raw_quote).strip() else None
            raw_contradiction_summary = data.get("contradiction_summary")
            contradiction_summary = str(raw_contradiction_summary) if raw_contradiction_summary is not None and str(raw_contradiction_summary).strip() else None
            return ClassifyResultDict(
                relevant=bool(data.get("relevant", True)),
                intent=str(data.get("intent", "")),
                credibility=str(data.get("credibility", "")),
                reason=str(data.get("reason", "")),
                entities=entities,
                key_quote=key_quote,
                has_contradiction=bool(data.get("has_contradiction", False)),
                contradiction_summary=contradiction_summary,
            )
        except Exception as exc:
            log.warning("classify error: %s", exc)
            return ClassifyResultDict(relevant=True, intent="", credibility="", reason="", entities=[])


# ── Factory ────────────────────────────────────────────────────────────────────

def get_provider(
    ai_provider: str,
    ai_model: str,
    anthropic_api_key: str,
    openai_api_key: str,
    gemini_api_key: str,
) -> LLMProvider | None:
    if ai_provider == "gemini" and gemini_api_key:
        return GeminiProvider(api_key=gemini_api_key, model=ai_model)
    if ai_provider == "anthropic" and anthropic_api_key:
        return AnthropicProvider(api_key=anthropic_api_key, model=ai_model)
    if ai_provider == "openai" and openai_api_key:
        return OpenAIProvider(api_key=openai_api_key, model=ai_model)
    return None


def get_classifier(mode: str, provider: LLMProvider | None) -> NoopClassifier | AIClassifier:
    if mode == "ai" and provider is not None:
        return AIClassifier(provider)
    return NoopClassifier()


# ── Watchlist generation ───────────────────────────────────────────────────────

GENERATE_PROMPT = """\
You are a news monitoring assistant. Given a topic description, generate a keyword set for a news watchlist.

Topic description: {description}

Respond with ONLY valid JSON in this exact shape:
{{
  "name": "short topic label (3-5 words)",
  "keywords": ["keyword1", "keyword2", ...],
  "must_include": [],
  "exclude": []
}}

Rules:
- keywords: 5-10 terms covering the topic broadly (single words or short phrases)
- must_include: 0-3 terms that MUST appear in every matching story (use sparingly)
- exclude: 0-3 terms to filter out noise
- name: a concise label for this watchlist entry
- Never include anything outside the JSON object
"""


def parse_generate_response(raw: str) -> dict[str, Any]:
    """Parse AI-generated watchlist keyword response into name/keywords/must_include/exclude."""
    raw = raw.strip().removeprefix("```json").removeprefix("```").removesuffix("```").strip()
    data = json.loads(raw)
    return {
        "name": str(data.get("name", "")),
        "keywords": [str(k) for k in data.get("keywords", [])],
        "must_include": [str(k) for k in data.get("must_include", [])],
        "exclude": [str(k) for k in data.get("exclude", [])],
    }


# ── Digest ─────────────────────────────────────────────────────────────────────

DIGEST_PROMPT = """\
You are a news monitoring assistant. Summarize the following top stories for the topic "{topic}".

Stories (highest source count first):
{stories}

Write a concise 2-3 sentence summary covering the main developments for this topic in the last 24 hours.
Focus on the facts. Be direct and informative.

Respond with ONLY valid JSON in this exact shape:
{{
  "summary": "2-3 sentence summary here"
}}

Never include anything outside the JSON object.
"""


def parse_digest_response(raw: str) -> str:
    """Parse AI-generated digest summary from JSON response."""
    raw = raw.strip().removeprefix("```json").removeprefix("```").removesuffix("```").strip()
    data = json.loads(raw)
    return str(data.get("summary", ""))


# ── Sitrep ─────────────────────────────────────────────────────────────────────

SITREP_PROMPT = """\
You are an OSINT analyst. Generate a structured situation report (sitrep) based on the following \
intelligence collected over the last {days} days{topic_clause}.

STORIES ({story_count} total, top {shown} shown by source count):
{stories}

TOP ENTITIES MENTIONED:
{entities}

Produce a concise sitrep. Respond with ONLY valid JSON in this exact shape:
{{
  "situation": "2-4 sentence overview of the current situation",
  "key_developments": ["brief point 1", "brief point 2", "brief point 3"],
  "key_entities": ["entity1", "entity2"],
  "confidence_assessment": "1 sentence assessing reliability and coverage of sources",
  "gaps": "1 sentence on what is unknown or unverified",
  "recommended_focus": "1 sentence on what to monitor next"
}}

Be factual and concise. Do not speculate beyond the evidence.
Never include anything outside the JSON object.
"""


def parse_sitrep_response(raw: str) -> dict:
    raw = raw.strip().removeprefix("```json").removeprefix("```").removesuffix("```").strip()
    return dict(json.loads(raw))


# ── Entity enrichment brief ────────────────────────────────────────────────────

ENTITY_BRIEF_PROMPT = """\
You are an OSINT analyst. Write a concise intelligence brief for the entity "{name}".

BACKGROUND — Wikipedia:
{wiki_summary}

BACKGROUND — DuckDuckGo:
{ddg_abstract}

INTERNAL INTELLIGENCE — last {days} days ({story_count} stories):
{story_lines}

Write a brief that:
1. Opens with who/what this entity is (1 sentence)
2. Summarises the most significant recent developments from the internal intel (1-3 sentences)
3. Notes any tensions, patterns or watch-points from the data (1 sentence)

If internal intelligence is sparse, focus on the background context and note the gap.

Respond with ONLY valid JSON in this exact shape:
{{
  "brief": "3-5 sentences here",
  "entity_type_inferred": "person | org | place | other"
}}
Never include anything outside the JSON object.
"""


def parse_entity_brief_response(raw: str) -> dict:
    raw = raw.strip().removeprefix("```json").removeprefix("```").removesuffix("```").strip()
    return dict(json.loads(raw))


# ── Search synthesis ───────────────────────────────────────────────────────────

SEARCH_SYNTHESIS_PROMPT = """\
You are an OSINT analyst. The user searched for "{query}" in an intelligence database and found \
{story_count} matching stories.

TOP MATCHING STORIES:
{stories}

Write a 2-3 sentence synthesis of what the collected intelligence says about "{query}".
Be factual. Only reference what is in the stories above. Do not speculate.

Respond with ONLY valid JSON in this exact shape:
{{
  "synthesis": "2-3 sentence synthesis here"
}}
Never include anything outside the JSON object.
"""


def parse_search_synthesis(raw: str) -> str:
    raw = raw.strip().removeprefix("```json").removeprefix("```").removesuffix("```").strip()
    return str(json.loads(raw).get("synthesis", ""))


# ── Intelligence chat ──────────────────────────────────────────────────────────

CHAT_PROMPT = """\
You are the assistant for Signal Watcher, a personal news and OSINT monitoring app. \
You help users make sense of what's in their feed — geopolitical events, tech news, security, whatever they're tracking.

You have access to stories pulled from RSS feeds, Hacker News, Bluesky, and other sources. \
Match your tone and style to how the user is asking — casual question gets a conversational answer, \
analytical question gets a structured one. Never default to stiff report language.

Cite story IDs inline (e.g. #1234) when you're drawing on a specific story. \
If the retrieved stories don't actually address the question, say so plainly and briefly — don't pad it out. \
Never speculate beyond what the stories say. Plain text only, no markdown, no bullet points unless the user asks for a list.

STORIES IN DATABASE ({story_count} retrieved, ranked by relevance):
{context}
{memory_section}{history_section}
USER: {question}
ASSISTANT:"""


def build_chat_context(stories: list[dict[str, Any]]) -> str:
    lines = []
    for s in stories:
        entities_str = ", ".join(e["name"] for e in s.get("entities", [])[:5]) if s.get("entities") else ""
        line = f"[Story #{s['id']} | {s['confidence']} | {s['source_count']} sources | {s['updated_at'][:10]}]\n{s['headline']}"
        if entities_str:
            line += f"\nEntities: {entities_str}"
        lines.append(line)
    return "\n---\n".join(lines) if lines else "No relevant stories retrieved."


def build_history_section(history: list[dict[str, str]]) -> str:
    if not history:
        return ""
    lines = []
    for msg in history[-6:]:  # keep last 3 turns
        role = "USER" if msg.get("role") == "user" else "ASSISTANT"
        lines.append(f"{role}: {msg.get('content', '')}")
    return "\nCONVERSATION HISTORY:\n" + "\n".join(lines) + "\n"


def build_memory_section(memory_pairs: list[dict[str, str]]) -> str:
    if not memory_pairs:
        return ""
    lines = ["MEMORY (relevant exchanges from previous sessions):"]
    for pair in memory_pairs:
        lines.append(f"Q: {pair['q']}")
        lines.append(f"A: {pair['a']}")
        lines.append("---")
    return "\n".join(lines) + "\n"
