#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";

const listed = spawnSync(
  "git",
  ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "*.sh"],
  { cwd: process.cwd(), encoding: "utf8" },
);
assert.equal(listed.status, 0, listed.stderr || "git ls-files failed");

const files = listed.stdout.split("\0").filter((file) => file && existsSync(file));
assert.ok(files.length > 0, "no shipped shell scripts were found");

const failures = [];
for (const file of files) {
  // Feed the shipped bytes to the parser. No script is executed, including
  // service entry points that the CPU suite correctly refuses to launch.
  const checked = spawnSync("bash", ["-n"], {
    cwd: process.cwd(),
    encoding: "utf8",
    input: readFileSync(file),
  });
  if (checked.status !== 0) {
    failures.push(`${file}\n${checked.stderr || checked.stdout}`);
  }
}

assert.deepEqual(failures, [], `Shell syntax failures:\n${failures.join("\n")}`);
console.log(`Shell syntax passed for ${files.length} files.`);
