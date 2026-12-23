// Runs every measurement and saves the results in reports/, for scripts/quality.mjs.
import { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/server.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const reports = new URL("../reports/", import.meta.url);
rmSync(reports, { recursive: true, force: true });
mkdirSync(reports);

/** Runs a tool. Finding problems isn't a failure here: the score decides. Every command is fixed text. */
function run(command, saveAs) {
  return new Promise((resolve) => {
    const started = Date.now();
    // npm's tools need a shell on Windows. Nothing from outside this file reaches it.
    const tool = spawn(command, { cwd: root, shell: true, stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    tool.stdout.on("data", (data) => { out += data; });
    tool.on("close", (code) => {
      if (saveAs) writeFileSync(new URL(saveAs, reports), out);
      console.log(`${Math.round((Date.now() - started) / 1000)}s, exit ${code}: ${command.slice(0, 60)}`);
      resolve();
    });
  });
}

const [a, b] = InMemoryTransport.createLinkedPair();
const client = new Client({ name: "measure", version: "1" });
await Promise.all([createServer({ config: { speaker: "", maxVolume: 40 } }).connect(a), client.connect(b)]);
writeFileSync(new URL("tools.json", reports), JSON.stringify((await client.listTools()).tools.map((t) => t.name)));

await Promise.all([
  run("npx eslint . --format json", "eslint.json"),
  run("npx depcruise src index.mjs widget test test-support scripts --output-type json", "dependencies.json"),
  run("npx jscpd src index.mjs widget scripts --reporters json --output reports"),
  run("npm audit --json", "audit.json"),
  run("npm audit --json --prefix signin", "audit-signin.json"),
  run("npx c8 --reporter json-summary --reporter text node --test --test-reporter=./scripts/reporter.mjs --test-reporter-destination=reports/tests.json", "coverage.txt"),
]);
// Alone, because it is heavy. On a developer's PC it leaves half of the processor free.
await run(`npx stryker run --concurrency ${process.env.CI ? "100%" : "50%"}`, "mutation.txt");
