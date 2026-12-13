"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { labRunPosterUrl } from "@/lib/lab/lab-view";
import type { LabWordTestPair, LabWordTestPhrase, LabWordTestSide } from "@/lib/lab/lab-word-test";
import type { WordTestView } from "@/lib/projects/word-test-reading-server";
import { SECTION_LABEL, SectionLabel, buttonClass } from "@/components/ui/primitives";

/**
 * WHAT EACH PHRASE DREW (issue #241, Tier 2): under a Word test's grid. For each phrase, the take with it (the control)
 * beside the take without it, at each seed its receipts bound, with what the picture reader listed only when the
 * phrase was there and the change in the people it listed (and in faces, for readings made before 2026-12-06, when
 * face_census.py still counted them). The lists point at a difference; the pictures beside them are what the artist
 * judges by.
 *
 * Read the pictures (POST /api/word-test/[ladderId]) asks the app's picture reader about every finished version not
 * read yet, on the CPU; nothing renders. Its readings are stored as Lab evidence, and a finding becomes a Word check
 * rule only in a later change, by a human.
 */

async function readError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : `The request answered ${response.status}.`;
}

function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}

function Picture({ view, runId, caption }: { view: WordTestView; runId: string; caption: string }) {
  const output = view.outputs[runId];
  return (
    <figure className="min-w-0 space-y-0.5">
      <span className="flex aspect-video w-full items-center justify-center overflow-hidden rounded bg-black ring-1 ring-inset ring-line">
        {output ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={labRunPosterUrl(runId, 640)} alt={caption} className="h-full w-full object-contain" />
        ) : <span className="text-2xs text-muted">no picture</span>}
      </span>
      <figcaption className="truncate text-2xs text-muted">{caption} · <span className="font-mono">{runId.slice(0, 8)}</span></figcaption>
    </figure>
  );
}

function List({ label, names, tone }: { label: string; names: readonly string[]; tone: string }) {
  return (
    <p className="text-meta leading-relaxed text-fg/90">
      <span className="text-muted">{label}: </span>
      {names.length ? names.map((name, index) => <span key={name}>{index ? ", " : ""}<span className={tone}>{name}</span></span>) : <span className="text-muted">nothing</span>}
    </p>
  );
}

/**
 * WHICH WORDS READ EACH SIDE, AND WHAT WAS CUT (2026-11-22). The reader's words have versions (`word-test-objects`), and
 * a version read with any of them counts as read, so one pair can hold two; and a reading whose answer looped into its
 * budget keeps only what it listed before the loop. Both change what a list can show, so both are said beside it.
 */
function readerNotes(pair: LabWordTestPair, phrase: string): string[] {
  const notes: string[] = [];
  const version = (side: LabWordTestSide) => (side.readerVersion === null ? "words not on record" : `v${side.readerVersion}`);
  if (pair.readersDiffer) notes.push(`Read in different words: the reader's ${version(pair.control)} with it, ${version(pair.arm)} without it. A list difference may come from the words; the pictures decide.`);
  else if (pair.control.readerVersion !== null) notes.push(`Both read with the reader's v${pair.control.readerVersion} words.`);
  const cut = [pair.control.cut ? `with "${phrase}"` : null, pair.arm.cut ? "without it" : null].filter((entry): entry is string => entry !== null);
  if (cut.length) notes.push(`Cut short (${cut.join("; ")}): the reader began repeating itself until its budget ran out, so only what it listed before the repeats is used, and anything it never reached is missing.`);
  return notes;
}

function Pair({ view, phrase, pair }: { view: WordTestView; phrase: LabWordTestPhrase; pair: LabWordTestPair }) {
  return (
    <div data-word-test-pair={pair.seed} className="space-y-1 rounded border border-line/60 bg-bg/40 p-2">
      <p className="font-mono text-2xs text-muted">seed {pair.seed} (from both receipts)</p>
      <div className="grid grid-cols-2 gap-2">
        <Picture view={view} runId={pair.control.runId} caption={`with "${phrase.phrase}"`} />
        <Picture view={view} runId={pair.arm.runId} caption={`without "${phrase.phrase}"`} />
      </div>
      {pair.read ? (
        <>
          <List label="Only with it" names={pair.onlyWithPhrase} tone="font-semibold text-warm" />
          <List label="Only without it" names={pair.onlyWithout} tone="text-fg" />
          <p className="text-2xs text-muted">
            {pair.control.faces !== null || pair.arm.faces !== null
              ? `Faces (face_census.py): ${pair.control.faces ?? "?"} → ${pair.arm.faces ?? "?"}${pair.facesChange ? ` (${signed(pair.facesChange)})` : ""} · `
              : ""}
            {`People the reader listed: ${pair.control.people ?? "?"} → ${pair.arm.people ?? "?"}${pair.peopleChange ? ` (${signed(pair.peopleChange)})` : ""}`}
          </p>
          {readerNotes(pair, phrase.phrase).map((note) => <p key={note} data-word-test-reader-note="" className="text-2xs text-muted">{note}</p>)}
        </>
      ) : (
        <p className="text-2xs text-muted">
          {[pair.control, pair.arm].some((side) => side.reading?.status === "failed")
            ? `Not read: ${[pair.control, pair.arm].map((side) => side.reading?.error).filter(Boolean).join("; ")}`
            : "Not read yet."}
        </p>
      )}
    </div>
  );
}

