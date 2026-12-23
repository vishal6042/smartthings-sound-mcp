// Turns the JSON results in one folder into a full report (test-report.html) and a short one (summary.md).
// usage: node scripts/report.mjs <results folder> <output folder>
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const KINDS = {
  "server.test.mjs": ["Tools and limits", "Each tool sends the right command, and nothing goes over the volume limit without approval."],
  "reliability.test.mjs": ["Failures and settings", "Network drops, rate limits, refused tokens, wrong settings and cancelled requests are handled."],
  "tools.test.mjs": ["Tool contracts", "Every tool works when all is well, and explains itself when something fails."],
  "details.test.mjs": ["Exact words and edges", "The requests, messages, limits and tool list are exactly right."],
  "setup.test.mjs": ["Setup check and playback", "The setup check gives the right advice, and Windows playback problems are explained."],
  "programs.test.mjs": ["Real programs", "The server, its check command and the widget's connection really start, answer and end."],
  "quality.test.mjs": ["Quality gate", "A low score, a missed target or a missing measurement stops a release."],
  "comment.test.mjs": ["Pull request comment", "The results posted on a pull request never make a failure look like a pass."],
  "bridge.test.mjs": ["Widget connection", "The widget uses the same tools and limits as an AI app."],
  "widget.ps1": ["Desktop widget", "The real window is opened and its controls are used, with a stand-in speaker."],
};
const [from, to] = process.argv.slice(2);
const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const read = (file) => JSON.parse(readFileSync(join(from, file), "utf8").replace(/^\uFEFF/, ""));
const runs = readdirSync(from).filter((f) => f.endsWith(".json")).map(read).sort((a, b) => a.where.localeCompare(b.where, "en", { numeric: true }));
if (!runs.length) throw new Error(`No results in ${from}`);

const count = (tests, result) => tests.filter((t) => t.result === result).length;
const all = runs.flatMap((r) => r.tests);
const failed = count(all, "failed"), skipped = count(all, "skipped");

// kind -> test name -> where it ran -> the test
const kinds = new Map(Object.keys(KINDS).map((file) => [file, new Map()]));
for (const run of runs) for (const t of run.tests) {
  if (!kinds.has(t.file)) kinds.set(t.file, new Map());
  const names = kinds.get(t.file);
  if (!names.has(t.name)) names.set(t.name, new Map());
  names.get(t.name).set(run.where, t);
}
const cases = [...kinds.values()].reduce((n, names) => n + names.size, 0);
const headline = `${cases} test cases, run ${all.length} times on ${runs.length} setups: ${count(all, "passed")} passed, ${failed} failed, ${skipped} skipped.`;
const titleOf = (file) => KINDS[file]?.[0] ?? file;

const lines = [`## Test report`, "", `**${headline}**`, "", "| Kind of test | Test cases | What it checks |", "|---|---|---|"];
for (const [file, names] of kinds) if (names.size) lines.push(`| ${titleOf(file)} | ${names.size} | ${KINDS[file]?.[1] ?? ""} |`);
lines.push("", "| Setup | Passed | Failed | Skipped |", "|---|---|---|---|");
for (const r of runs) lines.push(`| ${r.where} | ${count(r.tests, "passed")} | ${count(r.tests, "failed")} | ${count(r.tests, "skipped")} |`);

// Each failed test by name, with its error on one line so it can't break the page.
const failures = runs.flatMap((r) => r.tests.filter((t) => t.result === "failed").map((t) => ({ ...t, where: r.where })));
const plain = (s) => String(s).replace(/[`|\s]+/g, " ").slice(0, 300);
if (failures.length) lines.push("", "| Failed test | Setup | Error |", "|---|---|---|");
for (const t of failures.slice(0, 30)) lines.push(`| \`${plain(t.name)}\` | ${t.where} | \`${plain(t.error)}\` |`);
if (failures.length > 30) lines.push("", `And ${failures.length - 30} more, in the full report.`);

const safe = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const cell = (t) => (t ? `<td class="${t.result}">${t.result}<small>${t.ms} ms</small></td>` : "<td>-</td>");
const sections = [...kinds].filter(([, names]) => names.size).map(([file, names]) => {
  const where = runs.map((r) => r.where).filter((w) => [...names.values()].some((m) => m.has(w)));
  const rows = [...names].map(([name, m]) => {
    const errors = [...m].filter(([, t]) => t.error).map(([w, t]) => `<pre>${safe(w)}: ${safe(t.error)}</pre>`).join("");
    const cells = where.map((w) => cell(m.get(w))).join("");
    return `<tr><th scope="row">${safe(name)}${errors}</th>${cells}</tr>`;
  });
  const heads = where.map((w) => `<th>${safe(w)}</th>`).join("");
  return `<h2>${safe(titleOf(file))} (${names.size})</h2><p>${safe(KINDS[file]?.[1] ?? "")}</p>
<div class="wide"><table><thead><tr><th>Test case</th>${heads}</tr></thead><tbody>${rows.join("\n")}</tbody></table></div>`;
});
const commit = process.env.GITHUB_SHA ? `, commit ${process.env.GITHUB_SHA.slice(0, 7)}` : "";
const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Test report ${version}</title>
<style>
:root{color-scheme:light dark}body{font:15px/1.5 system-ui,sans-serif;max-width:1200px;margin:2rem auto;padding:0 1rem}
.wide{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:13px}th,td{border:1px solid #8884;padding:6px 8px;text-align:left;vertical-align:top}
tbody th{font-weight:400;min-width:280px}small{display:block;opacity:.65}.passed{color:light-dark(#116329,#6fdd8b)}.failed{color:light-dark(#b00020,#ff8a8a);font-weight:700}pre{white-space:pre-wrap}
</style></head><body>
<h1>SmartThings sound MCP ${version}: test report</h1>
<p><strong class="${failed ? "failed" : "passed"}">${headline}</strong></p>
<p>Made ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC${commit}. Every test uses a stand-in for SmartThings, so these results don't cover a real speaker.</p>
${sections.join("\n")}
</body></html>
`;
mkdirSync(to, { recursive: true });
writeFileSync(join(to, "test-report.html"), html);
writeFileSync(join(to, "summary.md"), `${lines.join("\n")}\n`);
console.log(headline);
