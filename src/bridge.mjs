import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { signIn as signInToSmartThings } from "./login.mjs";
import { pcMedia as windowsMedia } from "./pc-media.mjs";
import { createServer } from "./server.mjs";

/**
 * Lets the desktop widget use the same tools, and the same limits, as an AI app.
 * In:  { id, tool, args }   run a tool; two more exist here: "media" lists what is playing, "signin" opens the sign-in page
 *      { ask, approve }     the person's answer to a question
 * Out: { id, error, text }  the result
 *      { ask, message }     a question for the person
 */
export async function createBridge({ send, pcMedia = windowsMedia, signIn = signInToSmartThings, ...options }) {
  const server = createServer({ pcMedia, ...options });
  const client = new Client({ name: "desktop-widget", version: "0.1.0" }, { capabilities: { elicitation: {} } });
  const questions = new Map();
  let asked = 0;
  client.setRequestHandler(ElicitRequestSchema, (r) => new Promise((resolve) => {
    const ask = ++asked;
    questions.set(ask, (approve) => resolve(approve ? { action: "accept", content: { approve: true } } : { action: "decline" }));
    send({ ask, message: r.params.message });
  }));
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);

  async function run(tool, args = {}) {
    if (tool === "media") return { error: false, text: JSON.stringify(await pcMedia.list()) };
    if (tool === "signin") return { error: false, text: await signIn() };
    // Longer than the server waits for an answer, so its own message arrives first.
    const r = await client.callTool({ name: tool, arguments: args }, undefined, { timeout: 120_000 });
    return { error: !!r.isError, text: r.content[0].text };
  }

  // One at a time per tool, so an older value can never overtake a newer one.
  const last = new Map();
  return (message) => {
    if (message.ask) {
      questions.get(message.ask)?.(message.approve === true);
      questions.delete(message.ask);
      return;
    }
    const { id, tool, args } = message;
    const job = (last.get(tool) ?? Promise.resolve())
      .then(() => run(tool, args))
      .catch((e) => ({ error: true, text: e.message }))
      .then((result) => send({ id, ...result }));
    last.set(tool, job);
    return job;
  };
}
