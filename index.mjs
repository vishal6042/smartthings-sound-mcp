import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./src/server.mjs";
import { getToken, loadConfig } from "./src/settings.mjs";

const server = createServer({ config: await loadConfig(), getToken });
await server.connect(new StdioServerTransport());
