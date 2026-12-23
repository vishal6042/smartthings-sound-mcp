// Accepts the current tool list as the right one, after a change on purpose. See test/details.test.mjs.
import { writeFileSync } from "node:fs";
import { start } from "../test-support/harness.mjs";

const { client } = await start();
const { name, title } = client.getServerVersion();
const seen = { server: name, title, instructions: client.getInstructions(), ...await client.listTools() };
writeFileSync(new URL("../test/tool-list.json", import.meta.url), `${JSON.stringify(seen, null, 2)}\n`);
await client.close();
