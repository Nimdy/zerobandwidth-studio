import test from "node:test";
import assert from "node:assert/strict";
import { filmNotesPages, parseFilmNotesPage, mergeFilmNotesPages, parseFilmNotesReading, FILM_NOTES_PAGE_CHARS } from "../lib/projects/planning/film-notes.ts";
import { filmNotesMessages } from "../lib/projects/planning/prompts/film-notes.ts";
import { createFilmNotes, createFilmSourceSpan, filmSpanText } from "../lib/projects/planning/film-sources.ts";
import { filmLookSceneError } from "../lib/projects/planning/film-look.ts";
import { filmLookFixture } from "./film-design-fixture.mjs";

const source = (treatment = "", brief = "") => ({ version: 1, treatment, brief });
const ref = (text, occurrence = 0) => ({ text, occurrence });
function answer(page, changes = {}) {
  return { version: 1, pageId: page.pageId, headings: [], dialogue: [], durations: [], ambiguities: [], ...changes };
}
function readEmpty(raw, pageChars = FILM_NOTES_PAGE_CHARS) {
  const pages = filmNotesPages(raw, pageChars);
  return mergeFilmNotesPages(pages.map((page) => parseFilmNotesPage(answer(page), page, raw)), raw, pageChars);
}
function spans(reading) {
  return reading.notes.ambiguities.flatMap((entry) => entry.spans.map((span) => filmSpanText(reading.notes.source, span)));
}

function narrativeAnswer(page, changes = {}) {
  return { version: 3, pageId: page.pageId, headings: [], narratives: [], dialogue: [], durations: [], ambiguities: [], ...changes };
}

test('a model-classified unheaded narrative keeps its exact source without inventing a heading', () => {
  const raw = source('', 'Zero and Bandwidth enter the corridor. They open the door and enter the chamber.');
  const page = filmNotesPages(raw)[0];
  const reading = mergeFilmNotesPages([parseFilmNotesPage(narrativeAnswer(page, { narratives: ['L1'] }), page, raw)], raw);
  assert.equal(reading.notes.scenes.length, 1);
  assert.equal(reading.notes.scenes[0].heading, null);
  assert.equal(filmSpanText(raw, reading.notes.scenes[0].source), raw.brief);
  assert.equal(reading.notes.scenes[0].duration, null);
  assert.deepEqual(reading.notes.scenes[0].dialogue, []);
  assert.deepEqual(reading.notes.source, raw);
  assert.deepEqual(reading.notes.ambiguities, []);
  assert.deepEqual(parseFilmNotesReading(JSON.parse(JSON.stringify(reading))), reading);
  const look = filmLookFixture(reading.notes.scenes[0].id);
  assert.equal(filmLookSceneError(look, reading), null, 'a missing literal heading does not refuse an accepted source unit');
  assert.match(filmLookSceneError(look, { ...reading, notes: { ...reading.notes, scenes: [] } }), /no resolved source scenes/);
});

test('unclassified titles and constraints are not automatically promoted to story scenes', () => {
  const raw = source('', 'PRODUCTION REVIEW\r\nUse 24 fps. Scene 1 needs approval.');
  const page = filmNotesPages(raw)[0];
  const reading = mergeFilmNotesPages([parseFilmNotesPage(narrativeAnswer(page), page, raw)], raw);
  assert.equal(reading.notes.scenes.length, 0);
  assert.ok(spans(reading).includes(raw.brief));
  assert.ok(reading.notes.ambiguities.some(row => row.code === 'unassigned-source'));
});

