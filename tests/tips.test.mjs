/** WHAT EACH BUTTON DOES (owner, 2026-12-04: "we need tooltips everywhere ... its not clear to new users"). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { TIP_LABELS, tipFor } from "@/lib/ui/tips";

test("a button is explained by its own words, whatever marks or cost stand around them", () => {
  assert.equal(tipFor("＋ Use in my film"), tipFor("use in my film"));
  assert.match(tipFor("Yes, draw these · up to 16 pictures · about 22 min"), /^Starts drawing these pictures/);
  assert.match(tipFor("Yes, plan more angles of each place"), /starts on the next part/);
  assert.match(tipFor("Yes, use the 8 side views"), /Adds these pictures/);
  assert.match(tipFor("Draw 4 more like it · about 6 min"), /new versions of this same picture/);
  assert.equal(tipFor("Fjord of Sildal in spring"), null, "nothing is made up for words nobody explained");
  assert.equal(tipFor(""), null);
});

test("every explanation belongs to words that are on a screen, so none outlives its button", () => {
  const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? files(path.join(dir, entry.name)) : /\.tsx?$/.test(entry.name) ? [path.join(dir, entry.name)] : []);
  const source = ["components", "app", "lib/director", "lib/projects"].flatMap(files).map((file) => readFileSync(file, "utf8")).join("\n").toLowerCase().replaceAll("&apos;", "'");
  assert.deepEqual(TIP_LABELS.filter((label) => !source.includes(label)), []);
});
