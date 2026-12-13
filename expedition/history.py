"""Text-only history shared with one identified conversation in the active profile."""
from contextlib import contextmanager
import heapq
import re
import unicodedata
from uuid import uuid4


class HistoryUnavailable(Exception):
    pass


def _fold(text):
    text = unicodedata.normalize("NFD", text.casefold().replace("đ", "d"))
    return "".join(c for c in text if not unicodedata.combining(c))


def _terms(text):
    common = set("a an the was is that of to i in and do you my what how did we me about minh ban toi cua la gi co nho khong da nao voi cho ma ve mot nhu o hay".split())
    return {t for t in re.findall(r"\w+", _fold(text)) if t not in common and len(t) > 1}


def recall(turns, question):
    """Scan newest first, send a bounded recent window and relevant older excerpts."""
    recent, older = [], []
    terms = _terms(question)
    first = any(word in _fold(question) for word in ("first message", "first question", "dau tien"))
    earliest = None
    for index, turn in enumerate(turns):
        q, a = turn["question"], turn["reply"]
        if index < 12:
            recent.append({"question": q[:800], "reply": a[:3000]})
            continue
        earliest = (index, q, a)
        score = 3 * len(terms & _terms(q)) + len(terms & _terms(a))
        if score:
            item = (score, -index, q, a)
            if len(older) < 4:
                heapq.heappush(older, item)
            elif item > older[0]:
                heapq.heapreplace(older, item)
    chosen = {-rank: (q, a) for _, rank, q, a in older}
    if first and earliest:
        chosen[earliest[0]] = earliest[1:]
    excerpts = [{"question": chosen[i][0][:500], "reply": chosen[i][1][:900]}
                for i in sorted(chosen, reverse=True)]
    return excerpts + recent[::-1]


def page(turns, offset, query):
    needle = _fold(query)
    found = []
    for turn in turns:
        if needle and not any(needle in _fold(turn[key]) for key in ("question", "reply")):
            continue
        if offset:
            offset -= 1
        elif len(found) == 20:
            return found[::-1], True
        else:
            found.append(turn)
    return found[::-1], False


@contextmanager
def hermes(home):
    # Bind explicitly to the plugin profile, even when the caller uses a different default.
    if home is None:
        raise HistoryUnavailable()
    try:
        from persistence_assembly import open_persistence, profile_scope
        with open_persistence(profile_scope(home=home), eager=True) as db:
            yield db
    except Exception as exc:
        raise HistoryUnavailable() from exc


def create(db, turns):
    from persistence.conversation.sessions import NewSession, TitleConflict
    root = "kewtiee-" + uuid4().hex
    db.sessions.create(NewSession(session_id=root, source="cli", origin={"plugin": "kewtiee"},
                                  display_name="Yuki"))
    try:
        db.sessions.set_title(root, "Yuki — kewtiee")
    except TitleConflict:
        db.sessions.set_title(root, "Yuki — kewtiee " + root[-8:])
    if turns:
        append(db, root, turns)
    return root


def tip(db, root):
    record = db.sessions.get(root)
    if (not re.fullmatch(r"kewtiee-[0-9a-f]{32}", root) or not record or
            (record.origin or {}).get("plugin") != "kewtiee"):
        raise HistoryUnavailable()
    return db.lineage.tip(root)


def append(db, root, turns):
    from persistence.conversation.messages import NewMessage
    target = tip(db, root)
    holder = "kewtiee-" + uuid4().hex
    if not db.coordination.try_acquire_turn_lease(session_id=target, holder=holder, ttl_seconds=30):
        raise HistoryUnavailable()
    try:
        messages = [NewMessage.from_live({"role": role, "content": turn[key]})
                    for turn in turns for role, key in (("user", "question"), ("assistant", "reply"))]
        db.messages.append_batch(target, messages, turn_lease_holder=holder)
    finally:
        db.coordination.release_turn_lease(session_id=target, holder=holder)


def transcript(db, target):
    """Read completed text exchanges only. Skip intermediate calls, sidecars and media."""
    from persistence.conversation.messages import TranscriptRead, TranscriptView
    cursor = None
    reply = None
    while True:
        batch = db.messages.read_transcript_page(target, TranscriptRead(
            view=TranscriptView.DISPLAY, include_lineage=True, latest=True, limit=128,
            before_cursor=cursor, tool_preview_chars=1))
        for row in reversed(batch.rows):
            if row.compressed_summary or row.observed:
                continue
            if row.role == "assistant" and not row.tool_calls and reply is None:
                if isinstance(row.content, str) and row.content.strip():
                    reply = row.content
            elif row.role == "user":
                if reply and isinstance(row.content, str) and row.content.strip():
                    yield {"question": row.content, "reply": reply}
                reply = None
        if not batch.has_more or not batch.next_cursor:
            return
        cursor = batch.next_cursor
