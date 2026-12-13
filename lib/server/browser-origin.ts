/**
 * WHICH BROWSER PAGES MAY CHANGE THE STUDIO (security A1, 2026-11-23).
 *
 * The Studio is a local, single-operator app with no login. Its write routes
 * read any body they are sent, and a page on an unrelated website, open in the
 * owner's browser while the SSH tunnel is up, can send a simple cross-site POST
 * (text/plain, a form, multipart) that needs no CORS preflight, so CORS alone
 * never stopped it. A page that rebinds its own DNS name to 127.0.0.1 is worse:
 * the browser then treats the Studio as that page's own origin, so a plain
 * same-origin check passes it, for reads as well as writes.
 *
 * This is the one rule for both, used by the root `proxy.ts` (every route and
 * page) and, first thing, by the few upload routes the proxy must not touch
 * (`UNPROXIED_BODY_ROUTES` below). It judges where a request says it is going and
 * what a BROWSER says about where it came from:
 *
 *   1. EVERY request the proxy sees, and every read of an unproxied route
 *      (`everyRequest`), must name the Studio by a loopback host (`localhost`,
 *      `127.0.0.1`, `[::1]`) or one listed in `ZB_ALLOWED_HOSTS`, whatever its
 *      method and whatever headers it carries. That is what closes DNS
 *      rebinding, for reads as well as writes: a rebound page's Host carries the
 *      attacker's own name. It cannot hang on the browser headers, because a
 *      browser sends no Fetch Metadata to a plain-HTTP page that is not loopback,
 *      so a rebound same-origin GET carries Host and Referer and nothing else
 *      (measured on the Spark with headless Chromium 149, 2026-11-23).
 *   2. A request with neither `Origin` nor `Sec-Fetch-Site` is then not a browser
 *      request, and passes: curl, Python's urllib, Node's fetch and Node's
 *      WebSocket send neither (measured 2026-11-23). Local scripts, the CLI
 *      tools and automation that address the Studio by a loopback name keep
 *      working without any change.
 *   3. A browser's GET, HEAD and OPTIONS then pass.
 *   4. Any other method must come from the same origin: `Sec-Fetch-Site`
 *      `same-origin` or `none` (or absent), an `Origin` that is neither `null`
 *      nor unreadable, and that `Origin` equal to the scheme of the request plus
 *      the Host the browser sent. `X-Forwarded-*` is never read.
 *   5. A browser request that carries a body must declare one of the media
 *      types the route accepts (JSON unless the route says otherwise).
 *
 * WHAT THIS IS NOT. It is not a login and not authorization: anything that can
 * reach the port without a browser (any local process, anyone on a network the
 * port is exposed to) is not stopped by it, and it says nothing about who is at
 * the keyboard. It only keeps OTHER WEBSITES, open in the same browser, from
 * driving the Studio. The refusal sentences say so.
 *
 * PURE ON PURPOSE. No `server-only`, no Node built-ins and no imports at all, so
 * the proxy bundle, the route bundles and the forensic boundary
 * (`lib/forensics/http.ts`, which delegates here and keeps its stricter content
 * rules and its own words) can all load the same code.
 */

/** Why a browser request was refused. The forensic boundary maps these onto its own sentences. */
export type BrowserRefusalCode =
  | "host-invalid"
  | "host-not-allowed"
  | "cross-site"
  | "same-site"
  | "unknown-site"
  | "origin-null"
  | "origin-invalid"
  | "cross-origin"
  | "media-type";

export type BrowserRequestVerdict =
  | { readonly ok: true }
  | {
    readonly ok: false;
    readonly status: 403 | 415;
    readonly code: BrowserRefusalCode;
    readonly message: string;
  };

