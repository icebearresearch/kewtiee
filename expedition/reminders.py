"""One-time desktop reminders shared by Hermes tools and Yuki's chat."""
from contextlib import closing
from datetime import datetime, timedelta
import re
import sqlite3
import time
import uuid


def parse_time(when, now):
    """Resolve a relative delay or a local wall clock, rejecting ambiguous input."""
    if not isinstance(when, str):
        raise ValueError("Enter a time.")
    when = when.strip().lower()
    trailing = re.fullmatch(r"((?:at )?\d[^ ]*(?: [ap]m)?) (today|tomorrow)", when)
    if trailing:
        when = f"{trailing[2]} {trailing[1]}"
    delay = re.fullmatch(r"(?:in )?([1-9]\d{0,5})\s*(m|min|mins|minutes?|h|hrs?|hours?|d|days?)", when)
    if delay:
        seconds = int(delay[1]) * {"m": 60, "h": 3600, "d": 86400}[delay[2][0]]
        if seconds > 366 * 86400:
            raise ValueError("Choose a time within a year.")
        return now + seconds
    match = re.fullmatch(r"(?:(today|tomorrow|\d{4}-\d\d-\d\d) )?(?:at )?(\d{1,2})(?::(\d\d))?\s*(am|pm)?", when)
    if not match:
        raise ValueError("Use a time like 18:30 or tomorrow at 9 am.")
    day, hour, minutes, suffix = match.groups()
    hour = int(hour)
    if suffix and 1 <= hour <= 12:
        hour = hour % 12 + (12 if suffix == "pm" else 0)
    elif suffix or not minutes or hour > 23:
        raise ValueError("Use a 24-hour time or specify am or pm.")
    date = datetime.fromtimestamp(now).date()
    if day == "tomorrow":
        date += timedelta(days=1)
    elif day and day != "today":
        date = datetime.fromisoformat(day).date()
    target = datetime(date.year, date.month, date.day, hour, int(minutes or 0))
    if not day and target.timestamp() <= now:
        target += timedelta(days=1)
    due = int(target.timestamp())
    if not now < due <= now + 366 * 86400 or datetime.fromtimestamp(due) != target:
        raise ValueError("Choose a valid future time within a year.")
    return due


class Reminders:
    def __init__(self, directory):
        self.path = directory / "reminders.sqlite3"

    def _connect(self):
        db = sqlite3.connect(self.path, timeout=2)
        db.row_factory = sqlite3.Row
        return db

    def items(self, due_only=False):
        if not self.path.exists():
            return {"reminders": []}
        with closing(self._connect()) as db:
            if not db.execute("SELECT 1 FROM sqlite_master WHERE name='reminders'").fetchone():
                return {"reminders": []}
            now = int(time.time())
            query = "SELECT id,title,due FROM reminders"
            if due_only:
                query += " WHERE due<=?"
            query += " ORDER BY due,rowid"
            rows = db.execute(query, (now,) if due_only else ())
            return {"reminders": [dict(row, local=datetime.fromtimestamp(row["due"]).isoformat(" ", "minutes"),
                                       ready=row["due"] <= now) for row in rows]}

    def change(self, action, title=None, when=None, reminder_id=None):
        if action == "list":
            return self.items()
        if action not in ("create", "snooze", "done", "cancel"):
            raise ValueError("Unknown reminder action.")
        now = int(time.time())
        if action == "create":
            if not isinstance(title, str) or not 1 <= len(title.strip()) <= 160 or not title.strip().isprintable():
                raise ValueError("Enter a short reminder of up to 160 characters.")
            title = title.strip()
            due = parse_time(when, now)
            reminder_id = uuid.uuid4().hex
        elif not isinstance(reminder_id, str) or not re.fullmatch("[a-f0-9]{32}", reminder_id):
            raise ValueError("Choose a reminder from the list.")

        with closing(self._connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("CREATE TABLE IF NOT EXISTS reminders (id TEXT PRIMARY KEY, title TEXT NOT NULL, due INTEGER NOT NULL)")
            if action == "create":
                existing = db.execute("SELECT id,due FROM reminders WHERE title=? AND due BETWEEN ? AND ?",
                                      (title, max(now + 1, due - 5), due + 5)).fetchone()
                if existing:
                    reminder_id, due = existing
                elif db.execute("SELECT count(*) FROM reminders").fetchone()[0] >= 50:
                    raise ValueError("Finish or cancel a reminder before adding more.")
                else:
                    db.execute("INSERT INTO reminders VALUES(?,?,?)", (reminder_id, title, due))
            elif action == "snooze":
                due = now + 600
                updated = db.execute("UPDATE reminders SET due=? WHERE id=? AND due<=?", (due, reminder_id, now))
                if not updated.rowcount:
                    raise ValueError("This reminder is no longer due.")
            else:
                if not db.execute("DELETE FROM reminders WHERE id=?", (reminder_id,)).rowcount:
                    raise ValueError("This reminder is no longer pending.")
                return {"removed": True}
        return {"id": reminder_id, "due": due, "local": datetime.fromtimestamp(due).isoformat(" ", "minutes")}

    def chat(self, message):
        text = message.strip().rstrip(".!?")
        if re.fullmatch(r"(?:list|show)(?: me)? (?:my )?reminders", text, re.I):
            items = self.items()["reminders"]
            if not items:
                return "You have no pending reminders."
            lines = [f"{r['local']} · {r['title']}" for r in items[:10]]
            if len(items) > 10:
                lines.append("Open Reminders to see all of them.")
            return "\n".join(lines)
        if not re.match(r"^(?:please )?remind me\b", text, re.I):
            return None
        body = re.sub(r"^(?:please )?remind me\s*", "", text, flags=re.I)
        if re.match(r"(what|who|where|why|which|how|when|about|of)\b", body, re.I):
            return None
        recurring = (r"\b(every (?:\d+|day|week|month|hour|morning|evening|night|"
                     r"monday|tuesday|wednesday|thursday|friday|saturday|sunday)|weekdays|weekends)\b"
                     r"|\b(daily|weekly|monthly|hourly)\s*(?:at .*)?$")
        if re.search(recurring, body, re.I):
            return "I can set one-time reminders. Try “Remind me tomorrow at 9 am to stretch”."
        first = re.fullmatch(r"(.+?) to (.+)", body, re.I)
        last = re.fullmatch(r"to (.+?) ((?:in \d|at \d|today |tomorrow |\d{4}-\d\d-\d\d ).*)", body, re.I)
        if last:
            title, when = last.groups()
        elif first:
            when, title = first.groups()
        else:
            return "Try “Remind me in 20 minutes to stretch” or “Remind me tomorrow at 9 am to call Sam”."
        try:
            result = self.change("create", title=title, when=when)
        except (ValueError, OverflowError, OSError):
            return "I couldn’t set that reminder. Try a short message with a time like “in 10 minutes” or “tomorrow at 9 am”."
        day, clock = result["local"].split()
        return f"Got it! I’ll remind you to {title} on {day} at {clock} (local time)."
