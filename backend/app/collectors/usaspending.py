"""
USASpending.gov collector.

Uses the free, no-auth USASpending API to surface federal contract and grant
awards that match watchlist keywords. Awards from the last 7 days are ingested;
award ID is used as the dedup URL so each award enters the pipeline only once.

API: https://api.usaspending.gov/api/v2/search/spending_by_award/  (POST, no auth)
"""
import asyncio
import logging
from datetime import UTC, date, datetime, timedelta
from typing import Any

import httpx

from ..collectors.base import SourceHealth
from ..models import RawItem, WatchlistEntry
from ..pipeline import Pipeline
from ..repository import Repository

log = logging.getLogger(__name__)

SOURCE_ID = "usaspending"
SOURCE_DISPLAY = "USASpending"
DEFAULT_TIMEOUT = 30.0
DEFAULT_POLL_INTERVAL = 3600  # 1 h — award data refreshes daily
LOOKBACK_DAYS = 7
MAX_RESULTS = 25

_ENDPOINT = "https://api.usaspending.gov/api/v2/search/spending_by_award/"

_AWARD_FIELDS = [
    "Award ID",
    "Recipient Name",
    "Award Amount",
    "Awarding Agency",
    "Award Type",
    "Description",
    "Start Date",
    "generated_internal_id",
]

# USASpending requires award_type_codes to come from a single group per request
_CONTRACT_CODES = ["A", "B", "C", "D"]
_GRANT_CODES = ["02", "03", "04", "05"]


def _build_payload(entry: WatchlistEntry, start: str, end: str, codes: list[str]) -> dict[str, Any]:
    return {
        "filters": {
            "keywords": entry.keywords[:10],
            "time_period": [{"start_date": start, "end_date": end}],
            "award_type_codes": codes,
        },
        "fields": _AWARD_FIELDS,
        "page": 1,
        "limit": MAX_RESULTS,
        "sort": "Start Date",
        "order": "desc",
    }


class USASpendingCollector:
    def __init__(self, pipeline: Pipeline, repo: Repository, health: SourceHealth) -> None:
        self._pipeline = pipeline
        self._repo = repo
        self._health = health

    async def run(self, poll_interval: int = DEFAULT_POLL_INTERVAL) -> None:
        async with httpx.AsyncClient(
            timeout=DEFAULT_TIMEOUT,
            headers={"User-Agent": "SignalWatcher/1.0 (news aggregator)"},
        ) as client:
            while True:
                new_items = 0
                end_date = date.today().isoformat()
                start_date = (date.today() - timedelta(days=LOOKBACK_DAYS)).isoformat()
                entries = self._repo.get_watchlist_enabled()
                for i, entry in enumerate(entries):
                    try:
                        count = await self._fetch_awards(client, entry, start_date, end_date)
                        new_items += count
                    except Exception as exc:
                        self._health.record_error(f"{entry.name}: {exc}")
                    if i < len(entries) - 1:
                        await asyncio.sleep(2)
                self._health.record_success(new_items)
                await asyncio.sleep(self._health.poll_interval or poll_interval)

    async def _fetch_awards(
        self,
        client: httpx.AsyncClient,
        entry: WatchlistEntry,
        start_date: str,
        end_date: str,
    ) -> int:
        count = 0
        for codes in (_CONTRACT_CODES, _GRANT_CODES):
            payload = _build_payload(entry, start_date, end_date, codes)
            response = await client.post(_ENDPOINT, json=payload)
            response.raise_for_status()
            data: dict[str, Any] = response.json()
            for award in data.get("results") or []:
                raw = _award_to_raw(award)
                if raw:
                    await self._pipeline.ingest(raw)
                    count += 1
        log.debug("usaspending %s: fetched %d awards", entry.name, count)
        return count


def _fmt_amount(amount: Any) -> str:
    try:
        n = float(amount)
        if n >= 1_000_000_000:
            return f"${n / 1_000_000_000:.1f}B"
        if n >= 1_000_000:
            return f"${n / 1_000_000:.1f}M"
        if n >= 1_000:
            return f"${n / 1_000:.0f}K"
        return f"${n:.0f}"
    except (TypeError, ValueError):
        return ""


def _award_to_raw(award: dict[str, Any]) -> RawItem | None:
    internal_id = str(award.get("generated_internal_id") or "").strip()
    award_id = str(award.get("Award ID") or "").strip()
    if not internal_id and not award_id:
        return None

    slug = internal_id or award_id
    url = f"https://www.usaspending.gov/award/{slug}/"

    recipient = str(award.get("Recipient Name") or "Unknown recipient").strip()
    agency = str(award.get("Awarding Agency") or "Federal agency").strip()
    award_type = str(award.get("Award Type") or "Award").strip()
    amount_str = _fmt_amount(award.get("Award Amount"))
    description = str(award.get("Description") or "").strip()
    start_date = str(award.get("Start Date") or "").strip()

    # Title: "{Award Type}: {amount} to {Recipient} from {Agency}"
    title_parts = [award_type]
    if amount_str:
        title_parts.append(amount_str)
    title_parts.append(f"to {recipient}")
    title_parts.append(f"from {agency}")
    title = " — ".join(title_parts[:2]) + " " + " ".join(title_parts[2:])

    # Body for keyword matching
    body_parts = [title]
    if description:
        body_parts.append(f"Description: {description}")
    text = " ".join(body_parts)[:2000]

    # Use award start date as published_at if available
    published_at: str | None = None
    if start_date:
        try:
            dt = datetime.strptime(start_date, "%Y-%m-%d").replace(tzinfo=UTC)
            published_at = dt.isoformat()
        except ValueError:
            pass

    return RawItem(
        source=SOURCE_ID,
        source_name=SOURCE_DISPLAY,
        title=title,
        text=text,
        url=url,
        author=agency,
        published_at=published_at,
    )
