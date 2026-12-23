// The setup check, and playback through Windows.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkSetup } from "../src/check.mjs";
import { SpeakerError } from "../src/errors.mjs";
import { createPcMedia } from "../src/pc-media.mjs";

const device = (label) => ({ deviceId: label, label, components: [{ id: "main", capabilities: [{ id: "audioVolume" }, { id: "execute" }] }] });

async function check(devices, config = {}, options = {}) {
  const lines = [];
  const ready = await checkSetup({
    config: { speaker: "studio", maxVolume: 40, ...config }, getToken: async () => "t0ken", retryMs: 1,
    fetch: async () => new Response(JSON.stringify({ items: devices.map(device) })), log: (l) => lines.push(l), ...options,
  });
  return { ready, text: lines.join("\n") };
}

test("the setup check marks the chosen speaker and says it is ready", async () => {
  const r = await check(["TV", "Music Studio"]);
  assert.equal(r.ready, true);
  assert.equal(r.text, "The token works. The volume limit is 40. Devices with volume control:\n   TV\n     audioVolume, execute\n-> Music Studio\n     audioVolume, execute");
});

test("the setup check explains what isn't ready", async () => {
  for (const [devices, config, options, message] of [
    [["TV"], {}, {}, /No devices match "studio"/],
    [["Studio A", "Studio B"], {}, {}, /2 devices match "studio"/],
    [[], {}, {}, /no devices with volume control were found/],
    [["Studio"], { problem: "Fix this." }, {}, /^Fix this\.$/],
    [["Studio"], {}, { getToken: async () => "" }, /No SmartThings token/],
  ]) {
    const r = await check(devices, config, options);
    assert.equal(r.ready, false);
    assert.match(r.text, message);
  }
});

test("the setup check doesn't hide a bug in the program", async () => {
  await assert.rejects(check(["Studio"], {}, { getToken: async () => { throw new TypeError("bug"); } }), TypeError);
});

test("playback asks Windows with the right words and reads its answer", async () => {
  const asked = [];
  const media = createPcMedia({ platform: "win32", run: async (args) => { asked.push(args); return { stdout: '{"ok":true}' }; } });
  assert.deepEqual(await media.list(), { ok: true });
  await media.control("pause", "Chrome");
  assert.deepEqual(asked, [["-Action", "list"], ["-Action", "pause", "-App", "Chrome"]]);
});

test("playback problems are explained without technical details", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  const elsewhere = createPcMedia({ platform: "linux", run: () => assert.fail("must not run") });
  await assert.rejects(elsewhere.list(), (e) => e instanceof SpeakerError && /only on Windows/.test(e.message));
  for (const run of [async () => { throw new Error("secret path"); }, async () => ({ stdout: "not json" })]) {
    await assert.rejects(createPcMedia({ platform: "win32", run }).list(), (e) => e instanceof SpeakerError && /couldn't read or control/.test(e.message));
  }
  assert.equal(logged.mock.callCount(), 2);
});
