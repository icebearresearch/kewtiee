# kewtiee

Yuki is an animated desktop companion for Hermes Agent. She walks along the taskbar, sits and follows your pointer, and answers questions in a speech bubble. Hold **Ctrl** and drag her onto a line of code, a word or an unfamiliar button to ask about it.

## Install

Use Python 3.11 or later from your Hermes Agent environment. Desktop mode requires Node.js 22.12 or later with npm. Windows x64 is the tested desktop platform.

From a terminal in your Hermes environment, run the following commands. Replace the example path with the directory containing your Hermes profile's `config.yaml`.

```sh
git clone https://github.com/icebearresearch/kewtiee.git
cd kewtiee
python install_local.py --home "/path/to/hermes-profile" --desktop
```

The installer copies the plugin into that profile, downloads the pinned Electron runtime through npm and enables the plugin through Hermes. To use a local browser preview without Electron, omit `--desktop`. To update an existing installation, close Yuki and stop Hermes, then repeat the install command with `--upgrade`. The installer backs up the previous plugin before replacing changed files.

Restart Hermes and enter `/kewtiee`. Use `/kewtiee playground` to request a browser preview. Screen capture is available only in desktop mode.

You can customize the English interface labels in [static/content.json](static/content.json) before installation. Yuki reacts to gestures with animations. Leave the entries under `petLines.yuki` blank to keep these interactions silent.

## Meet Yuki

| Gesture | Result |
| --- | --- |
| Hover over Yuki | Open chat. Enter sends your message and Shift+Enter adds a new line. |
| Stroke the top of her head or hold her cheek | Yuki reacts to your touch. |
| Drag her by the torso | Move her and let her drop. Hold Shift when releasing to keep her at that height. |
| Right-click Yuki | Open controls for walking, sitting, sleeping and returning to the taskbar. |
| Hold Ctrl while dragging, or drag the crosshair beside her name | Preview the area around the drop point. Type a question and press Enter to share it. |
| Click the monitor in chat | Preview the display containing Yuki. Remove the preview with × or press Escape to discard it. |

## Window interaction on Windows

Drag Yuki near the exposed top edge of a window. Release when **Release to sit** appears. You can aim with the pointer or the bottom of her skirt. Leave at least 210 logical pixels above the window. Yuki follows it as it moves or resizes, grips the edge during quick movements and drops if it closes, minimizes or moves out of reach. Click through her dangling feet to reach the title bar.

Choose **⋯ → Hop to window** to jump to another visible window on the same display. **Drop down** lets her fall, and **Back to taskbar** brings her home immediately. Release at the far left or right of the display for a playful peek. Shift placement and Ctrl screen questions take precedence.

The desktop helper reads window geometry and visibility locally during these interactions. It never reads titles or window contents, captures the screen or controls other apps. These gestures use the existing 60 fps animation clock and respect reduced motion.

## Smart Reminders

Ask Yuki in text chat to set a one-time reminder. For example, try “Remind me in 20 minutes to stretch”, “Remind me to call Sam tomorrow at 9 am” or “Show my reminders”. Use a 24-hour clock or include am or pm. A time without a date means the next occurrence in the desktop's local time.

Click the reminder bubble or open **⋯ → Reminders**. **Snooze 10m** moves a due reminder ten minutes ahead. **Done** and **Cancel** remove the item. Reminders wait while chat is open or Do Not Disturb is on. If Yuki is closed, overdue items appear when you reopen her. A missed bubble leaves the item in the list.

Hermes can use the `kewtiee_reminders` tool to create, list, snooze and remove the same reminders in the same profile. Restart Hermes after upgrading to load the tool. Pending reminders are saved locally in `reminders.sqlite3`, separately from chat history. Clearing chat does not cancel them. Yuki handles supported text commands locally. Screen questions never set reminders. This feature does not create cron jobs or send messages to external channels.

## Proactive Companion

Open **⋯ → Companion** on the desktop. **Preview greeting** cycles through a welcome, a movement break and a bedtime reminder. Click a check-in to dismiss it. The gestures run for two seconds at a target of 60 fps using interpolated Yuki drawings with animated accents. The seated versions keep her on the taskbar.

