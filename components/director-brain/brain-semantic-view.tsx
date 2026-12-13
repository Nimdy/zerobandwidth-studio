"use client";
import { Badge, SectionLabel, WELL } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import { BrainCopy } from "@/components/director-brain/brain-copy";
import type { DirectorBrainSemantic } from "@/lib/director/brain-semantic";
import type { DirectorBrainDetail } from "@/lib/director/turn-trace-view";

/**
 * WHAT THE SEMANTIC DIRECTOR RECORDED FOR THIS TURN (Director Brain, 2026-11-30), in the order it happens: the artist's
 * message, the model's structured reading (its acts and their subjects, the operation, target words, earlier requests it
 * quoted), the application's decision on it (the intent gate's and the target's recorded checks), what the records
 * verified as carried, the card and its exact command, the press, the owner's result and what was delivered. Every value
 * comes from the stored records (`lib/director/brain-semantic.ts`); "not recorded" is said, never filled in. The reading
 * is the model's structured output, not its private reasoning.
 */

const Field = ({ label, children, model = false }: { label: string; children: React.ReactNode; model?: boolean }) => (
  <div className="min-w-0">
    <dt className="flex flex-wrap items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted">{label}{model && <span className="rounded bg-brand-violet/15 px-1 py-px normal-case tracking-normal text-brand-violet">model output</span>}</dt>
    <dd className="mt-0.5 min-w-0 text-sm text-fg">{children}</dd>
  </div>
);
const Words = ({ value, hidden }: { value: string | null | undefined; hidden?: string }) =>
  value === null || value === undefined ? <span className="italic text-muted">{hidden ?? "not recorded"}</span> : <span className="whitespace-pre-wrap break-words">{value}</span>;
function List({ items, hidden, empty = "none" }: { items: readonly string[] | null; hidden: string; empty?: string }) {
  if (items === null) return <span className="italic text-muted">{hidden}</span>;
  if (!items.length) return <span className="text-muted">{empty}</span>;
  return <ul className="grid gap-1">{items.map((item, index) => <li key={index} className={cn(WELL, "whitespace-pre-wrap break-words px-2 py-1")}>{item}</li>)}</ul>;
}

export function brainSemanticText(semantic: DirectorBrainSemantic, said: string | null): string {
  const lines = [
    `Artist message: ${said ?? (semantic.permitted ? "not available" : "not shown for this turn")}`,
    `Reading: ${semantic.interpretedBy ?? "none"} (${semantic.model ?? "no model"}${semantic.readingMs !== null ? `, ${semantic.readingMs} ms` : ""})${semantic.roomPassId ? ` Room Pass ${semantic.roomPassId}` : ""}`,
    ...semantic.acts.map(act => `  act ${act.act}${act.about ? ` about ${act.about}` : ""}: ${act.words ?? "(words not shown)"}`),
    `Operation: ${semantic.operation ?? "—"}${semantic.studioKind ? ` / Studio ${semantic.studioKind}` : ""}`,
    `Target words: ${semantic.target.words ?? "—"}; candidates ${semantic.target.candidates?.join(", ") || "none"}; shot ${semantic.target.shot ?? "—"}; established ${semantic.target.established ?? "—"}`,
    `Earlier requests quoted: ${semantic.stillWantedQuoted?.join(" | ") ?? (semantic.stillWantedCount ?? "not recorded")}`,
    `Carried (verified): ${semantic.carried ? (semantic.carried.kept?.join(" | ") ?? `${semantic.carried.keptCount}`) : "not recorded"}; dropped: ${semantic.carried ? (semantic.carried.dropped?.join(" | ") ?? `${semantic.carried.droppedCount}`) : "—"}`,
    `Decision: ${semantic.decision ?? "—"}${semantic.withheld ? `; withheld ${semantic.withheld}` : ""}; owner ${semantic.owner ?? "—"}`,
    ...(semantic.checks ?? []).map(check => `  check: ${check}`),
    `Card: ${semantic.card ? `${semantic.card.kind} sha ${semantic.card.commandSha} (${semantic.card.source})` : "none"}`,
    ...(semantic.card?.command ? [`Command: ${semantic.card.command}`] : []),
    `Press: ${semantic.press ? `${semantic.press.at} sha ${semantic.press.commandSha}` : "not pressed (in the conversation read)"}`,
    ...(semantic.press?.reply ? [`Press result: ${semantic.press.reply.changed === null ? "no outcome recorded" : semantic.press.reply.changed ? "changed" : "changed nothing"}; ${semantic.press.reply.statements ? semantic.press.reply.statements.join(" | ") : "(statements not shown for this turn)"}`] : []),
  ];
  return lines.join("\n");
}

