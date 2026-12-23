// Works out the quality score from the measurements in reports/, and fails if it is too low.
//   node scripts/quality.mjs           on GitHub every measurement must be there
//   node scripts/quality.mjs --local   leaves out the two that only GitHub makes
// Writes reports/quality.md and one badge file per number in reports/badges/.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const LOWEST_SCORE = 4.5;
const percent = (n) => `${Math.round(n * 10) / 10}%`;
const between = (n) => Math.min(5, Math.max(0, n));
const mean = (list) => list.reduce((sum, n) => sum + n, 0) / list.length;

/**
 * Each area has a score from 0 to 5 and a target that must be met whatever the score is.
 * The targets follow SonarQube's default quality gate where it has one, and are never looser.
 */
export function rate(m) {
  const { lines, branches, functions } = m.coverage;
  const passed = m.tests.passed / (m.tests.passed + m.tests.failed);
  const alerts = m.security.codeql + m.security.lint;
  const { critical, high, moderate, low } = m.security.audit;
  return [
    { area: "Tests", value: `${m.tests.passed} passed, ${m.tests.failed} failed`, target: "all pass", met: m.tests.failed === 0 && m.tests.passed > 0, score: passed * 5 },
    { area: "Functional coverage", value: `${m.tools.tested} of ${m.tools.all} tools`, target: "every tool, working and failing", met: m.tools.tested === m.tools.all, score: (m.tools.tested / m.tools.all) * 5 },
    { area: "Code coverage", value: `${percent(lines)} lines, ${percent(branches)} branches, ${percent(functions)} functions`, target: "at least 90%, 85%, 90%", met: lines >= 90 && branches >= 85 && functions >= 90, score: mean([lines, branches, functions]) / 20 },
    { area: "Test effectiveness", value: `${percent(m.mutation)} of planted bugs caught`, target: "at least 80%", met: m.mutation >= 80, score: m.mutation / 20 },
    { area: "Duplication", value: percent(m.duplication), target: "at most 3%", met: m.duplication <= 3, score: 5 - m.duplication / 3 },
    { area: "Architecture", value: `${m.dependencies} broken dependency rules`, target: "none, so no circular dependencies", met: m.dependencies === 0, score: 5 - m.dependencies },
    { area: "Maintainability", value: `${m.lint.errors} errors, ${m.lint.warnings} warnings`, target: "no errors; complexity at most 10", met: m.lint.errors === 0, score: 5 - m.lint.errors / 2 - m.lint.warnings / 10 },
    { area: "Security", value: `${alerts} code alerts, ${critical + high + moderate + low} vulnerable packages`, target: "no alerts, nothing high or critical", met: alerts + critical + high === 0, score: 5 - alerts - 5 * (critical + high) - moderate / 2 - low / 10 },
  ].map((a) => ({ ...a, score: between(a.score) }));
}

export function judge(areas) {
  const score = Math.floor(mean(areas.map((a) => a.score)) * 100) / 100; // never rounded up over the line
  const missed = areas.filter((a) => !a.met).map((a) => a.area);
  return { score, missed, passed: score >= LOWEST_SCORE && missed.length === 0 };
}

export function describe(areas, { score, missed, passed }, left = []) {
  const rows = areas.map((a) => `| ${a.area} | ${a.value} | ${a.target} | ${a.score.toFixed(2)} | ${a.met ? "yes" : "**no**"} |`);
  const verdict = passed ? "Passed" : "Not good enough";
  const why = missed.length ? ` Targets missed: ${missed.join(", ")}.` : "";
  const gaps = left.length ? ["", `Not measured here: ${left.join(", ")}.`] : [];
  return [`## Quality: ${score.toFixed(2)} out of 5`, "", `**${verdict}.** At least ${LOWEST_SCORE} is needed, and every target must be met.${why}`, "", "| Area | Measured | Target | Score | Met |", "|---|---|---|---|---|", ...rows, ...gaps, ""].join("\n");
}

