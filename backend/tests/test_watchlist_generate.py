"""
Tests for the watchlist AI generation helpers (GENERATE_PROMPT, parse_generate_response).
The endpoint plumbing is covered by the prompt/parse contract here.
"""
import json

import pytest

from app.classifier import GENERATE_PROMPT, parse_generate_response


def test_parse_generate_response_valid():
    payload = json.dumps({
        "name": "Fed Rate Decision",
        "keywords": ["federal reserve", "FOMC", "rate hike", "interest rate", "monetary policy"],
        "must_include": [],
        "exclude": ["opinion"],
    })
    result = parse_generate_response(payload)
    assert result["name"] == "Fed Rate Decision"
    assert "federal reserve" in result["keywords"]
    assert len(result["keywords"]) == 5
    assert result["must_include"] == []
    assert result["exclude"] == ["opinion"]


def test_parse_generate_response_strips_markdown_fences():
    payload = (
        "```json\n"
        '{"name": "Climate Policy", "keywords": ["climate", "carbon"], '
        '"must_include": ["policy"], "exclude": []}\n'
        "```"
    )
    result = parse_generate_response(payload)
    assert result["name"] == "Climate Policy"
    assert result["must_include"] == ["policy"]


def test_parse_generate_response_missing_optional_fields():
    payload = json.dumps({"name": "AI News", "keywords": ["artificial intelligence", "LLM"]})
    result = parse_generate_response(payload)
    assert result["must_include"] == []
    assert result["exclude"] == []


def test_parse_generate_response_raises_on_invalid_json():
    with pytest.raises(Exception):
        parse_generate_response("not valid json at all")


def test_generate_prompt_contains_description():
    description = "Federal Reserve interest rate decisions and their market impact"
    prompt = GENERATE_PROMPT.format(description=description)
    assert description in prompt


def test_generate_prompt_specifies_counts():
    prompt = GENERATE_PROMPT.format(description="test")
    assert "5-10" in prompt
    assert "0-3" in prompt