test('narrative ranges retain dialogue, repeated identities and every cited source character', () => {
  const raw = source('He enters the room.\r\nZERO:  Wait.\r\nZERO:  Wait.');
  const page = filmNotesPages(raw)[0];
  const reading = mergeFilmNotesPages([parseFilmNotesPage(narrativeAnswer(page, {
    narratives: [{ from: 'L1', through: 'L3' }],
    dialogue: [{ speaker: 'L2:prefix', spoken: 'L2:after' }, { speaker: 'L3:prefix', spoken: 'L3:after' }],
  }), page, raw)], raw);
  assert.equal(filmSpanText(raw, reading.notes.scenes[0].source), raw.treatment);
  assert.deepEqual(reading.notes.scenes[0].dialogue.map(line => line.text), ['  Wait.', '  Wait.']);
  assert.notEqual(reading.notes.scenes[0].dialogue[0].id, reading.notes.scenes[0].dialogue[1].id);
  assert.ok(reading.notes.scenes[0].dialogue.every(line => line.characterId === null));
});

test('new narrative annotations cannot overlap, use a foreign citation or promote a partial logical line', () => {
  const raw = source('He enters.\r\nShe follows.');
  const page = filmNotesPages(raw)[0];
  for (const narratives of [['L1', 'L1'], [{ from: 'L1', through: 'L2' }, 'L2'], ['foreign'], [{ from: 'L2', through: 'L1' }]]) {
    assert.throws(() => parseFilmNotesPage(narrativeAnswer(page, { narratives }), page, raw));
  }
  const long = source('A story line that crosses the source page boundary.');
  const fragment = filmNotesPages(long, 12)[0];
  assert.throws(() => parseFilmNotesPage(narrativeAnswer(fragment, { narratives: ['L1'] }), fragment, long), /complete|logical|narrative/i);
  const quoted = source('He says "Go." before entering.');
  const quotePage = filmNotesPages(quoted)[0];
  assert.throws(() => parseFilmNotesPage(narrativeAnswer(quotePage, { narratives: ['L1:quote1'] }), quotePage, quoted), /line|narrative/i);
});

test('narrative classification preserves source gaps and cannot bypass complete reading coverage', () => {
  const raw = source('Production constraints.\nHe enters the corridor.\n');
  const page = filmNotesPages(raw)[0];
  const reading = mergeFilmNotesPages([parseFilmNotesPage(narrativeAnswer(page, { narratives: ['L2'] }), page, raw)], raw);
  assert.equal(reading.notes.scenes.length, 1);
  assert.equal(filmSpanText(raw, reading.notes.scenes[0].source), 'He enters the corridor.');
  assert.ok(spans(reading).some(text => text.includes('Production constraints.')));
  const missing = structuredClone(reading); missing.notes.ambiguities = [];
  assert.throws(() => parseFilmNotesReading(missing), /source text/);
  const noPage = structuredClone(reading); noPage.coverage.pages = [];
  assert.throws(() => parseFilmNotesReading(noPage), /coverage/);
});

test('legacy headed readers retain their exact output and headed regions keep declared ownership', () => {
  const raw = source('SCENE\nHe enters the room.');
  const page = filmNotesPages(raw)[0];
  const old = mergeFilmNotesPages([parseFilmNotesPage(answer(page, { headings: [ref('SCENE')] }), page, raw)], raw);
  const current = mergeFilmNotesPages([parseFilmNotesPage(narrativeAnswer(page, { headings: ['L1'] }), page, raw)], raw);
  assert.deepEqual(current, old);
  const competing = mergeFilmNotesPages([parseFilmNotesPage(narrativeAnswer(page, { headings: ['L1'], narratives: ['L2'] }), page, raw)], raw);
  assert.equal(competing.notes.scenes.length, 1);
  assert.equal(filmSpanText(raw, competing.notes.scenes[0].source), raw.treatment);
  assert.ok(competing.notes.ambiguities.some(row => row.code === 'scene-boundary-unresolved'));
});

