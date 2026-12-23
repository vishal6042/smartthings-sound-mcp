// The quality gate itself: a gate that can't say no is worth nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { announce, badges, collect, describe, judge, rate } from "../scripts/quality.mjs";

const good = () => ({
  tests: { passed: 80, failed: 0 }, tools: { all: 13, tested: 13 }, coverage: { lines: 98, branches: 92, functions: 100 }, mutation: 86,
  duplication: 0, dependencies: 0, lint: { errors: 0, warnings: 0 }, security: { codeql: 0, lint: 0, audit: { critical: 0, high: 0, moderate: 0, low: 0 } },
});
const verdict = (change) => { const m = good(); change(m); return judge(rate(m)); };

test("good numbers pass", () => {
  assert.deepEqual(verdict(() => {}), { score: 4.89, missed: [], passed: true });
});

for (const [what, area, change] of [
  ["one failing test", "Tests", (m) => { m.tests.failed = 1; }],
  ["no tests at all", "Tests", (m) => { m.tests = { passed: 0, failed: 0 }; }],
  ["an untested tool", "Functional coverage", (m) => { m.tools.tested = 12; }],
  ["low line coverage", "Code coverage", (m) => { m.coverage.lines = 89; }],
  ["low branch coverage", "Code coverage", (m) => { m.coverage.branches = 84; }],
  ["low function coverage", "Code coverage", (m) => { m.coverage.functions = 89; }],
  ["tests that miss planted bugs", "Test effectiveness", (m) => { m.mutation = 79; }],
  ["copied code", "Duplication", (m) => { m.duplication = 3.1; }],
  ["a circular dependency", "Architecture", (m) => { m.dependencies = 1; }],
  ["a static analysis error", "Maintainability", (m) => { m.lint.errors = 1; }],
  ["a CodeQL alert", "Security", (m) => { m.security.codeql = 1; }],
  ["a security warning", "Security", (m) => { m.security.lint = 1; }],
  ["a package with a serious hole", "Security", (m) => { m.security.audit.high = 1; }],
]) {
  test(`${what} is enough to stop it`, () => {
    const v = verdict(change);
    assert.equal(v.passed, false);
    assert.deepEqual(v.missed, [area]);
  });
}

test("a score under 4.5 stops it even if every target is met, and is never rounded up", () => {
  const v = verdict((m) => { Object.assign(m, { mutation: 80, duplication: 3, lint: { errors: 0, warnings: 20 }, coverage: { lines: 90, branches: 85, functions: 90 } }); });
  assert.deepEqual(v, { score: 4.42, missed: [], passed: false });
  assert.equal(judge([{ score: 4.4999, met: true }]).passed, false);
  assert.equal(judge([{ score: 4.5, met: true }]).passed, true);
});

const files = () => ({
  "tests.json": { tests: [{ name: "tool a works", result: "passed" }, { name: "tool a explains a failure", result: "passed" }, { name: "tool b works", result: "passed" }, { name: "tool b explains a failure", result: "failed" }, { name: "x", result: "skipped" }] },
  "tools.json": ["a", "b"],
  "coverage/coverage-summary.json": { total: { lines: { pct: 91 }, branches: { pct: 92 }, functions: { pct: 93 } } },
  "mutation.json": { files: { f: { mutants: ["Killed", "Timeout", "Survived", "NoCoverage", "Ignored"].map((status) => ({ status })) } } },
  "jscpd-report.json": { statistics: { total: { percentage: 1.5 } } },
  "dependencies.json": { summary: { violations: [{}] } },
  "eslint.json": [{ messages: [{ ruleId: "complexity", severity: 2 }, { ruleId: "security/x", severity: 1 }, { ruleId: null, severity: 1 }] }],
  "powershell.json": [{ Severity: "Error" }, { Severity: "Warning" }],
  "codeql.sarif": { runs: [{ results: [{}, {}] }] },
  "audit.json": { metadata: { vulnerabilities: { critical: 0, high: 1, moderate: 2, low: 3, total: 6 } } },
  "audit-signin.json": { metadata: { vulnerabilities: { critical: 1, high: 0, moderate: 1, low: 0, total: 2 } } },
});

test("the numbers are read from the tools' own reports", () => {
  const all = files();
  assert.deepEqual(collect((f) => all[f], {}), {
    tests: { passed: 3, failed: 1 }, tools: { all: 2, tested: 1 }, coverage: { lines: 91, branches: 92, functions: 93 }, mutation: 50, duplication: 1.5, dependencies: 1,
    lint: { errors: 2, warnings: 2 }, security: { codeql: 2, lint: 1, audit: { critical: 1, high: 1, moderate: 3, low: 3 } },
  });
});

test("a missing measurement stops everything", () => {
  for (const missing of Object.keys(files())) {
    const all = files();
    delete all[missing];
    const read = (f) => all[f] ?? assert.fail(`${f} is missing`);
    assert.throws(() => collect(read, {}), /is missing/, missing);
  }
});

test("the report and badges show a failure as a failure", () => {
  const m = good();
  m.dependencies = 2;
  const areas = rate(m), v = judge(areas);
  assert.match(describe(areas, v, ["CodeQL"]), /Not good enough.*Targets missed: Architecture\.[^]*\| Architecture \| 2 broken[^]*\*\*no\*\*[^]*Not measured here: CodeQL/);
  assert.match(announce(areas, v), /^::error title=Quality 4\.\d\d out of 5::Tests: 5\.00.*98%25 lines.*%0AMISSED Architecture: 3\.00/);
  assert.equal(badges(m, v).quality.color, "yellow");
  assert.deepEqual(badges(good(), judge(rate(good()))).quality, { label: "quality", message: "4.89 / 5", color: "brightgreen" });
});
