"use client";

import { Panel, PANEL_2, PanelTitle } from "@/components/ui/primitives";
import { parseStillDirection, type StillDirectionInput } from "@/lib/projects/artist-still-direction";
import type { Project, Shot } from "@/lib/projects/types";
import { shotNumber } from "@/lib/projects/shot-number";
import { stillLocationSummary } from "@/lib/projects/still-location-view";
import { cn } from "@/lib/utils";

/**
 * WHAT THIS SHOT WILL ACTUALLY SUBMIT (#153), read-only: the accepted still
 * instruction exactly as bound, its images in order, and the motion text the
 * clip lane uses. It shows no composed display prompt, so what an artist reads
 * here is what executes.
 */
export function ShotInspector({ project, shot }: { project: Project; shot: Shot | null }) {
  if (!shot) return <Panel className="p-4 text-sm text-muted">Select a Shot to inspect what it will submit.</Panel>;
  const direction = parseStillDirection(shot.stillDirection);
  const motion = shot.motionPrompt?.trim() ? shot.motionPrompt : shot.prompt;
  return <section aria-label="Shot inspector"><Panel className="space-y-3 p-4">
    <div>
      <p className="text-meta uppercase tracking-wider text-muted">Selected · #{shotNumber(shot, project.shots)}{shot.sceneNumber ? ` · Scene ${shot.sceneNumber}` : ""} · {shot.durationSeconds}s</p>
      <PanelTitle as="h2">{shot.label}</PanelTitle>
    </div>
    <div className="space-y-1.5">
      <PanelTitle as="h3">Still instruction</PanelTitle>
      {direction ? <>
        <p className={cn(PANEL_2, "max-h-40 overflow-y-auto whitespace-pre-wrap p-2 text-xs leading-relaxed")}>{direction.exactInstruction}</p>
        {direction.inputs.length > 0
          ? <ol className="space-y-0.5 text-meta text-muted">{direction.inputs.map((input, index) => <li key={index}>Image {index + 1} · {inputLabel(project, input)}</li>)}</ol>
          : <p className="text-meta text-muted">No images: words only.</p>}
      </> : <p className="text-xs text-muted">Not accepted yet. Review and accept it in Still before this Shot can make a still.</p>}
    </div>
    <div className="space-y-1.5">
      <PanelTitle as="h3">Motion text</PanelTitle>
      {motion.trim()
        ? <p className={cn(PANEL_2, "max-h-32 overflow-y-auto whitespace-pre-wrap p-2 text-xs leading-relaxed")}>{motion}</p>
        : <p className="text-xs text-muted">No motion text yet. Write it in Motion.</p>}
    </div>
    <p className="text-meta text-muted">{shot.keyframe ? "Has a still" : "No still yet"} · {shot.clip ? "has a clip" : "no clip yet"}</p>
  </Panel></section>;
}

function inputLabel(project: Project, input: StillDirectionInput): string {
  const role = input.role === "composition" ? "composition" : "identity";
  const origin = input.origin;
  switch (origin.kind) {
    case "character": {
      const name = project.castDescriptors?.[origin.characterId]?.name ?? "cast member";
      const view = { source: "identity source", body: "full body", side: "side", back: "back" }[origin.view];
      return `${role} · ${name}, ${view}`;
    }
    case "location": {
      const name = project.locationDescriptors?.[origin.locationId]?.name ?? "board place";
      /* A kept angle names itself; a direction that binds the wide reads as it always did. */
      return origin.view ? `${role} · ${stillLocationSummary(name, origin.view, project.locationDescriptors?.[origin.locationId])}` : `${role} · ${name}`;
    }
    case "drawing": return `${role} · board drawing`;
    case "plate": return `${role} · an accepted still used as a plate`;
    case "landing": return `${role} · the previous shot's still, edited as a landing`;
  }
}
