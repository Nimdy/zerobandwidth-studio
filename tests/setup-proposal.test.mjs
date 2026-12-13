import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * THE DIRECTOR PROPOSES; NOTHING IT SAYS REACHES A STORE UNCHECKED.
 *
 * Basic mode fills the SAME `PieceDraft` the Advanced form fills, and the
 * producer confirms it through the SAME create path. So the risk here is not a
 * bad mutation -- the Director cannot mutate -- it is a proposal that LOOKS
 * decided while carrying a value the product cannot honour. A field the
 * producer believes they reviewed is worse than an obviously empty one.
 *
 * These pin the clamping against a 4B model at temperature, which will invent a
 * look id, a kind, and a nine-minute runtime given the chance.
 */
const {
  parseSetupProposal,
  emptySetupDraft,
  setupProposalPrompt,
  SETUP_FIELD_LABELS,
} = await import("@/lib/studio/kernel/setup-proposal");
const { MAX_VIDEO_SECONDS } = await import("@/lib/projects/presets");
const { LENGTH_BOUNDS } = await import("@/lib/studio/kernel/piece");
const { styleCatalogEntry } = await import("@/lib/projects/style-catalog");

test("a clean reply fills the draft and reports nothing unfilled", () => {
  const proposal = parseSetupProposal(JSON.stringify({
    name: "Nightline",
    /* NOT music-video: that kind is deferred and the product does not offer it.
     * This case pins what a WELL-FORMED proposal looks like, so using a kind
     * the form refuses made the example itself wrong. */
    kindId: "visual",
    targetSeconds: 150,
    castPolicy: "ensemble",
    styleCatalogId: "signal-noir",
    look: "Sodium against cold ambient",
    mood: "Patient, a little cold",
    reading: "A two-hander music video in the house look.",
    question: "",
  }));
  assert.deepEqual(proposal.unfilled, []);
  assert.equal(proposal.draft.name, "Nightline");
  assert.equal(proposal.draft.kindId, "visual");
  assert.equal(proposal.draft.targetSeconds, 150);
  assert.equal(proposal.draft.castPolicy, "ensemble");
  assert.equal(proposal.draft.styleCatalogId, "signal-noir");
  assert.equal(proposal.draft.aspect, "16:9");
});

test("an INVENTED look, kind or cast policy is dropped and REPORTED", () => {
  /*
   * The failure that matters. A style id the catalog does not have would be
   * refused at creation with a 400 -- correct, but the producer would have
   * confirmed a form that said the look was chosen. Dropping it silently is
   * just as bad. It has to fall back AND say so.
   */
  const proposal = parseSetupProposal(JSON.stringify({
    name: "Nightline",
    kindId: "documentary",
    castPolicy: "crowd",
    styleCatalogId: "neon-dreamscape",
    targetSeconds: 90,
  }));
  const empty = emptySetupDraft();
  assert.equal(proposal.draft.kindId, empty.kindId);
  assert.equal(proposal.draft.castPolicy, empty.castPolicy);
  assert.equal(proposal.draft.styleCatalogId, "", "an unknown look is NOT carried");
  assert.equal(styleCatalogEntry(proposal.draft.styleCatalogId), null);
  for (const field of ["kindId", "castPolicy", "styleCatalogId"]) {
    assert.ok(proposal.unfilled.includes(field), `${field} must be reported unfilled`);
  }
  assert.ok(!proposal.unfilled.includes("targetSeconds"), "a good field is not reported");
});

test("the runtime is CLAMPED to what the product can render, not rejected", () => {
  /*
   * "Make it ten minutes" is a real thing a producer says and a thing this
   * product cannot do. The nearest renderable answer, still flagged, beats
   * both an error and a silent nine-minute draft.
   */
  const long = parseSetupProposal(JSON.stringify({ targetSeconds: 9999 }));
  assert.equal(long.draft.targetSeconds, MAX_VIDEO_SECONDS);
  const short = parseSetupProposal(JSON.stringify({ targetSeconds: 3 }));
  assert.equal(short.draft.targetSeconds, LENGTH_BOUNDS.minSeconds);
  const none = parseSetupProposal(JSON.stringify({ name: "x" }));
  assert.equal(none.draft.targetSeconds, emptySetupDraft().targetSeconds);
  assert.ok(none.unfilled.includes("targetSeconds"));
});

