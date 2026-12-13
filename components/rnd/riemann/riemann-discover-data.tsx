"use client";
import * as React from "react";
import { cn } from "@/lib/utils";
import { Select, buttonClass } from "@/components/ui/primitives";
import { LoadingLine, Notice } from "@/components/ui/workbench";
import { StatusChip, UnavailableAction } from "@/components/rnd/riemann/riemann-kit";
import { usePreviews } from "@/components/rnd/riemann/use-riemann-results";
import type { RiemannLabState } from "@/components/rnd/riemann/use-riemann-lab";
import { Choice, Deeper, Fact, Formula, Meaning, NothingYet, Step, type Go } from "@/components/rnd/riemann/riemann-discover-kit";
import { roundTrip } from "@/lib/riemann/ui/discover";
import { buildFixtureRequest, type FixtureGenerator, type ServerArtifact } from "@/lib/riemann/ui/bench";
import { entropyReading, histogramHeights } from "@/lib/riemann/ui/preview";
import { deliveredRatio } from "@/lib/riemann/ui/export-flow";
import {
  CODEC_PRESETS, buildPackRequest, buildRestoreRequest, describeRun, formatBytes, formatProgress, newIdempotencyKey, operationAvailability, runEvidenceRows,
  type CapabilitiesView, type RunRecord, type RunRequest,
} from "@/lib/riemann/ui/view-model";

/**
 * DISCOVER: THE TWO DATA QUESTIONS. Compression makes a seeded sample (POST /api/riemann/fixtures through the Lab's
 * createFixture), shows what its bytes look like (the existing preview route), and packs it (POST /api/riemann/runs
 * through submitPack). The exact round trip packs a file the reader chose or uploaded, restores the container into a
 * NEW file (the same runs route), and compares fingerprints. Every write is the reader's own press; each request is
 * sent once under its own key, and the exact body is one disclosure away.
 */

export interface DataGuideProps {
  readonly lab: RiemannLabState;
  readonly capabilities: CapabilitiesView;
  readonly go: Go;
}

/** A plain name for a fixture generator: its own description, else its family. */
function generatorName(generator: FixtureGenerator): string {
  const words = generator.description.trim();
  return words ? words.replace(/\.$/, "") : generator.family;
}

/** Plain names for the generator families (the route's own family ids, unknown ones shown as sent). */
const FAMILY_WORDS: Readonly<Record<string, string>> = {
  text: "Text and logs", random: "Random noise", constant: "Repeated bytes", "pcm-wav": "Audio (WAV)", "already-compressed": "Already compressed",
  "integer-sequence": "Counting numbers", "float-signal": "Sensor signal", "float-special": "Unusual floating-point values", adversarial: "Tricky patterns",
  "tensor-safetensors": "AI model weights", "point-ply": "3-D point cloud", empty: "Empty file",
};
function familyWords(family: string): string {
  return FAMILY_WORDS[family] ?? family;
}
/** The first generator of each approachable family, in a teaching order (text first), and every other generator under More. */
const FEATURED_FAMILIES = ["text", "random", "constant", "pcm-wav", "already-compressed"] as const;
export function sampleKinds(generators: readonly FixtureGenerator[]): { featured: FixtureGenerator[]; more: FixtureGenerator[] } {
  const featured = FEATURED_FAMILIES.flatMap((family) => generators.find((g) => g.family === family) ?? []);
  const shown = new Set(featured.map((g) => g.generatorId));
  const fallback = featured.length ? featured : generators.slice(0, 1);
  return { featured: fallback, more: generators.filter((g) => !shown.has(g.generatorId) && !fallback.includes(g)) };
}

