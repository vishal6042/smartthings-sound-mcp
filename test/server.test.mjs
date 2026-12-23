import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { createServer } from "../src/server.mjs";

const ALL = ["switch", "audioVolume", "audioMute", "mediaPlayback", "mediaTrackControl", "audioNotification", "execute"];
const device = (deviceId, label, caps) => ({ deviceId, label, components: [{ id: "main", capabilities: caps.map((id) => ({ id })) }] });

/** A stand-in for SmartThings. `answer` is the person's reply to an approval question. */
async function setup({ devices = [device("spk", "My Music Studio 5", ALL), device("tv", "Living room TV", ALL)], answer, httpStatus, token = "t0ken", pages, failStatus, sessions = [], confirmed = true } = {}) {
  const sent = [], calls = [], asked = [];
  let volume = 15;
  const fetch = async (url, init) => {
    calls.push({ url, auth: init.headers.Authorization });
    const json = (o, status = 200) => new Response(JSON.stringify(o), { status });
    if (httpStatus) return json({}, httpStatus);
    if (url.endsWith("/commands")) {
      const [c] = JSON.parse(init.body).commands;
      sent.push([url.split("/").at(-2), c.capability, c.command, ...c.arguments]);
      if (c.command === "setVolume") volume = c.arguments[0];
      return json({ results: [{ status: "ACCEPTED" }] });
    }
    if (url.endsWith("/status")) return failStatus ? json({}, 500) : json({ components: { main: { audioVolume: { volume: { value: volume } } } } });
    return json(pages ? pages[url] : { items: devices });
  };
  const media = [];
  const pcMedia = {
    list: async () => (sessions instanceof Error ? Promise.reject(sessions) : sessions),
    control: async (action, app) => { media.push([action, app]); return { confirmed, now: { app, status: action === "pause" && confirmed ? "Paused" : "Playing" } }; },
  };
  const server = createServer({ pcMedia, config: { speaker: "music studio", maxVolume: 40 }, getToken: async () => token, fetch, retryMs: 1, settleMs: 0 });
  const client = new Client({ name: "test", version: "1" }, { capabilities: answer ? { elicitation: {} } : {} });
  if (answer) client.setRequestHandler(ElicitRequestSchema, async (r) => { asked.push(r.params.message); return answer; });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return { error: !!r.isError, text: r.content[0].text };
  };
  return { call, sent, calls, asked, media };
}

test("volume within the limit is set without asking", async () => {
  const s = await setup({ answer: { action: "decline" } });
  assert.deepEqual(await s.call("set_volume", { level: 40 }), { error: false, text: "Volume is now 40." });
  assert.deepEqual(s.sent, [["spk", "audioVolume", "setVolume", 40]]);
  assert.equal(s.asked.length, 0);
});

test("volume over the limit is set only after a person approves", async () => {
  const s = await setup({ answer: { action: "accept", content: { approve: true } } });
  assert.equal((await s.call("set_volume", { level: 41 })).error, false);
  assert.equal(s.asked.length, 1);
  assert.equal(s.sent.length, 1);
});

for (const [why, answer] of Object.entries({
  "the app can't ask": undefined,
  "the person declines": { action: "decline" },
  "the question is dismissed": { action: "cancel" },
  "the box isn't ticked": { action: "accept", content: { approve: false } },
})) {
  test(`nothing over the limit is sent when ${why}`, async () => {
    const s = await setup({ answer });
    assert.equal((await s.call("set_volume", { level: 90 })).error, true);
    assert.equal((await s.call("play_link", { url: "https://example.com/a.mp3", level: 90 })).error, true);
    assert.deepEqual(s.sent, []);
  });
}

test("invalid volume and links are refused", async () => {
  const s = await setup();
  for (const level of [-1, 101, 10.5, "20"]) assert.equal((await s.call("set_volume", { level })).error, true);
  for (const url of ["file:///c:/x.mp3", "nonsense"]) assert.equal((await s.call("play_link", { url })).error, true);
  assert.deepEqual(s.sent, []);
});

