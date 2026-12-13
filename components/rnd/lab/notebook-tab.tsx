"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import type { ModelFactCounts } from "@/lib/rnd/model-facts";
import { RndRegister } from "@/components/rnd/rnd-register";
import { RndModelFacts } from "@/components/rnd/rnd-model-facts";
import { RndInterference } from "@/components/rnd/rnd-interference";
import { RndCameraExamples } from "@/components/rnd/rnd-camera-examples";

/**
 * THE NOTEBOOK: the reference cards that used to be the whole R&D page.
 *
 * About 120 hand-written cards sat ABOVE the one thing on the page you could
 * act on, three of their panels open by default. They are kept, every one, and
 * moved here: nothing opens until it is chosen, so the tools stop being buried.
 *
 * The Bench is RETIRED (plan step 7): Ladders replace it with pure,
 * receipted arms, each compiled beside an unchanged control. Its lane
 * (`POST /api/experiments`) was retired too on 2026-11-23: it answers 410,
 * because it accepted still directions nobody reviewed, and its writers are
 * deleted. Every experiment project it built stays an ordinary, readable
 * project.
 *
 * FOR SOMEONE NEW (2026-11-15): one sentence says what the Notebook is (what has been measured about the model on
 * this machine, read-only) and what to do (pick a section). Each section's card is itself the way in, saying in
 * plain words what is inside; the row of section buttons stays for moving between them once one is open. The note
 * about the retired Bench is history, so it waits behind its own question.
 */

export const LAB_NOTEBOOK_INTRO = "What has been learned about the model on this machine, written down with the renders that show it. Pick a section to read; nothing here renders or changes anything.";

const SECTIONS = [
  { id: "findings", label: "Findings", blurb: "what was tested about the model, what turned out true or false, and the renders that show it" },
  { id: "facts", label: "Model facts", blurb: "what this machine actually loads and runs, and what each number has been seen to cause" },
  { id: "interference", label: "Interference", blurb: "ask a prompt for one thing, and what else changes with it" },
  { id: "camera", label: "Camera examples", blurb: "each camera move from the menus, as it actually rendered, with its clip" },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

export function LabNotebookTab({ modelFactCounts }: { modelFactCounts: ModelFactCounts }) {
  const [section, setSection] = useState<SectionId | null>(null);

  return (
    <div className="space-y-3">
      <p data-lab-intro="notebook" className="max-w-4xl text-meta leading-relaxed text-fg/90">{LAB_NOTEBOOK_INTRO}</p>
      <div className="flex flex-wrap gap-1.5">
        {SECTIONS.map((entry) => (
          <button key={entry.id} type="button" aria-pressed={section === entry.id} onClick={() => setSection((current) => (current === entry.id ? null : entry.id))} className={cn("focusable rounded-md border px-2.5 py-1 text-meta font-semibold", section === entry.id ? "border-accent/60 bg-accent/10 text-accent" : "border-line bg-panel-2/40 text-muted hover:text-fg")}>
            {entry.label}
          </button>
        ))}
      </div>

      {section === null && (
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {SECTIONS.map((entry) => (
            <li key={entry.id}>
              <button type="button" data-notebook-card={entry.id} onClick={() => setSection(entry.id)} className="focusable h-full w-full rounded-lg border border-line bg-panel/50 px-3 py-2 text-left hover:border-line-strong hover:bg-panel-2/40">
                <span className="block text-xs font-semibold text-fg">{entry.label} <span aria-hidden className="text-muted">→</span></span>
                <span className="mt-0.5 block text-meta leading-relaxed text-muted">{entry.blurb}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {section === "findings" && <RndRegister />}
      {section === "facts" && <RndModelFacts counts={modelFactCounts} />}
      {section === "interference" && <RndInterference />}
      {section === "camera" && <RndCameraExamples />}
      <details className="text-2xs leading-relaxed text-muted">
        <summary className="cursor-pointer">Where did the Bench go?</summary>
        <p className="mt-1">
          The old Bench is retired: it built a project around a character and drafted still directions for you, and two of its five axes rendered identical arms. Ladders replace it, one Declared Slot per arm, each compiled beside an unchanged control. The experiment projects it built are still in Projects.
        </p>
      </details>
    </div>
  );
}
