# SmartThings sound MCP

[![Tests](https://github.com/vishal6042/smartthings-sound-mcp/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/vishal6042/smartthings-sound-mcp/actions/workflows/test.yml)
[![Latest release](https://img.shields.io/github/v/release/vishal6042/smartthings-sound-mcp)](https://github.com/vishal6042/smartthings-sound-mcp/releases)
[![Glama quality score](https://glama.ai/mcp/servers/vishal6042/smartthings-sound-mcp/badges/score.svg)](https://glama.ai/mcp/servers/vishal6042/smartthings-sound-mcp)
[![MIT license](https://img.shields.io/github/license/vishal6042/smartthings-sound-mcp)](LICENSE)

[![Quality score](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/vishal6042/smartthings-sound-mcp/badges/quality.json)](#quality)
[![Line coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/vishal6042/smartthings-sound-mcp/badges/coverage.json)](#quality)
[![Planted bugs caught by the tests](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/vishal6042/smartthings-sound-mcp/badges/mutation.json)](#quality)
[![Duplicated code](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/vishal6042/smartthings-sound-mcp/badges/duplication.json)](#quality)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/vishal6042/smartthings-sound-mcp/badge)](https://scorecard.dev/viewer/?uri=github.com/vishal6042/smartthings-sound-mcp)

[![Node.js 20 or later](https://img.shields.io/badge/Node.js-20%2B-5FA04E?logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![JavaScript](https://img.shields.io/badge/JavaScript-ES%20modules-F7DF1E?logo=javascript&logoColor=black)](https://developer.mozilla.org/docs/Web/JavaScript/Guide/Modules)
[![MCP SDK version](https://img.shields.io/github/package-json/dependency-version/vishal6042/smartthings-sound-mcp/@modelcontextprotocol/sdk?label=MCP%20SDK&logo=modelcontextprotocol)](https://github.com/modelcontextprotocol/typescript-sdk)
[![SmartThings API](https://img.shields.io/badge/SmartThings-API-15BFFF?logo=smartthings&logoColor=white)](https://developer.smartthings.com)
[![Widget: PowerShell and WPF](https://img.shields.io/badge/Widget-PowerShell%20%2B%20WPF-5391FE)](#desktop-widget-windows)

Control a Samsung speaker by talking to Claude, or any other app that supports MCP (Model Context Protocol).

> "Set the bass to 3 and turn on night mode."
> "Pause the music."
> "Set the volume to 60." *(Over your limit, so it asks you first.)*

It was built for and tested on a **Samsung Music Studio 5 (LS50H)**. Other Samsung speakers and soundbars may support some of the same controls, but none have been tested.

This is an unofficial project. It isn't made or supported by Samsung.

## What it can do

| Tool | What it does | How it works |
|---|---|---|
| `get_speaker_status` | Shows whether the speaker is online, its power, volume, mute, input and what is playing on this PC | SmartThings and Windows |
| `set_volume` | Sets the volume from 0 to 100 | SmartThings |
| `set_mute` | Mutes or unmutes | SmartThings |
| `set_bass`, `set_treble` | Sets the bass or treble from -6 to 6 | SmartThings, undocumented |
| `set_sound_mode` | Sets the sound mode to standard, music or AI Adaptive Sound | SmartThings, undocumented |
| `set_equalizer` | Sets a preset (normal, pop, jazz, classic) or your own curve of seven bands, for the standard sound mode | SmartThings, undocumented |
| `set_spacefit` | Turns SpaceFit Sound Pro on or off | SmartThings, undocumented |
| `set_auto_volume` | Turns Auto Volume on or off | SmartThings, undocumented |
| `set_voice_amplifier` | Turns Active Voice Amplifier Pro on or off | SmartThings, undocumented |
| `set_voice_enhancement` | Turns Voice Enhancement on or off | SmartThings, undocumented |
| `set_night_mode` | Turns Night Mode on or off | SmartThings, undocumented |
| `control_playback` | Plays, pauses or skips music playing on this PC | Windows |
| `play_link` | Plays an audio file from a web address | SmartThings |
| `list_audio_devices` | Lists devices with volume control, for setup | SmartThings |

`play_link` and the "previous" action haven't been tried on a real speaker yet.

## What you need

- Node.js 24 or later. The server itself also runs on 20 and 22, but signing in doesn't.
- A speaker already added in the SmartThings app
- The Samsung account that the speaker is on
- Windows, for `control_playback` and the desktop widget only

## Set up

1. Get the code and install it:

   ```
   git clone https://github.com/vishal6042/smartthings-sound-mcp.git
   cd smartthings-sound-mcp
   npm install
   ```

   Or download the zip from [Releases](https://github.com/vishal6042/smartthings-sound-mcp/releases), which needs no `npm install`. On Windows, right-click the zip, choose **Properties**, tick **Unblock**, then extract it. Otherwise Windows blocks the playback and widget scripts.

2. Sign in to SmartThings:

   ```
   npm run signin
   ```

   This opens a SmartThings page in your browser. You do it once, and the login then renews itself. See [How signing in works](#how-signing-in-works).
3. In `config.json`, set `speaker` to part of your speaker's name in SmartThings. The zip has no `config.json`, so create one: `{ "speaker": "Music Studio", "maxVolume": 40 }`.
4. Check that it works. This changes nothing on the speaker:

   ```
   npm run check
   ```

   It lists your audio devices and marks the chosen speaker with `->`.

### Connect it to Claude Code

Start Claude Code in the project folder and approve the `smartthings-sound` server. The included `.mcp.json` already describes it.

### Connect it to another MCP app

It works with apps that can start an MCP server on your computer, such as Claude Desktop, Cursor and VS Code. Web-only apps that need a server address on the internet aren't supported.

Add this to the app's MCP settings, with the full path to your copy. In VS Code's `mcp.json`, use `servers` instead of `mcpServers`.

```json
{
  "mcpServers": {
    "smartthings-sound": {
      "command": "node",
      "args": ["C:/path/to/smartthings-sound-mcp/index.mjs"],
      "env": { "SMARTTHINGS_SPEAKER": "Music Studio" }
    }
  }
}
```

`env` is optional. See [Settings](#settings).

Going over the volume limit needs an app that can show an approval question (MCP calls this elicitation). In other apps, volumes above the limit are always refused.

### Desktop widget (Windows)

A small window with the same controls, for changing things without an AI app or your phone:

```
npm run widget
```

This puts a **Speaker widget** shortcut on your desktop and starts it. It needs nothing beyond the setup above.

- Drag it anywhere. It remembers its place and stays visible when you show the desktop (Win+D).
- Point at it to see the pin, which keeps it on top of other windows, and the close button. The sliders icon opens the sound settings, in the order of the Samsung Sound app. Point at an icon to see its name. In Standard it shows the equalizer, and in the other sound modes bass and treble.
- Right-click it to refresh, start it with Windows, or close it.
- It follows the same volume limit, marked by a small dot. Above it, the volume bar turns orange and the widget asks you first.
- Volume, mute, power and playback follow changes made elsewhere, such as on your phone. The widget checks every 15 seconds, when you point at it, and when you press the refresh button.
- Bass, treble, sound mode and the on/off settings show what the widget last sent. Changes made on your phone don't show, even after a refresh, because SmartThings doesn't report these. Changes made in the widget do show in the phone app. One that was never set here has a dashed ring, or `?`.
- If SmartThings needs you to sign in, it shows a **Sign in** button. **Get token** and **Paste token** are for using a token instead. Paste token saves the copied token to `token.txt`.

### How signing in works

The server uses the sign-in of SmartThings' own [command-line tool](https://github.com/SmartThingsCommunity/smartthings-cli), which it downloads the first time you sign in. SmartThings gives a login that lasts 24 hours. The server lets that tool renew it in the last 45 minutes, or later if the PC was off, so you don't notice. If SmartThings ever refuses to renew it, the sign-in page opens again.

- **The login can control every device in your SmartThings account**, not only the speaker. The server itself uses it only for the speaker you chose.
- It is saved unencrypted in `signin/data`. Git ignores that folder. Never share it.
- To sign out, delete `signin/data`.
- It depends on SmartThings keeping that tool free to use.

### Using a token instead

Create a token at https://account.smartthings.com/tokens and allow it to list, see and control devices. Save it as the only line of a file called `token.txt` in the project folder. Git ignores this file. Never share it or paste the token into a chat.

Tokens last 24 hours, so you have to replace that line every day. No restart is needed. If you are also signed in, the login is used, and the token is the backup.

Playback control works without either.

## Settings

Use `config.json` or environment variables, then restart the server. Environment variables win.

| `config.json` | Environment variable | What it does |
|---|---|---|
| `speaker` | `SMARTTHINGS_SPEAKER` | The speaker's SmartThings name, or part of it. The server controls no other SmartThings device. If empty, it uses the only device with volume control, and stops if there are several. |
| `maxVolume` | `SMARTTHINGS_MAX_VOLUME` | Going above this volume needs a person's approval. If the app can't ask, or nobody approves, nothing changes. Default: 40. |
| | `SMARTTHINGS_TOKEN_FILE` | A token file to use instead of `token.txt`. |
| | `SMARTTHINGS_ACCESS_TOKEN` | The token itself, used only if there is no token file. Changing it needs a restart. |

The server enforces the speaker choice and the volume limit, not the AI. Two things to know:

- An agent that can edit files in this folder could change `config.json`, so keep file edits on approval.
- The volume limit covers only this server. The Samsung app, the remote and other apps can still go louder.

## Good to know

- **Sound settings can't be read back.** SmartThings accepts changes to bass, treble, sound mode and the on/off sound settings, but doesn't show their current values. The tools say so instead of claiming success. Check the Samsung Sound app to see what is set.
- **Undocumented controls can break.** Those same settings use SmartThings addresses that Samsung doesn't document, so an update could stop them working.
- **Playback is for music on this PC**, such as YouTube in a browser. SmartThings doesn't offer play or pause for the Music Studio 5, so the server uses Windows' own media controls. Music sent from a phone must be controlled on the phone.
- **Playback is confirmed.** The server reports success only when Windows confirms the change. A pause must hold for 2 seconds, and is sent once more if the music restarts in that time.
- **Brief failures are retried.** Network drops, SmartThings errors and short rate limits are tried up to three times. A link is never sent twice if it may already be playing.
- **SmartThings has limits.** It allows roughly 10 commands a minute for each device. After that, the server says how long to wait.
- **Several apps playing?** Nothing changes until you name one.

## Troubleshooting

| Problem | What to do |
|---|---|
| "No SmartThings token found" or "SmartThings needs you to sign in again" | Run `npm run signin` in the project folder |
| The token is refused | Run `npm run signin`. If you use a token instead, it has probably expired: replace the line in `token.txt` |
| "The settings need fixing" or "config.json can't be read" | Correct the setting it names, then restart the server |
| "SmartThings is limiting requests" | Wait for the time it gives |
| No device matches, or more than one does | Run `npm run check`, then put a more exact name in `config.json` and restart the server |
| "Windows sees: nothing" | Start the music on this PC first |
| New tools don't show up | Restart the MCP app or start a new session |

## Development

```
npm test
npm run test:widget
npm run build
npm run quality
```

`test:widget` needs Windows, and opens a separate copy of the widget for a few seconds. `build` makes the release files in `dist/`. `quality` takes a minute or two and works out the score below, without the two parts that only GitHub measures: CodeQL and the PowerShell analysis.

The tests use stand-ins for SmartThings and Windows playback. They never touch a real speaker or your music. GitHub runs them on Windows and Linux for every push and pull request, and on macOS after each push to `main`.

### Quality

Every push, pull request and release is measured and scored from 0 to 5 in eight areas. The quality score is their average. The **Quality gate** check fails, and a release isn't published, if the score is below **4.5** or any target is missed. On a pull request, the results are also posted as one comment, which is updated after each push.

| Area | Target | Measured by | Score |
|---|---|---|---|
| Tests | All pass | Node.js test runner | Share that pass × 5 |
| Functional coverage | Every tool is tested both working and failing | `test/tools.test.mjs` | Share of tools × 5 |
| Code coverage | At least 90% of lines, 85% of branches, 90% of functions | c8 | Average ÷ 20 |
| Test effectiveness | The tests catch at least 80% of bugs planted on purpose | Stryker | Percentage ÷ 20 |
| Duplication | At most 3% | jscpd | 5, minus 1 for each 3% |
| Architecture | No circular dependencies, unused modules or broken layer rules | dependency-cruiser | 5, minus 1 for each |
| Maintainability | No errors, and no function with a complexity above 10 | ESLint, SonarJS rules, PSScriptAnalyzer | 5, minus 0.5 for each error and 0.1 for each warning |
| Security | No alerts in the code, and no package with a high or critical hole | CodeQL, ESLint security rules, npm audit | 5, minus 1 for each alert, 5 for each high or critical hole, 0.5 for each moderate and 0.1 for each low |

The 3% limit is SonarQube's own, and the coverage targets are stricter than its 80%. The score itself is this project's own, not a SonarQube rating. The widget's PowerShell code counts in duplication, maintainability and its own test, but not in code coverage or test effectiveness. OpenSSF Scorecard separately rates how safely the repository is run.

### Releasing

`main` only takes pull requests that pass the **Quality gate** check.

1. On a new branch, change the version with `npm version 1.1.0 --no-git-tag-version`, and describe it in `CHANGELOG.md` under `## 1.1.0 (date)`.
2. Open a pull request and merge it when **Quality gate** passes.
3. Get the merged version: `git switch main`, then `git pull`.
4. Push the tag: `git tag v1.1.0`, then `git push origin v1.1.0`.

GitHub then tests the server and the widget, works out the quality score, builds the files and publishes the release, with the score and a full test report. If anything fails or the score is too low, nothing is published. The report of any other run is on its page under **Actions**.

Publishing to npm is off until it is set up once: publish the first version by hand with `npm publish`, add this repository and `release.yml` as a trusted publisher in the package's settings on npmjs.com, then set the repository variable `NPM_PUBLISH` to `true` on GitHub.

### Files

| File | What it holds |
|---|---|
| `src/server.mjs` | Puts the parts together |
| `src/tools/` | The tools, grouped by what they control |
| `src/speaker.mjs` | Finds the one allowed speaker and talks to it |
| `src/approval.mjs` | The volume limit and its approval question |
| `src/smartthings.mjs` | Requests to SmartThings |
| `src/pc-media.mjs`, `src/pc-media.ps1` | Playback on Windows |
| `src/settings.mjs` | Reads the settings and token |
| `src/login.mjs`, `signin/` | Signs in to SmartThings and renews the login |
| `src/check.mjs` | The setup check |
| `widget/widget.ps1`, `widget/widget.xaml` | The desktop widget and its layout |
| `src/bridge.mjs`, `widget/bridge.mjs` | Connect the widget to the same tools and limits |

## Security

Please report security problems privately. [SECURITY.md](SECURITY.md) explains how, and what the server promises.

## Credits

The addresses for most of the sound settings come from [LocalThings](https://github.com/mbillow/localthings), which controls Samsung devices over the local network.

## License

[MIT](LICENSE)
