# Changelog

## 1.1.0 (2026-12-24)

- **Widget:** a new look with icons in place of most labels, in the order and with the names of the Samsung Sound app. The volume bar marks your volume limit.
- **Widget:** follows volume, mute, power and playback changes made elsewhere every 15 seconds instead of every minute, or at once with the new refresh button. Sliders can be dragged from anywhere.
- **Fixed:** AI Adaptive Sound did nothing. The Music Studio 5 expects a different name for it than Samsung's soundbars.
- **Sign in once:** `npm run signin`, or the widget's new Sign in button, replaces the token that had to be renewed every 24 hours. The login renews itself. Signing in needs Node.js 24 or later; the server still runs on 20. `token.txt` still works, and is the backup.
- **New tools:** `set_voice_enhancement` and `set_equalizer`, both also in the widget. The widget shows the equalizer in Standard mode, with the levels of each preset, and bass and treble in the others.
- **Renamed tool:** `speaker_status` is now `get_speaker_status`, so every tool name starts with a verb. If your MCP app remembers permissions by name, it will ask again.
- **Clearer tools:** every description now says when to use the tool, what to use instead and what happens on a refusal, and every input is explained.

## 1.0.0 (2026-12-23)

The first release.

- **MCP server:** 13 tools for one Samsung speaker: volume, mute, bass, treble, sound mode, the on/off sound settings, audio links, and playback on a Windows PC.
- **Desktop widget for Windows:** the same controls in a small window you can pin.
- **Volume limit:** going above it needs a person's approval, in AI apps and in the widget.
- **Handles failures:** brief network, SmartThings and rate-limit problems are retried. A mistake in the settings is explained instead of stopping the server.
- **Settings by environment variable:** the speaker, volume limit and token can be set in the MCP app.
- **Quality gate:** every release must score at least 4.5 out of 5 for tests, coverage, design and security. See "Quality" in the README.

Tested on a Samsung Music Studio 5 (LS50H). Several sound settings use SmartThings addresses that Samsung doesn't document, so an update could stop them working. SmartThings personal access tokens last 24 hours.
