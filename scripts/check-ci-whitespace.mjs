#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";

function git(args) {
  const result = spawnSync("git", args, {
    cwd: process.cwd(),
    encoding: "utf8",
  });
  assert.equal(
    result.status,
    0,
    `git ${args.join(" ")} failed\n${result.stdout}${result.stderr}`,
  );
}

const configuredBase = process.env.CI_DIFF_BASE?.trim() || "";
if (configuredBase && !/^0+$/.test(configuredBase)) {
  assert.match(configuredBase, /^[0-9a-f]{40,64}$/i, "CI_DIFF_BASE must be a full commit SHA");
  git(["cat-file", "-e", `${configuredBase}^{commit}`]);
  git(["diff", "--check", configuredBase, "HEAD"]);
} else if (process.env.CI === "true") {
  const parent = spawnSync("git", ["rev-parse", "--verify", "HEAD^"], {
    cwd: process.cwd(),
    encoding: "utf8",
  });
  if (parent.status === 0) git(["diff", "--check", parent.stdout.trim(), "HEAD"]);
  else git(["show", "--check", "--format=", "HEAD"]);
} else {
  git(["diff", "--check"]);
  git(["diff", "--cached", "--check"]);
}

console.log("git diff --check passed.");