test("the frame is never taken from the model", () => {
  /*
   * The product renders 16:9 and other canvases are a future feature. Offering
   * the brain a field it cannot get wrong is how it eventually gets it wrong.
   */
  const proposal = parseSetupProposal(JSON.stringify({ aspect: "9:16", name: "Vertical" }));
  assert.equal(proposal.draft.aspect, "16:9");
});

test("prose, an empty string and broken JSON all degrade to a usable draft", () => {
  for (const raw of ["", "Sure! Here is your project:", "{ not json", "null", "[]"]) {
    const proposal = parseSetupProposal(raw);
    assert.deepEqual(proposal.draft, emptySetupDraft(), `"${raw.slice(0, 12)}" must not corrupt the form`);
    assert.ok(proposal.unfilled.length > 0, "and must say nothing was decided");
  }
});

test("JSON wrapped in chatter is still read", () => {
  const proposal = parseSetupProposal('Here you go:\n{"name":"Nightline","targetSeconds":60}\nHope that helps!');
  assert.equal(proposal.draft.name, "Nightline");
  assert.equal(proposal.draft.targetSeconds, 60);
});

test("a follow-up turn KEEPS what the producer already has", () => {
  /*
   * The conversation is iterative. A second turn that only answers "how long"
   * must not blank the name the first turn established.
   */
  const first = parseSetupProposal(JSON.stringify({ name: "Nightline", styleCatalogId: "sodium-rain" }));
  const second = parseSetupProposal(JSON.stringify({ targetSeconds: 120 }), first.draft);
  assert.equal(second.draft.name, "Nightline", "the name survives");
  assert.equal(second.draft.styleCatalogId, "sodium-rain", "the look survives");
  assert.equal(second.draft.targetSeconds, 120);
});

test("the prompt names only ids the product actually offers", () => {
  /*
   * The prompt lists the looks and kinds by id. If it ever drifts from the
   * catalog, the brain is being told to choose things that will be dropped --
   * a failure that shows up as "the Director keeps picking looks that vanish".
   */
  const prompt = setupProposalPrompt();
  for (const id of ["signal-noir", "sodium-rain", "graphite-document", "monolith"]) {
    assert.ok(prompt.includes(id), `the prompt must offer ${id}`);
  }
  assert.ok(prompt.includes(String(MAX_VIDEO_SECONDS)), "and the real runtime ceiling");
  assert.equal(prompt.includes("9:16"), false, "the frame is not the brain's to choose");
});

test("every field a proposal can leave open has a producer-facing name", () => {
  for (const field of Object.keys(emptySetupDraft())) {
    assert.ok(SETUP_FIELD_LABELS[field], `${field} needs a label the producer can read`);
    assert.doesNotMatch(SETUP_FIELD_LABELS[field], /[A-Z]/, "labels read as prose, not as field names");
  }
});

/**
 * BASIC MUST NOT CREATE WHAT ADVANCED REFUSES.
 *
 * `music-video` is declared `deferred` -- there is no song lane -- and the
 * Advanced card is DISABLED so the form cannot select it. But `KIND_IDS` was
 * built from every kind, so Basic accepted it, and nothing downstream stopped
 * it: `validatePiece` checks name and runtime only, `validateCreateProjectInput`
 * accepts the string by name, and POST /api/projects answered 201.
 *
 * It was not a cosmetic label either. `project-workspace` branches its empty
 * state on `kind === "visual"`, so the created piece opened saying "break the
 * song into beats here" and seeded Intro / Verse 1 / Pre-Chorus / Chorus: the
 * exact song lane the deferral reason says does not exist.
 */
