import { readFile } from "node:fs/promises";
import { SpeakerError } from "./errors.mjs";
import { loginToken } from "./login.mjs";

const ROOT = new URL("../", import.meta.url);
const DEFAULT_MAX_VOLUME = 40;

/** Notepad and PowerShell may put an invisible mark at the start of a file. */
// eslint-disable-next-line security/detect-non-literal-fs-filename -- the path comes from the person's own settings, never from an AI or the network
const read = async (file) => (await readFile(file, "utf8")).replace(/^\uFEFF/, "");

/**
 * Settings from config.json, which may be missing. Environment variables win, so an MCP app can hold them.
 * A mistake is returned as `problem`, not thrown: the server still starts, and every tool can say what to fix.
 */
export async function loadConfig({ env = process.env, root = ROOT } = {}) {
  const defaults = { speaker: "", maxVolume: DEFAULT_MAX_VOLUME };
  const inFile = await readConfigFile(root);
  if (!inFile) return { ...defaults, problem: "config.json can't be read. Check that it is valid JSON, then restart the server." };

  const { speaker, maxVolume } = { ...defaults, ...inFile, ...inEnvironment(env) };
  const problems = [];
  if (typeof speaker !== "string") problems.push('"speaker" (SMARTTHINGS_SPEAKER) must be a name.');
  if (!isVolume(maxVolume)) problems.push('"maxVolume" (SMARTTHINGS_MAX_VOLUME) must be a whole number from 0 to 100.');
  if (problems.length) return { ...defaults, problem: `The settings need fixing. ${problems.join(" ")} Then restart the server.` };
  return { speaker: speaker.trim(), maxVolume };
}

const isVolume = (value) => Number.isInteger(value) && value >= 0 && value <= 100;

/** Nothing if the file is damaged. A missing file is fine. */
async function readConfigFile(root) {
  try {
    return JSON.parse(await read(new URL("config.json", root)));
  } catch (e) {
    return e.code === "ENOENT" ? {} : undefined;
  }
}

function inEnvironment(env) {
  const found = {};
  if (env.SMARTTHINGS_SPEAKER?.trim()) found.speaker = env.SMARTTHINGS_SPEAKER;
  if (env.SMARTTHINGS_MAX_VOLUME?.trim()) found.maxVolume = Number(env.SMARTTHINGS_MAX_VOLUME);
  return found;
}

/** The sign-in first, because it renews itself. A token saved by hand is the backup. */
export async function getToken({ env = process.env, root = ROOT, ...options } = {}) {
  const { token, problem } = await loginToken({ root, ...options });
  const found = token ?? (await tokenByHand(env, root));
  if (!found && problem) throw new SpeakerError(problem);
  return found;
}

/** The token file first, so replacing it takes effect without a restart. */
async function tokenByHand(env, root) {
  const file = env.SMARTTHINGS_TOKEN_FILE?.trim() || new URL("token.txt", root);
  const token = (await read(file).catch(() => "")).trim() || env.SMARTTHINGS_ACCESS_TOKEN?.trim();
  if (token && !/^[\x21-\x7e]+$/.test(token)) throw new SpeakerError("The saved token isn't readable. The file must hold only the token, on one line, saved as plain text (UTF-8).");
  return token;
}
