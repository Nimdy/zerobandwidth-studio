import type { Metadata } from "next";
import { StudioGuide } from "@/components/docs/studio-guide";

export const metadata: Metadata = {
  title: "Docs · ZeroBandwidth Studio",
  description: "The studio guide: how a piece goes from an idea to an exported cut, stage by stage, and what each room and tool is for.",
};

/** The studio guide. Its words are lib/docs/studio-guide.ts; the API reference is its sibling at /docs/api. */
export default function DocsPage() {
  return <StudioGuide />;
}