/** Shows the result on the run's and the pull request's page on GitHub. */
export function announce(areas, { score, passed }) {
  const lines = areas.map((a) => `${a.met ? "" : "MISSED "}${a.area}: ${a.score.toFixed(2)} (${a.value})`);
  return `::${passed ? "notice" : "error"} title=Quality ${score.toFixed(2)} out of 5::${lines.join("\n").replaceAll("%", "%25").replaceAll("\n", "%0A")}`;
}

function colour(good, fair) {
  if (good) return "brightgreen";
  return fair ? "yellow" : "red";
}

export function badges(m, { score, passed }) {
  return {
    quality: { label: "quality", message: `${score.toFixed(2)} / 5`, color: colour(passed, score >= 4) },
    coverage: { label: "coverage", message: percent(m.coverage.lines), color: colour(m.coverage.lines >= 90, m.coverage.lines >= 80) },
    mutation: { label: "bugs caught by tests", message: percent(m.mutation), color: colour(m.mutation >= 80, m.mutation >= 60) },
    duplication: { label: "duplication", message: percent(m.duplication), color: colour(m.duplication <= 3, m.duplication <= 5) },
  };
}

/** Reads the tools' own report files. A missing one stops everything, so nothing passes unmeasured. */
export function collect(read, { local }) {
  const isSecurity = (id) => id?.startsWith("security/") ?? false;
  const messages = read("eslint.json").flatMap((f) => f.messages);
  const style = messages.filter((x) => !isSecurity(x.ruleId));
  const powershell = local ? [] : read("powershell.json");
  const tests = read("tests.json").tests;
  const mutants = Object.values(read("mutation.json").files).flatMap((f) => f.mutants).filter((x) => !["Ignored", "CompileError", "RuntimeError"].includes(x.status));
  const { total } = read("coverage/coverage-summary.json");
  const names = tests.filter((t) => t.result === "passed").map((t) => t.name);
  const tools = read("tools.json");
  const audits = ["audit.json", "audit-signin.json"].map((file) => read(file).metadata.vulnerabilities);
  return {
    tests: { passed: names.length, failed: tests.filter((t) => t.result === "failed").length },
    tools: { all: tools.length, tested: tools.filter((t) => names.includes(`tool ${t} works`) && names.includes(`tool ${t} explains a failure`)).length },
    coverage: { lines: total.lines.pct, branches: total.branches.pct, functions: total.functions.pct },
    mutation: (mutants.filter((x) => ["Killed", "Timeout"].includes(x.status)).length / mutants.length) * 100,
    duplication: read("jscpd-report.json").statistics.total.percentage,
    dependencies: read("dependencies.json").summary.violations.length,
    lint: {
      errors: style.filter((x) => x.severity === 2).length + powershell.filter((x) => x.Severity === "Error").length,
      warnings: style.filter((x) => x.severity === 1).length + powershell.filter((x) => x.Severity === "Warning").length,
    },
    security: {
      codeql: local ? 0 : read("codeql.sarif").runs.flatMap((r) => r.results).length,
      lint: messages.filter((x) => isSecurity(x.ruleId)).length,
      audit: Object.fromEntries(["critical", "high", "moderate", "low"].map((level) => [level, audits.reduce((sum, a) => sum + a[level], 0)])),
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const folder = new URL("../reports/", import.meta.url);
  const local = process.argv.includes("--local");
  const read = (file) => {
    const path = new URL(file, folder);
    if (!existsSync(path)) throw new Error(`reports/${file} is missing, so the quality can't be judged.`);
    return JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  };
  const measured = collect(read, { local });
  const areas = rate(measured), verdict = judge(areas);
  const text = describe(areas, verdict, local ? ["CodeQL", "PowerShell analysis"] : []);
  mkdirSync(new URL("badges/", folder), { recursive: true });
  writeFileSync(new URL("quality.md", folder), text);
  for (const [name, badge] of Object.entries(badges(measured, verdict))) {
    writeFileSync(new URL(`badges/${name}.json`, folder), JSON.stringify({ schemaVersion: 1, ...badge }));
  }
  console.log(text);
  if (process.env.GITHUB_ACTIONS) console.log(announce(areas, verdict));
  if (!verdict.passed) process.exitCode = 1;
}
