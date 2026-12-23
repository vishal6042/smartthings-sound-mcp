import { z } from "zod";
import { SpeakerError } from "../errors.mjs";

const annotations = { destructiveHint: false, idempotentHint: true };

const TONES = [
  { tone: "bass", label: "Bass", sounds: "low", other: "treble" },
  { tone: "treble", label: "Treble", sounds: "high", other: "bass" },
];
// Samsung doesn't document these addresses. Each control was seen or heard to work on a Music Studio 5 (LS50H).
// Labels are the Samsung Sound app's.
const SWITCHES = [
  {
    name: "set_spacefit", label: "SpaceFit Sound Pro", address: "av/soundsetting", field: "spacefitsound",
    purpose: "It tunes the sound to the room. Use it when the sound doesn't suit the room or the speaker was moved. For the overall character of the sound, use set_sound_mode.",
  },
  {
    name: "set_auto_volume", label: "Auto Volume", address: "av/soundsetting", field: "autovolume",
    purpose: "It keeps the loudness steady from one song or video to the next. Use it when some are much louder than others. To soften loud moments at night, use set_night_mode; for a one-time change, use set_volume.",
  },
  {
    name: "set_voice_amplifier", label: "Active Voice Amplifier Pro", address: "av/soundsetting", field: "activevoiceamplifier",
    purpose: "It listens to the noise in the room and raises voices to match. Use it when noise around the speaker drowns out speech. If speech is unclear even in a quiet room, use set_voice_enhancement.",
  },
  {
    name: "set_voice_enhancement", label: "Voice Enhancement", address: "advancedaudio", field: "x.com.samsung.networkaudio.voiceamplifier",
    purpose: "It makes speech in films and shows easier to hear. Use it when dialogue is hard to follow even in a quiet room. If noise in the room is the problem, use set_voice_amplifier.",
  },
  {
    name: "set_night_mode", label: "Night Mode", address: "advancedaudio", field: "x.com.samsung.networkaudio.nightmode",
    purpose: "It softens loud sounds but keeps speech clear. Use it for listening late without disturbing others. To even out loudness between songs at any hour, use set_auto_volume.",
  },
];
// The speaker's own names, capitals included. It ignores any other, such as the "adaptive sound" of older soundbars, and still answers "completed".
const MODES = new Map([["standard", "standard"], ["music", "music"], ["adaptive", "AI adaptive sound"]]);
const FLAT = Array(7).fill(0);
const PRESETS = new Map([["normal", FLAT], ["pop", "POP"], ["jazz", "JAZZ"], ["classic", "CLASSIC"]]);
const UNCONFIRMED = "The answer says what was sent, not that it worked; if SmartThings refuses the command, it is an error that says why. SmartThings allows about 10 commands a minute.";

export function addSoundTools({ tool, speaker }) {
  /** SmartThings accepts these settings but can't show them, so the answer never claims success. */
  async function send(address, settings, what) {
    const d = await speaker.find("execute");
    await speaker.send(d, "execute", "execute", [`/sec/networkaudio/${address}`, settings]);
    return `${what} was sent to "${d.name}". SmartThings can't show this setting, so it isn't confirmed.`;
  }

  for (const { tone, label, sounds, other } of TONES) {
    tool(`set_${tone}`, {
      title: `Set ${tone}`,
      description: `Set the speaker's ${tone}, the strength of ${sounds} sounds, to an exact level. Use it when the person wants stronger or weaker ${tone}. The current level can't be read. If they say "more ${tone}", or may want the old level back, ask them for the current level first. For ${other === "bass" ? "low" : "high"} sounds, use set_${other}; for overall loudness, use set_volume; in standard sound mode, use set_equalizer instead. ${UNCONFIRMED}`,
      inputSchema: { level: z.number().int().min(-6).max(6).describe(`The new level itself, not a change: -6 is the least ${tone}, 0 is neutral, 6 is the most`) },
      annotations,
    }, ({ level }) => send("tone", { [`x.com.samsung.networkaudio.${tone}`]: level }, `${label} ${level}`));
  }

  for (const { name, label, address, field, purpose } of SWITCHES) {
    tool(name, {
      title: `Set ${label}`,
      description: `Turn the speaker's ${label} on or off. ${purpose} Whether it is on now can't be read. ${UNCONFIRMED}`,
      inputSchema: { on: z.boolean().describe(`true turns ${label} on, false turns it off, whatever it was before`) },
      annotations,
    }, ({ on }) => send(address, { [field]: on ? 1 : 0 }, `${label} ${on ? "on" : "off"}`));
  }

  tool("set_sound_mode", {
    title: "Set sound mode",
    description: `Set the speaker's sound mode, the overall character of the sound, to standard, music or AI Adaptive Sound. Use it when the person names a mode or wants the whole sound changed. To change only low or high sounds, use set_bass or set_treble; if the sound doesn't suit the room, use set_spacefit. The current mode can't be read. If the person may want it back, ask them for the current mode before changing it. ${UNCONFIRMED}`,
    inputSchema: { mode: z.enum([...MODES.keys()]).describe("standard and music have the same names in the Samsung Sound app; adaptive is AI Adaptive Sound there, and adjusts to what is playing") },
    annotations,
  }, ({ mode }) => send("soundmode", { "x.com.samsung.networkaudio.soundmode": MODES.get(mode) }, `Sound mode ${mode}`));

  tool("set_equalizer", {
    title: "Set equalizer",
    description: `Set the speaker's equalizer, either to a preset or to a curve of your own. Use it in standard sound mode, when the person names a preset or wants certain sounds stronger or weaker. The Samsung Sound app offers it only in that mode; in the other modes, use set_bass or set_treble. The current curve can't be read. If the person may want it back, ask them for it first. ${UNCONFIRMED}`,
    inputSchema: {
      preset: z.enum([...PRESETS.keys()]).optional().describe("A ready-made curve; normal is flat. Give this or bands, not both"),
      bands: z.array(z.number().int().min(-6).max(6)).length(7).optional().describe("Your own curve instead of a preset: the levels at 100, 300, 600, 1200, 2500, 5000 and 10000 Hz, in that order. -6 is the weakest, 0 is neutral, 6 is the strongest"),
    },
    annotations,
  }, ({ preset, bands }) => {
    if (!preset === !bands) throw new SpeakerError("Give either a preset or seven bands. Nothing was changed.");
    const curve = bands ?? PRESETS.get(preset);
    const settings = typeof curve === "string"
      ? { EQname: curve, action: "setEQmode" }
      : { EQname: "NONE", EQband: curve.map(String), action: "setEQvalue" };
    const named = Object.fromEntries(Object.entries(settings).map(([k, v]) => [`x.com.samsung.networkaudio.${k}`, v]));
    return send("eq", named, `Equalizer ${preset ?? bands.join(", ")}`);
  });
}
