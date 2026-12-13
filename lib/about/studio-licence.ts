/**
 * THE ABOUT PAGE'S LICENCE BLOCK (2026-11-23): what licence this copy of the studio declares, where its source is,
 * and how to reach the people behind it, without claiming more than the copy itself says.
 *
 * The page used to say "ZeroBandwidth Studio is open source under the GNU AGPL-3.0" while the repository carried no
 * licence at all: the AGPL-3.0-only LICENSE waits in PR #118 on an owner decision. So the claim is read, not written:
 *
 *   - the licence is the SPDX id `package.json` declares (PR #118 adds `"license": "AGPL-3.0-only"` beside LICENSE);
 *     with none declared the page says it claims none;
 *   - the copyright line is NOTICE's own first "Copyright" line, verbatim, never composed here;
 *   - the source link is ZB_SOURCE_URL, set by whoever runs the copy. There is no public repository yet and no
 *     address is invented for one. AGPL section 13 asks a modified copy offered over a network to offer its source,
 *     and this is where its operator says where that is;
 *   - the contact channels have no email address: commercial-licence and trademark requests are GitHub issues (the
 *     templates in .github/ISSUE_TEMPLATE), and security problems go through GitHub's private vulnerability
 *     reporting (SECURITY.md). Their links are derived from ZB_SOURCE_URL only when it names a GitHub repository.
 *
 * Pure and client-safe: lib/about/studio-licence-server.ts reads the files and the environment and hands this module
 * plain text.
 */

/** The environment variable naming where this copy's source code is published. */
export const STUDIO_SOURCE_URL_ENV = "ZB_SOURCE_URL";

/** The licence text itself, at the Free Software Foundation. */
export const AGPL_3_0_TEXT_URL = "https://www.gnu.org/licenses/agpl-3.0.html";

/** The issue templates in .github/ISSUE_TEMPLATE, by file name, as GitHub's `template` query parameter takes them. */
export const STUDIO_ISSUE_TEMPLATES = Object.freeze({
  commercialLicence: "commercial-licence.yml",
  trademarkUse: "trademark-use.yml",
});

/** The GitHub channels of the repository ZB_SOURCE_URL names. */
export interface StudioGithubChannels {
  readonly repository: string;
  readonly commercialLicence: string;
  readonly trademarkUse: string;
  readonly securityReport: string;
}

export type StudioSource =
  | { readonly kind: "unset" }
  | { readonly kind: "invalid" }
  | { readonly kind: "url"; readonly url: string; readonly github: StudioGithubChannels | null };

export interface StudioLicenceNotice {
  /** The SPDX licence id this copy's package.json declares, or null when it declares none. */
  readonly licence: string | null;
  /** NOTICE's first "Copyright" line, verbatim, or null when there is no NOTICE or no such line. */
  readonly copyright: string | null;
  readonly source: StudioSource;
}

const UNSET: StudioSource = Object.freeze({ kind: "unset" });
const INVALID: StudioSource = Object.freeze({ kind: "invalid" });

/** What the page shows when nothing could be read: no licence claimed, no source named. */
export const UNDECLARED_STUDIO_LICENCE: StudioLicenceNotice = Object.freeze({
  licence: null,
  copyright: null,
  source: UNSET,
});

/** The SPDX id package.json's `license` field declares, or null. */
export function declaredStudioLicence(packageJson: unknown): string | null {
  if (!packageJson || typeof packageJson !== "object" || Array.isArray(packageJson)) return null;
  const licence = (packageJson as { license?: unknown }).license;
  if (typeof licence !== "string") return null;
  const trimmed = licence.trim();
  return trimmed.length > 0 && trimmed.length <= 200 ? trimmed : null;
}

/** NOTICE's first line that begins "Copyright", verbatim and trimmed, or null. */
export function noticeCopyrightLine(noticeText: string | null): string | null {
  if (typeof noticeText !== "string") return null;
  const line = noticeText.split(/\r?\n/).map((candidate) => candidate.trim()).find((candidate) => /^copyright\b/i.test(candidate));
  return line && line.length <= 300 ? line : null;
}

/**
 * ZB_SOURCE_URL as the page may link it. Only an http(s) address is a link; anything else is said to be invalid
 * rather than rendered as an href. A github.com address that names a repository also yields that repository's issue
 * templates and private vulnerability report form, by GitHub's own URL scheme.
 */
export function studioSource(value: string | undefined | null): StudioSource {
  if (typeof value !== "string" || value.trim() === "") return UNSET;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return INVALID;
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password || !url.hostname) return INVALID;
  const href = url.toString();
  return Object.freeze({ kind: "url" as const, url: href, github: githubChannels(url) });
}

function githubChannels(url: URL): StudioGithubChannels | null {
  if (url.hostname !== "github.com" && url.hostname !== "www.github.com") return null;
  const [owner, rawRepository] = url.pathname.split("/").filter(Boolean);
  const repository = rawRepository?.replace(/\.git$/i, "");
  const name = /^[A-Za-z0-9_.-]+$/;
  if (!owner || !repository || !name.test(owner) || !name.test(repository)) return null;
  const base = `https://github.com/${owner}/${repository}`;
  return Object.freeze({
    repository: base,
    commercialLicence: `${base}/issues/new?template=${STUDIO_ISSUE_TEMPLATES.commercialLicence}`,
    trademarkUse: `${base}/issues/new?template=${STUDIO_ISSUE_TEMPLATES.trademarkUse}`,
    securityReport: `${base}/security/advisories/new`,
  });
}

/** The licence block's facts, from the plain text the server read. */
export function studioLicenceNotice(input: {
  readonly packageJson: unknown;
  readonly noticeText: string | null;
  readonly sourceUrl: string | undefined | null;
}): StudioLicenceNotice {
  return Object.freeze({
    licence: declaredStudioLicence(input.packageJson),
    copyright: noticeCopyrightLine(input.noticeText),
    source: studioSource(input.sourceUrl),
  });
}
