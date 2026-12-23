// A reporter for "node --test" that writes every result as JSON, for scripts/report.mjs.
import { basename } from "node:path";

const systems = { win32: "Windows", darwin: "macOS", linux: "Linux" };

export default async function* reporter(events) {
  const tests = [];
  for await (const { type, data } of events) {
    if (type !== "test:pass" && type !== "test:fail") continue;
    const file = basename(data.file ?? "");
    if (data.details?.type === "suite" || basename(data.name) === file) continue; // a whole file, not a test
    const error = data.details?.error;
    tests.push({
      file, name: data.name, ms: Math.round(data.details?.duration_ms ?? 0),
      result: type === "test:fail" ? "failed" : data.skip || data.todo ? "skipped" : "passed",
      error: type === "test:fail" ? String(error?.cause?.message ?? error?.message ?? "") : undefined,
    });
  }
  yield JSON.stringify({ where: `${systems[process.platform] ?? process.platform}, Node ${process.versions.node.split(".")[0]}`, tests });
}