test("pages round-trip both raw fields across small UTF-16 and CRLF boundaries", () => {
  const raw = source("A😀B\r\nC\rD\n" + "𐐷".repeat(11), " Brief\r\n😀 end ");
  for (let size = 2; size < 17; size++) {
    const pages = filmNotesPages(raw, size);
    for (const field of ["treatment", "brief"]) {
      assert.equal(pages.filter((page) => page.field === field).map((page) => page.text).join(""), raw[field]);
    }
    for (const page of pages) {
      assert.ok(page.text.length <= size);
      assert.equal(page.text, raw[page.field].slice(page.start, page.end));
      assert.ok(!/^[\uDC00-\uDFFF]/.test(page.text));
      assert.ok(!/[\uD800-\uDBFF]$/.test(page.text));
      assert.ok(!(raw[page.field][page.end - 1] === "\r" && raw[page.field][page.end] === "\n"));
    }
  }
  assert.throws(() => filmNotesPages(raw, 1));
  assert.throws(() => filmNotesPages(raw, 2.5));
  assert.throws(() => filmNotesPages(source("\ud800")));
});

test("pages prefer logical lines and empty source still has one complete reading", () => {
  const pages = filmNotesPages(source("ONE\r\nTWO\r\nTHREE"), 8);
  assert.deepEqual(pages.map((page) => page.text), ["ONE\r\n", "TWO\r\n", "THREE"]);
  assert.ok(pages.every((page) => !page.continuedBefore && !page.continuedAfter));
  const empty = readEmpty(source());
  assert.equal(empty.coverage.pages.length, 1);
  assert.equal(empty.coverage.pages[0].text, "");
  assert.equal(empty.notes.scenes.length, 0);
  assert.equal(empty.notes.ambiguities.length, 0);
  assert.deepEqual(parseFilmNotesReading(JSON.parse(JSON.stringify(empty))), empty);
});

test("exact repeated quotes select separate source positions and scene dialogue, never a character binding", () => {
  const raw = source("INT. ROOM\r\nZERO: Go.\r\nZERO: Go.\r\n");
  const page = filmNotesPages(raw)[0];
  const part = parseFilmNotesPage(answer(page, { headings: [ref("INT. ROOM")], dialogue: [
    { speaker: ref("ZERO", 0), spoken: ref("Go.", 0) },
    { speaker: ref("ZERO", 1), spoken: ref("Go.", 1) },
  ] }), page, raw);
  const reading = mergeFilmNotesPages([part], raw);
  const lines = reading.notes.scenes[0].dialogue;
  assert.deepEqual(lines.map((line) => line.text), ["Go.", "Go."]);
  assert.deepEqual(lines.map((line) => line.speakerText), ["ZERO", "ZERO"]);
  assert.ok(lines[0].spoken.start < lines[1].spoken.start);
  assert.notEqual(lines[0].id, lines[1].id);
  assert.ok(lines.every((line) => line.characterId === null));
  assert.deepEqual(reading.notes.source, raw);
  assert.ok(Object.isFrozen(reading.notes.source));
  assert.deepEqual(parseFilmNotesReading(JSON.parse(JSON.stringify(reading))), reading);
});

test("page answers cannot substitute text, source, page identity, quote occurrences or binding fields", () => {
  const raw = source("SCENE\nA: exact!");
  const page = filmNotesPages(raw)[0];
  const valid = answer(page, { headings: [ref("SCENE")] });
  assert.throws(() => parseFilmNotesPage({ ...valid, pageId: "another" }, page, raw));
  assert.throws(() => parseFilmNotesPage(answer(page, { headings: [ref("Exact!")] }), page, raw));
  assert.throws(() => parseFilmNotesPage(answer(page, { headings: [ref("SCENE", 1)] }), page, raw));
  assert.throws(() => parseFilmNotesPage(answer(page, { headings: [ref("SCENE", -1)] }), page, raw));
  assert.throws(() => parseFilmNotesPage(answer(page, { headings: [ref("SCENE", 0.5)] }), page, raw));
  assert.throws(() => parseFilmNotesPage(valid, page, source(raw.treatment + "changed")));
  assert.throws(() => parseFilmNotesPage({ ...valid, original: raw.treatment }, page, raw));
  assert.throws(() => parseFilmNotesPage(answer(page, { dialogue: [{ speaker: ref("A"), spoken: ref("exact!"), characterId: "guessed" }] }), page, raw));
  assert.throws(() => parseFilmNotesPage(answer(page, { dialogue: [{ speaker: ref("exact!"), spoken: ref("A") }] }), page, raw));
  assert.throws(() => parseFilmNotesPage(answer(page, { headings: [ref("SCENE"), ref("SCENE")] }), page, raw));
  assert.throws(() => parseFilmNotesPage(answer(page, { headings: new Array(1) }), page, raw));
});

