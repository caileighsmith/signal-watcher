import json
import logging
import sqlite3
import struct
from datetime import UTC, datetime, timedelta
from typing import Any, TypedDict

from .db.init import get_db, is_vec_available
from .models import AppSettings, ItemResponse, StoryResponse, StoryWithItems, WatchlistEntry

log = logging.getLogger(__name__)

# Sources excluded from confidence counting.
# Social sources are amplifiers (reposts/reactions), aggregators re-link existing articles.
# Neither counts as an independent corroborating publisher.
NON_COUNTING_SOURCES = frozenset({"bluesky", "mastodon", "wikipedia"})

# ── Default settings ───────────────────────────────────────────────────────────

DEFAULT_SETTINGS: dict[str, Any] = {
    "mode": "standard",
    "ai_provider": "gemini",
    "ai_model": "gemini-2.0-flash",
    "ai_daily_call_cap": 100,
    "ai_min_sources": 2,
    "prune_days": 14,
    "contact_email": "",
    "embedding_provider": "none",
    "embedding_model": "nomic-embed-text",
    "ollama_base_url": "http://host.docker.internal:11434",
    "sources": {
        "rss_news": {
            "enabled": True,
            "poll_interval": 300,
            "feeds": [
                # Global wire / broadcast
                {"name": "BBC World", "url": "http://feeds.bbci.co.uk/news/world/rss.xml"},
                {"name": "BBC Top Stories", "url": "https://feeds.bbci.co.uk/news/rss.xml"},
                {"name": "The Guardian", "url": "https://www.theguardian.com/world/rss"},
                {"name": "Al Jazeera", "url": "https://www.aljazeera.com/xml/rss/all.xml"},
                {"name": "NPR News", "url": "https://feeds.npr.org/1001/rss.xml"},
                {"name": "ABC News", "url": "https://feeds.abcnews.com/abcnews/topstories"},
                {"name": "CBS News", "url": "https://www.cbsnews.com/latest/rss/main"},
                {"name": "Sky News", "url": "https://feeds.skynews.com/feeds/rss/home.xml"},
                {"name": "Deutsche Welle", "url": "https://rss.dw.com/xml/rss-en-all"},
                {"name": "France 24", "url": "https://www.france24.com/en/rss"},
                {"name": "The Independent", "url": "https://www.independent.co.uk/news/rss"},
                {"name": "Middle East Eye", "url": "https://www.middleeasteye.net/rss"},
                {"name": "Times of India", "url": "https://timesofindia.indiatimes.com/rssfeedstopstories.cms"},
                {"name": "UN News", "url": "https://news.un.org/feed/subscribe/en/news/all/rss.xml"},
                # Politics / policy
                {"name": "Politico", "url": "https://www.politico.com/rss/politicopicks.xml"},
                {"name": "The Hill", "url": "https://thehill.com/feed/"},
                # Finance / business
                {"name": "CNBC", "url": "https://www.cnbc.com/id/100003114/device/rss/rss.html"},
                {"name": "MarketWatch", "url": "https://feeds.content.dowjones.io/public/rss/mw_topstories"},
                {"name": "Forbes", "url": "https://www.forbes.com/real-time/feed2/"},
                # Tech
                {"name": "Ars Technica", "url": "https://feeds.arstechnica.com/arstechnica/index"},
                {"name": "Wired", "url": "https://www.wired.com/feed/rss"},
                {"name": "TechCrunch", "url": "https://techcrunch.com/feed/"},
                {"name": "The Verge", "url": "https://www.theverge.com/rss/index.xml"},
                # Security / OSINT / investigative
                {"name": "CISA Advisories", "url": "https://www.cisa.gov/cybersecurity-advisories/all.xml"},
                {"name": "Krebs on Security", "url": "https://krebsonsecurity.com/feed/"},
                {"name": "Bellingcat", "url": "https://www.bellingcat.com/feed/"},
                {"name": "The Intercept", "url": "https://theintercept.com/feed/?lang=en"},
                {"name": "ProPublica", "url": "https://feeds.propublica.org/propublica/main"},
                # US government press releases
                {"name": "White House", "url": "https://www.whitehouse.gov/feed/"},
                {"name": "DOJ", "url": "https://www.justice.gov/feeds/opa/justice-news.xml"},
                {"name": "FBI", "url": "https://www.fbi.gov/feeds/fbi_press-releases/rss.xml"},
                {"name": "FTC", "url": "https://www.ftc.gov/feeds/press-release-rss.xml"},
                {"name": "Federal Reserve", "url": "https://www.federalreserve.gov/feeds/press_all.xml"},
                {"name": "GAO", "url": "https://www.gao.gov/rss/reports.xml"},
                {"name": "US Supreme Court", "url": "https://www.supremecourt.gov/rss/opinions/slipopinions.xml"},
                # Think tanks / policy
                {"name": "War on the Rocks", "url": "https://warontherocks.com/feed/"},
                {"name": "Lawfare", "url": "https://www.lawfaremedia.org/feed"},
                {"name": "Brookings", "url": "https://www.brookings.edu/feed/"},
                {"name": "RAND", "url": "https://www.rand.org/news.xml"},
                {"name": "CFR", "url": "https://www.cfr.org/rss/all"},
                {"name": "Just Security", "url": "https://www.justsecurity.org/feed/"},
                # Defence
                {"name": "Defense One", "url": "https://www.defenseone.com/rss/all/"},
                {"name": "Breaking Defense", "url": "https://breakingdefense.com/feed/"},
                # Health / outbreak monitoring
                {"name": "WHO", "url": "https://www.who.int/rss-feeds/news-releases.xml"},
                {"name": "ProMED", "url": "https://promedmail.org/feed/"},
                # Human rights / conflict / accountability
                {"name": "Human Rights Watch", "url": "https://www.hrw.org/rss"},
                {"name": "Amnesty International", "url": "https://www.amnesty.org/en/feed.rss"},
                {"name": "ReliefWeb", "url": "https://reliefweb.int/rss.xml"},
                {"name": "OCCRP", "url": "https://occrp.org/en/rss"},
                {"name": "Global Witness", "url": "https://www.globalwitness.org/en/feed/"},
                {"name": "Transparency International", "url": "https://www.transparency.org/en/feeds/news"},
                # International financial institutions
                {"name": "IMF", "url": "https://www.imf.org/en/News/rss"},
                {"name": "World Bank", "url": "https://feeds.worldbank.org/wb/news/rss"},
                {"name": "OpenSecrets", "url": "https://www.opensecrets.org/news/feed"},
                # Climate / environment
                {"name": "Carbon Brief", "url": "https://www.carbonbrief.org/feed"},
                {"name": "Inside Climate News", "url": "https://insideclimatenews.org/feed/"},
                # Crypto / digital assets
                {"name": "CoinDesk", "url": "https://www.coindesk.com/arc/outboundfeeds/rss/"},
                # Wire services
                {"name": "Reuters", "url": "https://feeds.reuters.com/reuters/topNews"},
                {"name": "VOA News", "url": "https://www.voanews.com/api/z-oqpqr-iqq-iqhqqq/feed.rss"},
                # US news / politics
                {"name": "Axios", "url": "https://api.axios.com/feed/"},
                {"name": "Washington Post", "url": "https://feeds.washingtonpost.com/rss/world"},
                {"name": "New York Times World", "url": "https://rss.nytimes.com/services/xml/rss/nyt/World.xml"},
                # Asia-Pacific
                {"name": "South China Morning Post", "url": "https://www.scmp.com/rss/91/feed"},
                {"name": "The Hindu", "url": "https://www.thehindu.com/feeder/default.rss"},
                {"name": "Dawn", "url": "https://www.dawn.com/feeds/home"},
                {"name": "ABC Australia", "url": "https://www.abc.net.au/news/feed/51120/rss.xml"},
                {"name": "CBC Canada", "url": "https://www.cbc.ca/cmlink/rss-world"},
                # Europe / Middle East
                {"name": "Euronews", "url": "https://www.euronews.com/rss"},
                {"name": "Jerusalem Post", "url": "https://www.jpost.com/rss/rssfeedsheadlines.aspx"},
                # Geopolitics / foreign affairs
                {"name": "The Diplomat", "url": "https://thediplomat.com/feed/"},
                {"name": "Foreign Policy", "url": "https://foreignpolicy.com/feed/"},
                # Digital rights / tech policy
                {"name": "EFF", "url": "https://www.eff.org/rss/updates.xml"},
                {"name": "Reason", "url": "https://reason.com/feed/"},
                # Official government / inter-governmental
                {"name": "NATO", "url": "https://www.nato.int/cps/en/natolive/news.xml"},
                {"name": "State Department", "url": "https://www.state.gov/rss-feeds/press-releases/"},
                {"name": "EPA", "url": "https://www.epa.gov/feeds/epa-news.rss"},
                # Accountability / watchdog
                {"name": "ACLU", "url": "https://www.aclu.org/rss/aclu-news"},
                {"name": "National Security Archive", "url": "https://nsarchive.gwu.edu/news/feed"},
                # US government (expanded)
                {"name": "Treasury", "url": "https://home.treasury.gov/news/press-releases.rss"},
                {"name": "DHS", "url": "https://www.dhs.gov/news/rss.xml"},
                {"name": "DoD", "url": "https://www.defense.gov/DesktopModules/ArticleCS/RSS.ashx?ContentType=1&Site=945&max=10"},
                {"name": "CDC", "url": "https://tools.cdc.gov/api/v2/resources/media/403372.rss"},
                {"name": "FDA", "url": "https://www.fda.gov/feeds/fda-safety-recalls.rss"},
                {"name": "NIST", "url": "https://www.nist.gov/node/feed"},
                {"name": "USAID", "url": "https://www.usaid.gov/rss/press-releases"},
                # International bodies
                {"name": "EU Commission", "url": "https://ec.europa.eu/commission/presscorner/home/en/rss"},
                {"name": "European Parliament", "url": "https://www.europarl.europa.eu/rss/en/pressreleases/main.xml"},
                {"name": "IAEA", "url": "https://www.iaea.org/feeds/topstories.rss"},
                {"name": "Council of Europe", "url": "https://www.coe.int/en/web/portal/rss-news"},
                {"name": "INTERPOL", "url": "https://www.interpol.int/en/rss/News-and-Events"},
                # Academic / research
                {"name": "arXiv AI", "url": "https://arxiv.org/rss/cs.AI"},
                {"name": "arXiv Security", "url": "https://arxiv.org/rss/cs.CR"},
                {"name": "NBER", "url": "https://www.nber.org/rss/new_working_papers.xml"},
                {"name": "CSIS", "url": "https://www.csis.org/feeds/research"},
                {"name": "Carnegie Endowment", "url": "https://carnegieendowment.org/rss/enr"},
                {"name": "Atlantic Council", "url": "https://www.atlanticcouncil.org/feed/"},
                {"name": "Wilson Center", "url": "https://www.wilsoncenter.org/RSS/all"},
                {"name": "Chatham House", "url": "https://www.chathamhouse.org/feeds/all"},
                {"name": "Stimson Center", "url": "https://www.stimson.org/feed/"},
                {"name": "Project Syndicate", "url": "https://www.project-syndicate.org/rss"},
            ],
        },
        "google_news": {"enabled": True, "poll_interval": 300, "feeds": []},
        "hacker_news": {"enabled": True, "poll_interval": 300, "feeds": []},
        "bluesky": {"enabled": True, "poll_interval": 0, "feeds": []},
        "mastodon": {"enabled": True, "poll_interval": 60, "feeds": []},
        "wikipedia": {"enabled": True, "poll_interval": 90, "feeds": []},
        "github": {"enabled": True, "poll_interval": 600, "feeds": []},
        "sec_edgar": {"enabled": True, "poll_interval": 600, "feeds": []},
        "courtlistener": {"enabled": True, "poll_interval": 900, "feeds": []},
        "gdelt": {"enabled": True, "poll_interval": 900, "feeds": []},
        "telegram": {"enabled": True, "poll_interval": 300, "channels": []},
        "usaspending": {"enabled": True, "poll_interval": 3600, "feeds": []},
    },
}

