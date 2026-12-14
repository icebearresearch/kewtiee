"""Profile-local Hermes activity. Never record prompts, tool arguments or answers."""
from contextlib import closing
from functools import partial
import hashlib
import json
import sqlite3
import time
from uuid import uuid4

from . import history

HOOKS = ("pre_llm_call", "on_tool_start", "post_tool_call",
         "on_human_input_request", "on_human_input_resolved", "on_session_end")
FINAL = {"done", "error", "stopped"}
TTL = 1800


def category(tool):
    if tool.startswith(("web_", "browser_", "search_web", "image_search")):
        return "search"
    if tool in {"read_file", "search_files", "list_directory", "skill_view", "skills_list",
                "session_search", "vision_analyze", "pdf_read"}:
        return "read"
    if tool in {"terminal", "execute_code", "write_file", "patch", "edit_file",
                "apply_patch", "process", "code_execution"}:
        return "code"
    return "working"


def register_activity(ctx, directory):
    def observe(event, **fields):
        try:
            record(directory(), event, **fields)
        except (OSError, sqlite3.Error, TypeError, ValueError):
            # An observer must never block an agent turn or a human prompt.
            return
    for hook in HOOKS:
        ctx.register_hook(hook, partial(observe, hook))


def record(directory, event, *, session_id=None, turn_id=None, parent_session_id=None,
           tool_name=None, tool_call_id=None, request_id=None, completed=False,
           interrupted=False, failed=False, **_):
    if not session_id or parent_session_id or event not in HOOKS:
        return
    sid = str(session_id)
    turn = str(turn_id or "")
    now = time.time()
    directory.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(directory / "activity.sqlite3", timeout=.08)) as db, db:
        db.row_factory = sqlite3.Row
        db.execute("""CREATE TABLE IF NOT EXISTS tasks(
            id TEXT PRIMARY KEY, session TEXT, turn TEXT, started REAL, updated REAL,
            phase TEXT, calls TEXT, tools INTEGER, preview TEXT, until_time REAL)""")
        db.execute("BEGIN IMMEDIATE")
        db.execute("DELETE FROM tasks WHERE updated < ?", (now - TTL,))
        sql = "SELECT * FROM tasks WHERE session=?"
        args = [sid]
        if turn:
            sql += " AND turn=?"
            args.append(turn)
        row = db.execute(sql + " ORDER BY started DESC LIMIT 1", args).fetchone()
        if event == "pre_llm_call":
            if row and turn:
                return
            db.execute("INSERT INTO tasks VALUES (?,?,?,?,?,?,?,?,?,?)",
                       (uuid4().hex, sid, turn, now, now, "thinking", "{}", 0, "", 0))
            db.execute("DELETE FROM tasks WHERE id IN (SELECT id FROM tasks ORDER BY updated DESC LIMIT -1 OFFSET 64)")
            return
        if not row or row["phase"] in FINAL:
            return
        calls = json.loads(row["calls"])
        tools, preview, until = row["tools"], row["preview"], row["until_time"]
        if event == "on_session_end":
            phase = "stopped" if interrupted else "error" if failed else "done" if completed else "stopped"
            calls.clear()
            until = 0
        else:
            human = event.startswith("on_human_input")
            key = request_id if human else tool_call_id or tool_name
            key = ("wait" if human else "tool") + hashlib.sha256(str(key).encode()).hexdigest()[:16]
            if event == "on_tool_start":
                tools += int(key not in calls)
                preview = calls[key] = category(str(tool_name or ""))
                until = now + 1.1
            elif event == "on_human_input_request":
                calls[key] = "waiting"
            else:
                calls.pop(key, None)
            phase = "waiting" if "waiting" in calls.values() else next(reversed(calls.values()), "thinking")
        db.execute("UPDATE tasks SET updated=?,phase=?,calls=?,tools=?,preview=?,until_time=? WHERE id=?",
                   (now, phase, json.dumps(calls), tools, preview, until, row["id"]))


def snapshot(directory):
    path = directory / "activity.sqlite3"
    now = time.time()
    tasks = []
    if path.exists():
        with closing(sqlite3.connect(path, timeout=.15)) as db:
            db.row_factory = sqlite3.Row
            for row in db.execute("SELECT * FROM tasks WHERE updated>=? ORDER BY updated DESC", (now - TTL,)):
                phase = row["phase"]
                if phase == "thinking" and row["until_time"] > now:
                    phase = row["preview"]
                tasks.append({"id": row["id"], "phase": phase, "tools": row["tools"],
                              "seconds": round((row["updated"] if phase in FINAL else now) - row["started"]),
                              "age": max(0, now - row["updated"])})
    return {"tasks": tasks}


def detail(directory, task_id):
    # Only a clicked notification can resolve its own final answer. Never
    # accept a caller-supplied Hermes session or open another profile.
    if not isinstance(task_id, str) or len(task_id) != 32:
        raise ValueError("Invalid activity.")
    with closing(sqlite3.connect(directory / "activity.sqlite3", timeout=.15)) as db:
        db.row_factory = sqlite3.Row
        row = db.execute("SELECT * FROM tasks WHERE id=? AND updated>=?", (task_id, time.time() - TTL)).fetchone()
    if not row or row["phase"] != "done" or directory.parent.name != "plugin-data" or directory.name != "kewtiee":
        return {}
    try:
        with history.hermes(directory.parent.parent) as native:
            from persistence.conversation.messages import TranscriptRead, TranscriptView
            page = native.messages.read_transcript_page(row["session"], TranscriptRead(
                view=TranscriptView.DISPLAY, include_lineage=False, latest=True, limit=128, tool_preview_chars=1))
            for msg in reversed(page.rows):
                if (row["started"] <= msg.timestamp <= row["updated"] and msg.role == "assistant"
                        and not msg.tool_calls and not msg.observed and not msg.compressed_summary
                        and isinstance(msg.content, str) and msg.content.strip()):
                    return {"answer": msg.content[:4000]}
    except history.HistoryUnavailable:
        pass
    return {}
