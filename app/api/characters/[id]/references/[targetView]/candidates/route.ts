import { issueRegisteredCharacterManagedReference } from "@/lib/projects/character-managed-reference-lifecycle-route-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Issues one immutable candidate for a managed reference view: a preview of the exact Source, intent and package a
 * Run would bind.
 * `targetView` is `3q-left`, `3q-right`, `body` or `back` (the literal `side` and `headshot` folders take those
 * URLs), resolved to this machine's live Recipe; any other value is 404.
 * Body: `{}`, or `{ seed: "another" | <integer> }` where the Recipe composes its prompt (400 where it binds a
 * fixed seed); on the klein lane also `{ exactPrompt }`, the artist's words.
 * 400 for a body it cannot parse; 404 for an unknown character; 409 when this machine cannot run the package or
 * the Source is ineligible or has drifted; 503 when the exact package is not in the catalog.
 * Returns the projection with `outcome: "issued"` (201). Writes the candidate only: no Run, receipt or GPU work.
 */
export const POST = issueRegisteredCharacterManagedReference;
