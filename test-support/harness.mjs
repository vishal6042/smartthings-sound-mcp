// A server with stand-ins for SmartThings and Windows. It keeps every request, so tests can check exactly what was sent.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { createServer } from "../src/server.mjs";

const ALL = ["audioVolume", "audioMute", "audioNotification", "execute"];
export const device = (label, capabilities = ALL) => ({ deviceId: `id ${label}`, label, components: [{ id: "main", capabilities: capabilities.map((id) => ({ id })) }] });
export const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });

const ROUTES = { commands: { results: [{ status: "ACCEPTED" }] }, status: { components: { main: {} } }, health: { state: "ONLINE" } };

/** `answers` gives a different answer for "devices", "status", "health" or "commands": a value, or a function of the try number. */
export async function start({ answers = {}, config = {}, approve, pcMedia = { list: async () => [] }, token = "t0ken" } = {}) {
  const requests = [];
  const fetch = async (url, init) => {
    const route = Object.keys(ROUTES).find((r) => url.endsWith(`/${r}`)) ?? "devices";
    const before = requests.filter((r) => r.route === route).length;
    requests.push({ route, url, method: init.method, headers: init.headers, body: init.body && JSON.parse(init.body) });
    const given = answers[route] ?? ROUTES[route] ?? { items: [device("Studio")] };
    const answer = typeof given === "function" ? await given(before) : given;
    return answer instanceof Response ? answer : json(answer);
  };
  const server = createServer({ config: { speaker: "", maxVolume: 40, ...config }, getToken: async () => token, fetch, pcMedia, retryMs: 1, settleMs: 0 });
  const client = new Client({ name: "test", version: "1" }, { capabilities: approve ? { elicitation: {} } : {} });
  if (approve) client.setRequestHandler(ElicitRequestSchema, approve);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return { error: Boolean(r.isError), text: r.content[0].text };
  };
  return { call, client, requests, count: (route) => requests.filter((r) => r.route === route).length };
}
