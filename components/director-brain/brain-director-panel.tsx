"use client";
import { cn } from "@/lib/utils";
import { Button, Heading, PanelTitle } from "@/components/ui/primitives";
import { BRAIN_LABEL, BRAIN_MONO, BrainDisclosure, BrainNote, BrainStatus } from "@/components/director-brain/brain-ui";
import { BrainEventRecord } from "@/components/director-brain/brain-sequence";
import {
  BRAIN_ARCH_GROUPS, BRAIN_ARCH_LIVE_ONLY, BRAIN_ARCH_NODES, BRAIN_ARCH_UNINSTRUMENTED, brainArchNode, brainTraceNodeSubsystems,
  type BrainArchGroupId, type BrainArchNodeId,
} from "@/lib/director/brain-architecture";
import { BRAIN_ARCH_ORDER, brainArchGroupOf } from "@/lib/director/brain-arch-layout";
import { BRAIN_REGION_COLOR, BRAIN_REGIONS, brainRingRegionLinks } from "@/lib/director/brain-ring";
import type { BrainStep } from "@/lib/director/brain-execution";
import type { BrainStoryChapter, BrainStoryVoice } from "@/lib/director/brain-story";
import { directorTraceNode, type DirectorTurnTrace } from "@/lib/director/turn-trace";

/**
 * THE DIRECTOR BRAIN'S SIDE PANEL (2026-12-01): what you are looking at, in words. At rest, how the Director works and
 * how to watch it; with a turn, what happened and why (`brain-story.ts`), every line read from the records and labelled by
 * who wrote it; with a region or a part selected, what it is, what it works with, and what it did in the turn.
 */

const group = (id: BrainArchGroupId) => BRAIN_ARCH_GROUPS.find(row => row.id === id)!;
const membersOf = (region: BrainArchGroupId) => BRAIN_ARCH_ORDER.filter(id => brainArchGroupOf(id) === region);
const REGION_LINKS = brainRingRegionLinks();
const Dot = ({ region }: { region: BrainArchGroupId }) => <span aria-hidden className="mt-1.5 size-2.5 shrink-0 rounded-full" style={{ background: BRAIN_REGION_COLOR[region] }} />;

const VOICE: Readonly<Record<BrainStoryVoice, { readonly label: string; readonly rule: string; readonly text: string }>> = {
  artist: { label: "You", rule: "border-accent/70", text: "text-accent" },
  model: { label: "Model output", rule: "border-brand-violet/80", text: "text-[color-mix(in_srgb,var(--color-brand-violet)_55%,var(--color-fg))]" },
  application: { label: "The application", rule: "border-line-strong", text: "text-muted" },
  server: { label: "The Studio's words", rule: "border-warm/70", text: "text-warm" },
  mixed: { label: "Model, then a server statement", rule: "border-line-strong", text: "text-fg" },
  unrecorded: { label: "Who wrote it is not recorded", rule: "border-line-strong", text: "text-muted" },
};

export function BrainRestGuide({ onSelectRegion, hasTurns }: { onSelectRegion: (region: BrainArchGroupId) => void; hasTurns: boolean }) {
  return (
    <div className="space-y-6" data-brain-rest-guide="">
      <div className="space-y-2">
        <Heading as="h2">How the Director works</Heading>
        <p className="text-sm leading-6 text-muted">Every request you make passes through these parts of the Director, roughly in this order. Select one to see what it is made of and what it connects to.</p>
      </div>
      <ol className="space-y-1">
        {BRAIN_REGIONS.map((region, index) => (
          <li key={region}>
            <button type="button" onClick={() => onSelectRegion(region)} data-brain-guide-region={region}
              className="focusable flex w-full items-start gap-3 rounded-md px-2 py-2 text-left hover:bg-panel-2/50">
              <span className="w-5 shrink-0 pt-px text-right font-mono text-xs tabular-nums text-muted">{index + 1}</span>
              <Dot region={region} />
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-fg">{group(region).title}</span>
                <span className="mt-0.5 block text-sm leading-6 text-muted">{group(region).about}</span>
              </span>
            </button>
          </li>
        ))}
      </ol>
      <div className="space-y-2">
        <PanelTitle as="h3">See it in action</PanelTitle>
        <p className="text-sm leading-6 text-muted">{hasTurns
          ? "Pick a conversation turn on the left. Its recorded path lights the regions it reached, and Play replays it step by step, at the pace it ran. While a turn is running, it moves here as it happens."
          : "Nothing has been asked yet. Open a project and talk to the Director in its chat: each turn appears on the left, and you can watch it move through these regions and replay it step by step."}</p>
        <p className="text-sm leading-6 text-muted">Everything shown is what the Studio recorded. It does not show a model&apos;s private reasoning: a model&apos;s part is the structured answer it was asked for, stored as it gave it.</p>
      </div>
    </div>
  );
}