test("a kind the product does not offer is refused, and every offered kind is accepted -- the music video included", async () => {
  const { PIECE_KINDS } = await import("@/lib/studio/kernel/piece");
  /*
   * Nothing is deferred today: the Music video door opened on 2026-09-02 when
   * the song lane shipped. The refusal is exercised with a value no kind has,
   * which is the same path a deferred id takes (KIND_IDS is derived from
   * `deferred`, so a future deferred kind falls out of the set by itself).
   */
  for (const kind of PIECE_KINDS) {
    assert.equal(kind.deferred, undefined, `${kind.id} is offered; a deferred kind here means this test needs its fixture back`);
    const proposal = parseSetupProposal(JSON.stringify({ name: "x", kindId: kind.id }));
    assert.equal(proposal.draft.kindId, kind.id, `${kind.id} is offered and must be accepted`);
  }
  const musicVideo = parseSetupProposal(JSON.stringify({ name: "Nightline", kindId: "music-video" }));
  assert.equal(musicVideo.draft.kindId, "music-video", "a music video is a thing the product makes now");

  const unknown = parseSetupProposal(JSON.stringify({ name: "Nightline", kindId: "radio-drama" }));
  assert.notEqual(unknown.draft.kindId, "radio-drama", "an unoffered kind must not be proposed");
  assert.equal(unknown.draft.kindId, emptySetupDraft().kindId, "it falls back to the form's own default");
  assert.ok(unknown.unfilled.includes("kindId"), "and the producer is told it was not decided");
});

test("the prompt never offers a kind the parser will drop", async () => {
  /*
   * The prompt listed every kind including the deferred one, so the brain was
   * actively INSTRUCTED to pick it. A parser that then drops it silently
   * surfaces to a producer as "the Director keeps choosing a kind that
   * vanishes" -- the drift this asserts against.
   */
  const prompt = setupProposalPrompt();
  const offer = prompt.match(/kindId is one of: ([^\n]*)\./);
  assert.ok(offer, "the prompt must list the kinds on offer");
  const listed = offer[1].split(",").map((s) => s.trim());
  const { PIECE_KINDS } = await import("@/lib/studio/kernel/piece");
  for (const kind of PIECE_KINDS) {
    if (kind.deferred) assert.ok(!listed.includes(kind.id), `${kind.id} is deferred and must not be on offer`);
    else assert.ok(listed.includes(kind.id), `${kind.id} is offered and must be on offer`);
  }
  assert.ok(listed.includes("music-video"), "the Music video door is open again since 2026-09-02");
});

test("the prompt tells the model to CONVERT a stated length, not estimate one", () => {
  /*
   * Given "a ninety second night piece" the model answered 180 -- a plausible
   * number the producer never said, reported as DECIDED because the model did
   * produce it. The clamp cannot catch that: 180 is in range. Found by driving
   * the real route, not by reading.
   *
   * The only defence is instruction: convert exactly, and leave the field alone
   * otherwise, since an absent value IS reported as unfilled. After this,
   * "ninety second" and "a minute and a half" both return 90.
   */
  const prompt = setupProposalPrompt();
  assert.match(prompt, /CONVERT WHAT THEY SAID/i);
  assert.match(prompt, /ninety seconds.*is 90/i, "with a worked example, since the model got this wrong");
  assert.match(prompt, /VAGUE WORD IS NOT A LENGTH/i, "\"short\" must not become a number");
  assert.match(prompt, /do not estimate/i);
});

test("the prompt asks for the NAME first, because it is the only blocking field", () => {
  /*
   * Given a full storyboard, the Director asked "What is the significance of
   * the single steady indicator on the console panel?" -- a fair question about
   * the writing, and useless at setup, because the only thing standing between
   * the producer and a project was a name. `validatePiece` refuses a nameless
   * piece and the prompt forbids guessing one, so asking for it is the whole
   * job of the question field.
   */
  const prompt = setupProposalPrompt();
  assert.match(prompt, /if they did not give the piece a NAME, ask for one/i);
  assert.match(prompt, /only\s+field that stops a project being created/i);
  assert.match(prompt, /never about the story/i, "and it must not ask what things mean");
});

