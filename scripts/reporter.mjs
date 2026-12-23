// A reporter for "node --test" that writes every result as JSON, for scripts/report.mjs and scripts/quality.mjs.
import { basename } from "node:path";

const SYSTEMS = new Map([["win32", "Windows"], ["darwin", "macOS"], ["linux", "Linux"]]);
const ENDED = new Set(["test:pass", "test:fail"]);

/** A result for a whole file or group isn't a test. */
const isTest = ({ type, data }) => ENDED.has(type) && data.details?.type !== "suite" && basename(data.name) !== fileOf(data);
const fileOf = (data) => basename(data.file ?? "");

function resultOf(type, data) {
  if (type === "test:fail") return "failed";
  return data.skip || data.todo ? "skipped" : "passed";
}

function errorOf(type, { details }) {
  if (type !== "test:fail") return undefined;
  const { error } = details;
  return String(error?.cause?.message ?? error?.message ?? "");
}

export default async function* reporter(events) {
  const tests = [];
  for await (const { type, data } of events) {
    if (!isTest({ type, data })) continue;
    tests.push({ file: fileOf(data), name: data.name, ms: Math.round(data.details.duration_ms), result: resultOf(type, data), error: errorOf(type, data) });
  }
  const system = SYSTEMS.get(process.platform) ?? process.platform;
  yield JSON.stringify({ where: `${system}, Node ${process.versions.node.split(".")[0]}`, tests });
}
