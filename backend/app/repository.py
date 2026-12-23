import json
import sqlite3
from datetime import UTC, datetime, timedelta
from typing import Any, TypedDict

from .db.init import get_db
from .models import AppSettings, ItemResponse, StoryResponse, StoryWithItems, WatchlistEntry

# ── Default settings ───────────────────────────────────────────────────────────

DEFAULT_SETTINGS: dict[str, Any] = {
    "mode": "standard",
    "ai_provider": "gemini",
    "ai_model": "gemini-2.0-flash",
    "ai_daily_call_cap": 100,
    "ai_min_sources": 2,
    "prune_days": 14,
    "contact_email": "",
    "sources": {
        "rss_news": {
            "enabled": True,
            "poll_interval": 300,
            "feeds": [
                {"name": "BBC World", "url": "http://feeds.bbci.co.uk/news/world/rss.xml"},
                {"name": "The Guardian", "url": "https://www.theguardian.com/world/rss"},
                {"name": "Al Jazeera", "url": "https://www.aljazeera.com/xml/rss/all.xml"},
                {"name": "NPR News", "url": "https://feeds.npr.org/1001/rss.xml"},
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
    },
}

SOURCE_TRUST: dict[str, float] = {
    "Reuters": 1.0,
    "AP": 1.0,
    "BBC": 0.9,
    "Guardian": 0.8,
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


def _row_to_story(row: sqlite3.Row, conn: sqlite3.Connection | None = None) -> StoryResponse:
    cache = row["classifier_cache"]
    entities = _fetch_entities(row["id"], conn) if conn is not None else []
    tags = _fetch_tags(row["id"], conn) if conn is not None else []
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
        is_social = source in ("bluesky", "mastodon", "wikipedia")
        confidence = "unconfirmed" if is_social else "unconfirmed"
        cur = self.db.execute(
            """INSERT INTO stories
               (headline, source_count, confidence, first_seen_at, updated_at, matched_watchlist_ids)
               VALUES (?, 1, ?, ?, ?, ?)""",
            (headline, confidence, first_seen_at, first_seen_at,
             json.dumps(matched_watchlist_ids)),
        )
        self.db.commit()
        story = self.get_story(cur.lastrowid)  # type: ignore[arg-type]
        assert story is not None
        return story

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
        has_non_social = False
        for row in rows:
            source_names.add(row["source_name"])
            if row["source"] not in ("bluesky", "mastodon", "wikipedia"):
                has_non_social = True

        count = len(source_names)
        if not has_non_social:
            confidence = "unconfirmed"
        elif count >= 3:
            confidence = "widely_reported"
        elif count >= 2:
            confidence = "multiple"
        else:
            confidence = "unconfirmed"

        # Union of watchlist ids
        wl_rows = self.db.execute(
            "SELECT matched_watchlist_ids FROM items WHERE story_id = ?", (story_id,)
        ).fetchall()
        wl_ids: set[int] = set()
        for r in wl_rows:
            wl_ids.update(json.loads(r["matched_watchlist_ids"]))

        trust_score = sum(SOURCE_TRUST.get(name, 0.5) for name in source_names)
        total_items = len(rows)
        source_diversity = count / total_items if total_items > 0 else 1.0

        self.db.execute(
            """UPDATE stories
               SET source_count = ?, confidence = ?, updated_at = ?, matched_watchlist_ids = ?,
                   trust_score = ?, source_diversity = ?
               WHERE id = ?""",
            (count, confidence, _now_iso(), json.dumps(sorted(wl_ids)), trust_score, source_diversity, story_id),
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

    def get_cold_widely_reported_stories(self, before_iso: str) -> list[StoryResponse]:
        """Stories with confidence='widely_reported' whose updated_at is older than before_iso."""
        rows = self.db.execute(
            "SELECT * FROM stories WHERE confidence = 'widely_reported' AND updated_at < ?",
            (before_iso,),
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
        # Merge defaults for any missing keys
        merged = {**DEFAULT_SETTINGS, **data}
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
            "UPDATE stories SET classifier_cache = ?, classifier_source_count = ? WHERE id = ?",
            (json.dumps(result), source_count, story_id),
        )
        self.db.execute("DELETE FROM story_entities WHERE story_id = ?", (story_id,))
        for entity in result.get("entities", []):
            name = entity.get("name", "")
            etype = entity.get("type", "")
            if name and etype:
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
            SELECT se.name, se.type,
                   COUNT(DISTINCT se.story_id) AS story_count,
                   GROUP_CONCAT(DISTINCT se.story_id) AS story_ids_str
            FROM story_entities se
            JOIN stories s ON s.id = se.story_id
            WHERE se.type IN ('person', 'org')
              AND s.updated_at >= ?
            GROUP BY se.name, se.type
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
            result.append({
                "id": row["id"],
                "headline": row["headline"],
                "confidence": row["confidence"],
                "first_seen_at": row["first_seen_at"],
                "updated_at": row["updated_at"],
                "source_count": row["source_count"],
                "events": events,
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

    def search_stories(
        self,
        query: str,
        watchlist_id: int | None = None,
        from_date: str | None = None,
        to_date: str | None = None,
        limit: int = 50,
    ) -> list[StoryResponse]:
        """Full-text search across story headlines and item titles/bodies."""
        q = query.strip()
        if not q:
            return []

        # Search story headlines via FTS
        headline_rows = self.db.execute(
            "SELECT rowid FROM stories_fts WHERE stories_fts MATCH ? ORDER BY rank LIMIT ?",
            (q, limit),
        ).fetchall()
        story_ids_from_headlines = {r[0] for r in headline_rows}

        # Search item titles/bodies via FTS, map back to story_ids
        item_rows = self.db.execute(
            "SELECT i.story_id FROM items i "
            "JOIN items_fts f ON f.rowid = i.rowid "
            "WHERE items_fts MATCH ? AND i.story_id IS NOT NULL LIMIT ?",
            (q, limit),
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
