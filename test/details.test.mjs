// The exact words, requests and edges that people and AI apps depend on.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { loadConfig } from "../src/settings.mjs";
import { SmartThings } from "../src/smartthings.mjs";
import { device, json, start } from "../test-support/harness.mjs";

const over = { level: 90 };
const refused = (why) => ({ error: true, text: `Volume 90 is over the limit of 40. ${why} Nothing was changed.` });

test("what AI apps are told about the server and its tools only changes on purpose", async () => {
  // To accept a change: node scripts/save-tool-list.mjs
  const { client } = await start();
  const seen = { server: client.getServerVersion().name, title: client.getServerVersion().title, instructions: client.getInstructions(), ...await client.listTools() };
  assert.deepEqual(JSON.parse(JSON.stringify(seen)), JSON.parse(await readFile(new URL("tool-list.json", import.meta.url), "utf8")));
});

test("the approval question names the speaker, the volume and the limit, and starts unticked", async () => {
  const asked = [];
  const s = await start({ approve: async (r) => { asked.push(r.params); return { action: "accept", content: { approve: true } }; } });
  assert.equal((await s.call("set_volume", over)).error, false);
  assert.equal(asked[0].message, 'Set "Studio" to volume 90? Your limit is 40.');
  assert.deepEqual(asked[0].requestedSchema, { type: "object", properties: { approve: { type: "boolean", title: "Allow volume 90", default: false } }, required: ["approve"] });
});

test("each way of not approving says why, and nothing is sent", async () => {
  for (const [approve, why] of [
    [undefined, "This app can't show an approval question."],
    [async () => ({ action: "decline" }), "The person didn't approve it."],
    [async () => ({ action: "cancel", content: { approve: true } }), "The person didn't approve it."],
    [async () => { throw new Error("closed"); }, "No approval was received."],
  ]) {
    const s = await start({ approve });
    assert.deepEqual(await s.call("set_volume", over), refused(why));
    assert.equal(s.count("commands"), 0);
  }
});

test("a request carries the token and the exact command for the speaker's main part", async () => {
  const s = await start();
  await s.call("set_bass", { level: 1 });
  const [list, command] = s.requests;
  assert.deepEqual([list.method, command.method], ["GET", "POST"]);
  for (const r of [list, command]) assert.deepEqual(r.headers, { Authorization: "Bearer t0ken", "Content-Type": "application/json", Accept: "application/json" });
  assert.equal(command.url, "https://api.smartthings.com/v1/devices/id%20Studio/commands");
  assert.deepEqual(command.body, { commands: [{ component: "main", capability: "execute", command: "execute", arguments: ["/sec/networkaudio/tone", { "x.com.samsung.networkaudio.bass": 1 }] }] });
});

test("a command the speaker refuses is an error, and an answer without details isn't", async () => {
  const failed = await start({ answers: { commands: { results: [{ status: "FAILED" }] } } });
  assert.deepEqual(await failed.call("set_bass", { level: 1 }), { error: true, text: 'The speaker didn\'t accept "execute".' });
  for (const commands of [{}, { results: [] }]) assert.equal((await (await start({ answers: { commands } })).call("set_bass", { level: 1 })).error, false);
});

test("a volume or mute that isn't confirmed says so", async () => {
  const volume = (value) => ({ components: { main: { audioVolume: { volume: { value } }, audioMute: { mute: { value: "unmuted" } } } } });
  const stale = await start({ answers: { status: volume(5) } });
  assert.equal((await stale.call("set_volume", { level: 9 })).text, "Volume 9 was sent, but SmartThings still reports 5. It can lag by a few seconds.");
  assert.equal((await stale.call("set_mute", { muted: true })).text, 'The mute command was sent to "Studio", but SmartThings hasn\'t confirmed it. It can lag by a few seconds.');
  for (const main of [{}, { audioVolume: {}, audioMute: {} }]) {
    const silent = await start({ answers: { status: { components: { main } } } });
    assert.equal((await silent.call("set_volume", { level: 9 })).text, "Volume 9 was sent, but SmartThings didn't report the new volume. It can lag by a few seconds.");
    assert.match((await silent.call("set_mute", { muted: false })).text, /^The unmute command was sent/);
  }
});

