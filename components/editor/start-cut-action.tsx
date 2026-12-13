"use client";

import { useState } from "react";
import { Button, CONTROL_SURFACE, overlaySurface, Spinner } from "@/components/ui/primitives";
import { useCutPost } from "@/components/editor/use-cut-post";
import type { Project } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

/**
 * START THE CUT, AS A HEADER ACTION (spec §5.2 "No cut", P9). Before a cut exists Editor mode is the film's lanes and its
 * takes; starting the cut is one press in its bar, and it says why it waits while no shot has a clip. Open, it offers the
 * cut's two beginnings, with their exact words: from the plan (every shot's selected take, end to end, which needs every
 * shot to have a clip) or empty. Each is the cut's own `create`; nothing renders and no shot changes.
 */
export function StartCutAction({ project, onProjectUpdated, onStarted }: {
  project: Project;
  onProjectUpdated: (project: Project) => void;
  /** The cut exists now: Editor mode turns to it. */
  onStarted?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("First cut");
  const [error, setError] = useState<string | null>(null);
  const cut = useCutPost(project.id, onProjectUpdated);
  const ordered = [...project.shots].sort((a, b) => a.index - b.index);
  const withClips = ordered.filter((shot) => shot.clip).length, without = ordered.filter((shot) => !shot.clip);
  const waits = withClips === 0
    ? `The cut starts once a shot has a clip: ${withClips} of ${ordered.length} have one. Clips are made on Motion, from each shot's still.`
    : null;
  async function start(from: "current-cut" | "empty") {
    setError(null);
    const answer = await cut.send(() => ({ action: "create", name: name.trim(), from }));
    if (!answer.ok) { setError(answer.error); return; }
    setOpen(false); onStarted?.();
  }
  return (
    <div className="relative shrink-0" data-start-cut="">
      <Button size="sm" variant={waits ? "subtle" : "primary"} disabled={!!waits} aria-haspopup="dialog" aria-expanded={open} title={waits ?? "Start the cut: your edit of the film, separate from its takes"}
        onClick={() => setOpen((value) => !value)}>Start the cut <span aria-hidden>▾</span></Button>
      {waits && <span className="ml-2 hidden text-2xs text-muted 2xl:inline" data-start-cut-waits="">needs clips · {withClips} of {ordered.length}</span>}
      {open && <section role="dialog" aria-label="Start the cut" className={cn(overlaySurface(), "zb-ft-pop absolute right-0 top-full z-[70] mt-2 w-[26rem] space-y-3 p-4 text-xs")}>
        <p className="text-muted">The cut is your edit of the film: every shot in order, ready to trim, move and fade. Each clip&apos;s own sound starts muted until you keep it; spoken lines always play. A new take never changes the cut unless you put it in.</p>
        <label className="block space-y-1 font-medium text-fg">Name<input aria-label="New cut name" value={name} disabled={cut.busy} onChange={(event) => setName(event.target.value)} className={cn(CONTROL_SURFACE, "block w-full p-2 font-normal")} /></label>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="primary" disabled={cut.busy || !name.trim() || without.length > 0}
            title={without.length ? `Every shot needs a clip first: ${without.slice(0, 4).map((shot) => shot.label).join(", ")}${without.length > 4 ? "…" : ""}` : "Each shot's selected take, end to end, its sound on A1 muted until you keep it; spoken lines play"}
            onClick={() => void start("current-cut")}>{cut.busy ? <Spinner /> : null} Start from the plan</Button>
          <Button size="sm" disabled={cut.busy || !name.trim()} onClick={() => void start("empty")}>Start empty</Button>
        </div>
        {without.length > 0 && <p className="text-2xs text-warm">{without.length} shot{without.length === 1 ? " has" : "s have"} no clip yet, so the cut cannot start from the plan; start empty and insert takes, or make {without.length === 1 ? "its clip" : "their clips"} on Motion first.</p>}
        <p className="text-2xs text-muted">No GPU. Every original take, the shot timeline and earlier masters are kept.</p>
        {error && <p role="alert" className="text-2xs text-danger">{error}</p>}
      </section>}
    </div>
  );
}
