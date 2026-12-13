"use client";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/primitives";
import { effectiveSongReading, SONG_LAYER_LABELS, SONG_LAYERS, type SongReadingV1 } from "@/lib/projects/song-reading";
import type { Project } from "@/lib/projects/types";

const clock = (seconds: number) => {
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, "0")}`;
};

/** A key as a musician writes it: the reader names pitch classes with sharps; flat keys are spelled flat. */
const FLAT_SPELLING: Readonly<Record<string, string>> = { "A#": "Bb", "D#": "Eb", "G#": "Ab" };
function spellKey(key: string, mode: "major" | "minor" | null): string {
  const name = key === "C#" && mode === "major" ? "Db"
    : key === "G#" && mode === "minor" ? "G#"
      : FLAT_SPELLING[key] ?? key;
  return mode ? `${name} ${mode}` : name;
}

const DECIDED_BY: Readonly<Record<SongReadingV1["tempo"]["decidedBy"], string>> = {
  range: "the only octave between 80 and 200 BPM",
  tag: "the tag's declared BPM, among the measured octaves",
  snare: "where the snare sits against the beat",
};
/** Below this the key finder's best and runner-up are too close to name one. */
const KEY_MARGIN_SHOWN = 0.05;
/** Below this the downbeat's phase barely beat the next one. */
const DOWNBEAT_SURE = 0.5;

/**
 * READ THE SONG: its sections, tempo octave, layers and tag, beside the beats.
 *
 * A read-only view of `Project.song.reading` with its overrides applied
 * (`effectiveSongReading`), and one action. Editing — dragging a boundary,
 * splitting, merging, naming — is the next slice; the overrides are already
 * settable through `PATCH /song/reading`, and what they do shows up here.
 *
 * Asked for, not automatic. Owner decision D3 says the reader will run on
 * attach, and §5.9 of the design holds that back until the reader has passed
 * H15 on five shelf songs; until then this button is how a song gets read.
 *
 * What it leads with, and why:
 *  - the TEMPO OCTAVE with its alternates, because an octave error is the one
 *    mistake that ruins every cut and the one a person settles by ear — and
 *    when the audio did not decide it (margin under 1.2) the panel says so.
 *    The alternates are counted from the EFFECTIVE tempo, so after the artist
 *    picks another octave the reader's own pick is still on screen;
 *  - boundary STRENGTH and tag MATCH, both labelled uncalibrated. They were
 *    shown as "confidence" with weak rows dashed, and on the one hand-labelled
 *    song five of the twelve boundaries that are right to 0.01 bar were drawn
 *    as unsure: a number that has not been checked against the thing it
 *    measures is a hypothesis, and the page must not present it as a verdict;
 *  - the downbeat and the key with their own doubt (the key finder is
 *    validated on synthetic chords only);
 *  - the tag's names as SUGGESTIONS, never as facts: the tag is what the
 *    artist asked Suno for, not what the file contains;
 *  - "Vocals: not measured", because silence there would read as "none".
 */
export function TimelineSongReading({ project, onProjectUpdated }: {
  project: Project; onProjectUpdated: (project: Project) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const inFlight = useRef(false);

  const song = project.song;
  /* No song: the Edit stage's one empty-state card says what attaching one opens (2026-09-27). */
  if (!song) return null;
  const effective = effectiveSongReading(song);

  async function read() {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(null); setNote(null);
    try {
      const response = await fetch(`/api/projects/${project.id}/song/reading`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const body = await response.json();
      if (!response.ok) { setError(body?.error ?? "The song could not be read."); return; }
      if (body.reused) setNote("Already read — this is the stored reading of these exact bytes.");
      onProjectUpdated(body.project as Project);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The song could not be read.");
    } finally {
      inFlight.current = false; setBusy(false);
    }
  }

  const reading = effective?.reading;
  const alternates = effective && reading
    ? reading.tempo.octaveCandidates.filter((c) => Math.abs(c.bpm - effective.bpm) / effective.bpm > 0.01)
    : [];
  const readerPick = reading?.tempo.octaveCandidates.find((c) => c.chosen) ?? null;
  const octaveLine = (() => {
    if (!effective || !reading) return null;
    const list = alternates
      .map((c) => `${c.bpm.toFixed(2)} BPM${c.chosen ? " (the reader's pick)" : ""}`).join(" · ") || "none";
    if (effective.tempoChosenBy === "artist") {
      return { accent: false, text: `You chose ${effective.bpm.toFixed(2)} BPM; the reader measured `
        + `${(readerPick?.bpm ?? reading.tempo.bpm).toFixed(2)} BPM. Other readings of the same beats: ${list}` };
    }
    if (reading.tempo.margin < 1.2) {
      return { accent: true, text: `The audio does not settle the octave (margin ${reading.tempo.margin.toFixed(2)}). `
        + `Choose by ear: ${list}` };
    }
    return { accent: false, text: `Other readings of the same beats: ${list}` };
  })();
  const votes = reading?.tempo.octaveVotes;
  const descriptors = reading?.descriptors;
  const keyLine = descriptors?.key
    ? `${(descriptors.keyMargin ?? 0) < KEY_MARGIN_SHOWN ? "too close to call: " : ""}`
      + `${spellKey(descriptors.key, descriptors.mode)}`
      + `${descriptors.keyAlternate ? `, or ${spellKey(descriptors.keyAlternate.key, descriptors.keyAlternate.mode)}` : ""}`
    : "not found";
  return <section aria-label="Song reading" className="space-y-2 rounded-lg border border-line p-3 text-xs">
    <p className="font-semibold">Song reading · {song.name}</p>
    <p className="text-muted">
      Reads the file for its sections, the tempo the drums play, which layers are in each part, and the
      lyrics and section names its tag carries. The measurement decides the times; the tag only suggests names.
    </p>
    <div className="flex flex-wrap items-center gap-2">
      <Button disabled={busy || effective?.locked === true} onClick={read}
        title={effective?.locked ? "This reading is locked. Unlock it before reading the song again." : undefined}>
        {busy ? "Reading…" : "Read the song"}
      </Button>
      {effective?.locked && <span className="text-muted">Locked by the artist.</span>}
    </div>

    {effective && reading && <div className="space-y-2 rounded border border-line/60 p-2">
      <p>
        <strong>{effective.bpm.toFixed(2)} BPM</strong>
        {effective.tempoChosenBy === "artist" ? " (your choice)" : ` (octave by ${DECIDED_BY[reading.tempo.decidedBy]}`
          + `${votes ? `, ${Math.max(votes.slower, votes.faster)} of ${votes.slower + votes.faster} windows` : ""})`}
        {" · "}{reading.tempo.steady ? "one grid" : "drifts — the beats are a list"}
        {" · bar "}{effective.barSeconds.toFixed(3)} s{" · downbeat "}{clock(effective.bars[0] ?? 0)}
        {` (${reading.downbeat.confidence < DOWNBEAT_SURE ? "unverified, " : ""}`
          + `phase margin ${reading.downbeat.confidence.toFixed(2)})`}
      </p>
      {octaveLine && <p className={octaveLine.accent ? "text-accent" : "text-muted"}>{octaveLine.text}</p>}
      {/* Each cell keeps a gutter: beside the held player the table has ~780px, and "Section" ran into "Time". On a
          phone its seven columns need ~474px, so the table scrolls sideways inside its own box, with the edge fade,
          and never widens the page (2026-09-27: it made the whole Edit page 516px wide at 390). */}
      <div className="scroll-fade-x">
      <table className="w-full text-left [&_td]:pr-3 [&_th]:pr-3">
        <thead>
          <tr className="text-muted">
            <th className="py-0.5">Section</th><th>Time</th><th>Bars</th><th>Layers</th><th>Energy</th>
            <th title="How much changed at the boundary. Uncalibrated: not a probability of being right.">Strength</th>
            <th>Name</th>
          </tr>
        </thead>
        <tbody>
          {effective.sections.map((section) => <tr key={`${section.start}`} className="border-t border-line/40">
            <td className="py-0.5">{section.index + 1}</td>
            <td className="whitespace-nowrap tabular-nums">{clock(section.start)}–{clock(section.end)}</td>
            <td>{section.bars.toFixed(section.bars % 1 ? 2 : 0)}</td>
            <td>{SONG_LAYERS.filter((layer) => section.layers[layer]).map((layer) => SONG_LAYER_LABELS[layer]).join(" + ")
              || "none of drums, low hits, sub"}</td>
            <td>{section.energyLevel} (#{section.energyRank})</td>
            <td>{section.index === 0 ? "—" : section.confidence.toFixed(2)}{section.origin === "artist" ? " · yours" : ""}</td>
            <td>{section.label
              ?? (section.suggestedLabel
                ? `${section.suggestedLabel} (tag suggests, match ${section.labelMatch?.toFixed(2)})`
                : "—")}</td>
          </tr>)}
        </tbody>
      </table>
      </div>
      <p className="text-muted">
        Strength and match are uncalibrated heuristics until the reader is checked against labelled songs (H15):
        a low number is not a wrong boundary, and a high one is not a right name.
      </p>
      <p className="text-muted">
        Key (an estimate, not yet checked on real songs): {keyLine}{" · vocals: not measured"}
      </p>
      {reading.warnings.map((warning) => <p key={warning} className="text-accent">{warning}</p>)}
      {effective.overridesStale && <p className="text-accent">
        Your corrections were made against different audio and are not applied.
      </p>}
      {effective.unapplied.map((line) => <p key={line} className="text-muted">Not applied: {line}.</p>)}
      {reading.tag.present
        ? <details>
          <summary className="cursor-pointer">Tag: {reading.tag.sections.length} sections with lyrics</summary>
          {reading.tag.sections.map((section, index) => <div key={`${index}:${section.header}`} className="mt-1">
            <p className="font-semibold">[{section.header}]</p>
            {section.notes.map((line, i) => <p key={`n${i}`} className="text-muted">{line}</p>)}
            {section.lyrics.map((line, i) => <p key={`l${i}`}>{line}</p>)}
          </div>)}
        </details>
        : <p className="text-muted">No lyrics tag in this file.</p>}
    </div>}

    {note && <p className="text-muted">{note}</p>}
    {error && <p role="alert" className="text-danger">{error}</p>}
  </section>;
}
