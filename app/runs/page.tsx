import Link from "next/link";
import { PageCrumb } from "@/components/ui/page-crumb";
import { readRecentReceiptedRuns } from "@/lib/receipts/recent-runs";

export const dynamic = "force-dynamic";
export const metadata = { title: "Runs · ZeroBandwidth Studio" };

const STATUS_TONE: Record<string, string> = {
  succeeded: "text-good",
  failed: "text-danger",
  stopped: "text-muted",
  running: "text-accent",
  claimed: "text-accent",
  queued: "text-warm",
  admitting: "text-warm",
};

/**
 * RUNS: every receipted Run, newest first, each one a link to its Generation
 * Receipt. Until 2026-09-26 a receipt page existed for every Run and nothing
 * listed them, so reaching one needed the id. A read, and only links.
 */
export default function RunsIndexPage() {
  const runs = readRecentReceiptedRuns(120);
  return (
    <section className="min-h-[900px] w-full min-w-0 max-w-[1500px] space-y-3">
      <PageCrumb page="Runs" blurb="the newest receipted Runs; each opens its Generation Receipt" />
      <div className="space-y-2 px-4 pb-8 pt-2">
        <p className="text-meta text-muted">
          The R&amp;D Lab&apos;s own gallery, with recipes and stars, is at{" "}
          <Link href="/rnd?tab=runs" className="focusable text-accent hover:underline">R&amp;D · Runs</Link>.
        </p>
        {runs.length === 0 ? (
          <p className="rounded-lg border border-line bg-panel/60 px-3 py-6 text-center text-xs text-muted">No receipted Run yet.</p>
        ) : (
          <ul className="divide-y divide-line/60 rounded-lg border border-line bg-panel/60">
            {runs.map((run) => (
              <li key={run.id} className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 py-2 text-meta">
                <Link href={`/runs/${run.id}`} className="focusable font-mono text-accent hover:underline">{run.id.slice(0, 8)}</Link>
                <span className={`uppercase tracking-wider ${STATUS_TONE[run.status] ?? "text-muted"}`}>{run.status}</span>
                <span className="text-fg/90">{run.packageId ?? run.kind}</span>
                <span className="min-w-0 truncate text-muted">
                  {run.resourceType ?? run.stage ?? ""}
                  {run.projectId && run.projectId !== "__library__" ? ` · project ${run.projectId.slice(0, 8)}` : ""}
                </span>
                <span className="ml-auto text-muted">{new Date(run.createdAt).toLocaleString()}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
