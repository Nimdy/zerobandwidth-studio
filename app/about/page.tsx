import type { Metadata } from "next";
import { AboutStudio } from "@/components/about/about-studio";
import { listProjectsReadOnly } from "@/lib/projects/store";
import { aboutStudioSnapshot, UNAVAILABLE_ABOUT_STUDIO } from "@/lib/about/about-studio-data";
import { readStudioLicenceNotice } from "@/lib/about/studio-licence-server";

/* The page shows this studio's own work, read as it opens: a build-time snapshot would show the work of the day it was built. */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "About · ZeroBandwidth Studio",
  description: "Why ZeroBandwidth Studio exists, how its magic works, and the open models and tools it is built on.",
};

/**
 * The About page reads the projects through the store's read-only list (no migration, no write) and hands the client
 * page only what it shows: a few still and take references and the counts (lib/about/about-studio-data.ts). A store
 * that cannot be read is said on the page, never shown as an empty studio.
 *
 * The licence block's facts are read here too (lib/about/studio-licence-server.ts): the licence package.json declares,
 * NOTICE's copyright line and ZB_SOURCE_URL. The page claims no licence this copy does not declare.
 */
export default async function AboutPage() {
  const [studio, licence] = await Promise.all([
    listProjectsReadOnly().then(aboutStudioSnapshot, () => UNAVAILABLE_ABOUT_STUDIO),
    readStudioLicenceNotice(),
  ]);
  return <AboutStudio studio={studio} licence={licence} />;
}
