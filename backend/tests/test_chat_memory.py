import sqlite3

from app.classifier import build_memory_section
from app.db.init import _apply_migrations, _create_schema
from app.main import _cosine_sim
from app.repository import Repository


def _make_repo() -> Repository:
    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    _create_schema(conn)
    _apply_migrations(conn)
    return Repository(conn)


def test_store_user_message_with_embedding():
    repo = _make_repo()
    repo.store_chat_memory("uuid-1", "user", "What is happening in Ukraine?", [0.1, 0.2, 0.3])
    rows = repo.get_all_chat_memory_user_messages()
    assert len(rows) == 1
    assert rows[0]["content"] == "What is happening in Ukraine?"
    assert rows[0]["session_id"] == "uuid-1"


def test_store_assistant_message_excluded_from_user_query():
    repo = _make_repo()
    repo.store_chat_memory("uuid-1", "user", "Question?", [0.1, 0.2])
    repo.store_chat_memory("uuid-1", "assistant", "Answer!", None)
    rows = repo.get_all_chat_memory_user_messages()
    assert len(rows) == 1
    assert rows[0]["content"] == "Question?"


def test_get_chat_memory_assistant_after():
    repo = _make_repo()
    repo.store_chat_memory("s1", "user", "What about tech?", [0.5, 0.5])
    user_rows = repo.get_all_chat_memory_user_messages()
    user_id = user_rows[0]["id"]
    repo.store_chat_memory("s1", "assistant", "Tech is booming.", None)
    reply = repo.get_chat_memory_assistant_after(user_id, "s1")
    assert reply == "Tech is booming."


def test_get_chat_memory_assistant_after_missing():
    repo = _make_repo()
    repo.store_chat_memory("s1", "user", "Question?", [0.1])
    user_rows = repo.get_all_chat_memory_user_messages()
    user_id = user_rows[0]["id"]
    reply = repo.get_chat_memory_assistant_after(user_id, "s1")
    assert reply is None


def test_clear_chat_memory():
    repo = _make_repo()
    repo.store_chat_memory("s1", "user", "hello", [0.1, 0.2])
    repo.store_chat_memory("s1", "assistant", "hi", None)
    assert len(repo.get_all_chat_memory_user_messages()) == 1
    repo.clear_chat_memory()
    assert len(repo.get_all_chat_memory_user_messages()) == 0


def test_user_message_without_embedding_excluded():
    repo = _make_repo()
    repo.store_chat_memory("s1", "user", "No embedding", None)
    rows = repo.get_all_chat_memory_user_messages()
    assert len(rows) == 0


def test_cosine_sim_identical():
    assert abs(_cosine_sim([1.0, 0.0], [1.0, 0.0]) - 1.0) < 1e-9


def test_cosine_sim_orthogonal():
    assert abs(_cosine_sim([1.0, 0.0], [0.0, 1.0])) < 1e-9


def test_cosine_sim_zero_vector():
    assert _cosine_sim([0.0, 0.0], [1.0, 0.0]) == 0.0


def test_build_memory_section_empty():
    assert build_memory_section([]) == ""


def test_build_memory_section_with_pair():
    result = build_memory_section([{"q": "What happened?", "a": "A lot happened."}])
    assert "MEMORY" in result
    assert "What happened?" in result
    assert "A lot happened." in result


def test_build_memory_section_multiple_pairs():
    pairs = [
        {"q": "Q1", "a": "A1"},
        {"q": "Q2", "a": "A2"},
    ]
    result = build_memory_section(pairs)
    assert "Q1" in result
    assert "A2" in result
