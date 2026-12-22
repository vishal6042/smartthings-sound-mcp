// Checks the token and speaker name. Read-only: it changes nothing on the speaker.
import { SmartThings, SpeakerError } from "./src/smartthings.mjs";
import { getToken, loadConfig } from "./src/settings.mjs";

try {
  const { speaker } = await loadConfig();
  const devices = await new SmartThings({ getToken }).audioDevices();
  console.log("The token works. Devices with volume control:");
  for (const d of devices) {
    const chosen = d.name.toLowerCase().includes(speaker.trim().toLowerCase());
    console.log(`${chosen ? "->" : "  "} ${d.name}\n     ${d.capabilities.join(", ")}`);
  }
  if (!devices.length) console.log("   none found. Add the speaker in the SmartThings app first.");
} catch (e) {
  console.log(e instanceof SpeakerError ? e.message : e);
  process.exitCode = 1;
}
