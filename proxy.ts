import type { NextRequest } from "next/server";
import { refuseBrowserRequest, refuseUnboundedProxiedBody } from "./lib/server/browser-origin";

/**
 * THE BROWSER-ORIGIN CHECK FOR EVERY ROUTE AND PAGE (security A2, 2026-11-23).
 *
 * Next 16 runs this file (the `proxy` convention, formerly `middleware`) in the
 * Node.js runtime before any route or page, for every path the matcher below
 * covers. It applies the one rule in lib/server/browser-origin.ts: every
 * request must name a loopback host (or one in `ZB_ALLOWED_HOSTS`), which is
 * what stops a DNS-rebound page reading the Studio; requests without browser
 * headers (local scripts, CLI tools, automation) then pass; and a browser's
 * writes must come from the Studio's own pages with the body type the route
 * expects. It is a cross-site protection, not a login.
 *
 * Next buffers a copy of every body it hands this function and silently cuts
 * the copy at 10 MB, so a declared body over 10 MiB is refused here (413), a
 * body of unknown length is refused (411), and the upload routes whose bodies
 * are that large or not JSON are left out of the matcher. Those routes, listed
 * as `UNPROXIED_BODY_ROUTES`, call the same rule as their first statement.
 * tests/browser-origin-proxy.test.mjs holds this matcher to that list and to
 * the route tree.
 *
 * The matcher must stay one literal string: Next reads it from the source at
 * build time. It leaves out Next's static chunks, its dev endpoints, the two
 * icons, the radio shelf's tracks and, exactly anchored, the upload routes.
 */
export function proxy(request: NextRequest): Response | undefined {
  return refuseBrowserRequest(request, { bodyTypes: bodyTypesFor(request), everyRequest: true }) ?? refuseUnboundedProxiedBody(request) ?? undefined;
}

/**
 * A Server Action posts to its page with a `Next-Action` header and a body Next's
 * own client encodes as text/plain or multipart (the Studio has none today). It
 * keeps every origin check; only the JSON default does not apply to it. API
 * routes keep JSON.
 */
const SERVER_ACTION_BODY_TYPES: readonly string[] = ["text/plain", "multipart/form-data", "application/json"];

function bodyTypesFor(request: NextRequest): readonly string[] | undefined {
  const page = !new URL(request.url).pathname.startsWith("/api/");
  return page && request.headers.has("next-action") ? SERVER_ACTION_BODY_TYPES : undefined;
}

export const config = {
  matcher: [
    "/((?!_next/static/|__nextjs|favicon\\.ico$|icon\\.svg$|ZeroBandwidth_Radio/|api/(?:lab/inputs|motions|voices|comfy/upload|system/host-logs/(?:memwatch|journal)|forensics/cases/[^/]+/evidence|riemann/uploads/[^/]+/bytes|(?:characters|items|locations)/[^/]+/upload|signal/[^/]+/import-midi|projects/[^/]+/(?:song|voiceover|edit-sequence/audio|scene-builder/studio|storyboard-board/sketch-anchor|shots/[^/]+/(?:keyframe/upload|ingredients-reference-sheet)))$).*)",
  ],
};
