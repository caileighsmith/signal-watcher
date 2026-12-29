"""Tests for app.cli — calls are mocked so no backend needed."""

import json
import sys
from unittest.mock import MagicMock, patch

import pytest

from app.cli import (
    _entities_to_csv,
    _heatmap_to_csv,
    _stories_to_csv,
    _stories_to_md,
    main,
)

# ── sample data fixtures ───────────────────────────────────────────────────────

STORY = {
    "id": 1,
    "headline": "Test headline",
    "confidence": "widely_reported",
    "source_count": 3,
    "trust_score": 0.85,
    "first_seen_at": "2026-12-29T10:00:00",
    "updated_at": "2026-12-29T12:00:00",
    "tags": ["ai", "tech"],
    "matched_watchlist_ids": [1],
    "entities": [],
    "source_profiles": [],
    "has_contradiction": False,
    "has_narrative_shift": False,
}

STORY_LIST_RESP = {"stories": [STORY], "total": 1, "page": 1, "limit": 200}

HEATMAP_RESP = {
    "sources": ["bbc", "reuters"],
    "data": {"bbc": {9: 5, 10: 3}, "reuters": {14: 7}},
}

ENTITY_GRAPH_RESP = {
    "nodes": [
        {"id": "Apple", "label": "Apple", "type": "org", "story_count": 4},
        {"id": "Tim Cook", "label": "Tim Cook", "type": "person", "story_count": 2},
    ],
    "edges": [{"source": "Apple", "target": "Tim Cook", "weight": 2}],
}

SITREP_RESP = {
    "id": 1,
    "situation": "Things are happening.",
    "key_developments": ["Dev 1"],
    "key_entities": ["Apple"],
    "confidence_assessment": "moderate",
    "gaps": "none",
    "recommended_focus": "Watch AI",
    "story_count": 5,
    "generated_at": "2026-12-29T12:00:00",
    "watchlist_id": None,
    "watchlist_name": "",
}


# ── format helpers (no I/O) ────────────────────────────────────────────────────


def test_stories_to_md_contains_headline():
    md = _stories_to_md([STORY])
    assert "## Test headline" in md


def test_stories_to_md_has_frontmatter():
    md = _stories_to_md([STORY])
    assert "---" in md
    assert "confidence: widely_reported" in md
    assert "source_count: 3" in md


def test_stories_to_md_includes_tags():
    md = _stories_to_md([STORY])
    assert "tags:" in md
    assert "  - ai" in md
    assert "  - tech" in md


def test_stories_to_md_no_tags_section_when_empty():
    s = {**STORY, "tags": []}
    md = _stories_to_md([s])
    assert "tags:" not in md


def test_stories_to_csv_header_and_row():
    csv_text = _stories_to_csv([STORY])
    lines = csv_text.strip().splitlines()
    assert lines[0].startswith("id,headline,confidence")
    assert "Test headline" in lines[1]
    assert "widely_reported" in lines[1]


def test_heatmap_to_csv_header():
    csv_text = _heatmap_to_csv(HEATMAP_RESP)
    lines = csv_text.strip().splitlines()
    assert lines[0] == "source,hour,count"


def test_heatmap_to_csv_contains_sources():
    csv_text = _heatmap_to_csv(HEATMAP_RESP)
    assert "bbc" in csv_text
    assert "reuters" in csv_text


def test_heatmap_to_csv_24_rows_per_source():
    csv_text = _heatmap_to_csv(HEATMAP_RESP)
    rows = csv_text.strip().splitlines()[1:]  # skip header
    bbc_rows = [r for r in rows if r.startswith("bbc,")]
    assert len(bbc_rows) == 24


def test_entities_to_csv_header_and_row():
    csv_text = _entities_to_csv(ENTITY_GRAPH_RESP["nodes"])
    lines = csv_text.strip().splitlines()
    assert lines[0] == "id,label,type,story_count"
    assert "Apple" in lines[1]
    assert "org" in lines[1]


def test_entities_to_csv_empty():
    csv_text = _entities_to_csv([])
    assert csv_text.strip() == "id,label,type,story_count"


# ── CLI integration (httpx mocked) ────────────────────────────────────────────


def _make_resp(status: int, data: object) -> MagicMock:
    r = MagicMock()
    r.status_code = status
    r.json.return_value = data
    r.raise_for_status = MagicMock()
    return r


def test_export_stories_json(capsys):
    with patch("httpx.get", return_value=_make_resp(200, STORY_LIST_RESP)):
        sys.argv = ["signal-watcher", "export", "stories", "--hours", "48"]
        main()
    out = capsys.readouterr().out
    data = json.loads(out)
    assert isinstance(data, list)
    assert data[0]["headline"] == "Test headline"


def test_export_stories_md(capsys):
    with patch("httpx.get", return_value=_make_resp(200, STORY_LIST_RESP)):
        sys.argv = ["signal-watcher", "export", "stories", "--format", "md"]
        main()
    out = capsys.readouterr().out
    assert "## Test headline" in out


