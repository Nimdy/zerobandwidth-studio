import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  STUDIO_SOURCE_URL_ENV,
  studioLicenceNotice,
  type StudioLicenceNotice,
} from "@/lib/about/studio-licence";

/**
 * The About page's licence facts, read as the page opens (lib/about/studio-licence.ts says why each comes from where
 * it does). The app runs from its source root, as the workflow catalog's template reads already assume, so
 * package.json and NOTICE are read there. A file that is missing or unreadable is simply absent: the page then claims
 * less, never more, and a licence file can never stop the page, or anything else, from loading.
 */
export async function readStudioLicenceNotice(
  root: string = process.cwd(),
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<StudioLicenceNotice> {
  const [packageText, noticeText] = await Promise.all([
    readFile(path.join(root, "package.json"), "utf8").catch(() => null),
    readFile(path.join(root, "NOTICE"), "utf8").catch(() => null),
  ]);
  let packageJson: unknown = null;
  if (packageText !== null) {
    try {
      packageJson = JSON.parse(packageText);
    } catch {
      packageJson = null;
    }
  }
  return studioLicenceNotice({ packageJson, noticeText, sourceUrl: env[STUDIO_SOURCE_URL_ENV] });
}