test("merge requires every exact expected page once, independent of response order", () => {
  const raw = source("SCENE A\none\nSCENE B\ntwo\n", "BRIEF SCENE\nthree\n");
  const pages = filmNotesPages(raw, 12);
  const parts = pages.map((page) => parseFilmNotesPage(answer(page, {
    headings: ["SCENE A", "SCENE B", "BRIEF SCENE"].filter((text) => page.text.includes(text)).map((text) => ref(text)),
  }), page, raw));
  const reading = mergeFilmNotesPages([...parts].reverse(), raw, 12);
  assert.deepEqual(reading.coverage.pages, pages);
  assert.deepEqual(reading.notes.scenes.map((scene) => filmSpanText(raw, scene.heading)), ["SCENE A", "SCENE B", "BRIEF SCENE"]);
  assert.deepEqual(reading.notes.scenes.map((scene) => filmSpanText(raw, scene.source)), ["SCENE A\none\n", "SCENE B\ntwo\n", "BRIEF SCENE\nthree\n"]);
  assert.throws(() => mergeFilmNotesPages(parts.slice(1), raw, 12));
  assert.throws(() => mergeFilmNotesPages([...parts, parts[0]], raw, 12));
  assert.throws(() => mergeFilmNotesPages(parts, raw, 20));
  const changed = structuredClone(parts); changed[0].page.text += "rewritten";
  assert.throws(() => mergeFilmNotesPages(changed, raw, 12));
  assert.throws(() => mergeFilmNotesPages(new Array(pages.length), raw, 12));
});

test("preamble, an unheaded field and unassigned annotations remain explicit", () => {
  const raw = source("A: Wait.\n12 seconds\nSCENE\nB: Here.\n", "No scene heading here.");
  const pages = filmNotesPages(raw);
  const first = parseFilmNotesPage(answer(pages[0], { headings: [ref("SCENE")],
    dialogue: [{ speaker: ref("A"), spoken: ref("Wait.") }, { speaker: ref("B"), spoken: ref("Here.") }],
    durations: [{ value: ref("12"), context: ref("12 seconds") }],
  }), pages[0], raw);
  const reading = mergeFilmNotesPages([first, parseFilmNotesPage(answer(pages[1]), pages[1], raw)], raw);
  assert.equal(reading.notes.scenes.length, 1);
  assert.deepEqual(reading.notes.scenes[0].dialogue.map((line) => line.text), ["Here."]);
  assert.equal(reading.notes.scenes[0].duration, null);
  assert.ok(spans(reading).includes("A: Wait.\n12 seconds\n"));
  assert.ok(spans(reading).includes(raw.brief));
  assert.ok(reading.notes.ambiguities.some((entry) => entry.code === "dialogue-unclassified" && entry.spans.some((span) => filmSpanText(raw, span) === "Wait.")));
  assert.ok(reading.notes.ambiguities.some((entry) => entry.code === "duration-interpretation-unresolved"));
});

