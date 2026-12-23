#!/usr/bin/env node
// Starts the server for an MCP app. "smartthings-sound-mcp check" tests the setup instead, and changes nothing.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { checkSetup } from "./src/check.mjs";
import { createServer } from "./src/server.mjs";
import { getToken, loadConfig } from "./src/settings.mjs";

const config = await loadConfig();
if (process.argv[2] === "check") {
  process.exitCode = (await checkSetup({ config, getToken })) ? 0 : 1;
} else {
  // Standard output belongs to the MCP app, so messages for people go to standard error.
  if (config.problem) console.error(config.problem);
  await createServer({ config, getToken }).connect(new StdioServerTransport());
}
