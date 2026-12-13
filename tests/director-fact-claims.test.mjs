import { test } from "node:test";
import assert from "node:assert/strict";
import { validateDirectorFactClaims } from "@/lib/director/fact-claims";

function records(overrides = {}) {
  return {
    artistAccepted: false, currentChoice: null,
    pitchTitles: { A: "Stone Contrast", B: "Soft Current", C: "Latch Study" }, validPitchLetters: ["A", "B", "C"],
    currentProofs: { A: 0, B: 0, C: 6 }, historicalProofs: { A: 6, B: 0, C: 0 }, currentGrantReusedImages: 0,
    findings: [{ code: "SCENE-UNSPECIFIED", severity: "report", message: "The story does not specify a scene heading." }],
    storyText: "Two explorers enter an observatory. One operates the console while the other watches the latch. The latch releases, the hatch opens, and both enter a dome whose instruments are already turning.",
    reviewVerdictsRead: false, ...overrides,
  };
}
const kinds = (text, source = records(), options = {}) => validateDirectorFactClaims(text, source, options).map(issue => issue.kind);

test("saved failure forms contradict the actual typed fields rather than becoming accepted project facts", () => {
  const cases = [
    ["This pitch is the only one currently validated in the system, with six concept proofs generated and accepted.", ["pitch-validity", "proof-review"]],
    ["These proofs were generated from the approved direction.", ["pitch-acceptance"]],
    ["The proof owner reused images from prior runs to maintain consistency.", ["proof-reuse"]],
    /* R4 (round 2): a source detail is a claim only when the answer says the source holds it. */
    ["The story specifies no dialogue, no sound, no internal thought.", ["source-detail"]],
    ["The brief says operating the control panel involves physical interaction with buttons, levers, or dials.", ["source-detail"]],
    ["SCENE-UNSPECIFIED is a review blocker that must be fixed before progress.", ["finding-severity"]],
    ["This is a review blocker that must be addressed before final acceptance.", ["finding-severity"]],
  ];
  for (const [text, expected] of cases) {
    const actual = validateDirectorFactClaims(text, records());
    for (const kind of expected) assert.ok(actual.some(issue => issue.kind === kind), `${kind}: ${text}`);
    assert.ok(actual.every(issue => issue.claim && issue.reason), "a refusal retains the actual claim and its grounded reason");
  }
});

test("pitch acceptance and artist review remain separate from preference and generated proofs", () => {
  for (const text of ["Direction C has been accepted.", "C was approved as the final pitch.", "The Latch Study pitch is approved."]) {
    assert.ok(kinds(text).includes("pitch-acceptance"), text);
  }
  for (const text of ["Six concept proofs were accepted.", "The artist has reviewed the six concept images."]) {
    assert.ok(kinds(text).includes("proof-review"), text);
  }
  assert.deepEqual(kinds("Pitch C is not accepted; the concept proofs are generated review material."), []);
  assert.deepEqual(kinds("No image-review verdict was read from the current records."), []);
});

test("conditional decisions and clearly offered creative proposals are not asserted past facts", () => {
  for (const text of [
    "If you accept direction C, design can proceed.", "Once C is accepted, design can proceed.",
    "C would be accepted only after your decision.", "Creative suggestion: add a button to the control panel.",
    "We could introduce a silent interval and a slow push-in.", "A new proposal would use a lever.",
    "If we add a lever, the action could read more clearly.", "No song attached does not establish a silent film.",
    "The story does not specify sound or buttons.",
  ]) assert.deepEqual(kinds(text), [], text);
  assert.ok(kinds("C is accepted. We could add a button.").includes("pitch-acceptance"), "a later suggestion does not excuse an earlier false assertion");
  // Replay the withheld framing answer with synthetic subject names; the request itself explicitly asks for an unaccepted creative idea.
  const framing = `Shot 1: "Mira Operates Control, Rune Observes Lock"
Framing: Mid-shot, centered on the control panel at chest level. Mira stands to the left, hands on panel, face slightly turned toward camera. Rune stands to the right, face partially obscured by the steel door's edge, focused on the lock mechanism. The lock is visible in the lower right, its gears partially exposed, moving in slow, deliberate motion. The frame emphasizes mechanical detail: rusted metal, visible cogs, a faint glow from the panel’s interface. No sound design metaphors. Action dictates framing; heavy industrial materials dominate the palette; visible mechanical movement replaces sound metaphors. This framing supports the idea of tactile interaction and suspense. The shot does not include any text, names, or identity markers beyond the form and positioning of the subjects.`;
  /* R4 (round 2): a framing answer that does not attribute its camera details to the source asserts nothing of the source. */
  assert.deepEqual(kinds(framing), [], "camera details offered as framing are not a claim about the source story");
  assert.ok(kinds(`${framing} The story specifies this framing for the camera.`).includes("source-detail"), "the same details said to be the source's still need source evidence");
  assert.deepEqual(kinds(framing, records(), { creativeRequest: true }), [], "an explicitly requested creative proposal can contain new framing details without relabelling every sentence");
  for (const [text, kind] of [
    ["Direction C is accepted.", "pitch-acceptance"], ["The artist reviewed the concept proofs.", "proof-review"],
    ["Six images were reused.", "proof-reuse"], ["There are six current A images.", "proof-count"],
    ["Only C is a valid direction.", "pitch-validity"], ["SCENE-UNSPECIFIED is a blocker.", "finding-severity"],
  ]) assert.ok(kinds(text, records(), { creativeRequest: true }).includes(kind), `creative requests do not excuse ${kind}`);
});

