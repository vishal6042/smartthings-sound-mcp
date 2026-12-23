import { z } from "zod";

const annotations = { destructiveHint: false, idempotentHint: true };

// Samsung doesn't document these addresses. Each control was seen or heard to work on a Music Studio 5 (LS50H).
const TONES = [["bass", "Bass"], ["treble", "Treble"]];
const SWITCHES = [
  ["set_night_mode", "Night mode", "advancedaudio", "x.com.samsung.networkaudio.nightmode"],
  ["set_voice_amplifier", "Active voice amplifier", "av/soundsetting", "activevoiceamplifier"],
  ["set_spacefit", "SpaceFit Sound", "av/soundsetting", "spacefitsound"],
  ["set_auto_volume", "Auto volume", "av/soundsetting", "autovolume"],
];
const MODES = new Map([["adaptive", "adaptive sound"], ["standard", "standard"], ["music", "music"]]);

export function addSoundTools({ tool, speaker }) {
  /** SmartThings accepts these settings but can't show them, so the answer never claims success. */
  async function send(address, field, value, what) {
    const d = await speaker.find("execute");
    await speaker.send(d, "execute", "execute", [`/sec/networkaudio/${address}`, { [field]: value }]);
    return `${what} was sent to "${d.name}". SmartThings can't show this setting, so it isn't confirmed.`;
  }

  for (const [tone, label] of TONES) {
    tool(`set_${tone}`, {
      title: `Set ${tone}`,
      description: `Set the speaker's ${tone} level. The current level can't be read, so ask the person for it if they want a relative change such as "more ${tone}", or may want it put back.`,
      inputSchema: { level: z.number().int().min(-6).max(6).describe("Level from -6 to 6") },
      annotations,
    }, ({ level }) => send("tone", `x.com.samsung.networkaudio.${tone}`, level, `${label} ${level}`));
  }

  for (const [name, label, address, field] of SWITCHES) {
    tool(name, {
      title: `Turn ${label} on or off`,
      description: `Turn the speaker's ${label} on or off. Whether it is on now can't be read.`,
      inputSchema: { on: z.boolean() },
      annotations,
    }, ({ on }) => send(address, field, on ? 1 : 0, `${label} ${on ? "on" : "off"}`));
  }

  tool("set_sound_mode", {
    title: "Set sound mode",
    description: "Set the speaker's sound mode. adaptive is called AI adaptive sound in the Samsung Sound app. The current mode can't be read.",
    inputSchema: { mode: z.enum([...MODES.keys()]) },
    annotations,
  }, ({ mode }) => send("soundmode", "x.com.samsung.networkaudio.soundmode", MODES.get(mode), `Sound mode ${mode}`));
}
