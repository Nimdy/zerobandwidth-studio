import "server-only";

import { getCharacter } from "@/lib/projects/character-store";
import {
  assertCharacterManagedReferenceRecipeForTarget,
  type CharacterManagedReferenceEngine,
  type CharacterManagedReferenceRecipe,
} from "@/lib/projects/character-managed-reference-recipe";
import { hostCharacterManagedReferenceEngine } from "@/lib/projects/character-managed-reference-host-server";
import {
  characterManagedReferenceAcceptanceProof,
  type CharacterManagedReferenceCandidateIssueRequest,
} from "@/lib/projects/character-managed-reference-candidate";
import { characterManagedReferenceRunAuthorizationProof } from "@/lib/projects/character-managed-reference-run-authorization";
import {
  acceptCharacterManagedReferenceCandidate,
  issueCharacterManagedReferenceCandidate,
  projectCharacterManagedReferenceCandidate,
} from "@/lib/projects/character-managed-reference-candidate-server";
import { admitCharacterManagedReferenceWorkflowPackage } from "@/lib/projects/character-managed-reference-workflow-package-server";
import {
  characterManagedReferenceFirstIssueRequest,
  characterManagedReferenceImageOne,
  characterManagedReferenceSourceReady,
} from "@/lib/projects/character-source";
import type { Character } from "@/lib/projects/types";

/**
 * THE TURNAROUND (2026-09-04): the views a still needs beside the headshot.
 *
 * The owner, on the first cast stills: "the char when it was created didn't
 * have the other views... back front side full body... they all look flat and
 * the 3 shot is side [wrong]", and: "the AI Director should also let the user
 * know this once the char draft is approved." A character made official from
 * a proof has a headshot and nothing else; the still lane draws his profile
 * and his back from whatever it has. The studio's managed-reference lifecycle
 * makes the views (issue a candidate, accept it, run it, the artist reviews it,
 * adopt), and it enforces its own order: the Side and the Back need an adopted
 * Full Body first as the wardrobe and silhouette authority.
 *
 * This function does the machine's half for the NEXT view the character
 * lacks: issue, accept, admit the Run. The review and the adoption stay the
 * artist's, in the studio's workbench; a view whose turn has not come is
 * reported as WAITING in this function's own words, never forced. Call it
 * again after a review to advance. No lifecycle rule lives here.
 *
 * THE ORDER, AND WHY ONE VIEW PER PRESS (2026-09-05). The Full Body comes
 * first: the Side and the Back bind the reviewed Full Body as Image 1
 * (`characterManagedReferenceImageOne`); from a headshot alone they invented
 * the body, and on a human the wardrobe (Bandwidth's Backs of 2026-09-05).
 * Then ONE turn per press: adopting a view bumps the character's revision,
 * and the 2026-07-15 freshness rule stales every candidate issued before it,
 * so a Back issued in the same press as the Side would be thrown away when
 * the Side is adopted. A turn drawn from the body draws its seed
 * (`characterManagedReferenceFirstIssueRequest`): the fixed seed copied the
 * pose. And before issuing, RECONNECT: a Run already active, or a result
 * that awaits the artist's review, is reported, never superseded by a fresh
 * candidate; a failed Run is re-issued on its own recorded seed, so the
 * replay the seed lane exists for is not lost to an infrastructure failure.
 */
/*
 * A CHARACTER MADE FROM A FULL-BODY PICK (#169, 2026-09-15) has a front and
 * no headshot: its source is the whole figure. Its Headshot is made from the
 * front (the Headshot recipe's own source rule) after the Full Body, and the
 * artist confirms it as the identity source before the Side and the Back,
 * because a re-selection makes every candidate issued before it stale.
 */
export const CHARACTER_TURNAROUND_VIEWS = ["body", "headshot", "side", "back"] as const;
export type CharacterTurnaroundView = (typeof CHARACTER_TURNAROUND_VIEWS)[number];

/*
 * THE MACHINE'S OWN LANE (2026-09-28). This map used to bind the four Qwen
 * definitions by name, so on the DGX Spark every press issued and accepted a
 * Qwen candidate the Spark then refused to run. The views now resolve through
 * the shared resolver for the engine this machine draws with: Qwen on the
 * 5090, exactly as before; klein on the Spark.
 */
function recipeFor(view: CharacterTurnaroundView, engine: CharacterManagedReferenceEngine): CharacterManagedReferenceRecipe {
  return assertCharacterManagedReferenceRecipeForTarget(view, engine);
}

const VIEW_NAME: Record<CharacterTurnaroundView, string> = { body: "Full Body", headshot: "Headshot", side: "Side", back: "Back" };

/** Whether the character's selected source is its full-body front. */
export function characterSourcedFromFront(character: Pick<Character, "sourceArtifact"> | null | undefined): boolean {
  return character?.sourceArtifact?.selectedFrom?.view === "front";
}

