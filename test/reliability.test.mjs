// What happens when SmartThings, the network or the setup misbehaves.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { createServer } from "../src/server.mjs";
import { getToken, loadConfig } from "../src/settings.mjs";

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
const device = (deviceId, label) => ({ deviceId, label, components: [{ id: "main", capabilities: ["audioVolume", "audioMute", "audioNotification", "execute"].map((id) => ({ id })) }] });

/** `on` can answer a request before the healthy stand-in does. It gets the kind of request and how many came before. */
async function setup({ on = () => {}, devices = [device("spk", "Music Studio")], config = {}, approve } = {}) {
  const seen = { list: 0, status: 0, command: 0, health: 0 }, sent = [];
  const main = { audioVolume: { volume: { value: 15 } }, audioMute: { mute: { value: "unmuted" } } };
  const fetch = async (url, init) => {
    const kind = url.endsWith("/commands") ? "command" : url.endsWith("/status") ? "status" : url.endsWith("/health") ? "health" : "list";
    const answer = await on(kind, seen[kind]++);
    if (answer) return answer;
    if (kind === "list") return json({ items: devices });
    if (kind === "health") return json({ state: "OFFLINE" });
    if (kind === "status") return json({ components: { main } });
    const [c] = JSON.parse(init.body).commands;
    sent.push([c.command, ...c.arguments]);
    if (c.command === "setVolume") main.audioVolume.volume.value = c.arguments[0];
    if (c.command === "mute") main.audioMute.mute.value = "muted";
    return json({ results: [{ status: "ACCEPTED" }] });
  };
  const server = createServer({ config: { speaker: "music studio", maxVolume: 40, ...config }, getToken: async () => "t0ken", fetch, retryMs: 1, settleMs: 0, pcMedia: { list: async () => [] } });
  const client = new Client({ name: "test", version: "1" }, { capabilities: approve ? { elicitation: {} } : {} });
  if (approve) client.setRequestHandler(ElicitRequestSchema, approve);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name, args = {}, options) => {
    const r = await client.callTool({ name, arguments: args }, undefined, options);
    return { error: !!r.isError, text: r.content[0].text };
  };
  return { call, client, seen, sent };
}

for (const [what, fail] of [
  ["a dropped connection", () => { throw new TypeError("fetch failed"); }],
  ["a server error", () => json({}, 503)],
  ["an unreadable answer", () => new Response("<html>")],
  ["a short rate limit", () => json({}, 429, { "x-ratelimit-reset": "80" })],
]) {
  test(`${what} is tried again and then works`, async () => {
    const s = await setup({ on: (kind, before) => (before === 0 && kind !== "health" ? fail() : undefined) });
    assert.deepEqual(await s.call("set_volume", { level: 20 }), { error: false, text: "Volume is now 20." });
    assert.deepEqual(s.sent, [["setVolume", 20]]);
  });
}

