import { readGenerationReceipt } from "@/lib/receipts/read";
import {
  projectReceiptWithWorkflowPackageQualification,
  readWorkflowPackageRunQualification,
} from "@/lib/qualification/workflow-package-run-qualification";
import {
  canonicalReceiptJson,
  type JsonValue,
} from "@/lib/receipts/types";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ runId: string }> };

/** Pure Glass Box read: no migration, reconciliation, polling, or durable writes. */
export async function GET(_request: Request, { params }: Context) {
  const { runId } = await params;
  const baseReceipt = readGenerationReceipt(runId);
  const receipt = projectReceiptWithWorkflowPackageQualification({
    receipt: baseReceipt,
    qualification: readWorkflowPackageRunQualification({
      runId,
      receipt: baseReceipt,
    }),
  });
  const status =
    receipt.unavailableReason === "run-not-found"
      ? 404
      : receipt.unavailableReason === "database-missing"
        || receipt.unavailableReason === "schema-missing"
        ? 503
        : receipt.status === "unavailable"
          ? 500
          : 200;
  return new Response(canonicalReceiptJson(receipt as unknown as JsonValue), {
    status,
    headers: {
      "cache-control": "no-store",
      "content-type": "application/json; charset=utf-8",
    },
  });
}