def test_export_stories_csv(capsys):
    with patch("httpx.get", return_value=_make_resp(200, STORY_LIST_RESP)):
        sys.argv = ["signal-watcher", "export", "stories", "--format", "csv"]
        main()
    out = capsys.readouterr().out
    assert "headline" in out
    assert "Test headline" in out


def test_export_stories_to_file(tmp_path, capsys):
    outfile = str(tmp_path / "stories.json")
    with patch("httpx.get", return_value=_make_resp(200, STORY_LIST_RESP)):
        sys.argv = ["signal-watcher", "export", "stories", "--out", outfile]
        main()
    err = capsys.readouterr().err
    assert "Wrote" in err
    assert outfile in err
    with open(outfile) as f:
        data = json.load(f)
    assert data[0]["id"] == 1


def test_export_stories_confidence_filter():
    with patch("httpx.get", return_value=_make_resp(200, STORY_LIST_RESP)) as mock_get:
        sys.argv = [
            "signal-watcher", "export", "stories",
            "--confidence", "widely_reported",
        ]
        main()
    assert mock_get.called
    params = mock_get.call_args[1].get("params", {})
    assert params.get("confidence") == "widely_reported"


def test_export_heatmap_json(capsys):
    with patch("httpx.get", return_value=_make_resp(200, HEATMAP_RESP)):
        sys.argv = ["signal-watcher", "export", "heatmap", "--days", "14"]
        main()
    out = capsys.readouterr().out
    data = json.loads(out)
    assert "sources" in data
    assert "data" in data


def test_export_heatmap_csv(capsys):
    with patch("httpx.get", return_value=_make_resp(200, HEATMAP_RESP)):
        sys.argv = ["signal-watcher", "export", "heatmap", "--format", "csv"]
        main()
    out = capsys.readouterr().out
    assert out.startswith("source,hour,count")


def test_export_entities_json(capsys):
    with patch("httpx.get", return_value=_make_resp(200, ENTITY_GRAPH_RESP)):
        sys.argv = ["signal-watcher", "export", "entities", "--min-stories", "2"]
        main()
    out = capsys.readouterr().out
    data = json.loads(out)
    assert isinstance(data, list)
    assert data[0]["id"] == "Apple"


def test_export_entities_csv(capsys):
    with patch("httpx.get", return_value=_make_resp(200, ENTITY_GRAPH_RESP)):
        sys.argv = ["signal-watcher", "export", "entities", "--format", "csv"]
        main()
    out = capsys.readouterr().out
    assert "Apple" in out
    assert "org" in out


def test_export_sitrep_json(capsys):
    with patch("httpx.post", return_value=_make_resp(200, SITREP_RESP)):
        sys.argv = ["signal-watcher", "export", "sitrep", "--days", "3"]
        main()
    out = capsys.readouterr().out
    data = json.loads(out)
    assert data["situation"] == "Things are happening."


def test_export_sitrep_to_file(tmp_path, capsys):
    outfile = str(tmp_path / "sitrep.json")
    with patch("httpx.post", return_value=_make_resp(200, SITREP_RESP)):
        sys.argv = ["signal-watcher", "export", "sitrep", "--out", outfile]
        main()
    err = capsys.readouterr().err
    assert "Wrote" in err
    with open(outfile) as f:
        data = json.load(f)
    assert data["situation"] == "Things are happening."


def test_backend_not_running_stories():
    import httpx as _httpx
    with patch("httpx.get", side_effect=_httpx.ConnectError("refused")):
        sys.argv = ["signal-watcher", "export", "stories"]
        with pytest.raises(SystemExit) as exc:
            main()
    assert exc.value.code == 1


def test_backend_not_running_sitrep(capsys):
    import httpx as _httpx
    with patch("httpx.post", side_effect=_httpx.ConnectError("refused")):
        sys.argv = ["signal-watcher", "export", "sitrep"]
        with pytest.raises(SystemExit) as exc:
            main()
    assert exc.value.code == 1
    err = capsys.readouterr().err
    assert "not running" in err


def test_sitrep_ai_mode_disabled(capsys):
    ai_off_resp = _make_resp(400, {"detail": "AI mode is disabled."})
    ai_off_resp.raise_for_status = MagicMock()
    with patch("httpx.post", return_value=ai_off_resp):
        sys.argv = ["signal-watcher", "export", "sitrep"]
        with pytest.raises(SystemExit) as exc:
            main()
    assert exc.value.code == 1
    err = capsys.readouterr().err
    assert "AI mode is disabled" in err


def test_export_stories_pagination(capsys):
    page1 = {"stories": [STORY], "total": 2, "page": 1, "limit": 200}
    story2 = {**STORY, "id": 2, "headline": "Second story"}
    page2 = {"stories": [story2], "total": 2, "page": 2, "limit": 200}
    with patch("httpx.get", side_effect=[
        _make_resp(200, page1),
        _make_resp(200, page2),
    ]):
        sys.argv = ["signal-watcher", "export", "stories"]
        main()
    out = capsys.readouterr().out
    data = json.loads(out)
    assert len(data) == 2
    assert data[1]["headline"] == "Second story"
