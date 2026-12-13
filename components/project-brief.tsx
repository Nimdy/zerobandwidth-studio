"use client";
import { useState } from "react";
import { Button, Heading, Panel, PANEL_2, PanelTitle, panelSurface, SectionLabel, Spinner, Textarea } from "@/components/ui/primitives";
import { patchProject } from "@/lib/api-client";
import { PROJECT_BRIEF_MAX_CHARS, PROJECT_TREATMENT_MAX_CHARS } from "@/lib/projects/contracts";
import { STORYBOARD_PLANNING_WORDS_MAX_CHARS } from "@/lib/projects/storyboard-board-types";
import type { Project } from "@/lib/projects/types";
import { ProjectBibleRead } from "@/components/project-bible-read";
import { cn } from "@/lib/utils";

const count = (n: number) => n.toLocaleString("en-US");

/**
 * The project's creative brief — the written north star for the whole video —
 * and its treatment, the long-form writing the Director's planning passes read.
 * Project-scoped (not a reusable asset), so it stays in the project workspace
 * even though asset authoring moved to the Canvas Studio. The brief is collapsed
 * to ~3 lines until expanded; the treatment behind a disclosure.
 *
 * NEITHER EDITOR CUTS (#151). Both count against the limit the project PATCH
 * refuses past, and neither sets `maxLength`: a browser cuts a longer paste to
 * fit without a word, which is exactly the silent cut this issue removed. A
 * draft over its limit says so and Save waits until it fits.
 */