export function BrainStory({ chapters, onJump, onSelectRegion }: { chapters: readonly BrainStoryChapter[]; onJump: (seq: number) => void; onSelectRegion: (region: BrainArchGroupId) => void }) {
  return (
    <ol className="space-y-6" data-brain-story="">
      {chapters.map(chapter => (
        <li key={chapter.id} className="space-y-2" data-brain-story-chapter={chapter.id} data-brain-story-state={chapter.state}>
          <button type="button" onClick={() => onSelectRegion(chapter.region)} className="focusable flex items-start gap-2 rounded text-left" data-brain-story-region={chapter.region}>
            <Dot region={chapter.region} />
            <PanelTitle as="h3" className="text-base">{chapter.question}</PanelTitle>
          </button>
          {chapter.lines.length > 0 && (
            <ul className="space-y-2 pl-4">
              {chapter.lines.map((line, index) => {
                const voice = VOICE[line.voice];
                const body = (
                  <>
                    <span className={cn("block text-xs font-semibold", voice.text)}>{voice.label}{line.note ? <span className="font-normal text-muted">{` · ${line.note}`}</span> : null}</span>
                    <span className="mt-0.5 block whitespace-pre-wrap break-words text-sm leading-6 text-fg">{line.text}</span>
                  </>
                );
                return (
                  <li key={index} className={cn("border-l-2 pl-3", voice.rule)} data-brain-story-voice={line.voice}>
                    {line.seq !== null
                      ? <button type="button" onClick={() => onJump(line.seq!)} className="focusable block w-full rounded text-left hover:bg-panel-2/40" data-brain-story-jump={line.seq}>{body}</button>
                      : body}
                  </li>
                );
              })}
            </ul>
          )}
          {chapter.note && <p className={cn("pl-4 text-sm leading-6", chapter.state === "withheld" ? "text-warm" : "text-muted")}>{chapter.note}</p>}
        </li>
      ))}
    </ol>
  );
}

