import logging
import sqlite3
from pathlib import Path

log = logging.getLogger(__name__)

SCHEMA_VERSION = 27

_conn: sqlite3.Connection | None = None
_vec_available: bool = False


def get_db() -> sqlite3.Connection:
    if _conn is None:
        raise RuntimeError("Database not initialized — call init_db() first")
    return _conn


def is_vec_available() -> bool:
    return _vec_available


def init_db(db_path: str) -> sqlite3.Connection:
    global _conn, _vec_available
    Path(db_path).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path, check_same_thread=False)
    conn.row_factory = sqlite3.Row

    # Attempt to load sqlite-vec for semantic search (optional — graceful degradation)
    try:
        import sqlite_vec  # type: ignore[import]
        conn.enable_load_extension(True)
        sqlite_vec.load(conn)
        conn.enable_load_extension(False)
        _vec_available = True
        log.info("sqlite-vec extension loaded — semantic search enabled")
    except Exception as exc:
        _vec_available = False
        log.warning("sqlite-vec not available (%s) — semantic search disabled, FTS fallback active", exc)

    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    _create_schema(conn)
    _apply_migrations(conn)
    _conn = conn
    return conn


def _create_schema(conn: sqlite3.Connection) -> None:
    conn.executescript("""
        CREATE TABLE IF NOT EXISTS schema_version (
            version INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS watchlist (
            id            INTEGER PRIMARY KEY AUTOINCREMENT,
            name          TEXT    NOT NULL,
            keywords      TEXT    NOT NULL DEFAULT '[]',
            must_include  TEXT    NOT NULL DEFAULT '[]',
            exclude       TEXT    NOT NULL DEFAULT '[]',
            enabled       INTEGER NOT NULL DEFAULT 1,
            created_at    TEXT    NOT NULL,
            custom_feeds  TEXT    NOT NULL DEFAULT '[]',
            slack_channel TEXT    NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS stories (
            id               INTEGER PRIMARY KEY AUTOINCREMENT,
            headline         TEXT    NOT NULL,
            source_count     INTEGER NOT NULL DEFAULT 1,
            confidence       TEXT    NOT NULL DEFAULT 'unconfirmed',
            story_type       TEXT    NOT NULL DEFAULT 'news',
            social_count     INTEGER NOT NULL DEFAULT 0,
            first_seen_at    TEXT    NOT NULL,
            updated_at       TEXT    NOT NULL,
            matched_watchlist_ids TEXT NOT NULL DEFAULT '[]',
            classifier_cache        TEXT,
            classifier_source_count INTEGER,
            trust_score             REAL    NOT NULL DEFAULT 0,
            slack_thread_ts         TEXT,
            is_embargo_release      INTEGER NOT NULL DEFAULT 0,
            source_diversity        REAL    NOT NULL DEFAULT 1,
            has_contradiction       INTEGER NOT NULL DEFAULT 0,
            contradiction_summary   TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_stories_updated_at ON stories(updated_at);

        CREATE TABLE IF NOT EXISTS items (
            id                   TEXT    PRIMARY KEY,
            source               TEXT    NOT NULL,
            source_name          TEXT    NOT NULL,
            title                TEXT    NOT NULL,
            text                 TEXT,
            url                  TEXT    NOT NULL UNIQUE,
            author               TEXT,
            published_at         TEXT,
            seen_at              TEXT    NOT NULL,
            latency_seconds      REAL,
            matched_watchlist_ids TEXT   NOT NULL DEFAULT '[]',
            matched_keywords      TEXT   NOT NULL DEFAULT '[]',
            story_id             INTEGER REFERENCES stories(id)
        );

        CREATE INDEX IF NOT EXISTS idx_items_story_id ON items(story_id);
        CREATE INDEX IF NOT EXISTS idx_items_seen_at  ON items(seen_at);

        CREATE TABLE IF NOT EXISTS settings (
            key   TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS story_entities (
            story_id INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
            name     TEXT    NOT NULL,
            type     TEXT    NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_story_entities_story_id ON story_entities(story_id);

        CREATE TABLE IF NOT EXISTS story_events (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            story_id    INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
            event_type  TEXT    NOT NULL,
            detail      TEXT,
            occurred_at TEXT    NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_story_events_story_id ON story_events(story_id);

        CREATE TABLE IF NOT EXISTS slack_webhooks (
            alert_type TEXT PRIMARY KEY,
            url        TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS story_tags (
            story_id INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
            tag      TEXT    NOT NULL,
            created_at TEXT  NOT NULL,
            PRIMARY KEY (story_id, tag)
        );

        CREATE INDEX IF NOT EXISTS idx_story_tags_story_id ON story_tags(story_id);
        CREATE INDEX IF NOT EXISTS idx_story_tags_tag ON story_tags(tag);

        CREATE VIRTUAL TABLE IF NOT EXISTS stories_fts USING fts5(
            headline,
            content='stories',
            content_rowid='id'
        );

        CREATE VIRTUAL TABLE IF NOT EXISTS items_fts USING fts5(
            title,
            text,
            content='items',
            content_rowid='rowid'
        );

        CREATE TABLE IF NOT EXISTS story_embeddings (
            story_id    INTEGER PRIMARY KEY REFERENCES stories(id) ON DELETE CASCADE,
            embedding   BLOB    NOT NULL,
            model       TEXT    NOT NULL,
            dim         INTEGER NOT NULL,
            embedded_at TEXT    NOT NULL
        );

        CREATE TABLE IF NOT EXISTS chat_sessions (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            title      TEXT    NOT NULL DEFAULT 'New conversation',
            created_at TEXT    NOT NULL,
            updated_at TEXT    NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_chat_sessions_updated_at ON chat_sessions(updated_at);

        CREATE TABLE IF NOT EXISTS chat_messages (
            id               INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id       INTEGER NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
            role             TEXT    NOT NULL,
            content          TEXT    NOT NULL,
            sources          TEXT    NOT NULL DEFAULT '[]',
            retrieval_method TEXT    NOT NULL DEFAULT '',
            created_at       TEXT    NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_chat_messages_session_id ON chat_messages(session_id);

        CREATE TABLE IF NOT EXISTS digests (
            id           INTEGER PRIMARY KEY AUTOINCREMENT,
            generated_at TEXT    NOT NULL,
            topics       TEXT    NOT NULL DEFAULT '[]'
        );

        CREATE INDEX IF NOT EXISTS idx_digests_generated_at ON digests(generated_at);

        CREATE TABLE IF NOT EXISTS sitreps (
            id                    INTEGER PRIMARY KEY AUTOINCREMENT,
            generated_at          TEXT    NOT NULL,
            watchlist_id          INTEGER,
            watchlist_name        TEXT    NOT NULL DEFAULT '',
            days                  INTEGER NOT NULL DEFAULT 7,
            situation             TEXT    NOT NULL DEFAULT '',
            key_developments      TEXT    NOT NULL DEFAULT '[]',
            key_entities          TEXT    NOT NULL DEFAULT '[]',
            confidence_assessment TEXT    NOT NULL DEFAULT '',
            gaps                  TEXT    NOT NULL DEFAULT '',
            recommended_focus     TEXT    NOT NULL DEFAULT '',
            story_count           INTEGER NOT NULL DEFAULT 0
        );

        CREATE INDEX IF NOT EXISTS idx_sitreps_generated_at ON sitreps(generated_at);

        CREATE TABLE IF NOT EXISTS places (
            name TEXT PRIMARY KEY,
            lat  REAL NOT NULL,
            lng  REAL NOT NULL
        );

        CREATE TABLE IF NOT EXISTS source_profiles (
            source_name TEXT PRIMARY KEY,
            lean        TEXT NOT NULL DEFAULT '',
            country     TEXT NOT NULL DEFAULT '',
            outlet_type TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS chat_memory (
            id         INTEGER PRIMARY KEY,
            session_id TEXT    NOT NULL,
            role       TEXT    NOT NULL,
            content    TEXT    NOT NULL,
            embedding  TEXT,
            created_at TEXT    NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_chat_memory_session_id ON chat_memory(session_id);
    """)
    # Seed version if table is empty
    cur = conn.execute("SELECT COUNT(*) FROM schema_version")
    if cur.fetchone()[0] == 0:
        conn.execute("INSERT INTO schema_version VALUES (?)", (0,))
    # Seed slack_webhooks rows for fresh databases
    for _alert_type in ("breaking", "digest", "cold_story", "trend", "silence"):
        conn.execute(
            "INSERT OR IGNORE INTO slack_webhooks (alert_type, url) VALUES (?, '')",
            (_alert_type,),
        )
    # Seed major world capitals for geographic story map
    _CAPITAL_SEEDS = [
        ("Washington", 38.8951, -77.0364),
        ("London", 51.5074, -0.1278),
        ("Paris", 48.8566, 2.3522),
        ("Berlin", 52.5200, 13.4050),
        ("Moscow", 55.7558, 37.6176),
        ("Beijing", 39.9042, 116.4074),
        ("Tokyo", 35.6762, 139.6503),
        ("New Delhi", 28.6139, 77.2090),
        ("Canberra", -35.2802, 149.1310),
        ("Brasilia", -15.7975, -47.8919),
        ("Ottawa", 45.4215, -75.6919),
        ("Ankara", 39.9334, 32.8597),
        ("Riyadh", 24.7136, 46.6753),
        ("Nairobi", -1.2921, 36.8219),
        ("Cairo", 30.0444, 31.2357),
        ("Buenos Aires", -34.6037, -58.3816),
        ("Mexico City", 19.4326, -99.1332),
        ("Seoul", 37.5665, 126.9780),
        ("Jakarta", -6.2088, 106.8456),
        ("Kyiv", 50.4501, 30.5234),
        ("Tehran", 35.6892, 51.3890),
        ("Islamabad", 33.6844, 73.0479),
        ("Pretoria", -25.7461, 28.1881),
        ("Rome", 41.9028, 12.4964),
        ("Madrid", 40.4168, -3.7038),
    ]
    for _name, _lat, _lng in _CAPITAL_SEEDS:
        conn.execute(
            "INSERT OR IGNORE INTO places (name, lat, lng) VALUES (?, ?, ?)",
            (_name, _lat, _lng),
        )
    # Seed source bias profiles for common outlets
    _PROFILE_SEEDS = [
        ("Reuters",         "centre",        "GB", "wire"),
        ("AP",              "centre",        "US", "wire"),
        ("BBC World",       "centre-left",   "GB", "broadcast"),
        ("BBC Top Stories", "centre-left",   "GB", "broadcast"),
        ("Fox News",        "right",         "US", "broadcast"),
        ("CNN",             "centre-left",   "US", "broadcast"),
        ("MSNBC",           "left",          "US", "broadcast"),
        ("The Guardian",    "left",          "GB", "newspaper"),
        ("NPR News",        "centre-left",   "US", "broadcast"),
        ("Al Jazeera",      "centre",        "QA", "broadcast"),
        ("Deutsche Welle",  "centre",        "DE", "broadcast"),
        ("France 24",       "centre",        "FR", "broadcast"),
        ("ABC News",        "centre-left",   "US", "broadcast"),
        ("CBS News",        "centre-left",   "US", "broadcast"),
        ("Sky News",        "centre",        "GB", "broadcast"),
    ]
    for _sn, _lean, _country, _otype in _PROFILE_SEEDS:
        conn.execute(
            "INSERT OR IGNORE INTO source_profiles (source_name, lean, country, outlet_type) VALUES (?, ?, ?, ?)",
            (_sn, _lean, _country, _otype),
        )
    conn.commit()


