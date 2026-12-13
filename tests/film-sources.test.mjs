import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { FILM_ARTIFACT_KINDS, FILM_SOURCE_REFS } from "@/lib/projects/planning/film-types";
import {
  filmPlanningApplies, filmWordsSource, filmClockSource, parseFilmWordsSource, parseFilmClockSource,
  filmWordsSourceSha256, filmClockSourceSha256, createFilmSourceSpan, parseFilmSourceSpan, filmSpanText,
  createFilmScenes, createFilmNotes, parseFilmNotes, filmNotesUnresolved,
} from "@/lib/projects/planning/film-sources";

const words = (treatment, brief = "") => parseFilmWordsSource({ version: 1, treatment, brief });
const span = (source, needle, from = 0, field = "treatment") => {
  const start = source[field].indexOf(needle, from);
  assert.notEqual(start, -1, `fixture text ${JSON.stringify(needle)} exists`);
  return createFilmSourceSpan(source, field, start, start + needle.length);
};
function scene(source, start = 0, end = source.treatment.length, lines = [], extra = {}) {
  return { source: createFilmSourceSpan(source, "treatment", start, end), heading: null, duration: null, dialogue: lines, ...extra };
}
const line = (speaker, spoken, characterId = null) => ({ speaker, spoken, characterId });

// These are synthetic quotations, not text inferred from a production treatment.
test("raw words and clock have independent exact digests; Film applicability preserves the existing branch", () => {
  const raw = "  # Room\r\nA: ‘Wait…’ 🛰️\r\n ";
  const project = { kind: "visual", song: null, treatment: raw, brief: "\n  brief  \n", fps: 25 };
  const source = filmWordsSource(project);
  assert.equal(source.treatment, raw);
  assert.equal(source.brief, project.brief);
  const sourceSha = filmWordsSourceSha256(source), clockSha = filmClockSourceSha256(filmClockSource(project));
  assert.equal(filmWordsSourceSha256(filmWordsSource({ ...project, fps: 30 })), sourceSha);
  assert.notEqual(filmClockSourceSha256(filmClockSource({ ...project, fps: 30 })), clockSha);
  assert.equal(filmClockSourceSha256(filmClockSource({ ...project, treatment: raw + " " })), clockSha);
  assert.equal(filmWordsSourceSha256(filmWordsSource({ ...project, targetDurationSeconds: 60 })), sourceSha);
  assert.notEqual(filmClockSourceSha256(filmClockSource({ ...project, targetDurationSeconds: 60 })), clockSha);
  assert.notEqual(filmClockSourceSha256(filmClockSource({ ...project, targetDurationSeconds: 60.25 })), filmClockSourceSha256(filmClockSource({ ...project, targetDurationSeconds: 60 })));
  assert.equal(filmClockSource({ ...project, targetDurationSeconds: 60.25 }).targetDurationSeconds, 60.25);
  assert.equal(filmClockSource(project).targetDurationSeconds, null);
  assert.equal(filmClockSourceSha256(filmClockSource({ ...project, targetDurationSeconds: null })), clockSha);
  for (const targetDurationSeconds of [0, 9.99, 601, NaN, Infinity, "60"]) assert.throws(() => parseFilmClockSource({ version: 1, fps: 25, targetDurationSeconds }), /target duration/);
  assert.notEqual(filmWordsSourceSha256(words(raw.trim(), project.brief)), sourceSha);
  assert.notEqual(filmWordsSourceSha256(words(raw.replaceAll("\r\n", "\n"), project.brief)), sourceSha);
  assert.notEqual(filmWordsSourceSha256(words("é")), filmWordsSourceSha256(words("e\u0301")));
  assert.equal(filmPlanningApplies(project), true);
  for (const legacy of [{}, { kind: "music-video" }, { kind: "visual", song: { name: "attached" } }]) {
    assert.equal(filmPlanningApplies(legacy), false);
    assert.equal(filmWordsSource(legacy), null);
  }
  assert.deepEqual(FILM_SOURCE_REFS, { words: "source.film-words:", clock: "source.film-clock:" });
  assert.ok(Object.values(FILM_ARTIFACT_KINDS).every((kind) => kind.startsWith("film.")), "accepted histories cannot collide with old music design kinds");
  assert.throws(() => parseFilmClockSource({ version: 1, fps: 24000 / 1001 }), /FPS/);
  assert.throws(() => parseFilmClockSource({ version: 1, fps: 0 }), /FPS/);
});

