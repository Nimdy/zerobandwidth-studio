/**
 * THE TAKE BROWSER'S QUERY LANGUAGE, as values.
 *
 * One grammar serves the box, the facet rail, the URL, a picker's lock and the
 * route, so its answers are held here exactly: every qualifier's parse, comma
 * OR, negation, phrases, the two bare flags (and that `image` is NOT one: prompts
 * say "image 1"), dates in two zones against an injected clock, every
 * diagnostic's exact span and suggestion, the round trip parse(format(x)) ≡ x,
 * the canonical form's stability, the limits, and the highlight segments.
 * Break-test: let an unknown key through as a word; the did-you-mean case goes red.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const {
  parseLabTakeQuery, formatLabTakeQuery, labTakeHighlight, labTakeScope, labTakeSort, labTakeFacetGroup, labTakeTermMatches,
  labTakeToggleValue, labTakeToggleSet, suggestLabTakeQuery, labTakeFirstHit, labTakeCaptionText, LAB_TAKE_QUALIFIERS,
} = await import("@/lib/lab/lab-take-query");
const { LAB_MODE_IDS } = await import("@/lib/lab/lab-modes");

const NOW = new Date("2026-09-28T01:14:03.201Z");
const UTC = { tz: "UTC", now: NOW };
const NY = { tz: "America/New_York", now: NOW };
const parse = (text, ctx = UTC) => parseLabTakeQuery(text, ctx);
const shape = (terms) => terms.map((term) => ({ key: term.key, negated: term.negated, values: [...term.values] }));
const errors = (parsed) => parsed.diagnostics.filter((entry) => entry.severity === "error");

test("each qualifier parses to its key and normalised values; a comma is OR inside one key; a minus negates", () => {
  const parsed = parse('mode:i2v,t2v -status:failed pkg:prism pkg:=ltx25-lab-prism-a2v is:starred has:note tag:Keeper seed:42,10..20 id:3cf31d8f of:3cf3 lineage:3cf3 same:3cf3 input:5e110493 ladder:9a1c sort:old');
  assert.deepEqual(errors(parsed), []);
  assert.deepEqual(shape(parsed.terms), [
    { key: "mode", negated: false, values: ["i2v", "t2v"] },
    { key: "status", negated: true, values: ["failed"] },
    { key: "pkg", negated: false, values: ["prism"] },
    { key: "pkg", negated: false, values: ["=ltx25-lab-prism-a2v"] },
    { key: "is", negated: false, values: ["starred"] },
    { key: "has", negated: false, values: ["note"] },
    { key: "tag", negated: false, values: ["keeper"] },
    { key: "seed", negated: false, values: ["10..20", "42"] },
    { key: "id", negated: false, values: ["3cf31d8f"] },
    { key: "of", negated: false, values: ["3cf3"] },
    { key: "lineage", negated: false, values: ["3cf3"] },
    { key: "same", negated: false, values: ["3cf3"] },
    { key: "input", negated: false, values: ["5e110493"] },
    { key: "ladder", negated: false, values: ["9a1c"] },
    { key: "sort", negated: false, values: ["old"] },
  ]);
  assert.equal(labTakeSort(parsed.terms), "old");
  assert.deepEqual(shape(parse("tool:image engine:prism").terms), [{ key: "mode", negated: false, values: ["image"] }, { key: "pkg", negated: false, values: ["prism"] }], "the aliases");
  assert.deepEqual(LAB_MODE_IDS.every((mode) => errors(parse(`mode:${mode}`)).length === 0), true, "every Lab mode is a mode: value");
  assert.deepEqual(new Set(LAB_TAKE_QUALIFIERS).size, LAB_TAKE_QUALIFIERS.length);
});

test("words, phrases and the two bare flags; image and video are words, not flags", () => {
  const parsed = parse('Seam "Concrete  SEAM" starred -failed image video');
  assert.deepEqual(shape(parsed.terms), [
    { key: "word", negated: false, values: ["seam"] },
    { key: "phrase", negated: false, values: ["concrete seam"] },
    { key: "is", negated: false, values: ["starred"] },
    { key: "is", negated: true, values: ["failed"] },
    { key: "word", negated: false, values: ["image"] },
    { key: "word", negated: false, values: ["video"] },
  ]);
  const open = parse('mode:i2v "the seam down');
  assert.deepEqual(shape(open.terms).at(-1), { key: "phrase", negated: false, values: ["the seam down"] }, "an unterminated quote runs to the end");
  assert.deepEqual(open.diagnostics, [{ start: 9, end: 23, severity: "warning", message: "This phrase has no closing quote; it runs to the end." }]);
});

test("the scope: take by default, window or any when asked, and the lock's wins when both say", () => {
  assert.equal(labTakeScope(parse("seam").terms), null);
  assert.equal(labTakeScope(parse("is:window").terms), "window");
  assert.equal(labTakeScope(parse("-is:window").terms), "take");
  assert.equal(labTakeScope(parse("is:any").terms), "any");
  assert.deepEqual(errors(parse("-is:any")).map((entry) => entry.message), ["is:any cannot be negated."]);
  assert.deepEqual(errors(parse("is:take,starred")).map((entry) => entry.message), ["is:take, is:window and is:any set the scope, and each stands alone."]);
});

test("dates are local days in the viewer's zone, and relative spans count back from the injected clock", () => {
  const [on] = parse("on:2026-09-27").terms;
  assert.deepEqual(on.ranges, [{ from: "2026-09-27T00:00:00.000Z", to: "2026-09-28T00:00:00.000Z" }]);
  const [onNy] = parse("on:2026-09-27", NY).terms;
  assert.deepEqual(onNy.ranges, [{ from: "2026-09-27T04:00:00.000Z", to: "2026-09-28T04:00:00.000Z" }]);
  const [today] = parse("on:today", NY).terms;
  assert.deepEqual(today.ranges, [{ from: "2026-09-27T04:00:00.000Z", to: "2026-09-28T04:00:00.000Z" }], "01:14Z on the 28th is still the 27th in New York");
  const [yesterday] = parse("on:yesterday", UTC).terms;
  assert.deepEqual(yesterday.ranges, [{ from: "2026-09-27T00:00:00.000Z", to: "2026-09-28T00:00:00.000Z" }]);
  assert.deepEqual(parse("after:3d").terms[0].ranges, [{ from: "2026-09-25T01:14:03.201Z", to: null }]);
  assert.deepEqual(parse("before:6h").terms[0].ranges, [{ from: null, to: "2026-09-27T19:14:03.201Z" }]);
  assert.deepEqual(parse("after:2026-09-01").terms[0].ranges, [{ from: "2026-09-01T00:00:00.000Z", to: null }]);
  assert.deepEqual(parse("before:2w").terms[0].ranges, [{ from: null, to: "2026-09-14T01:14:03.201Z" }]);
  assert.deepEqual(errors(parse("on:3d")).map((entry) => [entry.start, entry.end]), [[3, 5]]);
  assert.deepEqual(errors(parse("on:2026-13-01")).map((entry) => entry.message), ["`2026-13-01` is not a day (YYYY-MM-DD, today, yesterday)."]);
});

test("diagnostics name the exact span and, where one is near, the replacement", () => {
  assert.deepEqual(parse("mdoe:i2v").diagnostics, [{ start: 0, end: 4, severity: "error", message: "No filter is called `mdoe`; did you mean `mode`?", suggestion: "mode" }]);
  assert.deepEqual(parse("seam -stauts:failed").diagnostics, [{ start: 6, end: 12, severity: "error", message: "No filter is called `stauts`; did you mean `status`?", suggestion: "status" }]);
  assert.deepEqual(parse("mode:i2vv").diagnostics, [{ start: 5, end: 9, severity: "error", message: "`i2vv` is not a tool; did you mean `i2v`?", suggestion: "i2v" }]);
  assert.deepEqual(parse("status:succeded,faild").diagnostics.map((entry) => [entry.start, entry.end, entry.suggestion]), [[7, 15, "succeeded"], [16, 21, "failed"]]);
  assert.deepEqual(parse("zzzz:1").diagnostics.map((entry) => entry.message), ["No filter is called `zzzz`. Press ? for the filters."]);
  assert.deepEqual(parse("id:zz").diagnostics.map((entry) => entry.message), ["`zz` is not a Run id prefix (4 or more hex characters)."]);
  assert.deepEqual(parse("input:5e11").diagnostics.map((entry) => entry.message), ["`5e11` is not a picture's SHA-256 prefix (8 to 64 hex characters)."]);
  assert.deepEqual(parse("seed:abc").diagnostics.map((entry) => entry.message), ["`abc` is not a seed (a whole number, or a..b)."]);
  assert.deepEqual(parse("mode:").diagnostics.map((entry) => entry.severity), ["warning"], "a key with no value yet is left out while it is typed, not refused");
  assert.equal(parse("mode:").terms.length, 0);
  assert.deepEqual(parse("mode:i2v mode:image").diagnostics.map((entry) => [entry.severity, entry.start, entry.end]), [["warning", 9, 19]], "a contradiction is said");
  assert.deepEqual(parse("mode:i2v mode:i2v,image").diagnostics, [], "overlapping values are not a contradiction");
  const unmatched = parse("12:30 http-ish");
  assert.deepEqual(shape(unmatched.terms).map((term) => term.key), ["word", "word"], "a colon after digits is a word");
});

test("the limits: 500 characters, 16 terms, a 40-character tag, a 32-seed list", () => {
  assert.equal(errors(parse("x".repeat(501)))[0].start, 500);
  assert.match(errors(parse(Array.from({ length: 17 }, (_, index) => `w${index}`).join(" ")))[0].message, /at most 16 terms/);
  assert.equal(parse(Array.from({ length: 16 }, (_, index) => `w${index}`).join(" ")).terms.length, 16);
  assert.match(errors(parse(`tag:${"a".repeat(41)}`))[0].message, /at most 40/);
  assert.equal(errors(parse(`tag:${"a".repeat(40)}`)).length, 0);
  assert.match(errors(parse(`seed:${Array.from({ length: 33 }, (_, index) => index).join(",")}`))[0].message, /at most 32/);
});

test("parse(format(x)) is x, and the canonical form does not depend on the order typed", () => {
  const texts = [
    'seam "concrete seam" mode:t2v,i2v -status:failed',
    'tag:"two words" -tag:keeper is:starred,video seed:9..12,4 after:3d',
    "-is:window pkg:=ltx25-lab-prism-a2v sort:old on:2026-09-27,2026-09-26",
    "--odd word -12:30",
  ];
  for (const text of texts) {
    const first = parse(text);
    assert.deepEqual(errors(first), [], text);
    const again = parse(formatLabTakeQuery(first.terms));
    const sorted = (terms) => shape(terms).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    assert.deepEqual(sorted(again.terms), sorted(first.terms), `round trip: ${text}`);
    assert.equal(again.canonical, first.canonical);
  }
  assert.equal(parse("mode:t2v,i2v seam -status:failed").canonical, parse("-status:failed seam mode:i2v,t2v").canonical);
  assert.equal(parse("mode:i2v mode:i2v").canonical, "mode:i2v", "a repeated qualifier is said once");
  assert.equal(parse("mode:i2v seam").canonical, "mode:i2v seam");
  assert.notEqual(parse("seam fog").canonical, parse("fog seam").canonical, "words keep their order");
});

test("facet groups and the row matcher agree with the terms", () => {
  const row = { mode: "i2v", packageId: "ltx25-lab-prism-a2v", status: "failed", starred: true, tags: ["Keeper"], noted: false, relation: "variant-of", parentRunId: "p", createdAt: "2026-09-27T12:00:00.000Z" };
  const matches = (text) => parse(text).terms.every((term) => labTakeTermMatches(row, term));
  assert.equal(matches("mode:i2v pkg:prism status:active,failed is:starred tag:keeper is:variant on:2026-09-27"), true);
  assert.equal(matches("-mode:i2v"), false);
  assert.equal(matches("pkg:=ltx25-lab-prism"), false, "=id is exact");
  assert.equal(matches("status:done"), true);
  assert.equal(matches("has:note"), false);
  assert.equal(matches("-has:note is:starred,original"), true);
  assert.equal(matches("seam"), true, "a word is the database's, never the row matcher's");
  assert.deepEqual(["mode:x", "pkg:x", "status:done", "is:starred", "is:failed", "is:variant", "has:note", "has:tags", "tag:x", "on:today", "is:video", "is:starred,video", "seed:1", "seam"]
    .map((text) => labTakeFacetGroup(parse(text.replace(":x", ":i2v")).terms[0])),
  ["mode", "package", "status", "starred", "status", "relation", "noted", "tags", "tags", "days", null, null, null, null]);
});

test("a facet click edits the text: toggle into the key's comma list, solo it, or exclude it", () => {
  assert.equal(labTakeToggleValue("seam", UTC, "mode", "i2v"), "seam mode:i2v");
  assert.equal(labTakeToggleValue("seam mode:i2v", UTC, "mode", "t2v"), "seam mode:i2v,t2v");
  assert.equal(labTakeToggleValue("seam mode:i2v,t2v", UTC, "mode", "i2v"), "seam mode:t2v");
  assert.equal(labTakeToggleValue("mode:i2v seam", UTC, "mode", "i2v"), "seam");
  assert.equal(labTakeToggleValue("mode:i2v,t2v seam", UTC, "mode", "image", "only"), "seam mode:image");
  assert.equal(labTakeToggleValue("seam", UTC, "status", "failed", "exclude"), "seam -status:failed");
  assert.equal(labTakeToggleValue("seam -status:failed", UTC, "status", "failed", "exclude"), "seam");
  assert.equal(labTakeToggleValue("  keep   my  spacing mode:i2v", UTC, "tag", "fog"), "keep   my  spacing mode:i2v tag:fog".replace(/^/, ""), "only the edited term moves");
  /* is: holds flags of different facets: a comma is OR, so a flag joins only its own group's term. */
  assert.equal(labTakeToggleValue("is:video", UTC, "is", "starred", "toggle", ["starred"]), "is:video is:starred");
  assert.equal(labTakeToggleValue("is:video is:variant", UTC, "is", "reproduction", "toggle", ["original", "variant", "reproduction"]), "is:video is:variant,reproduction", "appended to its own group, as typed");
  assert.equal(labTakeToggleValue("is:video is:variant,reproduction", UTC, "is", "original", "only", ["original", "variant", "reproduction"]), "is:video is:original");
  assert.equal(labTakeToggleSet("seam", UTC, "pkg", ["=b", "=a"]), "seam pkg:=a,=b");
  assert.equal(labTakeToggleSet("seam pkg:=b,=a", UTC, "pkg", ["=a", "=b"]), "seam", "the same set again removes it");
});

