import assert from "node:assert/strict";
import { test } from "node:test";
import { createBridge } from "../src/bridge.mjs";

/** The bridge with stand-ins for SmartThings and Windows. `answer` replies to an approval question. */
// The stand-in for signing in is always there, so that no planted bug can open a real sign-in page.
async function setup({ answer, token = "t0ken", signIn = async () => "not asked for" } = {}) {
  const out = [], sent = [];
  let volume = 15;
  const fetch = async (url, init) => {
    const json = (o) => new Response(JSON.stringify(o));
    if (url.endsWith("/commands")) {
      const [c] = JSON.parse(init.body).commands;
      sent.push([c.command, ...c.arguments]);
      if (c.command === "setVolume") volume = c.arguments[0];
      return json({ results: [{ status: "ACCEPTED" }] });
    }
    if (url.endsWith("/status")) return json({ components: { main: { audioVolume: { volume: { value: volume } } } } });
    return json({ items: [{ deviceId: "spk", label: "Music Studio", components: [{ id: "main", capabilities: [{ id: "audioVolume" }, { id: "execute" }] }] }] });
  };
  const handle = await createBridge({
    send: (m) => {
      out.push(m);
      if (m.message) handle({ ask: m.ask, approve: answer });
    },
    config: { speaker: "music", maxVolume: 40 },
    getToken: async () => token,
    signIn,
    fetch,
    pcMedia: { list: async () => [{ app: "Chrome", status: "Playing", title: "Song" }] },
    settleMs: 0,
  });
  return { handle, out, sent };
}

test("the widget runs a tool and gets its result under the same id", async () => {
  const b = await setup();
  await b.handle({ id: 7, tool: "set_volume", args: { level: 20 } });
  assert.deepEqual(b.out, [{ id: 7, error: false, text: "Volume is now 20." }]);
});

test("the widget has the same volume limit: approval sends it, refusal doesn't", async () => {
  const yes = await setup({ answer: true });
  await yes.handle({ id: 1, tool: "set_volume", args: { level: 60 } });
  assert.match(yes.out[0].message, /limit is 40/);
  assert.deepEqual(yes.sent, [["setVolume", 60]]);

  const no = await setup({ answer: false });
  await no.handle({ id: 1, tool: "set_volume", args: { level: 60 } });
  assert.equal(no.out[1].error, true);
  assert.deepEqual(no.sent, []);
});

test("values for one setting are sent in the order they were chosen", async () => {
  const b = await setup();
  await Promise.all([1, 2, 3].map((level) => b.handle({ id: level, tool: "set_bass", args: { level } })));
  assert.deepEqual(b.sent.map((s) => Object.values(s[2])[0]), [1, 2, 3]);
});

test("the widget can start a sign-in, and hears how it ended", async () => {
  const good = await setup({ signIn: async () => "You're signed in." });
  await good.handle({ id: 1, tool: "signin" });
  assert.deepEqual(good.out, [{ id: 1, error: false, text: "You're signed in." }]);
  const bad = await setup({ signIn: async () => { throw new Error("The sign-in wasn't finished."); } });
  await bad.handle({ id: 2, tool: "signin" });
  assert.deepEqual(bad.out, [{ id: 2, error: true, text: "The sign-in wasn't finished." }]);
});

test("playback is listed without a token, while other tools report the problem", async () => {
  const b = await setup({ token: "" });
  await b.handle({ id: 1, tool: "media" });
  await b.handle({ id: 2, tool: "get_speaker_status" });
  assert.equal(JSON.parse(b.out[0].text)[0].title, "Song");
  assert.equal(b.out[1].error, true);
  assert.match(b.out[1].text, /token/);
});
