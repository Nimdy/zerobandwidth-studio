"use client";

import { useEffect, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/primitives";
import { Modal } from "@/components/ui/overlay";
import type { SubjectWords } from "@/lib/training/training-subject";
import type { RunGuideSection, RunReadingRow, RunReadingTone } from "@/lib/training/training-run-reading";
import { TrainCard } from "@/components/rnd/lab/train/train-ui";

/**
 * HOW TO READ A RUN (owner 2026-11-13: "lets give better educational data too so people can learn what is happening
 * and why these metrics matter"). Three parts on the Run stop:
 *   - the "Reading this run" card: this run's own numbers, one line each, and why each matters
 *     (lib/training/training-run-reading.ts);
 *   - a line under the strip naming the four stages a row goes through, and which save point to pick;
 *   - this guide, opened from either of them or from a card's "?", at that card's section.
 * Everything here explains; nothing here judges the likeness, starts, stops or renders.
 */

const TONE_DOT: Readonly<Record<RunReadingTone, string>> = { good: "bg-good", watch: "bg-warm", bad: "bg-danger", info: "bg-muted/60" };
const TONE_WORDS: Readonly<Record<RunReadingTone, string>> = { good: "fine", watch: "worth a second look", bad: "a problem", info: "a fact" };

/** A card's "?": opens the guide at its section. */
export function GuideButton({ section, label, onOpen }: { section: RunGuideSection; label: string; onOpen: (section: RunGuideSection) => void }) {
  return <Button size="xs" variant="ghost" aria-label={label} title={label} onClick={() => onOpen(section)}>?</Button>;
}

/** This run's numbers in plain words: what was measured, and why it matters. */
export function RunReadingCard({ rows, onOpen }: { rows: readonly RunReadingRow[]; onOpen: (section: RunGuideSection) => void }) {
  return (
    <TrainCard title="Reading this run" tag="training" tagDetail="this run's own numbers, read by fixed rules (lib/training/training-run-reading.ts); none of them says whether it looks like the subject" right={<Button size="xs" variant="ghost" onClick={() => onOpen("strip")}>How to read a run</Button>} data-train-reading="">
      <ul className="space-y-1.5">
        {rows.map((row) => (
          <li key={row.id} className="flex min-w-0 gap-1.5" data-train-reading-row={row.id} data-tone={row.tone}>
            <span aria-hidden className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", TONE_DOT[row.tone])} />
            <div className="min-w-0 space-y-0.5">
              <p className="text-meta text-fg"><span className="font-semibold">{row.label}</span>{` · ${row.fact}`}<span className="sr-only">{` (${TONE_WORDS[row.tone]})`}</span></p>
              <p className="text-2xs leading-relaxed text-muted">
                {row.meaning}{" "}
                <button type="button" className="focusable text-accent hover:underline" aria-label={`More about ${row.label.toLowerCase()}`} onClick={() => onOpen(row.id)}>More</button>
              </p>
            </div>
          </li>
        ))}
      </ul>
    </TrainCard>
  );
}

/** The line under the strip: the four stages of a row, and which save point to pick. */
export function StripReading({ onOpen }: { onOpen: (section: RunGuideSection) => void }) {
  return (
    <p className="flex min-w-0 shrink-0 flex-wrap items-center gap-x-1 text-2xs text-fg/85" data-train-strip-reading="">
      <span>Read each row left to right:</span>
      <span className="text-muted">untrained →</span>
      <span className="text-muted">learning →</span>
      <span className="text-good">arrived →</span>
      <span className="text-warm">overcooking.</span>
      <span>Pick the save point between the last two; the last one is not always the best.</span>
      <button type="button" className="focusable text-accent hover:underline" onClick={() => onOpen("strip")}>How to read a run</button>
    </p>
  );
}

const SECTIONS: readonly { readonly id: RunGuideSection; readonly label: string }[] = [
  { id: "strip", label: "The strip" },
  { id: "previews", label: "Previews" },
  { id: "loss", label: "Loss" },
  { id: "rate", label: "Learning rate" },
  { id: "memory", label: "Memory" },
  { id: "checkpoints", label: "Checkpoints" },
  { id: "speed", label: "Speed" },
  { id: "next", label: "What next" },
];

/**
 * Scroll the guide to a section once it is on the page, and return a cancel. On the press that opens the guide its
 * sections are not mounted yet (the Modal mounts them after the guide's effect runs), so this looks again on the
 * next frames, up to 30, until the section exists (seen live 2026-11-13: the loss's ? lit the Loss chip and left
 * the guide at its top). Exported for its test.
 */
export function scrollToSection(section: RunGuideSection, page: {
  find: (id: string) => { scrollIntoView?: (options: ScrollIntoViewOptions) => void } | null;
  next?: (look: () => void) => number;
  cancel?: (frame: number) => void;
}): () => void {
  let frame: number | null = null;
  let tries = 0;
  const look = () => {
    frame = null;
    const element = page.find(`run-guide-${section}`);
    if (element) element.scrollIntoView?.({ block: "start" });
    else if (tries < 30 && page.next) { tries += 1; frame = page.next(look); }
  };
  look();
  return () => { if (frame !== null) page.cancel?.(frame); };
}

function Section({ id, title, children }: { id: RunGuideSection; title: string; children: ReactNode }) {
  return (
    <section id={`run-guide-${id}`} data-run-guide-section={id} className="scroll-mt-2 space-y-1">
      <h3 className="text-sm font-semibold text-fg">{title}</h3>
      {children}
    </section>
  );
}

/** The guide: every part of the Run stop, what it measures, why it matters and what it cannot tell you. */
export function RunGuide({ section, onSection, onClose, words, preview }: {
  /** The section open, or null when the guide is closed. */
  section: RunGuideSection | null;
  onSection: (section: RunGuideSection) => void;
  onClose: () => void;
  words: SubjectWords;
  /** The preview plan's size, frames and sampling steps, when the run draws previews. */
  preview: { readonly width: number; readonly height: number; readonly frames: number; readonly steps: number } | null;
}) {
  useEffect(() => (section ? scrollToSection(section, {
    find: (id) => globalThis.document?.getElementById(id) ?? null,
    next: globalThis.requestAnimationFrame ? (look) => globalThis.requestAnimationFrame(look) : undefined,
    cancel: (frame) => globalThis.cancelAnimationFrame?.(frame),
  }) : undefined), [section]);
  const { object, possessive } = words;
  return (
    <Modal open={section !== null} onClose={onClose} labelledBy="run-guide-title" className="max-w-3xl!">
      <div className="flex max-h-[85vh] flex-col gap-2 p-4">
        <h2 id="run-guide-title" className="text-base font-semibold text-fg">How to read a training run</h2>
        <nav aria-label="Guide sections" className="flex flex-wrap gap-1">
          {SECTIONS.map((entry) => <Button key={entry.id} size="xs" variant="chip" selected={section === entry.id} onClick={() => onSection(entry.id)}>{entry.label}</Button>)}
        </nav>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1 text-meta leading-relaxed text-fg/90">
          <Section id="strip" title="The strip: read each row left to right">
            <p>{`Each column is a save point, and each row is one test scene with a fixed seed. Reading a row from left to right shows the LoRA learning ${object}.`}</p>
            <ol className="list-decimal space-y-1 pl-5">
              <li><span className="font-semibold">Untrained (step 0).</span> The model before any training. It does not know the trigger word yet, so it draws anyone, sometimes in another style.</li>
              <li><span className="font-semibold">Learning (the early saves).</span> Someone else, or a mix of people. That is normal: the LoRA has not caught on yet.</li>
              <li><span className="font-semibold text-good">Arrived (the sweet spot).</span>{` Clearly ${object}, and the picture still does what the words say: the place, the light, the pose, the clothes.`}</li>
              <li><span className="font-semibold text-warm">Overcooking (the late saves).</span>{` The same pose, angle or outfit whatever the words say; ${object} looking pasted in under studio light; other people starting to look like ${object}; odd blobs or textures.`}</li>
            </ol>
            <p>Pick the save point between arrived and overcooking. The last one is not automatically the best: training longer only learns the training pictures harder, including the parts you did not mean to teach, such as one outfit or one angle.</p>
            <p className="text-muted">A row that never arrives is often a hard seed, such as a small figure in a crowd. Judge across all the rows, not from one frame.</p>
          </Section>

          <Section id="previews" title="Why the previews look rough">
            <p>{preview
              ? `Each preview is the first frame of a ${preview.frames}-frame clip at ${preview.width}×${preview.height}, with ${preview.steps} sampling steps, drawn by the trainer's own sampler between training steps. That keeps each one to a minute or two.`
              : "This run draws no previews; its checkpoints are judged as Lab takes."}</p>
            <p>The Studio's real renders use the full two-stage pipeline at full size, so they look much better. The previews show where it becomes {object} and where it starts to overcook. Judge decides, with real takes.</p>
            <p className="text-muted">Every preview uses the same scenes and seeds, so the only thing that changes along a row is the training. That is what makes the strip worth reading.</p>
          </Section>

          <Section id="loss" title="Loss: what it measures, and what it cannot">
            <p>At each step the trainer adds noise to one of your pictures and asks the model to take it away again. The loss is how far off it was: lower means it redraws your training pictures more closely.</p>
            <p>It looks flat and jumpy because every step gets a different picture under a different amount of noise, and a LoRA changes only a small part of a big model. That is normal.</p>
            <p>{`It cannot tell you whether it looks like ${object}, whether it still follows the words, or whether it is overcooking. A loss that keeps falling can even mean it is memorising your pictures. The strip answers those questions; the loss does not.`}</p>
            <p><span className="font-semibold">When to worry:</span> it turns into NaN (the run broke at that step), or it climbs and stays up.</p>
            <p className="text-muted">S changes only how the smoothed line is drawn; the dots are what the trainer printed. X switches the axis between steps and clock time.</p>
          </Section>

          <Section id="rate" title="Learning rate">
            <p>How big each correction is. This recipe holds it constant at the value it names. Too high overcooks fast and can break a run; too low takes longer to arrive.</p>
            <p className="text-muted">The Loss card checks that the trainer used exactly the recipe&apos;s value at every step, so a run never trains on a number you did not choose.</p>
          </Section>

          <Section id="memory" title="Memory: the shared pool">
            <p>The Spark&apos;s GPU and system share one pool of memory. The chart stacks what the trainer holds on the GPU, then everything else using memory (hatched); the line hanging from the top is what is still free.</p>
            <p>The red line is the watchdog&apos;s floor. If free memory falls under it, the trainer is stopped before ComfyUI and this app can crash with it. The &ldquo;least free&rdquo; number is how close this run came.</p>
            <p className="text-muted">Swap above zero is not by itself a problem; free memory near the floor is.</p>
          </Section>

          <Section id="checkpoints" title="Checkpoints">
            <p>A checkpoint is the LoRA saved at that step, as a file of its own. Every one is kept, so you can use any save point, not just the last.</p>
            <p>Each is hashed (a fingerprint of its bytes), its weights are checked against what the base model expects, and it is registered as a candidate. What you judge and use is therefore byte for byte what trained.</p>
          </Section>

          <Section id="speed" title="Speed and time">
            <p>Seconds per step, read from the trainer&apos;s own lines. Steps take longer with bigger pictures and longer clips, and every save point adds its previews.</p>
            <p className="text-muted">While a run trains, the ETA is arithmetic from these numbers, and it is labelled as an estimate.</p>
          </Section>

          <Section id="next" title="What to do next">
            <ol className="list-decimal space-y-1 pl-5">
              <li>On the strip, find the save point between arrived and overcooking.</li>
              <li>In Judge, render real takes of the same scenes from it at strength 0.75 and 1. A lower strength often loosens a locked pose or outfit.</li>
              <li>If it overcooks early, use an earlier save point or a lower strength. If it never arrives, the set needs more pictures, or clearer ones.</li>
              <li>{`For the next run, improve the set: captions that name each outfit, so ${object} is not tied to one; a balance of angles, so ${possessive} default is not a profile; and pictures in real places with real light, so ${object} is not lit like a studio.`}</li>
            </ol>
          </Section>
        </div>
        <div className="flex justify-end"><Button size="xs" variant="subtle" onClick={onClose}>Close</Button></div>
      </div>
    </Modal>
  );
}
