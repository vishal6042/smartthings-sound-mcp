// Writes comment.md, the results that GitHub posts on a pull request.
//   node scripts/comment.mjs <folder with the results>
// NEEDS holds how each job ended, COMMIT and RUN_URL what was checked and where.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/** The workflow finds its own earlier comment by this first line, so a pull request has only one. */
export const MARK = "<!-- results -->";

const CHECKS = {
  server: "Server tests on Windows and Linux", widget: "Widget test", build: "Build", report: "Test report",
  codeql: "Security scan (CodeQL)", powershell: "PowerShell analysis", measure: "Quality measurements", quality: "Quality gate",
};
const ENDED = { success: "✅ Passed", failure: "❌ Failed", cancelled: "❌ Cancelled", skipped: "❌ Didn't run" };

const folded = (title, text) => ["<details>", `<summary>${title}</summary>`, "", text.trim(), "", "</details>", ""];
const withoutTitle = (text) => text.replace(/^## .*\n+/, "");

function qualityPart(quality) {
  if (!quality) return ["### Quality: not judged", "", "The score needs every other check to pass first.", ""];
  return [quality.replace(/^## /, "### ").trim(), ""];
}

function testsPart(tests) {
  if (!tests) return ["### Tests: no results", ""];
  const text = withoutTitle(tests);
  const [headline] = text.split("\n");
  const failures = text.indexOf("| Failed test |");
  const end = failures < 0 ? text.length : failures;
  // Failed tests stay in sight. Only the rest is folded.
  return ["### Tests", "", headline, "", text.slice(end).trim(), "", ...folded("Tests by kind and setup", text.slice(headline.length, end))];
}

function coveragePart(coverage, root) {
  if (!coverage) return [];
  const { total, ...files } = coverage;
  const row = (name, c) => `| ${name} | ${c.lines.pct}% | ${c.branches.pct}% | ${c.functions.pct}% |`;
  const rows = Object.entries(files).map(([file, c]) => row(`\`${relative(root, file).replaceAll("\\", "/")}\``, c));
  return ["### Code coverage", "", "| | Lines | Branches | Functions |", "|---|---|---|---|", row("**All files**", total), "",
    ...folded("Coverage by file", ["| File | Lines | Branches | Functions |", "|---|---|---|---|", ...rows].join("\n"))];
}

export function compose({ needs, quality, tests, coverage, root, commit, run }) {
  const jobs = Object.entries(needs);
  const bad = jobs.filter(([, { result }]) => result !== "success").length;
  const title = bad ? `❌ ${bad} of ${jobs.length} checks didn't pass` : `✅ All ${jobs.length} checks passed`;
  return [
    MARK, `## ${title}`, "",
    "| Check | Result |", "|---|---|", ...jobs.map(([id, { result }]) => `| ${CHECKS[id] ?? id} | ${ENDED[result] ?? result} |`), "",
    ...qualityPart(quality), ...testsPart(tests), ...coveragePart(coverage, root),
    `Checked commit ${commit.slice(0, 7)}. The logs and the full test report are on [the run's page](${run}).`, "",
  ].join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const folder = process.argv[2];
  // A job that failed may have left nothing behind. The comment then says so.
  const read = (file) => (existsSync(join(folder, file)) ? readFileSync(join(folder, file), "utf8") : undefined);
  const { NEEDS, COMMIT, RUN_URL } = process.env;
  const coverage = read("coverage/coverage-summary.json");
  writeFileSync("comment.md", compose({
    needs: JSON.parse(NEEDS), quality: read("quality.md"), tests: read("summary.md"), coverage: coverage && JSON.parse(coverage),
    root: process.cwd(), commit: COMMIT, run: RUN_URL,
  }));
}
