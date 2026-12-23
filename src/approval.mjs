import { SpeakerError } from "./errors.mjs";

/** Over the limit, a person must say yes. No way to ask, no answer or any other answer means no. */
export function createVolumeGuard(server, maxVolume) {
  return async function checkVolume(level, name, signal) {
    if (level <= maxVolume) return;
    const refuse = (why) => new SpeakerError(`Volume ${level} is over the limit of ${maxVolume}. ${why} Nothing was changed.`);
    if (!server.server.getClientCapabilities()?.elicitation) throw refuse("This app can't show an approval question.");
    let reply;
    try {
      reply = await server.server.elicitInput({
        message: `Set "${name}" to volume ${level}? Your limit is ${maxVolume}.`,
        requestedSchema: {
          type: "object",
          properties: { approve: { type: "boolean", title: `Allow volume ${level}`, default: false } },
          required: ["approve"],
        },
      }, { signal });
    } catch {
      throw refuse("No approval was received.");
    }
    if (reply.action !== "accept" || reply.content?.approve !== true) throw refuse("The person didn't approve it.");
  };
}
