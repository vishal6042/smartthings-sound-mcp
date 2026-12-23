// Started by widget.ps1. One JSON message per line, in and out. Ends when the widget does.
import { createInterface } from "node:readline";
import { createBridge } from "../src/bridge.mjs";
import { getToken, loadConfig } from "../src/settings.mjs";

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
try {
  const handle = await createBridge({ send, config: await loadConfig(), getToken });
  createInterface({ input: process.stdin }).on("line", (line) => handle(JSON.parse(line))).on("close", () => process.exit());
} catch (e) {
  process.stdout.write(`${JSON.stringify({ fatal: e.message })}\n`, () => process.exit(1));
}
