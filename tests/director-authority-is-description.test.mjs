import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

/**
 * `DIRECTOR_AUTHORITY` DESCRIBES THE MODE. IT DOES NOT ENFORCE IT.
 *
 * The Director is fenced by an authorship argument -- a render inserts an
 * author nobody chose into the producer's receipt -- and the fence is real:
 * legacy finding execution and autonomy writes return 409. The one explicit
 * reorder proposal exception is exercised through actual routes in
 * director-reorder-routes.test.mjs, with canonical scope and recorded decisions.
 *
 * What is NOT real is the object's four booleans. Every consumer serialises
 * them into a response body or a chat line; none reads one as a conditional. So
 * setting `canMutateProjects: true` makes the API report that the Director may
 * mutate without adding any executable command. It reads as done and is not.
 *
 * These tests pin BOTH halves, because the danger is believing either one
 * alone: that the flags gate something, or that nothing gates anything.
 */
const A = await import("@/lib/director/authority");

function sourceFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".next" || entry.startsWith(".")) continue;
    const abs = path.join(dir, entry);
    if (statSync(abs).isDirectory()) out.push(...sourceFiles(abs));
    else if (/\.tsx?$/.test(entry)) out.push(abs);
  }
  return out;
}

test("legacy execution and autonomy refusals remain at the routes independently of descriptive flags", () => {
  for (const route of ["execute", "autonomy"]) {
    const source = readFileSync(
      new URL(`../app/api/director/${route}/route.ts`, import.meta.url), "utf8",
    );
    assert.match(source, /status: 409/, `${route} must retain its legacy refusal`);
    assert.match(source, /directorMutationDenied/, `${route} must explain that refusal`);
    /*
     * The refusal must not depend on the flags. A route that read one would
     * make enabling Director mutation a one-character edit, and the reason it
     * is fenced is that turning it on should cost the work it implies.
     */
    assert.doesNotMatch(
      source, /if\s*\(\s*DIRECTOR_AUTHORITY/,
      `${route} must use its explicit command contract, not a broad authority boolean`,
    );
  }
});

test("NO field of DIRECTOR_AUTHORITY is read as a conditional anywhere", () => {
  /*
   * The claim the comment on that object makes. Asserted rather than trusted,
   * because if it ever stops being true the object silently becomes a switch --
   * and a switch that enables renders is exactly what the authorship argument
   * refuses.
   */
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
  const offenders = [];
  for (const file of [...sourceFiles(path.join(root, "lib")), ...sourceFiles(path.join(root, "app")), ...sourceFiles(path.join(root, "components"))]) {
    if (file.endsWith(path.join("director", "authority.ts"))) continue;
    const source = readFileSync(file, "utf8")
      /* Strip comments: this file's own prose names these fields (rule 8). */
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
    for (const field of ["canMutateProjects", "canQueueRenders", "canAutoFix", "canAutoTrain"]) {
      if (new RegExp(`(if|while)\\s*\\([^)]*${field}|${field}\\s*(\\?|&&|\\|\\|)`).test(source)) {
        offenders.push(`${path.relative(root, file)} branches on ${field}`);
      }
    }
  }
  assert.deepEqual(
    offenders, [],
    "a field became a switch; enabling Director mutation must cost the work it implies, "
    + "not a flag flip:\n  " + offenders.join("\n  "),
  );
});
