"use client";

import { cn } from "@/lib/utils";
import type { WordRiskKind } from "@/lib/projects/word-risks";
import { wordPiecesAdvice, wordPiecesSummary, type AdapterTriggerMark, type WordPiecesAnswer, type WordReading } from "@/lib/projects/word-pieces";
import { SECTION_LABEL, SectionLabel } from "@/components/ui/primitives";

/**
 * HOW THE MODEL READS THESE WORDS (issue #276, part 1): the Word check's tokenizer view. Each word of the checked words,
 * split into the pieces the REAL tokenizer of its kind's encoder writes (POST /api/word-check/tokens): LTX 2.5's for a
 * clip's words, the FLUX.2 klein lanes' for a still's. A word whose pieces include a word of their own is listed first,
 * in the trigger check's terms ("Bandwidth" reads Band · width); the library's character names and adapter triggers are
 * marked; and the encoder, the tokenizer's files and their hashes are named. Where still words cannot be tokenized it
 * says so plainly. A read: nothing here sends anything.
 */

export type CheckedPieces = { readonly text: string; readonly kind: WordRiskKind; readonly answer: WordPiecesAnswer };

const KIND_WORDS: Readonly<Record<WordRiskKind, string>> = Object.freeze({ still: "A still's words", motion: "A clip's words" });

/** One entry per word as written and as split, in the order the words first use it, with how often. */
function distinct(words: readonly WordReading[]): { readonly reading: WordReading; readonly count: number }[] {
  const seen = new Map<string, { reading: WordReading; count: number }>();
  for (const reading of words) {
    const key = `${reading.text}\0${reading.pieces.map((piece) => piece.piece).join("\0")}`;
    const entry = seen.get(key);
    if (entry) entry.count += 1;
    else seen.set(key, { reading, count: 1 });
  }
  return [...seen.values()];
}

const STATE_WORDS: Readonly<Record<string, string>> = Object.freeze({ available: "available", candidate: "candidate", retired: "retired", revoked: "revoked" });

/** "the trigger of 10 adapters for Bandwidth: d263604efa87 available, 9 candidate" */
export function adapterTriggerWords(mark: AdapterTriggerMark): string {
  const byState = new Map<string, string[]>();
  for (const adapter of mark.adapters) byState.set(adapter.state, [...(byState.get(adapter.state) ?? []), adapter.sha256.slice(0, 12)]);
  const parts = [...byState.entries()].map(([state, shas]) => (shas.length === 1 ? `${shas[0]} ${STATE_WORDS[state] ?? state}` : `${shas.length} ${STATE_WORDS[state] ?? state}`));
  const count = mark.adapters.length;
  return `the trigger of ${count === 1 ? "an adapter" : `${count} adapters`} for ${mark.subjects.join(" and ")}: ${parts.join(", ")}`;
}

function Pieces({ reading }: { reading: WordReading }) {
  const flagged = new Set(reading.words);
  return (
    <span className="inline-flex flex-wrap items-center gap-0.5">
      {reading.pieces.map((piece, index) => (
        <code
          key={`${piece.start}:${index}`}
          data-word-piece={piece.piece}
          title={`${piece.word ? "a word the vocabulary holds on its own" : "no word of its own"} · id ${piece.id}`}
          className={cn("whitespace-pre rounded px-1 font-mono text-2xs", flagged.has(piece.text) ? "bg-warm/20 text-warm" : "bg-panel-2 text-fg")}
        >
          {piece.piece}
        </code>
      ))}
    </span>
  );
}

export function WordPiecesPanel({ checked, busy, error, text, kind }: {
  /** The last answer, with the words and kind it was asked for. */
  checked: CheckedPieces | null;
  busy: boolean;
  error: string | null;
  /** The words and kind in the form now, to say when the answer is for older ones. */
  text: string;
  kind: WordRiskKind;
}) {
  const answer = checked?.answer ?? null;
  const stale = checked !== null && (checked.text !== text || checked.kind !== kind);
  return (
    <section data-word-pieces={busy ? "reading" : answer ? (answer.available ? "read" : "not-read") : error ? "error" : "empty"} className="min-w-0 space-y-3 rounded-lg border border-line bg-panel/60 p-3">
      <SectionLabel as="h2">How the model reads these words</SectionLabel>
      {busy && <p className="text-meta text-muted">Reading the tokenizer…</p>}
      {!busy && error && <p role="alert" className="text-meta text-danger">{`The pieces could not be read: ${error}`}</p>}
      {!busy && !error && !answer && (
        <p className="max-w-4xl text-meta text-muted">
          Each word appears here split the way the text encoder actually reads it: LTX 2.5&apos;s tokenizer for a clip&apos;s words, the FLUX.2 klein lanes&apos; for a still&apos;s. The pieces are read from the real tokenizer, never guessed.
        </p>
      )}
      {!busy && answer && !answer.available && (
        <p data-word-pieces-unavailable={answer.kind} className="max-w-4xl text-meta text-fg/90">
          {answer.reason}
        </p>
      )}
      {!busy && answer && answer.available && <Reading answer={answer} text={checked?.text ?? ""} stale={stale} />}
    </section>
  );
}

