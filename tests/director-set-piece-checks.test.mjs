import { test } from "node:test";
import assert from "node:assert/strict";
import { IDENTITY, readerOutput } from "./song-reading-fixture.mjs";
import { lookAnswer } from "./director-planner-stub.mjs";

/**
 * THE SET PIECE'S SAID CHECKS, on their own (the set-piece design,
 * 2026-09-26): each is a report or a once-asked gate whose threshold is
 * unmeasured, so each is held here by the case that fires it and the case
 * beside it that does not.
 *
 *   PLACE-SCALE        a pitch with no vast place, or one scale only (gate once)
 *   SETPIECE-TEMPLATE  flat rings, or a figure from behind, in most set pieces
 *   SETPIECE-TURN      the song turns in a section with no set piece
 *   SETPIECE-MISSING   a quiet section long enough for one has none
 *   SETPIECE-KIND      one kind in more than a third of four or more
 *   SETPIECE-REPEAT    the same place and scale twice running
 */
const { buildSongReading } = await import("@/lib/projects/song-reading");
const { planningSongDigest } = await import("@/lib/projects/planning/sources");
const { parseLookV1 } = await import("@/lib/projects/planning/look-types");
const { lookSpectacleFindings, setPieceTemplateFindings } = await import("@/lib/projects/planning/spectacle-checks");
const { setPieceFindings } = await import("@/lib/projects/planning/stages/section-plan");
const notesTypes = await import("@/lib/projects/planning/song-notes-types");
const exemplar = await import("@/lib/projects/planning/prompts/exemplar");

const built = buildSongReading(readerOutput(), IDENTITY, "2026-09-24T01:00:00.000Z");
assert.equal(built.ok, true);
const song = planningSongDigest({ song: { ref: IDENTITY.ref, name: "Test Song", durationSeconds: 64.25, source: "upload", attachedAt: IDENTITY.attachedAt, reading: built.reading } });
const notes = notesTypes.parseSongNotesV1(exemplar.EXEMPLAR_SONG_NOTES).value;
const codeOf = (findings, code) => findings.filter((finding) => finding.code === code);

test("PLACE-SCALE: every pitch needs a vast place and two scales, asked once", () => {
  const look = parseLookV1(lookAnswer()).value;
  assert.deepEqual(codeOf(lookSpectacleFindings(look, { song, notes }), "PLACE-SCALE"), [], "the stub's pitches each have a vast place and two scales");
  const withScales = (scales) => ({ ...look, pitches: look.pitches.map((pitch, index) => (index === 2 ? { ...pitch, places: pitch.places.map((place, i) => ({ ...place, scale: scales[i] })) } : pitch)) });
  const oneScale = codeOf(lookSpectacleFindings(withScales(["vast", "vast", "vast"]), { song, notes }), "PLACE-SCALE");
  assert.deepEqual(oneScale.map((finding) => [finding.severity, finding.retake, finding.path]), [["gate", "once", "pitches[2].places"]]);
  assert.equal(codeOf(lookSpectacleFindings(withScales(["room", "close", "room"]), { song, notes }), "PLACE-SCALE").length, 1, "no vast place");
});

test("SETPIECE-TEMPLATE: flat rings, or a figure from behind, in most set pieces is said; in a few it is not", () => {
  const ring = "Flat rings of white light now spread across the wet floor from the base of the pump.";
  const other = "A column of orange light now bursts up out of the furnace mouth to the roof beams.";
  const behind = "A small figure seen from behind now stands at the edge of the glowing water.";
  const fields = (texts) => texts.map((text, index) => ({ path: `p${index}`, text }));
  assert.deepEqual(setPieceTemplateFindings(fields([ring, ring, other])).map((finding) => [finding.code, finding.severity, finding.match]), [["SETPIECE-TEMPLATE", "report", "rings in 2 of 3"]]);
  assert.deepEqual(setPieceTemplateFindings(fields([ring, other, other])), []);
  assert.deepEqual(setPieceTemplateFindings(fields([behind, behind, other])).map((finding) => finding.match), ["from behind in 2 of 3"]);
  assert.deepEqual(setPieceTemplateFindings(fields([behind, other, other])), []);
});

/** The fixture song's four sections (8, 8, 2 and 14 bars of 2 s; the first two are its top ranks) with the set pieces given. */
function plan(pieces) {
  const bars = [8, 8, 2, 14];
  let start = 0;
  return {
    version: 1,
    sections: bars.map((count, sectionIndex) => {
      const row = {
        sectionIndex, sceneNumber: sectionIndex + 1, name: `S${sectionIndex}`, startSeconds: start, bars: count, barSeconds: 2,
        slots: [{ bars: count / 2 }, { bars: count / 2 }], placeIds: ["hall", "yard"], facetIds: [], energyRole: "build", lane: "i2v",
        setPiece: pieces[sectionIndex] ? { name: `Piece ${sectionIndex}`, kind: "ignite", placeId: "hall", facetId: null, scale: "headline", idea: "A glow now fills the hall.", slot: 0, ...pieces[sectionIndex] } : null,
      };
      start += count * 2;
      return row;
    }),
  };
}
const places = [{ id: "hall", name: "The hall" }, { id: "yard", name: "The yard" }];

test("SETPIECE-TURN and SETPIECE-MISSING: a turn with no event, and a quiet section long enough for one, are said", () => {
  const turning = { ...notes, harmonicTurns: [{ where: "section 3, the last chorus", turn: "the lift to the relative major" }] };
  const bare = setPieceFindings(plan([{ kind: "ignite" }, { kind: "burst", placeId: "yard" }, null, null]), { song, notes: turning, places });
  assert.deepEqual(codeOf(bare, "SETPIECE-TURN").map((finding) => [finding.severity, finding.path]), [["report", "sections[3].setPiece"]]);
  assert.deepEqual(codeOf(bare, "SETPIECE-MISSING").map((finding) => finding.path), ["sections[3].setPiece"], "the 2-bar section is too short to be asked");
  const covered = setPieceFindings(plan([{ kind: "ignite" }, { kind: "burst", placeId: "yard" }, null, { kind: "rise", scale: "small" }]), { song, notes: turning, places });
  assert.deepEqual([...codeOf(covered, "SETPIECE-TURN"), ...codeOf(covered, "SETPIECE-MISSING")], []);
});

test("SETPIECE-KIND and SETPIECE-REPEAT: one kind in most of four set pieces, and the same place and scale twice running, are said", () => {
  const same = setPieceFindings(plan([{ kind: "ignite" }, { kind: "ignite", placeId: "yard" }, { kind: "burst" }, { kind: "rise", placeId: "yard", scale: "small" }]), { song, notes, places });
  assert.deepEqual(codeOf(same, "SETPIECE-KIND").map((finding) => [finding.severity, finding.match]), [["report", "ignite"]]);
  const varied = setPieceFindings(plan([{ kind: "ignite" }, { kind: "gather", placeId: "yard" }, { kind: "burst" }, { kind: "rise", placeId: "yard", scale: "small" }]), { song, notes, places });
  assert.deepEqual(codeOf(varied, "SETPIECE-KIND"), []);
  assert.deepEqual(codeOf(varied, "SETPIECE-REPEAT"), []);
  const repeated = setPieceFindings(plan([{ kind: "ignite" }, { kind: "gather" }, { kind: "burst", placeId: "yard" }, { kind: "rise", placeId: "yard", scale: "small" }]), { song, notes, places });
  assert.deepEqual(codeOf(repeated, "SETPIECE-REPEAT").map((finding) => [finding.severity, finding.path, finding.match]), [["report", "sections[1].setPiece", "hall"]]);
});
