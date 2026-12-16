"""Companion chat with opt-in text recall and one-shot screen questions."""
import base64
import hmac
import secrets
import threading
import time

from .research import ERRORS, LIMIT, run_hermes
from .store import source_url, text_value
from .history import HistoryUnavailable
from .reminders import Reminders

MAX_SCREEN_LENGTH = 2 * 1024 * 1024  # base64 characters, 1.5 MiB JPEG


def validate_screen(value):
    if not isinstance(value, str) or not 0 < len(value) <= MAX_SCREEN_LENGTH:
        raise ValueError("Invalid screenshot size.")
    image = base64.b64decode(value, validate=True)
    if not image.startswith(b"\xff\xd8\xff") or not image.endswith(b"\xff\xd9"):
        raise ValueError("Expected a JPEG screenshot.")
    return value


class PetChat:
    def __init__(self, store, stop, responder=None):
        self.store = store
        self.stop = stop
        self.respond = responder or run_hermes
        self.active = {}
        self.session_key = secrets.token_bytes(32)
        self.lock = threading.Lock()

    def cancel(self, request_id):
        with self.lock:
            event = self.active.get(text_value(request_id, "Request", 36, 36))
            if event:
                event.set()
        return {"cancelled": bool(event)}

    def ask(self, request_id, character_id, message, language="en", history=None, screen=None, focus=None,
            conversation=None):
        request_id = text_value(request_id, "Request", 36, 36)
        character = self.store.status()["selected"]
        if not character or character_id != character["id"] or language != "en":
            raise ValueError("Invalid selection or language.")
        if history is None:
            history = []
        if not isinstance(history, list) or len(history) > 12:
            raise ValueError("Invalid context.")
        context = []
        for turn in history:
            if not isinstance(turn, dict):
                raise ValueError("Invalid message.")
            context.append({"question": text_value(turn.get("question"), "Question", 800),
                            "reply": text_value(turn.get("reply"), "Reply", 3000)})
        brief = {"mode": "chat", "topic": text_value(message, "Message", 800), "history": context,
                 "language": language, "companion_name": character["name"], "narration_style": character["voice"]}
        memory = None
        if screen is not None:
            brief["screen"] = validate_screen(screen)
            brief["history"] = []
        else:
            # A client may start a new conversation, never choose a Hermes CLI session.
            key = request_id if conversation is None else text_value(conversation, "Conversation", 36, 36)
            digest = hmac.digest(self.session_key, key.encode(), "sha256").hex()
            brief["session_id"] = "kewtiee-" + digest[:32]
        if focus is not None:
            if (screen is None or not isinstance(focus, list) or len(focus) != 2
                    or any(type(value) is not int or not 0 <= value <= 1000 for value in focus)):
                raise ValueError("Invalid screenshot focus.")
            brief["focus"] = focus
        cancelled = threading.Event()
        with self.lock:
            if self.active:
                return {"error": "chatBusy"}
            self.active[request_id] = cancelled
        deadline = time.monotonic() + LIMIT

        def progress(_):
            if self.stop.is_set() or cancelled.is_set():
                raise InterruptedError
            if time.monotonic() >= deadline:
                raise TimeoutError

        try:
            if screen is None:
                memory = self.store.chat_context(character_id, brief["topic"])
                brief["bond"] = memory["affection"] // 20
                brief["note"] = memory["note"]
                if memory["enabled"]:
                    brief["history"] = memory["turns"]
            reply = None if screen is not None else Reminders(self.store.directory).chat(brief["topic"])
            result = self.respond(brief, progress) if reply is None else {"reply": reply, "sources": []}
            progress(None)
            if "error" in result:
                error = result["error"]
                return {"error": error if error in ERRORS and error != "invalidPostcard" else "modelFailed"}
            links = result["sources"]
            if not isinstance(links, list) or len(links) > 3:
                raise ValueError("Invalid sources.")
            answer = {"reply": text_value(result["reply"], "Reply", 3000),
                      "sources": [{"title": text_value(item["title"], "Title", 200),
                                   "url": source_url(item["url"])} for item in links]}
            if memory and memory["enabled"]:
                self.store.remember_turn(character_id, memory["revision"], brief["topic"], answer["reply"])
                answer["sharedHistory"] = True
                if memory["synced"]:
                    answer["synced"] = True
            return answer
        except HistoryUnavailable:
            return {"error": "chatSyncError"}
        except InterruptedError:
            return {"error": "cancelled"}
        except TimeoutError:
            return {"error": "timeout"}
        except Exception:
            return {"error": "modelFailed"}
        finally:
            with self.lock:
                self.active.pop(request_id, None)
