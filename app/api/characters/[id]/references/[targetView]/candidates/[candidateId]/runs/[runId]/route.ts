import { projectRegisteredCharacterManagedReferenceRun } from "@/lib/projects/character-managed-reference-lifecycle-route-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Reads one managed reference Run's output and its Human Review evidence.
 * `targetView` is `3q-left`, `3q-right`, `body` or `back` (the literal `side` and `headshot` folders take those
 * URLs), resolved to this machine's live Recipe; any other value is 404.
 * Returns the Run's immutable output candidate: its output receipt, a content-addressed `output.href`, the Human
 * Review protocol and any recorded review, with `status` `awaiting-human-review` or `reviewed`.
 * 404 when the Run or its output is not found; 409 when the receipt or review evidence does not match.
 * Records no review; writes nothing.
 */
export const GET = projectRegisteredCharacterManagedReferenceRun;