function PartList({ region, selected, onSelectNode, steps }: { region: BrainArchGroupId; selected: BrainArchNodeId | null; onSelectNode: (id: BrainArchNodeId) => void; steps: readonly BrainStep[] | null }) {
  return (
    <ol className="space-y-1">
      {membersOf(region).map((id, index) => {
        const n = steps?.filter(step => step.node === id).length ?? 0;
        return (
          <li key={id}>
            <button type="button" onClick={() => onSelectNode(id)} aria-pressed={selected === id} data-brain-part={id}
              className={cn("focusable flex w-full items-start gap-3 rounded-md px-2 py-2 text-left", selected === id ? "bg-panel-2/70" : "hover:bg-panel-2/40")}>
              <span className="w-5 shrink-0 pt-px text-right font-mono text-xs tabular-nums text-muted">{index + 1}</span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-fg">{brainArchNode(id).title}</span>
                <span className="mt-0.5 block text-sm leading-6 text-muted">{brainArchNode(id).about}</span>
                <span className="mt-1 block text-xs text-muted">
                  {steps ? (n ? `ran in ${n} step${n === 1 ? "" : "s"} of this turn` : BRAIN_ARCH_UNINSTRUMENTED.has(id) ? "records no activity of its own" : "no activity in this turn") : BRAIN_ARCH_UNINSTRUMENTED.has(id) ? "records no activity of its own" : "records its activity"}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

export function BrainRegionDetail({ region, steps, onSelectNode, onSelectRegion, onJump }: {
  region: BrainArchGroupId; steps: readonly BrainStep[] | null; onSelectNode: (id: BrainArchNodeId) => void; onSelectRegion: (region: BrainArchGroupId | null) => void; onJump: (seq: number) => void;
}) {
  const meta = group(region), incoming = REGION_LINKS.filter(link => link.to === region), outgoing = REGION_LINKS.filter(link => link.from === region);
  const mine = steps?.filter(step => brainArchGroupOf(step.node) === region) ?? [];
  return (
    <div className="space-y-6" data-brain-region-detail={region}>
      <div className="space-y-2">
        <div className="flex items-start gap-2"><Dot region={region} /><Heading as="h2">{meta.title}</Heading></div>
        <p className="text-sm leading-6 text-fg">{meta.about}</p>
      </div>
      <section className="space-y-2" aria-label="Its parts">
        <p className={BRAIN_LABEL}>{`Its parts (${membersOf(region).length})`}</p>
        <PartList region={region} selected={null} onSelectNode={onSelectNode} steps={steps} />
      </section>
      {steps && (
        <section className="space-y-2" aria-label="In this turn">
          <p className={BRAIN_LABEL}>In this turn</p>
          {mine.length ? (
            <ul className="space-y-1">{mine.map(step => (
              <li key={step.step}><button type="button" onClick={() => onJump(step.firstSeq)} className="focusable flex w-full gap-3 rounded-md px-2 py-1.5 text-left hover:bg-panel-2/40" data-brain-region-step={step.step}>
                <span className="w-8 shrink-0 text-right font-mono text-xs tabular-nums text-muted">{step.step}</span>
                <span className="min-w-0 text-sm leading-6"><span className="font-semibold text-fg">{brainArchNode(step.node).title}</span><span className="text-muted">{` · ${step.stepEvents[0]?.label ?? ""}`}</span></span>
              </button></li>
            ))}</ul>
          ) : <p className="text-sm text-muted">The turn did not reach this region{membersOf(region).some(id => BRAIN_ARCH_UNINSTRUMENTED.has(id)) ? ", or reached only parts that record no activity of their own" : ""}.</p>}
        </section>
      )}
      <section className="space-y-2" aria-label="What it works with">
        <p className={BRAIN_LABEL}>What it works with</p>
        <p className="text-xs leading-5 text-muted">The architecture: what the code can pass between regions, drawn dotted on the ring. It says nothing about any one turn.</p>
        <ul className="space-y-1.5 text-sm leading-6">
          {incoming.map(link => <li key={`i${link.from}`}><button type="button" className="focusable text-left text-accent hover:underline" onClick={() => onSelectRegion(link.from)}>{group(link.from).title}</button><span className="text-muted">{` feeds it (${link.pairs.length} connection${link.pairs.length === 1 ? "" : "s"})`}</span></li>)}
          {outgoing.map(link => <li key={`o${link.to}`}><span className="text-muted">It feeds </span><button type="button" className="focusable text-left text-[color-mix(in_srgb,var(--color-brand-violet)_55%,var(--color-fg))] hover:underline" onClick={() => onSelectRegion(link.to)}>{group(link.to).title}</button><span className="text-muted">{` (${link.pairs.length})`}</span></li>)}
          {!incoming.length && !outgoing.length && <li className="text-muted">Nothing outside the region.</li>}
        </ul>
      </section>
    </div>
  );
}

export function BrainPartDetail({ node, trace, steps, selectedSeq, onSelectNode, onSelectRegion, onInspect }: {
  node: BrainArchNodeId; trace: DirectorTurnTrace | null; steps: readonly BrainStep[] | null; selectedSeq: number | null;
  onSelectNode: (id: BrainArchNodeId) => void; onSelectRegion: (region: BrainArchGroupId) => void; onInspect: (seq: number) => void;
}) {
  const row = brainArchNode(node), region = row.group;
  const readBy = BRAIN_ARCH_NODES.filter(other => other.dependsOn.includes(node));
  const events = steps?.filter(step => step.node === node).flatMap(step => step.stepEvents) ?? [];
  const link = (id: BrainArchNodeId) => <button key={id} type="button" className="focusable text-left text-sm text-accent hover:underline" onClick={() => onSelectNode(id)}>{brainArchNode(id).title}</button>;
  const list = (items: readonly string[]) => items.length ? <ul className="space-y-1">{items.map(item => <li key={item} className="flex gap-2 text-sm leading-6"><span aria-hidden className="text-muted">·</span><span className="break-words">{item}</span></li>)}</ul> : <p className="text-sm text-muted">None.</p>;
  return (
    <div className="space-y-6" data-brain-part-detail={node}>
      <div className="space-y-2">
        <button type="button" onClick={() => onSelectRegion(region)} className="focusable flex items-center gap-2 rounded text-left"><Dot region={region} /><span className={BRAIN_LABEL}>{group(region).title}</span></button>
        <Heading as="h2">{row.title}</Heading>
        <p className="text-sm leading-6 text-fg">{row.about}</p>
        <div className="flex flex-wrap gap-1.5">
          {BRAIN_ARCH_UNINSTRUMENTED.has(node) ? <BrainStatus tone="muted" glyph="ring">records no activity of its own</BrainStatus> : <BrainStatus tone="good" glyph="dot">records its activity</BrainStatus>}
          {BRAIN_ARCH_LIVE_ONLY.has(node) && <BrainStatus tone="accent" glyph="dot">seen only while a turn is captured live</BrainStatus>}
        </div>
      </div>
      {trace && (
        <section className="space-y-2" aria-label="In this turn">
          <p className={BRAIN_LABEL}>In this turn</p>
          {events.length ? <ul className="space-y-2">{events.map(event => <BrainEventRecord key={event.seq} event={event} selected={event.seq === selectedSeq} onInspect={onInspect} />)}</ul>
            : <BrainNote>{BRAIN_ARCH_UNINSTRUMENTED.has(node) ? "This part records no activity of its own, so the turn cannot say whether it ran; its effect shows only in what came after." : trace.capture.source !== "live" && BRAIN_ARCH_LIVE_ONLY.has(node) ? "Not captured: this turn was recorded before live capture, which is the only way this part's activity is seen." : "It did not run in this turn."}</BrainNote>}
        </section>
      )}
      <section className="space-y-2" aria-label="Takes in"><p className={BRAIN_LABEL}>Takes in</p>{list(row.inputs)}</section>
      <section className="space-y-2" aria-label="Produces"><p className={BRAIN_LABEL}>Produces</p>{list(row.outputs)}</section>
      <section className="space-y-2" aria-label="Connections">
        <p className={BRAIN_LABEL}>Connections</p>
        <p className="text-xs leading-5 text-muted">The architecture, drawn dotted on the ring: what it reads from and what reads it.</p>
        <div className="space-y-1 text-sm"><span className="text-muted">Reads from: </span>{row.dependsOn.length ? <span className="inline-flex flex-wrap gap-x-3">{row.dependsOn.map(link)}</span> : <span className="text-muted">nothing upstream</span>}</div>
        <div className="space-y-1 text-sm"><span className="text-muted">Read by: </span>{readBy.length ? <span className="inline-flex flex-wrap gap-x-3">{readBy.map(other => link(other.id))}</span> : <span className="text-muted">nothing downstream</span>}</div>
      </section>
      {row.limits.length > 0 && <section className="space-y-2" aria-label="Known limits"><p className={BRAIN_LABEL}>Known limits</p>{list(row.limits)}</section>}
      <BrainDisclosure summary="Implementation details: the modules, and how the trace records this part">
        <div className="space-y-3">
          <ul className="space-y-1">{row.owners.map(owner => <li key={owner} className={cn(BRAIN_MONO, "text-fg")}>{owner}</li>)}</ul>
          {row.events.length ? row.events.map((rule, index) => {
            const shared = brainTraceNodeSubsystems(rule.node).filter(other => other.id !== node);
            return <p key={index} className="text-sm leading-6 text-muted">{`Recorded on the trace node “${directorTraceNode(rule.node).title}”${rule.kinds ? `, event kinds ${rule.kinds.join(", ")}` : ""}.${shared.length ? ` That node also records ${shared.map(other => brainArchNode(other.id).title).join(", ")}; each event is assigned by its kind.` : ""}`}</p>;
          }) : <p className="text-sm text-muted">No trace event is recorded for it.</p>}
        </div>
      </BrainDisclosure>
    </div>
  );
}

export function BrainPanelBack({ onBack, label }: { onBack: () => void; label: string }) {
  return <Button size="sm" variant="ghost" onClick={onBack} data-brain-panel-back="">{`← ${label}`}</Button>;
}
