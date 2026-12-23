// Signing in once: the login is renewed in time, by one program, and never by surprise. SmartThings' own tool is replaced by a stand-in.
// Every sign-in here gets a stand-in for the download too: with a planted bug, the real npm could reinstall this whole project.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { SpeakerError } from "../src/errors.mjs";
import { loginToken, SIGN_IN_AGAIN, signIn } from "../src/login.mjs";
import { getToken } from "../src/settings.mjs";

const MINUTE = 60_000;
const online = async () => new Response(null, { status: 401 });

/** A server folder. `minutes` is how long its saved login still lasts; without it nobody has signed in. */
function folder(t, minutes) {
  const path = mkdtempSync(join(tmpdir(), "speaker-login-"));
  t.after(() => rmSync(path, { recursive: true, force: true, maxRetries: 5 }));
  mkdirSync(join(path, "signin", "data"), { recursive: true });
  const at = (name) => join(path, "signin", name);
  const save = (accessToken, inMinutes) => writeFileSync(at("data/login.json"), JSON.stringify({ "default:api.smartthings.com": { accessToken, refreshToken: "r", expires: new Date(Date.now() + inMinutes * MINUTE).toISOString() } }));
  if (minutes !== undefined) save("old", minutes);
  const started = [];
  /** The stand-in: saves a new login unless `refuses`, then gives its place back. */
  const tool = ({ refuses = false, ends = true } = {}) => async (task) => {
    started.push(task);
    await new Promise((r) => setTimeout(r, 20));
    if (!refuses) save("new", 24 * 60);
    if (!ends) return new Promise(() => {});
    rmSync(at("data/busy"), { force: true });
  };
  return { path, root: pathToFileURL(path + "/"), at, save, started, tool };
}

test("without a sign-in there is no login, and a damaged one counts as none", async (t) => {
  const f = folder(t);
  assert.deepEqual(await loginToken({ root: f.root }), {});
  for (const text of ["", "{", "{}", "null", '{"default":null}']) {
    writeFileSync(f.at("data/login.json"), text);
    assert.deepEqual(await loginToken({ root: f.root }), {});
  }
});

test("a login with more than 45 minutes left is used as it is", async (t) => {
  const f = folder(t, 46);
  const fetch = () => assert.fail("nothing to ask");
  assert.deepEqual(await loginToken({ root: f.root, fetch, start: f.tool(), waitMs: 1_500 }), { token: "old" });
  assert.deepEqual(f.started, []);
});

test("a login that soon runs out, or already did, is renewed without the person", async (t) => {
  for (const minutes of [44, -3000]) {
    const f = folder(t, minutes), asked = [];
    const fetch = async (url, { method }) => { asked.push([method, url]); return online(); };
    assert.deepEqual(await loginToken({ root: f.root, fetch, start: f.tool(), waitMs: 1_500 }), { token: "new" });
    assert.deepEqual(await loginToken({ root: f.root, fetch, start: f.tool(), waitMs: 1_500 }), { token: "new" });
    assert.deepEqual([f.started, asked], [["renew"], [["HEAD", "https://auth-global.api.smartthings.com/"]]]);
  }
});

test("several programs renew one login only once, and all get the new one", async (t) => {
  const f = folder(t, -5), start = f.tool();
  const all = await Promise.all([1, 2, 3, 4].map(() => loginToken({ root: f.root, fetch: online, start, waitMs: 1_500 })));
  assert.deepEqual([all, f.started], [Array(4).fill({ token: "new" }), ["renew"]]);
  assert.equal(existsSync(f.at("data/refused")), false);
});

test("without internet no sign-in page is opened, and a later try renews it", async (t) => {
  const f = folder(t, -5);
  assert.deepEqual(await loginToken({ root: f.root, fetch: async () => { throw new TypeError("offline"); }, start: f.tool(), waitMs: 1_500 }), { token: "old" });
  assert.deepEqual(f.started, []);
  assert.deepEqual(await loginToken({ root: f.root, fetch: online, start: f.tool(), waitMs: 1_500 }), { token: "new" });
});

test("a refused login opens the sign-in page once, and is still used until it runs out", async (t) => {
  const f = folder(t, 30), start = f.tool({ refuses: true });
  for (let i = 0; i < 3; i++) assert.deepEqual(await loginToken({ root: f.root, fetch: online, start, waitMs: 1_500 }), { token: "old" });
  assert.deepEqual(f.started, ["renew"]);

  f.save("old", 0.5);
  for (let i = 0; i < 3; i++) assert.deepEqual(await loginToken({ root: f.root, fetch: online, start, waitMs: 1_500 }), { problem: SIGN_IN_AGAIN });
  assert.deepEqual(f.started, ["renew", "renew"]);
  f.save("again", 24 * 60);
  assert.deepEqual(await loginToken({ root: f.root, fetch: online, start, waitMs: 1_500 }), { token: "again" });
});

test("a tool that ends without a new login isn't waited for any longer", async (t) => {
  const f = folder(t, -5), begun = Date.now();
  assert.deepEqual(await loginToken({ root: f.root, fetch: online, start: f.tool({ refuses: true }), waitMs: 1_500 }), { problem: SIGN_IN_AGAIN });
  assert.ok(Date.now() - begun < 1_000);
});

