"use client";

import { useEffect, useState } from "react";
import { Badge, Button, Field, Panel, SectionLabel, Spinner, Textarea, TextInput } from "@/components/ui/primitives";
import { saveStoryboardSheet } from "@/lib/api-client";
import {
  STORYBOARD_SHEET_LIMITS,
  storyboardBoardDurationSeconds,
  storyboardClock,
  type StoryboardBoardV1,
  type StoryboardSheetField,
} from "@/lib/projects/storyboard-board-types";

/**
 * THE SHEET'S WORDS (#110): what prints around the panels. The sample pack's
 * page has a rail -- synopsis, mood, scene goal -- and a strip under the
 * panels that validates the page against the story and hands off to the next
 * track. This is where an artist writes those. None of it reaches a render;
 * the sketch prompts and the motion lines are on the panels themselves.
 *
 * One save for the five fields, because they are one thought. A blank field
 * clears; the server trims.
 */
const FIELDS: readonly {
  readonly key: StoryboardSheetField;
  readonly label: string;
  readonly hint: string;
  readonly rows: number;
  readonly placeholder: string;
}[] = [
  {
    key: "synopsis",
    label: "Synopsis",
    hint: "A few lines saying what this piece is, before the panels.",
    rows: 4,
    placeholder: "Before world. Before words. Two presences awaken from the same pulse.",
  },
  {
    key: "mood",
    label: "Mood",
    hint: "Words, separated however you like.",
    rows: 1,
    placeholder: "Primordial · Vast · Curious · Reverent",
  },
  {
    key: "sceneGoal",
    label: "Scene goal",
    hint: "What these panels must achieve.",
    rows: 2,
    placeholder: "Show the first nonverbal exchange and the birth of the first connecting line.",
  },
  {
    key: "validation",
    label: "Validation against story",
    hint: "The strip under the panels: what this page establishes, checked against the story.",
    rows: 3,
    placeholder: "This page begins before language and ends with the birth of the first line of structure.",
  },
  {
    key: "handoff",
    label: "Handoff",
    hint: "What the last frame hands to whatever comes next.",
    rows: 1,
    placeholder: "The line divides into intervals → Compile the Night",
  },
];

export function StoryboardSheetEditor({
  projectId,
  board,
  targetSeconds,
  targetSource = "target",
  disabled,
  onSaved,
}: {
  projectId: string;
  board: StoryboardBoardV1;
  /** The existing project timing owner supplies both the length and its source. */
  targetSeconds: number | null;
  targetSource?: "song" | "voiceover" | "target";
  disabled: boolean;
  onSaved: (board: StoryboardBoardV1) => void;
}) {
  const stored = (key: StoryboardSheetField) => board.sheet?.[key] ?? "";
  const [draft, setDraft] = useState<Record<StoryboardSheetField, string>>(() => ({
    synopsis: stored("synopsis"),
    mood: stored("mood"),
    sceneGoal: stored("sceneGoal"),
    validation: stored("validation"),
    handoff: stored("handoff"),
  }));
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /* Follow the stored sheet until the artist types, the way every draft here does. */
  useEffect(() => {
    setDraft({
      synopsis: board.sheet?.synopsis ?? "",
      mood: board.sheet?.mood ?? "",
      sceneGoal: board.sheet?.sceneGoal ?? "",
      validation: board.sheet?.validation ?? "",
      handoff: board.sheet?.handoff ?? "",
    });
  }, [board.sheet]);

  const dirty = FIELDS.some(({ key }) => draft[key] !== stored(key));
  const total = storyboardBoardDurationSeconds(board);
  const pages = Math.max(1, Math.ceil(board.panels.length / 9));
  const filled = FIELDS.filter(({ key }) => stored(key).length > 0).length;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      onSaved(await saveStoryboardSheet(projectId, draft));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The sheet did not save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel className="p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-accent">📄</span>
        <SectionLabel as="h4">The sheet</SectionLabel>
        <Badge tone="muted">{storyboardClock(total)} on the board</Badge>
        {targetSeconds !== null && Math.abs(total - targetSeconds) >= 1 && (
          <Badge tone={total > targetSeconds ? "warm" : "neutral"}>
            {total > targetSeconds ? "over" : "under"} {targetSource === "song" ? "the song" : targetSource === "voiceover" ? "the narration" : "the target length"} by {storyboardClock(Math.abs(total - targetSeconds))}
          </Badge>
        )}
        <Badge tone="muted">{pages === 1 ? "1 page" : `${pages} pages`}</Badge>
        <Button size="sm" className="ml-auto" onClick={() => setOpen((v) => !v)}>
          {open ? "Hide the words" : filled === 0 ? "Write the words" : `Edit the words (${filled} of ${FIELDS.length})`}
        </Button>
      </div>
      <p className="mt-2 text-meta leading-relaxed text-muted">
        One page per nine panels, the way the sample storypack lays it out: a rail with the synopsis,
        mood and scene goal on the left, the panels with their clocks and motion lines, and a strip
        under them that checks the page against the story and hands off to what comes next.
      </p>
      {open && (
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {FIELDS.map(({ key, label, hint, rows, placeholder }) => (
            <Field
              key={key}
              label={label}
              hint={hint}
              htmlFor={`storyboard-sheet-${key}`}
              className={rows > 1 ? "md:col-span-2" : undefined}
            >
              {rows > 1 ? (
                <Textarea
                  id={`storyboard-sheet-${key}`}
                  rows={rows}
                  value={draft[key]}
                  maxLength={STORYBOARD_SHEET_LIMITS[key]}
                  placeholder={placeholder}
                  disabled={disabled || busy}
                  onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.value }))}
                />
              ) : (
                <TextInput
                  id={`storyboard-sheet-${key}`}
                  value={draft[key]}
                  maxLength={STORYBOARD_SHEET_LIMITS[key]}
                  placeholder={placeholder}
                  disabled={disabled || busy}
                  onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.value }))}
                />
              )}
            </Field>
          ))}
          {error && (
            <p className="md:col-span-2 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-meta text-danger">
              {error}
            </p>
          )}
          <div className="md:col-span-2 flex justify-end">
            <Button variant="primary" size="sm" disabled={disabled || busy || !dirty} onClick={() => void save()}>
              {busy ? <Spinner /> : null} Save the sheet
            </Button>
          </div>
        </div>
      )}
    </Panel>
  );
}