test("mute and links use the right SmartThings controls", async () => {
  const s = await setup();
  await s.call("set_mute", { muted: true });
  await s.call("set_mute", { muted: false });
  await s.call("play_link", { url: "https://example.com/a.mp3" });
  assert.deepEqual(s.sent.map(([, ...c]) => c.join(" ")), [
    "audioMute mute", "audioMute unmute", "audioNotification playTrack https://example.com/a.mp3 20",
  ]);
  assert.ok(s.sent.every(([id]) => id === "spk"), "only the chosen speaker is controlled");
});

for (const tone of ["bass", "treble"]) {
  test(`${tone} is sent within its range and never reported as confirmed`, async () => {
    const s = await setup();
    for (const level of [-7, 7, 1.5]) assert.equal((await s.call(`set_${tone}`, { level })).error, true);
    assert.deepEqual(s.sent, []);
    const r = await s.call(`set_${tone}`, { level: -4 });
    assert.equal(r.error, false);
    assert.match(r.text, /isn't confirmed/);
    assert.deepEqual(s.sent, [["spk", "execute", "execute", "/sec/networkaudio/tone", { [`x.com.samsung.networkaudio.${tone}`]: -4 }]]);
  });
}

for (const [name, address, field] of [
  ["set_night_mode", "advancedaudio", "x.com.samsung.networkaudio.nightmode"],
  ["set_voice_amplifier", "av/soundsetting", "activevoiceamplifier"],
  ["set_voice_enhancement", "advancedaudio", "x.com.samsung.networkaudio.voiceamplifier"],
  ["set_spacefit", "av/soundsetting", "spacefitsound"],
  ["set_auto_volume", "av/soundsetting", "autovolume"],
]) {
  test(`${name} sends on or off and never reports it as confirmed`, async () => {
    const s = await setup();
    assert.match((await s.call(name, { on: true })).text, /on was sent.*isn't confirmed/);
    await s.call(name, { on: false });
    assert.deepEqual(s.sent, [1, 0].map((v) => ["spk", "execute", "execute", `/sec/networkaudio/${address}`, { [field]: v }]));
  });
}

test("sound mode uses the speaker's own names and refuses others", async () => {
  const s = await setup();
  assert.equal((await s.call("set_sound_mode", { mode: "game" })).error, true);
  for (const mode of ["adaptive", "standard", "music"]) assert.match((await s.call("set_sound_mode", { mode })).text, /isn't confirmed/);
  assert.deepEqual(s.sent, ["AI adaptive sound", "standard", "music"].map((v) => ["spk", "execute", "execute", "/sec/networkaudio/soundmode", { "x.com.samsung.networkaudio.soundmode": v }]));
});

test("the equalizer takes a preset or seven bands, never both or neither", async () => {
  const s = await setup(), P = "x.com.samsung.networkaudio.", up = [4, 2, 0, -2, 0, 2, 6];
  for (const args of [{}, { preset: "jazz", bands: up }]) {
    const r = await s.call("set_equalizer", args);
    assert.deepEqual([r.error, r.text], [true, "Give either a preset or seven bands. Nothing was changed."]);
  }
  for (const args of [{ preset: "rock" }, { bands: [0, 0, 0] }, { bands: [7, 0, 0, 0, 0, 0, 0] }]) assert.equal((await s.call("set_equalizer", args)).error, true);
  assert.deepEqual(s.sent, []);

  assert.match((await s.call("set_equalizer", { preset: "jazz" })).text, /^Equalizer jazz was sent.*isn't confirmed/);
  assert.match((await s.call("set_equalizer", { bands: up })).text, /^Equalizer 4, 2, 0, -2, 0, 2, 6 was sent/);
  for (const preset of ["normal", "pop", "classic"]) await s.call("set_equalizer", { preset });
  const named = (name) => ({ [`${P}EQname`]: name, [`${P}action`]: "setEQmode" });
  const curve = (bands) => ({ [`${P}EQname`]: "NONE", [`${P}EQband`]: bands, [`${P}action`]: "setEQvalue" });
  assert.deepEqual(s.sent, [named("JAZZ"), curve(["4", "2", "0", "-2", "0", "2", "6"]), curve(Array(7).fill("0")), named("POP"), named("CLASSIC")]
    .map((settings) => ["spk", "execute", "execute", "/sec/networkaudio/eq", settings]));
});

test("a control the speaker lacks is explained, not sent", async () => {
  const s = await setup({ devices: [device("spk", "Music Studio 5", ["audioVolume"])] });
  const r = await s.call("set_mute", { muted: true });
  assert.match(r.text, /doesn't offer audioMute/);
  assert.deepEqual(s.sent, []);
});

const chrome = { app: "Chrome", status: "Playing", title: "Song" }, spotify = { app: "Spotify.exe", status: "Paused", title: "Other" };

test("playback goes to the one app that fits the action", async () => {
  const s = await setup({ sessions: [chrome, spotify] });
  assert.match((await s.call("control_playback", { action: "pause" })).text, /Chrome confirmed "pause".*paused/);
  await s.call("control_playback", { action: "next" });
  await s.call("control_playback", { action: "play" });
  assert.deepEqual(s.media, [["pause", "Chrome"], ["next", "Chrome"], ["play", "Spotify.exe"]]);
  assert.deepEqual(s.sent, [], "SmartThings isn't used for playback");
});

test("with several apps playing, nothing happens until one is named", async () => {
  const s = await setup({ sessions: [chrome, { ...spotify, status: "Playing" }] });
  const r = await s.call("control_playback", { action: "pause" });
  assert.equal(r.error, true);
  assert.match(r.text, /Chrome, Spotify\.exe.*Ask the person/);
  assert.deepEqual(s.media, []);
  await s.call("control_playback", { action: "pause", app: "spotify.exe" });
  assert.deepEqual(s.media, [["pause", "Spotify.exe"]]);
});

test("nothing playing, an unknown app or an unconfirmed pause is an error", async () => {
  for (const [options, args, message] of [
    [{}, {}, /No playing music.*nothing/],
    [{ sessions: [chrome] }, { app: "VLC" }, /No app called "VLC".*Chrome/],
    [{ sessions: [chrome], confirmed: false }, {}, /didn't confirm/],
  ]) {
    const r = await (await setup(options)).call("control_playback", { action: "pause", ...args });
    assert.equal(r.error, true);
    assert.match(r.text, message);
  }
});

test("speaker status still works if Windows playback can't be read", async () => {
  const r = await (await setup({ sessions: new Error("no access") })).call("get_speaker_status");
  assert.equal(r.error, false);
  assert.equal(JSON.parse(r.text).volume, 15);
});

test("no match or several matches stops with the device names", async () => {
  const none = await setup({ devices: [device("tv", "TV", ALL)] });
  assert.match((await none.call("set_volume", { level: 5 })).text, /No device matches.*"TV"/);
  const two = await setup({ devices: [device("a", "Music Studio A", ALL), device("b", "Music Studio B", ALL)] });
  assert.match((await two.call("set_volume", { level: 5 })).text, /More than one/);
  assert.deepEqual([...none.sent, ...two.sent], []);
});

test("missing token, expired token and other errors are clear", async () => {
  assert.match((await (await setup({ token: "" })).call("get_speaker_status")).text, /No SmartThings token/);
  for (const [status, message] of [[401, /expired/], [403, /isn't allowed/], [429, /Wait a minute/], [500, /500/]]) {
    const r = await (await setup({ httpStatus: status })).call("get_speaker_status");
    assert.equal(r.error, true);
    assert.match(r.text, message);
    assert.doesNotMatch(r.text, /t0ken/);
  }
});

test("a failed check after setting volume isn't reported as confirmed", async () => {
  const r = await (await setup({ failStatus: true })).call("set_volume", { level: 10 });
  assert.match(r.text, /was sent, but/);
});

test("paging is followed, but the token is never sent to another site", async () => {
  const base = "https://api.smartthings.com/v1";
  const s = await setup({ pages: {
    [`${base}/devices`]: { items: [], _links: { next: { href: `${base}/devices?page=1` } } },
    [`${base}/devices?page=1`]: { items: [device("spk", "Music Studio", ALL)], _links: { next: { href: "https://evil.example/v1/devices" } } },
  } });
  assert.match((await s.call("list_audio_devices")).text, /Music Studio/);
  assert.equal(s.calls.length, 2);
});