test("the volume is read again only if the first look doesn't confirm it", async () => {
  const seen = (value) => ({ components: { main: { audioVolume: { volume: { value } } } } });
  const quick = await start({ answers: { status: seen(9) } });
  await quick.call("set_volume", { level: 9 });
  assert.equal(quick.count("status"), 1);
  const slow = await start({ answers: { status: (before) => seen(before ? 9 : 5) } });
  assert.equal((await slow.call("set_volume", { level: 9 })).text, "Volume is now 9.");
  assert.equal(slow.count("status"), 2);
});

test("the status shows every value, leaves out what is missing, and explains playback problems", async () => {
  const main = { switch: { switch: { value: "on" } }, audioVolume: { volume: { value: 7 } }, audioMute: { mute: { value: "muted" } }, "samsungvd.audioInputSource": { inputSource: { value: "wifi" } } };
  const full = JSON.parse((await (await start({ answers: { status: { components: { main } } } })).call("get_speaker_status")).text);
  assert.deepEqual(full, { name: "Studio", connection: "online", power: "on", volume: 7, volumeLimit: 40, mute: "muted", input: "wifi", playingOnThisPC: [], offers: ["audioVolume", "audioMute", "audioNotification", "execute"] });
  for (const status of [{}, { components: { main: { switch: {}, audioVolume: {}, audioMute: {}, "samsungvd.audioInputSource": {} } } }]) {
    const s = await start({ answers: { status, health: json({}, 404) }, pcMedia: { list: async () => { throw new Error("No playback here."); } } });
    assert.deepEqual(Object.keys(JSON.parse((await s.call("get_speaker_status")).text)), ["name", "volumeLimit", "playingOnThisPC", "offers"]);
    assert.equal(JSON.parse((await s.call("get_speaker_status")).text).playingOnThisPC, "No playback here.");
  }
});

test("devices are listed one per line, and only those with volume control", async () => {
  const items = [device("A", ["audioVolume", "execute"]), device("Lamp", ["switch"]), { deviceId: "x" }, { deviceId: "y", components: [{ id: "other", capabilities: [{ id: "audioVolume" }] }] }, { ...device("B", ["audioVolume"]), label: "", name: "Named B" }];
  assert.equal((await (await start({ answers: { devices: { items } } })).call("list_audio_devices")).text, "A: audioVolume, execute\nNamed B: audioVolume");
  for (const devices of [{}, { items: [] }]) {
    const none = await start({ answers: { devices } });
    assert.equal((await none.call("list_audio_devices")).text, "No devices with volume control were found in this SmartThings account.");
    assert.match((await none.call("set_bass", { level: 1 })).text, /Devices with volume control: none\./);
  }
});

test("device lists that point back at themselves end", async () => {
  const devices = { items: [], _links: { next: { href: "https://api.smartthings.com/v1/devices" } } };
  const s = await start({ answers: { devices } });
  await s.call("list_audio_devices");
  assert.equal(s.count("devices"), 1);
  const endless = await start({ answers: { devices: (n) => ({ items: [], _links: { next: { href: `https://api.smartthings.com/v1/devices?page=${n}` } } }) } });
  await endless.call("list_audio_devices");
  assert.equal(endless.count("devices"), 50);
});

test("the speaker is looked up again after ten minutes, but not because one command was refused", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const s = await start({ answers: { commands: (n) => (n === 1 ? json({}, 422) : { results: [] }) } });
  for (let i = 0; i < 3; i++) await s.call("set_bass", { level: 1 });
  assert.equal(s.count("devices"), 1);
  t.mock.timers.tick(10 * 60_000);
  await s.call("set_bass", { level: 1 });
  assert.equal(s.count("devices"), 2);
});

test("links are limited to web addresses and real volumes", async () => {
  const s = await start({ approve: async () => ({ action: "accept", content: { approve: true } }) });
  for (const args of [{ url: "ftp://a.b/c.mp3" }, { url: "https://a.b", level: -1 }, { url: "https://a.b", level: 101 }]) assert.equal((await s.call("play_link", args)).error, true);
  assert.match((await s.call("play_link", { url: "nonsense" })).text, /Must be a full http or https address/);
  for (const [args, sent] of [[{ url: "http://a.b/c.mp3", level: 0 }, 0], [{ url: "https://a.b/c.mp3", level: 100 }, 100]]) {
    assert.equal((await s.call("play_link", args)).error, false);
    assert.deepEqual(s.requests.at(-1).body.commands[0], { component: "main", capability: "audioNotification", command: "playTrack", arguments: [args.url, sent] });
  }
});

