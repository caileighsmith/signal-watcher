import re

from .models import WatchlistEntry

STOP_WORDS = frozenset({
    "a", "an", "the", "and", "or", "but", "in", "on", "at", "to", "for",
    "of", "with", "by", "from", "is", "are", "was", "were", "be", "been",
    "being", "have", "has", "had", "do", "does", "did", "will", "would",
    "could", "should", "may", "might", "can", "that", "this", "it", "its",
    "as", "into", "about", "not", "no", "so", "also", "than", "then",
    "just", "up", "out", "over", "s", "t",
})

JACCARD_THRESHOLD = 0.6
CLUSTER_WINDOW_HOURS = 48


def normalize_tokens(text: str) -> frozenset[str]:
    tokens = re.sub(r"[^\w\s]", " ", text.lower()).split()
    return frozenset(t for t in tokens if t not in STOP_WORDS and len(t) > 1)


def jaccard(a: frozenset[str], b: frozenset[str]) -> float:
    if not a and not b:
        return 1.0
    union = len(a | b)
    return len(a & b) / union if union > 0 else 0.0


def _whole_word_pattern(phrase: str) -> re.Pattern[str]:
    return re.compile(r"\b" + re.escape(phrase.lower()) + r"\b")


def matches_entry(title: str, text: str | None, entry: WatchlistEntry) -> bool:
    """Return True if the item matches the watchlist entry's keyword rules."""
    haystack = f"{title} {text or ''}".lower()

    # At least one keyword must match
    any_keyword_matched = any(
        _whole_word_pattern(kw).search(haystack) for kw in entry.keywords
    )
    if not any_keyword_matched:
        return False

    # All must_include terms must match
    for term in entry.must_include:
        if not _whole_word_pattern(term).search(haystack):
            return False

    # None of the exclude terms may match
    for term in entry.exclude:
        if _whole_word_pattern(term).search(haystack):
            return False

    return True


def find_matching_entry_ids(
    title: str, text: str | None, entries: list[WatchlistEntry]
) -> list[int]:
    return [e.id for e in entries if matches_entry(title, text, e)]


def find_matched_keywords(text: str, entry: WatchlistEntry) -> list[str]:
    """Return keyword strings from entry.keywords that appear as whole words in text."""
    haystack = text.lower()
    return [kw for kw in entry.keywords if _whole_word_pattern(kw).search(haystack)]
