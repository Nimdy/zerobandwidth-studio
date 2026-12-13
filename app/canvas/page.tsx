import { Suspense } from "react";
import { CanvasStudio } from "@/components/canvas-studio";
import { listCharacters } from "@/lib/projects/character-store";
import { listLocations } from "@/lib/projects/location-store";
import { listItems } from "@/lib/projects/item-store";
import { hostCharacterManagedReferenceEngine } from "@/lib/projects/character-managed-reference-host-server";
import { characterLookHostRefusal } from "@/lib/projects/character-look-workflow-package-server";
import { wordsStillPackageOn } from "@/lib/comfy/words-still-package";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";

export const dynamic = "force-dynamic";
export const metadata = { title: "Canvas · ZeroBandwidth Studio" };

export default async function CanvasPage() {
  const [characters, items, locations] = await Promise.all([
    listCharacters(),
    listItems(),
    listLocations(),
  ]);
  return (
    <Suspense fallback={null}>
      <CanvasStudio
        characters={characters}
        items={items}
        locations={locations}
        managedReferenceEngine={hostCharacterManagedReferenceEngine()}
        lookRefusal={characterLookHostRefusal()}
        kleinPlates={wordsStillPackageOn(currentRuntimePolicy().id).engine === "flux2-klein-base"}
      />
    </Suspense>
  );
}
