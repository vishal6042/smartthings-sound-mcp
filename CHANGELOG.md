# Changelog

## 1.0.0 (2026-12-23)

The first release.

- **MCP server:** 13 tools for one Samsung speaker: volume, mute, bass, treble, sound mode, the on/off sound settings, audio links, and playback on a Windows PC.
- **Desktop widget for Windows:** the same controls in a small window you can pin.
- **Volume limit:** going above it needs a person's approval, in AI apps and in the widget.
- **Handles failures:** brief network, SmartThings and rate-limit problems are retried. A mistake in the settings is explained instead of stopping the server.
- **Settings by environment variable:** the speaker, volume limit and token can be set in the MCP app.
- **Quality gate:** every release must score at least 4.5 out of 5 for tests, coverage, design and security. See "Quality" in the README.

Tested on a Samsung Music Studio 5 (LS50H). Several sound settings use SmartThings addresses that Samsung doesn't document, so an update could stop them working. SmartThings personal access tokens last 24 hours.