export interface BrowserRequestPolicy {
  /**
   * The media types a browser-marked body may carry: exact (`application/json`)
   * or a whole family (`video/*`). Default: JSON only. `null` leaves the body
   * type to the caller, which must then check it for every client (the forensic
   * boundary does, in its own words).
   */
  readonly bodyTypes?: readonly string[] | null;
  /** Host names a browser request may use. Default: `allowedHostnames()` of this process. */
  readonly allowedHosts?: readonly string[];
  /** Judge as a write whatever the method says (the forensic mutation helper). */
  readonly unsafe?: boolean;
  /**
   * Apply rule 1 to every request, browser headers or not. The proxy passes it for every route and page, and the
   * unproxied routes' reads pass it, because a rebound page's same-origin read carries no browser headers (rule 1).
   * Left off, only browser-marked requests are held to it: a write handler, whose browser writes always carry Origin.
   */
  readonly everyRequest?: boolean;
}

export const JSON_MEDIA_TYPE = "application/json";
export const MULTIPART_MEDIA_TYPE = "multipart/form-data";
export const LOOPBACK_HOSTNAMES: readonly string[] = Object.freeze(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Next buffers a copy of every request body the proxy sees and silently cuts it
 * at `experimental.proxyClientMaxBodySize`, 10 MB by default
 * (next/dist/server/body-streams.js). The proxy refuses a larger declared body
 * outright (413) instead, so a route can never parse a truncated one.
 */
export const PROXY_BODY_LIMIT_BYTES = 10 * 1024 * 1024;

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
/** The Host syntax the forensic boundary has always required (letters, digits, dots, colons, brackets, hyphens). */
const HOST_SYNTAX = /^[a-zA-Z0-9.:[\]-]+$/;

const NOT_A_LOGIN = "This check keeps other websites from using your browser to drive the Studio; it is not a login.";

const REFUSALS: Readonly<Record<Exclude<BrowserRefusalCode, "media-type">, string>> = {
  "host-invalid": `The Studio refused this browser request because its Host header could not be read. ${NOT_A_LOGIN}`,
  "host-not-allowed": "The Studio answers a browser only at localhost, 127.0.0.1 or [::1], or at a host name listed in "
    + `ZB_ALLOWED_HOSTS, and this request named another host, which is what a DNS-rebinding page does. ${NOT_A_LOGIN}`,
  "cross-site": `The Studio refused this change because it came from a page on another website. ${NOT_A_LOGIN}`,
  "same-site": "The Studio refused this change because it came from another page on this machine (a different port), "
    + `not from the Studio's own pages. ${NOT_A_LOGIN}`,
  "unknown-site": `The Studio refused this change because the browser did not say it came from the Studio's own pages. ${NOT_A_LOGIN}`,
  "origin-null": `The Studio refused this change because the browser hid the page it came from (Origin: null). ${NOT_A_LOGIN}`,
  "origin-invalid": `The Studio refused this change because its Origin header could not be read. ${NOT_A_LOGIN}`,
  "cross-origin": "The Studio refused this change because it came from a different address than the one the browser "
    + `used to open the Studio. ${NOT_A_LOGIN}`,
};

const OK: BrowserRequestVerdict = Object.freeze({ ok: true });

function refusal(code: Exclude<BrowserRefusalCode, "media-type">): BrowserRequestVerdict {
  return { ok: false, status: 403, code, message: REFUSALS[code] };
}

function mediaTypeRefusal(bodyTypes: readonly string[]): BrowserRequestVerdict {
  return {
    ok: false,
    status: 415,
    code: "media-type",
    message: `The Studio refused this browser request because its body was not sent as ${bodyTypes.join(" or ")}. ${NOT_A_LOGIN}`,
  };
}

/** True when the request carries the headers only a browser sends: `Origin` or `Sec-Fetch-Site`. */
export function browserMarked(request: Request): boolean {
  return request.headers.get("origin") !== null || request.headers.get("sec-fetch-site") !== null;
}

function processEnv(): Readonly<Record<string, string | undefined>> {
  return (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
}

/** One `ZB_ALLOWED_HOSTS` entry as a URL hostname (`myhost`, `192.0.2.5`, `[2001:db8::1]`), or null when unreadable. */
function hostnameOf(entry: string): string | null {
  const value = entry.trim().toLowerCase();
  if (!value || !HOST_SYNTAX.test(value)) return null;
  for (const candidate of [value, `[${value}]`]) {
    try {
      return new URL(`http://${candidate}`).hostname;
    } catch {
      /* A bare IPv6 address parses only in brackets; try that next. */
    }
  }
  return null;
}

/**
 * The host names a browser may use to reach the Studio: the loopback names,
 * plus each comma-separated entry of `ZB_ALLOWED_HOSTS` (a port is ignored).
 * Add a name there only for a browser that genuinely reaches the Studio by it,
 * such as a LAN address you chose to expose; every name added is one more a
 * rebinding page could try.
 */
export function allowedHostnames(env: Readonly<Record<string, string | undefined>> = processEnv()): string[] {
  const extra = (env.ZB_ALLOWED_HOSTS ?? "").split(",").map(hostnameOf).filter((name): name is string => name !== null);
  return [...new Set([...LOOPBACK_HOSTNAMES, ...extra])];
}

/**
 * The origin this request was addressed to: the scheme of `request.url` and the
 * authority the browser sent in Host (or `request.url`'s when there is no Host).
 * Next builds `request.url` from its own listen address, while the owner's
 * browser reaches it through the SSH tunnel on another port, so Host is the
 * browser's half of the comparison. Null when Host is unreadable.
 */
function addressedTo(request: Request): URL | null {
  const target = new URL(request.url);
  const host = request.headers.get("host");
  if (host === null) return target;
  if (!HOST_SYNTAX.test(host)) return null;
  // Host is parsed on its own, never set onto Next's URL: the URL host setter keeps Next's port when Host names
  // none, as a browser's does on a default port, so `studio.lan` read as `studio.lan:3000` and was refused.
  let addressed: URL;
  try {
    addressed = new URL(`${target.protocol}//${host}`);
  } catch {
    return null;
  }
  // The parser quietly rewrites what it cannot read exactly (127.1, an explicit default port); only an exact round
  // trip is a readable Host.
  return addressed.host === host.toLowerCase() ? addressed : null;
}

function mediaTypeOf(request: Request): string {
  return (request.headers.get("content-type") ?? "").split(";", 1)[0].trim().toLowerCase();
}

/** A body is announced by a positive Content-Length or by Transfer-Encoding; a bodiless POST sends `Content-Length: 0`. */
function carriesBody(request: Request): boolean {
  const length = request.headers.get("content-length");
  if (length !== null && /^\s*\d+\s*$/.test(length) && Number(length) > 0) return true;
  return request.headers.get("transfer-encoding") !== null;
}

function mediaTypeAccepted(type: string, accepted: readonly string[]): boolean {
  return accepted.some((entry) => {
    const wanted = entry.toLowerCase();
    return wanted.endsWith("/*") ? type.startsWith(wanted.slice(0, -1)) && type.length > wanted.length - 1 : type === wanted;
  });
}

/** The rule above, as a verdict. Pure: reads only the request's method, URL and headers, never its body. */
export function judgeBrowserRequest(request: Request, policy: BrowserRequestPolicy = {}): BrowserRequestVerdict {
  /* Rule 1 comes before the browser test on purpose: a rebound page's same-origin GET carries no browser headers. */
  if (!policy.everyRequest && !browserMarked(request)) return OK;
  const target = addressedTo(request);
  if (!target) return refusal("host-invalid");
  const hosts = policy.allowedHosts ?? allowedHostnames();
  if (!hosts.includes(target.hostname)) return refusal("host-not-allowed");

  if (!browserMarked(request)) return OK;

  if (!policy.unsafe && SAFE_METHODS.has(request.method.toUpperCase())) return OK;

  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin" && site !== "none") {
    return refusal(site === "cross-site" ? "cross-site" : site === "same-site" ? "same-site" : "unknown-site");
  }

  const origin = request.headers.get("origin");
  if (origin !== null) {
    if (origin.trim().toLowerCase() === "null") return refusal("origin-null");
    let supplied: string;
    try {
      supplied = new URL(origin).origin;
    } catch {
      return refusal("origin-invalid");
    }
    if (supplied !== target.origin) return refusal("cross-origin");
  }

  const bodyTypes = policy.bodyTypes === undefined ? [JSON_MEDIA_TYPE] : policy.bodyTypes;
  if (bodyTypes !== null && carriesBody(request) && !mediaTypeAccepted(mediaTypeOf(request), bodyTypes)) {
    return mediaTypeRefusal(bodyTypes);
  }
  return OK;
}

function refusalResponse(status: number, code: string, message: string): Response {
  return Response.json(
    { error: message, code },
    { status, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" } },
  );
}

/**
 * The refusal as the answer to send (`{ error, code }`, 403 or 415), or null
 * when the request may continue. A route the proxy does not cover makes this
 * its first statement:
 *
 *   const refused = refuseBrowserRequest(request, { bodyTypes: ["multipart/form-data"] });
 *   if (refused) return refused;
 */
export function refuseBrowserRequest(request: Request, policy?: BrowserRequestPolicy): Response | null {
  const verdict = judgeBrowserRequest(request, policy);
  return verdict.ok ? null : refusalResponse(verdict.status, verdict.code, verdict.message);
}

/**
 * The proxy's second check: a body it would have to copy whole. Next copies
 * every body except a GET's or HEAD's, and cuts the copy at 10 MB without an
 * error, so a larger declared body is refused (413) and a body of unknown
 * length (chunked) is refused (411) before any route reads a truncated one.
 * Large uploads belong to the routes in `UNPROXIED_BODY_ROUTES`.
 */
export function refuseUnboundedProxiedBody(request: Request): Response | null {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD") return null;
  const length = request.headers.get("content-length");
  if (length === null) {
    if (request.headers.get("transfer-encoding") === null) return null;
    return refusalResponse(411, "length-required",
      "The Studio refused this request because its body has no Content-Length. Send the body with its length; "
      + "only the upload routes stream a body of unknown size.");
  }
  if (Number(length) > PROXY_BODY_LIMIT_BYTES) {
    return refusalResponse(413, "body-too-large",
      "The Studio refused this request because its body is larger than 10 MiB, the most this route can be checked "
      + "with intact. Only the upload routes accept bodies that large.");
  }
  return null;
}

/** The write methods a route handler can export. */
export type WriteMethod = "POST" | "PUT" | "PATCH" | "DELETE";

export interface UnproxiedBodyRoute {
  /** The route file, from the repository root. */
  readonly file: string;
  /** Each write handler, with the media types a browser-marked body may carry to it. */
  readonly methods: Readonly<Partial<Record<WriteMethod, readonly string[]>>>;
  /** Why the proxy must not hold this route's body. */
  readonly reason: string;
}

/**
 * THE ROUTES THE PROXY DOES NOT RUN ON, because their bodies are uploads or
 * streams that a 10 MB proxy copy would truncate (or that are not JSON).
 * `proxy.ts` excludes exactly these paths in its matcher; each of their
 * handlers, reads included, calls `refuseBrowserRequest` as its first statement
 * with the body types listed here (the forensic evidence upload calls
 * `assertForensicMutationOrigin`, which delegates to the same rule).
 * tests/browser-origin-proxy.test.mjs holds the matcher, this list, the route
 * tree and the in-route calls to one another.
 */
export const UNPROXIED_BODY_ROUTES: readonly UnproxiedBodyRoute[] = Object.freeze([
  {
    file: "app/api/lab/inputs/route.ts",
    methods: { POST: [JSON_MEDIA_TYPE, MULTIPART_MEDIA_TYPE, "video/*", "audio/*"] },
    reason: "A clip is streamed raw up to 8 GiB and a song up to 1 GiB; a picture is multipart up to 20 MB.",
  },
  {
    file: "app/api/forensics/cases/[id]/evidence/route.ts",
    methods: { POST: ["application/octet-stream"] },
    reason: "Evidence originals are streamed raw up to 256 MiB, byte for byte.",
  },
  {
    file: "app/api/riemann/uploads/[id]/bytes/route.ts",
    methods: { PUT: ["application/octet-stream"] },
    reason: "A Riemann Lab input or .zre container is streamed raw up to 4 GiB (plus container framing), byte for byte.",
  },
  {
    file: "app/api/motions/route.ts",
    methods: { POST: [MULTIPART_MEDIA_TYPE] },
    reason: "A motion reference is a multipart upload up to 200 MB.",
  },
  {
    file: "app/api/voices/route.ts",
    methods: { POST: [MULTIPART_MEDIA_TYPE] },
    reason: "A voice sample is a multipart upload up to 100 MB.",
  },
  {
    file: "app/api/comfy/upload/route.ts",
    methods: { POST: [MULTIPART_MEDIA_TYPE] },
    reason: "A picture for ComfyUI is a multipart upload up to 20 MB.",
  },
  {
    file: "app/api/characters/[id]/upload/route.ts",
    methods: { POST: [MULTIPART_MEDIA_TYPE] },
    reason: "A character picture is a multipart upload up to 20 MB.",
  },
  {
    file: "app/api/items/[id]/upload/route.ts",
    methods: { POST: [MULTIPART_MEDIA_TYPE] },
    reason: "An item picture is a multipart upload up to 20 MB.",
  },
  {
    file: "app/api/locations/[id]/upload/route.ts",
    methods: { POST: [MULTIPART_MEDIA_TYPE] },
    reason: "A location picture is a multipart upload up to 20 MB.",
  },
  {
    file: "app/api/signal/[trackId]/import-midi/route.ts",
    methods: { POST: [MULTIPART_MEDIA_TYPE] },
    reason: "A MIDI file is a multipart upload, not JSON.",
  },
  {
    file: "app/api/system/host-logs/memwatch/route.ts",
    methods: { POST: ["text/plain"] },
    reason: "A memwatch log is posted as text/plain up to 64 MiB.",
  },
  {
    file: "app/api/system/host-logs/journal/route.ts",
    methods: { POST: ["text/plain"] },
    reason: "A journal export is posted as text/plain up to 64 MiB.",
  },
  {
    file: "app/api/projects/[projectId]/song/route.ts",
    methods: { POST: [MULTIPART_MEDIA_TYPE, JSON_MEDIA_TYPE], PATCH: [JSON_MEDIA_TYPE], DELETE: [JSON_MEDIA_TYPE] },
    reason: "A song is a multipart upload up to 100 MiB (or JSON naming a radio track).",
  },
  {
    file: "app/api/projects/[projectId]/voiceover/route.ts",
    methods: { POST: [MULTIPART_MEDIA_TYPE, JSON_MEDIA_TYPE], DELETE: [JSON_MEDIA_TYPE] },
    reason: "A voiceover is a multipart upload up to 100 MiB (or JSON naming a radio track).",
  },
  {
    file: "app/api/projects/[projectId]/edit-sequence/audio/route.ts",
    methods: { POST: [MULTIPART_MEDIA_TYPE, JSON_MEDIA_TYPE] },
    reason: "A sound for the cut is a multipart upload up to 100 MiB (or JSON naming a radio track).",
  },
  {
    file: "app/api/projects/[projectId]/scene-builder/studio/route.ts",
    methods: { POST: [MULTIPART_MEDIA_TYPE] },
    reason: "A scene-builder batch is a multipart upload up to 60 MB.",
  },
  {
    file: "app/api/projects/[projectId]/storyboard-board/sketch-anchor/route.ts",
    methods: { POST: [MULTIPART_MEDIA_TYPE], DELETE: [JSON_MEDIA_TYPE] },
    reason: "A sketch anchor is a multipart upload up to 25 MB.",
  },
  {
    file: "app/api/projects/[projectId]/shots/[shotId]/keyframe/upload/route.ts",
    methods: { POST: [MULTIPART_MEDIA_TYPE] },
    reason: "An uploaded keyframe is a multipart picture up to 20 MB.",
  },
  {
    file: "app/api/projects/[projectId]/shots/[shotId]/ingredients-reference-sheet/route.ts",
    methods: { POST: [MULTIPART_MEDIA_TYPE, JSON_MEDIA_TYPE], DELETE: [JSON_MEDIA_TYPE] },
    reason: "A reference sheet is a multipart picture up to 20 MB (or JSON building it from the cast).",
  },
]);