export function LabWordTestResults({ ladderId, ladderActive }: { ladderId: string; ladderActive: boolean }) {
  const [view, setView] = useState<WordTestView | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = async () => {
    try {
      const response = await fetch(`/api/word-test/${ladderId}`, { cache: "no-store" });
      if (!response.ok) throw new Error(await readError(response));
      setView((await response.json()) as WordTestView);
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : String(cause));
    }
  };

  useEffect(() => {
    setView(null);
    setMessage(null);
    void load();
  }, [ladderId]);

  const reading = view?.reading ?? null;
  useEffect(() => {
    if (!reading && !ladderActive) return;
    const timer = setInterval(() => void load(), 10_000);
    return () => clearInterval(timer);
  }, [ladderId, reading !== null, ladderActive]);

  const read = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch(`/api/word-test/${ladderId}`, { method: "POST" });
      if (!response.ok) throw new Error(await readError(response));
      await load();
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const comparison = view?.comparison ?? null;
  return (
    <section data-word-test-results={ladderId} className="space-y-2 rounded-lg border border-line bg-panel/60 p-3">
      <div className="flex flex-wrap items-baseline gap-2">
        <SectionLabel as="h3">What each phrase drew</SectionLabel>
        {comparison && <span className="text-meta text-muted">{`${comparison.read} of ${comparison.finished} finished versions read`}</span>}
        <button type="button" onClick={() => void read()} disabled={busy || reading !== null || !view || view.unread === 0} className={cn(buttonClass("primary", "xs"), "ml-auto")}>
          {reading ? `Reading ${reading.done + 1} of ${reading.total}…` : busy ? "Starting…" : view && view.unread > 0 ? `Read the pictures (${view.unread})` : "Read the pictures"}
        </button>
      </div>
      <p className="max-w-4xl text-2xs leading-relaxed text-muted">
        The picture reader lists what it sees in each version (a clip&apos;s first, middle and last frames), on the CPU; nothing renders. Each phrase&apos;s versions are set beside the take with it at the seed their receipts bound. A list difference points at something to look at; the two pictures decide.
      </p>
      {message && <p className="text-meta text-danger">{message}</p>}
      {comparison && comparison.seedChanges.length > 0 && (
        <p className="text-meta text-warm">
          {comparison.seedChanges.map((change) => `Render ${change.ordinal + 1}'s receipt bound seed ${change.receiptSeed}, not the ${change.requestedSeed} asked for`).join("; ")}. Each is paired by the seed its receipt bound.
        </p>
      )}
      {view && comparison && comparison.phrases.map((phrase) => (
        <div key={phrase.arm} data-word-test-phrase={phrase.phrase} className="space-y-1.5 rounded-md border border-line/70 p-2">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="text-meta font-semibold text-fg">{phrase.label}</span>
            {phrase.onEverySeed.length > 0
              ? <span className="text-meta text-fg/90"><span className="text-muted">only with it, at every seed: </span><span className="font-semibold text-warm">{phrase.onEverySeed.join(", ")}</span></span>
              : <span className="text-2xs text-muted">{phrase.pairs.filter((pair) => pair.read).length >= 2 ? "nothing listed only with it at every seed" : "needs two read seeds to say what holds at every seed"}</span>}
          </div>
          <div className="grid gap-2 xl:grid-cols-2">
            {phrase.pairs.map((pair) => <Pair key={pair.seed} view={view} phrase={phrase} pair={pair} />)}
          </div>
          {phrase.unpaired.length > 0 && (
            <p className="text-2xs text-muted">{phrase.unpaired.map((entry) => `render ${entry.ordinal + 1}: ${entry.why}`).join("; ")}</p>
          )}
        </div>
      ))}
      {view && (
        <details className="text-2xs text-muted">
          <summary className="cursor-pointer">What the picture reader is asked, exactly</summary>
          <div className="mt-1 space-y-1">
            <p className={SECTION_LABEL}>{`${view.instructions.preset.id} v${view.instructions.preset.version}, a still`}</p>
            <p className="whitespace-pre-wrap rounded bg-bg/60 px-2 py-1 font-mono">{view.instructions.still}</p>
            <p className={SECTION_LABEL}>a clip</p>
            <p className="whitespace-pre-wrap rounded bg-bg/60 px-2 py-1 font-mono">{view.instructions.clip}</p>
            {(view.instructions.earlier ?? []).map((entry) => (
              <div key={entry.version} data-word-test-reader-version={entry.version} className="space-y-1">
                <p className={SECTION_LABEL}>{`v${entry.version}, which earlier readings were asked with: a still`}</p>
                <p className="whitespace-pre-wrap rounded bg-bg/60 px-2 py-1 font-mono">{entry.still}</p>
                <p className={SECTION_LABEL}>a clip</p>
                <p className="whitespace-pre-wrap rounded bg-bg/60 px-2 py-1 font-mono">{entry.clip}</p>
              </div>
            ))}
            <p>A version read with any of these words counts as read; only a failed reading is read again, with the newest words. Each reading is kept as Lab evidence (lab_word_readings, and every reader call in lab_text_runs). A finding becomes a Word check rule only in a later change, by a human.</p>
          </div>
        </details>
      )}
    </section>
  );
}