export function BrainSemanticView({ detail }: { detail: DirectorBrainDetail | null }) {
  const semantic = detail?.semantic ?? null;
  if (!detail) return <p className="text-sm text-muted">Reading the turn…</p>;
  if (!semantic) return (
    <div className="space-y-2 text-sm text-muted">
      <p data-brain-semantic-source={detail.semanticSource ?? "read"}>{
        detail.semanticSource === "reply-outside-window" ? "The semantic record could not be read here: it is kept on the turn's reply, and that reply is older than the last 1000 messages this reader opens. Nothing is inferred about whether a reading ran."
        : detail.semanticSource === "machine-scope" ? "No semantic record: this turn is the header chat, which has no Film conversation for a reading, card or lead to be kept on."
        : detail.semanticSource === "no-reply" ? "No semantic record: the turn recorded no reply message, and the reading, a card or a lead is kept only on the reply."
        : "No semantic record on this turn's reply: the semantic reading did not run for it (a typed command, a records or fixed answer, the conversation model, or a turn from before the record existed), and it wrote no card or server lead."}</p>
      <p>The timeline still shows every event the turn recorded.</p>
    </div>
  );
  const hidden = "not shown: this turn's words are withheld from this view (an evaluation or experiment turn, or no project)";
  const said = detail.messages.user?.text ?? null;
  return (
    <div className="space-y-4" data-brain-semantic="">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {semantic.recorded ? <Badge tone="good">semantic record v{semantic.version}</Badge> : <Badge tone="muted">no semantic record</Badge>}
          {semantic.card && <Badge tone="accent">{semantic.card.source === "typed-words" ? "card from typed words" : semantic.card.source === "semantic-reading" ? "card from the reading" : "server card"}</Badge>}
          {!semantic.permitted && <Badge tone="warm">words withheld</Badge>}
        </div>
        <BrainCopy text={brainSemanticText(semantic, said)} label="Copy semantic record" />
      </div>

      <dl className="grid gap-3">
        <Field label="Artist message"><Words value={said} hidden={semantic.permitted ? "not available" : hidden} /></Field>
      </dl>

      {!semantic.recorded ? (
        <p className="whitespace-normal break-words text-sm text-muted" data-brain-semantic-reading="none">No reading: the semantic reading did not run for this turn, so there are no acts, operation or decision to show. {semantic.card?.source === "typed-words" ? "A legacy parser read the typed words; the card below is what they were offered as." : "What the turn did record follows."}</p>
      ) : <>
      <section aria-label="The reading" className="space-y-2">
        <SectionLabel as="h4">1 · The reading</SectionLabel>
        <p className="text-sm text-muted">{semantic.interpretedBy === "model" ? `Written by ${semantic.model ?? "the planner model"}${semantic.readingMs !== null ? ` in ${semantic.readingMs} ms` : ""}${semantic.waited ? `, after waiting ${semantic.waited.ms} ms (${semantic.waited.why})` : ""}. This is the model's structured output, constrained to a schema; it is not its private reasoning.` : semantic.interpretedBy ? `Interpreted by: ${semantic.interpretedBy}.` : "No reading recorded."}{semantic.roomPassId ? ` Its call is Room Pass ${semantic.roomPassId}.` : ""}</p>
        <dl className="grid gap-3">
          <Field label="Intent acts, in the message's order" model>
            {semantic.acts.length ? (
              <ol className="grid gap-1">
                {semantic.acts.map((act, index) => (
                  <li key={index} className={cn(WELL, "px-2 py-1.5")}>
                    <span className="mr-1.5 font-semibold text-accent">{act.act}</span>
                    <span className="text-sm text-muted">{act.about ? `about ${act.about}` : "subject not recorded"}</span>
                    <span className="mt-0.5 block"><Words value={act.words} hidden={hidden} /></span>
                  </li>
                ))}
              </ol>
            ) : <span className="italic text-muted">{semantic.notRecorded.includes("intent") ? "not recorded (the record predates intent acts)" : "none"}</span>}
          </Field>
          <Field label="Operation named" model><span className="break-words">{semantic.operation ?? "—"}{semantic.studioKind ? ` · Studio ${semantic.studioKind}` : ""}{semantic.mode ? ` · ${semantic.mode}` : ""}{semantic.agreesToPending ? " · agrees to what waits" : ""}</span></Field>
          <Field label="Changes asked" model><List items={semantic.changes} hidden={hidden} /></Field>
          <Field label="Kept as it is" model><List items={semantic.keep} hidden={hidden} /></Field>
          <Field label="This message's own requests" model><List items={semantic.requests} hidden={hidden} /></Field>
          <Field label="Earlier requests it quoted as still wanted" model>
            {semantic.stillWantedQuoted === null && semantic.stillWantedCount === null ? <span className="italic text-muted">not recorded (older record)</span>
              : <List items={semantic.stillWantedQuoted} hidden={`${semantic.stillWantedCount} quoted; ${hidden}`} />}
          </Field>
          <Field label="Target" model>
            <span className="block break-words">Words: <Words value={semantic.target.words} hidden={semantic.notRecorded.includes("targetWords") ? "not recorded (older record)" : hidden} /></span>
            <span className="block">Candidate Shots: {semantic.target.candidates === null ? <span className="italic text-muted">not recorded (older record)</span> : semantic.target.candidates.length ? semantic.target.candidates.join(", ") : "none"}</span>
          </Field>
        </dl>
      </section>

      <section aria-label="The application's decision" className="space-y-2">
        <SectionLabel as="h4">2 · The application's decision (deterministic)</SectionLabel>
        <dl className="grid gap-3">
          <Field label="Decision">{semantic.decision ?? "—"}{semantic.owner ? ` → ${semantic.owner}` : ""}{semantic.withheld ? ` · withheld ${semantic.withheld} (the acts did not support it)` : ""}</Field>
          <Field label="Target established">{semantic.target.shot !== null ? `Shot ${semantic.target.shot}` : "none"}{semantic.target.established ? ` by ${semantic.target.established}` : ""}</Field>
          <Field label="Recorded checks (the decision's basis)">
            {semantic.checks === null ? <span className="italic text-muted">{semantic.notRecorded.includes("checks") ? "not recorded (older record); the timeline's semantic.decided event carries them" : hidden}</span> : <List items={semantic.checks} hidden={hidden} />}
          </Field>
          {semantic.reason && <Field label="Recorded reason"><Words value={semantic.reason} /></Field>}
          <Field label="Earlier requests the records verified and carried">
            {semantic.carried === null ? <span className="italic text-muted">{semantic.notRecorded.includes("carried") ? "none recorded for this turn" : "none"}</span> : (
              <div className="space-y-1.5">
                <List items={semantic.carried.kept} hidden={`${semantic.carried.keptCount} carried; ${hidden}`} empty="none carried" />
                {semantic.carried.droppedCount > 0 && <><p className="text-sm text-warm">Did not fit the Planner's limit (named on the card):</p><List items={semantic.carried.dropped} hidden={`${semantic.carried.droppedCount} dropped; ${hidden}`} /></>}
              </div>
            )}
          </Field>
        </dl>
      </section>

      </>}

      <section aria-label="Card, press and result" className="space-y-2">
        <SectionLabel as="h4">3 · Card, press and result</SectionLabel>
        <dl className="grid gap-3">
          <Field label="Card">
            {semantic.card ? (
              <div className="space-y-1">
                <p className="break-words"><span className="font-semibold">{semantic.card.kind}</span> · command sha <span className="break-all font-mono text-xs">{semantic.card.commandSha}</span></p>
                {semantic.card.title && <p className="break-words">{semantic.card.title}</p>}
                {semantic.card.lines && <ul className="list-disc pl-4 text-sm">{semantic.card.lines.map((line, index) => <li key={index} className="whitespace-pre-wrap break-words">{line}</li>)}</ul>}
                {semantic.card.question && <p className="break-all text-sm text-muted">Bound to the question {semantic.card.question.messageId} as it stood ({semantic.card.question.status}).</p>}
                {semantic.card.command ? (
                  <details><summary className="cursor-pointer text-sm text-accent">The exact command (proposed arguments)</summary>
                    <pre className={cn(WELL, "mt-1 whitespace-pre-wrap break-all px-2 py-1 font-mono text-xs")}>{semantic.card.command}</pre>
                    <BrainCopy text={semantic.card.command} label="Copy command" />
                  </details>
                ) : <p className="text-sm italic text-muted">{hidden}</p>}
              </div>
            ) : <span className="text-muted">no card</span>}
          </Field>
          <Field label="Press (the artist's confirmation)">
            {semantic.press ? <span className="break-words">Pressed {new Date(semantic.press.at).toLocaleString()} · sha <span className="break-all font-mono text-xs">{semantic.press.commandSha}</span>{semantic.card && semantic.press.commandSha !== semantic.card.commandSha ? " (differs from the card)" : " (the card's sha)"}</span>
              : <span className="text-muted">{semantic.card ? "not pressed in the conversation read" : "nothing to press"}</span>}
          </Field>
          {semantic.press?.reply && (
            <Field label="Owner's result on the press">
              <span className="block">{semantic.press.reply.changed === null ? "no outcome recorded" : semantic.press.reply.changed ? "changed the project" : "changed nothing"}</span>
              <List items={semantic.press.reply.statements} hidden={hidden} empty="no statements" />
              <span className="mt-1 block"><Words value={semantic.press.reply.text} hidden={hidden} /></span>
            </Field>
          )}
          <Field label="This turn's own outcome">{semantic.outcome ? <><span className="block">{semantic.outcome.changed ? "changed the project" : "changed nothing"}</span><List items={semantic.outcome.statements} hidden={hidden} empty="no statements" /></> : <span className="text-muted">none recorded</span>}</Field>
          <Field label="Server's own words ahead of the reply">{semantic.lead ? <Words value={semantic.lead.text} hidden={hidden} /> : <span className="text-muted">none</span>}</Field>
          <Field label="Delivered reply"><Words value={detail.messages.assistant?.text ?? null} hidden={semantic.permitted ? "not available" : hidden} /></Field>
        </dl>
      </section>
      {semantic.notRecorded.length > 0 && <p className="text-sm text-muted">Not in this turn's record (it predates them): {semantic.notRecorded.join(", ")}.</p>}
    </div>
  );
}