function Reading({ answer, text, stale }: { answer: Extract<WordPiecesAnswer, { available: true }>; text: string; stale: boolean }) {
  const summary = wordPiecesSummary(answer.words);
  const flagged = distinct(answer.words.filter((word) => word.verdict === "word-inside"));
  const marked = distinct(answer.words.filter((word) => word.libraryName || word.trigger));
  const every = distinct(answer.words);
  const tokenizer = answer.tokenizer;
  return (
    <div className="space-y-3">
      {stale && <p className="text-meta text-warm">The words or their kind changed since these pieces were read; check again to read the new ones.</p>}
      {answer.notes.map((note) => <p key={note} data-word-pieces-note="" className="max-w-5xl text-meta text-warm">{note}</p>)}
      <div data-word-pieces-tokenizer={answer.kind} className="max-w-5xl space-y-0.5 rounded-md border border-line/70 bg-bg/40 px-2.5 py-2 text-meta leading-relaxed text-fg/90">
        <p><span className="font-semibold text-fg">{`${KIND_WORDS[answer.kind]}:`}</span>{` ${tokenizer.model}, which ${tokenizer.lanes} load as ${tokenizer.encoderFile}.`}</p>
        <p>{`Tokenizer: ${tokenizer.readFrom}. Built with ${tokenizer.library}; ${tokenizer.vocab.toLocaleString("en-US")} pieces in its vocabulary.`}</p>
        <p className="text-muted">{`The words reach it ${tokenizer.reads}.`}</p>
        <ul className="space-y-0.5 pt-0.5">
          {tokenizer.files.map((file) => (
            <li key={file.name} className="break-all font-mono text-2xs text-muted">{`${file.name} · ${file.bytes.toLocaleString("en-US")} bytes · sha256 ${file.sha256}`}</li>
          ))}
        </ul>
      </div>
      <p className="text-meta text-fg/90">
        {`${summary.words} ${summary.words === 1 ? "word" : "words"}: ${summary.split} split into more than one piece, ${summary.wordInside} with a piece that is a word of its own${summary.wordAndEnding ? `, ${summary.wordAndEnding} only a word and a common ending, which the Word check does not flag` : ""}.`}
      </p>
      {flagged.length > 0 && (
        <ol className="space-y-2">
          {flagged.map(({ reading, count }) => (
            <li key={`${reading.start}`} data-word-pieces-flag={reading.text} className="space-y-1 rounded-md border border-warm/40 bg-warm/5 px-2.5 py-2">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-meta font-semibold text-fg">&ldquo;{reading.text}&rdquo;</span>
                <Pieces reading={reading} />
                {count > 1 && <span className="text-2xs text-muted">{`×${count}`}</span>}
              </p>
              <p className="text-meta leading-relaxed text-fg/90">{wordPiecesAdvice(reading, answer.kind)}</p>
            </li>
          ))}
        </ol>
      )}
      {marked.length > 0 && (
        <ul className="space-y-1.5">
          {marked.map(({ reading }) => (
            <li key={`${reading.start}`} data-word-pieces-mark={reading.text} className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-line/70 bg-bg/40 px-2.5 py-1.5">
              <span className="text-meta font-semibold text-fg">&ldquo;{reading.text}&rdquo;</span>
              <Pieces reading={reading} />
              <span className="text-meta text-fg/90">
                {[
                  reading.libraryName ? `part of ${reading.libraryName}, a character's name in your library (W22 flags it above)` : null,
                  reading.trigger ? adapterTriggerWords(reading.trigger) : null,
                ].filter(Boolean).join("; ")}
              </span>
            </li>
          ))}
        </ul>
      )}
      <details className="rounded border border-line/70 bg-bg/40">
        <summary className="cursor-pointer px-2 py-1.5 text-meta text-muted">{`Every word's pieces (${every.length} as written and split)`}</summary>
        <div className="space-y-1.5 px-2 pb-2">
          <p className={SECTION_LABEL}>As the tokenizer writes them, word-start marker included; the pieces cover the words with no gap</p>
          <ul data-word-pieces-every="" className="flex flex-wrap gap-x-3 gap-y-1.5">
            {every.map(({ reading }) => (
              <li key={`${reading.start}`} className="inline-flex items-center gap-1">
                <span className={cn("text-meta", reading.verdict === "word-inside" ? "text-warm" : "text-fg/90")}>{text.slice(reading.start, reading.end)}</span>
                <Pieces reading={reading} />
              </li>
            ))}
          </ul>
        </div>
      </details>
    </div>
  );
}
