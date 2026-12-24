"""Embedding provider abstraction for semantic search.

Supported providers:
  - ollama  : local Ollama server (default, recommended)
  - gemini  : Google Gemini text-embedding-004
  - openai  : OpenAI text-embedding-3-small / 3-large
  - none    : disabled (falls back to FTS search in chat)
"""
from __future__ import annotations

import logging
from typing import Protocol, runtime_checkable

import httpx

log = logging.getLogger(__name__)

# Known embedding dimensions by model name
MODEL_DIMS: dict[str, int] = {
    # Ollama
    "nomic-embed-text": 768,
    "mxbai-embed-large": 1024,
    "all-minilm": 384,
    "snowflake-arctic-embed": 1024,
    # Gemini
    "text-embedding-004": 768,
    # OpenAI
    "text-embedding-3-small": 1536,
    "text-embedding-3-large": 3072,
    "text-embedding-ada-002": 1536,
}


@runtime_checkable
class EmbeddingProvider(Protocol):
    async def embed(self, text: str) -> list[float]: ...

    @property
    def model_name(self) -> str: ...

    @property
    def dimensions(self) -> int: ...


class OllamaEmbedProvider:
    def __init__(self, base_url: str = "http://localhost:11434", model: str = "nomic-embed-text") -> None:
        self._base_url = base_url.rstrip("/")
        self._model = model

    @property
    def model_name(self) -> str:
        return self._model

    @property
    def dimensions(self) -> int:
        return MODEL_DIMS.get(self._model, 768)

    async def embed(self, text: str) -> list[float]:
        async with httpx.AsyncClient(timeout=30.0) as client:
            r = await client.post(
                f"{self._base_url}/api/embeddings",
                json={"model": self._model, "prompt": text},
            )
            r.raise_for_status()
            return r.json()["embedding"]  # type: ignore[no-any-return]

    async def health_check(self) -> tuple[bool, str]:
        """Returns (healthy, detail_message)."""
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                r = await client.get(f"{self._base_url}/api/version")
                if r.status_code != 200:
                    return False, f"Ollama returned HTTP {r.status_code}"
                version = r.json().get("version", "unknown")
                return True, f"Ollama {version} running"
        except httpx.ConnectError:
            return False, f"Ollama is not running at {self._base_url} — start it with: ollama serve"
        except Exception as exc:
            return False, str(exc)


class GeminiEmbedProvider:
    _BASE = "https://generativelanguage.googleapis.com/v1beta/models"

    def __init__(self, api_key: str, model: str = "text-embedding-004") -> None:
        self._api_key = api_key
        self._model = model

    @property
    def model_name(self) -> str:
        return self._model

    @property
    def dimensions(self) -> int:
        return MODEL_DIMS.get(self._model, 768)

    async def embed(self, text: str) -> list[float]:
        url = f"{self._BASE}/{self._model}:embedContent"
        payload = {
            "model": f"models/{self._model}",
            "content": {"parts": [{"text": text}]},
        }
        async with httpx.AsyncClient(timeout=30.0) as client:
            r = await client.post(url, json=payload, params={"key": self._api_key})
            r.raise_for_status()
            return r.json()["embedding"]["values"]  # type: ignore[no-any-return]


class OpenAIEmbedProvider:
    def __init__(self, api_key: str, model: str = "text-embedding-3-small") -> None:
        self._api_key = api_key
        self._model = model

    @property
    def model_name(self) -> str:
        return self._model

    @property
    def dimensions(self) -> int:
        return MODEL_DIMS.get(self._model, 1536)

    async def embed(self, text: str) -> list[float]:
        async with httpx.AsyncClient(timeout=30.0) as client:
            r = await client.post(
                "https://api.openai.com/v1/embeddings",
                headers={"Authorization": f"Bearer {self._api_key}"},
                json={"model": self._model, "input": text},
            )
            r.raise_for_status()
            return r.json()["data"][0]["embedding"]  # type: ignore[no-any-return]


def get_embed_provider(
    embedding_provider: str,
    embedding_model: str,
    ollama_base_url: str,
    gemini_api_key: str = "",
    openai_api_key: str = "",
) -> EmbeddingProvider | None:
    if embedding_provider == "ollama":
        return OllamaEmbedProvider(base_url=ollama_base_url, model=embedding_model)
    if embedding_provider == "gemini" and gemini_api_key:
        return GeminiEmbedProvider(api_key=gemini_api_key, model=embedding_model)
    if embedding_provider == "openai" and openai_api_key:
        return OpenAIEmbedProvider(api_key=openai_api_key, model=embedding_model)
    return None
