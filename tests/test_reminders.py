from datetime import datetime
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch
from uuid import uuid4

from expedition.chat import PetChat
from expedition.reminders import Reminders, parse_time
from expedition.store import Store


class ReminderTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.directory = Path(folder.name)
        self.reminders = Reminders(self.directory)
        self.now = int(datetime(2026, 12, 15, 23, 30).timestamp())

    def test_local_clock(self):
        for when, minutes in (("in 20 min", 20), ("2 hours", 120), ("12 am", 30),
                              ("tomorrow at 9 am", 570), ("at 9 am tomorrow", 570), ("2026-12-16 09:00", 570),
                              ("at 8:00 pm", 1230), ("12 pm", 750)):
            self.assertEqual(parse_time(when, self.now), self.now + minutes * 60)
        for when in ("0 minutes", "in -1 day", "today at 4 pm", "25:30", "at 6",
                     "2024-12-01 09:00", "every day at 10 am", None):
            with self.assertRaises(ValueError):
                parse_time(when, self.now)

    def test_chat_and_tool_share_persistent_one_time_reminders(self):
        r = self.reminders
        with patch("time.time", return_value=self.now):
            reply = r.chat("Remind me to join the call in 10 minutes.")
            self.assertIn("23:40", reply)
            r.chat("Remind me in 10 minutes to join the call.")
            self.assertEqual(len(r.items()["reminders"]), 1)
            self.assertIn("join the call", r.chat("Show my reminders"))
            self.assertEqual(r.items(True)["reminders"], [])
        restarted = Reminders(self.directory)
        with patch("time.time", return_value=self.now + 601):
            due, = restarted.items(True)["reminders"]
            self.assertEqual(due["title"], "join the call")
            restarted.change("snooze", reminder_id=due["id"])
            self.assertEqual(r.items(True)["reminders"], [])
            with self.assertRaises(ValueError):
                restarted.change("snooze", reminder_id=due["id"])
        with patch("time.time", return_value=self.now + 1201):
            self.assertEqual(len(r.items(True)["reminders"]), 1)
            restarted.change("done", reminder_id=due["id"])
            self.assertEqual(r.items()["reminders"], [])

    def test_no_accidental_actions(self):
        r = self.reminders
        for message in ("Remind me what we discussed", "What are reminders?", "He said remind me in 2m to go"):
            self.assertIsNone(r.chat(message))
        for message in ("Remind me tomorrow", "Remind me at 8 to eat", "Remind me to run every day at 10am"):
            self.assertIsNotNone(r.chat(message))
        self.assertEqual(r.items()["reminders"], [])

    def test_reminders_work_without_model_and_screen_questions_never_schedule(self):
        store = Store(self.directory)
        store.choose("yuki")
        calls = []
        def respond(brief, progress):
            calls.append(brief)
            return {"reply": "Image", "sources": []}
        chat = PetChat(store, threading.Event(), respond)
        def ask(message, **kwargs):
            return chat.ask(str(uuid4()), "yuki", message, language="en", **kwargs)
        self.assertIn("review", ask("Remind me tomorrow at 9 am to review")["reply"])
        self.assertEqual(calls, [])
        ask("Remind me in 10 minutes to walk", screen="/9j/2Q==")
        self.assertEqual(len(calls), 1)
        self.assertEqual(len(self.reminders.items()["reminders"]), 1)