/** The views a character still lacks, in the order the lifecycle can make them. The Headshot is one only for a character sourced from its front. */
export function characterTurnaroundMissing(character: Pick<Character, "views" | "sourceArtifact"> | null | undefined): CharacterTurnaroundView[] {
  const fromFront = characterSourcedFromFront(character);
  return CHARACTER_TURNAROUND_VIEWS.filter((view) => {
    if (view === "headshot" && !fromFront) return false;
    const ref = character?.views?.[view] ?? null;
    return !ref || typeof ref.filename !== "string" || ref.filename.length === 0;
  });
}

export interface CharacterTurnaroundOutcome {
  readonly outcome: "no-character" | "complete" | "advanced";
  readonly present: readonly CharacterTurnaroundView[];
  readonly queued: readonly { readonly view: CharacterTurnaroundView; readonly runId: string; readonly candidateId: string }[];
  readonly waiting: readonly { readonly view: CharacterTurnaroundView; readonly reason: string }[];
}

export interface CharacterTurnaroundDependencies {
  readonly getCharacter: typeof getCharacter;
  /** The current lifecycle state of one view, read before anything is issued (null when the character is gone). */
  readonly project: (definition: CharacterManagedReferenceRecipe, characterId: string) => Promise<{
    readonly state: string;
    readonly candidate: {
      readonly id: string;
      readonly recipe?: { readonly promptOrigin?: string };
      readonly intent?: { readonly seed?: number; readonly exactPrompt?: string };
    } | null;
    readonly run: { readonly status: string } | null;
  } | null>;
  readonly issue: (definition: CharacterManagedReferenceRecipe, characterId: string, request?: CharacterManagedReferenceCandidateIssueRequest) => Promise<{ readonly candidate: { readonly id: string } | null }>;
  readonly accept: (definition: CharacterManagedReferenceRecipe, characterId: string, proof: ReturnType<typeof characterManagedReferenceAcceptanceProof>) => Promise<{ readonly acceptance: unknown }>;
  readonly admit: (definition: CharacterManagedReferenceRecipe, input: { readonly characterId: string; readonly candidateId: string; readonly authorization: ReturnType<typeof characterManagedReferenceRunAuthorizationProof> }) => Promise<{ readonly runId: string }>;
  /** The engine this machine draws managed views with (the host's; fixed in tests). */
  readonly engine: () => CharacterManagedReferenceEngine;
}

const DEPENDENCIES: CharacterTurnaroundDependencies = {
  getCharacter,
  project: (definition, characterId) => projectCharacterManagedReferenceCandidate(definition, characterId),
  issue: async (definition, characterId, request) => {
    const issued = await issueCharacterManagedReferenceCandidate(definition, characterId, {}, request);
    return { candidate: (issued as { candidate?: { id: string } | null }).candidate ?? null };
  },
  accept: async (definition, characterId, proof) => {
    const accepted = await acceptCharacterManagedReferenceCandidate(definition, characterId, proof);
    return { acceptance: (accepted as { acceptance?: unknown }).acceptance ?? null };
  },
  admit: (definition, input) => admitCharacterManagedReferenceWorkflowPackage(definition, input),
  engine: hostCharacterManagedReferenceEngine,
};

