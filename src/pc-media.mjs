import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { SpeakerError } from "./errors.mjs";

const SCRIPT = fileURLToPath(new URL("pc-media.ps1", import.meta.url));
// The full path works even when an MCP app starts the server with a short PATH.
const POWERSHELL = `${process.env.SystemRoot ?? "C:\\Windows"}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
const runPowerShell = (args) =>
  promisify(execFile)(POWERSHELL, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned", "-File", SCRIPT, ...args], { timeout: 20_000, windowsHide: true });

/** What Windows says is playing on this PC, and control over it. */
export function createPcMedia({ platform = process.platform, run = runPowerShell } = {}) {
  async function ask(...args) {
    if (platform !== "win32") throw new SpeakerError("Playback control works only on Windows.");
    try {
      return JSON.parse((await run(args)).stdout);
    } catch (e) {
      console.error(e);
      throw new SpeakerError("Windows couldn't read or control playback on this PC.");
    }
  }
  return {
    list: () => ask("-Action", "list"),
    control: (action, app) => ask("-Action", action, "-App", app),
  };
}

export const pcMedia = createPcMedia();