test("long logical lines are retained as continuation ambiguity and fragments are not assigned intact", () => {
  const raw = source("SCENE\nA: 12345678901234567890\nNEXT\nOK\n");
  const pages = filmNotesPages(raw, 10);
  const parts = pages.map((page) => parseFilmNotesPage(answer(page, {
    headings: ["SCENE", "NEXT"].filter((text) => page.text.includes(text)).map((text) => ref(text)),
    dialogue: page.continuedBefore || page.continuedAfter ? [{ speaker: null, spoken: ref(page.text) }] : [],
  }), page, raw));
  const reading = mergeFilmNotesPages(parts, raw, 10);
  assert.equal(reading.notes.scenes.length, 2);
  assert.ok(reading.notes.scenes.every((scene) => scene.dialogue.length === 0));
  const continuation = reading.notes.ambiguities.filter((entry) => entry.code === "scene-boundary-unresolved");
  assert.equal(continuation.length, 1);
  assert.equal(filmSpanText(raw, continuation[0].spans[0]), "A: 12345678901234567890\n");
  assert.ok(reading.notes.ambiguities.some((entry) => entry.code === "dialogue-unclassified"));
  assert.equal(reading.coverage.pages.map((page) => page.text).join(""), raw.treatment);
});

test("one exact seconds declaration is retained, multiple declarations remain unresolved", () => {
  const raw = source("FIRST\n12.50 seconds\nSECOND\n8 seconds\n9 seconds\n");
  const page = filmNotesPages(raw)[0];
  const reading = mergeFilmNotesPages([parseFilmNotesPage(answer(page, {
    headings: [ref("FIRST"), ref("SECOND")],
    durations: [{ value: ref("12.50"), context: ref("12.50 seconds") }, { value: ref("8"), context: ref("8 seconds") }, { value: ref("9"), context: ref("9 seconds") }],
  }), page, raw)], raw);
  assert.equal(filmSpanText(raw, reading.notes.scenes[0].duration.value), "12.50");
  assert.equal(reading.notes.scenes[1].duration, null);
  assert.equal(reading.notes.ambiguities.filter((entry) => entry.code === "duration-interpretation-unresolved").length, 2);
  assert.throws(() => parseFilmNotesPage(answer(page, { durations: [{ value: ref("8"), context: ref("9 seconds") }] }), page, raw));
  const zero = source("SCENE\n0 seconds\n"); const zeroPage = filmNotesPages(zero)[0];
  assert.throws(() => parseFilmNotesPage(answer(zeroPage, { durations: [{ value: ref("0"), context: ref("0 seconds") }] }), zeroPage, zero));
});

test("explicit uncertainty cites exact bytes and remains distinct from a proposed scene", () => {
  const raw = source("A room, perhaps later.");
  const page = filmNotesPages(raw)[0];
  const reading = mergeFilmNotesPages([parseFilmNotesPage(answer(page, { ambiguities: [{
    code: "scene-boundary-unresolved", reason: "No explicit boundary.", spans: [ref("perhaps later")],
  }] }), page, raw)], raw);
  assert.equal(reading.notes.scenes.length, 0);
  assert.ok(spans(reading).includes("perhaps later"));
  assert.ok(spans(reading).includes(raw.treatment));
  assert.throws(() => parseFilmNotesPage(answer(page, { ambiguities: [{ code: "invented", reason: "reason", spans: [ref("room")] }] }), page, raw));
});

test("reading validation recomputes coverage, source partition and no-character-binding contract", () => {
  const raw = source("preamble\nSCENE\nA: words\n");
  const page = filmNotesPages(raw)[0];
  const reading = mergeFilmNotesPages([parseFilmNotesPage(answer(page, { headings: [ref("SCENE")], dialogue: [{ speaker: ref("A"), spoken: ref("words") }] }), page, raw)], raw);
  const missingPage = structuredClone(reading); missingPage.coverage.pages = [];
  assert.throws(() => parseFilmNotesReading(missingPage));
  const changedSize = structuredClone(reading); changedSize.coverage.pageChars = 5;
  assert.throws(() => parseFilmNotesReading(changedSize));
  const noPreamble = structuredClone(reading); noPreamble.notes.ambiguities = [];
  assert.throws(() => parseFilmNotesReading(noPreamble));
  const bound = { ...reading, notes: createFilmNotes(raw, [{
    source: reading.notes.scenes[0].source, heading: reading.notes.scenes[0].heading, duration: null,
    dialogue: [{ speaker: reading.notes.scenes[0].dialogue[0].speaker, spoken: reading.notes.scenes[0].dialogue[0].spoken, characterId: "assumed" }],
  }], reading.notes.ambiguities.map(({ code, reason, spans }) => ({ code, reason, spans }))) };
  assert.throws(() => parseFilmNotesReading(bound));
  const corrupt = structuredClone(reading); corrupt.notes.scenes[0].dialogue[0].text = "rewritten";
  assert.throws(() => parseFilmNotesReading(corrupt));
  const wrongPartition = { ...reading, notes: createFilmNotes(raw, [{
    source: createFilmSourceSpan(raw, "treatment", 0, raw.treatment.length), heading: reading.notes.scenes[0].heading, duration: null, dialogue: [],
  }], []) };
  assert.throws(() => parseFilmNotesReading(wrongPartition));
});