export function ProjectBrief({
  project,
  onUpdated,
  showLegacyReading = true,
}: {
  project: Project;
  onUpdated: (project: Project) => void;
  /** Director Film reads through Film notes; Advanced and older callers keep their manifest history. */
  showLegacyReading?: boolean;
}) {
  const brief = (project.brief ?? "").trim();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(brief);
  const [showFull, setShowFull] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const briefTooLong = draft.trim().length > PROJECT_BRIEF_MAX_CHARS;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      onUpdated(await patchProject(project.id, { brief: draft.trim() }));
      setEditing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save brief.");
    } finally {
      setBusy(false);
    }
  }

  /* THE ADOPTED STORY IS THE BRIEF (owner, 2026-11-16). Adopting a Director story saves it as the treatment and
     empties the brief on purpose (the adoption stays current only while the brief is empty), and this card then said
     "No brief yet" under a story the artist had just adopted, inviting a write that would set it aside. */
  const adopted = !!project.directorStoryAdoption && !!project.treatment?.trim() && !brief;
  const replacedBrief = project.directorStoryAdoption?.replacedBrief?.trim() ? project.directorStoryAdoption.replacedBrief : null;
  /* THE STORY AS A PAGE (2026-11-16): the adopted words set like the opening of a script, a quiet quotation mark
     behind them, the rest of the story one press away. */
  if (adopted && !editing) return (
    <Panel className="relative isolate space-y-4 overflow-hidden p-5 sm:p-6" data-adopted-story="">
      <span aria-hidden className="pointer-events-none absolute -right-2 -top-12 -z-10 select-none font-serif text-[12rem] leading-none text-accent/10">&rdquo;</span>
      <div className="min-w-0">
        <Heading as="h2">Your story</Heading>
        <p className="mt-1 text-sm text-muted">You adopted this with the Director. Every step after this is built from it. To change it, tell the Director what to change.</p>
      </div>
      <article className="space-y-2.5 border-l-2 border-accent/50 pl-4">
        <PanelTitle as="h3">{project.name}</PanelTitle>
        <p className={`whitespace-pre-wrap text-base leading-7 text-fg/90 ${showFull ? "" : "line-clamp-6"}`}>{project.treatment!.trim()}</p>
        <button type="button" onClick={() => setShowFull((v) => !v)} className="focusable text-meta text-accent hover:underline">
          {showFull ? "Collapse" : "Read the whole story"}
        </button>
      </article>
      {/* THE BRIEF THIS STORY REPLACED, KEPT WORD FOR WORD (story-identity U3, 2026-11-23): adoption empties the brief so the
          story is the film's one source of words; the marker keeps what it replaced, and here the artist can read it. */}
      {replacedBrief && <details className="text-sm" data-replaced-brief="">
        <summary className="focusable cursor-pointer text-meta text-muted">Your starting idea, replaced when you adopted this story</summary>
        <p className="mt-2 whitespace-pre-wrap leading-6 text-muted">{replacedBrief}</p>
      </details>}
      <ProjectTreatment project={project} onUpdated={onUpdated} showLegacyReading={showLegacyReading} adopted />
    </Panel>
  );

  return (
    <Panel className="p-5">
      <div className="mb-3 flex items-start gap-2">
        <div className="min-w-0">
          <Heading as="h2">Creative Brief</Heading>
          <p className="mt-1 text-sm text-muted">The north star every shot answers to: the story, how it should feel, what it must show.</p>
        </div>
        {!editing && brief && (
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto"
            onClick={() => {
              setDraft(brief);
              setEditing(true);
            }}
          >
            Edit
          </Button>
        )}
      </div>

      {editing ? (
        <div className="space-y-2">
          <Textarea
            rows={8}
            aria-label="Creative brief"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="The north star for this video: story, tone, references, what it must feel like…"
            className="text-sm"
          />
          {briefTooLong && (
            <p role="alert" className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
              The brief is {count(draft.trim().length)} characters; it holds {count(PROJECT_BRIEF_MAX_CHARS)}. Shorten it to
              save, or move the long writing into the treatment below.
            </p>
          )}
          {error && (
            <p className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">{error}</p>
          )}
          <div className="flex items-center gap-2">
            <Button variant="primary" size="sm" onClick={save}
              disabled={busy || briefTooLong}>
              {busy ? <Spinner /> : null} Save brief
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <span className={`ml-auto text-2xs tabular-nums ${briefTooLong ? "text-danger" : "text-muted"}`}>
              {count(draft.trim().length)}/{count(PROJECT_BRIEF_MAX_CHARS)}
            </span>
          </div>
        </div>
      ) : brief ? (
        <div className="space-y-1.5">
          <p className={`whitespace-pre-wrap text-sm leading-relaxed text-fg ${showFull ? "" : "line-clamp-3"}`}>
            {brief}
          </p>
          <button
            type="button"
            onClick={() => setShowFull((v) => !v)}
            className="focusable text-meta text-accent hover:underline"
          >
            {showFull ? "Collapse" : "Show full brief"}
          </button>
        </div>
      ) : (
        <div className={cn(panelSurface(2, "dashed"), "space-y-3 p-4")} data-brief-empty="">
          <p className="text-sm text-fg/85">No brief yet. A few sentences are enough: who it follows, where it happens, and how it should feel.</p>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              setDraft(brief);
              setEditing(true);
            }}
          >
            Write the brief
          </Button>
        </div>
      )}
      <ProjectTreatment project={project} onUpdated={onUpdated} showLegacyReading={showLegacyReading} />
    </Panel>
  );
}

/**
 * THE TREATMENT, WRITTEN HERE (#151). `project.treatment` held up to 20,000
 * characters and was only ever displayed: nothing in the UI wrote it, so a
 * treatment arrived by setup or by the API and could not be pasted, corrected
 * or replaced by hand. It is saved exactly as typed through the ordinary
 * project PATCH, which refuses a longer one with the limit named.
 *
 * The planning passes read the first 6,000 characters, cut at a sentence, and
 * each result says how much it read; the editor says that here too, so a long
 * treatment is not mistaken for one the Director reads whole.
 */
