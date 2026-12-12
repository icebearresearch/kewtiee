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

## Chat and privacy

Text chat uses Hermes Agent with your profile's model, enabled built-in memory and a limited set of tools for public web research and reading skills. Each window has its own conversation with up to 12 recent text exchanges. Clearing chat leaves profile memory intact. Yuki has no tools for shell commands, file edits or desktop control.

Screen sharing uses a single snapshot per gesture. For a targeted question, the plugin crops up to 640 × 360 logical pixels locally and includes the relative drop point. The preview stays on your machine until you send the question. Check for sensitive information before sending. Image questions require a vision-capable model and skip tools, profile memory and later chat history. Your model provider's fees and retention policies apply.

Affinity and saved research postcards live in the profile's `plugin-data/kewtiee` directory. The local pet service listens on the loopback interface. Keep its browser link private.

## License

[MIT](LICENSE)
