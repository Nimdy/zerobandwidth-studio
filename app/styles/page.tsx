import { StylePlayground } from "@/components/style-playground";

export const dynamic = "force-dynamic";
export const metadata = { title: "Styles · ZeroBandwidth Studio" };

/**
 * Its own page rather than a Canvas tab, and the reason is in the component:
 * Canvas's tab set projects `RESOURCE_KINDS`, and a style has none of that
 * shape -- no generated reference set, no identity source a Run binds, and it
 * reaches a render as words rather than an id. Registering it there would make
 * the descriptor claim a shape it does not have.
 */
export default function StylesPage() {
  return <StylePlayground />;
}