function ProjectTreatment({
  project,
  onUpdated,
  showLegacyReading = true,
  adopted = false,
}: {
  project: Project;
  onUpdated: (project: Project) => void;
  /** Director Film reads through Film notes; Advanced and older callers keep their manifest history. */
  showLegacyReading?: boolean;
  /** The text is the adopted story, shown whole above: offer only the hand edit, and say what it does. */
  adopted?: boolean;
}) {
  const saved = project.treatment ?? "";
  const treatment = saved.trim();
  const [editing, setEditing] = useState(false);
  const [treatmentDraft, setTreatmentDraft] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const length = treatmentDraft.length;
  const tooLong = length > PROJECT_TREATMENT_MAX_CHARS;
  const readInPart = treatmentDraft.trim().length > STORYBOARD_PLANNING_WORDS_MAX_CHARS;

  async function saveTreatment() {
    setBusy(true);
    setError(null);
    try {
      onUpdated(await patchProject(project.id, { treatment: treatmentDraft }));
      setEditing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save the treatment.");
    } finally {
      setBusy(false);
    }
  }

  if (editing) {
    return (
      <div className="mt-3 space-y-2 border-t border-line pt-3">
        <SectionLabel as="h3">The treatment</SectionLabel>
        <Textarea
          rows={14}
          aria-label="Treatment"
          value={treatmentDraft}
          onChange={(e) => setTreatmentDraft(e.target.value)}
          placeholder="Paste or write the long-form treatment: the movements, the images, the world. Saved exactly as written."
          className="text-xs"
        />
        {tooLong && (
          <p role="alert" className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
            The treatment is {count(length)} characters; it holds {count(PROJECT_TREATMENT_MAX_CHARS)}. Shorten it to save.
            Nothing is cut for you.
          </p>
        )}
        {showLegacyReading && !tooLong && readInPart && (
          <p className="text-meta leading-relaxed text-warm">
            The Director reads the whole treatment section by section once it is saved (What the Director read). The card, worlds
            and casting still read the first {count(STORYBOARD_PLANNING_WORDS_MAX_CHARS)} characters, cut at a sentence, and each says how much it read.
          </p>
        )}
        {error && (
          <p className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">{error}</p>
        )}
        <div className="flex items-center gap-2">
          <Button variant="primary" size="sm" onClick={() => void saveTreatment()}
            disabled={busy || tooLong || treatmentDraft === saved}>
            {busy ? <Spinner /> : null} Save treatment
          </Button>
          <Button variant="ghost" size="sm" onClick={() => { setEditing(false); setError(null); }}>
            Cancel
          </Button>
          <span className={`ml-auto text-2xs tabular-nums ${tooLong ? "text-danger" : "text-muted"}`}>
            {count(length)}/{count(PROJECT_TREATMENT_MAX_CHARS)}
          </span>
        </div>
      </div>
    );
  }

  if (adopted) return (
    <details className="text-xs text-muted">
      <summary className="focusable cursor-pointer">Edit the text yourself</summary>
      <div className="mt-2 space-y-2">
        <p>Editing makes it your own text instead of the adopted draft. The Director then reads it again from the start, and steps already accepted ask to be checked again.</p>
        <Button variant="subtle" size="sm" onClick={() => { setTreatmentDraft(saved); setError(null); setEditing(true); }}>Edit the story text</Button>
      </div>
    </details>
  );

  return (
    <div className="mt-3 space-y-2 border-t border-line pt-3">
      <div className="flex items-center gap-2">
        <SectionLabel as="h3">The treatment · optional</SectionLabel>
        <Button variant="ghost" size="sm" className="ml-auto" onClick={() => { setTreatmentDraft(saved); setError(null); setEditing(true); }}>
          {treatment ? "Edit treatment" : "Paste a treatment"}
        </Button>
      </div>
      {treatment ? (
        <details className={cn(PANEL_2, "px-3 py-2")}>
          <summary className="cursor-pointer text-2xs font-semibold uppercase tracking-[0.14em] text-muted">
            The treatment, as pasted · {treatment.length.toLocaleString()} characters
          </summary>
          <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap font-sans text-xs leading-relaxed text-fg">{treatment}</pre>
        </details>
      ) : (
        <p className="text-xs text-muted">
          No treatment yet. Longer writing goes here, up to {count(PROJECT_TREATMENT_MAX_CHARS)} characters: the movements, the images, the world.{" "}
          {showLegacyReading ? "The Director reads all of it, section by section." : "Film notes keep the complete saved treatment for review."}
        </p>
      )}
      {showLegacyReading && <ProjectBibleRead project={project} />}
    </div>
  );
}
