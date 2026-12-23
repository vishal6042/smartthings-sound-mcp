import { readFile } from "node:fs/promises";
import { SpeakerError } from "./smartthings.mjs";

const ROOT = new URL("../", import.meta.url);
const DEFAULT_MAX_VOLUME = 40;

/** Notepad and PowerShell may put an invisible mark at the start of a file. */
const read = async (file) => (await readFile(file, "utf8")).replace(/^\uFEFF/, "");

/**
 * Settings from config.json, which may be missing. Environment variables win, so an MCP app can hold them.
 * A mistake is returned as `problem`, not thrown: the server still starts, and every tool can say what to fix.
 */
export async function loadConfig({ env = process.env, root = ROOT } = {}) {
  const config = { speaker: "", maxVolume: DEFAULT_MAX_VOLUME };
  try {
    Object.assign(config, JSON.parse(await read(new URL("config.json", root))));
  } catch (e) {
    if (e.code !== "ENOENT") return { ...config, problem: "config.json can't be read. Check that it is valid JSON, then restart the server." };
  }
  if (env.SMARTTHINGS_SPEAKER?.trim()) config.speaker = env.SMARTTHINGS_SPEAKER;
  if (env.SMARTTHINGS_MAX_VOLUME?.trim()) config.maxVolume = Number(env.SMARTTHINGS_MAX_VOLUME);

  const { speaker, maxVolume } = config;
  const problems = [];
  if (typeof speaker !== "string") problems.push('"speaker" (SMARTTHINGS_SPEAKER) must be a name.');
  if (!Number.isInteger(maxVolume) || maxVolume < 0 || maxVolume > 100) problems.push('"maxVolume" (SMARTTHINGS_MAX_VOLUME) must be a whole number from 0 to 100.');
  if (problems.length) return { speaker: "", maxVolume: DEFAULT_MAX_VOLUME, problem: `The settings need fixing. ${problems.join(" ")} Then restart the server.` };
  return { speaker: speaker.trim(), maxVolume };
}

/** The token file first, so renewing it takes effect without a restart. */
export async function getToken({ env = process.env, root = ROOT } = {}) {
  const file = env.SMARTTHINGS_TOKEN_FILE?.trim() || new URL("token.txt", root);
  const token = (await read(file).catch(() => "")).trim() || env.SMARTTHINGS_ACCESS_TOKEN?.trim();
  if (token && !/^[\x21-\x7e]+$/.test(token)) throw new SpeakerError("The saved token isn't readable. The file must hold only the token, on one line, saved as plain text (UTF-8).");
  return token;
}
