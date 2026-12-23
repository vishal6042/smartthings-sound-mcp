// The contract of every tool: it works when all is well, and explains itself when not. A new tool must be added here.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { SpeakerError } from "../src/errors.mjs";
import { createServer } from "../src/server.mjs";

const EXAMPLES = {
  list_audio_devices: [{}, "Studio: audioVolume, audioMute, audioNotification, execute"],
  get_speaker_status: [{}, /"name": "Studio"[^]*"volume": 12[^]*"volumeLimit": 40/],
  set_volume: [{ level: 12 }, "Volume is now 12."],
  set_mute: [{ muted: true }, '"Studio" is now muted.'],
  set_bass: [{ level: 2 }, /^Bass 2 was sent to "Studio"/],
  set_treble: [{ level: -2 }, /^Treble -2 was sent to "Studio"/],
  set_night_mode: [{ on: true }, /^Night Mode on was sent/],
  set_voice_amplifier: [{ on: false }, /^Active Voice Amplifier Pro off was sent/],
  set_voice_enhancement: [{ on: true }, /^Voice Enhancement on was sent/],
  set_spacefit: [{ on: true }, /^SpaceFit Sound Pro on was sent/],
  set_auto_volume: [{ on: false }, /^Auto Volume off was sent/],
  set_sound_mode: [{ mode: "music" }, /^Sound mode music was sent/],
  set_equalizer: [{ preset: "jazz" }, /^Equalizer jazz was sent/],
  control_playback: [{ action: "pause" }, 'Player confirmed "pause". It is now paused.'],
  play_link: [{ url: "https://example.com/a.mp3" }, 'The link was sent to "Studio" at volume 20.'],
};

const CAPABILITIES = ["audioVolume", "audioMute", "audioNotification", "execute"];
const DEVICES = { items: [{ deviceId: "1", label: "Studio", components: [{ id: "main", capabilities: CAPABILITIES.map((id) => ({ id })) }] }] };
const STATUS = { components: { main: { audioVolume: { volume: { value: 12 } }, audioMute: { mute: { value: "muted" } } } } };

function healthy(url) {
  if (url.endsWith("/commands")) return { results: [{ status: "ACCEPTED" }] };
  return url.endsWith("/status") ? STATUS : DEVICES;
}

async function connect(works) {
  const fetch = async (url) => (works ? new Response(JSON.stringify(healthy(url))) : new Response("{}", { status: 401 }));
  const fail = async () => { throw new SpeakerError("Windows couldn't read or control playback on this PC."); };
  const pcMedia = works
    ? { list: async () => [{ app: "Player", status: "Playing" }], control: async () => ({ confirmed: true, now: { status: "Paused" } }) }
    : { list: fail, control: fail };
  const server = createServer({ config: { speaker: "", maxVolume: 40 }, getToken: async () => "t", fetch, pcMedia, retryMs: 1, settleMs: 0 });
  const client = new Client({ name: "test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

const { tools } = await (await connect(true)).listTools();
for (const { name } of tools) {
  test(`tool ${name} works`, async () => {
    const [args, expected] = EXAMPLES[name];
    const r = await (await connect(true)).callTool({ name, arguments: args });
    assert.ok(!r.isError, r.content[0].text);
    if (typeof expected === "string") assert.equal(r.content[0].text, expected);
    else assert.match(r.content[0].text, expected);
  });

  test(`tool ${name} explains a failure`, async () => {
    const r = await (await connect(false)).callTool({ name, arguments: EXAMPLES[name][0] });
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /SmartThings rejected the token|Windows couldn't/);
  });
}
