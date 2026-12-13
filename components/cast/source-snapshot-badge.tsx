import { Badge } from "@/components/ui/primitives";
import {
  compareCharacterSourceSnapshot,
  type CharacterSourceSnapshotComparison,
} from "@/lib/projects/character-source";
import type {
  Character,
  CharacterSourceArtifact,
} from "@/lib/projects/types";

type ComparisonStatus = CharacterSourceSnapshotComparison["status"];
type BadgeTone = "good" | "warm" | "danger" | "muted";

const PRESENTATION: Record<
  ComparisonStatus,
  { label: string; compactLabel: string; tone: BadgeTone }
> = {
  match: {
    label: "recorded hash matches",
    compactLabel: "hash =",
    tone: "good",
  },
  different: {
    label: "library source differs",
    compactLabel: "hash ≠",
    tone: "warm",
  },
  "snapshot-unbound": {
    label: "snapshot source unbound",
    compactLabel: "unbound",
    tone: "danger",
  },
  "library-unbound": {
    label: "library source unbound",
    compactLabel: "live ?",
    tone: "warm",
  },
  "comparison-unavailable": {
    label: "comparison unavailable",
    compactLabel: "compare ?",
    tone: "muted",
  },
};

function shortArtifactId(artifactId: string | null): string {
  return artifactId ? artifactId.replace(/^sha256:/, "").slice(0, 12) : "none";
}

function comparisonDetail(
  comparison: CharacterSourceSnapshotComparison,
): string {
  const snapshot = shortArtifactId(comparison.snapshotArtifactId);
  const library = shortArtifactId(comparison.libraryArtifactId);
  switch (comparison.status) {
    case "match":
      return `Frozen and library records both select ${snapshot}. This compares recorded hashes only; server work re-checks local bytes.`;
    case "different":
      return `Frozen source ${snapshot}; library source ${library}. The project stays frozen until an explicit link or cast action.`;
    case "snapshot-unbound":
      return "This frozen project snapshot has no valid recorded Source Artifact.";
    case "library-unbound":
      return "The frozen project source remains selected, but the live library record has no valid Source Artifact to compare.";
    case "comparison-unavailable":
      return "The frozen project source remains selected; live-library comparison is unavailable.";
  }
}

/** Compare recorded source identities only; render admission owns byte checks. */
export function CharacterSourceSnapshotBadge({
  snapshot,
  liveCharacter,
  compact = false,
}: {
  snapshot: CharacterSourceArtifact | null | undefined;
  liveCharacter: Character | null | undefined;
  compact?: boolean;
}) {
  const comparison = compareCharacterSourceSnapshot(snapshot, liveCharacter);
  const presentation = PRESENTATION[comparison.status];
  const detail = comparisonDetail(comparison);
  return (
    <span
      title={detail}
      aria-label={`${presentation.label}. ${detail}`}
      data-source-comparison={comparison.status}
    >
      <Badge
        tone={presentation.tone}
        className={compact ? "px-1 py-0 text-[8px]" : undefined}
      >
        {compact ? presentation.compactLabel : presentation.label}
      </Badge>
    </span>
  );
}
