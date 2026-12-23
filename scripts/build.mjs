// Builds what a release offers into dist/, then starts the built server to prove that it works:
//   smartthings-sound-mcp-<version>.tgz   the npm package
//   smartthings-sound-mcp-<version>.zip   the same with its dependencies, ready to unzip and use
//   SHA256SUMS.txt
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const dist = join(root, "dist");
const { name, version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const full = `${name}-${version}`;
const windows = process.platform === "win32";
const tar = windows ? join(process.env.SystemRoot, "System32", "tar.exe") : "tar";
const run = (command, args, cwd = dist) => execFileSync(command, args, { cwd, stdio: ["ignore", "ignore", "inherit"] });
// npm is a script on Windows, so it needs a shell there. Every argument is fixed text.
const npm = (args, cwd) => execFileSync(`npm ${args}`, { cwd, stdio: ["ignore", "ignore", "inherit"], shell: true });

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist);
npm("pack --pack-destination dist", root);
run(tar, ["-xzf", `${full}.tgz`]);
renameSync(join(dist, "package"), join(dist, full));
copyFileSync(join(root, "package-lock.json"), join(dist, full, "package-lock.json"));
npm("ci --omit=dev --ignore-scripts --no-audit --no-fund", join(dist, full));

const client = new Client({ name: "build", version });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(dist, full, "index.mjs")], cwd: tmpdir() }));
const { tools } = await client.listTools();
const started = client.getServerVersion();
await client.close();
const expected = JSON.parse(readFileSync(join(root, "test", "tool-list.json"), "utf8")).tools.length;
if (tools.length !== expected || started.version !== version) throw new Error(`The built server is wrong: version ${started.version}, ${tools.length} tools.`);

if (windows) run(tar, ["-a", "-cf", `${full}.zip`, full]);
else run("zip", ["-qr", `${full}.zip`, full]);
rmSync(join(dist, full), { recursive: true });
const sums = [`${full}.tgz`, `${full}.zip`].map((file) => `${createHash("sha256").update(readFileSync(join(dist, file))).digest("hex")}  ${file}\n`);
writeFileSync(join(dist, "SHA256SUMS.txt"), sums.join(""));
console.log(`Built and started ${full} (${tools.length} tools):\n${sums.join("")}`);