test("the autocomplete offers keys with their help, values with their counts, and recent searches", () => {
  const facets = { mode: [{ value: "i2v", count: 812 }, { value: "image", count: 410 }], tags: [{ value: "keeper", count: 7 }] };
  const keys = suggestLabTakeQuery("st", 2, facets);
  assert.deepEqual(keys.map((entry) => entry.label), ["status:"]);
  assert.equal(keys[0].text, "status:");
  const values = suggestLabTakeQuery("seam mode:i", 11, facets);
  assert.deepEqual(values.map((entry) => [entry.label, entry.count]), [["image", 410], ["i2v", 812]]);
  assert.deepEqual([values[1].text, values[1].caret], ["seam mode:i2v ", 14]);
  assert.deepEqual(suggestLabTakeQuery("mode:i2v,", 9, facets).some((entry) => entry.label === "i2v"), false, "a value already in the list is not offered again");
  assert.deepEqual(suggestLabTakeQuery("", 0, facets, ["mode:t2v fog"])[0], { kind: "recent", label: "mode:t2v fog", detail: "recent search", text: "mode:t2v fog", caret: 12 });
  assert.deepEqual(suggestLabTakeQuery("-tag:ke", 7, facets).map((entry) => entry.text), ["-tag:keeper "]);
});

test("a bare word that names a seed, a tool or an engine is offered as that first (424242, i2v, klein)", () => {
  const facets = { mode: [{ value: "i2v", count: 4389 }], package: [{ value: "flux2-klein-base-4b-edit-two-reference", count: 2483 }] };
  const seed = suggestLabTakeQuery("424242", 6, facets);
  assert.deepEqual([seed[0].label, seed[0].text, seed[0].caret], ["seed:424242", "seed:424242 ", 12]);
  const spaced = suggestLabTakeQuery("flooded 70707", 13, facets);
  assert.deepEqual([spaced[0].label, spaced[0].text], ["seed:70707", "flooded seed:70707 "], "only the word at the caret is rewritten");
  const tool = suggestLabTakeQuery("i2v", 3, facets);
  assert.deepEqual([tool[0].label, tool[0].count], ["mode:i2v", 4389]);
  assert.equal(tool.some((entry) => entry.label === "pkg:i2v"), false, "a tool's name is the tool, not every engine that names it");
  const engine = suggestLabTakeQuery("klein", 5, facets);
  assert.equal(engine[0].label, "pkg:klein");
  assert.match(engine[0].detail, /^\d+ engines: /);
  assert.deepEqual(suggestLabTakeQuery("-424242", 7, facets)[0].text, "-seed:424242 ", "a negated word keeps its sign");
  assert.deepEqual(suggestLabTakeQuery("fog", 3, facets).map((entry) => entry.label), [], "a plain word is left alone");
});