SOURCE_TRUST: dict[str, float] = {
    # Wire services
    "Reuters": 1.0,
    "AP": 1.0,
    # Tier 1 broadcast / global
    "BBC World": 0.95,
    "BBC Top Stories": 0.95,
    "Al Jazeera": 0.85,
    "Deutsche Welle": 0.85,
    "France 24": 0.85,
    "ABC News": 0.85,
    "CBS News": 0.85,
    "Sky News": 0.82,
    "NPR News": 0.88,
    "UN News": 0.90,
    # Quality national / international press
    "The Guardian": 0.85,
    "The Independent": 0.80,
    "Middle East Eye": 0.75,
    "Times of India": 0.72,
    # Politics
    "Politico": 0.82,
    "The Hill": 0.75,
    # Finance
    "CNBC": 0.80,
    "MarketWatch": 0.78,
    "Forbes": 0.72,
    # Tech
    "Ars Technica": 0.82,
    "Wired": 0.78,
    "TechCrunch": 0.75,
    "The Verge": 0.75,
    # Security / investigative
    "CISA Advisories": 0.95,
    "Krebs on Security": 0.88,
    "Bellingcat": 0.85,
    "The Intercept": 0.80,
    "ProPublica": 0.88,
    # US government
    "White House": 0.90,
    "DOJ": 0.92,
    "FBI": 0.92,
    "FTC": 0.90,
    "Federal Reserve": 0.95,
    "GAO": 0.93,
    "US Supreme Court": 0.98,
    # Think tanks / policy
    "War on the Rocks": 0.82,
    "Lawfare": 0.85,
    "Brookings": 0.83,
    "RAND": 0.85,
    "CFR": 0.83,
    "Just Security": 0.82,
    # Defence
    "Defense One": 0.80,
    "Breaking Defense": 0.78,
    # Health
    "WHO": 0.93,
    "ProMED": 0.88,
    # Human rights / accountability
    "Human Rights Watch": 0.85,
    "Amnesty International": 0.83,
    "ReliefWeb": 0.80,
    "OCCRP": 0.88,
    "Global Witness": 0.82,
    "Transparency International": 0.83,
    # International financial institutions
    "IMF": 0.92,
    "World Bank": 0.90,
    "OpenSecrets": 0.85,
    # Climate
    "Carbon Brief": 0.83,
    "Inside Climate News": 0.80,
    # Crypto
    "CoinDesk": 0.72,
    # Wire services (new)
    "Reuters": 1.0,
    "VOA News": 0.82,
    # US news (new)
    "Axios": 0.80,
    "Washington Post": 0.85,
    "New York Times World": 0.88,
    # Asia-Pacific (new)
    "South China Morning Post": 0.75,
    "The Hindu": 0.75,
    "Dawn": 0.72,
    "ABC Australia": 0.85,
    "CBC Canada": 0.85,
    # Europe / Middle East (new)
    "Euronews": 0.80,
    "Jerusalem Post": 0.72,
    # Geopolitics (new)
    "The Diplomat": 0.82,
    "Foreign Policy": 0.82,
    # Digital rights (new)
    "EFF": 0.82,
    "Reason": 0.70,
    # Government (new)
    "NATO": 0.90,
    "State Department": 0.88,
    "EPA": 0.90,
    # Accountability (new)
    "ACLU": 0.80,
    "National Security Archive": 0.88,
    # US government (expanded)
    "Treasury": 0.95,
    "DHS": 0.90,
    "DoD": 0.90,
    "CDC": 0.93,
    "FDA": 0.93,
    "NIST": 0.90,
    "USAID": 0.88,
    # International bodies
    "EU Commission": 0.90,
    "European Parliament": 0.88,
    "IAEA": 0.93,
    "Council of Europe": 0.88,
    "INTERPOL": 0.90,
    # Academic / research
    "arXiv AI": 0.75,
    "arXiv Security": 0.78,
    "NBER": 0.85,
    "CSIS": 0.83,
    "Carnegie Endowment": 0.83,
    "Atlantic Council": 0.80,
    "Wilson Center": 0.82,
    "Chatham House": 0.85,
    "Stimson Center": 0.80,
    "Project Syndicate": 0.75,
    # USASpending
    "USASpending": 0.95,
}


class _SeedEntry(TypedDict):
    name: str
    keywords: list[str]
    must_include: list[str]
    exclude: list[str]


SEED_WATCHLIST: list[_SeedEntry] = [
    {
        "name": "US Elections",
        "keywords": ["election", "ballot", "voting", "electoral", "congressional", "senate", "house of representatives"],
        "must_include": [],
        "exclude": ["local election", "school board"],
    },
    {
        "name": "Fed Rate Decision",
        "keywords": ["federal reserve", "fed rate", "interest rate", "FOMC", "rate hike", "rate cut", "basis points"],
        "must_include": [],
        "exclude": [],
    },
    {
        "name": "AI Regulation",
        "keywords": ["AI regulation", "artificial intelligence law", "AI act", "AI safety", "AI policy", "AI governance"],
        "must_include": [],
        "exclude": [],
    },
]


# ── Helpers ────────────────────────────────────────────────────────────────────

def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