test("a tool that needs something the speaker lacks names both, and sends nothing", async () => {
  for (const [name, args, needs] of [["set_volume", { level: 1 }, "audioVolume"], ["set_bass", { level: 1 }, "execute"], ["play_link", { url: "https://a.b" }, "audioNotification"]]) {
    const s = await start({ answers: { devices: { items: [{ ...device("Studio", ["audioVolume", "audioMute"]) }] } } });
    const r = await s.call(name, args);
    if (needs === "audioVolume") assert.equal(r.error, false);
    else assert.equal(r.text, `"Studio" doesn't offer ${needs} in SmartThings, so this can't be done. It offers: audioVolume, audioMute.`);
  }
});

test("a bug inside the server is logged, but not shown", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  const s = await start({ pcMedia: { list: async () => { throw new TypeError("secret detail"); } } });
  assert.deepEqual(await s.call("control_playback", { action: "play" }), { error: true, text: "Something went wrong inside the speaker server." });
  assert.equal(logged.mock.callCount(), 1);
  await (await start({ token: "" })).call("get_speaker_status");
  assert.equal(logged.mock.callCount(), 1, "an expected problem isn't logged as a bug");
});

async function problem(answer, options) {
  const api = new SmartThings({ getToken: async () => "t", fetch: async () => answer(), retryMs: 1 });
  return api.request("/x", options).then(() => assert.fail("should fail"), (e) => ({ text: e.message, status: e.status }));
}

test("each kind of SmartThings problem has its own words and keeps its status", async () => {
  const unreadable = await problem(() => new Response("<html>"));
  assert.deepEqual(unreadable, { text: "SmartThings sent an answer that couldn't be read. Try again.", status: 200 });
  assert.deepEqual(await problem(() => new Response("x".repeat(400), { status: 400 })), { text: `SmartThings returned an error (400). ${"x".repeat(300)}`, status: 400 });
  assert.deepEqual(await problem(() => new Response("", { status: 404 })), { text: "SmartThings returned an error (404).", status: 404 });
  assert.deepEqual(await problem(() => json({}, 418)), { text: "SmartThings returned an error (418).", status: 418 });
  assert.equal((await problem(() => json({ error: { message: "y".repeat(400) } }, 400))).text.length, "SmartThings returned an error (400). ".length + 300);
  assert.deepEqual(await problem(() => json({}, 429, { "retry-after": "7" })), { text: "SmartThings is limiting requests. Try again in 7 seconds.", status: 429 });
  assert.equal((await problem(() => json({}, 429, { "x-ratelimit-reset": "60" }))).text, "SmartThings is limiting requests. Try again in 60 seconds.");
  assert.deepEqual(await problem(() => json({}, 401)), {
    status: 401,
    text: "SmartThings rejected the token. It has probably expired. Run \"npm run signin\" in the server's folder to sign in once; that login renews itself. Or create a token, which lasts 24 hours, at https://account.smartthings.com/tokens and save it as the only line in token.txt (or the file named by SMARTTHINGS_TOKEN_FILE). No restart is needed. If the token is in the MCP app's settings instead, change it there and restart the app.",
  });
});

test("only failures that may pass are tried again", async () => {
  for (const [status, tries] of [[500, 3], [503, 3], [400, 1], [404, 1], [499, 1]]) {
    let n = 0;
    await problem(() => { n++; return json({}, status); });
    assert.equal(n, tries, `status ${status}`);
  }
});

test("settings at the edges are accepted, and just past them refused", async () => {
  const root = new URL("file:///C:/no/such/folder/");
  const load = (SMARTTHINGS_MAX_VOLUME, SMARTTHINGS_SPEAKER) => loadConfig({ env: { SMARTTHINGS_MAX_VOLUME, SMARTTHINGS_SPEAKER }, root });
  assert.deepEqual(await load("100", " Den "), { speaker: "Den", maxVolume: 100 });
  assert.deepEqual(await load("  ", "  "), { speaker: "", maxVolume: 40 });
  for (const bad of ["-1", "101", "1.5"]) {
    assert.equal((await load(bad)).problem, 'The settings need fixing. "maxVolume" (SMARTTHINGS_MAX_VOLUME) must be a whole number from 0 to 100. Then restart the server.');
  }
});
