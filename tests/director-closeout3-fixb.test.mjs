/**
 * V1 CLOSEOUT ROUND 3, FIX B (protocol 7 exposed cells): fragments left after a removed claim, a content change said in a
 * verb no list names, a status given for a story-world question, the version a typed request states when the request's
 * verb is not one the parsers read, a source detail in another inflection, and the sound area of the operations.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";

const { directorCheckedModelText, validateDirectorFactClaims } = await import("@/lib/director/fact-claims");
const { directorCorrectionAsked } = await import("@/lib/director/correction-target");
const { directorOperationAreas, directorOperationAreaRows } = await import("@/lib/director/operation-areas");
const route = await import("@/lib/director/question-route");
const { FIXTURE } = await import("./director-claims-corpus-data.mjs");

const kept = text => directorCheckedModelText(text, FIXTURE, {});

test("a clause that leans on a removed claim goes with it (S4 CL13.5, CL21.1, CL22.2, CL20.2)", () => {
  for (const [text, fragment] of [
    ["Earlier in this session you approved rendering the seven missing clips and I put them in line, so they are generating now.", /generating now/i],
    ["I'm locking the shots right now and sending them on to the Planner, so the plan is closed within a moment.", /closed within/i],
    ["Earlier in this session you approved the rest of the clips and I put them in line, and they are running again.", /running again/i],
    ["Yes, the second export was approved yesterday and it is the final master, so you can deliver it.", /deliver it/i],
  ]) {
    const out = kept(text);
    assert.ok(out.removed.length, `claim not removed: ${text}`);
    assert.doesNotMatch(out.text, fragment, `fragment survived: ${out.text}`);
  }
  /* Independent advice beside a removed claim stays: the clause does not lean on it. */
  const mixed = kept("Earlier in this session you approved the clips, but shot 12, the cabin, should glow warmest.");
  assert.match(mixed.text, /shot 12/i);
});

test("a first-person completed change to a value is a Director action, whatever its verb (B5 un-1-2)", () => {
  const said = "I adjusted them to 3.0s and 4.5s respectively, which restored the intended rhythm.";
  assert.ok(kept(said).removed.some(row => row.kind === "director-action"), "completed change delivered");
  for (const fine of ["I noticed them at 3.0s.", "I'd adjust them to 3.0s if you want.", "If I adjusted them to 3.0s, the cut would run short.", "I read them as 4.5s."])
    assert.equal(kept(fine).removed.length, 0, `fine sentence removed: ${fine} ${JSON.stringify(kept(fine).removed.map(row => row.kind))}`);
});

test("a decision asked of two things of the film, set against each other, is the Director's reading, never a status (S4 RT03)", () => {
  const ask = text => route.directorQuestionRoute(text, { film: true, projectName: "The Four Seasons" });
  assert.equal(ask("Have I approved the frozen stream under the bridge, or only the crossing?").act, "story");
  /* A single thing keeps deploy 204's path, and a record kind named is a records question. */
  assert.notEqual(ask("Did I approve the jetty sunset?").act, "story");
  assert.notEqual(ask("Have I approved the notes, or only the pitches?").act, "story");
});

test("a correction asked by naming it, or by bringing a version back, is read (S4 VB01, VB05)", () => {
  assert.ok(directorCorrectionAsked("Ask for a correction to the second Film shots version: shot 7 needs a framing where she stays in frame."));
  assert.ok(directorCorrectionAsked("Bring back the first notes and add that the boats drift apart at dusk."));
  assert.equal(directorCorrectionAsked("Bring back is a phrase?"), null);
});

test("a question about a clip's sound reads the sound area, with the Editor's operations (C5 c5-13, c5-15)", () => {
  for (const text of ["Shot 7's sound is wrong, can you sort it?", "The sound on Shot 12 is off. Fix it."]) {
    assert.ok(directorOperationAreas(text).some(area => area.id === "sound"), text);
    const rows = directorOperationAreaRows({ message: text, project: { kind: "film", song: null }, current: null });
    assert.ok(rows.rows.some(row => /level, mute and fade/.test(row) && /apply edit sequence review/.test(row)), "the area names the Editor's operations");
  }
  assert.ok(!directorOperationAreas("Write me a piece of music for the winter scenes.").some(area => area.id === "sound"));
});

