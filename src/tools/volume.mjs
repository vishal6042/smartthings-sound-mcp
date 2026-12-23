import { z } from "zod";

const annotations = { destructiveHint: false, idempotentHint: true };

export function addVolumeTools({ tool, speaker, maxVolume, checkVolume }) {
  tool("set_volume", {
    title: "Set volume",
    description: `Set the speaker's volume to an exact level, then read it back. For "louder" or "quieter", get the current volume from get_speaker_status and send the final level once, not in steps: SmartThings allows about 10 commands a minute. Above the person's volume limit, now ${maxVolume}, the server asks them to approve; if they refuse or the app can't ask, the volume stays as it is. To silence the speaker for a while, use set_mute, which keeps the level.`,
    inputSchema: { level: z.number().int().min(0).max(100).describe("The new volume itself, not a change: 0 is silent, 100 is the loudest") },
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
    title: "Set mute",
    description: "Silence the speaker or let it sound again, then read the result back. The volume level is kept, so unmuting returns to it, and music keeps playing while muted. Use it for a silence that should end at the same volume, such as during a phone call. To make it quieter or louder, use set_volume; to stop the music itself, use control_playback.",
    inputSchema: { muted: z.boolean().describe("true silences the speaker, false lets it sound again, whatever it was before") },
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
