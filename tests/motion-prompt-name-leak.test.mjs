import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * A character's name in the CLIP text gets sung.
 *
 * LTX 2.5 makes audio and picture together, so the motion prompt is partly a
 * lyric sheet. Measured 2026-08-26: "Bandwidth sings into the microphone"
 * produced joint audio of her singing the word *bandwidth*. The owner heard it
 * again on 2026-08-27 from the matched MSR renders.
 *
 * Nothing in the product knew. The project negative lists "lyric text", but at
 * cfg 1 a negative is NOT EVALUATED, so it has never suppressed anything; the
 * rule itself lived only in AGENTS.md, which no producer reads.
 */
const { motionPromptNameLeak, motionPromptNameMatches, projectPersonNames } =
  await import("@/lib/projects/motion-prompt-policy");

const ZERO = "9a6b262a";
const BANDWIDTH = "85aaf30e";

function project(extra = {}) {
  return {
    castDescriptors: {
      [ZERO]: { name: "Zero" },
      [BANDWIDTH]: { name: "Bandwidth" },
    },
    ...extra,
  };
}

const shot = (extra = {}) => ({ id: "s1", castMemberIds: [ZERO, BANDWIDTH], ...extra });

test("the prompt that was actually sung is caught", () => {
  const leak = motionPromptNameLeak(
    project(),
    shot({
      motionPrompt:
        "Zero works the deck, nodding on the beat. Bandwidth sings into the microphone "
        + "and gestures out to the crowd.",
    }),
  );
  assert.ok(leak, "the measured prompt must raise the advisory");
  assert.equal(leak.code, "motion-prompt-names-character");
  assert.deepEqual(leak.names, ["Zero", "Bandwidth"], "in the order they appear in the text");
  assert.match(leak.message, /SUNG/, "the cost must be named, not implied");
  assert.match(leak.message, /the singer|the DJ/, "and the fix offered in the same breath");
});

test("it tells the producer to keep the name in the KEYFRAME text", () => {
  /*
   * The rule is ASYMMETRIC and this is the half that is easy to get wrong. The
   * conditioned Qwen lane binds rawPrompt verbatim and NEEDS the name to put the
   * person in frame -- that is what `prompt-omits-person` exists to enforce. An
   * advisory that said "take the name out of your prompts" would send a producer
   * to break the other lane.
   */
  const leak = motionPromptNameLeak(project(), shot({ motionPrompt: "Bandwidth sings." }));
  assert.match(leak.message, /keyframe text/i);
  assert.doesNotMatch(leak.message, /remove the name from your prompts/i);
});

test("a clip text that names the ROLE instead raises nothing", () => {
  // The advice must actually clear the advisory, or it is not advice.
  assert.equal(
    motionPromptNameLeak(
      project(),
      shot({ motionPrompt: "The DJ works the deck. The singer sings into the microphone." }),
    ),
    null,
  );
});

test("a shot with no separate motion prompt is never warned about", () => {
  /*
   * `resolvedLtxMotionPrompt` falls back to the keyframe prompt for legacy
   * Shots, and THAT is the one case where a name in the clip text is correct --
   * one string is doing both jobs. Reading the resolved value here would tell a
   * producer to delete the name their keyframe needs.
   */
  assert.equal(motionPromptNameLeak(project(), shot({ motionPrompt: null, prompt: "Zero sings." })), null);
  assert.equal(motionPromptNameLeak(project(), shot({ motionPrompt: "   " })), null);
});

test("an UNCAST shot is still warned: the audio does not care who is bound", () => {
  // The likeliest accident. A name reaches the audio track whether or not that
  // character is attached to this shot.
  const leak = motionPromptNameLeak(
    project(),
    shot({ castMemberIds: [], motionPrompt: "Bandwidth steps into the light." }),
  );
  assert.ok(leak);
  assert.deepEqual(leak.names, ["Bandwidth"]);
});

test("matching is word-boundary, so a name inside another word does not fire", () => {
  assert.deepEqual(motionPromptNameMatches("The bandwidthmeter flickers.", ["Bandwidth"]), []);
  assert.deepEqual(motionPromptNameMatches("bandwidth, low and cold", ["Bandwidth"]), ["Bandwidth"]);
});

test("a longer name wins over a shorter one it contains", () => {
  // "Zero Cool" must be reported as itself, not as "Zero", or the producer is
  // told to fix a name that is not in their text.
  assert.deepEqual(
    motionPromptNameMatches("Zero Cool leans in.", ["Zero", "Zero Cool"]),
    ["Zero Cool"],
  );
});

test("names under three characters are ignored, following the storyboard matcher", () => {
  assert.deepEqual(motionPromptNameMatches("An ox in the road.", ["Ox"]), []);
});

test("the project's whole cast is considered, not only this shot's", () => {
  const names = projectPersonNames(project(), shot({ castMemberIds: [] }));
  assert.deepEqual([...names].sort(), ["Bandwidth", "Zero"]);
});
