/**
 * NOTHING UNATTENDED MAY WRITE THE REFERENCE-NAMING LINES.
 *
 * AGENTS.md carries this as one of its loudest rules, because it was paid for:
 * five arms of one five-shot scene, same package, same graph, same seeds, only
 * the instruction differing. Binding the prompt verbatim gave ONE bad shot in
 * five. Adding "Use Image 1 for subject 1's identity and characteristic
 * construction." gave TWO, reproducibly, in all four arms that carried it — the
 * wide lost a character every time and a close-up grew an object displaying
 * text every time. (MEASURED_REFERENCE §8k.)
 *
 * On 2026-09-21 `still-direction-bulk-server` was found calling the ARTIST'S
 * Draft composer on the server, for every shot in a project, and previewing and
 * ACCEPTING in the same call — so those lines were being bound into renders
 * that no artist had read, from a route with no UI at all
 * (`POST /api/projects/[id]/still-directions`) and from `experiment-server`,
 * which meant controlled experiments were carrying them too.
 *
 * The docstring on the composer said "Only the artist's Draft button calls
 * this." It had stopped being true and nothing checked. This is the check.
 *
 * The artist's button keeps the naming lines on purpose: the artist READS the
 * result in an editable field and must preview and accept before anything
 * renders. The difference this file defends is whether a human saw the words.
 *
 * 2026-11-23: the bulk route and the experiment lane are RETIRED (both answer
 * 410; their writers are deleted), because accepting a direction nobody read
 * is the defect whatever its words, so the source check on the bulk drafter
 * went with it. The unattended composer keeps its behavioural tests here as
 * the composition any future unattended lane must use, and the Director's
 * still binder, which binds without a person reading each still, is still
 * read at the source.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const {
  composeStillDirectionDraftInstruction,
  composeUnattendedStillInstruction,
} = await import("@/lib/projects/artist-still-direction");

/** The shape the retired bulk drafter built: a place, two people, seeded subject words. */
const TWO_HANDER = {
  version: 1,
  composition: { source: "location", text: "They stand under the underpass at night.", locationId: "loc1" },
  identities: [
    { characterId: "c1", view: "source" },
    { characterId: "c2", view: "source" },
  ],
  subjectText: "A tall man in a black denim jacket, and a woman in a white eyelet dress.",
  treatment: { mode: "reference", referenceInputIndex: 0, text: "" },
  exactInstruction: "",
};

/** Matches the measured-harmful family, not one exact sentence. */
const NAMES_AN_IMAGE_FOR_IDENTITY = /Use Image \d+ for (?:subject \d+'s|the subject's) identity/i;

test("the unattended composition never names an image for identity", () => {
  const unattended = composeUnattendedStillInstruction(TWO_HANDER);
  assert.doesNotMatch(
    unattended,
    NAMES_AN_IMAGE_FOR_IDENTITY,
    `an unattended lane composed §8k's measured-harmful lines:\n${unattended}`,
  );
});

test("the guard is pointed at something: the artist's own button still writes them", () => {
  /*
   * Without this, the test above would pass just as happily if the composer
   * stopped emitting the lines for EVERYONE, or if the regex stopped matching.
   * Asserting the attended path still produces them proves both that the family
   * is still recognised and that only the unattended path was changed.
   */
  const attended = composeStillDirectionDraftInstruction(TWO_HANDER);
  assert.match(
    attended,
    NAMES_AN_IMAGE_FOR_IDENTITY,
    "the artist's Draft button should still compose the lines it always has",
  );
  assert.match(attended, /Use Image 2 for subject 1's identity/);
  assert.match(attended, /Use Image 3 for subject 2's identity/);
});

test("the unattended composition keeps everything §8k did NOT condemn", () => {
  /*
   * A fix that threw away the rest would be its own defect. The place line was
   * MEASURED AS THE CURE for a subject pasted onto a room; a blank subject
   * invents anatomy (feet on a legless wisp), which is why the retired bulk lane
   * seeded subject words at all; and §8k's arm E isolated the treatment line and
   * cleared it.
   */
  const unattended = composeUnattendedStillInstruction(TWO_HANDER);
  assert.match(unattended, /Use Image 1 for the place: keep its layout, light, and surfaces\./);
  assert.match(unattended, /A tall man in a black denim jacket/, "the subject words survive");
  assert.match(unattended, /They stand under the underpass at night\./, "so does the artist's own text");
  assert.match(unattended, /Retain the rendering treatment and appearance of Image 1\./);
});

test("a solo shot is covered too, where the wording differs", () => {
  /* One identity says "the subject's", not "subject 1's" — same family, different words. */
  const solo = { ...TWO_HANDER, identities: [{ characterId: "c1", view: "source" }] };
  assert.match(composeStillDirectionDraftInstruction(solo), /Use Image 2 for the subject's identity/);
  assert.doesNotMatch(composeUnattendedStillInstruction(solo), NAMES_AN_IMAGE_FOR_IDENTITY);
});

test("the Director's still binder composes its own words and never reaches for either image-naming composer (design §7.6)", async () => {
  /*
   * The Director's stills are bound without a person reading each one first,
   * as the retired bulk drafter's were. Its instruction is
   * `composeDirectorStillText`, which carries NO "Use Image" line of any kind:
   * the identity lines are §8k's measured harm, and the composition line
   * `composeUnattendedStillInstruction` writes for a drawing made no visible
   * difference on the still lane (2026-09-24). Read the source: the behavioural
   * tests above cannot see WHICH function a server calls, and the 2026-09-21
   * defect was a server calling the wrong one.
   */
  const source = readFileSync(
    new URL("../lib/projects/planning/director-stills-server.ts", import.meta.url),
    "utf8",
  );
  assert.match(source, /composeDirectorStillText\(/);
  assert.doesNotMatch(source, /composeStillDirectionDraftInstruction/, "never the artist's Draft composer");
  assert.doesNotMatch(source, /composeUnattendedStillInstruction\(/, "never the composer that writes the drawing's Image 1 line");
  assert.doesNotMatch(source, /stillCompositionLine\(/);

  const { composeDirectorStillText } = await import("@/lib/projects/planning/director-still");
  const plan = {
    artifactId: "a", slot: 0, placeId: "p", facetId: null, composerVersion: "compose-panel@1", timing: "bars",
    composedSha256: "0".repeat(64), presence: { kind: "cast", characterId: "c1", wardrobe: "full" },
    frame: { kind: "size", size: "close" },
  };
  const result = composeDirectorStillText(
    { sketchPrompt: "The man stands at the left third of the frame, his eyes on the kiosk. The place is a quiet square at dusk.", plan },
    {
      presence: { embodiment: "human", people: [{ characterId: "c1", pronoun: "he", form: "a man", wardrobe: { text: { upper: "", full: "He wears a grey coat.", hand: "", back: "" }, origin: "artist" } }], nonPerson: [] },
      places: [{ id: "p", name: "Square", kind: "built", paragraph: "The place is a quiet square at dusk.", practicalLights: [], furniture: ["the kiosk"], timeOfDay: "dusk", paletteGroupId: "g", surfaces: ["dry"], allowedSections: [], facets: [] }],
      paletteGroups: [{ id: "g", names: ["grey"], finishSentence: "Soft graphite on warm paper, quiet greys." }],
    },
    { names: ["Zero"] },
  );
  assert.equal(result.ok, true, result.error);
  assert.doesNotMatch(result.text, /Use Image/i);
  assert.doesNotMatch(result.text, NAMES_AN_IMAGE_FOR_IDENTITY);
});
