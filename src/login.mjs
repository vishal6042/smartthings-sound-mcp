/* eslint-disable security/detect-non-literal-fs-filename -- every path is fixed text inside this server's own folder */
import { spawn } from "node:child_process";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { SpeakerError } from "./errors.mjs";

const MINUTE = 60_000;
const RENEW_BELOW_MS = 45 * MINUTE; // SmartThings' tool renews only in the last hour.
const SIGN_IN_MS = 11 * MINUTE; // It waits 10 minutes for the person.
const RENEWS_AT = "https://auth-global.api.smartthings.com/";
const NEEDS_NODE = 24;
const ROOT = new URL("../", import.meta.url);

export const SIGN_IN_AGAIN =
  'SmartThings needs you to sign in again. Finish it on the page that opened in your browser, or run "npm run signin" in the server\'s folder.';

/**
 * The login lives in the server's own folder, like token.txt. Windows gives some apps a private copy of AppData, and two
 * copies of one login would break each other: SmartThings lets each login be renewed only once.
 */
const placesIn = (root) => {
  const at = (name) => fileURLToPath(new URL(`signin/${name}`, root));
  return { folder: at(""), data: at("data"), login: at("data/login.json"), busy: at("data/busy"), refused: at("data/refused"), tool: at("tool.mjs"), installed: at("node_modules/@smartthings/cli/package.json") };
};

/** The saved login, or nothing if nobody signed in. */
async function readLogin({ login }) {
  try {
    const [{ accessToken, expires }] = Object.values(JSON.parse(await readFile(login, "utf8")));
    return { token: accessToken, expires: Date.parse(expires) };
  } catch {
    return undefined;
  }
}

/** Makes a file. True for only one program, even if several try at once. */
const isFirst = (file) => writeFile(file, "", { flag: "wx" }).then(() => true, () => false);

/** True for one program at a time. SmartThings' tool gives the place back when it ends. */
async function take({ data, busy }) {
  await mkdir(data, { recursive: true });
  return (await isFirst(busy)) || ((await freeAfterCrash(busy)) && isFirst(busy));
}

/**
 * Frees a place that a crash left behind. Only the first program to name its exact time may do that. Otherwise a slower
 * one could remove the place that another has just taken, and both would renew the same login.
 */
async function freeAfterCrash(busy) {
  const since = await stat(busy).then((s) => s.mtimeMs, () => Date.now());
  if (Date.now() - since <= SIGN_IN_MS || !(await isFirst(`${busy}-${since}`))) return false;
  await rm(busy, { force: true });
  return true;
}

/** Starts SmartThings' tool, and settles when it ends. A renewal may outlive this program. */
function startTool(task, { tool, login, busy }) {
  const child = spawn(process.execPath, [tool, task, login, busy], { stdio: "ignore", windowsHide: true });
  if (task === "renew") child.unref();
  return new Promise((ended) => child.once("exit", ended).once("error", ended));
}

const canReach = (fetch) => fetch(RENEWS_AT, { method: "HEAD", signal: AbortSignal.timeout(5_000) }).then(() => true, () => false);

/**
 * Gives a token that works, renewing the login first if it soon runs out. Gives nothing if nobody signed in, and a
 * `problem` if the person has to sign in again.
 */
export async function loginToken({ root = ROOT, ...options } = {}) {
  const places = placesIn(root);
  const saved = await readLogin(places);
  if (!saved) return {};
  const left = saved.expires - Date.now();
  if (left > RENEW_BELOW_MS) return { token: saved.token };
  const login = await renew(places, saved, options);
  if (login) return { token: login.token };
  return left > MINUTE ? { token: saved.token } : { problem: SIGN_IN_AGAIN };
}

/** Gives the new login, or nothing if SmartThings refuses to renew this one. */
async function renew(places, saved, { fetch = globalThis.fetch, start = startTool, waitMs = 20_000 }) {
  // A refused login isn't tried again, because each try opens the sign-in page.
  if ((await readFile(places.refused, "utf8").catch(() => "")) === String(saved.expires)) return undefined;
  // Without internet that page couldn't load. With the old token, the request itself explains what is wrong.
  if (!(await canReach(fetch))) return saved;
  // If another program is renewing it already, this waits for that one.
  if (!(await take(places))) return newLogin(places, saved, waitMs);
  const login = await newLogin(places, saved, waitMs, start("renew", places));
  if (!login) await writeFile(places.refused, String(saved.expires));
  return login;
}

/** Waits until the saved login changes, SmartThings' tool ends or the time is up. */
async function newLogin(places, saved, waitMs, tool) {
  const giveUp = Date.now() + waitMs;
  let ended = false;
  tool?.then(() => { ended = true; });
  for (;;) {
    const last = ended || Date.now() >= giveUp;
    const login = await readLogin(places);
    if (login && login.expires !== saved.expires) return login;
    if (last) return undefined;
    await sleep(50);
  }
}

/** Lets the person sign in with their browser. After that the login renews itself. */
export async function signIn(options) {
  const { root, log, install, start, node } = { root: ROOT, log() {}, install: installTool, start: startTool, node: process.versions.node, ...options };
  if (Number.parseInt(node, 10) < NEEDS_NODE) throw new SpeakerError(`Signing in needs Node.js ${NEEDS_NODE} or later, and this is ${node}. Update Node.js, or use a token instead.`);
  const places = placesIn(root);
  await getTool(places, install, log);
  if (!(await take(places))) throw new SpeakerError("A sign-in page is already open in your browser. Finish it there, or try again in 10 minutes.");
  const before = await readLogin(places);
  log("A SmartThings page opens in your browser. Sign in with the Samsung account your speaker is on.");
  await start("signin", places);
  const login = await readLogin(places);
  if (!login || login.expires === before?.expires) throw new SpeakerError("The sign-in wasn't finished. Try again.");
  return "You're signed in. The login renews itself from now on.";
}

async function getTool(places, install, log) {
  const isThere = () => stat(places.installed).then(() => true, () => false);
  if (await isThere()) return;
  log("Downloading SmartThings' sign-in tool...");
  await install(places);
  if (!(await isThere())) throw new SpeakerError("SmartThings' sign-in tool couldn't be downloaded. Check the internet connection and try again.");
}

// Stryker disable all: with a planted bug here, npm could reinstall this whole project. test/programs.test.mjs runs the real one.
/** Downloads SmartThings' tool, in the exact version and with the checksums of signin/package-lock.json. */
function installTool({ folder }) {
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- npm has no fixed place, and the person runs it from there too
  const npm = spawn("npm ci --ignore-scripts --no-audit --no-fund", { cwd: folder, shell: true, stdio: "ignore", windowsHide: true });
  return new Promise((ended) => npm.once("exit", ended).once("error", ended));
}
// Stryker restore all
