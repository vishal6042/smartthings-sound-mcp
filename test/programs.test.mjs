// Starts the real programs: the server, its check command, the widget's connection and Windows' media controls.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createPcMedia } from "../src/pc-media.mjs";

const program = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const badSettings = { ...process.env, SMARTTHINGS_MAX_VOLUME: "loud" };

test("the real server starts and lists its tools", async (t) => {
  const client = new Client({ name: "test", version: "1" });
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [program("index.mjs")] }));
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ["control_playback", "get_speaker_status", "list_audio_devices", "play_link", "set_auto_volume", "set_bass", "set_equalizer", "set_mute", "set_night_mode", "set_sound_mode", "set_spacefit", "set_treble", "set_voice_amplifier", "set_voice_enhancement", "set_volume"]);
});

test("the real server starts from any folder, even with bad settings, and prints only MCP messages", async (t) => {
  const client = new Client({ name: "test", version: "1" });
  t.after(() => client.close());
  const noise = [];
  client.onerror = (e) => noise.push(e);
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [program("index.mjs")], cwd: tmpdir(), stderr: "ignore",
    env: badSettings,
  }));
  assert.equal((await client.listTools()).tools.length, 15);
  const r = await client.callTool({ name: "get_speaker_status", arguments: {} });
  assert.match(r.content[0].text, /must be a whole number/);
  assert.deepEqual(noise, []);
});

test("the check command ends with an error code when something is wrong", async () => {
  const { code, stdout } = await new Promise((resolve) => {
    execFile(process.execPath, [program("index.mjs"), "check"], { env: badSettings }, (e, out) => resolve({ code: e?.code, stdout: out }));
  });
  assert.equal(code, 1);
  assert.match(stdout, /must be a whole number/);
});

test("Windows itself can list what is playing", { skip: process.platform !== "win32" && "needs Windows" }, async () => {
  assert.ok(Array.isArray(await createPcMedia().list()));
});

test("the widget's program answers line by line and ends with the widget", async () => {
  const bridge = spawn(process.execPath, [program("widget/bridge.mjs")], { env: badSettings, stdio: ["pipe", "pipe", "inherit"] });
  const lines = createInterface({ input: bridge.stdout });
  bridge.stdin.write(`${JSON.stringify({ id: 1, tool: "set_bass", args: { level: 1 } })}\n`);
  const [line] = await once(lines, "line");
  const reply = JSON.parse(line);
  assert.deepEqual([reply.id, reply.error], [1, true]);
  assert.match(reply.text, /must be a whole number/);
  bridge.stdin.end();
  assert.deepEqual(await once(bridge, "exit"), [0, null]);
});
