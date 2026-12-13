"use client";

import { Button, SectionLabel } from "@/components/ui/primitives";
import { EditPopover } from "@/components/editor/edit-sequence-popover";
import { TimelineBeatCut } from "@/components/timeline-beat-cut";
import { TimelineBeatMeasure } from "@/components/timeline-beat-measure";
import { editBeatJoins } from "@/lib/projects/edit-beats";
import type { EditSequence, EditSequenceCommand } from "@/lib/projects/edit-sequence";
import { projectSongBeatSource } from "@/lib/projects/project-song";
import type { Project } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

const SOURCE_WORDS: Readonly<Record<string, string>> = { measured: "measured", typed: "typed", reading: "from the song reading" };
const clock = (frame: number, fps: number) => `${Math.floor(frame / fps / 60)}:${(frame / fps % 60).toFixed(2).padStart(5, "0")}`;

/**
 * CUT TO THE BEAT ▸ (P6, spec §4.5): the song's beats, typed or measured (the existing `song/beats` measurement, CPU), and two
 * applies that never stand in for each other. ON THE CUT: every join within half a beat rolls onto it, one command batch,
 * one undo, the cut's length unchanged. ON THE SHOTS: the existing beat-cut, previewed by GET and applied by POST, which
 * re-times the plan for the takes still to make and never edits the cut. A film with no song says so: A2 Music is for
 * music projects.
 */
export function EditSequenceBeats({ project, sequence, beats, busy, onCommands, onProjectUpdated }: {
  project: Project; sequence: EditSequence; beats: readonly number[]; busy: boolean;
  onCommands: (commands: EditSequenceCommand[], label: string) => Promise<boolean>; onProjectUpdated: (project: Project) => void;
}) {
  const source = projectSongBeatSource(project.song);
  return <EditPopover id="edit-beats" label={<>Cut to the beat <span aria-hidden>▸</span></>} heading="Cut to the beat"
    note={project.song ? `${project.song.name} · ${beats.length ? `${beats.length} beats, ${SOURCE_WORDS[source ?? "typed"] ?? source}` : "no beats yet"}. They are the timeline's snap targets.` : undefined}>
    {() => !project.song ? <div className="space-y-2" data-beats="no-song">
      <p>This project has no song, so there is no beat to cut to.</p>
      <p className="text-2xs text-muted">A2 · Music serves music projects: attach a song to the project and measure or type its beats, and its beats become snap targets here and joins can roll onto them. A film's own sound plays on A1.</p>
    </div> : <div className="space-y-4" data-beats={beats.length ? "ready" : "none"}>
      <OnTheCut sequence={sequence} beats={beats} busy={busy} onCommands={onCommands} />
      <div className="space-y-2 border-t border-line pt-3"><SectionLabel as="h4">The song's beats</SectionLabel>
        <TimelineBeatMeasure key={`measure:${JSON.stringify(project.song.ref)}:${project.song.attachedAt ?? ""}`} project={project} onProjectUpdated={onProjectUpdated} /></div>
      <div className="space-y-2 border-t border-line pt-3"><SectionLabel as="h4">On the shots, for the takes still to make</SectionLabel>
        <p className="text-2xs text-muted">Re-times the plan's shots so each cut lands on a beat. The cut keeps the frames it froze; a moved order reaches it only through Review update.</p>
        <TimelineBeatCut key={`cut:${JSON.stringify(project.song.ref)}:${project.song.attachedAt ?? ""}`} project={project} onProjectUpdated={onProjectUpdated} /></div>
    </div>}
  </EditPopover>;
}

function OnTheCut({ sequence, beats, busy, onCommands }: { sequence: EditSequence; beats: readonly number[]; busy: boolean; onCommands: (commands: EditSequenceCommand[], label: string) => Promise<boolean> }) {
  if (!beats.length) return <p className="text-2xs text-muted">Measure the beats below, or type a tempo on the song, to roll the cut's joins onto them.</p>;
  const { joins, commands } = editBeatJoins(sequence, beats), rolling = joins.filter(row => row.status === "rolls");
  return <div className="space-y-2" data-beat-joins={rolling.length}>
    <SectionLabel as="h4">On the cut</SectionLabel>
    {!joins.length ? <p className="text-2xs text-muted">The picture track has no joins yet.</p> : <ul className="max-h-48 space-y-1 overflow-y-auto">{joins.map(row => <li key={row.outgoingId} className="flex gap-2 text-2xs">
      <span className="w-32 shrink-0 font-mono tabular-nums">{clock(row.fromFrame, sequence.fps)}{row.status === "rolls" ? ` → ${clock(row.toFrame, sequence.fps)}` : ""}</span>
      <span className={cn("min-w-0 truncate", row.status === "rolls" ? "text-good" : row.status === "refused" ? "text-warm" : "text-muted")} title={row.reason ?? row.label}>
        {row.status === "rolls" ? `rolls ${row.toFrame - row.fromFrame > 0 ? "+" : ""}${row.toFrame - row.fromFrame} f${row.pictureOnly ? " · picture only (its sound has no cut here)" : ""}` : row.status === "refused" ? `stays · ${row.reason}` : row.status}
        <span className="text-muted"> · {row.label}</span></span></li>)}</ul>}
    <Button size="sm" variant="primary" disabled={busy || !commands.length} onClick={() => void onCommands(commands, `Cut to the beat · ${commands.length} join${commands.length === 1 ? "" : "s"}`)}>
      {commands.length ? `Roll ${commands.length} join${commands.length === 1 ? "" : "s"} onto the beat` : "Every join is on a beat or out of reach"}</Button>
    <p className="text-2xs text-muted">A roll moves the cut between two clips and keeps the cut's length, so the song stays where it was under the picture. No GPU.</p>
  </div>;
}
