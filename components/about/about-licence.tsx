"use client";

import type { ReactNode } from "react";
import { Icon } from "@/components/ui/icon";
import {
  AGPL_3_0_TEXT_URL,
  STUDIO_SOURCE_URL_ENV,
  type StudioLicenceNotice,
} from "@/lib/about/studio-licence";

/**
 * THE LICENCE BLOCK UNDER THE SIGN-OFF (2026-11-23). It says only what this copy declares (lib/about/studio-licence.ts):
 * a licence from package.json, a copyright line from NOTICE, a source link from ZB_SOURCE_URL. With no licence
 * declared it says it claims none. The contact channels carry no email address: GitHub issues for commercial-licence and
 * trademark requests, GitHub's private vulnerability reporting for security problems, linked only when the source link
 * names a GitHub repository and otherwise said in words.
 */

const EXTERNAL = { target: "_blank", rel: "noopener noreferrer" } as const;
const LINK = "focusable inline-flex items-center gap-1.5 font-semibold text-fg/85 underline-offset-4 transition hover:text-accent hover:underline";
const AGPL = "AGPL-3.0-only";

function Out({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} {...EXTERNAL} className={LINK}>
      {children}
      <Icon name="external" size={12} className="shrink-0 opacity-70" />
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

/*
 * The AGPL covers the studio's ORIGINAL code, as NOTICE, LICENSING.md and the README say: parts of the source keep
 * their own licences, and Lightricks' LTX workflow graphs among them are source-available, not open source. So the
 * notice scopes the claim to the original code and says the rest keeps its terms, never "the studio is free software".
 */
function licenceWords(licence: string | null): string {
  if (licence === null) {
    return "This copy of ZeroBandwidth Studio does not declare a licence yet, so this page claims none. Every project named on this page keeps its own licence and terms.";
  }
  const terms = licence === AGPL
    ? "ZeroBandwidth Studio's original code is free software: you may share and change it under the GNU Affero General Public License, version 3 only (AGPL-3.0-only). It comes with no warranty, to the extent the law allows."
    : `This copy of ZeroBandwidth Studio declares its licence as ${licence}.`;
  return `${terms} Parts of its source keep their own licences, some of them source-available rather than open source, and so do the projects named on this page and the models the studio runs: LICENSING.md and THIRD_PARTY_NOTICES.md in its source list them.`;
}

export function AboutLicence({ notice }: { notice: StudioLicenceNotice }) {
  const { licence, copyright, source } = notice;
  const github = source.kind === "url" ? source.github : null;
  const declared = licence !== null;
  return (
    <div data-about-licence={licence ?? "undeclared"} className="mx-auto mt-8 max-w-2xl space-y-3 text-sm leading-relaxed text-muted">
      <p>{licenceWords(licence)}</p>
      {declared && copyright && <p data-about-copyright>{copyright}</p>}
      <p data-about-source={source.kind}>
        {source.kind === "url" ? (
          <>Source code of this copy: <Out href={source.url}>{source.url.replace(/^https?:\/\//, "").replace(/\/$/, "")}</Out></>
        ) : source.kind === "invalid" ? (
          `${STUDIO_SOURCE_URL_ENV} is set, but not to an http(s) address, so no source link is shown.`
        ) : (
          `Whoever runs this copy can show where its source code lives by setting ${STUDIO_SOURCE_URL_ENV}.`
        )}
      </p>
      <ul data-about-contact={github ? "github" : "words"} className="flex flex-wrap justify-center gap-x-5 gap-y-2">
        {licence === AGPL && <li><Out href={AGPL_3_0_TEXT_URL}>Read the AGPL-3.0</Out></li>}
        {github ? (
          <>
            {declared && <li><Out href={github.commercialLicence}>Ask for a commercial licence</Out></li>}
            {declared && <li><Out href={github.trademarkUse}>Ask to use the names or characters</Out></li>}
            <li><Out href={github.securityReport}>Report a security problem privately</Out></li>
          </>
        ) : (
          <li>
            {declared ? "Commercial licences and permission to use the names or characters are asked for in a GitHub issue in the project's repository. " : ""}
            Security problems are reported privately through the project repository&apos;s GitHub private vulnerability reporting, never in a public issue.
          </li>
        )}
      </ul>
    </div>
  );
}