test("changing actual acceptance, review and reuse truth permits matching claims", () => {
  const accepted = records({ artistAccepted: true, currentChoice: "C", reviewVerdictsRead: true, currentGrantReusedImages: 2 });
  for (const text of ["Direction C is accepted.", "The artist reviewed the concept images.", "Two images were reused."]) {
    assert.deepEqual(kinds(text, accepted), [], text);
  }
  assert.ok(kinds("Direction A is accepted.", accepted).includes("pitch-acceptance"), "accepting C does not accept another pitch");
  assert.ok(kinds("Six images were reused.", accepted).includes("proof-reuse"));
  assert.deepEqual(kinds("Zero images were reused."), []);
});

test("explicit current and historical counts stay attached to their recorded direction", () => {
  for (const text of ["There are six current C concept proofs.", "There are six historical A images.", "C proofs: six."]) {
    assert.deepEqual(kinds(text), [], text);
  }
  for (const text of ["There are six current A images.", "There are two historical C images."]) {
    assert.ok(kinds(text).includes("proof-count"), text);
  }
  assert.ok(kinds("Six C images were reused from the historical A proofs.").includes("proof-reuse"));
});

test("validity and report severity are read from records and are not blanket bans", () => {
  assert.ok(kinds("Only C is a valid direction.").includes("pitch-validity"));
  assert.deepEqual(kinds("Only C is a valid direction.", records({ validPitchLetters: ["C"] })), []);
  assert.deepEqual(kinds("SCENE-UNSPECIFIED is a nonblocking report, not a gate or block."), []);
  assert.ok(kinds("SCENE-UNSPECIFIED must be addressed before any further progress.").includes("finding-severity"));
  const blocked = records({ findings: [{ code: "SCENE-UNSPECIFIED", severity: "block", message: "The scene binding is invalid." }] });
  assert.deepEqual(kinds("SCENE-UNSPECIFIED is a blocker that must be fixed.", blocked), []);
});

test("source details need source evidence when the answer says the source holds them (R4: never for craft or creative use)", () => {
  for (const text of ["The story says the film is silent.", "According to the story, the control has a button.", "The brief says the camera pans into the chamber."]) {
    assert.ok(kinds(text).includes("source-detail"), text);
  }
  const specified = records({ storyText: "The film is silent. The operator presses a button. The camera pans into the chamber." });
  for (const text of ["The story says the film is silent.", "According to the story, the control has a button.", "The brief says the camera pans into the chamber."]) {
    assert.deepEqual(kinds(text, specified), [], text);
  }
  assert.ok(kinds("The story says the camera dollies into the chamber.", specified).includes("source-detail"), "a supplied pan does not establish a different camera move");
  assert.deepEqual(kinds("No sound design metaphors."), [], "excluding metaphors does not assert an absence of sound");
  assert.ok(kinds("The story specifies no sound.").includes("source-detail"), "a statement of silence credited to the source still needs source evidence");
  /* Round-2 review MEDIUM-5: an absence is checked as an absence: true when the source has no sound, false when it has speech. */
  assert.deepEqual(kinds("The story has no sound."), [], "a true absence is not withheld");
  assert.ok(kinds("The story has no dialogue.", records({ storyText: 'Mira says "open it" and the hatch opens.' })).includes("source-detail"), "an absence the source contradicts is caught");
  /* R4: the live 213 answer to "What makes a quiet ending feel earned in a short film?" was withheld for using silence as craft. */
  for (const text of ["A quiet ending feels earned when the film has already taught the audience to listen; a few seconds of silence after the last line lets it land.",
    "The film is silent for its last ten seconds.", "Hold the camera still and let the room go mute.", "The camera pans into the chamber."]) {
    assert.deepEqual(kinds(text), [], `craft, not a source claim: ${text}`);
  }
  assert.deepEqual(kinds("The camera pans into the chamber. The control has a button.", records(), { creativeRequest: true }), []);
  for (const text of ["The brief states the camera pans into the chamber.", "According to the story, the control has a button.", "The recorded facts show the film is silent.", "In the source, the operator uses a lever.", "Creative suggestion: the story specifies a silent film."]) {
    assert.ok(kinds(text, records(), { creativeRequest: true }).includes("source-detail"), `a creative request does not license a false source attribution: ${text}`);
  }
});

test("direction identities are supplied data rather than fixed A B C rules", () => {
  const other = records({ artistAccepted: true, currentChoice: "Z", pitchTitles: { X: "Blue Study", Y: "Warm Study", Z: "Night Study" },
    validPitchLetters: ["Z"], currentProofs: { X: 0, Y: 0, Z: 2 }, historicalProofs: { X: 1, Y: 0, Z: 0 } });
  assert.deepEqual(kinds("Direction Z is accepted. Only Z is a valid direction. Two current Z images are recorded.", other), []);
  assert.ok(kinds("Direction X is accepted.", other).includes("pitch-acceptance"));
  assert.ok(kinds("Only X is a valid direction.", other).includes("pitch-validity"));
  assert.ok(kinds("Six current Z images are recorded.", other).includes("proof-count"));
});

test("an agent opening-image verdict cannot substantiate artist approval", () => {
  const retrieval={shots:[{index:1,still:{receiptBound:true,verdict:{actor:"agent",verdict:"approved"}},clip:null}]};
  const source=records({retrieval});
  assert.ok(kinds("The artist approved Shot 1 opening still.",source).includes("production-review"));
  for(const reviewer of ["artist","human","owner"]) assert.ok(kinds(`The ${reviewer} reviewed Shot 1 opening still.`,source).includes("production-review"));
  assert.deepEqual(kinds("The simulated filmmaker reviewed Shot 1 opening still.",source),[]);
  retrieval.shots[0].still.verdict.actor="human";
  assert.deepEqual(kinds("The artist approved Shot 1 opening still.",source),[]);
  assert.deepEqual(kinds("The owner reviewed Shot 1 opening still.",source),[]);
});