test("the highlight cuts the prompt into plain and matched pieces, case-insensitively, never markup", () => {
  const terms = parse('seam "the concrete" -fog').terms;
  assert.deepEqual(labTakeHighlight("The seam down The Concrete, fog.", terms), [
    { text: "The ", hit: false }, { text: "seam", hit: true }, { text: " down ", hit: false }, { text: "The Concrete", hit: true }, { text: ", fog.", hit: false },
  ]);
  assert.deepEqual(labTakeHighlight("<b>seam</b>", parse("seam").terms), [{ text: "<b>", hit: false }, { text: "seam", hit: true }, { text: "</b>", hit: false }]);
  assert.deepEqual(labTakeHighlight("nothing here", terms), [{ text: "nothing here", hit: false }]);
  assert.equal(labTakeFirstHit("a b seam c", terms), 4);
});

test("a caption starts a few words before its first match, so the match is on its first line", () => {
  const terms = parse("seam").terms;
  const preview = `${"a long approach to the wall, ".repeat(4)}and then the seam down the concrete glows`;
  const caption = labTakeCaptionText(preview, terms);
  assert.equal(caption.cutStart, true);
  assert.ok(caption.text.indexOf("seam") <= 24, `the match is ${caption.text.indexOf("seam")} in: ${caption.text}`);
  assert.equal(preview[preview.length - caption.text.length - 1], " ", `it starts on a word: ${caption.text}`);
  assert.ok(caption.text.indexOf("seam") >= 8, "with some words before the match");
  assert.deepEqual(labTakeCaptionText("the seam glows", terms), { text: "the seam glows", cutStart: false }, "a match near the start leaves the text alone");
  assert.deepEqual(labTakeCaptionText(preview, []), { text: preview, cutStart: false }, "no words searched, no cut");
  const emoji = `${"😀".repeat(30)}seam`;
  const cut = labTakeCaptionText(emoji, terms);
  assert.ok(!/^[\uDC00-\uDFFF]/.test(cut.text), "never starts on half a surrogate pair");
  assert.ok(cut.text.endsWith("seam"));
});