def _apply_migrations(conn: sqlite3.Connection) -> None:
    cur = conn.execute("SELECT version FROM schema_version")
    row = cur.fetchone()
    version = row[0] if row else 0

    if version < 2:
        # subreddits column was added here, removed in v3 — just bump version
        conn.execute("UPDATE schema_version SET version = 2")
        conn.commit()
        version = 2

    if version < 3:
        existing = {row[1] for row in conn.execute("PRAGMA table_info(watchlist)").fetchall()}
        if "subreddits" in existing:
            conn.execute("ALTER TABLE watchlist DROP COLUMN subreddits")
        conn.execute("UPDATE schema_version SET version = 3")
        conn.commit()
        version = 3

    if version < 4:
        existing = {row[1] for row in conn.execute("PRAGMA table_info(stories)").fetchall()}
        if "trust_score" not in existing:
            conn.execute("ALTER TABLE stories ADD COLUMN trust_score REAL NOT NULL DEFAULT 0")
        conn.execute("UPDATE schema_version SET version = 4")
        conn.commit()
        version = 4

    if version < 5:
        existing = {row[1] for row in conn.execute("PRAGMA table_info(stories)").fetchall()}
        if "classifier_source_count" not in existing:
            conn.execute("ALTER TABLE stories ADD COLUMN classifier_source_count INTEGER")
        conn.execute("UPDATE schema_version SET version = 5")
        conn.commit()
        version = 5

    if version < 6:
        existing = {row[1] for row in conn.execute("PRAGMA table_info(items)").fetchall()}
        if "matched_keywords" not in existing:
            conn.execute(
                "ALTER TABLE items ADD COLUMN matched_keywords TEXT NOT NULL DEFAULT '[]'"
            )
        conn.execute("UPDATE schema_version SET version = 6")
        conn.commit()
        version = 6

    if version < 7:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS story_entities (
                story_id INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
                name     TEXT    NOT NULL,
                type     TEXT    NOT NULL
            )
        """)
        existing_idx = {row[1] for row in conn.execute("PRAGMA index_list(story_entities)").fetchall()}
        if "idx_story_entities_story_id" not in existing_idx:
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_story_entities_story_id ON story_entities(story_id)"
            )
        conn.execute("UPDATE schema_version SET version = 7")
        conn.commit()
        version = 7

    if version < 8:
        existing = {row[1] for row in conn.execute("PRAGMA table_info(watchlist)").fetchall()}
        if "custom_feeds" not in existing:
            conn.execute(
                "ALTER TABLE watchlist ADD COLUMN custom_feeds TEXT NOT NULL DEFAULT '[]'"
            )
        conn.execute("UPDATE schema_version SET version = 8")
        conn.commit()
        version = 8

    if version < 9:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS story_events (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                story_id    INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
                event_type  TEXT    NOT NULL,
                detail      TEXT,
                occurred_at TEXT    NOT NULL
            )
        """)
        existing_idx = {row[1] for row in conn.execute("PRAGMA index_list(story_events)").fetchall()}
        if "idx_story_events_story_id" not in existing_idx:
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_story_events_story_id ON story_events(story_id)"
            )
        conn.execute("UPDATE schema_version SET version = 9")
        conn.commit()
        version = 9

    if version < 10:
        existing = {row[1] for row in conn.execute("PRAGMA table_info(watchlist)").fetchall()}
        if "slack_channel" not in existing:
            conn.execute(
                "ALTER TABLE watchlist ADD COLUMN slack_channel TEXT NOT NULL DEFAULT ''"
            )
        conn.execute("UPDATE schema_version SET version = 10")
        conn.commit()
        version = 10

    if version < 11:
        existing = {row[1] for row in conn.execute("PRAGMA table_info(stories)").fetchall()}
        if "slack_thread_ts" not in existing:
            conn.execute("ALTER TABLE stories ADD COLUMN slack_thread_ts TEXT")
        conn.execute("UPDATE schema_version SET version = 11")
        conn.commit()
        version = 11

    if version < 12:
        existing = {row[1] for row in conn.execute("PRAGMA table_info(stories)").fetchall()}
        if "is_embargo_release" not in existing:
            conn.execute(
                "ALTER TABLE stories ADD COLUMN is_embargo_release INTEGER NOT NULL DEFAULT 0"
            )
        conn.execute("UPDATE schema_version SET version = 12")
        conn.commit()
        version = 12

    if version < 13:
        existing = {row[1] for row in conn.execute("PRAGMA table_info(stories)").fetchall()}
        if "source_diversity" not in existing:
            conn.execute(
                "ALTER TABLE stories ADD COLUMN source_diversity REAL NOT NULL DEFAULT 1"
            )
        conn.execute("UPDATE schema_version SET version = 13")
        conn.commit()
        version = 13

    if version < 14:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS slack_webhooks (
                alert_type TEXT PRIMARY KEY,
                url        TEXT NOT NULL DEFAULT ''
            )
        """)
        for alert_type in ("breaking", "digest", "cold_story", "trend", "silence"):
            conn.execute(
                "INSERT OR IGNORE INTO slack_webhooks (alert_type, url) VALUES (?, '')",
                (alert_type,),
            )
        conn.execute("UPDATE schema_version SET version = 14")
        conn.commit()
        version = 14

    if version < 15:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS story_tags (
                story_id   INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
                tag        TEXT    NOT NULL,
                created_at TEXT    NOT NULL,
                PRIMARY KEY (story_id, tag)
            )
        """)
        for idx_name, idx_sql in [
            ("idx_story_tags_story_id", "CREATE INDEX IF NOT EXISTS idx_story_tags_story_id ON story_tags(story_id)"),
            ("idx_story_tags_tag", "CREATE INDEX IF NOT EXISTS idx_story_tags_tag ON story_tags(tag)"),
        ]:
            existing_idx = {row[1] for row in conn.execute("PRAGMA index_list(story_tags)").fetchall()}
            if idx_name not in existing_idx:
                conn.execute(idx_sql)
        conn.execute("UPDATE schema_version SET version = 15")
        conn.commit()
        version = 15

    if version < 16:
        conn.executescript("""
            CREATE VIRTUAL TABLE IF NOT EXISTS stories_fts USING fts5(
                headline,
                content='stories',
                content_rowid='id'
            );

            CREATE VIRTUAL TABLE IF NOT EXISTS items_fts USING fts5(
                title,
                text,
                content='items',
                content_rowid='rowid'
            );

            CREATE TRIGGER IF NOT EXISTS stories_fts_insert AFTER INSERT ON stories BEGIN
                INSERT INTO stories_fts(rowid, headline) VALUES (new.id, new.headline);
            END;
            CREATE TRIGGER IF NOT EXISTS stories_fts_update AFTER UPDATE ON stories BEGIN
                INSERT INTO stories_fts(stories_fts, rowid, headline) VALUES ('delete', old.id, old.headline);
                INSERT INTO stories_fts(rowid, headline) VALUES (new.id, new.headline);
            END;
            CREATE TRIGGER IF NOT EXISTS stories_fts_delete AFTER DELETE ON stories BEGIN
                INSERT INTO stories_fts(stories_fts, rowid, headline) VALUES ('delete', old.id, old.headline);
            END;

            CREATE TRIGGER IF NOT EXISTS items_fts_insert AFTER INSERT ON items BEGIN
                INSERT INTO items_fts(rowid, title, text) VALUES (new.rowid, new.title, COALESCE(new.text, ''));
            END;
            CREATE TRIGGER IF NOT EXISTS items_fts_delete AFTER DELETE ON items BEGIN
                INSERT INTO items_fts(items_fts, rowid, title, text) VALUES ('delete', old.rowid, old.title, COALESCE(old.text, ''));
            END;
        """)
        # Backfill existing data into FTS tables
        conn.execute("INSERT INTO stories_fts(rowid, headline) SELECT id, headline FROM stories")
        conn.execute("INSERT INTO items_fts(rowid, title, text) SELECT rowid, title, COALESCE(text, '') FROM items")
        conn.execute("UPDATE schema_version SET version = 16")
        conn.commit()
        version = 16

    if version < 17:
        conn.executescript("""
            CREATE TABLE IF NOT EXISTS entity_enrichments (
                entity_name       TEXT    PRIMARY KEY,
                entity_type       TEXT    NOT NULL DEFAULT '',
                wikipedia_title   TEXT    NOT NULL DEFAULT '',
                wikipedia_summary TEXT    NOT NULL DEFAULT '',
                wikipedia_image   TEXT    NOT NULL DEFAULT '',
                wikipedia_url     TEXT    NOT NULL DEFAULT '',
                ddg_abstract      TEXT    NOT NULL DEFAULT '',
                ddg_image         TEXT    NOT NULL DEFAULT '',
                ai_brief          TEXT    NOT NULL DEFAULT '',
                fetched_at        TEXT    NOT NULL DEFAULT '',
                ai_generated_at   TEXT    NOT NULL DEFAULT ''
            );
        """)
        conn.execute("UPDATE schema_version SET version = 17")
        conn.commit()
        version = 17

    if version < 18:
        existing = {row[1] for row in conn.execute("PRAGMA table_info(stories)").fetchall()}
        if "story_type" not in existing:
            conn.execute(
                "ALTER TABLE stories ADD COLUMN story_type TEXT NOT NULL DEFAULT 'news'"
            )
        if "social_count" not in existing:
            conn.execute(
                "ALTER TABLE stories ADD COLUMN social_count INTEGER NOT NULL DEFAULT 0"
            )
        # Back-fill: stories whose only sources are social → mark as social
        conn.execute("""
            UPDATE stories SET story_type = 'social'
            WHERE id NOT IN (
                SELECT DISTINCT story_id FROM items
                WHERE source NOT IN ('bluesky', 'mastodon', 'wikipedia')
                  AND story_id IS NOT NULL
            )
        """)
        conn.execute("UPDATE schema_version SET version = 18")
        conn.commit()
        version = 18

    if version < 19:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS story_embeddings (
                story_id    INTEGER PRIMARY KEY REFERENCES stories(id) ON DELETE CASCADE,
                embedding   BLOB    NOT NULL,
                model       TEXT    NOT NULL,
                dim         INTEGER NOT NULL,
                embedded_at TEXT    NOT NULL
            )
        """)
        conn.execute("UPDATE schema_version SET version = 19")
        conn.commit()
        version = 19

    if version < 20:
        conn.executescript("""
            CREATE TABLE IF NOT EXISTS chat_sessions (
                id         INTEGER PRIMARY KEY AUTOINCREMENT,
                title      TEXT    NOT NULL DEFAULT 'New conversation',
                created_at TEXT    NOT NULL,
                updated_at TEXT    NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_chat_sessions_updated_at ON chat_sessions(updated_at);
            CREATE TABLE IF NOT EXISTS chat_messages (
                id               INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id       INTEGER NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
                role             TEXT    NOT NULL,
                content          TEXT    NOT NULL,
                sources          TEXT    NOT NULL DEFAULT '[]',
                retrieval_method TEXT    NOT NULL DEFAULT '',
                created_at       TEXT    NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_chat_messages_session_id ON chat_messages(session_id);
        """)
        conn.execute("UPDATE schema_version SET version = 20")
        conn.commit()
        version = 20

    if version < 21:
        conn.executescript("""
            CREATE TABLE IF NOT EXISTS digests (
                id           INTEGER PRIMARY KEY AUTOINCREMENT,
                generated_at TEXT    NOT NULL,
                topics       TEXT    NOT NULL DEFAULT '[]'
            );
            CREATE INDEX IF NOT EXISTS idx_digests_generated_at ON digests(generated_at);
        """)
        conn.execute("UPDATE schema_version SET version = 21")
        conn.commit()
        version = 21

    if version < 22:
        conn.executescript("""
            CREATE TABLE IF NOT EXISTS sitreps (
                id                    INTEGER PRIMARY KEY AUTOINCREMENT,
                generated_at          TEXT    NOT NULL,
                watchlist_id          INTEGER,
                watchlist_name        TEXT    NOT NULL DEFAULT '',
                days                  INTEGER NOT NULL DEFAULT 7,
                situation             TEXT    NOT NULL DEFAULT '',
                key_developments      TEXT    NOT NULL DEFAULT '[]',
                key_entities          TEXT    NOT NULL DEFAULT '[]',
                confidence_assessment TEXT    NOT NULL DEFAULT '',
                gaps                  TEXT    NOT NULL DEFAULT '',
                recommended_focus     TEXT    NOT NULL DEFAULT '',
                story_count           INTEGER NOT NULL DEFAULT 0
            );
            CREATE INDEX IF NOT EXISTS idx_sitreps_generated_at ON sitreps(generated_at);
        """)
        conn.execute("UPDATE schema_version SET version = 22")
        conn.commit()
        version = 22

    if version < 23:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS places (
                name TEXT PRIMARY KEY,
                lat  REAL NOT NULL,
                lng  REAL NOT NULL
            )
        """)
        _CAPITAL_SEEDS_23 = [
            ("Washington", 38.8951, -77.0364),
            ("London", 51.5074, -0.1278),
            ("Paris", 48.8566, 2.3522),
            ("Berlin", 52.5200, 13.4050),
            ("Moscow", 55.7558, 37.6176),
            ("Beijing", 39.9042, 116.4074),
            ("Tokyo", 35.6762, 139.6503),
            ("New Delhi", 28.6139, 77.2090),
            ("Canberra", -35.2802, 149.1310),
            ("Brasilia", -15.7975, -47.8919),
            ("Ottawa", 45.4215, -75.6919),
            ("Ankara", 39.9334, 32.8597),
            ("Riyadh", 24.7136, 46.6753),
            ("Nairobi", -1.2921, 36.8219),
            ("Cairo", 30.0444, 31.2357),
            ("Buenos Aires", -34.6037, -58.3816),
            ("Mexico City", 19.4326, -99.1332),
            ("Seoul", 37.5665, 126.9780),
            ("Jakarta", -6.2088, 106.8456),
            ("Kyiv", 50.4501, 30.5234),
            ("Tehran", 35.6892, 51.3890),
            ("Islamabad", 33.6844, 73.0479),
            ("Pretoria", -25.7461, 28.1881),
            ("Rome", 41.9028, 12.4964),
            ("Madrid", 40.4168, -3.7038),
        ]
        for _name, _lat, _lng in _CAPITAL_SEEDS_23:
            conn.execute(
                "INSERT OR IGNORE INTO places (name, lat, lng) VALUES (?, ?, ?)",
                (_name, _lat, _lng),
            )
        conn.execute("UPDATE schema_version SET version = 23")
        conn.commit()
        version = 23

    if version < 24:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS source_profiles (
                source_name TEXT PRIMARY KEY,
                lean        TEXT NOT NULL DEFAULT '',
                country     TEXT NOT NULL DEFAULT '',
                outlet_type TEXT NOT NULL DEFAULT ''
            )
        """)
        _PROFILE_SEEDS_24 = [
            ("Reuters",         "centre",        "GB", "wire"),
            ("AP",              "centre",        "US", "wire"),
            ("BBC World",       "centre-left",   "GB", "broadcast"),
            ("BBC Top Stories", "centre-left",   "GB", "broadcast"),
            ("Fox News",        "right",         "US", "broadcast"),
            ("CNN",             "centre-left",   "US", "broadcast"),
            ("MSNBC",           "left",          "US", "broadcast"),
            ("The Guardian",    "left",          "GB", "newspaper"),
            ("NPR News",        "centre-left",   "US", "broadcast"),
            ("Al Jazeera",      "centre",        "QA", "broadcast"),
            ("Deutsche Welle",  "centre",        "DE", "broadcast"),
            ("France 24",       "centre",        "FR", "broadcast"),
            ("ABC News",        "centre-left",   "US", "broadcast"),
            ("CBS News",        "centre-left",   "US", "broadcast"),
            ("Sky News",        "centre",        "GB", "broadcast"),
        ]
        for _sn, _lean, _country, _otype in _PROFILE_SEEDS_24:
            conn.execute(
                "INSERT OR IGNORE INTO source_profiles (source_name, lean, country, outlet_type) VALUES (?, ?, ?, ?)",
                (_sn, _lean, _country, _otype),
            )
        conn.execute("UPDATE schema_version SET version = 24")
        conn.commit()
        version = 24

    if version < 25:
        existing = {row[1] for row in conn.execute("PRAGMA table_info(stories)").fetchall()}
        if "has_contradiction" not in existing:
            conn.execute(
                "ALTER TABLE stories ADD COLUMN has_contradiction INTEGER NOT NULL DEFAULT 0"
            )
        if "contradiction_summary" not in existing:
            conn.execute(
                "ALTER TABLE stories ADD COLUMN contradiction_summary TEXT"
            )
        conn.execute("UPDATE schema_version SET version = 25")
        conn.commit()
        version = 25

    if version < 26:
        # story_events table already created in v9; ensure index exists (idempotent)
        conn.execute("""
            CREATE INDEX IF NOT EXISTS idx_story_events_story_id ON story_events(story_id)
        """)
        conn.execute("UPDATE schema_version SET version = 26")
        conn.commit()
        version = 26

    if version < 27:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS chat_memory (
                id         INTEGER PRIMARY KEY,
                session_id TEXT    NOT NULL,
                role       TEXT    NOT NULL,
                content    TEXT    NOT NULL,
                embedding  TEXT,
                created_at TEXT    NOT NULL DEFAULT (datetime('now'))
            )
        """)
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_chat_memory_session_id ON chat_memory(session_id)"
        )
        conn.execute("UPDATE schema_version SET version = 27")
        conn.commit()
        version = 27

    if version < SCHEMA_VERSION:
        conn.execute("UPDATE schema_version SET version = ?", (SCHEMA_VERSION,))
        conn.commit()
