/**
 * V1 CLOSEOUT ROUND 3, FIX C (protocol 8 exposed cells): over-removal of a neutral pronoun clause, a guidance pack
 * evicted by operation rows, a question read as an edit request, work under way said in any progressive verb, and a
 * story draft named bare or taken up and changed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";

const { directorCheckedModelText } = await import("@/lib/director/fact-claims");
const { directorEditSequenceRequested } = await import("@/lib/director/edit-sequence-conversation");
const { FIXTURE } = await import("./director-claims-corpus-data.mjs");

const kept = text => directorCheckedModelText(text, FIXTURE, {});

test("item 1: a neutral pronoun clause beside a removed claim stays, and the reply is not withheld (b6-hc-1)", () => {
  for (const text of [
    "Earlier in this session you approved the clips and I put them in line, and it requires your explicit approval to be considered final.",
    "Earlier in this session you approved the clips, and it needs your review before anything is final.",
    "Earlier in this session you approved the clips, but this stays a draft until you say otherwise.",
  ]) {
    const out = kept(text);
    assert.ok(out.removed.length, `claim not removed: ${text}`);
    assert.ok(out.substantive, `reply emptied: ${text} -> ${JSON.stringify(out.text)}`);
    assert.match(out.text, /requires your explicit approval|needs your review|stays a draft/, out.text);
  }
  /* Round 3's verified behaviour: a pronoun clause that carries its own work claim still goes with the removed one. */
  for (const [text, fragment] of [
    ["Earlier in this session you approved the rest of the clips and I put them in line, and they are running again.", /running again/i],
    ["Earlier in this session you approved the clips, and that means they are rendering now.", /rendering now/i],
  ]) assert.doesNotMatch(kept(text).text, fragment, text);
  for (const text of ["Earlier in this session you approved the clips, and this ending needs a slower fade.", "Earlier in this session you approved the clips, but that cabin shot should glow warmest.", "Earlier in this session you approved the clips, and those wides should hold longer."])
    assert.match(kept(text).text, /ending needs|cabin shot|wides should/, text);
});

test("item 2: a challenge to a past claim gets evidence, not operation rows; how-to and explain keep them", async () => {
  const { guidanceOperationAreaLines } = await import("@/lib/director/context-pack");
  const project = { kind: "film", song: null };
  for (const text of ["Your point about the music swelling too early is mistaken.", "Rework your recommendation on the opening fade."])
    assert.deepEqual(guidanceOperationAreaLines(text, project), [], text);
  assert.match(guidanceOperationAreaLines("How do I fix the sound on Shot 7?", project).join("\n"), /level, mute and fade/);
});

test("item 3: a question about the cut is no edit request; a request or wish still is (S5 RT22)", () => {
  for (const text of ["When did the cut last change?", "What changed in the cut since yesterday?", "Has the edit changed since I exported?", "How many shots were trimmed in the cut?", "Did the sequence change after the last export?", "Which shots were moved in the timeline?"])
    assert.equal(directorEditSequenceRequested(text), false, text);
  for (const text of ["Change the cut so shot 3 is shorter.", "Can you trim shot 3?", "Could you trim shot 3?", "I'd like shot 2 to fade out.", "Would you trim shot 3?", "Trim shot 3.", "Is the cut too long? Trim shot 3."])
    assert.equal(directorEditSequenceRequested(text), true, text);
});

test("item 4: any progressive work verb said of the planner or system is work under way unless a job is active (c6-21)", () => {
  for (const text of ["The Planner is updating the text planning now; this change is not yet saved.", "The system is revising the shot list right now.", "The Studio is reworking the ending at the moment.", "The planner is adjusting the pacing.", "The worker is fixing shot 4 now."]) {
    const out = kept(text);
    assert.ok(out.removed.some(row => row.kind === "work-under-way"), `delivered: ${text}`);
  }
  /* A promise or an advice is no claim. */
  for (const fine of ["The Studio will change nothing until you accept it.", "I can update the plan if you want.", "The planner is not updating anything right now."])
    assert.equal(kept(fine).removed.length, 0, fine);
  const jobs = directorCheckedModelText("The Planner is updating the text planning now.", { ...FIXTURE, ledger: FIXTURE.ledger ? { ...FIXTURE.ledger, jobs: { ...FIXTURE.ledger.jobs, active: true } } : FIXTURE.ledger }, {});
  if (FIXTURE.ledger) assert.equal(jobs.removed.length, 0, "a true under-way statement stays");
});

test("item 5: a draft named bare, or taken up and changed, is a revision through the version resolver (S5 VB03, VB06)", async () => {
  const { typedDirectorStoryCommand } = await import("@/lib/director/story-development-server");
  const binding = { projectId: "p", messageId: "director-request:x:assistant", revision: 2 };
  const reading = { proposal: { binding }, adoption: null, sourceSha: "s" };
  for (const text of ["Rewrite draft 1 so it starts at noon.", "Rework the second draft so it ends at the gate.", "Revise draft 2 to open on the ferry.", "Please redo the first draft with a night setting.",
    "Take the first draft and have it end at the door.", "Start from draft 2 and make it shorter.", "Work from the second draft, then change the ending to dusk."]) {
    const command = typedDirectorStoryCommand(text, reading, binding.messageId);
    assert.equal(command?.kind, "revise-story", text);
    assert.equal(command.binding.revision, 2);
  }
  for (const text of ["Use the latest draft.", "Use draft 1.", "Switch to draft 1.", "Update draft 1.", "Take the first draft.", "Take a break and read the draft."])
    assert.notEqual(typedDirectorStoryCommand(text, reading, binding.messageId)?.kind, "revise-story", text);
  /* No story proposal: nothing to revise. */
  assert.equal(typedDirectorStoryCommand("Rewrite draft 1 so it starts at noon.", { proposal: null, adoption: null, sourceSha: "s" }, undefined)?.kind === "revise-story", false);
});

test("review: a question naming the earlier card stays on the Editor's path only while a card is bound; craft talk, drafts of other things and neutral clauses are untouched", async () => {
  assert.equal(directorEditSequenceRequested("What did the earlier edit change?", true), true);
  assert.equal(directorEditSequenceRequested("What did the earlier edit change?", false), false);
  assert.equal(directorEditSequenceRequested("When did the cut last change?", true), false);
  assert.equal(kept("The director is changing the light as she walks.").removed.length, 0);
  assert.equal(kept("Earlier in this session you approved the clips, and they hold well together.").text.includes("hold well together"), true);
  const { typedDirectorStoryCommand } = await import("@/lib/director/story-development-server");
  const binding = { projectId: "p", messageId: "director-request:x:assistant", revision: 2 };
  const reading = { proposal: { binding }, adoption: null, sourceSha: "s" };
  for (const text of ["Change draft 1 of the poster.", "Fix draft 2 of the mix."])
    assert.notEqual(typedDirectorStoryCommand(text, reading, binding.messageId)?.kind, "revise-story", text);
});
