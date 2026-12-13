import { LAB_TAKE_QUERY_MAX_CHARS } from "@/lib/lab/lab-take-query";

/**
 * THE RUNS BROWSER'S LINK (pure, client-safe):
 *
 *   /rnd?tab=runs&q=mode:i2v%20seam&take=<run id>
 *
 * `q` is the search as typed and `take` the take open in the inspector. The
 * page parses them for every tab (app/rnd/page.tsx), next to Visualize's own
 * keys, so this link NEVER uses `run`, `partner`, `t`, `project` or `mode`
 * (lib/lab/viz/viz-link.ts): a `run=` here would preload the take into Visualize.
 */

const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface RunsLink {
  readonly q: string | null;
  readonly take: string | null;
}

function first(value: unknown): unknown {
  return Array.isArray(value) ? value[0] : value;
}

export function parseRunsLink(params: { readonly q?: unknown; readonly take?: unknown }): RunsLink {
  const q = first(params.q);
  const take = first(params.take);
  return {
    q: typeof q === "string" && q.length <= LAB_TAKE_QUERY_MAX_CHARS ? q : null,
    take: typeof take === "string" && RUN_ID.test(take) ? take.toLowerCase() : null,
  };
}

export function labRunsHref(link: { readonly q?: string | null; readonly take?: string | null }): string {
  const params = new URLSearchParams({ tab: "runs" });
  if (link.q && link.q.trim()) params.set("q", link.q);
  if (link.take && RUN_ID.test(link.take)) params.set("take", link.take);
  return `/rnd?${params.toString().replace(/%3A/g, ":").replace(/%2C/g, ",")}`;
}
