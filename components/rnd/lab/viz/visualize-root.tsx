"use client";

import { useEffect, useState, type ComponentType } from "react";
import { cn } from "@/lib/utils";
import { optionTone } from "@/components/ui/primitives";
import type { MachineView, VisualizeMode } from "@/lib/lab/viz/viz-link";
import { LabVisualizeTab, type LabVisualizeTabProps } from "@/components/rnd/lab/viz/visualize-tab";
import type { FilmModeProps } from "@/components/rnd/lab/viz/film/film-mode";
import type { MachineModeProps } from "@/components/rnd/lab/viz/machine/machine-mode";

/**
 * VISUALIZE, ONE TAKE, THE WHOLE FILM OR THE MACHINE. The take view (v1) is
 * unchanged; Film mode (v2) and Machine mode (v2 row 22, the Spark's own
 * records of its memory deaths) are chunks of their own, each fetched the
 * first time it is chosen, so the take view never carries them. The switch is
 * pressed-state buttons, not a radio group: the take view's own view radios
 * keep the only radio group.
 */

export interface LabVisualizeProps extends LabVisualizeTabProps {
  readonly mode?: VisualizeMode;
  readonly projectId?: string | null;
  readonly onModeChange?: (mode: VisualizeMode) => void;
  readonly onProjectChange?: (projectId: string) => void;
  /** Machine mode: which view (the deaths, or the Pool), the Pool's window, and the shell's address writer. */
  readonly machineView?: MachineView;
  readonly poolWindow?: string | null;
  readonly onMachineChange?: (view: MachineView, window: string | null) => void;
}

function FilmModeLazy(props: FilmModeProps) {
  const [Film, setFilm] = useState<ComponentType<FilmModeProps> | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    import("@/components/rnd/lab/viz/film/film-mode").then(
      (module) => { if (alive) setFilm(() => module.FilmMode); },
      (cause) => { if (alive) setError(cause instanceof Error ? cause.message : String(cause)); },
    );
    return () => { alive = false; };
  }, []);
  if (error) return <p className="rounded-lg border border-danger/40 bg-danger/5 px-3 py-4 text-meta text-danger">Film mode could not load: {error}</p>;
  if (!Film) return <p className="rounded-lg border border-line bg-panel/40 px-3 py-6 text-center text-meta text-muted">Loading Film mode…</p>;
  return <Film {...props} />;
}

function MachineModeLazy(props: MachineModeProps) {
  const [Machine, setMachine] = useState<ComponentType<MachineModeProps> | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    import("@/components/rnd/lab/viz/machine/machine-mode").then(
      (module) => { if (alive) setMachine(() => module.MachineMode); },
      (cause) => { if (alive) setError(cause instanceof Error ? cause.message : String(cause)); },
    );
    return () => { alive = false; };
  }, []);
  if (error) return <p className="rounded-lg border border-danger/40 bg-danger/5 px-3 py-4 text-meta text-danger">Machine mode could not load: {error}</p>;
  if (!Machine) return <p className="rounded-lg border border-line bg-panel/40 px-3 py-6 text-center text-meta text-muted">Loading Machine mode…</p>;
  return <Machine {...props} />;
}

const MODES: readonly { id: VisualizeMode; label: string; hint: string }[] = [
  { id: "take", label: "One take", hint: "One Lab take opened up: how it was made, step by step, from its receipt, its flight record and its pixels" },
  { id: "film", label: "The whole film", hint: "A project's whole film on its song: the beats, the cuts, and the sound LTX made for every shot" },
  { id: "machine", label: "The machine", hint: "The Spark's own records of its memory: every kernel OOM kill as an autopsy, every ComfyUI life, the guardian's report card, and the Pool (who holds the unified memory, second by second)" },
];

export function LabVisualize({ mode = "take", projectId = null, onModeChange, onProjectChange, machineView = "deaths", poolWindow = null, onMachineChange, ...take }: LabVisualizeProps) {
  return (
    <div className="space-y-3">
      {onModeChange && (
        <div role="group" aria-label="Visualize one take, the whole film or the machine" className="flex w-max gap-0.5 rounded-md border border-line bg-panel/60 p-0.5">
          {MODES.map((entry) => (
            <button
              key={entry.id}
              type="button"
              aria-pressed={mode === entry.id}
              title={entry.hint}
              onClick={() => { if (mode !== entry.id) onModeChange(entry.id); }}
              className={cn("focusable rounded px-2.5 py-0.5 text-meta font-semibold", optionTone(mode === entry.id))}
            >
              {entry.label}
            </button>
          ))}
        </div>
      )}
      {mode === "film"
        ? <FilmModeLazy projectId={projectId} onProjectChange={onProjectChange ?? (() => undefined)} />
        : mode === "machine" ? <MachineModeLazy view={machineView} poolWindow={poolWindow} onChange={onMachineChange} /> : <LabVisualizeTab {...take} />}
    </div>
  );
}
