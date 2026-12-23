import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { SpeakerError } from "./smartthings.mjs";

const SCRIPT = fileURLToPath(new URL("pc-media.ps1", import.meta.url));
const run = promisify(execFile);
// The full path works even when an MCP app starts the server with a short PATH.
const POWERSHELL = `${process.env.SystemRoot ?? "C:\\Windows"}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;

async function windows(...args) {
  if (process.platform !== "win32") throw new SpeakerError("Playback control works only on Windows.");
  try {
    const { stdout } = await run(POWERSHELL, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned", "-File", SCRIPT, ...args], { timeout: 20_000, windowsHide: true });
    return JSON.parse(stdout);
  } catch (e) {
    console.error(e);
    throw new SpeakerError("Windows couldn't read or control playback on this PC.");
  }
}

/** What Windows says is playing on this PC, and control over it. */
export const pcMedia = {
  list: () => windows("-Action", "list"),
  control: (action, app) => windows("-Action", action, "-App", app),
};
