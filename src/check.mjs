import { SpeakerError } from "./errors.mjs";
import { SmartThings } from "./smartthings.mjs";

/** Checks the settings, token and speaker name. Read-only. Gives true if everything is ready. */
export async function checkSetup({ config, getToken, fetch, retryMs, log = console.log }) {
  const { speaker, maxVolume, problem } = config;
  try {
    if (problem) throw new SpeakerError(problem);
    const devices = await new SmartThings({ getToken, fetch, retryMs }).audioDevices();
    if (!devices.length) throw new SpeakerError("The token works, but no devices with volume control were found. Add the speaker in the SmartThings app first.");
    const matches = devices.filter((d) => d.name.toLowerCase().includes(speaker.toLowerCase()));
    log(`The token works. The volume limit is ${maxVolume}. Devices with volume control:`);
    for (const d of devices) log(`${matches.includes(d) ? "->" : "  "} ${d.name}\n     ${d.capabilities.join(", ")}`);
    if (matches.length !== 1) throw new SpeakerError(`${matches.length || "No"} devices match "${speaker}". Set "speaker" in config.json, or SMARTTHINGS_SPEAKER, to the exact name of one.`);
    return true;
  } catch (e) {
    if (!(e instanceof SpeakerError)) throw e;
    log(e.message);
    return false;
  }
}
