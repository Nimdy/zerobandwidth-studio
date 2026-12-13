import type { Metadata } from "next";
import { ApiReferenceBrowser } from "@/components/docs/api-reference-browser";
import { readApiReference } from "@/lib/docs/api-reference";
import REFERENCE from "@/lib/docs/api-reference.generated.json" with { type: "json" };

export const metadata: Metadata = {
  title: "API reference · ZeroBandwidth Studio",
  description: "Every HTTP route the studio serves, by area, with what each handler does, read from the route files themselves.",
};

/**
 * The reference is the generated file (scripts/generate-api-reference.mjs), bundled with the build: it describes the
 * routes this build serves, so it is read once here and handed to the client page, which searches and filters it.
 */
export default function ApiReferencePage() {
  return <ApiReferenceBrowser reference={readApiReference(REFERENCE)} />;
}