const SIZE_STOPS = [16 * 1024, 64 * 1024, 256 * 1024, 1024 * 1024, 4 * 1024 * 1024] as const;
function sizeLabel(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${bytes / (1024 * 1024)} MB` : `${bytes / 1024} KB`;
}

/** A compression preset this host offers: its codec is available and, for Zstd, its level is listed. */
function presetOffered(capabilities: CapabilitiesView, preset: (typeof CODEC_PRESETS)[number]): boolean {
  const codec = capabilities.codecs[preset.codecId];
  return Boolean(codec?.available) && (preset.level === null || codec.levels.includes(preset.level));
}

/** Find a run by ID: the watched one when it is that run (freshest), else the run list. */
function runOf(lab: RiemannLabState, runId: string | null): RunRecord | null {
  if (!runId) return null;
  if (lab.watched?.runId === runId && lab.watched.run) return lab.watched.run;
  return lab.runs.phase === "ready" ? lab.runs.runs.find((run) => run.runId === runId) ?? null : null;
}

/** One request sent once under a key that is kept with its exact body, so a resend cannot admit twice. */
function useFrozenKey() {
  const ref = React.useRef<{ json: string; key: string } | null>(null);
  return (body: unknown) => {
    const json = JSON.stringify(body);
    if (!ref.current || ref.current.json !== json) ref.current = { json, key: newIdempotencyKey() };
    return ref.current.key;
  };
}

/** A run's progress or end state in one line. */
function RunLine({ run, what }: { run: RunRecord | null; what: string }) {
  if (!run) return <LoadingLine>Reading the {what} run.</LoadingLine>;
  const display = describeRun(run);
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-2 text-meta text-fg/85">
      <StatusChip tone={display.tone} live={display.active}>{display.label}</StatusChip>
      <span className="min-w-0">{display.active ? formatProgress(run) : display.sentence}</span>
    </p>
  );
}

function ExactRequest({ path, body }: { path: string; body: unknown }) {
  return (
    <details className="min-w-0 text-meta text-muted">
      <summary className="focusable w-fit cursor-pointer rounded-sm hover:text-fg">Exact request</summary>
      <pre aria-label="Exact request" className="mt-1.5 max-w-full overflow-x-auto rounded-md border border-line bg-bg/70 p-2 font-mono text-2xs text-fg/85">{`POST ${path}\n\n${JSON.stringify(body, null, 2)}`}</pre>
    </details>
  );
}

/** Original against packed size as two bars, with the saving in words. */
function SizeBars({ original, packed }: { original: number; packed: number }) {
  const top = Math.max(original, packed, 1);
  const ratio = deliveredRatio(original, packed);
  return (
    <div className="space-y-1.5" role="img" aria-label={`Original ${formatBytes(String(original))}, packed ${formatBytes(String(packed))}${ratio ? `, ${ratio.saved}` : ""}.`}>
      {[["Original", original, "bg-muted/60"], ["Packed .zre", packed, "bg-accent"]].map(([label, value, tone]) => (
        <div key={label as string} className="grid grid-cols-[6rem_minmax(0,1fr)_7rem] items-center gap-2 text-meta">
          <span className="text-muted">{label as string}</span>
          <span className="h-3 overflow-hidden rounded-full bg-line/60"><span className={cn("block h-full rounded-full", tone as string)} style={{ width: `${Math.max(0.5, (100 * (value as number)) / top)}%` }} /></span>
          <span className="text-right font-mono tabular-nums text-fg">{formatBytes(String(value))}</span>
        </div>
      ))}
      {ratio && <p className="text-sm font-semibold text-fg">{ratio.saved} <span className="font-normal text-muted">(packed size is {ratio.ratio} × the original)</span></p>}
    </div>
  );
}

/** The verification rows of a finished pack or restore, each separately (never one green badge). */
function EvidenceRows({ run, capabilities }: { run: RunRecord; capabilities: CapabilitiesView }) {
  const rows = runEvidenceRows(run, capabilities.envelope).filter((row) => row.state !== "not_applicable");
  return (
    <ul className="space-y-1">
      {rows.map((row) => (
        <li key={row.id} className="flex min-w-0 flex-wrap items-baseline gap-2 text-meta">
          <StatusChip tone={row.tone}>{row.label}</StatusChip><span className="font-semibold text-fg">{row.title}</span><span className="min-w-0 flex-[1_1_16rem] text-muted">{row.detail}</span>
        </li>
      ))}
    </ul>
  );
}

/** What a sample's bytes look like (the existing preview route): how random they are, and how often each byte value occurs. */
function BytePortrait({ artifactId }: { artifactId: string }) {
  const previews = usePreviews([artifactId]);
  const state = previews.get(artifactId);
  if (!state || state.phase === "loading" || state.phase === "idle") return <LoadingLine>Looking at the bytes.</LoadingLine>;
  if (state.phase === "unreadable") return <Notice tone="warning" title="The bytes could not be previewed">{state.reason}</Notice>;
  const stats = state.value.byteStats;
  const entropy = entropyReading(stats.entropyBitsPerByte);
  const heights = histogramHeights(stats.histogram);
  return (
    <div className="space-y-2">
      <svg role="img" aria-label={`How often each of the 256 byte values occurs in the sample (log scale). Byte entropy ${entropy.value} bits per byte.`} viewBox="0 0 256 48" preserveAspectRatio="none" className="block h-12 w-full rounded-md border border-line bg-bg/60">
        {heights.map((h, i) => h > 0 && <rect key={i} x={i} y={48 - h * 46} width={1} height={h * 46} fill="rgb(34,204,255)" opacity={0.75} />)}
      </svg>
      <div className="flex min-w-0 items-center gap-3">
        <span className="h-2 w-40 shrink-0 overflow-hidden rounded-full bg-line/60" aria-hidden><span className="block h-full rounded-full bg-gradient-to-r from-good via-warm to-danger" style={{ width: `${entropy.fraction * 100}%` }} /></span>
        <p className="text-meta text-fg/85"><b className="font-mono text-fg">{entropy.value}</b> bits per byte: {entropy.words}.</p>
      </div>
      <p className="text-2xs text-muted">The bars show how often each of the 256 possible byte values occurs. Even bars and a value near 8 mean random-looking bytes, which a compressor can barely shrink; a few tall bars mean repetition it can exploit.</p>
    </div>
  );
}

// ── 5. Compression ───────────────────────────────────────────────────────────────────────────────────────────────

export function CompressionGuide({ lab, capabilities, go }: DataGuideProps) {
  const generators = lab.generators.phase === "ready" ? lab.generators.items : [];
  const [generatorId, setGeneratorId] = React.useState<string | null>(null);
  const generator = generators.find((g) => g.generatorId === generatorId) ?? sampleKinds(generators).featured[0] ?? null;
  const sizes = SIZE_STOPS.filter((size) => generator?.maxBytes === null || generator === null || BigInt(size) <= generator.maxBytes);
  const [size, setSize] = React.useState<number>(256 * 1024);
  const chosenSize = sizes.includes(size as (typeof SIZE_STOPS)[number]) ? size : sizes[sizes.length - 1] ?? SIZE_STOPS[0];
  const [seed, setSeed] = React.useState("1");
  const [sample, setSample] = React.useState<ServerArtifact | null>(null);
  const presets = CODEC_PRESETS.filter((preset) => presetOffered(capabilities, preset));
  const [presetId, setPresetId] = React.useState("zstd-3");
  const preset = presets.find((p) => p.id === presetId) ?? presets[0] ?? null;
  const [packRunId, setPackRunId] = React.useState<string | null>(null);
  const fixtureKey = useFrozenKey();
  const packKey = useFrozenKey();
  const pack = operationAvailability(capabilities, "pack");
  const built = buildFixtureRequest(generator, seed, String(chosenSize));
  const packRun = runOf(lab, packRunId);
  const packBody: RunRequest | null = sample && preset ? buildPackRequest(sample, preset) : null;

  const makeSample = async () => {
    if (!built.ok) return;
    setPackRunId(null);
    const made = await lab.createFixture(built.request, fixtureKey(built.request));
    if (made) setSample(made);
  };
  const compress = async () => {
    if (!packBody) return;
    const runId = await lab.submitPack(packBody, packKey(packBody));
    if (runId) setPackRunId(runId);
  };
  const original = packRun?.input?.byteLength ? Number(packRun.input.byteLength) : sample ? Number(sample.byteLength) : null;
  const packed = packRun?.state === "completed" && packRun.output ? Number(packRun.output.byteLength) : null;

  return (
    <>
      <Step n={1} title="Choose some data" hint="The Lab can generate sample data of several kinds, each from a seed, so the same seed always makes the same bytes.">
        {!capabilities.fixtures.available ? <UnavailableAction id="discover-sample" label="Make the sample" reason={capabilities.fixtures.reason ?? "Sample data is not offered on this host."} />
          : lab.generators.phase === "unreadable" ? <Notice tone="warning" title="The sample kinds could not be read">{lab.generators.reason}</Notice>
            : lab.generators.phase !== "ready" ? <LoadingLine>Reading the kinds of sample data.</LoadingLine>
              : (
                <>
                  {(() => {
                    const pick = (g: FixtureGenerator) => { setGeneratorId(g.generatorId); setSample(null); setPackRunId(null); };
                    const chip = (g: FixtureGenerator, label: string) => {
                      const on = g.generatorId === generator?.generatorId;
                      return (
                        <button key={g.generatorId} type="button" role="radio" aria-checked={on} onClick={() => pick(g)} title={generatorName(g)}
                          className={cn("focusable rounded-full border px-2.5 py-1 text-meta font-semibold transition-colors", on ? "border-accent/60 bg-accent/10 text-fg" : "border-line text-muted hover:text-fg")}>{label}</button>
                      );
                    };
                    const { featured, more } = sampleKinds(generators);
                    return (
                      <div className="min-w-0 space-y-2">
                        <div role="radiogroup" aria-label="Kind of data" className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <span className="mr-1 text-meta font-semibold text-fg">Kind of data</span>
                          {featured.map((g) => chip(g, familyWords(g.family)))}
                        </div>
                        {generator && <p className="text-meta text-fg/80"><b className="text-fg">{familyWords(generator.family)}:</b> {generatorName(generator)}.</p>}
                        {more.length > 0 && (
                          <details className="min-w-0 text-meta text-muted" open={more.some((g) => g.generatorId === generator?.generatorId)}>
                            <summary className="focusable w-fit cursor-pointer rounded-sm hover:text-fg">More kinds ({more.length})</summary>
                            <div role="radiogroup" aria-label="More kinds of data" className="mt-2 flex min-w-0 flex-wrap gap-1.5">{more.map((g) => chip(g, `${familyWords(g.family)} · ${generatorName(g)}`))}</div>
                          </details>
                        )}
                      </div>
                    );
                  })()}
                  <Choice label="Size" value={chosenSize} options={sizes.map((value) => ({ id: value, label: sizeLabel(value) }))} onChange={(value) => { setSize(value); setSample(null); setPackRunId(null); }} />
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <button type="button" disabled={!built.ok || lab.fixture.phase === "working"} onClick={() => void makeSample()} className={buttonClass("primary", "sm")}>{lab.fixture.phase === "working" ? "Making…" : "Make the sample"}</button>
                    <span className="text-meta text-muted">Seed <b className="font-mono text-fg">{seed}</b></span>
                    <button type="button" onClick={() => { setSeed(String(1 + Math.floor(Math.random() * 999_999))); setSample(null); setPackRunId(null); }} className={buttonClass("ghost", "xs")}>New seed</button>
                  </div>
                  {built.ok ? <ExactRequest path="/api/riemann/fixtures" body={built.request} /> : <p className="text-meta text-muted">{built.problems.join(" ")}</p>}
                  {lab.fixture.phase === "failed" && <Notice tone="error" title="The sample was not made">{lab.fixture.message}</Notice>}
                </>
              )}
        {sample && (
          <div className="space-y-2 rounded-lg border border-line/70 p-3">
            <p className="text-meta text-fg/85">Sample made: <b className="text-fg">{formatBytes(sample.byteLength)}</b>, fingerprint <span className="font-mono">{sample.sha256.slice(0, 16)}…</span></p>
            <BytePortrait artifactId={sample.artifactId} />
          </div>
        )}
      </Step>
      <Step n={2} title="Squeeze it on this machine" hint="Pick how hard the compressor works. Every pack is checked: the container is decoded again and must give back the exact bytes.">
        {!pack.available ? <UnavailableAction id="discover-compress" label="Compress it" reason={pack.reason ?? "Packing is not offered on this host."} />
          : !sample ? <NothingYet>Make a sample first.</NothingYet>
            : (
              <>
                <Choice label="Effort" value={preset?.id ?? ""} options={presets.map((p) => ({ id: p.id, label: p.label, title: p.blurb }))} onChange={(value) => { setPresetId(value); setPackRunId(null); }} />
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <button type="button" disabled={!packBody || lab.submit.phase === "submitting"} onClick={() => void compress()} className={buttonClass("primary", "sm")}>{lab.submit.phase === "submitting" ? "Starting…" : "Compress it"}</button>
                  <span className="min-w-0 flex-[1_1_14rem] text-meta text-muted">{preset?.blurb} The result is a .zre container kept on this machine with its checks.</span>
                </div>
                {packBody && <ExactRequest path="/api/riemann/runs" body={packBody} />}
                {lab.submit.phase === "failed" && <Notice tone="error" title="Not started">{lab.submit.message}</Notice>}
                {packRunId && <RunLine run={packRun} what="compression" />}
              </>
            )}
      </Step>
      <Step n={3} title="What was measured here">
        {packRun && packRun.state === "completed" && original !== null && packed !== null ? (
          <>
            <SizeBars original={original} packed={packed} />
            <EvidenceRows run={packRun} capabilities={capabilities} />
          </>
        ) : packRun && describeRun(packRun).terminal ? <Notice tone="warning" title="Nothing was produced">{describeRun(packRun).sentence}</Notice>
          : <NothingYet>Make a sample and compress it; the sizes and checks appear here.</NothingYet>}
      </Step>
      <Step n={4} title="What this shows, and what it does not">
        <Meaning
          shows={["How much this one sample shrank with this one setting, and that it restores exactly.", "Random-looking bytes barely shrink; repetitive bytes shrink a lot. The byte picture predicts which."]}
          not={["One file and one setting are not a benchmark: a fair comparison needs many files, repeated runs and a held-out set (Experiments does that).", "Nothing here shows that ideas from the zeta function compress better; the Lab tests such ideas as hypotheses, and they can fail."]} />
        <Deeper links={[
          ...(packRunId ? [{ label: "Open this pack in Exports", onClick: () => go({ view: "exports", run: packRunId }), primary: true }] : [{ label: "Open Exports", onClick: () => go({ view: "exports" }), primary: true }]),
          { label: "Compare methods fairly (Experiments)", onClick: () => go({ view: "experiments", hypothesis: "H-CMP-1" }) },
          ...(packRunId ? [{ label: "Evidence for this run", onClick: () => go({ view: "evidence", evidence: "execution", run: packRunId }) }] : []),
        ]} />
      </Step>
    </>
  );
}

// ── 6. Exact round trip ──────────────────────────────────────────────────────────────────────────────────────────

export function RoundTripGuide({ lab, capabilities, go }: DataGuideProps) {
  const [chosenId, setChosenId] = React.useState<string | null>(null);
  const [packRunId, setPackRunId] = React.useState<string | null>(null);
  const [restoreRunId, setRestoreRunId] = React.useState<string | null>(null);
  const packKey = useFrozenKey();
  const restoreKey = useFrozenKey();
  const uploaded = lab.upload.phase === "done" ? lab.upload.artifact?.artifactId ?? null : null;
  const inputs = lab.inputs;
  const chosen = inputs.find((item) => item.artifactId === (chosenId ?? uploaded)) ?? null;
  const pack = operationAvailability(capabilities, "pack");
  const restore = operationAvailability(capabilities, "restore");
  const balanced = CODEC_PRESETS.find((preset) => preset.id === "zstd-3" && presetOffered(capabilities, preset)) ?? CODEC_PRESETS.find((preset) => presetOffered(capabilities, preset)) ?? null;
  const packRun = runOf(lab, packRunId);
  const restoreRun = runOf(lab, restoreRunId);
  const packBody = chosen && balanced ? buildPackRequest(chosen, balanced) : null;
  const container = packRun?.state === "completed" ? packRun.output : null;
  const restoreBody = container ? buildRestoreRequest(container, null) : null;
  const verdict = roundTrip(packRun, restoreRun);
  const fileInput = React.useRef<HTMLInputElement | null>(null);

  const reset = () => { setPackRunId(null); setRestoreRunId(null); };
  const doPack = async () => { if (!packBody) return; setRestoreRunId(null); const id = await lab.submitPack(packBody, packKey(packBody)); if (id) setPackRunId(id); };
  const doRestore = async () => { if (!restoreBody) return; const id = await lab.submitPack(restoreBody, restoreKey(restoreBody)); if (id) setRestoreRunId(id); };
  const busy = lab.submit.phase === "submitting";

  const node = (label: string, value: string | null, state: "done" | "active" | "waiting") => (
    <li className={cn("min-w-0 flex-1 rounded-lg border px-3 py-2", state === "done" ? "border-good/45 bg-good/5" : state === "active" ? "border-accent/50 bg-accent/5" : "border-dashed border-line-strong/50")}>
      <span className="block text-2xs font-bold uppercase tracking-[0.12em] text-muted">{label}</span>
      <span className="block truncate font-mono text-meta text-fg">{value ?? "—"}</span>
    </li>
  );

  return (
    <>
      <Step n={1} title="Choose a file" hint="Upload any file of your own, or pick one already on this machine. It stays on this machine.">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <input ref={fileInput} type="file" className="sr-only" aria-label="Upload a file" onChange={(event) => { const file = event.currentTarget.files?.[0]; if (file) { setChosenId(null); reset(); void lab.uploadFile(file); } event.currentTarget.value = ""; }} />
          <button type="button" disabled={lab.upload.phase === "creating" || lab.upload.phase === "sending" || capabilities.connection !== "ready" || capabilities.enabled === false} onClick={() => fileInput.current?.click()} className={buttonClass("primary", "sm")}>Upload a file</button>
          {inputs.length > 0 && (
            <label className="flex min-w-0 items-center gap-2 text-meta text-muted">or use
              <Select size="sm" className="min-w-0 max-w-[18rem]" value={chosen?.artifactId ?? ""} onChange={(event) => { setChosenId(event.currentTarget.value || null); reset(); }}>
                <option value="">a file on this machine…</option>
                {inputs.map((item) => <option key={item.artifactId} value={item.artifactId}>{item.label ?? item.artifactId.slice(0, 8)} · {formatBytes(item.byteLength)}</option>)}
              </Select>
            </label>
          )}
        </div>
        {(lab.upload.phase === "creating" || lab.upload.phase === "sending") && <LoadingLine>{lab.upload.message ?? "Uploading."}</LoadingLine>}
        {lab.upload.phase === "failed" && <Notice tone="error" title="Not uploaded">{lab.upload.message}</Notice>}
        {chosen ? <Fact>Chosen: <b>{chosen.label ?? chosen.artifactId.slice(0, 8)}</b>, {formatBytes(chosen.byteLength)}. Its fingerprint (SHA-256) is <span className="break-all font-mono text-meta">{chosen.sha256}</span>.</Fact>
          : <NothingYet>No file chosen yet. Upload one, or make a sample in the compression question.</NothingYet>}
      </Step>
      <Step n={2} title="Pack it, then restore it" hint="Packing writes a .zre container. Restoring decodes that container into a brand-new file; nothing is overwritten.">
        <ol aria-label="Round trip" className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-stretch">
          {node("Your file", chosen ? formatBytes(chosen.byteLength) : null, chosen ? "done" : "waiting")}
          {node(".zre container", container ? formatBytes(container.byteLength) : null, container ? "done" : packRun ? "active" : "waiting")}
          {node("Restored file", restoreRun?.state === "completed" && restoreRun.output ? formatBytes(restoreRun.output.byteLength) : null, restoreRun?.state === "completed" ? "done" : restoreRun ? "active" : "waiting")}
        </ol>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {!pack.available ? <UnavailableAction id="discover-roundtrip-pack" label="Pack it" reason={pack.reason ?? "Packing is not offered on this host."} />
            : <button type="button" disabled={!packBody || busy} onClick={() => void doPack()} className={buttonClass(container ? "subtle" : "primary", "sm")}>Pack it</button>}
          {!restore.available ? <UnavailableAction id="discover-roundtrip-restore" label="Restore it" reason={restore.reason ?? "Restoring is not offered on this host."} />
            : <button type="button" disabled={!restoreBody || busy} onClick={() => void doRestore()} className={buttonClass(container && !restoreRunId ? "primary" : "subtle", "sm")}>Restore it</button>}
        </div>
        {packRunId && <RunLine run={packRun} what="pack" />}
        {restoreRunId && <RunLine run={restoreRun} what="restore" />}
        {lab.submit.phase === "failed" && <Notice tone="error" title="Not started">{lab.submit.message}</Notice>}
        {packBody && <ExactRequest path="/api/riemann/runs" body={restoreBody ?? packBody} />}
      </Step>
      <Step n={3} title="Is it exactly the same file?">
        {verdict.state === "identical" ? (
          <div className="space-y-2 rounded-lg border border-good/40 bg-good/5 p-3">
            <p className="text-base font-semibold text-good">Identical, byte for byte.</p>
            <p className="text-meta text-fg/85">The restored file&apos;s SHA-256 equals the original&apos;s: <span className="break-all font-mono">{verdict.sha256}</span></p>
            <div className="flex flex-wrap gap-2">
              {chosen && <a href={`/api/riemann/artifacts/${chosen.artifactId}`} download className={buttonClass("subtle", "xs")}>Download original</a>}
              {container && <a href={`/api/riemann/artifacts/${container.artifactId}`} download className={buttonClass("subtle", "xs")}>Download .zre</a>}
              {restoreRun?.output && <a href={`/api/riemann/artifacts/${restoreRun.output.artifactId}`} download className={buttonClass("subtle", "xs")}>Download restored file</a>}
            </div>
          </div>
        ) : verdict.state === "different" ? (
          <Notice tone="error" title="The restored file differs">Original <span className="font-mono">{verdict.source}</span>, restored <span className="font-mono">{verdict.restored}</span>.</Notice>
        ) : packRun?.state === "completed" ? (
          <>
            <EvidenceRows run={packRun} capabilities={capabilities} />
            <NothingYet>The pack already decoded its own container and compared the bytes. Press <b className="text-fg">Restore it</b> to make a separate restored file and compare fingerprints yourself.</NothingYet>
          </>
        ) : <NothingYet>Pack and restore a file; the fingerprints are compared here.</NothingYet>}
      </Step>
      <Step n={4} title="What this shows, and what it does not">
        <Meaning
          shows={["Equal SHA-256 fingerprints mean the restored file is the original, bit for bit (a difference in any bit changes the fingerprint).", "The container was checked twice: when it was written, and again when it was restored."]}
          not={["One successful round trip does not prove the packer is correct for every possible file.", "An unencrypted .zre protects nothing: anyone with the container can restore it. Encryption is a separate, explicit choice in Exports."]} />
        <Formula summary="How the check works">
          <p>SHA-256 maps any file to a 256-bit fingerprint. Two different files with the same fingerprint have never been found; the check compares the original&apos;s fingerprint, recorded before packing, with the restored file&apos;s.</p>
        </Formula>
        <Deeper links={[
          { label: "Open Exports (encryption, profiles, history)", onClick: () => go({ view: "exports", ...(packRunId ? { run: packRunId } : {}) }), primary: true },
          ...(restoreRunId ? [{ label: "Evidence for the restore", onClick: () => go({ view: "evidence", evidence: "execution", run: restoreRunId }) }] : []),
        ]} />
      </Step>
    </>
  );
}
