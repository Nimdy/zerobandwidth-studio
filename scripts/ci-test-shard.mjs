#!/usr/bin/env node
/**
 * Runs one shard of the CPU test suite: exactly `npm test`'s command (package.json "test", read here so the two never
 * drift) with Node's own `--test-shard=<index>/<total>` placed before `--test`. Node splits the sorted test files so
 * that every file runs in exactly one shard (tests/cpu-ci-contract.test.mjs drives that on real files).
 *
 * CI_TEST_SHARD names the shard, for example "2/4". The GitHub workflow (.github/workflows/cpu-ci.yml) runs one job per
 * shard; locally `npm run ci:cpu` still runs the whole suite through `npm test`.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** Parses "index/total"; returns null for anything else, including an index outside 1..total. */
export function parseShard(value) {
  const match = /^([1-9]\d*)\/([1-9]\d*)$/.exec(String(value ?? "").trim());
  if (!match) return null;
  const index = Number(match[1]);
  const total = Number(match[2]);
  return index <= total ? { index, total } : null;
}

/** The test command with the shard flag in front of its one `--test` file list. Throws when that list is not unique. */
export function composeShardCommand(testScript, shard) {
  const parsed = parseShard(shard);
  if (!parsed) throw new Error(`CI_TEST_SHARD must be <index>/<total> with 1 <= index <= total; got ${JSON.stringify(shard)}`);
  const marker = / --test (?=\S)/g;
  const found = String(testScript).match(marker) ?? [];
  if (found.length !== 1) {
    throw new Error(`the test script must name its files after exactly one "--test"; found ${found.length}`);
  }
  return String(testScript).replace(marker, ` --test-shard=${parsed.index}/${parsed.total} --test `);
}

function main() {
  const packageJson = JSON.parse(readFileSync(path.resolve("package.json"), "utf8"));
  let command;
  try {
    command = composeShardCommand(packageJson.scripts?.test, process.env.CI_TEST_SHARD);
  } catch (error) {
    console.error(`ci-test-shard: ${error.message}`);
    process.exit(2);
  }
  console.log(`ci-test-shard: shard ${process.env.CI_TEST_SHARD.trim()}`);
  const result = spawnSync(command, { shell: true, stdio: "inherit" });
  if (result.error) {
    console.error(`ci-test-shard: ${result.error.message}`);
    process.exit(1);
  }
  process.exit(result.status ?? 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