def _row_to_watchlist(row: sqlite3.Row) -> WatchlistEntry:
    return WatchlistEntry(
        id=row["id"],
        name=row["name"],
        keywords=json.loads(row["keywords"]),
        must_include=json.loads(row["must_include"]),
        exclude=json.loads(row["exclude"]),
        enabled=bool(row["enabled"]),
        created_at=row["created_at"],
        custom_feeds=json.loads(row["custom_feeds"]),
        slack_channel=row["slack_channel"] or "",
    )


def _fetch_entities(story_id: int, conn: sqlite3.Connection) -> list[dict]:
    rows = conn.execute(
        "SELECT name, type FROM story_entities WHERE story_id = ?", (story_id,)
    ).fetchall()
    return [{"name": r["name"], "type": r["type"]} for r in rows]


def _fetch_tags(story_id: int, conn: sqlite3.Connection) -> list[str]:
    rows = conn.execute(
        "SELECT tag FROM story_tags WHERE story_id = ? ORDER BY created_at", (story_id,)
    ).fetchall()
    return [r["tag"] for r in rows]


def _fetch_has_narrative_shift(story_id: int, conn: sqlite3.Connection) -> bool:
    row = conn.execute(
        "SELECT 1 FROM story_events WHERE story_id = ? AND event_type = 'narrative_shift' LIMIT 1",
        (story_id,),
    ).fetchone()
    return row is not None


def _fetch_source_profiles(story_id: int, conn: sqlite3.Connection) -> list[dict]:
    name_rows = conn.execute(
        "SELECT DISTINCT source_name FROM items WHERE story_id = ?", (story_id,)
    ).fetchall()
    result = []
    for nr in name_rows:
        profile = conn.execute(
            "SELECT source_name, lean, country, outlet_type FROM source_profiles WHERE source_name = ?",
            (nr["source_name"],),
        ).fetchone()
        if profile:
            result.append({
                "source_name": profile["source_name"],
                "lean": profile["lean"],
                "country": profile["country"],
                "outlet_type": profile["outlet_type"],
            })
    return result


def _row_to_story(row: sqlite3.Row, conn: sqlite3.Connection | None = None) -> StoryResponse:
    cache = row["classifier_cache"]
    entities = _fetch_entities(row["id"], conn) if conn is not None else []
    tags = _fetch_tags(row["id"], conn) if conn is not None else []
    source_profiles = _fetch_source_profiles(row["id"], conn) if conn is not None else []
    has_narrative_shift = _fetch_has_narrative_shift(row["id"], conn) if conn is not None else False
    return StoryResponse(
        id=row["id"],
        headline=row["headline"],
        source_count=row["source_count"],
        confidence=row["confidence"],
        first_seen_at=row["first_seen_at"],
        updated_at=row["updated_at"],
        matched_watchlist_ids=json.loads(row["matched_watchlist_ids"]),
        classifier_result=json.loads(cache) if cache else None,
        classifier_source_count=row["classifier_source_count"],
        trust_score=row["trust_score"],
        entities=entities,
        is_embargo_release=bool(row["is_embargo_release"]),
        source_diversity=row["source_diversity"],
        tags=tags,
        story_type=row["story_type"] if "story_type" in row.keys() else "news",
        social_count=row["social_count"] if "social_count" in row.keys() else 0,
        source_profiles=source_profiles,
        has_contradiction=bool(row["has_contradiction"]) if "has_contradiction" in row.keys() else False,
        contradiction_summary=row["contradiction_summary"] if "contradiction_summary" in row.keys() else None,
        has_narrative_shift=has_narrative_shift,
    )


def _row_to_item(row: sqlite3.Row) -> ItemResponse:
    return ItemResponse(
        id=row["id"],
        source=row["source"],
        source_name=row["source_name"],
        title=row["title"],
        text=row["text"],
        url=row["url"],
        author=row["author"],
        published_at=row["published_at"],
        seen_at=row["seen_at"],
        latency_seconds=row["latency_seconds"],
        matched_watchlist_ids=json.loads(row["matched_watchlist_ids"]),
        matched_keywords=json.loads(row["matched_keywords"]),
        story_id=row["story_id"],
    )


# ── Watchlist ──────────────────────────────────────────────────────────────────

