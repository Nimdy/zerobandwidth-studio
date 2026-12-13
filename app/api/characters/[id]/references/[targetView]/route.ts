import { projectRegisteredCharacterManagedReference } from "@/lib/projects/character-managed-reference-lifecycle-route-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Returns one character's managed reference view: its state, the latest candidate, its acceptance, the latest Run,
 * any newer retired candidate, and whether this machine can run the package.
 * `targetView` is `3q-left`, `3q-right`, `body` or `back` (the literal `side` and `headshot` folders take those
 * URLs), resolved to this machine's live Recipe; any other value is 404.
 * 404 for an unknown character. Re-hashes the bytes it reports; writes nothing and reconciles nothing.
 */
export const GET = projectRegisteredCharacterManagedReference;
