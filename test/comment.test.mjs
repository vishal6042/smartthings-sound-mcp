// The comment on a pull request must never make a failure look like a pass.
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { MARK, compose } from "../scripts/comment.mjs";
import { describe, judge, rate } from "../scripts/quality.mjs";

const root = resolve("project");
const pct = (lines, branches, functions) => ({ lines: { pct: lines }, branches: { pct: branches }, functions: { pct: functions } });
const areas = rate({
  tests: { passed: 80, failed: 0 }, tools: { all: 13, tested: 13 }, coverage: { lines: 98, branches: 92, functions: 100 }, mutation: 86,
  duplication: 0, dependencies: 0, lint: { errors: 0, warnings: 0 }, security: { codeql: 0, lint: 0, audit: { critical: 0, high: 0, moderate: 0, low: 0 } },
});
const good = {
  needs: { server: { result: "success" }, quality: { result: "success" } },
  quality: describe(areas, judge(areas)),
  tests: "## Test report\n\n**80 test cases: 80 passed, 0 failed.**\n\n| Kind |\n|---|\n| Tools |\n",
  coverage: { total: pct(98, 92, 100), [join(root, "src", "a.mjs")]: pct(97, 91, 99) },
  root, commit: "0123456789", run: "https://example.com/run",
};

test("a pass shows the checks, score, tests and coverage", () => {
  const text = compose(good);
  assert.equal(text.split("\n")[0], MARK);
  for (const part of [
    "## ✅ All 2 checks passed", "| Server tests on Windows and Linux | ✅ Passed |", "### Quality: 4.89 out of 5", "**80 test cases: 80 passed, 0 failed.**",
    "| **All files** | 98% | 92% | 100% |", "| `src/a.mjs` | 97% | 91% | 99% |", "Checked commit 0123456.", "(https://example.com/run)",
  ]) assert.ok(text.includes(part), part);
  assert.ok(!text.includes("❌"));
});

test("anything but a success counts as not passed", () => {
  for (const [result, words] of [["failure", "❌ Failed"], ["cancelled", "❌ Cancelled"], ["skipped", "❌ Didn't run"]]) {
    const text = compose({ ...good, needs: { ...good.needs, codeql: { result } } });
    assert.ok(text.includes("## ❌ 1 of 3 checks didn't pass"), result);
    assert.ok(text.includes(`| Security scan (CodeQL) | ${words} |`), result);
  }
});

test("failed tests are in sight, not folded away", () => {
  const failed = "| Failed test | Setup | Error |\n|---|---|---|\n| `mutes` | Linux, Node 22 | `no` |";
  const text = compose({ ...good, tests: `${good.tests}\n${failed}\n` });
  assert.ok(text.includes(failed));
  assert.ok(text.indexOf(failed) < text.indexOf("<details>"));
  assert.equal(text.split("| Failed test |").length, 2);
});

test("missing results are named as missing", () => {
  const text = compose({ ...good, needs: { server: { result: "failure" } }, quality: undefined, tests: undefined, coverage: undefined });
  assert.ok(text.includes("### Quality: not judged"));
  assert.ok(text.includes("### Tests: no results"));
  assert.ok(!text.includes("### Code coverage"));
});
