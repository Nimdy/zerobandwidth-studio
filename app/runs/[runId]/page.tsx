import { GenerationReceiptView } from "@/components/receipts/generation-receipt-view";
import { PageCrumb } from "@/components/ui/page-crumb";
import { readLabRun } from "@/lib/lab/lab-store";

export const dynamic = "force-dynamic";
export const metadata = { title: "Generation Receipt · ZeroBandwidth Studio" };

export default async function GenerationRunPage({
  params,
}: {
  params: Promise<{ runId: string }>;
}) {
  const { runId } = await params;
  /* A Lab take's own state (a read: nothing is created or migrated), so a deleted take's receipt says so. */
  const take = readLabRun(runId);
  const labTake = take ? { trashedAt: take.trashedAt, purgedAt: take.purgedAt } : null;
  return (
    <section className="min-h-[900px] w-full min-w-0 max-w-[1500px] space-y-3">
      <PageCrumb
        page="Generation Receipt"
        blurb="a read-only chain from exact intent to workflow, artifact, measurements, and human verdict"
      />
      <GenerationReceiptView runId={runId} labTake={labTake} />
    </section>
  );
}
