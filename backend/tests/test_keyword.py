
from app.keyword import find_matching_entry_ids, jaccard, matches_entry, normalize_tokens
from app.models import WatchlistEntry


def _entry(**kwargs) -> WatchlistEntry:
    defaults = {
        "id": 1,
        "name": "Test",
        "keywords": [],
        "must_include": [],
        "exclude": [],
        "enabled": True,
        "created_at": "2026-01-01T00:00:00+00:00",
    }
    defaults.update(kwargs)
    return WatchlistEntry(**defaults)


# ── normalize_tokens ───────────────────────────────────────────────────────────

def test_normalize_tokens_lowercases():
    tokens = normalize_tokens("Federal RESERVE")
    assert "federal" in tokens
    assert "reserve" in tokens


def test_normalize_tokens_removes_stopwords():
    tokens = normalize_tokens("the a an in")
    assert tokens == frozenset()


def test_normalize_tokens_strips_punctuation():
    tokens = normalize_tokens("inflation, rates!")
    assert "inflation" in tokens
    assert "rates" in tokens


def test_normalize_tokens_removes_short_tokens():
    tokens = normalize_tokens("a b c go")
    assert "a" not in tokens
    assert "b" not in tokens


# ── jaccard ────────────────────────────────────────────────────────────────────

def test_jaccard_identical():
    a = frozenset({"fed", "rate", "hike"})
    assert jaccard(a, a) == 1.0


def test_jaccard_disjoint():
    a = frozenset({"fed", "rate"})
    b = frozenset({"election", "ballot"})
    assert jaccard(a, b) == 0.0


def test_jaccard_partial_overlap():
    a = frozenset({"fed", "rate", "hike"})
    b = frozenset({"fed", "rate", "cut"})
    # intersection = {fed, rate} = 2, union = {fed, rate, hike, cut} = 4
    assert abs(jaccard(a, b) - 0.5) < 1e-9


def test_jaccard_both_empty():
    assert jaccard(frozenset(), frozenset()) == 1.0


def test_jaccard_one_empty():
    a = frozenset({"word"})
    assert jaccard(a, frozenset()) == 0.0


# ── matches_entry ──────────────────────────────────────────────────────────────

def test_matches_basic_keyword():
    entry = _entry(keywords=["election"])
    assert matches_entry("US election results certified", None, entry)


def test_matches_case_insensitive():
    entry = _entry(keywords=["ELECTION"])
    assert matches_entry("election results today", None, entry)


def test_matches_phrase():
    entry = _entry(keywords=["federal reserve"])
    assert matches_entry("Federal Reserve raises rates", None, entry)
    assert not matches_entry("federal budget reserve funds", None, entry)


def test_no_match_when_no_keyword():
    entry = _entry(keywords=["election"])
    assert not matches_entry("Weather update today", None, entry)


def test_whole_word_boundary():
    entry = _entry(keywords=["election"])
    # "elections" should NOT match "election" as whole word
    assert not matches_entry("midterm elections analysis", None, entry)


def test_phrase_whole_word_boundary():
    entry = _entry(keywords=["fed rate"])
    assert matches_entry("Fed rate hike announced today", None, entry)
    # "fed rates" should not match "fed rate" (whole phrase boundary)
    assert not matches_entry("the fed rates announcement", None, entry)


def test_must_include_satisfied():
    entry = _entry(keywords=["rate"], must_include=["federal reserve"])
    assert matches_entry("Federal Reserve rate decision", None, entry)


def test_must_include_not_satisfied():
    entry = _entry(keywords=["rate"], must_include=["federal reserve"])
    assert not matches_entry("Interest rate cut by central bank", None, entry)


def test_exclude_blocks_match():
    entry = _entry(keywords=["election"], exclude=["local election"])
    assert not matches_entry("local election results", None, entry)


def test_exclude_does_not_block_other_matches():
    entry = _entry(keywords=["election"], exclude=["local election"])
    assert matches_entry("US election results certified", None, entry)


def test_matches_in_text_field():
    entry = _entry(keywords=["FOMC"])
    assert matches_entry("Fed meeting summary", "The FOMC voted 10-0", entry)


def test_all_rules_combined():
    entry = _entry(
        keywords=["interest rate", "FOMC"],
        must_include=["federal reserve"],
        exclude=["mortgage rate"],
    )
    assert matches_entry("Federal Reserve FOMC interest rate decision", None, entry)
    # Excluded
    assert not matches_entry("Federal Reserve mortgage rate outlook", None, entry)
    # Missing must_include
    assert not matches_entry("Bank of England interest rate cut", None, entry)


# ── find_matching_entry_ids ────────────────────────────────────────────────────

def test_find_matching_entry_ids_multiple():
    entries = [
        _entry(id=1, keywords=["election"]),
        _entry(id=2, keywords=["federal reserve"]),
        _entry(id=3, keywords=["AI regulation"]),
    ]
    ids = find_matching_entry_ids("Federal Reserve raises rates", None, entries)
    assert ids == [2]


def test_find_matching_entry_ids_none():
    entries = [_entry(id=1, keywords=["election"])]
    ids = find_matching_entry_ids("Weather update today", None, entries)
    assert ids == []


def test_find_matching_entry_ids_multiple_matches():
    entries = [
        _entry(id=1, keywords=["election", "federal reserve"]),
        _entry(id=2, keywords=["federal reserve"]),
    ]
    ids = find_matching_entry_ids("Federal Reserve election impact", None, entries)
    assert 1 in ids
    assert 2 in ids
