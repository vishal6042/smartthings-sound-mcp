#!/usr/bin/env node
// Starts the server for an MCP app. "smartthings-sound-mcp check" tests the setup instead.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./src/server.mjs";
import { getToken, loadConfig } from "./src/settings.mjs";

if (process.argv[2] === "check") {
  await import("./check.mjs");
} else {
  const config = await loadConfig();
  // Standard output belongs to the MCP app, so messages for people go to standard error.
  if (config.problem) console.error(config.problem);
  await createServer({ config, getToken }).connect(new StdioServerTransport());
}