test("UTF-16 spans preserve UTF-8 bytes and reject forged hashes, wrong fields, empty spans and split/lone surrogates", () => {
  const source = words("A😀B\r\n日本語", "other");
  const chosen = createFilmSourceSpan(source, "treatment", 1, 3);
  assert.equal(filmSpanText(source, chosen), "😀");
  assert.equal(chosen.textSha256, createHash("sha256").update("😀", "utf8").digest("hex"));
  assert.equal(chosen.sourceSha256, createHash("sha256").update(source.treatment, "utf8").digest("hex"));
  assert.throws(() => createFilmSourceSpan(source, "treatment", 1, 2), /surrogate/);
  assert.throws(() => createFilmSourceSpan(source, "treatment", 2, 3), /surrogate/);
  assert.throws(() => createFilmSourceSpan(source, "treatment", 1, 1), /contain source/);
  assert.throws(() => createFilmSourceSpan(source, "treatment", -1, 3), /range/);
  assert.throws(() => parseFilmSourceSpan({ ...chosen, sourceSha256: "a".repeat(64) }, source), /source bytes/);
  assert.throws(() => parseFilmSourceSpan({ ...chosen, textSha256: "b".repeat(64) }, source), /source bytes/);
  assert.throws(() => parseFilmSourceSpan({ ...chosen, field: "brief" }, source), /source bytes/);
  assert.throws(() => parseFilmSourceSpan(chosen, words(source.treatment + "!", source.brief)), /source bytes/);
  assert.throws(() => words("\ud800"), /unpaired/);
  assert.throws(() => words("\udc00"), /unpaired/);
});

test("scene/line IDs survive moving unchanged distinct scenes, and identical repeated turns keep separate IDs", () => {
  const a = "# One\nA: Wait.\nA: Wait.\n", b = "# Two\nB: Go.\n";
  const source = words(a + b), moved = words(b + a);
  const first = span(source, "Wait."), second = span(source, "Wait.", first.end);
  const aInput = scene(source, 0, a.length, [line(span(source, "A:"), first), line(span(source, "A:", first.end), second)]);
  const initial = createFilmScenes(source, [aInput, scene(source, a.length)]);
  const movedFirst = span(moved, "Wait."), movedSecond = span(moved, "Wait.", movedFirst.end);
  const reordered = createFilmScenes(moved, [scene(moved, 0, b.length), scene(moved, b.length, moved.treatment.length,
    [line(span(moved, "A:"), movedFirst), line(span(moved, "A:", movedFirst.end), movedSecond)])]);
  assert.equal(initial[0].id, reordered[1].id);
  assert.equal(initial[1].id, reordered[0].id);
  assert.equal(initial[0].dialogue[0].id, reordered[1].dialogue[0].id);
  assert.equal(initial[0].dialogue[1].id, reordered[1].dialogue[1].id);
  assert.notEqual(initial[0].dialogue[0].id, initial[0].dialogue[1].id);
  const repeated = words(a + a);
  const duplicates = createFilmScenes(repeated, [scene(repeated, 0, a.length), scene(repeated, a.length)]);
  assert.notEqual(duplicates[0].id, duplicates[1].id);
  assert.ok(duplicates[0].id.endsWith("-1") && duplicates[1].id.endsWith("-2"));
});

test("historical notes verify exact dialogue after live source changes and reject rewritten text/identity", () => {
  const source = words("# Room\r\nANNA:  ‘Wait…’\r\n  Please. 🛰️\r\n");
  const spoken = span(source, "  ‘Wait…’\r\n  Please. 🛰️");
  const input = scene(source, 0, source.treatment.length, [line(span(source, "ANNA:"), spoken)], { heading: span(source, "# Room") });
  const notes = createFilmNotes(source, [input]);
  const restored = parseFilmNotes(JSON.parse(JSON.stringify(notes)));
  assert.equal(restored.scenes[0].dialogue[0].text, "  ‘Wait…’\r\n  Please. 🛰️");
  assert.equal(restored.scenes[0].dialogue[0].characterId, null);
  assert.equal(restored.scenes[0].dialogue[0].speakerText, "ANNA:");
  assert.notEqual(filmWordsSourceSha256(words("new live text")), restored.sourceSha256);
  assert.deepEqual(parseFilmNotes(restored), restored);
  for (const field of ["text", "speakerText", "id", "sceneId"]) {
    const changed = structuredClone(notes); changed.scenes[0].dialogue[0][field] += " ";
    assert.throws(() => parseFilmNotes(changed), /dialogue identity or exact text/);
  }
  const changed = structuredClone(notes); changed.source.treatment += "!";
  assert.throws(() => parseFilmNotes(changed), /source SHA/);
  assert.throws(() => { notes.scenes[0].dialogue[0].text = "changed"; }, TypeError);
});

