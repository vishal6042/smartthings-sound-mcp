import { z } from "zod";

const annotations = { destructiveHint: false, idempotentHint: true };

export function addVolumeTools({ tool, speaker, maxVolume, checkVolume }) {
  tool("set_volume", {
    title: "Set volume",
    description: `Set the speaker's volume. Above ${maxVolume}, the server asks the person to approve first.`,
    inputSchema: { level: z.number().int().min(0).max(100).describe("Volume from 0 to 100") },
    annotations,
  }, async ({ level }, signal) => {
    const d = await speaker.find("audioVolume");
    await checkVolume(level, d.name, signal);
    await speaker.send(d, "audioVolume", "setVolume", [level]);
    const now = await speaker.readBack(d, (s) => s.audioVolume?.volume?.value, level);
    if (now === level) return `Volume is now ${level}.`;
    const seen = now === undefined ? "didn't report the new volume" : `still reports ${now}`;
    return `Volume ${level} was sent, but SmartThings ${seen}. It can lag by a few seconds.`;
  });

  tool("set_mute", {
    title: "Mute or unmute",
    description: "Mute or unmute the speaker.",
    inputSchema: { muted: z.boolean() },
    annotations,
  }, async ({ muted }) => {
    const command = muted ? "mute" : "unmute", wanted = `${command}d`;
    const d = await speaker.find("audioMute");
    await speaker.send(d, "audioMute", command);
    const now = await speaker.readBack(d, (s) => s.audioMute?.mute?.value, wanted);
    if (now === wanted) return `"${d.name}" is now ${wanted}.`;
    return `The ${command} command was sent to "${d.name}", but SmartThings hasn't confirmed it. It can lag by a few seconds.`;
  });
}