export async function makeCharacterTurnaround(
  characterId: string,
  dependencyOverrides: Partial<CharacterTurnaroundDependencies> = {},
): Promise<CharacterTurnaroundOutcome> {
  const deps = { ...DEPENDENCIES, ...dependencyOverrides };
  const character = await deps.getCharacter(characterId);
  if (!character) return { outcome: "no-character", present: [], queued: [], waiting: [] };
  const missing = characterTurnaroundMissing(character);
  /* The Headshot is a turnaround view only for a character sourced from its front; for any other it is the source itself. */
  const present = CHARACTER_TURNAROUND_VIEWS.filter((view) => !missing.includes(view) && (view !== "headshot" || (characterSourcedFromFront(character) && Boolean(character.views?.headshot))));
  if (missing.length === 0) return { outcome: "complete", present, queued: [], waiting: [] };
  const queued: { view: CharacterTurnaroundView; runId: string; candidateId: string }[] = [];
  const waiting: { view: CharacterTurnaroundView; reason: string }[] = [];
  const ACTIVE = new Set(["admitting", "queued", "claimed", "running"]);
  const engine = deps.engine();
  // One view per press, in the lifecycle's order; the rest wait with the reason.
  const next = missing[0];
  for (const view of missing) {
    if (view !== next) {
      waiting.push({
        view,
        reason: next === "body"
          ? "the Full Body comes first; review and adopt it in the studio, then say the word again"
          : next === "headshot"
            ? "the Headshot comes first; review and adopt it in the studio, confirm it as the identity source, then say the word again"
            : `the ${VIEW_NAME[next]} comes first; adopting it changes the record, so say the word again for the ${VIEW_NAME[view]}`,
      });
      continue;
    }
    const definition = recipeFor(view, engine);
    /* A full-body front turns once its Headshot is the confirmed identity: confirming later would stale this candidate. */
    if ((view === "side" || view === "back") && characterSourcedFromFront(character) && character.views?.headshot) {
      waiting.push({ view, reason: "confirm the adopted Headshot as the identity source in the studio first; confirming changes the record, so the turns wait for it" });
      continue;
    }
    if (
      view === "body"
      && definition.sourceRule.fullBodyAuthority === "reviewed-or-upload"
      && !characterManagedReferenceSourceReady(definition, character)
    ) {
      // The klein Full Body re-draws a full-body picture; from a headshot it would invent one (2026-09-28).
      waiting.push({ view, reason: "this machine draws the Full Body from a full-body picture of the character; upload a Front Full-Body picture in the studio, then say the word again" });
      continue;
    }
    if (view === "side" || view === "back") {
      // A turn is drawn from the reviewed Full Body. On the 5090 an UPLOADED
      // body carries no provenance and is not bound by itself; the artist
      // selects it. The klein set binds the artist's uploaded body by its
      // bytes (2026-09-28), so there it is enough that one is uploaded.
      const imageOne = characterManagedReferenceImageOne(definition, character);
      const klein = definition.sourceRule.fullBodyAuthority === "reviewed-or-upload";
      const ready = klein
        // The klein rule turns the whole figure: a Full Body (reviewed or uploaded) or a full-body front.
        ? characterManagedReferenceSourceReady(definition, character)
        : !!imageOne && imageOne.selectedFrom.view === "body";
      if (!ready) {
        waiting.push({
          view,
          reason: klein
            ? "this machine turns a full-body picture; upload a Front Full-Body picture in the studio, then say the word again"
            : "the Full Body is uploaded, not reviewed; select it as the source in the studio, then say the word again",
        });
        continue;
      }
    }
    try {
      const current = await deps.project(definition, characterId);
      if (current?.run && ACTIVE.has(current.run.status)) {
        waiting.push({ view, reason: "a Run is already active; wait for it to settle" });
        continue;
      }
      if (current?.run?.status === "succeeded" && current.state === "accepted") {
        waiting.push({ view, reason: "a result awaits your review in the studio" });
        continue;
      }
      const seedRequest: CharacterManagedReferenceCandidateIssueRequest | undefined =
        current?.run?.status === "failed" && typeof current.candidate?.intent?.seed === "number"
          ? { seed: current.candidate.intent.seed }
          : characterManagedReferenceFirstIssueRequest(definition, character);
      /*
       * THE ARTIST'S WORDS ARE CARRIED, NEVER WRITTEN (2026-09-28). This runs
       * unattended, and nothing unattended may compose a render instruction
       * (AGENTS.md). But a view whose latest candidate carries the artist's
       * edited words must not be re-issued on the Recipe default either: that
       * is the human-legs wording the artist replaced, put back without a
       * word. So the only words this ever sends are copied, byte for byte,
       * from an "artist-edited" candidate; otherwise it sends none and the
       * Recipe's default is bound, as before.
       */
      const artistWords = current?.candidate?.recipe?.promptOrigin === "artist-edited"
        && typeof current.candidate.intent?.exactPrompt === "string"
        ? current.candidate.intent.exactPrompt
        : undefined;
      const request: CharacterManagedReferenceCandidateIssueRequest | undefined = artistWords === undefined
        ? seedRequest
        : { ...(seedRequest ?? {}), exactPrompt: artistWords };
      const issued = await deps.issue(definition, characterId, request);
      const candidate = issued.candidate;
      if (!candidate) { waiting.push({ view, reason: "no candidate was issued" }); continue; }
      const accepted = await deps.accept(definition, characterId, characterManagedReferenceAcceptanceProof(candidate as Parameters<typeof characterManagedReferenceAcceptanceProof>[0]));
      const acceptance = accepted.acceptance as Parameters<typeof characterManagedReferenceRunAuthorizationProof>[2] | null;
      if (!acceptance) { waiting.push({ view, reason: "the candidate was not accepted" }); continue; }
      const authorization = characterManagedReferenceRunAuthorizationProof(definition, candidate as Parameters<typeof characterManagedReferenceRunAuthorizationProof>[1], acceptance);
      const admitted = await deps.admit(definition, { characterId, candidateId: candidate.id, authorization });
      queued.push({ view, runId: admitted.runId, candidateId: candidate.id });
    } catch (error) {
      /*
       * THE LIFECYCLE'S OWN REFUSALS, in its words: a Source Artifact not
       * selected, a pending render on the Image 1 view, a Run already active.
       * Each is the next step waiting on the artist or the GPU, not a fault.
       */
      waiting.push({ view, reason: error instanceof Error && error.message ? error.message : "could not be started" });
    }
  }
  return { outcome: "advanced", present, queued, waiting };
}
