import { createRequire } from "node:module";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createVolumeGuard } from "./approval.mjs";
import { SpeakerError } from "./errors.mjs";
import { pcMedia as windowsMedia } from "./pc-media.mjs";
import { SmartThings } from "./smartthings.mjs";
import { Speaker } from "./speaker.mjs";
import { addPlaybackTools } from "./tools/playback.mjs";
import { addSoundTools } from "./tools/sound.mjs";
import { addStatusTools } from "./tools/status.mjs";
import { addVolumeTools } from "./tools/volume.mjs";

const { version } = createRequire(import.meta.url)("../package.json");

const instructions = (maxVolume) =>
  `Controls one Samsung speaker through SmartThings, and music playing on this PC. Call get_speaker_status before relative changes such as "louder". SmartThings allows about 10 commands a minute, so set the final value once instead of stepping. Volume above ${maxVolume} needs the person's approval; if it is refused, don't look for another way.`;

/**
 * config, from loadConfig:
 *   speaker    the speaker's name in SmartThings, or part of it; no other device can be controlled.
 *              Empty means the only device with volume control, if there is just one.
 *   maxVolume  highest volume allowed without a person's approval
 *   problem    a mistake in the settings; every tool reports it and does nothing
 */
export function createServer({ config, getToken, fetch, retryMs, pcMedia = windowsMedia, settleMs = 700 }) {
  const { speaker: name, maxVolume, problem } = config;
  const server = new McpServer(
    { name: "smartthings-sound", title: "SmartThings sound MCP", version },
    { instructions: instructions(maxVolume) },
  );
  const speaker = new Speaker({ api: new SmartThings({ getToken, fetch, retryMs }), name, settleMs });
  const parts = { tool: toolAdder(server, problem), speaker, pcMedia, maxVolume, checkVolume: createVolumeGuard(server, maxVolume) };
  for (const add of [addStatusTools, addVolumeTools, addSoundTools, addPlaybackTools]) add(parts);
  return server;
}

const answer = (text) => ({ content: [{ type: "text", text }] });

/** Every tool goes through here, so all of them answer and fail in the same way. */
function toolAdder(server, problem) {
  return (name, spec, run) =>
    server.registerTool(name, spec, async (...given) => {
      // Tools without inputs get only the second value.
      const [args, { signal }] = given.length > 1 ? given : [{}, given[0]];
      try {
        if (problem) throw new SpeakerError(problem);
        return answer(await run(args, signal));
      } catch (e) {
        const expected = e instanceof SpeakerError;
        if (!expected) console.error(e);
        return { ...answer(expected ? e.message : "Something went wrong inside the speaker server."), isError: true };
      }
    });
}