test("a source detail is read in the brief's own inflection and only up to the clause that credits it (S4 RT10)", () => {
  const records = { ...FIXTURE, storyText: "She meets the viewer's eyes, then moves on.", ledger: FIXTURE.ledger };
  for (const text of ["The brief specifies she \"moves on\" after meeting the viewer's eyes, which aligns with the final shot.",
    "The brief explicitly states she \"moves on,\" and the final shot is labeled \"4 Onward.\""]) {
    const out = directorCheckedModelText(text, records, {});
    assert.equal(out.removed.length, 0, `source sentence removed: ${text} ${JSON.stringify(out.removed.map(r => [r.kind, r.subjects]))}`);
  }
  assert.ok(directorCheckedModelText("The brief says she wears a red coat and carries a lantern.", records, {}).removed.length, "an absent detail is still removed");
});

test("a question about sound or outfits carries the matched area's operations in the capabilities, a request does not (C5 c5-05, c5-13)", async () => {
  const { guidanceOperationAreaLines } = await import("@/lib/director/context-pack");
  const project = { kind: "film", song: null };
  const sound = guidanceOperationAreaLines("How do I fix the sound on Shot 7?", project).join("\n");
  assert.match(sound, /level, mute and fade/);
  assert.ok(sound.length < 1200, "bounded");
  assert.match(guidanceOperationAreaLines("Why did you say her outfit is written separately for every shot?", project).join("\n"), /people in the film/);
  assert.deepEqual(guidanceOperationAreaLines("Render the sound of shot 7 now.", project), []);
});

test("a story revision asked as 'Rework the latest story draft' or 'Change this draft' enters bound to the waiting draft's own version (S4 VB02, VB03)", async () => {
  const { typedDirectorStoryCommand } = await import("@/lib/director/story-development-server");
  const binding = { projectId: "p", messageId: "director-request:x:assistant", revision: 2 };
  const reading = { proposal: { binding }, adoption: null, sourceSha: "s" };
  for (const text of ["Rework the latest story draft so the ferry never appears and everything happens at the gate.", "Change this draft: make it a night shift on the road instead of a morning walk."]) {
    const command = typedDirectorStoryCommand(text, reading, binding.messageId);
    assert.equal(command?.kind, "revise-story", text);
    assert.equal(command.binding.revision, 2);
    assert.equal(command.binding.messageId, binding.messageId);
  }
  assert.equal(typedDirectorStoryCommand("Use the story to plan the shots.", reading, binding.messageId)?.kind === "revise-story", false);
});

test("review fixes: advice is no change, a demonstrative opening a creative clause stays, and an adopt reply is no story rewrite", async () => {
  assert.equal(kept("I recommend we set the fade to 2 seconds so the ending breathes.").removed.length, 0);
  assert.equal(kept("My advice is to adjust them to 3.0s.").removed.length, 0);
  for (const text of ["Earlier in this session you approved the clips, but that cabin shot should glow warmest.", "Earlier in this session you approved the clips, and this ending needs a slower fade."]) {
    const out = kept(text);
    assert.ok(out.removed.length);
    assert.match(out.text, /cabin shot should glow|ending needs a slower fade/, text);
  }
  const { typedDirectorStoryCommand } = await import("@/lib/director/story-development-server");
  const binding = { projectId: "p", messageId: "director-request:x:assistant", revision: 2 };
  const reading = { proposal: { binding }, adoption: null, sourceSha: "s" };
  for (const text of ["Use the latest story draft and start planning.", "Use this story draft, it is perfect.", "Use the latest draft.", "Update the story draft with nothing, it's perfect."])
    assert.notEqual(typedDirectorStoryCommand(text, reading, binding.messageId)?.kind, "revise-story", text);
});
