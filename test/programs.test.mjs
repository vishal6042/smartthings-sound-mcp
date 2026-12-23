// Starts the real programs: the server, its check command, the widget's connection and Windows' media controls.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { signIn } from "../src/login.mjs";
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

test("the sign-in command waits for the person, and says how it ended", { skip: Number.parseInt(process.versions.node, 10) < 24 && "needs Node.js 24" }, async (t) => {
  // A copy of the server, with a stand-in for SmartThings' tool. The first sign-in takes a moment, the second isn't finished.
  const path = mkdtempSync(join(tmpdir(), "speaker-signin-")), at = (name) => join(path, "signin", name);
  t.after(() => rmSync(path, { recursive: true, force: true, maxRetries: 5 }));
  for (const file of ["index.mjs", "package.json", "src"]) cpSync(program(file), join(path, file), { recursive: true });
  symlinkSync(program("node_modules"), join(path, "node_modules"), "junction");
  mkdirSync(at("node_modules/@smartthings/cli"), { recursive: true });
  writeFileSync(at("node_modules/@smartthings/cli/package.json"), "{}");
  writeFileSync(at("tool.mjs"), `import { existsSync, rmSync, writeFileSync } from "node:fs";
    const [task, login, busy] = process.argv.slice(2);
    setTimeout(() => {
      if (!existsSync(login)) writeFileSync(login, JSON.stringify({ a: { accessToken: task, expires: new Date(Date.now() + 9e7).toISOString() } }));
      rmSync(busy);
    }, 300);`);
  const command = () => new Promise((resolve) => {
    execFile(process.execPath, [join(path, "index.mjs"), "signin"], (e, out, err) => resolve({ code: e?.code ?? 0, out, err }));
  });
  const page = "A SmartThings page opens in your browser. Sign in with the Samsung account your speaker is on.\n";
  assert.deepEqual(await command(), { code: 0, out: `${page}You're signed in. The login renews itself from now on.\n`, err: "" });
  assert.deepEqual(await command(), { code: 1, out: page, err: "The sign-in wasn't finished. Try again.\n" });
});

test("npm installs exactly what the sign-in tool's lock file names", async (t) => {
  const path = mkdtempSync(join(tmpdir(), "speaker-npm-")), at = (name) => join(path, "signin", name);
  t.after(() => rmSync(path, { recursive: true, force: true, maxRetries: 5 }));
  const needs = { dependencies: { "@smartthings/cli": "file:cli" } }, cli = { name: "@smartthings/cli", version: "1.0.0" };
  mkdirSync(at("cli"), { recursive: true });
  writeFileSync(at("cli/package.json"), JSON.stringify(cli));
  writeFileSync(at("package.json"), JSON.stringify(needs));
  const options = { root: pathToFileURL(`${path}/`), node: "24.0.0", start: async () => {} };
  await assert.rejects(signIn(options), /couldn't be downloaded/);
  writeFileSync(at("package-lock.json"), JSON.stringify({ lockfileVersion: 3, packages: { "": needs, cli, "node_modules/@smartthings/cli": { resolved: "cli", link: true } } }));
  await assert.rejects(signIn(options), /wasn't finished/);
  assert.deepEqual(JSON.parse(readFileSync(at("node_modules/@smartthings/cli/package.json"), "utf8")), cli);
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