/**
 * A CLAMPED RUNTIME IS REPORTED, because a clamp is not a decision either.
 *
 * This flagged an ABSENT runtime and said nothing when a value was clamped, so
 * "make it ten minutes" produced a draft reading 600s that the producer never
 * said and was never told about. That is the exact failure the clamping design
 * exists to prevent -- a field that LOOKS chosen -- arriving through the one
 * axis that clamps rather than falls back.
 *
 * AGENTS.md 6a claims "every proposed value is clamped, and reported when it
 * falls back". Until now that sentence was false for runtime.
 */
test("an out-of-range runtime is clamped AND reported", () => {
  const long = parseSetupProposal(JSON.stringify({ targetSeconds: 9999 }));
  assert.equal(long.draft.targetSeconds, MAX_VIDEO_SECONDS, "clamped to what the product can render");
  assert.ok(long.unfilled.includes("targetSeconds"), "AND named, because the producer did not choose 600");

  const short = parseSetupProposal(JSON.stringify({ targetSeconds: 3 }));
  assert.equal(short.draft.targetSeconds, LENGTH_BOUNDS.minSeconds);
  assert.ok(short.unfilled.includes("targetSeconds"));

  /* A runtime that needed no clamping is a real answer and stays unreported. */
  const fine = parseSetupProposal(JSON.stringify({ targetSeconds: 150 }));
  assert.equal(fine.draft.targetSeconds, 150);
  assert.equal(fine.unfilled.includes("targetSeconds"), false, "an honoured answer is not a fallback");

  /* Rounding is not clamping: 150.4 is the producer's answer, honoured. */
  const rounded = parseSetupProposal(JSON.stringify({ targetSeconds: 150.4 }));
  assert.equal(rounded.draft.targetSeconds, 150);
  assert.equal(rounded.unfilled.includes("targetSeconds"), false);
});

/**
 * A RUNTIME THE PRODUCER NEVER STATED IS A DEFAULT, HOWEVER CONFIDENTLY THE
 * MODEL ANSWERS.
 *
 * Told to return 0 when no length was given, the 4B model still answered 180
 * for "a short piece in a server room" -- plausible, in range, never said, and
 * reported as DECIDED because it produced a value. The clamp cannot catch that
 * and no prompt wording did. Found by driving the real route.
 *
 * So the runtime is trusted only when the producer's own words contain a length
 * to convert, which is the rule the frame already follows: a field the model
 * cannot get wrong is one it never gets to answer.
 */
test("a runtime is only decided when the producer's words state one", () => {
  const said = (message, seconds) =>
    parseSetupProposal(JSON.stringify({ targetSeconds: seconds }), undefined, message);

  /* Stated, in digits or in words: the model's value is honoured. */
  for (const message of [
    "A 90 second piece, one figure.",
    "A ninety second night piece in a data centre.",
    "A minute and a half in a server room.",
    "About three minutes, patient and cold.",
  ]) {
    const proposal = said(message, 90);
    assert.equal(
      proposal.unfilled.includes("targetSeconds"), false,
      `"${message}" states a length, so 90 is a decision`,
    );
  }

  /* Not stated: whatever the model returned is a default and must say so. */
  for (const message of [
    "A short piece in a server room, one figure.",
    "Something in a server room with one person.",
    "A long slow piece about a machine hall.",
    "Two people on a rooftop at dawn.",
  ]) {
    const proposal = said(message, 180);
    assert.ok(
      proposal.unfilled.includes("targetSeconds"),
      `"${message}" states no length, so 180 is a default and must be reported`,
    );
  }

  /*
   * THE FALSE POSITIVE THAT DEFEATED THE FIRST VERSION. It looked for a digit
   * or a number word and nothing else, so "one figure" -- a count of PEOPLE --
   * read as a length and the guard passed straight through on the exact
   * sentence it was written for. A time unit is required.
   */
  assert.ok(
    said("A short piece in a server room, one figure.", 180).unfilled.includes("targetSeconds"),
    "a counted noun is not a duration",
  );
  assert.ok(
    said("Two together, three shots, one location.", 180).unfilled.includes("targetSeconds"),
    "nor are three numbers with no unit among them",
  );

  /* Omitting the message means "do not second-guess the model", which is what
   * every pure unit test above this one relies on. */
  assert.equal(
    parseSetupProposal(JSON.stringify({ targetSeconds: 150 })).unfilled.includes("targetSeconds"),
    false,
  );
});

