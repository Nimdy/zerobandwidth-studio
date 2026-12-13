"use client";
import { useState } from "react";
import { Button, Heading, Panel, PANEL_2, SectionLabel, Spinner, TextInput } from "@/components/ui/primitives";
import { ProjectSong } from "@/components/project-song";
import { patchProject } from "@/lib/api-client";
import { parseLengthInput } from "@/lib/projects/film-length";
import { MAX_VIDEO_SECONDS } from "@/lib/projects/presets";
import { projectAudioBed } from "@/lib/projects/project-song";
import type { Project } from "@/lib/projects/types";
import { formatClock } from "@/lib/utils";

/**
 * THE BRIEF STEP'S SOUND AND LENGTH (owner, 2026-11-16: "looks sloppy on the sound and length"). Three rows: how long
 * the film is, its song, its voiceover. Each row says what it is for and what is attached, with its actions under it.
 * The length is the project's target until a song or voiceover is attached; then that track's length is the film's
 * length (projectTargetDurationSeconds), and the row says so instead of offering an edit that would not count.
 */

function Row({ icon, title, words, children }: { icon: string; title: string; words: string; children: React.ReactNode }) {
  return <div className={`${PANEL_2} grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 p-3 transition-colors hover:border-line-strong`} data-sound-row={title}>
    <span aria-hidden className="grid size-9 place-items-center rounded-full bg-linear-to-br from-accent/20 via-brand-violet/15 to-brand-magenta/15 text-base leading-none text-accent ring-1 ring-accent/25">{icon}</span>
    <div className="min-w-0 space-y-2">
      <div><SectionLabel as="h3">{title}</SectionLabel><p className="text-meta text-muted">{words}</p></div>
      {children}
    </div>
  </div>;
}

function LengthRow({ project, onChanged }: { project: Project; onChanged: (project: Project) => void }) {
  const bed = projectAudioBed(project);
  const target = typeof project.targetDurationSeconds === "number" ? project.targetDurationSeconds : null;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seconds = parseLengthInput(draft);
  const problem = draft.trim() === "" ? null
    : seconds === null ? "Write a length like 3:00, 90 or 2m."
      : seconds < 10 || seconds > MAX_VIDEO_SECONDS ? `A film is 0:10 to ${formatClock(MAX_VIDEO_SECONDS)} long.` : null;

  async function save() {
    if (seconds === null || problem) return;
    setBusy(true); setError(null);
    try { onChanged(await patchProject(project.id, { targetDurationSeconds: seconds })); setEditing(false); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not change the length."); }
    finally { setBusy(false); }
  }

  if (bed) return <Row icon="⏱" title="Length" words="The film is as long as its sound.">
    <p className="text-sm"><span className="font-semibold tabular-nums text-fg">{formatClock(bed.track.durationSeconds)}</span>
      <span className="text-muted"> · set by the {bed.slot === "song" ? "song" : "voiceover"}{target !== null && target !== bed.track.durationSeconds ? ` (the ${formatClock(target)} target waits until it is detached)` : ""}</span></p>
  </Row>;

  return <Row icon="⏱" title="Length" words="How long the finished film should run. The Director plans the shots to fill it.">
    {editing ? <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <TextInput aria-label="Film length" value={draft} autoFocus onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter") void save(); if (event.key === "Escape") setEditing(false); }}
          placeholder="3:00" className="w-24 tabular-nums" />
        <Button size="sm" variant="primary" disabled={busy || seconds === null || !!problem} onClick={() => void save()}>{busy ? <Spinner /> : null} Save length</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setEditing(false); setError(null); }}>Cancel</Button>
      </div>
      {(problem || error) && <p role="alert" className="text-meta text-danger">{problem ?? error}</p>}
    </div> : <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm"><span className="font-semibold tabular-nums text-fg">{target !== null ? formatClock(target) : "Not set"}</span>{target !== null && <span className="text-muted"> target</span>}</span>
      <Button size="sm" variant="ghost" onClick={() => { setDraft(target !== null ? formatClock(target) : ""); setError(null); setEditing(true); }}>Change</Button>
    </div>}
  </Row>;
}

/**
 * NOT EVERYTHING IS A MUSIC VIDEO (owner, 2026-11-16: "everything isnt a music video... so it feel like its being
 * forced"). A music video is cut to its song, so the song leads. A Film or a visual piece leads with its length, and
 * music and narration are offered as the optional extras they are.
 */
export function ProjectSoundCard({ project, onChanged }: { project: Project; onChanged: (project: Project) => void }) {
  const musicVideo = project.kind === "music-video";
  const song = musicVideo
    ? <Row icon="♪" title="Song" words="The music video is cut to this song: its beats time the shots and its length is the video's.">
        <ProjectSong project={project} onChanged={onChanged} variant="row" emptyWords="No song yet. Pick one from the radio shelf or upload your own; the board is cut to it." />
      </Row>
    : <Row icon="♪" title="Music · optional" words="A soundtrack under the film. Without one, the film runs to its length and you can add music later.">
        <ProjectSong project={project} onChanged={onChanged} variant="row" emptyWords="No music. That is fine: pick one from the radio shelf or upload your own if you want it." />
      </Row>;
  return <Panel className="space-y-3 p-5 sm:p-6" data-project-sound-card={musicVideo ? "music-video" : "film"}>
    <div><Heading as="h2">{musicVideo ? "Song and length" : "Length and sound"}</Heading>
      <p className="mt-1 text-sm text-muted">{musicVideo
        ? "The song is the clock the video is cut to."
        : "How long the piece runs. Music and narration are optional."}</p></div>
    {musicVideo ? <>{song}<LengthRow project={project} onChanged={onChanged} /></> : <><LengthRow project={project} onChanged={onChanged} />{song}</>}
    <Row icon="🎙" title="Voiceover · optional" words="A narration mixed over everything at export.">
      <ProjectSong project={project} onChanged={onChanged} slot="voiceover" variant="row" />
    </Row>
  </Panel>;
}
