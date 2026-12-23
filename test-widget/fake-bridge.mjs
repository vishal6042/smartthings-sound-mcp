// The widget's bridge with a stand-in speaker, for test-widget/widget.ps1. Logs what would be sent to the speaker.
// Not in test/, because Node would run it there as a test and wait for it forever.
// Files in the folder FAKE_DIR: "sent.log" is written; if "expired" exists, SmartThings refuses the login until
// someone signs in, which fails once if "unfinished" exists;
// "phone" holds a volume that was set on the phone.
import { appendFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { createBridge } from "../src/bridge.mjs";

const dir = process.env.FAKE_DIR;
const log = (entry) => appendFileSync(join(dir, "sent.log"), `${entry}\n`);
const main = { switch: { switch: { value: "on" } }, audioVolume: { volume: { value: 15 } }, audioMute: { mute: { value: "unmuted" } } };
let playing = "Playing";

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
async function fetch(url, init) {
  if (existsSync(join(dir, "expired"))) return json({}, 401);
  if (url.endsWith("/health")) return json({ state: "ONLINE" });
  if (url.endsWith("/status")) {
    const phone = join(dir, "phone");
    if (existsSync(phone)) { main.audioVolume.volume.value = Number(readFileSync(phone, "utf8")); rmSync(phone); }
    return json({ components: { main } });
  }
  if (!url.endsWith("/commands")) {
    return json({ items: [{ deviceId: "spk", label: "Test Speaker", components: [{ id: "main", capabilities: ["audioVolume", "audioMute", "execute"].map((id) => ({ id })) }] }] });
  }
  const [c] = JSON.parse(init.body).commands;
  log([c.command, ...c.arguments.map((a) => (typeof a === "object" ? Object.entries(a).flat().join("=") : a))].join(" "));
  if (c.command === "setVolume") main.audioVolume.volume.value = c.arguments[0];
  if (c.command.endsWith("mute")) main.audioMute.mute.value = `${c.command}d`;
  return json({ results: [{ status: "ACCEPTED" }] });
}
const pcMedia = {
  list: async () => [{ app: "Player", status: playing, title: "Test song" }],
  control: async (action) => {
    log(action);
    playing = action === "pause" ? "Paused" : "Playing";
    return { confirmed: true, now: { status: playing } };
  },
};
const signIn = async () => {
  log("signin");
  await new Promise((r) => setTimeout(r, 600));
  if (existsSync(join(dir, "unfinished"))) {
    rmSync(join(dir, "unfinished"));
    throw new Error("The sign-in wasn't finished. Try again.");
  }
  rmSync(join(dir, "expired"), { force: true });
  return "You're signed in.";
};
const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const handle = await createBridge({ send, fetch, pcMedia, signIn, config: { speaker: "", maxVolume: 40 }, getToken: async () => "t0ken", retryMs: 1, settleMs: 10 });
createInterface({ input: process.stdin }).on("line", (line) => handle(JSON.parse(line))).on("close", () => process.exit());
