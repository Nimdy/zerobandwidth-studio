/**
 * `node --test` reporter for scripts/run-research-suite.mjs.
 *
 * Writes one JSON line per test result, carrying the file the test ran in, so the
 * research runner can compare outcomes by (file, test name) with
 * tests/research/EXPECTED_FAILURES.json. TAP names a failing test's file only in
 * its YAML block and never names a passing test's file, so a passing test that
 * is recorded as failing could not be told apart from a namesake elsewhere.
 * This reporter records what the runner saw and nothing else: it decides nothing.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

/** One line that says why a test failed: unittest's FAIL/ERROR lines, else the compared values, else the message. */
function firstLine(error) {
  if (!error) return null;
  // The runner wraps a test's own error as ERR_TEST_FAILURE; the assertion is its cause.
  const own = error.cause ?? error;
  const text = typeof own === "object" && own !== null && "message" in own ? String(own.message) : String(own);
  const lines = text.split("\n").map(line => line.trim()).filter(Boolean);
  const unittest = lines.filter(line => /^(FAIL|ERROR): /.test(line));
  let summary = unittest.join("; ");
  if (!summary && own?.code === "ERR_ASSERTION" && ["string", "number"].includes(typeof own.actual) && ["string", "number"].includes(typeof own.expected)) {
    summary = `${own.operator}: ${JSON.stringify(own.actual)}, expected ${JSON.stringify(own.expected)}${own.generatedMessage ? "" : ` (${lines[0] ?? ""})`}`;
  }
  summary ||= lines[0] ?? "";
  return summary.length > 400 ? `${summary.slice(0, 399)}…` : summary;
}

function relativeFile(file) {
  if (!file) return null;
  const absolute = file.startsWith("file:") ? fileURLToPath(file) : file;
  return path.relative(process.cwd(), absolute).split(path.sep).join("/");
}

export default async function* researchSuiteResults(source) {
  for await (const event of source) {
    if (event.type !== "test:pass" && event.type !== "test:fail") continue;
    const data = event.data;
    const error = data.details?.error;
    yield `${JSON.stringify({
      outcome: event.type === "test:pass" ? "pass" : "fail",
      file: relativeFile(data.file),
      name: data.name,
      nesting: data.nesting,
      kind: data.details?.type ?? "test",
      skipped: data.skip !== undefined,
      todo: data.todo !== undefined,
      failureType: error?.failureType ?? null,
      message: firstLine(error),
    })}\n`;
  }
}
