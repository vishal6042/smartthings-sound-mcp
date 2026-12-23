#!/usr/bin/env node
// Starts the server for an MCP app. With "signin" it lets a person sign in to SmartThings instead,
// and with "check" it tests the setup and changes nothing.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { checkSetup } from "./src/check.mjs";
import { SpeakerError } from "./src/errors.mjs";
import { signIn } from "./src/login.mjs";
import { createServer } from "./src/server.mjs";
import { getToken, loadConfig } from "./src/settings.mjs";

const config = await loadConfig();
if (process.argv[2] === "check") {
  process.exitCode = (await checkSetup({ config, getToken })) ? 0 : 1;
} else if (process.argv[2] === "signin") {
  try {
    console.log(await signIn({ log: console.log }));
  } catch (e) {
    if (!(e instanceof SpeakerError)) throw e;
    console.error(e.message);
    process.exitCode = 1;
  }
} else {
  // Standard output belongs to the MCP app, so messages for people go to standard error.
  if (config.problem) console.error(config.problem);
  await createServer({ config, getToken }).connect(new StdioServerTransport());
}
