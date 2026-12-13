"use client";

import { useState } from "react";
import { Badge, Button, Field, Spinner, TextInput, Textarea } from "@/components/ui/primitives";
import { generateStoryboardBoard, fetchStoryboardBoard } from "@/lib/api-client";
import {
  STORYBOARD_GENERATE_CONCEPT_MAX_CHARS,
  STORYBOARD_MAX_PANELS,
  type StoryboardBoardV1,
} from "@/lib/projects/storyboard-board-types";

/**
 * WRITE THE BOARD FROM A CONCEPT.
 *
 * The step between picking a look and having something to sketch. Without it a
 * 108-panel board is 108 manual clicks before any work begins, which is the
 * difference between a demo and a tool.
 *
 * Shown only on an EMPTY board. Generating onto a populated one is refused by
 * the route, and offering a button whose only outcome is a refusal is worse than
 * not offering it.
 */
export function StoryboardGeneratePanel({
  projectId,
  brief,
  board,
  disabled,
  onGenerated,
}: {
  projectId: string;
  /**
   * The project's own brief, as the starting concept.
   *
   * This box seeded from `useState("")` and never saw `project.brief`, so the
   * Brief tab -- a whole workspace view with a card that writes that field --
   * had NOTHING downstream reading what it wrote. A producer described their
   * piece there and then typed it again here.
   *
   * Seeded ONCE, at mount, deliberately: after that the box is the producer's.
   * The same ownership rule the character description now follows, for the same
   * reason -- a later edit upstream must never silently replace words somebody
   * is in the middle of writing.
   */
  brief: string;
  board: StoryboardBoardV1;
  disabled: boolean;
  onGenerated: (board: StoryboardBoardV1) => void;
}) {
  const [concept, setConcept] = useState(brief.trim());
  const [sceneCount, setSceneCount] = useState(3);
  const [panelsPerScene, setPanelsPerScene] = useState(3);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<readonly string[]>([]);

  if (board.panels.length > 0) return null;

  const total = sceneCount * panelsPerScene;
  const overCap = total > STORYBOARD_MAX_PANELS;
  /*
   * COUNTED AGAINST THE ROUTE'S OWN LIMIT (#151). This box stopped typing at
   * 2,000 characters while the route accepts 6,000, and a browser's maxLength
   * also cuts a longer paste without a word. So there is no maxLength: the
   * count shows the limit, and the button waits until the words fit.
   */
  const conceptLength = concept.trim().length;
  const conceptTooLong = conceptLength > STORYBOARD_GENERATE_CONCEPT_MAX_CHARS;

  async function generate() {
    setBusy(true);
    setError(null);
    setNotes([]);
    try {
      const result = await generateStoryboardBoard(projectId, {
        concept, sceneCount, panelsPerScene,
      });
      setNotes(result.notes);
      /*
       * Re-read rather than splicing the returned panels into local state: the
       * board is the record, and a client that reconstructs it can disagree with
       * it. One extra request, no possible drift.
       */
      const refreshed = await fetchStoryboardBoard(projectId);
      if (refreshed.board) onGenerated(refreshed.board);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not write the board.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 rounded-md border border-accent/40 bg-accent/5 px-3 py-3">
      <div className="flex items-center gap-2">
        <span className="text-2xs font-semibold uppercase tracking-wider text-muted">
          Start the board
        </span>
        <Badge tone="accent">empty</Badge>
      </div>
      <p className="text-meta leading-relaxed text-muted">
        Describe the piece and the board writes itself: a beat, a camera move and a hold for
        every panel. Set the board style first if you have one, and the panels will describe
        subject instead of repeating it.
      </p>

      <Field label="The piece" htmlFor="storyboard-generate-concept">
        <Textarea
          id="storyboard-generate-concept"
          rows={3}
          value={concept}
          placeholder="a lone synth player on a rainy rooftop at dawn over a quiet post-industrial city, patient and cold, nothing hurries"
          onChange={(event) => setConcept(event.target.value)}
        />
        <p className={`mt-1 text-2xs tabular-nums ${conceptTooLong ? "text-danger" : "text-muted"}`}>
          {conceptLength.toLocaleString("en-US")}/{STORYBOARD_GENERATE_CONCEPT_MAX_CHARS.toLocaleString("en-US")} characters
          {conceptTooLong ? ". Too long for the board writer: shorten it to write the board." : ""}
        </p>
      </Field>

      <div className="flex flex-wrap items-end gap-3">
        <Field label="Scenes" htmlFor="storyboard-generate-scenes" className="w-24">
          <TextInput
            id="storyboard-generate-scenes"
            type="number"
            min={1}
            max={24}
            value={sceneCount}
            onChange={(event) => setSceneCount(clampInt(event.target.value, 1, 24, sceneCount))}
          />
        </Field>
        <Field label="Panels each" htmlFor="storyboard-generate-panels" className="w-28">
          <TextInput
            id="storyboard-generate-panels"
            type="number"
            min={1}
            max={12}
            value={panelsPerScene}
            onChange={(event) => setPanelsPerScene(clampInt(event.target.value, 1, 12, panelsPerScene))}
          />
        </Field>
        <div className="pb-1.5 text-2xs text-muted">
          {total} panels
          {overCap && (
            <span className="ml-1 text-warm">
              over the {STORYBOARD_MAX_PANELS} a board holds
            </span>
          )}
        </div>
      </div>

      {notes.length > 0 && (
        <ul className="space-y-1.5">
          {notes.map((note, index) => (
            <li
              key={index}
              className="rounded-md border border-warm/40 bg-warm/5 px-2.5 py-1.5 text-2xs leading-relaxed text-warm"
            >
              {note}
            </li>
          ))}
        </ul>
      )}

      {error && <p className="text-meta leading-snug text-danger">{error}</p>}

      <div className="flex items-center gap-2">
        <Button
          size="sm"
          variant="primary"
          disabled={busy || disabled || concept.trim().length === 0 || overCap || conceptTooLong}
          onClick={() => void generate()}
        >
          {busy ? <Spinner /> : null} Write {total} panels
        </Button>
        {busy && (
          <span className="text-2xs text-muted">
            Writing scene by scene. Nothing is sketched yet.
          </span>
        )}
      </div>
    </div>
  );
}

function clampInt(raw: string, min: number, max: number, fallback: number): number {
  const next = Number.parseInt(raw, 10);
  if (!Number.isFinite(next)) return fallback;
  return Math.min(max, Math.max(min, next));
}
