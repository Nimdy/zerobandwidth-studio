import { PageHeader } from "@/components/ui/primitives";

/* PageHeader lives with the primitives (a client module the component tests render); this is its tool-page form. */

/** A tool or library page's header: its name and a sentence, under the crumb back to Projects. */
export function PageCrumb({
  page,
  blurb,
  home = false,
}: {
  page: string;
  blurb?: string;
  /** The Projects page itself — no self-link, just the label. */
  home?: boolean;
}) {
  return <PageHeader title={page} blurb={blurb} crumb={home ? null : undefined} />;
}