test("reading validation refuses a saved intact interpretation of a split logical line", () => {
  const raw = source("SCENE\nlong utterance that crosses pages\n");
  const reading = readEmpty(raw, 10);
  const noContinuation = structuredClone(reading);
  noContinuation.notes.ambiguities = noContinuation.notes.ambiguities.filter((entry) => entry.code !== "scene-boundary-unresolved");
  assert.throws(() => parseFilmNotesReading(noContinuation));
  const spoken = createFilmSourceSpan(raw, "treatment", 6, raw.treatment.length);
  const interpreted = { ...reading, notes: createFilmNotes(raw, [{
    source: createFilmSourceSpan(raw, "treatment", 0, raw.treatment.length),
    heading: createFilmSourceSpan(raw, "treatment", 0, 5), duration: null, dialogue: [{ speaker: null, spoken, characterId: null }],
  }], reading.notes.ambiguities.map(({ code, reason, spans }) => ({ code, reason, spans }))) };
  assert.throws(() => parseFilmNotesReading(interpreted));
});

test("prompt exposes the exact page descriptor and can be answered without rewriting source", () => {
  const raw = source("SCENE\r\nA: \"😀\"\r\n");
  const page = filmNotesPages(raw)[0];
  const messages = filmNotesMessages(page, ["quote absent"]);
  assert.deepEqual(messages.map((message) => message.role), ["system", "user"]);
  const descriptorLine = messages[1].content.split("\n").find((line) => line.startsWith("SOURCE_PAGE_JSON: "));
  const shown = JSON.parse(descriptorLine.slice("SOURCE_PAGE_JSON: ".length));
  assert.deepEqual(shown, page);
  const part = parseFilmNotesPage(answer(shown, { headings: [ref("SCENE")], dialogue: [{ speaker: ref("A"), spoken: ref('"😀"') }] }), shown, raw);
  assert.equal(mergeFilmNotesPages([part], raw).notes.scenes[0].dialogue[0].text, '"😀"');
  assert.ok(messages[1].content.includes("quote absent"));
});

test("page citations cannot relabel minutes or a range endpoint as seconds", () => {
  for (const [text, value, context] of [["SCENE 1: 4 minutes", "4", "4 minutes"], ["SCENE 1: 20–25 seconds", "25", "25 seconds"]]) {
    const raw = source(text), page = filmNotesPages(raw)[0];
    assert.throws(() => parseFilmNotesPage(answer(page, { durations: [{ value: ref(value), context: ref(context) }] }), page, raw), /seconds unit|range or approximation/);
    const part = parseFilmNotesPage(answer(page, { ambiguities: [{ code: "duration-interpretation-unresolved", reason: "The source does not declare one exact seconds duration.", spans: [ref(text)] }] }), page, raw);
    const kept = mergeFilmNotesPages([part], raw);
    assert.equal(kept.notes.source.treatment, text);
    assert.ok(kept.notes.ambiguities.some((item) => item.code === "duration-interpretation-unresolved"));
  }
});