With **Yuki’s check-ins** enabled, Yuki greets you after ten minutes away, suggests moving after two hours of active use, and suggests winding down once between 11 pm and 5 am after fifteen active minutes. A five-minute break resets the active timer. Check-ins are at least thirty minutes apart per launch. They wait for an opening and skip chat, dragging, manual sleep and active Hermes tasks. Yuki can walk a short distance toward the pointer unless you have placed her, paused walks, seated her or requested reduced motion.

**Do Not Disturb** silences both check-ins and Hermes alerts. Chat and the activity list remain available. Both switches are saved in your local profile. The timer samples only the system idle duration and local clock every five seconds. It does not read your screen, input contents or app names, and sends no model requests. A completed Hermes turn uses its existing notification.

## Hermes Activity and Smart Notifications

Start a new Hermes process after installing or updating the plugin. Keep Yuki open in the same profile. She reacts to Hermes turns, tool calls and requests for input. A bubble lets you know when a turn finishes, fails or stops. A completed turn means Hermes finished responding. Check the answer to see whether the task itself succeeded.

Click the bubble or open **⋯ → Hermes Activity** to review recent turns. Click a completed turn to see up to 4,000 characters of its saved answer when available. Approval prompts still require a response in Hermes. **Mute notifications** silences the bubbles and activity poses for this launch. Chat history sync is optional.

The profile's local activity database keeps status, timing, counts and identifiers for up to 64 turns. The panel shows the last 30 minutes. Older records are removed on the next event. Tool arguments, prompts and replies are excluded from this database. Yuki reads a saved answer from Hermes only when you select its notification or task.

Most gestures last two seconds and target 60 fps. The renderer creates 120 frames per cycle from the original drawings and bundled motion data. When seated, Yuki follows the pointer with her eyes and head while her shoulders stay still and her feet swing independently. Each sleeping breath lasts three seconds.

Yuki falls with the same acceleration from any height. She takes 2.8 seconds to steady herself after a short fall. After a high drop, she sits for a moment, wipes her eyes from left to right and back with her sleeve, then slowly gets back to her feet. The full recovery takes 6.4 seconds from impact. You can pick her up again at any point.

## Chat and privacy

Text chat uses Hermes Agent with your profile's model, enabled built-in memory and a limited set of tools for public web research and reading skills. Yuki has no tools for shell commands, file edits or desktop control.

Open the **book icon** beside the chat input to see your bond with Yuki. Head pats and taps build familiarity, which influences her tone. You can save a note of up to 500 characters about your preferences or current project. Save an empty note to remove it.

**Remember all text chats** is off by default. Each window normally keeps up to 12 text exchanges until reload or exit. Enable recall and press **Save** to keep every new completed text exchange across restarts. Open **Chat history** in the book to search questions and answers or load older exchanges. Clearing local chat or turning off local recall deletes the local exchanges.

With **Sync with Hermes** enabled, saved Yuki chats move into one dedicated session in the current profile. This requires Hermes with the native persistence API. Use the exact `hermes --resume` command shown in the book. The first session is named **Yuki — kewtiee** when available. Reopen an already running Hermes conversation to refresh it. Yuki checks for new replies when you open the book or ask a text question. **New chat** starts fresh and leaves the old session in Hermes. Turning off memory disconnects Yuki and leaves the session in Hermes too. Manage old sessions in Hermes.

The configured model receives your local note, up to 12 recent exchanges and relevant older excerpts. Local keyword matching can miss paraphrases. The note stays separate from the shared transcript. Avoid saving sensitive details. Drafts, screenshots, Focus questions and their replies stay out of saved context.

Screen sharing uses a single snapshot per gesture. For a targeted question, the plugin crops up to 640 × 360 logical pixels locally and includes the relative drop point. The preview stays on your machine until you send the question. Check for sensitive information before sending. Image questions require a vision-capable model and skip tools, profile memory and later chat history. Your model provider's fees and retention policies apply.

Affinity and saved research postcards live in the profile's `plugin-data/kewtiee` directory. The local pet service listens on the loopback interface. Keep its browser link private.

## License

[MIT](LICENSE)
