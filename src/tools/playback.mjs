import { z } from "zod";
import { SpeakerError } from "../errors.mjs";

export function addPlaybackTools({ tool, speaker, pcMedia, maxVolume, checkVolume }) {
  tool("control_playback", {
    title: "Control playback",
    description: "Windows only. Play, pause or skip music that is playing on this PC, such as YouTube in a browser. It can't choose music or control music sent from a phone. If several apps match, ask the person which one and pass it as app.",
    inputSchema: {
      action: z.enum(["play", "pause", "next", "previous"]),
      app: z.string().optional().describe("App name from playingOnThisPC in speaker_status. Needed only when several apps match."),
    },
    annotations: { destructiveHint: false },
  }, async ({ action, app }) => {
    const target = chooseApp(await pcMedia.list(), action, app);
    const { confirmed, now } = await pcMedia.control(action, target);
    if (!confirmed) throw new SpeakerError(`"${action}" was sent to ${target}, but Windows didn't confirm that it worked and held. It now reports: ${now.status}.`);
    return `${target} confirmed "${action}". It is now ${now.status.toLowerCase()}.`;
  });

  const linkVolume = Math.min(20, maxVolume);
  tool("play_link", {
    title: "Play an audio link",
    description: `Play an audio file from a web address, only if the person asked for it. Above volume ${maxVolume}, the server asks the person to approve first.`,
    inputSchema: {
      // Plain string and number: some AI apps refuse a "format" or "default" in a tool's inputs.
      url: z.string().max(2048).refine(isWebAddress, "Must be a full http or https address").describe("Direct http or https address of an audio file"),
      level: z.number().int().min(0).max(100).optional().describe(`Volume from 0 to 100. Left out, it is ${linkVolume}.`),
    },
    annotations: { destructiveHint: false, openWorldHint: true },
  }, async ({ url, level = linkVolume }, signal) => {
    const d = await speaker.find("audioNotification");
    await checkVolume(level, d.name, signal);
    await speaker.send(d, "audioNotification", "playTrack", [url, level], { repeatable: false });
    return `The link was sent to "${d.name}" at volume ${level}.`;
  });
}

/** The one app that fits: the named one, or the only one in the right state. */
function chooseApp(sessions, action, app) {
  const wanted = action === "play" ? "Paused" : "Playing";
  const fits = app ? (s) => s.app.toLowerCase() === app.toLowerCase() : (s) => s.status === wanted;
  const apps = [...new Set(sessions.filter(fits).map((s) => s.app))];
  if (apps.length === 1) return apps[0];
  if (apps.length) throw new SpeakerError(`Several apps match: ${apps.join(", ")}. Ask the person which one to control. Nothing was changed.`);

  const seen = sessions.map((s) => `${s.app} (${s.status})`).join(", ") || "nothing";
  const missing = app ? `app called "${app}"` : `${wanted.toLowerCase()} music`;
  throw new SpeakerError(`No ${missing} was found on this PC. Windows sees: ${seen}. Music sent from a phone must be controlled on the phone.`);
}

function isWebAddress(value) {
  return URL.canParse(value) && ["http:", "https:"].includes(new URL(value).protocol);
}
