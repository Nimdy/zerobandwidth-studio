import type { DesignAsset } from "@/lib/projects/types";

export type ItemImageProvenance =
  | "generated"
  | "uploaded-or-legacy"
  | "none";

export interface ItemRenderEvidence {
  readonly provenance: ItemImageProvenance;
  readonly provenanceLabel: string;
  readonly imageRunId: string | null;
  readonly lastRunId: string | null;
  readonly receiptPath: string | null;
}

interface ItemRunReceipt {
  readonly id: string;
  readonly receiptPath: string;
}

/**
 * Read-only evidence for an item card. Current-image provenance and the latest
 * render attempt are deliberately separate: a failed rerun may leave the last
 * verified generated image in place.
 */
export function itemRenderEvidence(
  item: DesignAsset,
  projectedRun: ItemRunReceipt | null = null,
): ItemRenderEvidence {
  const lastRunId = item.lastRenderRunId;
  const receiptPath = lastRunId
    ? projectedRun?.id === lastRunId
      ? projectedRun.receiptPath
      : `/runs/${encodeURIComponent(lastRunId)}`
    : null;

  if (!item.image) {
    return {
      provenance: "none",
      provenanceLabel: "No reference image",
      imageRunId: null,
      lastRunId,
      receiptPath,
    };
  }

  if (item.imageRunId) {
    return {
      provenance: "generated",
      provenanceLabel: "Generated reference",
      imageRunId: item.imageRunId,
      lastRunId,
      receiptPath,
    };
  }

  return {
    provenance: "uploaded-or-legacy",
    provenanceLabel: "Uploaded / legacy reference",
    imageRunId: null,
    lastRunId,
    receiptPath,
  };
}