// ── the brief survives every turn ───────────────────────────────────────────

test("THE PRODUCER'S BRIEF IS NEVER ERASED BY A FOLLOW-UP TURN", async () => {
  /*
   * `parseSetupProposal` sets `brief: base.brief` and never reads it from the
   * payload -- deliberately, because the brief must never come from the MODEL.
   * The route then parsed the CLIENT's draft with no `previous`, so `base` was
   * `emptySetupDraft()` and its brief was "". Every follow-up turn round-tripped
   * the brief to empty.
   *
   * And the Director's own prompt forces a follow-up turn: with no name given it
   * is instructed to ask "What is the name of the piece?". So the ordinary path
   * is describe -> answer the question -> Create, and the description was gone
   * by the time Create ran. The producer then met "The brief is empty. Write
   * what this piece is, in a sentence." immediately after describing the piece
   * at length.
   *
   * This asserts the PARSER's rule, which is the half that must not change: a
   * brief in the model's reply is ignored, and a brief in `previous` survives.
   * The route's job is to put the producer's own text into `previous`, and the
   * live round-trip confirming that is recorded in the commit.
   */
  const withBrief = {
    ...emptySetupDraft(),
    brief: "A lone engineer walks the aisles of a data centre at night.",
  };

  // A turn that fills a name must not disturb the brief.
  const named = parseSetupProposal(
    JSON.stringify({ name: "The Cold Aisle", kindId: "film" }),
    withBrief,
  );
  assert.equal(named.draft.name, "The Cold Aisle");
  assert.equal(named.draft.brief, withBrief.brief, "the brief must survive a later turn");

  // The model must never be able to WRITE the brief, in either direction.
  const invented = parseSetupProposal(
    JSON.stringify({ name: "x", brief: "something the model made up" }),
    withBrief,
  );
  assert.equal(
    invented.draft.brief,
    withBrief.brief,
    "the brief is the producer's own sentence and the model may not replace it",
  );

  const erasing = parseSetupProposal(JSON.stringify({ name: "x", brief: "" }), withBrief);
  assert.equal(erasing.draft.brief, withBrief.brief, "nor blank it");

  // With no previous at all it is empty -- which is exactly what the route used
  // to hand in, and why the brief disappeared.
  const noPrevious = parseSetupProposal(JSON.stringify({ name: "x" }));
  assert.equal(noPrevious.draft.brief, "", "no previous means no brief to carry");
});

test("the route carries the client's brief into `previous` on every arm", async () => {
  /*
   * Source-checked because the route needs a running brain to exercise, and the
   * property is that NO arm hands back a draft without the brief -- there were
   * three arms and the original bug reached all of them, including the
   * brain-offline reply that said "your draft is unchanged" while wiping it.
   */
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(
    new URL("../app/api/studio/setup-proposal/route.ts", import.meta.url),
    "utf8",
  );
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.match(code, /brief: typeof clientBrief === "string"/, "the client's brief must be read");
  assert.doesNotMatch(
    code,
    /draft: previous\b/,
    "an arm hands back the parsed echo, which has no brief -- use the brief-carrying draft",
  );
  assert.match(code, /parseSetupProposal\(raw, withBrief, message\)/,
    "the model turn must be based on the brief-carrying draft");
});
