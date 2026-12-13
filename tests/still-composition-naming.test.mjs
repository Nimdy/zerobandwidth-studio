/**
 * NAME A COMPOSITION REFERENCE; SAY NOTHING ABOUT COMPETING IDENTITIES (2026-09-19).
 *
 * Both halves are measured on the Spark and they point opposite ways, which is
 * why the two earlier all-or-nothing attempts both failed.
 *
 * IDENTITIES: five arms of one five-shot scene. Adding "Use Image N for subject
 * N's identity" took the scene from one bad shot in five to two, reproducibly, in
 * every arm carrying the lines -- the wide lost a character each time and a
 * close-up grew an object displaying text each time. The encoder already prepends
 * "Picture 1: <img>Picture 2: <img>", so more picture-talk made it draw pictures.
 *
 * COMPOSITION: a location-bound close-up naming neither image rendered the
 * subject as a cut-out pasted on the room, keeping his studio lighting. Adding
 * the place line alone put the lamp's light and the table's shadow in the frame.
 * The owner's words for the before state were "like a greenscreen".
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { stillCompositionLine, composeStillDirectionDraftInstruction } = await import("@/lib/projects/artist-still-direction");
const { initialStillDirectionDraft } = await import("@/lib/projects/artist-still-direction-authority");

const PROMPT = "A quiet loft studio at night. Close-up on the man beside the worktable.";

function project(withPlace) {
  const character = {
    name: "Zero",
    description: "",
    sourceArtifact: {
      ref: { filename: "z.png", subfolder: "character-library/z", type: "output" },
      artifactSha256: "a".repeat(64),
      byteLength: 10,
    },
  };
  return {
    id: "p1",
    shots: [],
    castDescriptors: { zero: character },
    ...(withPlace
      ? {
          storyboardBoard: { casting: [{ kind: "place", officialId: "loft", name: "The loft" }] },
          locationDescriptors: {
            loft: {
              name: "The loft",
              description: "",
              image: { filename: "loft.png", subfolder: "location-library/loft", type: "output" },
              artifactSha256: "b".repeat(64),
              byteLength: 20,
            },
          },
        }
      : {}),
  };
}
const shot = { id: "s1", prompt: PROMPT, castMemberIds: ["zero"] };

test("the place line is emitted for a location composition and never for words", () => {
  assert.match(stillCompositionLine("location"), /Use Image 1 for the place/);
  assert.match(stillCompositionLine("location"), /layout, light, and surfaces/);
  assert.match(stillCompositionLine("drawing"), /Use Image 1 for the composition/);
  assert.match(stillCompositionLine("plate"), /Use Image 1 for the composition/);
  assert.equal(stillCompositionLine("words"), null, "words-only binds no Image 1 to describe");
});

test("a location-bound draft names the place and keeps the artist's words verbatim", () => {
  const draft = initialStillDirectionDraft(project(true), shot);
  assert.equal(draft.composition.source, "location");
  assert.match(draft.exactInstruction, /^Use Image 1 for the place: keep its layout, light, and surfaces\./);
  assert.ok(draft.exactInstruction.includes(PROMPT), "the artist's prompt is untouched");
  /* The identity lines are what five arms measured as harmful; they stay off even
   * though an identity reference IS bound here. */
  assert.doesNotMatch(draft.exactInstruction, /identity and characteristic construction/);
  assert.doesNotMatch(draft.exactInstruction, /Retain the rendering treatment/);
});

test("a words-only draft is still the prompt exactly, with nothing added", () => {
  const draft = initialStillDirectionDraft(project(false), shot);
  assert.equal(draft.composition.source, "words");
  assert.equal(draft.exactInstruction, PROMPT);
});

test("the Draft button and the default draft use ONE sentence for the same role", () => {
  /* Two copies of this wording would drift, and the drift would be invisible
   * until a render came back composited. */
  const draft = initialStillDirectionDraft(project(true), shot);
  const composed = composeStillDirectionDraftInstruction(draft);
  assert.ok(composed.startsWith(stillCompositionLine("location")), "the button leads with the same line");
});