class Repository:
    def __init__(self, conn: sqlite3.Connection | None = None) -> None:
        self._conn = conn

    @property
    def db(self) -> sqlite3.Connection:
        return self._conn if self._conn is not None else get_db()

    # Watchlist

    def get_watchlist(self) -> list[WatchlistEntry]:
        rows = self.db.execute("SELECT * FROM watchlist ORDER BY id").fetchall()
        return [_row_to_watchlist(r) for r in rows]

    def get_watchlist_enabled(self) -> list[WatchlistEntry]:
        rows = self.db.execute(
            "SELECT * FROM watchlist WHERE enabled = 1 ORDER BY id"
        ).fetchall()
        return [_row_to_watchlist(r) for r in rows]

    def get_watchlist_entry(self, entry_id: int) -> WatchlistEntry | None:
        row = self.db.execute(
            "SELECT * FROM watchlist WHERE id = ?", (entry_id,)
        ).fetchone()
        return _row_to_watchlist(row) if row else None

    def create_watchlist_entry(
        self,
        name: str,
        keywords: list[str],
        must_include: list[str],
        exclude: list[str],
        enabled: bool,
        custom_feeds: list[str] | None = None,
        slack_channel: str = "",
    ) -> WatchlistEntry:
        cur = self.db.execute(
            """INSERT INTO watchlist (name, keywords, must_include, exclude, enabled, created_at, custom_feeds, slack_channel)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (name, json.dumps(keywords), json.dumps(must_include), json.dumps(exclude),
             int(enabled), _now_iso(), json.dumps(custom_feeds or []), slack_channel),
        )
        self.db.commit()
        entry = self.get_watchlist_entry(cur.lastrowid)  # type: ignore[arg-type]
        assert entry is not None
        return entry

    def update_watchlist_entry(self, entry_id: int, **fields: Any) -> WatchlistEntry | None:
        if not fields:
            return self.get_watchlist_entry(entry_id)
        col_map = {
            "name": "name",
            "keywords": "keywords",
            "must_include": "must_include",
            "exclude": "exclude",
            "enabled": "enabled",
            "custom_feeds": "custom_feeds",
            "slack_channel": "slack_channel",
        }
        sets, params = [], []
        for k, v in fields.items():
            if k in col_map:
                sets.append(f"{col_map[k]} = ?")
                params.append(json.dumps(v) if isinstance(v, list) else int(v) if isinstance(v, bool) else v)
        if not sets:
            return self.get_watchlist_entry(entry_id)
        params.append(entry_id)
        self.db.execute(f"UPDATE watchlist SET {', '.join(sets)} WHERE id = ?", params)
        self.db.commit()
        return self.get_watchlist_entry(entry_id)

    def delete_watchlist_entry(self, entry_id: int) -> bool:
        cur = self.db.execute("DELETE FROM watchlist WHERE id = ?", (entry_id,))
        self.db.commit()
        return cur.rowcount > 0

    # Stories

    def item_exists(self, item_id: str) -> bool:
        row = self.db.execute("SELECT 1 FROM items WHERE id = ?", (item_id,)).fetchone()
        return row is not None

    def create_story(
        self,
        headline: str,
        source: str,
        source_name: str,
        first_seen_at: str,
        matched_watchlist_ids: list[int],
    ) -> StoryResponse:
        story_type = "social" if source in NON_COUNTING_SOURCES else "news"
        cur = self.db.execute(
            """INSERT INTO stories
               (headline, source_count, confidence, story_type, first_seen_at, updated_at, matched_watchlist_ids)
               VALUES (?, 1, 'unconfirmed', ?, ?, ?, ?)""",
            (headline, story_type, first_seen_at, first_seen_at,
             json.dumps(matched_watchlist_ids)),
        )
        self.db.commit()
        story = self.get_story(cur.lastrowid)  # type: ignore[arg-type]
        assert story is not None
        return story

    def find_story_by_item_url(self, url: str) -> StoryResponse | None:
        """Return the story that already contains an item with this exact URL."""
        row = self.db.execute(
            "SELECT story_id FROM items WHERE url = ?", (url,)
        ).fetchone()
        if row is None or row["story_id"] is None:
            return None
        return self.get_story(row["story_id"])

    def insert_item(
        self,
        item_id: str,
        source: str,
        source_name: str,
        title: str,
        text: str | None,
        url: str,
        author: str | None,
        published_at: str | None,
        seen_at: str,
        latency_seconds: float | None,
        matched_watchlist_ids: list[int],
        matched_keywords: list[str],
        story_id: int,
    ) -> None:
        self.db.execute(
            """INSERT OR IGNORE INTO items
               (id, source, source_name, title, text, url, author, published_at,
                seen_at, latency_seconds, matched_watchlist_ids, matched_keywords, story_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (item_id, source, source_name, title, text, url, author, published_at,
             seen_at, latency_seconds, json.dumps(matched_watchlist_ids),
             json.dumps(matched_keywords), story_id),
        )
        self.db.commit()

    def refresh_story_stats(self, story_id: int) -> StoryResponse:
        rows = self.db.execute(
            "SELECT source, source_name FROM items WHERE story_id = ?", (story_id,)
        ).fetchall()

        source_names: set[str] = set()
        non_social_source_names: set[str] = set()
        social_items = 0
        for row in rows:
            source_names.add(row["source_name"])
            if row["source"] in NON_COUNTING_SOURCES:
                social_items += 1
            else:
                non_social_source_names.add(row["source_name"])

        # Confidence is based solely on independent non-social sources.
        # Social posts sharing a news article are amplification, not corroboration.
        ns_count = len(non_social_source_names)
        if ns_count >= 3:
            confidence = "widely_reported"
        elif ns_count >= 2:
            confidence = "multiple"
        else:
            confidence = "unconfirmed"

        # story_type flips to 'news' the moment any non-social source joins
        story_type = "news" if ns_count > 0 else "social"

        # Union of watchlist ids
        wl_rows = self.db.execute(
            "SELECT matched_watchlist_ids FROM items WHERE story_id = ?", (story_id,)
        ).fetchall()
        wl_ids: set[int] = set()
        for r in wl_rows:
            wl_ids.update(json.loads(r["matched_watchlist_ids"]))

        count = len(source_names)
        trust_score = sum(SOURCE_TRUST.get(name, 0.5) for name in source_names)
        total_items = len(rows)
        source_diversity = count / total_items if total_items > 0 else 1.0

        self.db.execute(
            """UPDATE stories
               SET source_count = ?, confidence = ?, story_type = ?, social_count = ?,
                   updated_at = ?, matched_watchlist_ids = ?,
                   trust_score = ?, source_diversity = ?
               WHERE id = ?""",
            (count, confidence, story_type, social_items, _now_iso(),
             json.dumps(sorted(wl_ids)), trust_score, source_diversity, story_id),
        )
        self.db.commit()
        story = self.get_story(story_id)
        assert story is not None
        return story

    def get_story(self, story_id: int) -> StoryResponse | None:
        row = self.db.execute("SELECT * FROM stories WHERE id = ?", (story_id,)).fetchone()
        return _row_to_story(row, self.db) if row else None

    def get_story_with_items(self, story_id: int) -> StoryWithItems | None:
        story = self.get_story(story_id)
        if story is None:
            return None
        item_rows = self.db.execute(
            "SELECT * FROM items WHERE story_id = ? ORDER BY seen_at", (story_id,)
        ).fetchall()
        events = self.get_story_events(story_id)
        return StoryWithItems(**story.model_dump(), items=[_row_to_item(r) for r in item_rows], events=events)

    def get_cold_widely_reported_stories(
        self, before_iso: str, limit: int = 10_000
    ) -> list[StoryResponse]:
        """Stories with confidence='widely_reported' whose updated_at is older than before_iso."""
        rows = self.db.execute(
            "SELECT * FROM stories WHERE confidence = 'widely_reported' AND updated_at < ?"
            " ORDER BY updated_at DESC LIMIT ?",
            (before_iso, limit),
        ).fetchall()
        return [_row_to_story(row, self.db) for row in rows]

    def get_recent_stories_for_clustering(
        self, watchlist_ids: list[int], since_iso: str
    ) -> list[StoryResponse]:
        """Stories updated since `since_iso` that share at least one watchlist entry."""
        rows = self.db.execute(
            "SELECT * FROM stories WHERE updated_at >= ? ORDER BY updated_at DESC",
            (since_iso,),
        ).fetchall()
        result = []
        for row in rows:
            story_wl: list[int] = json.loads(row["matched_watchlist_ids"])
            if any(wid in story_wl for wid in watchlist_ids):
                result.append(_row_to_story(row, self.db))
        return result

    def list_stories(
        self,
        watchlist_id: int | None = None,
        confidence: str | None = None,
        source: str | None = None,
        since: str | None = None,
        until: str | None = None,
        story_type: str | None = None,
        page: int = 1,
        limit: int = 50,
    ) -> tuple[list[StoryResponse], int]:
        conditions: list[str] = []
        params: list[Any] = []
        if since:
            conditions.append("s.updated_at >= ?")
            params.append(since)
        if until:
            conditions.append("s.updated_at < ?")
            params.append(until)
        if confidence:
            conditions.append("s.confidence = ?")
            params.append(confidence)
        if source:
            conditions.append(
                "EXISTS (SELECT 1 FROM items i WHERE i.story_id = s.id AND i.source = ?)"
            )
            params.append(source)
        if story_type:
            conditions.append("s.story_type = ?")
            params.append(story_type)

        where = ("WHERE " + " AND ".join(conditions)) if conditions else ""

        # For watchlist_id filter, do it in Python (avoids complex JSON query)
        all_rows = self.db.execute(
            f"SELECT s.* FROM stories s {where} ORDER BY s.updated_at DESC",
            params,
        ).fetchall()

        stories = [_row_to_story(r, self.db) for r in all_rows]

        if watchlist_id is not None:
            stories = [s for s in stories if watchlist_id in s.matched_watchlist_ids]

        total = len(stories)
        offset = (page - 1) * limit
        return stories[offset : offset + limit], total

    # Settings

    def get_settings(self) -> AppSettings:
        row = self.db.execute("SELECT value FROM settings WHERE key = 'app_settings'").fetchone()
        if row is None:
            return AppSettings(**DEFAULT_SETTINGS)
        data = json.loads(row["value"])
        # Merge top-level keys, then deep-merge sources so newly added
        # source IDs always appear even when the DB predates them.
        merged = {**DEFAULT_SETTINGS, **data}
        merged["sources"] = {**DEFAULT_SETTINGS.get("sources", {}), **data.get("sources", {})}
        return AppSettings(**merged)

    def save_settings(self, settings: AppSettings) -> None:
        value = json.dumps(settings.model_dump(exclude={"slack_webhook_url"}))
        self.db.execute(
            "INSERT INTO settings (key, value) VALUES ('app_settings', ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (value,),
        )
        self.db.commit()

    # Seed & maintenance

    def seed_watchlist_if_empty(self) -> None:
        count = self.db.execute("SELECT COUNT(*) FROM watchlist").fetchone()[0]
        if count > 0:
            return
        for entry in SEED_WATCHLIST:
            self.create_watchlist_entry(
                name=entry["name"],
                keywords=entry["keywords"],
                must_include=entry["must_include"],
                exclude=entry["exclude"],
                enabled=True,
            )

    def get_story_entities(self, story_id: int) -> list[dict]:
        return _fetch_entities(story_id, self.db)

    def record_story_event(self, story_id: int, event_type: str, detail: str | None = None) -> None:
        self.db.execute(
            "INSERT INTO story_events (story_id, event_type, detail, occurred_at) VALUES (?, ?, ?, ?)",
            (story_id, event_type, detail, _now_iso()),
        )
        self.db.commit()

    def get_story_events(self, story_id: int) -> list[dict]:
        rows = self.db.execute(
            "SELECT event_type, detail, occurred_at FROM story_events WHERE story_id = ? ORDER BY occurred_at",
            (story_id,),
        ).fetchall()
        return [{"event_type": r["event_type"], "detail": r["detail"], "occurred_at": r["occurred_at"]} for r in rows]

    def update_classifier_cache(self, story_id: int, result: dict[str, Any], source_count: int | None = None) -> None:
        self.db.execute(
            "UPDATE stories SET classifier_cache = ?, classifier_source_count = ?, has_contradiction = ?, contradiction_summary = ? WHERE id = ?",
            (json.dumps(result), source_count, int(bool(result.get("has_contradiction", False))), result.get("contradiction_summary"), story_id),
        )
        self.db.execute("DELETE FROM story_entities WHERE story_id = ?", (story_id,))

        # Build a canonical name index from existing entities (case-insensitive).
        # Code handles the cheap case; LLM prompt injection handles semantic variants.
        canonical: dict[str, str] = {}
        for row in self.db.execute("SELECT DISTINCT name FROM story_entities").fetchall():
            canonical[row["name"].lower()] = row["name"]

        # Deduplicate within this result — longer name wins, then resolve against existing canonical names
        seen: dict[str, tuple[str, str]] = {}
        for entity in result.get("entities", []):
            name = entity.get("name", "").strip()
            etype = entity.get("type", "")
            if not name or not etype:
                continue
            name = canonical.get(name.lower(), name)  # snap to existing canonical if exact match
            key = name.lower()
            existing = seen.get(key)
            if existing is None or len(name) > len(existing[0]):
                seen[key] = (name, etype)

        for name, etype in seen.values():
            self.db.execute(
                "INSERT INTO story_entities (story_id, name, type) VALUES (?, ?, ?)",
                (story_id, name, etype),
            )
        self.db.commit()

    def clear_classifier_cache(self, story_id: int) -> None:
        self.db.execute(
            "UPDATE stories SET classifier_cache = NULL, classifier_source_count = NULL WHERE id = ?",
            (story_id,),
        )
        self.db.commit()

    def clear_all_classifier_cache(self) -> None:
        self.db.execute(
            "UPDATE stories SET classifier_cache = NULL, classifier_source_count = NULL"
        )
        self.db.commit()

    def set_slack_thread_ts(self, story_id: int, ts: str) -> None:
        self.db.execute(
            "UPDATE stories SET slack_thread_ts = ? WHERE id = ?",
            (ts, story_id),
        )
        self.db.commit()

    def get_slack_thread_ts(self, story_id: int) -> str | None:
        row = self.db.execute(
            "SELECT slack_thread_ts FROM stories WHERE id = ?",
            (story_id,),
        ).fetchone()
        return row["slack_thread_ts"] if row else None

    def check_embargo(self, story_id: int) -> bool:
        """Returns True if 5+ items on the story have published_at within a 90-second window."""
        rows = self.db.execute(
            "SELECT published_at FROM items WHERE story_id = ? AND published_at IS NOT NULL ORDER BY published_at",
            (story_id,),
        ).fetchall()
        if len(rows) < 5:
            return False
        timestamps: list[datetime] = []
        for row in rows:
            try:
                timestamps.append(datetime.fromisoformat(row["published_at"].replace("Z", "+00:00")))
            except (ValueError, AttributeError):
                continue
        if len(timestamps) < 5:
            return False
        for i in range(len(timestamps) - 4):
            if (timestamps[i + 4] - timestamps[i]).total_seconds() <= 90:
                return True
        return False

    def set_embargo_flag(self, story_id: int, value: bool) -> None:
        self.db.execute(
            "UPDATE stories SET is_embargo_release = ? WHERE id = ?",
            (int(value), story_id),
        )
        self.db.commit()

    def get_top_stories_for_watchlist(self, watchlist_id: int, since_iso: str, limit: int = 5) -> list[StoryResponse]:
        rows = self.db.execute(
            "SELECT * FROM stories WHERE updated_at >= ? ORDER BY source_count DESC",
            (since_iso,),
        ).fetchall()
        result = []
        for row in rows:
            story_wl: list[int] = json.loads(row["matched_watchlist_ids"])
            if watchlist_id in story_wl:
                result.append(_row_to_story(row, self.db))
            if len(result) >= limit:
                break
        return result

    def get_watchlist_temperature(self) -> list[dict[str, Any]]:
        """Calculate temperature (story rate vs baseline) for each watchlist entry."""
        entries = self.get_watchlist()
        now = datetime.now(UTC)
        cutoff_2h = (now - timedelta(hours=2)).isoformat()
        cutoff_7d = (now - timedelta(days=7)).isoformat()

        rows_7d = self.db.execute(
            "SELECT matched_watchlist_ids, updated_at FROM stories WHERE updated_at >= ?",
            (cutoff_7d,),
        ).fetchall()

        result = []
        for entry in entries:
            stories_last_2h = 0
            stories_last_7d = 0
            for row in rows_7d:
                wl_ids: list[int] = json.loads(row["matched_watchlist_ids"])
                if entry.id in wl_ids:
                    stories_last_7d += 1
                    if row["updated_at"] >= cutoff_2h:
                        stories_last_2h += 1
            avg_daily_per_2h = stories_last_7d / 84  # 7d × 12 two-hour windows
            ratio = stories_last_2h / max(avg_daily_per_2h, 1)
            result.append({
                "watchlist_id": entry.id,
                "stories_last_2h": stories_last_2h,
                "avg_daily_per_2h": avg_daily_per_2h,
                "ratio": ratio,
            })
        return result

    def get_trending_entities(self, since_iso: str, min_stories: int = 5) -> list[dict]:
        rows = self.db.execute(
            """
            SELECT MAX(se.name) AS name, se.type,
                   COUNT(DISTINCT se.story_id) AS story_count,
                   GROUP_CONCAT(DISTINCT se.story_id) AS story_ids_str
            FROM story_entities se
            JOIN stories s ON s.id = se.story_id
            WHERE se.type IN ('person', 'org')
              AND s.updated_at >= ?
            GROUP BY LOWER(se.name), se.type
            HAVING COUNT(DISTINCT se.story_id) >= ?
            ORDER BY story_count DESC
            """,
            (since_iso, min_stories),
        ).fetchall()
        result = []
        for row in rows:
            story_ids = [int(x) for x in row["story_ids_str"].split(",")]
            result.append({
                "entity_name": row["name"],
                "entity_type": row["type"],
                "story_count": row["story_count"],
                "story_ids": story_ids,
            })
        return result

    def get_entity_graph(
        self,
        days: int = 7,
        min_cooccur: int = 2,
        watchlist_id: int | None = None,
        max_nodes: int = 60,
    ) -> dict:
        since = f"-{days} days"
        if watchlist_id is not None:
            story_rows = self.db.execute(
                "SELECT id, matched_watchlist_ids FROM stories WHERE updated_at >= datetime('now', ?)",
                (since,),
            ).fetchall()
            story_ids = [
                r["id"]
                for r in story_rows
                if watchlist_id in json.loads(r["matched_watchlist_ids"])
            ]
            if not story_ids:
                return {"nodes": [], "edges": []}
            placeholders = ",".join("?" * len(story_ids))
            base_filter = f"se.story_id IN ({placeholders})"
            params_base = story_ids
        else:
            base_filter = "s.updated_at >= datetime('now', ?)"
            params_base = [since]

        # entity pair co-occurrence counts
        if watchlist_id is not None:
            pair_rows = self.db.execute(
                f"""
                SELECT se1.name AS n1, se2.name AS n2,
                       COUNT(DISTINCT se1.story_id) AS weight
                FROM story_entities se1
                JOIN story_entities se2
                  ON se1.story_id = se2.story_id AND se1.name < se2.name
                WHERE {base_filter}
                GROUP BY se1.name, se2.name
                HAVING COUNT(DISTINCT se1.story_id) >= ?
                ORDER BY weight DESC
                """,
                (*params_base, min_cooccur),
            ).fetchall()
        else:
            pair_rows = self.db.execute(
                f"""
                SELECT se1.name AS n1, se2.name AS n2,
                       COUNT(DISTINCT se1.story_id) AS weight
                FROM story_entities se1
                JOIN story_entities se2
                  ON se1.story_id = se2.story_id AND se1.name < se2.name
                JOIN stories s ON s.id = se1.story_id
                WHERE {base_filter}
                GROUP BY se1.name, se2.name
                HAVING COUNT(DISTINCT se1.story_id) >= ?
                ORDER BY weight DESC
                """,
                (*params_base, min_cooccur),
            ).fetchall()

        # collect names that appear in at least one edge
        connected_names: set[str] = set()
        edges: list[dict] = []
        for row in pair_rows:
            connected_names.add(row["n1"])
            connected_names.add(row["n2"])
            edges.append({"source": row["n1"], "target": row["n2"], "weight": row["weight"]})

        if not connected_names:
            return {"nodes": [], "edges": []}

        # fetch node metadata (type + story_count), limited to top N by story_count
        name_placeholders = ",".join("?" * len(connected_names))
        if watchlist_id is not None:
            node_rows = self.db.execute(
                f"""
                SELECT se.name, se.type, COUNT(DISTINCT se.story_id) AS story_count
                FROM story_entities se
                WHERE se.name IN ({name_placeholders})
                  AND {base_filter}
                GROUP BY se.name
                ORDER BY story_count DESC
                LIMIT ?
                """,
                (*connected_names, *params_base, max_nodes),
            ).fetchall()
        else:
            node_rows = self.db.execute(
                f"""
                SELECT se.name, se.type, COUNT(DISTINCT se.story_id) AS story_count
                FROM story_entities se
                JOIN stories s ON s.id = se.story_id
                WHERE se.name IN ({name_placeholders})
                  AND {base_filter}
                GROUP BY se.name
                ORDER BY story_count DESC
                LIMIT ?
                """,
                (*connected_names, *params_base, max_nodes),
            ).fetchall()

        allowed = {r["name"] for r in node_rows}
        nodes = [
            {"id": r["name"], "label": r["name"], "type": r["type"], "story_count": r["story_count"]}
            for r in node_rows
        ]
        # filter edges to only those whose endpoints survived max_nodes cut
        edges = [e for e in edges if e["source"] in allowed and e["target"] in allowed]
        return {"nodes": nodes, "edges": edges}

    def get_story_timeline(
        self,
        hours: int = 168,
        watchlist_id: int | None = None,
        limit: int = 80,
    ) -> list[dict]:
        since = f"-{hours} hours"
        rows = self.db.execute(
            """
            SELECT id, headline, confidence, first_seen_at, updated_at,
                   source_count, matched_watchlist_ids
            FROM stories
            WHERE first_seen_at >= datetime('now', ?)
            ORDER BY first_seen_at DESC
            LIMIT ?
            """,
            (since, limit),
        ).fetchall()

        result = []
        for row in rows:
            if watchlist_id is not None:
                wids = json.loads(row["matched_watchlist_ids"])
                if watchlist_id not in wids:
                    continue
            events = self.get_story_events(row["id"])
            has_narrative_shift = _fetch_has_narrative_shift(row["id"], self.db)
            result.append({
                "id": row["id"],
                "headline": row["headline"],
                "confidence": row["confidence"],
                "first_seen_at": row["first_seen_at"],
                "updated_at": row["updated_at"],
                "source_count": row["source_count"],
                "events": events,
                "has_narrative_shift": has_narrative_shift,
            })
        return result

    def get_activity_heatmap(self, days: int = 7) -> dict:
        since = f"-{days} days"
        rows = self.db.execute(
            """
            SELECT source_name,
                   CAST(strftime('%H', seen_at) AS INTEGER) AS hour_of_day,
                   COUNT(*) AS item_count
            FROM items
            WHERE seen_at >= datetime('now', ?)
            GROUP BY source_name, hour_of_day
            ORDER BY source_name, hour_of_day
            """,
            (since,),
        ).fetchall()

        data: dict[str, dict[int, int]] = {}
        for row in rows:
            src = row["source_name"]
            if src not in data:
                data[src] = {}
            data[src][row["hour_of_day"]] = row["item_count"]

        sources = sorted(data.keys())
        return {"sources": sources, "data": data}

    def get_known_entities_for_watchlist(self, watchlist_id: int, limit: int = 50) -> list[dict]:
        """Top entities seen in stories for this watchlist over the last 30 days, for prompt injection."""
        rows = self.db.execute(
            """
            SELECT MAX(se.name) AS name, se.type,
                   COUNT(DISTINCT se.story_id) AS story_count
            FROM story_entities se
            JOIN stories s ON s.id = se.story_id
            WHERE s.matched_watchlist_ids LIKE ?
              AND s.updated_at >= datetime('now', '-30 days')
            GROUP BY LOWER(se.name), se.type
            ORDER BY story_count DESC
            LIMIT ?
            """,
            (f"%{watchlist_id}%", limit),
        ).fetchall()
        return [{"name": r["name"], "type": r["type"]} for r in rows]

    def get_entity_profile(self, name: str, days: int = 30) -> dict:
        since = f"-{days} days"

        type_row = self.db.execute(
            "SELECT type FROM story_entities WHERE name = ? LIMIT 1", (name,)
        ).fetchone()

        story_rows = self.db.execute(
            """
            SELECT s.id, s.headline, s.confidence, s.first_seen_at, s.updated_at, s.source_count
            FROM story_entities se
            JOIN stories s ON s.id = se.story_id
            WHERE se.name = ? AND s.updated_at >= datetime('now', ?)
            ORDER BY s.updated_at DESC
            LIMIT 50
            """,
            (name, since),
        ).fetchall()

        cooccur_rows = self.db.execute(
            """
            SELECT se2.name, se2.type, COUNT(DISTINCT se1.story_id) AS count
            FROM story_entities se1
            JOIN story_entities se2
              ON se1.story_id = se2.story_id AND se1.name != se2.name
            JOIN stories s ON s.id = se1.story_id
            WHERE se1.name = ? AND s.updated_at >= datetime('now', ?)
            GROUP BY se2.name, se2.type
            ORDER BY count DESC
            LIMIT 15
            """,
            (name, since),
        ).fetchall()

        daily_rows = self.db.execute(
            """
            SELECT DATE(s.first_seen_at) AS day, COUNT(DISTINCT se.story_id) AS count
            FROM story_entities se
            JOIN stories s ON s.id = se.story_id
            WHERE se.name = ? AND s.first_seen_at >= datetime('now', ?)
            GROUP BY day
            ORDER BY day
            """,
            (name, since),
        ).fetchall()

        tag_rows = self.db.execute(
            """
            SELECT st.tag, COUNT(*) AS count
            FROM story_entities se
            JOIN story_tags st ON st.story_id = se.story_id
            WHERE se.name = ?
            GROUP BY st.tag
            ORDER BY count DESC
            LIMIT 20
            """,
            (name,),
        ).fetchall()

        return {
            "name": name,
            "type": type_row["type"] if type_row else "unknown",
            "story_count": len(story_rows),
            "stories": [
                {
                    "id": r["id"],
                    "headline": r["headline"],
                    "confidence": r["confidence"],
                    "first_seen_at": r["first_seen_at"],
                    "updated_at": r["updated_at"],
                    "source_count": r["source_count"],
                }
                for r in story_rows
            ],
            "cooccurring": [
                {"name": r["name"], "type": r["type"], "count": r["count"]}
                for r in cooccur_rows
            ],
            "daily_counts": [
                {"day": r["day"], "count": r["count"]} for r in daily_rows
            ],
            "tags": [{"tag": r["tag"], "count": r["count"]} for r in tag_rows],
        }

    def get_enrichment(self, entity_name: str) -> dict | None:
        row = self.db.execute(
            "SELECT * FROM entity_enrichments WHERE entity_name = ?", (entity_name,)
        ).fetchone()
        if row is None:
            return None
        return dict(row)

    def save_enrichment(
        self,
        entity_name: str,
        entity_type: str,
        wikipedia_title: str,
        wikipedia_summary: str,
        wikipedia_image: str,
        wikipedia_url: str,
        ddg_abstract: str,
        ddg_image: str,
        ai_brief: str,
        ai_generated_at: str,
    ) -> None:
        now = _now_iso()
        self.db.execute(
            """
            INSERT INTO entity_enrichments
              (entity_name, entity_type, wikipedia_title, wikipedia_summary,
               wikipedia_image, wikipedia_url, ddg_abstract, ddg_image,
               ai_brief, fetched_at, ai_generated_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(entity_name) DO UPDATE SET
              entity_type=excluded.entity_type,
              wikipedia_title=excluded.wikipedia_title,
              wikipedia_summary=excluded.wikipedia_summary,
              wikipedia_image=excluded.wikipedia_image,
              wikipedia_url=excluded.wikipedia_url,
              ddg_abstract=excluded.ddg_abstract,
              ddg_image=excluded.ddg_image,
              ai_brief=excluded.ai_brief,
              fetched_at=excluded.fetched_at,
              ai_generated_at=excluded.ai_generated_at
            """,
            (
                entity_name, entity_type, wikipedia_title, wikipedia_summary,
                wikipedia_image, wikipedia_url, ddg_abstract, ddg_image,
                ai_brief, now, ai_generated_at,
            ),
        )
        self.db.commit()

    def get_story_count_since(self, watchlist_id: int, since_iso: str) -> int:
        rows = self.db.execute(
            "SELECT matched_watchlist_ids FROM stories WHERE updated_at >= ?",
            (since_iso,),
        ).fetchall()
        return sum(1 for r in rows if watchlist_id in json.loads(r["matched_watchlist_ids"]))

    def get_watchlist_keyword_stats(self, watchlist_id: int) -> dict[str, Any]:
        entry = self.get_watchlist_entry(watchlist_id)
        if entry is None:
            return {"keyword_counts": {}, "total_stories_7d": 0, "total_items_7d": 0}
        keyword_counts: dict[str, int] = {kw: 0 for kw in entry.keywords}
        cutoff = (datetime.now(UTC) - timedelta(days=7)).isoformat()
        rows = self.db.execute(
            "SELECT story_id, matched_watchlist_ids, matched_keywords FROM items WHERE seen_at >= ?",
            (cutoff,),
        ).fetchall()
        story_ids: set[int] = set()
        total_items = 0
        for row in rows:
            wl_ids: list[int] = json.loads(row["matched_watchlist_ids"])
            if watchlist_id not in wl_ids:
                continue
            total_items += 1
            if row["story_id"] is not None:
                story_ids.add(row["story_id"])
            for kw in json.loads(row["matched_keywords"]):
                keyword_counts[kw] = keyword_counts.get(kw, 0) + 1
        return {
            "keyword_counts": keyword_counts,
            "total_stories_7d": len(story_ids),
            "total_items_7d": total_items,
        }

    def get_slack_webhook(self, alert_type: str) -> str:
        row = self.db.execute(
            "SELECT url FROM slack_webhooks WHERE alert_type = ?", (alert_type,)
        ).fetchone()
        return row["url"] if row else ""

    def set_slack_webhook(self, alert_type: str, url: str) -> None:
        self.db.execute(
            "INSERT INTO slack_webhooks (alert_type, url) VALUES (?, ?) "
            "ON CONFLICT(alert_type) DO UPDATE SET url = excluded.url",
            (alert_type, url),
        )
        self.db.commit()

    @staticmethod
    def _fts_safe(query: str) -> str:
        """Strip FTS5 special chars that cause syntax errors in MATCH expressions."""
        import re
        q = re.sub(r'["\'\(\)\*\^\-\+:,\.!\?]', ' ', query)
        return ' '.join(q.split())

    def search_stories(
        self,
        query: str,
        watchlist_id: int | None = None,
        from_date: str | None = None,
        to_date: str | None = None,
        limit: int = 50,
    ) -> list[StoryResponse]:
        """Full-text search across story headlines and item titles/bodies."""
        q = self._fts_safe(query.strip())
        if not q:
            return []

        # Use a large internal candidate pool so FTS ranking doesn't truncate before merge
        _fts_pool = max(limit * 10, 500)

        # Search story headlines via FTS
        headline_rows = self.db.execute(
            "SELECT rowid FROM stories_fts WHERE stories_fts MATCH ? ORDER BY rank LIMIT ?",
            (q, _fts_pool),
        ).fetchall()
        story_ids_from_headlines = {r[0] for r in headline_rows}

        # Search item titles/bodies via FTS, map back to story_ids
        item_rows = self.db.execute(
            "SELECT i.story_id FROM items i "
            "JOIN items_fts f ON f.rowid = i.rowid "
            "WHERE items_fts MATCH ? AND i.story_id IS NOT NULL LIMIT ?",
            (q, _fts_pool),
        ).fetchall()
        story_ids_from_items = {r[0] for r in item_rows if r[0]}

        all_ids = story_ids_from_headlines | story_ids_from_items
        if not all_ids:
            return []

        placeholders = ",".join("?" * len(all_ids))
        conditions = [f"s.id IN ({placeholders})"]
        params: list[Any] = list(all_ids)

        if from_date:
            conditions.append("s.updated_at >= ?")
            params.append(from_date)
        if to_date:
            conditions.append("s.updated_at <= ?")
            params.append(to_date)

        where = "WHERE " + " AND ".join(conditions)
        rows = self.db.execute(
            f"SELECT s.* FROM stories s {where} ORDER BY s.updated_at DESC LIMIT ?",
            params + [limit],
        ).fetchall()

        stories = [_row_to_story(r, self.db) for r in rows]
        if watchlist_id is not None:
            stories = [s for s in stories if watchlist_id in s.matched_watchlist_ids]
        return stories

    def add_tag(self, story_id: int, tag: str) -> None:
        self.db.execute(
            "INSERT OR IGNORE INTO story_tags (story_id, tag, created_at) VALUES (?, ?, ?)",
            (story_id, tag, _now_iso()),
        )
        self.db.commit()

    def remove_tag(self, story_id: int, tag: str) -> None:
        self.db.execute(
            "DELETE FROM story_tags WHERE story_id = ? AND tag = ?",
            (story_id, tag),
        )
        self.db.commit()

    def get_tags(self, story_id: int) -> list[str]:
        return _fetch_tags(story_id, self.db)

    def list_all_tags(self) -> list[str]:
        rows = self.db.execute(
            "SELECT DISTINCT tag FROM story_tags ORDER BY tag"
        ).fetchall()
        return [r["tag"] for r in rows]

    def list_stories_by_tag(self, tag: str, limit: int = 100) -> list[StoryResponse]:
        rows = self.db.execute(
            "SELECT s.* FROM stories s "
            "JOIN story_tags t ON t.story_id = s.id "
            "WHERE t.tag = ? ORDER BY s.updated_at DESC LIMIT ?",
            (tag, limit),
        ).fetchall()
        return [_row_to_story(r, self.db) for r in rows]

    def prune_old_items(self, days: int) -> int:
        cutoff = (datetime.now(UTC) - timedelta(days=days)).isoformat()
        cur = self.db.execute("DELETE FROM items WHERE seen_at < ?", (cutoff,))
        # Remove stories with no items
        self.db.execute(
            "DELETE FROM stories WHERE id NOT IN (SELECT DISTINCT story_id FROM items WHERE story_id IS NOT NULL)"
        )
        self.db.commit()
        return cur.rowcount

    # ── Embeddings ─────────────────────────────────────────────────────────────

    def ensure_vec_table(self, dim: int) -> bool:
        """Create or verify the vec0 virtual table. Returns True if ready."""
        if not is_vec_available():
            return False
        try:
            existing = self.db.execute(
                "SELECT value FROM settings WHERE key = '__vec_dim__'"
            ).fetchone()
            existing_dim = int(existing["value"]) if existing else None

            if existing_dim == dim:
                return True

            if existing_dim is not None and existing_dim != dim:
                log.warning("Embedding dimension changed (%d→%d) — rebuilding vec table", existing_dim, dim)
                self.db.execute("DROP TABLE IF EXISTS vec_stories")
                self.db.execute("DELETE FROM story_embeddings")

            self.db.execute(f"""
                CREATE VIRTUAL TABLE IF NOT EXISTS vec_stories USING vec0(
                    story_id INTEGER PRIMARY KEY,
                    embedding FLOAT[{dim}]
                )
            """)
            self.db.execute(
                "INSERT OR REPLACE INTO settings (key, value) VALUES ('__vec_dim__', ?)",
                (str(dim),),
            )
            self.db.commit()
            return True
        except Exception as exc:
            log.warning("ensure_vec_table failed: %s", exc)
            return False

    def store_embedding(self, story_id: int, embedding: list[float], model: str) -> None:
        dim = len(embedding)
        blob = struct.pack(f"{dim}f", *embedding)
        now = _now_iso()
        self.db.execute(
            "INSERT OR REPLACE INTO story_embeddings (story_id, embedding, model, dim, embedded_at) "
            "VALUES (?, ?, ?, ?, ?)",
            (story_id, blob, model, dim, now),
        )
        if is_vec_available():
            try:
                self.db.execute(
                    "INSERT OR REPLACE INTO vec_stories (story_id, embedding) VALUES (?, ?)",
                    (story_id, blob),
                )
            except Exception as exc:
                log.warning("vec insert failed for story %d: %s", story_id, exc)
        self.db.commit()

    def search_similar_stories(
        self,
        query_embedding: list[float],
        limit: int = 10,
        watchlist_id: int | None = None,
    ) -> list[dict[str, Any]]:
        if not is_vec_available():
            return []
        blob = struct.pack(f"{len(query_embedding)}f", *query_embedding)
        fetch_k = min(limit * 4 if watchlist_id else limit * 2, 80)
        try:
            rows = self.db.execute(
                """
                SELECT knn.story_id, knn.distance,
                       s.headline, s.confidence, s.source_count, s.updated_at,
                       s.matched_watchlist_ids
                FROM (
                    SELECT story_id, distance
                    FROM vec_stories
                    WHERE embedding MATCH ?
                      AND k = ?
                    ORDER BY distance
                ) AS knn
                JOIN stories s ON s.id = knn.story_id
                """,
                (blob, fetch_k),
            ).fetchall()
        except Exception as exc:
            log.warning("vec search failed: %s", exc)
            return []

        result: list[dict[str, Any]] = []
        for r in rows:
            if watchlist_id:
                ids: list[int] = json.loads(r["matched_watchlist_ids"])
                if watchlist_id not in ids:
                    continue
            result.append({
                "id": r["story_id"],
                "headline": r["headline"],
                "confidence": r["confidence"],
                "source_count": r["source_count"],
                "updated_at": r["updated_at"],
                "distance": r["distance"],
            })
            if len(result) >= limit:
                break
        return result

    def get_unembedded_stories(self, limit: int = 100) -> list[StoryResponse]:
        rows = self.db.execute(
            "SELECT s.* FROM stories s "
            "LEFT JOIN story_embeddings e ON e.story_id = s.id "
            "WHERE e.story_id IS NULL "
            "ORDER BY s.updated_at DESC LIMIT ?",
            (limit,),
        ).fetchall()
        return [_row_to_story(r, self.db) for r in rows]

    def get_embedding_counts(self) -> dict[str, int]:
        total: int = self.db.execute("SELECT COUNT(*) FROM stories").fetchone()[0]
        embedded: int = self.db.execute("SELECT COUNT(*) FROM story_embeddings").fetchone()[0]
        return {"total": total, "embedded": embedded}

    # ── Chat sessions ──────────────────────────────────────────────────────────

    def create_chat_session(self, title: str) -> int:
        now = _now_iso()
        cur = self.db.execute(
            "INSERT INTO chat_sessions (title, created_at, updated_at) VALUES (?, ?, ?)",
            (title[:100], now, now),
        )
        self.db.commit()
        return cur.lastrowid  # type: ignore[return-value]

    def list_chat_sessions(self) -> list[dict]:
        rows = self.db.execute("""
            SELECT s.id, s.title, s.created_at, s.updated_at,
                   COUNT(m.id) AS message_count
            FROM chat_sessions s
            LEFT JOIN chat_messages m ON m.session_id = s.id
            GROUP BY s.id
            ORDER BY s.updated_at DESC
        """).fetchall()
        return [dict(r) for r in rows]

    def get_chat_session(self, session_id: int) -> dict | None:
        row = self.db.execute(
            "SELECT id, title, created_at, updated_at FROM chat_sessions WHERE id = ?",
            (session_id,),
        ).fetchone()
        if not row:
            return None
        return {**dict(row), "messages": self.get_chat_messages(session_id)}

    def get_chat_messages(self, session_id: int) -> list[dict]:
        rows = self.db.execute(
            "SELECT role, content, sources, retrieval_method, created_at "
            "FROM chat_messages WHERE session_id = ? ORDER BY id ASC",
            (session_id,),
        ).fetchall()
        result = []
        for r in rows:
            d = dict(r)
            d["sources"] = json.loads(d.get("sources") or "[]")
            result.append(d)
        return result

    def add_chat_message(
        self,
        session_id: int,
        role: str,
        content: str,
        sources: list | None = None,
        retrieval_method: str = "",
    ) -> None:
        now = _now_iso()
        self.db.execute(
            "INSERT INTO chat_messages (session_id, role, content, sources, retrieval_method, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (session_id, role, content, json.dumps(sources or []), retrieval_method, now),
        )
        self.db.execute(
            "UPDATE chat_sessions SET updated_at = ? WHERE id = ?",
            (now, session_id),
        )
        self.db.commit()

    def update_chat_session_title(self, session_id: int, title: str) -> None:
        self.db.execute(
            "UPDATE chat_sessions SET title = ? WHERE id = ?",
            (title[:100], session_id),
        )
        self.db.commit()

    def delete_chat_session(self, session_id: int) -> None:
        self.db.execute("DELETE FROM chat_sessions WHERE id = ?", (session_id,))
        self.db.commit()

    # ── Semantic chat memory ───────────────────────────────────────────

    def store_chat_memory(
        self,
        session_id: str,
        role: str,
        content: str,
        embedding: list[float] | None = None,
    ) -> None:
        now = _now_iso()
        self.db.execute(
            "INSERT INTO chat_memory (session_id, role, content, embedding, created_at) VALUES (?, ?, ?, ?, ?)",
            (session_id, role, content, json.dumps(embedding) if embedding is not None else None, now),
        )
        self.db.commit()

    def get_all_chat_memory_user_messages(self) -> list[dict]:
        rows = self.db.execute(
            "SELECT id, session_id, content, embedding FROM chat_memory "
            "WHERE role = 'user' AND embedding IS NOT NULL"
        ).fetchall()
        return [dict(r) for r in rows]

    def get_chat_memory_assistant_after(self, user_msg_id: int, session_id: str) -> str | None:
        row = self.db.execute(
            "SELECT content FROM chat_memory "
            "WHERE session_id = ? AND role = 'assistant' AND id > ? "
            "ORDER BY id ASC LIMIT 1",
            (session_id, user_msg_id),
        ).fetchone()
        return row[0] if row else None

    def clear_chat_memory(self) -> None:
        self.db.execute("DELETE FROM chat_memory")
        self.db.commit()

    # ── Digest history ────────────────────────────────────────────────

    def save_digest(self, generated_at: str, topics: list) -> int:
        cur = self.db.execute(
            "INSERT INTO digests (generated_at, topics) VALUES (?, ?)",
            (generated_at, json.dumps(topics)),
        )
        self.db.commit()
        return cur.lastrowid  # type: ignore[return-value]

    def list_digests(self, limit: int = 60) -> list[dict]:
        rows = self.db.execute(
            "SELECT id, generated_at, topics FROM digests ORDER BY generated_at DESC LIMIT ?",
            (limit,),
        ).fetchall()
        result = []
        for r in rows:
            d = dict(r)
            topics = json.loads(d["topics"])
            d["topic_count"] = len(topics)
            del d["topics"]
            result.append(d)
        return result

    # ── Sitrep history ────────────────────────────────────────────────

    def save_sitrep(
        self,
        generated_at: str,
        watchlist_id: int | None,
        watchlist_name: str,
        days: int,
        situation: str,
        key_developments: list,
        key_entities: list,
        confidence_assessment: str,
        gaps: str,
        recommended_focus: str,
        story_count: int,
    ) -> int:
        cur = self.db.execute(
            """INSERT INTO sitreps
               (generated_at, watchlist_id, watchlist_name, days, situation,
                key_developments, key_entities, confidence_assessment, gaps,
                recommended_focus, story_count)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                generated_at, watchlist_id, watchlist_name, days, situation,
                json.dumps(key_developments), json.dumps(key_entities),
                confidence_assessment, gaps, recommended_focus, story_count,
            ),
        )
        self.db.commit()
        return cur.lastrowid  # type: ignore[return-value]

    def list_sitreps(self, limit: int = 60) -> list[dict]:
        rows = self.db.execute(
            """SELECT id, generated_at, watchlist_id, watchlist_name, story_count
               FROM sitreps ORDER BY generated_at DESC LIMIT ?""",
            (limit,),
        ).fetchall()
        return [dict(r) for r in rows]

    def get_sitrep(self, sitrep_id: int) -> dict | None:
        row = self.db.execute(
            "SELECT * FROM sitreps WHERE id = ?", (sitrep_id,)
        ).fetchone()
        if not row:
            return None
        d = dict(row)
        d["key_developments"] = json.loads(d["key_developments"])
        d["key_entities"] = json.loads(d["key_entities"])
        return d

    def get_place_coords(self, name: str) -> tuple[float, float] | None:
        row = self.db.execute(
            "SELECT lat, lng FROM places WHERE LOWER(name) = LOWER(?)", (name,)
        ).fetchone()
        return (row["lat"], row["lng"]) if row else None

    def get_story_map(self) -> list[dict]:
        rows = self.db.execute(
            """
            SELECT s.id AS story_id, s.headline, s.confidence,
                   p.lat, p.lng, p.name AS place_name
            FROM stories s
            JOIN story_entities se ON se.story_id = s.id AND se.type = 'place'
            JOIN places p ON LOWER(p.name) = LOWER(se.name)
            ORDER BY s.updated_at DESC
            """
        ).fetchall()
        return [
            {
                "story_id": r["story_id"],
                "headline": r["headline"],
                "confidence": r["confidence"],
                "lat": r["lat"],
                "lng": r["lng"],
                "place_name": r["place_name"],
            }
            for r in rows
        ]

    # Source profiles

    def get_source_profile(self, source_name: str) -> dict | None:
        row = self.db.execute(
            "SELECT source_name, lean, country, outlet_type FROM source_profiles WHERE source_name = ?",
            (source_name,),
        ).fetchone()
        if row is None:
            return None
        return {
            "source_name": row["source_name"],
            "lean": row["lean"],
            "country": row["country"],
            "outlet_type": row["outlet_type"],
        }

    def get_all_source_profiles(self) -> list[dict]:
        rows = self.db.execute(
            "SELECT source_name, lean, country, outlet_type FROM source_profiles ORDER BY source_name"
        ).fetchall()
        return [
            {
                "source_name": r["source_name"],
                "lean": r["lean"],
                "country": r["country"],
                "outlet_type": r["outlet_type"],
            }
            for r in rows
        ]

    def upsert_source_profile(self, source_name: str, lean: str, country: str, outlet_type: str) -> dict:
        self.db.execute(
            """INSERT INTO source_profiles (source_name, lean, country, outlet_type)
               VALUES (?, ?, ?, ?)
               ON CONFLICT(source_name) DO UPDATE SET
                   lean = excluded.lean,
                   country = excluded.country,
                   outlet_type = excluded.outlet_type""",
            (source_name, lean, country, outlet_type),
        )
        self.db.commit()
        result = self.get_source_profile(source_name)
        assert result is not None
        return result

    def get_digest(self, digest_id: int) -> dict | None:
        row = self.db.execute(
            "SELECT id, generated_at, topics FROM digests WHERE id = ?",
            (digest_id,),
        ).fetchone()
        if not row:
            return None
        d = dict(row)
        d["topics"] = json.loads(d["topics"])
        return d
