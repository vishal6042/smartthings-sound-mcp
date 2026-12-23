// Runs the sign-in code of SmartThings' own tool, for src/login.mjs: node tool.mjs <renew|signin> <login file> <busy file>
//   signin  opens the sign-in page in the browser and waits up to 10 minutes for the person
//   renew   renews the login without the browser, and opens that page only if SmartThings refuses
import { rmSync } from "node:fs";

const [task, loginFile, busyFile] = process.argv.slice(2);
process.on("exit", () => rmSync(busyFile, { force: true }));
const { globalClientIdProvider, loginAuthenticator } = await import("./node_modules/@smartthings/cli/dist/src/lib/login-authenticator.js");
const smartThings = loginAuthenticator(loginFile, "default", globalClientIdProvider, "smartthings-sound-mcp");
await (task === "signin" ? smartThings.login() : smartThings.authenticate());
process.exit();
