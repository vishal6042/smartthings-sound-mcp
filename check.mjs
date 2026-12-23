// Checks the settings, token and speaker name. Read-only: it changes nothing on the speaker.
import { SmartThings, SpeakerError } from "./src/smartthings.mjs";
import { getToken, loadConfig } from "./src/settings.mjs";

try {
  const { speaker, maxVolume, problem } = await loadConfig();
  if (problem) throw new SpeakerError(problem);
  const devices = await new SmartThings({ getToken }).audioDevices();
  console.log(`The token works. The volume limit is ${maxVolume}. Devices with volume control:`);
  const matches = devices.filter((d) => d.name.toLowerCase().includes(speaker.toLowerCase()));
  for (const d of devices) console.log(`${matches.includes(d) ? "->" : "  "} ${d.name}\n     ${d.capabilities.join(", ")}`);
  if (!devices.length) throw new SpeakerError("   none found. Add the speaker in the SmartThings app first.");
  if (matches.length !== 1) throw new SpeakerError(`${matches.length || "No"} devices match "${speaker}". Set "speaker" in config.json, or SMARTTHINGS_SPEAKER, to the exact name of one.`);
} catch (e) {
  console.log(e instanceof SpeakerError ? e.message : e);
  process.exitCode = 1;
}