test("a failure that lasts stops after three tries with a clear message", async () => {
  const s = await setup({ on: () => { throw new TypeError("fetch failed"); } });
  const r = await s.call("set_volume", { level: 20 });
  assert.match(r.text, /Couldn't reach SmartThings/);
  assert.equal(s.seen.list, 3);
});

test("a long rate limit isn't waited for, and the wait is given in seconds", async () => {
  for (const [header, seconds] of [["30", 30], ["55052", 56]]) {
    const s = await setup({ on: () => json({}, 429, { "x-ratelimit-reset": header }) });
    assert.match((await s.call("speaker_status")).text, new RegExp(`in ${seconds} seconds`));
    assert.equal(s.seen.list, 1);
  }
});

test("a link that may already be playing is never sent twice", async () => {
  const s = await setup({ on: (kind) => (kind === "command" ? json({}, 502) : undefined) });
  assert.equal((await s.call("play_link", { url: "https://example.com/a.mp3" })).error, true);
  assert.equal(s.seen.command, 1);
});

test("a refused token isn't tried again", async () => {
  const s = await setup({ on: () => json({}, 401) });
  await s.call("speaker_status");
  assert.equal(s.seen.list, 1);
});

test("SmartThings' own reason is shown without its JSON", async () => {
  const s = await setup({ on: (kind) => (kind === "command" ? json({ error: { message: "Constraint.", details: [{ message: "Device is offline." }] } }, 422) : undefined) });
  assert.match((await s.call("set_bass", { level: 1 })).text, /\(422\)\. Constraint\. Device is offline\.$/);
});

test("the speaker is looked up once, and again after it is gone", async () => {
  let gone = false;
  const s = await setup({ on: (kind) => (gone && kind === "command" ? json({}, 404) : undefined) });
  await s.call("set_bass", { level: 1 });
  await s.call("set_treble", { level: 1 });
  assert.equal(s.seen.list, 1);
  gone = true;
  assert.equal((await s.call("set_bass", { level: 2 })).error, true);
  gone = false;
  assert.equal((await s.call("set_bass", { level: 3 })).error, false);
  assert.equal(s.seen.list, 2);
});

test("commands sent together reach the speaker in order, even if the first is slow", async () => {
  const s = await setup({ on: async (kind, before) => { if (kind === "command" && before === 0) await new Promise((r) => setTimeout(r, 30)); } });
  await Promise.all([1, 2, 3].map((level) => s.call("set_bass", { level })));
  assert.deepEqual(s.sent.map((c) => Object.values(c[2])[0]), [1, 2, 3]);
});

test("one failed command doesn't block the next", async () => {
  const s = await setup({ on: (kind, before) => (kind === "command" && before === 0 ? json({}, 422) : undefined) });
  const [first, second] = await Promise.all([s.call("set_bass", { level: 1 }), s.call("set_treble", { level: 2 })]);
  assert.deepEqual([first.error, second.error], [true, false]);
});

test("approval that comes after the request was cancelled changes nothing", async () => {
  const stop = new AbortController();
  let approveNow;
  const s = await setup({ approve: () => new Promise((resolve) => { approveNow = () => resolve({ action: "accept", content: { approve: true } }); stop.abort(); }) });
  await assert.rejects(s.call("set_volume", { level: 90 }, { signal: stop.signal }));
  approveNow();
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(s.sent, []);
});

test("mute is confirmed by reading it back, and an offline speaker shows as offline", async () => {
  const s = await setup();
  assert.equal((await s.call("set_mute", { muted: true })).text, '"Music Studio" is now muted.');
  assert.equal(JSON.parse((await s.call("speaker_status")).text).connection, "offline");
});

test("an exact name wins over a longer one, and no name works with a single device", async () => {
  const both = await setup({ devices: [device("a", "Music Studio"), device("b", "Music Studio 2")] });
  assert.equal((await both.call("set_bass", { level: 1 })).error, false);
  const one = await setup({ config: { speaker: "" } });
  assert.equal((await one.call("set_bass", { level: 1 })).error, false);
  const unsure = await setup({ config: { speaker: "" }, devices: [device("a", "TV"), device("b", "Speaker")] });
  assert.match((await unsure.call("set_bass", { level: 1 })).text, /No speaker is chosen yet.*"TV", "Speaker"/);
  assert.deepEqual(unsure.sent, []);
});

test("tool inputs avoid what some AI apps refuse", async () => {
  const { tools } = await (await setup()).client.listTools();
  for (const t of tools) {
    assert.equal(t.inputSchema.type, "object", t.name);
    assert.doesNotMatch(JSON.stringify(t.inputSchema), /"(format|default|anyOf|oneOf|\$ref)"/, t.name);
    assert.match(t.name, /^[a-z_]{1,40}$/);
    assert.ok(t.description && t.annotations, t.name);
  }
});

async function folder(files) {
  const path = await mkdtemp(join(tmpdir(), "smartthings-sound-mcp-"));
  for (const [name, content] of Object.entries(files)) await writeFile(join(path, name), content);
  return { root: pathToFileURL(`${path}/`), path, done: () => rm(path, { recursive: true }) };
}

test("settings come from config.json, then from the environment, with safe defaults", async () => {
  const f = await folder({ "config.json": '\uFEFF{"speaker":" Kitchen ","maxVolume":25}' }), empty = await folder({});
  assert.deepEqual(await loadConfig({ env: {}, root: f.root }), { speaker: "Kitchen", maxVolume: 25 });
  assert.deepEqual(await loadConfig({ env: { SMARTTHINGS_SPEAKER: "Den", SMARTTHINGS_MAX_VOLUME: "0" }, root: f.root }), { speaker: "Den", maxVolume: 0 });
  assert.deepEqual(await loadConfig({ env: { SMARTTHINGS_SPEAKER: "" }, root: empty.root }), { speaker: "", maxVolume: 40 });
  await Promise.all([f.done(), empty.done()]);
});

test("a mistake in the settings is reported by every tool, and nothing is sent", async () => {
  const broken = await folder({ "config.json": "{speaker:" });
  const problems = [await loadConfig({ env: {}, root: broken.root }), await loadConfig({ env: { SMARTTHINGS_MAX_VOLUME: "loud" }, root: broken.root }), await loadConfig({ env: { SMARTTHINGS_MAX_VOLUME: "101" } })];
  for (const config of problems) {
    assert.ok(config.problem);
    const s = await setup({ config });
    assert.deepEqual(await s.call("set_bass", { level: 1 }), { error: true, text: config.problem });
    assert.equal(s.seen.list, 0);
  }
  await broken.done();
});

test("the token comes from a file first, and a damaged one is explained without showing it", async () => {
  const f = await folder({ "token.txt": "\uFEFFfrom-file\r\n", other: "elsewhere\n", bad: "two words" });
  const env = { SMARTTHINGS_ACCESS_TOKEN: "from-env" };
  assert.equal(await getToken({ env, root: f.root }), "from-file");
  assert.equal(await getToken({ env: { ...env, SMARTTHINGS_TOKEN_FILE: join(f.path, "other") }, root: f.root }), "elsewhere");
  assert.equal(await getToken({ env: { ...env, SMARTTHINGS_TOKEN_FILE: join(f.path, "missing") }, root: f.root }), "from-env");
  await assert.rejects(getToken({ env: { SMARTTHINGS_TOKEN_FILE: join(f.path, "bad") }, root: f.root }), (e) => /isn't readable/.test(e.message) && !/two words/.test(e.message));
  await f.done();
});

test("the real server starts from any folder, even with bad settings, and prints only MCP messages", async () => {
  const client = new Client({ name: "test", version: "1" });
  const noise = [];
  client.onerror = (e) => noise.push(e);
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [fileURLToPath(new URL("../index.mjs", import.meta.url))], cwd: tmpdir(), stderr: "ignore",
    env: { ...process.env, SMARTTHINGS_MAX_VOLUME: "loud" },
  }));
  assert.equal((await client.listTools()).tools.length, 13);
  const r = await client.callTool({ name: "speaker_status", arguments: {} });
  assert.match(r.content[0].text, /must be a whole number/);
  assert.deepEqual(noise, []);
  await client.close();
});