test("scene/dialogue containment and source order are enforced independently of quoted text", () => {
  const source = words("# One\nA: First.\n# Two\nB: Second.\n");
  const cut = source.treatment.indexOf("# Two");
  const first = span(source, "First."), second = span(source, "Second.");
  assert.throws(() => createFilmScenes(source, [scene(source, 0, cut, [line(null, second)])]), /outside/);
  assert.throws(() => createFilmScenes(source, [scene(source, 0, cut), scene(source, cut - 1)]), /overlap/);
  assert.throws(() => createFilmScenes(source, [scene(source, 0, source.treatment.length, [line(null, second), line(null, first)])]), /backwards/);
  assert.throws(() => createFilmScenes(source, [scene(source, 0, source.treatment.length, [line(second, first)])]), /precede/);
  assert.throws(() => createFilmScenes(source, [scene(source, 0, cut, [], { heading: span(source, "# Two") })]), /outside/);
});

test("missing durations/speakers and ambiguous source remain explicit unresolved findings without invented defaults", () => {
  const source = words("# Room\nWait.\nMaybe tomorrow.\n");
  const pending = { code: "dialogue-unclassified", reason: "This sentence might be spoken or an action note.", spans: [span(source, "Maybe tomorrow.")] };
  const notes = createFilmNotes(source, [scene(source, 0, source.treatment.length, [line(null, span(source, "Wait."), "proposed-person")])], [pending]);
  const findings = filmNotesUnresolved(notes);
  assert.deepEqual(findings.map((finding) => finding.code).sort(), ["dialogue-unclassified", "duration-unresolved", "scene-heading-unresolved", "speaker-unresolved"].sort());
  assert.equal(notes.scenes[0].duration, null);
  assert.equal(notes.ambiguities[0].status, "unresolved");
  assert.equal(notes.scenes[0].dialogue[0].speakerText, null, "a proposed character does not become an invented source cue");
  assert.equal(filmNotesUnresolved(createFilmNotes(words(""), []))[0].code, "no-scenes");
  assert.throws(() => createFilmNotes(source, [], [pending, pending]), /repeat/);
  const claimed = structuredClone(notes); claimed.ambiguities[0].status = "resolved";
  assert.throws(() => parseFilmNotes(claimed), /status/);
});

test("duration annotations cite an exact positive decimal inside the scene and keep clock conversion separate", () => {
  const source = words("# Room — 01.2500 seconds\nA: Wait.\n");
  const duration = { value: span(source, "01.2500"), context: span(source, "01.2500 seconds"), unit: "seconds" };
  const notes = createFilmNotes(source, [scene(source, 0, source.treatment.length, [], { heading: span(source, "# Room"), duration })]);
  assert.equal(filmSpanText(notes.source, notes.scenes[0].duration.value), "01.2500");
  assert.equal(filmNotesUnresolved(notes).length, 0);
  assert.equal(Object.hasOwn(notes, "fps"), false);
  for (const value of ["0", "1-2", "1e2"]) {
    const invalid = words(`# Scene ${value} seconds`);
    const declaration = { value: span(invalid, value), context: span(invalid, `${value} seconds`), unit: "seconds" };
    assert.throws(() => createFilmNotes(invalid, [scene(invalid, 0, invalid.treatment.length, [], { duration: declaration })]), /positive decimal/);
  }
});


test("source contracts reject sparse scene, dialogue and ambiguity arrays", () => {
  const source = words("# Room\nA: Wait.\n");
  const sparse = new Array(1);
  assert.throws(() => createFilmNotes(source, sparse), /missing array entry/);
  assert.throws(() => createFilmNotes(source, [scene(source, 0, source.treatment.length, sparse)]), /missing array entry/);
  assert.throws(() => createFilmNotes(source, [], sparse), /missing array entry/);
});

test("duration units and ranges cannot be laundered by a narrowed model citation", () => {
  for (const [text, value, context] of [
    ["# Scene — 4 minutes", "4", "4 minutes"],
    ["# Scene — 20–25 seconds", "25", "25 seconds"],
    ["# Scene — 20 to 25 seconds", "25", "25 seconds"],
    ["# Scene — 20 seconds to 25 seconds", "20", "20 seconds"],
    ["# Scene — 20 or 25 seconds", "25", "25 seconds"],
    ["# Scene — about 25 seconds", "25", "25 seconds"],
    ["# Scene — 125 seconds", "25", "25 seconds"],
    ["# Scene — -4 seconds", "4", "4 seconds"],
    ["# Scene — 25 seconds", "25", "25"],
  ]) {
    const source = words(text), declaration = { value: span(source, value), context: span(source, context), unit: "seconds" };
    assert.throws(() => createFilmNotes(source, [scene(source, 0, text.length, [], { duration: declaration })]), /seconds unit|range or approximation|whole decimal/, text);
  }
  for (const unit of ["second", "seconds", "sec", "secs", "s"]) {
    const source = words(`# Scene — 25 ${unit}.`);
    const declaration = { value: span(source, "25"), context: span(source, `25 ${unit}`), unit: "seconds" };
    assert.equal(createFilmNotes(source, [scene(source, 0, source.treatment.length, [], { duration: declaration })]).scenes[0].duration.unit, "seconds");
  }
});