test("while the sign-in page stays open, tools don't wait for it longer than they should", async (t) => {
  const f = folder(t, -5), start = f.tool({ refuses: true, ends: false }), begun = Date.now();
  assert.deepEqual(await loginToken({ root: f.root, fetch: online, start, waitMs: 200 }), { problem: SIGN_IN_AGAIN });
  assert.ok(Date.now() - begun >= 200 && Date.now() - begun < 5_000);
  await assert.rejects(signIn({ root: f.root, node: "24.0.0", start, install: async () => { mkdirSync(f.at("node_modules/@smartthings/cli"), { recursive: true }); writeFileSync(f.at("node_modules/@smartthings/cli/package.json"), "{}"); } }), /already open in your browser/);
  assert.deepEqual(f.started, ["renew"]);
});

test("waiting for another program doesn't count as a refusal, and a place left by a crash is freed", async (t) => {
  const f = folder(t, -5), ago = (minutes) => new Date(Date.now() - minutes * MINUTE);
  writeFileSync(f.at("data/busy"), "");
  utimesSync(f.at("data/busy"), ago(10), ago(10));
  assert.deepEqual(await loginToken({ root: f.root, fetch: online, start: f.tool(), waitMs: 100 }), { problem: SIGN_IN_AGAIN });
  assert.deepEqual([f.started, existsSync(f.at("data/refused"))], [[], false]);
  utimesSync(f.at("data/busy"), ago(12), ago(12));
  assert.deepEqual(await loginToken({ root: f.root, fetch: online, start: f.tool(), waitMs: 1_500 }), { token: "new" });
});

test("after a crash, several programs still renew the login only once", async (t) => {
  for (let round = 0; round < 10; round++) {
    const f = folder(t, -5), start = f.tool(), longAgo = new Date(Date.now() - 12 * MINUTE);
    writeFileSync(f.at("data/busy"), "");
    utimesSync(f.at("data/busy"), longAgo, longAgo);
    const all = await Promise.all(Array.from({ length: 8 }, () => loginToken({ root: f.root, fetch: online, start, waitMs: 1_500 })));
    assert.deepEqual([all, f.started], [Array(8).fill({ token: "new" }), ["renew"]]);
  }
});

test("the login comes before a token saved by hand, which is the backup", async (t) => {
  const f = folder(t, 600);
  writeFileSync(join(f.path, "token.txt"), "by-hand");
  const token = (start) => getToken({ env: {}, root: f.root, fetch: online, start, waitMs: 1_500 });
  assert.equal(await token(), "old");
  f.save("old", -5);
  assert.equal(await token(f.tool({ refuses: true })), "by-hand");
  rmSync(join(f.path, "token.txt"));
  await assert.rejects(token(), (e) => e instanceof SpeakerError && e.message === SIGN_IN_AGAIN);
  rmSync(f.at("data/login.json"));
  assert.equal(await token(), undefined);
});

test("signing in downloads SmartThings' tool once, says what happens, and saves the login", async (t) => {
  const f = folder(t), said = [], installs = [];
  const install = async ({ folder: where }) => {
    installs.push(join(where));
    mkdirSync(f.at("node_modules/@smartthings/cli"), { recursive: true });
    writeFileSync(f.at("node_modules/@smartthings/cli/package.json"), "{}");
  };
  const options = { root: f.root, install, start: f.tool(), node: "24.0.0", log: (text) => said.push(text) };
  assert.equal(await signIn(options), "You're signed in. The login renews itself from now on.");
  const page = "A SmartThings page opens in your browser. Sign in with the Samsung account your speaker is on.";
  assert.deepEqual([said, installs], [["Downloading SmartThings' sign-in tool...", page], [join(f.at(""), "/")]]);
  await new Promise((r) => setTimeout(r, 5));
  await signIn(options);
  assert.deepEqual([said.length, installs.length, f.started], [3, 1, ["signin", "signin"]]);
  assert.deepEqual(await loginToken({ root: f.root }), { token: "new" });
});

test("a sign-in that can't work or wasn't finished says why", async (t) => {
  const f = folder(t, 600), install = async () => {}, start = f.tool({ refuses: true });
  const why = (options) => signIn({ root: f.root, install, start, node: "26.1.0", ...options }).then(assert.fail, (e) => { assert.ok(e instanceof SpeakerError); return e.message; });
  assert.equal(await why({ node: "22.9.0" }), "Signing in needs Node.js 24 or later, and this is 22.9.0. Update Node.js, or use a token instead.");
  assert.equal(await why(), "SmartThings' sign-in tool couldn't be downloaded. Check the internet connection and try again.");
  mkdirSync(f.at("node_modules/@smartthings/cli"), { recursive: true });
  writeFileSync(f.at("node_modules/@smartthings/cli/package.json"), "{}");
  assert.equal(await why(), "The sign-in wasn't finished. Try again.");
  rmSync(f.at("data/login.json"));
  assert.equal(await why(), "The sign-in wasn't finished. Try again.");
});

test("the tool runs as a program of its own, with the task and its files", async (t) => {
  const f = folder(t, -5);
  writeFileSync(f.at("tool.mjs"), `import { readFileSync, rmSync, writeFileSync } from "node:fs";
    const [task, login, busy] = process.argv.slice(2);
    readFileSync(busy);
    writeFileSync(login, JSON.stringify({ a: { accessToken: task, expires: new Date(Date.now() + 9e7).toISOString() } }));
    rmSync(busy);`);
  assert.deepEqual(await loginToken({ root: f.root, fetch: online }), { token: "renew" });
  mkdirSync(f.at("node_modules/@smartthings/cli"), { recursive: true });
  writeFileSync(f.at("node_modules/@smartthings/cli/package.json"), "{}");
  await signIn({ root: f.root, node: "24.0.0", install: async () => {} });
  assert.deepEqual(await loginToken({ root: f.root }), { token: "signin" });
});
