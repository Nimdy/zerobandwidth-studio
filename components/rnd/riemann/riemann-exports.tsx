"use client";
import * as React from "react";
import { Segmented, buttonClass } from "@/components/ui/primitives";
import { EmptyState, LoadingLine, Notice, WorkbenchPanel } from "@/components/ui/workbench";
import { FactList, Kicker, MonoBlock, RunSummaryRow, StatusChip, UnavailableAction } from "@/components/rnd/riemann/riemann-kit";
import { Eyebrow, MiniWave, Tag, TechDetails } from "@/components/rnd/riemann/riemann-instruments";
import { compressionRunsOf, usePreviews, useProfileStatus, useRawReports, useResultsIndex } from "@/components/rnd/riemann/use-riemann-results";
import { artifactTitle, describeProvenance, type ServerArtifact } from "@/lib/riemann/ui/bench";
import {
  CLASSICAL_ENVELOPE_PROFILE_ID, CODEC_PRESETS, PQ_ENVELOPE_PROFILE_ID, buildPackRequest, buildRestoreRequest, codecLabel, describeRun, envelopeProfileLabel, formatByteDelta, formatBytes, formatBytesShort, formatDuration, formatProgress, isComputationRun, isExperimentRun,
  newIdempotencyKey, operationAvailability, protectionLabel, runEvidenceRows, runOperation, stageText, verificationPanel,
  type CapabilitiesView, type EnvelopeProfileChoice, type EvidenceRow, type RunRecord, type RunRequest,
} from "@/lib/riemann/ui/view-model";
import {
  IDENTITY_SETUP_COMMANDS, PQ_IDENTITY_SETUP_COMMANDS, buildRecipientRequest, envelopeBlocker, envelopeChoice, kindForProfile, recipientDraftProblem, recipientKindView, recoveryRecipientFor, shortFingerprint,
  type IdentityView, type RecipientView,
} from "@/lib/riemann/ui/envelope";
import { armForCodec, deliveredRatio, exportStages, measuredSizes, packOutputFacts, researchProfiles, type ExportStage, type MeasuredSize } from "@/lib/riemann/ui/export-flow";
import type { Listing, RiemannLabState, RunsState } from "@/components/rnd/riemann/use-riemann-lab";
import { ForensicExportSource, ForensicRestoreRows } from "@/components/rnd/riemann/riemann-forensic-input";
import { forensicLineageView } from "@/lib/riemann/ui/forensic-wrapper";
import { StudioArtifactSource, StudioSourceNote } from "@/components/rnd/riemann/riemann-studio-input";

/**
 * EXPORTS: one compact workflow, Source → Compression → Encryption → Verification → Artifact. The selected source is
 * prominent; codec choices (raw, zstd levels) carry the size a benchmark MEASURED for these exact bytes when one did,
 * and nothing when none did; research profiles are visible and disabled ("eligible, not admitted"); the envelope is an
 * explicit recovery identity and explicit public recipients. Preview the frozen request (body and Idempotency-Key
 * exactly as sent) → Create export → monitor (refresh-safe through ?run=) → the result as original, delivered, ratio and
 * time with three separate evidence rows, and Download / Verify / Restore.
 *
 * The envelope (only when the capabilities route reports the pinned provider verified on this host): an explicit
 * recovery identity (its NONSECRET record; registered on the host by the local operator CLI, never here), explicit
 * public recipients — the recovery identity's own recipient shown as required and selected, nothing hidden added —
 * and an inline form that registers a PUBLIC recipient. The server issues the identity authorization itself, in its
 * own memory, at admission; the page never sees or sends one. The envelope profile is explicit: classical X25519
 * (age-x25519/v1, the default) or upstream age's post-quantum hybrid mode (age-mlkem768x25519/v1, ML-KEM-768 + X25519,
 * offered only when the capabilities route lists it available); with the hybrid profile only post-quantum (age1pq1…)
 * identities and recipients are offered. A result shows the profile the server read from the file's own header.
 *
 * OPEN AND VERIFY restores a chosen .zre or .zre.age into a NEW restored-file artifact (nothing existing is replaced),
 * naming the identity for an encrypted one, and shows the same separated evidence; a refusal says nothing was produced.
 *
 * FORENSICS (P12): the input may instead be a finalized Forensics export, resolved by its ID and recorded SHA-256
 * (riemann-forensic-input.tsx). Restoring a container made from one shows three separate rows — envelope
 * authentication, byte-exact parent export, the original Forensics verifier — and a verdict no envelope row can give.
 */

function EvidenceRows({ rows }: { rows: readonly EvidenceRow[] }) {
  return (
    <ul className="space-y-2">
      {rows.map((row) => (
        <li key={row.id} className="min-w-0 rounded-md border border-line/70 bg-panel-2/30 p-2">
          <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-meta font-semibold text-fg">{row.title}</span><StatusChip tone={row.tone}>{row.label}</StatusChip></div>
          <p className="mt-1 break-words text-meta text-muted">{row.detail}</p>
        </li>
      ))}
    </ul>
  );
}

interface Frozen { readonly request: RunRequest; readonly key: string }

function listingItems<T>(listing: Listing<T>): T[] {
  return listing.phase === "ready" ? listing.items : [];
}

/** The nonsecret identity records as a radio list, or the LOCAL setup commands when none is registered. */
function IdentityPicker({ listing, value, onChange, legend, postQuantumOnly = false }: { listing: Listing<IdentityView>; value: string | null; onChange: (identityId: string) => void; legend: string; postQuantumOnly?: boolean }) {
  if (listing.phase === "idle" || listing.phase === "loading") return <LoadingLine>Reading the identities registered on this host.</LoadingLine>;
  if (listing.phase === "unreadable") return <Notice tone="warning" title="Identities could not be read">{listing.reason}</Notice>;
  const items = postQuantumOnly ? listing.items.filter((identity) => recipientKindView(identity.recipient) === "mlkem768x25519") : listing.items;
  if (items.length === 0) {
    return (
      <div className="space-y-1.5">
        <Notice tone="info" title={postQuantumOnly ? "No post-quantum identity is registered on this host" : "No identity is registered on this host"}>
          An encrypted export is decrypted and verified with a recovery identity you hold before it is published{postQuantumOnly ? "; the post-quantum hybrid profile needs a post-quantum (age1pq1…) one" : ""}. Identities are registered only by the local operator on the server, never through this page: run one of these in the Studio checkout on the serving host, with the server&apos;s environment, then reload.
        </Notice>
        <MonoBlock label="Local identity setup">{(postQuantumOnly ? PQ_IDENTITY_SETUP_COMMANDS : IDENTITY_SETUP_COMMANDS).join("\n")}</MonoBlock>
      </div>
    );
  }
  return (
    <ul className="grid min-w-0 gap-1.5 md:grid-cols-2" role="radiogroup" aria-label={legend}>
      {items.map((identity) => {
        const on = value === identity.identityId;
        return (
          <li key={identity.identityId} className="min-w-0">
            <button type="button" role="radio" aria-checked={on} onClick={() => onChange(identity.identityId)} className={`focusable flex w-full min-w-0 flex-col items-start gap-0.5 rounded-md border px-2.5 py-1.5 text-left text-meta ${on ? "border-accent/60 bg-accent/5 text-fg" : "border-line text-muted hover:text-fg"}`}>
              <span className="break-words font-semibold text-fg">{identity.label}{identity.synthetic ? " · synthetic (disposable)" : ""}{recipientKindView(identity.recipient) === "mlkem768x25519" ? " · post-quantum" : ""}</span>
              <span className="break-all font-mono">{shortFingerprint(identity.fingerprint)} · {recipientKindView(identity.recipient) === "mlkem768x25519" ? `${identity.recipient.slice(0, 24)}…` : identity.recipient}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** The explicit envelope choice: recovery identity, recipients (recovery one required), and a public-recipient form. */
function EnvelopeSetup({ lab, profileId, identityId, selected, onIdentity, onToggle, onRegistered }: {
  lab: RiemannLabState;
  profileId: EnvelopeProfileChoice;
  identityId: string | null;
  selected: readonly string[];
  onIdentity: (identityId: string) => void;
  onToggle: (recipientId: string) => void;
  onRegistered: (recipient: RecipientView) => void;
}) {
  const pq = profileId === PQ_ENVELOPE_PROFILE_ID;
  const kind = kindForProfile(profileId);
  // Only identities and recipients of the profile's one kind are offered: the profile never mixes kinds. A recipient of
  // the other kind that is still SELECTED (the profile was switched) stays visible, flagged, so it can be unticked —
  // never hidden while it is in the selection; the page refuses to send it (envelopeBlocker) and so does the server.
  const identities = listingItems(lab.identities).filter((i) => recipientKindView(i.recipient) === kind);
  const recipients = listingItems(lab.recipients).filter((r) => !r.retired && (recipientKindView(r.recipient) === kind || selected.includes(r.recipientId)));
  const identity = identities.find((i) => i.identityId === identityId) ?? null;
  const recovery = recoveryRecipientFor(identity, recipients);
  const [label, setLabel] = React.useState("");
  const [text, setText] = React.useState("");
  const [adding, setAdding] = React.useState<{ phase: "idle" | "working" | "failed" | "done"; message: string | null; key: string }>(() => ({ phase: "idle", message: null, key: newIdempotencyKey() }));
  const register = async (request: ReturnType<typeof buildRecipientRequest>) => {
    setAdding((current) => ({ ...current, phase: "working", message: null }));
    const result = await lab.addRecipient(request, adding.key);
    if (result.ok) {
      setAdding({ phase: "done", message: `Registered ${result.recipient.label} (${result.recipient.shortFingerprint}).`, key: newIdempotencyKey() });
      setLabel(""); setText("");
      onRegistered(result.recipient);
    } else {
      setAdding((current) => ({ ...current, phase: "failed", message: result.message }));
    }
  };
  const draftProblem = recipientDraftProblem(label, text);
  return (
    <div className="min-w-0 space-y-3 rounded-lg border border-line/70 bg-panel-2/20 p-2.5">
      <div className="space-y-1.5">
        <Kicker>Recovery identity</Kicker>
        <IdentityPicker listing={lab.identities} value={identityId} onChange={onIdentity} legend="Recovery identity" postQuantumOnly={pq} />
        {identity && !recovery && (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-meta text-muted">This identity&apos;s public recipient is not registered as a recipient yet.</p>
            <button type="button" disabled={adding.phase === "working"} onClick={() => { void register(buildRecipientRequest(identity.label, identity.recipient)); }} className={buttonClass("subtle", "xs")}>Register its public recipient</button>
          </div>
        )}
      </div>
      <div className="space-y-1.5">
        <Kicker>Recipients</Kicker>
        {lab.recipients.phase === "unreadable" ? <Notice tone="warning" title="Recipients could not be read">{lab.recipients.reason}</Notice>
          : recipients.length === 0 ? <p className="text-meta text-muted">{pq ? "No post-quantum (age1pq1…) public recipients are registered yet." : "No public recipients are registered yet."}</p>
            : (
              <ul className="space-y-1" aria-label="Recipients">
                {recipients.map((recipient) => {
                  const required = recovery?.recipientId === recipient.recipientId;
                  const on = selected.includes(recipient.recipientId);
                  return (
                    <li key={recipient.recipientId} className="min-w-0">
                      <label className="flex min-w-0 items-start gap-2 text-meta">
                        <input type="checkbox" checked={on} disabled={required && on} onChange={() => onToggle(recipient.recipientId)} className="mt-0.5" />
                        <span className="min-w-0 break-words text-fg/90">{recipient.label}{required ? " — recovery recipient (required)" : ""}{recipientKindView(recipient.recipient) !== kind ? (pq ? " — classical X25519: not allowed with the post-quantum profile; untick it" : " — post-quantum: belongs to the post-quantum profile; untick it") : ""} <span className="break-all font-mono text-muted">{recipient.shortFingerprint}</span></span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
        <p className="text-meta text-fg/90">The recovery identity&apos;s recipient is included; no hidden recipient is added. Every recipient in the preview can open the file; a label is display text, not proof of who holds the key.</p>
      </div>
      <div className="space-y-1.5">
        <Kicker>Add a public recipient</Kicker>
        <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]">
          <input type="text" aria-label="Recipient label" placeholder="Label" value={label} maxLength={80} onChange={(event) => setLabel(event.currentTarget.value)} className="min-w-0 rounded-md border border-line bg-bg px-2 py-1 text-meta" />
          <input type="text" aria-label="Public age recipient" placeholder={pq ? "age1pq1…" : "age1…"} value={text} spellCheck={false} autoComplete="off" onChange={(event) => setText(event.currentTarget.value)} className="min-w-0 rounded-md border border-line bg-bg px-2 py-1 font-mono text-meta" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={draftProblem !== null || adding.phase === "working"} aria-describedby="riemann-recipient-note" onClick={() => { void register(buildRecipientRequest(label, text)); }} className={buttonClass("subtle", "xs")}>{adding.phase === "working" ? "Adding…" : "Add recipient"}</button>
          <span id="riemann-recipient-note" className="text-meta text-muted">{draftProblem ?? (pq ? "Public post-quantum keys only (age1pq1…, from age-keygen -pq). The server checks the full Bech32 checksum and length; a classical key is registered but not offered for this profile." : "Public keys only (age1…). The server checks the full Bech32 checksum; SSH, plugin, passphrase and secret keys are refused.")}</span>
        </div>
        {adding.phase === "failed" && adding.message && <Notice tone="error" title="Recipient not registered">{adding.message}</Notice>}
        {adding.phase === "done" && adding.message && <Notice tone="good" announce="polite">{adding.message}</Notice>}
      </div>
    </div>
  );
}

/** A pack of a Forensics export names its parent and what the wrapper is not. */
function LineageNote({ run }: { run: RunRecord }) {
  const lineage = forensicLineageView(run);
  if (!lineage) return null;
  return (
    <p className="break-words text-meta text-fg/90">
      Wraps Forensics export <span className="break-all font-mono">{lineage.exportId ?? "unknown"}</span> (archive SHA-256 <span className="break-all font-mono">{lineage.archiveSha256 ?? "unknown"}</span>; originals {lineage.includeOriginals === null ? "not recorded" : lineage.includeOriginals ? "included by the source export" : "omitted by the source export"}). {lineage.statement}
    </p>
  );
}

/** The result of a completed run, by what it produced. */
function ResultFacts({ run, capabilities, library }: { run: RunRecord; capabilities: CapabilitiesView; library: readonly ServerArtifact[] }) {
  const output = run.output!;
  const studio = <StudioSourceNote restore={output.kind === "restored-file"} inputId={run.input?.artifactId ?? null} outputSha256={output.sha256} library={library} />;
  if (output.kind === "zre-age") {
    return (
      <>
        <FactList rows={[
          { label: "Protection", value: protectionLabel(run.envelope?.recipientIds.length ?? null) },
          { label: "Envelope profile (read from the file's header)", value: envelopeProfileLabel(run.envelopeProfileId) },
          { label: "Artifact ID", value: output.artifactId, mono: true },
          { label: "Ciphertext SHA-256", value: output.sha256, mono: true },
          { label: "Codec", value: codecLabel(run.codec) ?? "Not reported" },
          { label: "Original bytes", value: formatBytes(run.input?.byteLength ?? run.measurements?.inputBytes) },
          { label: "Inner container (.zre)", value: formatBytes(run.measurements?.innerBytes) },
          { label: "Delivered bytes (.zre.age)", value: formatBytes(output.byteLength) },
          { label: "Size change", value: formatByteDelta(run.input?.byteLength ?? run.measurements?.inputBytes, output.byteLength) },
        ]} />
        <EvidenceRows rows={runEvidenceRows(run, capabilities.envelope)} />
        <LineageNote run={run} />
        {studio}
        <a href={`/api/riemann/artifacts/${output.artifactId}`} download className={buttonClass("primary", "sm")}>Download .zre.age</a>
      </>
    );
  }
  if (output.kind === "restored-file") {
    const encrypted = run.input?.kind === "zre-age";
    return (
      <>
        <FactList rows={[
          { label: "Restored from", value: encrypted ? ".zre.age (encrypted)" : ".zre" },
          ...(encrypted ? [{ label: "Envelope profile (read from the file's header)", value: envelopeProfileLabel(run.envelopeProfileId) }] : []),
          { label: "New artifact ID", value: output.artifactId, mono: true },
          { label: "Restored SHA-256", value: output.sha256, mono: true },
          { label: "Restored bytes", value: formatBytes(output.byteLength) },
          { label: "Decode", value: formatDuration(run.measurements?.decodeNanoseconds) },
        ]} />
        <EvidenceRows rows={runEvidenceRows(run, capabilities.envelope)} />
        <ForensicRestoreRows run={run} />
        {studio}
        <p className="text-meta text-muted">A new artifact: nothing existing was replaced, and nothing was imported into a project.</p>
        <a href={`/api/riemann/artifacts/${output.artifactId}`} download className={buttonClass("primary", "sm")}>Download restored file</a>
      </>
    );
  }
  // The OUTPUT is the container (.zre, or .zrap for the adaptive-pcm/v1 profile); the source facts are the input's.
  const facts = packOutputFacts(run, { bytes: formatBytes, delta: formatByteDelta })!;
  return (
    <>
      <FactList rows={[
        ...facts.rows,
        { label: "Codec", value: codecLabel(run.codec) ?? "Not reported" },
        ...(run.profile ? [{ label: "Profile", value: `${run.profile.profileId} · admission ${run.profile.admissionId}` }] : []),
        { label: "Encode", value: formatDuration(run.measurements?.encodeNanoseconds) },
        { label: "Decode", value: formatDuration(run.measurements?.decodeNanoseconds) },
        { label: "Peak memory", value: formatBytes(run.measurements?.peakRssBytes) },
      ]} />
      <EvidenceRows rows={runEvidenceRows(run, capabilities.envelope)} />
      <LineageNote run={run} />
      {studio}
      <a href={`/api/riemann/artifacts/${output.artifactId}`} download className={buttonClass("primary", "sm")}>{facts.downloadLabel}</a>
    </>
  );
}

/** OPEN AND VERIFY: restore a chosen container into a NEW restored-file artifact, exactly as previewed. */
function OpenAndVerify({ capabilities, lab }: { capabilities: CapabilitiesView; lab: RiemannLabState }) {
  const restore = operationAvailability(capabilities, "restore");
  const containers = listingItems(lab.containers);
  const [chosenId, setChosenId] = React.useState<string | null>(null);
  const [identityId, setIdentityId] = React.useState<string | null>(null);
  const [frozen, setFrozen] = React.useState<Frozen | null>(null);
  const chosen = containers.find((c) => c.artifactId === chosenId) ?? null;
  const encrypted = chosen?.kind === "zre-age";
  const busy = lab.submit.phase === "submitting";
  const blocker = !restore.available ? restore.reason
    : !chosen ? "Choose a container first."
      : encrypted && !capabilities.envelope.available ? `Opening a .zre.age needs the age envelope: ${capabilities.envelope.reason ?? "not offered on this host"}`
        : encrypted && !identityId ? "Choose the identity that can open this file."
          : null;
  const choose = (artifactId: string) => { setChosenId(artifactId); setFrozen(null); };
  const chooseIdentity = (id: string) => { setIdentityId(id); setFrozen(null); };
  /* Admits exactly the previewed restore under its previewed key (the same admission path as a pack). */
  const submitRestore = (request: Frozen) => lab.submitPack(request.request, request.key);
  return (
    <WorkbenchPanel id="riemann-open-verify" title="Open and verify" meta={<StatusChip tone="neutral">Restore to a new file</StatusChip>}>
      <div className="space-y-3">
        <p className="text-meta text-muted">Restores a .zre or .zre.age into a NEW artifact only after every check passes. A wrong identity fails AUTHENTICATION_FAILED and produces nothing; nothing existing is ever replaced.</p>
        {!restore.available ? <p className="text-meta text-muted">Unavailable: {restore.reason}</p>
          : lab.containers.phase === "unreadable" ? <Notice tone="warning" title="Containers could not be listed">{lab.containers.reason}</Notice>
            : lab.containers.phase !== "ready" ? <LoadingLine>Reading this server&apos;s containers.</LoadingLine>
              : containers.length === 0 ? <p className="text-meta text-muted">No .zre or .zre.age has been published on this server yet; create an export first.</p>
                : (
                  <ul className="space-y-1.5" role="radiogroup" aria-label="Container to restore">
                    {containers.map((container) => {
                      const on = container.artifactId === chosenId;
                      return (
                        <li key={container.artifactId} className="min-w-0">
                          <button type="button" role="radio" aria-checked={on} onClick={() => choose(container.artifactId)} className={`focusable flex w-full min-w-0 flex-col items-start gap-0.5 rounded-md border px-2.5 py-1.5 text-left text-meta ${on ? "border-accent/60 bg-accent/5 text-fg" : "border-line text-muted hover:text-fg"}`}>
                            <span className="break-words font-semibold text-fg">{container.kind === "zre-age" ? ".zre.age · encrypted (age v1)" : ".zre · unencrypted"} · {formatBytes(container.byteLength)}</span>
                            <span className="break-all font-mono">SHA-256 {container.sha256}</span>
                            {container.label ? <span className="break-words text-fg/90">{container.label}</span> : null}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
        {encrypted && (
          <div className="space-y-1.5">
            <Kicker>Identity that opens it</Kicker>
            <IdentityPicker listing={lab.identities} value={identityId} onChange={chooseIdentity} legend="Identity that opens the file" />
          </div>
        )}
        {chosen && (
          <button type="button" onClick={() => setFrozen({ request: buildRestoreRequest(chosen, encrypted ? identityId : null), key: newIdempotencyKey() })} className={buttonClass("subtle", "sm")}>Preview restore request</button>
        )}
        {frozen && (
          <div className="space-y-2">
            <p role="status" className="sr-only">Restore request frozen. Review it below, then press Restore to a new file.</p>
            <MonoBlock label="Frozen restore request">{`POST /api/riemann/runs\nIdempotency-Key: ${frozen.key}\n\n${JSON.stringify(frozen.request, null, 2)}`}</MonoBlock>
            {encrypted && <p className="text-meta text-muted">The server authorizes this identity for exactly this file&apos;s SHA-256, in its own memory, when it admits the run; the page never holds that authorization.</p>}
            {blocker
              ? <UnavailableAction id="riemann-restore" label="Restore to a new file" reason={blocker} />
              : <button type="button" disabled={busy} onClick={() => { void submitRestore(frozen); }} className={buttonClass("primary", "sm")}>{busy ? "Queuing…" : "Restore to a new file"}</button>}
            {lab.submit.phase === "failed" && <Notice tone="error" title="Not queued">{lab.submit.message}</Notice>}
          </div>
        )}
      </div>
    </WorkbenchPanel>
  );
}

const STAGE_RING: Readonly<Record<ExportStage["state"], string>> = {
  done: "border-good text-good", active: "border-accent text-accent", waiting: "border-line-strong text-muted", skipped: "border-line text-muted", failed: "border-danger text-danger",
};

function StageHead({ stage, index }: { stage: ExportStage; index: number }) {
  return (
    <div className="mb-2 flex min-w-0 items-center gap-2.5">
      <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 text-meta font-semibold ${STAGE_RING[stage.state]}`} aria-hidden>{index + 1}</span>
      <span className="min-w-0"><span className="block text-sm font-semibold text-fg">{stage.label}</span><span className="block truncate text-meta text-muted">{stage.sub}</span></span>
      <span className="sr-only">{stage.state}</span>
    </div>
  );
}

/** A codec option row: what it is, and — only when a benchmark measured these exact bytes — that size as a bar. */
function CodecOption({ label, on, disabled, onPick, measured, original, title }: { label: string; on: boolean; disabled: boolean; onPick: () => void; measured: MeasuredSize | null; original: number; title?: string }) {
  return (
    <button type="button" role="radio" aria-checked={on} disabled={disabled} onClick={onPick}
      className={`focusable w-full min-w-0 rounded-lg border px-2.5 py-1.5 text-left text-meta ${on ? "border-accent/70 bg-accent/5" : "border-line/70 hover:border-line-strong"} ${disabled ? "cursor-not-allowed opacity-50" : ""}`}>
      <span className="flex min-w-0 items-baseline justify-between gap-2"><span className="flex items-center gap-2"><span aria-hidden className={`h-3 w-3 rounded-full border ${on ? "border-accent bg-accent" : "border-line-strong"}`} /><span className="text-fg">{label}</span></span>
        <span className="tabular-nums text-muted">{measured ? `${measured.outputBytes.toLocaleString("en-US")} B` : ""}</span></span>
      {/* The codec's exact meaning is visible text, not a hover title (P15-T05). */}
      {title && title.replace(/\.$/, "") !== label && <span className="mt-0.5 block break-words pl-5 text-[10.5px] leading-snug text-muted">{title}</span>}
      {measured && original > 0 && <span className="mt-1 block h-1.5 rounded-full bg-bg/80"><span className="block h-1.5 rounded-full bg-[linear-gradient(90deg,var(--color-accent-soft),var(--color-accent))]" style={{ width: `${Math.min(100, (measured.outputBytes / original) * 100).toFixed(1)}%` }} /></span>}
    </button>
  );
}

/** The two envelope profiles, in the operator's words; the second is upstream age's own hybrid mode, not ours. */
const ENVELOPE_PROFILE_OPTIONS: readonly { readonly id: EnvelopeProfileChoice; readonly label: string; readonly note: string }[] = [
  { id: CLASSICAL_ENVELOPE_PROFILE_ID, label: "Classical X25519", note: "age-x25519/v1 — native age X25519 recipients." },
  { id: PQ_ENVELOPE_PROFILE_ID, label: "Post-quantum hybrid (ML-KEM-768 + X25519)", note: "Upstream age's own hybrid mode (age v1.3+); every recipient and the recovery identity must then be post-quantum (age1pq1…)." },
];

export function RiemannExports({ capabilities, selected, lab, runs, onSelect, onData, onReport, initialSource = null }: {
  capabilities: CapabilitiesView;
  selected: ServerArtifact | null;
  lab: RiemannLabState;
  runs: RunsState;
  onSelect: (artifact: ServerArtifact) => void;
  onData: () => void;
  onReport: (runId: string) => void;
  /** The deep link's source (P11-T02): "studio" or a Studio reference opens the Studio artifact picker, preselected. */
  initialSource?: string | null;
}) {
  const library = lab.inputs;
  const [source, setSource] = React.useState<"studio" | "forensics" | "studio-artifact">(() => initialSource?.startsWith("studio") ? "studio-artifact" : initialSource === "forensics" || selected?.kind === "forensic-export" ? "forensics" : "studio");
  const [picking, setPicking] = React.useState(false);
  const [presetId, setPresetId] = React.useState("zstd-3");
  const [frozen, setFrozen] = React.useState<Frozen | null>(null);
  const [encrypt, setEncrypt] = React.useState(false);
  const [identityId, setIdentityId] = React.useState<string | null>(null);
  const [recipientIds, setRecipientIds] = React.useState<string[]>([]);
  /* The envelope profile, chosen explicitly; classical X25519 unless the operator picks the post-quantum hybrid. */
  const [envelopeProfile, setEnvelopeProfile] = React.useState<EnvelopeProfileChoice>(CLASSICAL_ENVELOPE_PROFILE_ID);
  /* The admitted export profile, chosen explicitly (docs/riemann/11); off by default, so the default stays zstd L3. */
  const [profileOn, setProfileOn] = React.useState(false);
  const preset = profileOn ? CODEC_PRESETS[2] : CODEC_PRESETS.find((entry) => entry.id === presetId) ?? CODEC_PRESETS[2];
  const pack = operationAvailability(capabilities, "pack");
  const codec = capabilities.codecs[preset.codecId];
  const levelOffered = preset.level === null || codec.levels.length === 0 || codec.levels.includes(preset.level);
  const identities = listingItems(lab.identities);
  const recipients = listingItems(lab.recipients);
  const envelopeOn = encrypt && capabilities.envelope.available;
  const pqChosen = envelopeOn && envelopeProfile === PQ_ENVELOPE_PROFILE_ID;
  const sealBlocker = !envelopeOn ? null
    : pqChosen && !capabilities.postQuantumEnvelope.available ? `Post-quantum hybrid is not offered on this host: ${capabilities.postQuantumEnvelope.reason ?? "not listed by the capabilities route"}`
      : envelopeBlocker(identityId, recipientIds, identities, recipients, envelopeProfile);
  const blocker = !pack.available ? pack.reason : !codec.available ? codec.reason : !levelOffered ? `Level ${preset.level} is not offered by this host.` : !selected ? "Choose an input first." : sealBlocker;
  const watched = lab.watched;
  const run = watched?.run ?? null;
  const display = run ? describeRun(run) : null;
  const busy = lab.submit.phase === "submitting";
  const choosePreset = (id: string) => { setPresetId(id); setProfileOn(false); setFrozen(null); };
  const chooseInput = (artifact: ServerArtifact) => { onSelect(artifact); setProfileOn(false); setFrozen(null); setPicking(false); };
  const preview = () => { if (selected) setFrozen({ request: buildPackRequest(selected, preset, envelopeChoice(envelopeOn, identityId, recipientIds, envelopeProfile), chosenProfile ? { profileId: chosenProfile.profileId, admissionId: chosenProfile.admissionId! } : null), key: newIdempotencyKey() }); };
  const envelopeReason = capabilities.envelope.reason ?? "The age envelope is not offered on this host.";
  /* Choosing a recovery identity selects its own registered recipient — visibly, as a required row in the list. */
  const chooseIdentity = (id: string) => {
    setIdentityId(id); setFrozen(null);
    const recovery = recoveryRecipientFor(identities.find((i) => i.identityId === id) ?? null, recipients);
    if (recovery) setRecipientIds((current) => current.includes(recovery.recipientId) ? current : [...current, recovery.recipientId]);
  };
  const toggleRecipient = (id: string) => { setFrozen(null); setRecipientIds((current) => current.includes(id) ? current.filter((x) => x !== id) : [...current, id]); };
  const registered = (recipient: RecipientView) => { setFrozen(null); setRecipientIds((current) => current.includes(recipient.recipientId) ? current : [...current, recipient.recipientId]); };
  const toggleEnvelope = (on: boolean) => { setEncrypt(on); if (on) setProfileOn(false); setFrozen(null); };
  /* Switching the envelope profile clears a recovery identity of the other kind (the picker lists only the profile's
     kind) and keeps the recipient selection visible: a selected recipient of the other kind is flagged in the list and
     blocks Create export with its reason until it is unticked. Nothing is ever converted or dropped silently. */
  const chooseEnvelopeProfile = (id: EnvelopeProfileChoice) => {
    if (id === envelopeProfile) return;
    const identity = identities.find((i) => i.identityId === identityId) ?? null;
    setEnvelopeProfile(id); setFrozen(null);
    if (identity && recipientKindView(identity.recipient) !== kindForProfile(id)) setIdentityId(null);
  };
  const panel = verificationPanel(run, capabilities.envelope);

  /* Measured sizes for these exact bytes, from the newest compression benchmarks (GETs, only once a source is chosen). */
  const riemannSource = selected && selected.owner === "riemann" ? selected : null;
  const results = useResultsIndex(riemannSource !== null);
  const compression = compressionRunsOf(results);
  const reports = useRawReports(compression.map((item) => item.runId));
  const ready = compression.flatMap((item) => { const r = reports.get(item.runId); return r?.phase === "ready" ? [{ runId: item.runId, hypothesisId: item.hypothesisId, body: r.value }] : []; });
  const sizes = riemannSource ? measuredSizes(riemannSource, ready) : new Map<string, MeasuredSize>();
  const previews = usePreviews(riemannSource ? [riemannSource.artifactId] : []);
  const sourcePreview = riemannSource ? previews.get(riemannSource.artifactId) : undefined;
  // Eligibility and admission come from the server's profile state (GET /api/riemann/profiles, read for the chosen
  // source). Only a server without that route falls back to the results index, and then only a supported
  // qualification it actually lists counts: a page of results never makes the profile "not eligible" (deploy 254 live).
  const profileStatus = useProfileStatus(riemannSource ? riemannSource.artifactId : null);
  const listedSupported = results.phase === "ready" && results.value.some((item) => item.hypothesisId === "H-CMP-2" && item.purpose === "qualification" && item.hypothesisResult === "supported");
  const hcmp2FromResults = profileStatus.phase === "unreadable" && profileStatus.missing && listedSupported ? true : null;
  const profiles = researchProfiles(hcmp2FromResults, profileStatus.phase === "ready" ? profileStatus.value : null, { encrypting: envelopeOn, sourceArtifactId: riemannSource?.artifactId ?? null });
  const chosenProfile = profileOn ? profiles.find((p) => p.selectable) ?? null : null;
  const original = selected ? Number(selected.byteLength) : 0;
  const chosenMeasure = sizes.get(armForCodec(preset.codecId, preset.level)) ?? null;
  /* The pack workbench reads a PACK run only. A restore is shown by the Run monitor and the recorded list; read as an
     export it printed "Export of input f6c0…: 939 → 8,078 bytes, 760.3 % larger" after a restore (live 2026-12-01). */
  const exportRun = run && !isExperimentRun(run) && !isComputationRun(run) && runOperation(run) !== "restore" ? run : null;
  const stages = exportStages({ sourceTitle: selected ? artifactTitle(selected) : null, codecLabel: chosenProfile ? `${chosenProfile.label} · zstd/v1 level 3` : preset.codecId === "raw/v1" ? "raw/v1 · store" : `zstd/v1 · level ${preset.level}`, encrypted: envelopeOn, envelopeAvailable: capabilities.envelope.available, run: exportRun ? { state: exportRun.state, evidence: exportRun.evidence as Record<string, unknown> | undefined, output: exportRun.output } : null });
  const exportHistory = runs.phase === "ready" ? runs.runs.filter((entry) => !isExperimentRun(entry) && !isComputationRun(entry)) : [];
  const delivered = exportRun?.state === "completed" && exportRun.output ? Number(exportRun.output.byteLength) : null;
  const ratioBase = exportRun?.state === "completed" ? Number(exportRun.input?.byteLength ?? exportRun.measurements?.inputBytes ?? NaN) : original;
  const ratio = deliveredRatio(Number.isFinite(ratioBase) && ratioBase > 0 ? ratioBase : null, delivered ?? chosenMeasure?.outputBytes ?? null);
  /* A finished export speaks for its own input, which need not be the source chosen above. */
  const shownOriginal = exportRun?.state === "completed" && Number.isFinite(ratioBase) ? ratioBase : original;
  const runSource = exportRun?.input ? library.find((a) => a.artifactId === exportRun.input?.artifactId) ?? null : null;

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3" data-riemann-exports>
      <section aria-labelledby="riemann-export-title" className="min-w-0 rounded-xl border border-line/80 bg-panel/70 p-3.5">
        <div className="flex min-w-0 flex-wrap items-start gap-3">
          <div className="min-w-0 flex-[1_1_18rem]">
            <Eyebrow>Export workflow</Eyebrow>
            <h3 id="riemann-export-title" className="mt-1 break-words text-lg font-semibold tracking-tight text-fg">Pack a source into a verifiable ZRE artifact — compress, optionally encrypt, prove it restores</h3>
          </div>
          <div className="flex flex-wrap gap-1.5"><Tag>ZRE 1.0 container</Tag><Tag>established packaging</Tag>{capabilities.maxUploadBytes !== null && <Tag>limit {formatBytesShort(String(capabilities.maxUploadBytes))}</Tag>}</div>
        </div>
        <ol className="mt-3 grid min-w-0 grid-cols-1 divide-y divide-line/60 lg:grid-cols-5 lg:divide-x lg:divide-y-0">
          {/* 1 · Source */}
          <li className="min-w-0 py-3 lg:py-0 lg:pr-3">
            <StageHead stage={stages[0]} index={0} />
            <fieldset className="min-w-0 space-y-2">
              <legend className="sr-only">1 · Input</legend>
              <Segmented label="Input source" className="max-sm:flex-wrap" value={source} onChange={(id) => { setSource(id); setFrozen(null); }}
                options={[{ id: "studio", label: "Riemann inputs" }, { id: "studio-artifact", label: "Studio artifact" }, { id: "forensics", label: "Forensics export (finalized)" }]} />
              {source === "studio-artifact" ? (
                <>
                  <StudioArtifactSource preselect={initialSource?.startsWith("studio:") ? initialSource : null} selectedId={selected?.owner === "studio" ? selected.artifactId : null}
                    onResolved={(artifact) => { chooseInput(artifact); void lab.reloadArtifacts(); }} />
                  {selected?.owner === "studio" && <p className="break-all text-meta text-fg/90">Chosen input: {artifactTitle(selected)} · SHA-256 {selected.sha256}</p>}
                </>
              ) : source === "forensics" ? (
                <>
                  <ForensicExportSource selectedId={selected?.kind === "forensic-export" ? selected.artifactId : null} onResolved={chooseInput} />
                  {selected?.kind === "forensic-export" && <p className="break-all text-meta text-fg/90">Chosen input: {artifactTitle(selected)} · SHA-256 {selected.sha256}</p>}
                </>
              ) : library.length === 0 ? (
                lab.serverArtifacts.phase === "loading" ? <LoadingLine>Reading this server&apos;s inputs.</LoadingLine>
                  : <EmptyState title={lab.serverArtifacts.phase === "unreadable" ? "No input could be listed" : "No inputs on this server yet"} action={<button type="button" onClick={onData} className={buttonClass("subtle", "sm")}>Add data on Data →</button>}>
                    {lab.serverArtifacts.phase === "unreadable" ? `${lab.serverArtifacts.reason} ` : ""}Upload a file or create a fixture on Data; its exact bytes become an immutable artifact you can pack.
                  </EmptyState>
              ) : (
                <>
                  {selected && (
                    <div className="min-w-0 rounded-lg border border-accent/40 bg-accent/5 p-2.5">
                      <p className="break-words text-sm font-semibold text-fg">{artifactTitle(selected)}</p>
                      <p className="break-words text-meta text-muted">{describeProvenance(selected)}</p>
                      <div className="my-1.5"><MiniWave preview={sourcePreview?.phase === "ready" ? sourcePreview.value : null} width={220} height={28} /></div>
                      <p className="text-lg font-semibold tabular-nums text-fg">{original.toLocaleString("en-US")} <span className="text-meta font-normal text-muted">bytes · SHA-256 known</span></p>
                    </div>
                  )}
                  <button type="button" aria-expanded={picking || !selected} aria-controls="riemann-export-inputs" onClick={() => setPicking((open) => !open)} className={buttonClass("subtle", "xs", "w-full justify-start")}>Choose another source…</button>
                  {(picking || !selected) && (
                    <ul id="riemann-export-inputs" className="grid max-h-72 min-w-0 gap-1.5 overflow-y-auto" role="radiogroup" aria-label="Input artifact">
                      {library.map((artifact) => {
                        const on = selected?.artifactId === artifact.artifactId;
                        return (
                          <li key={artifact.artifactId} className="min-w-0">
                            <button type="button" role="radio" aria-checked={on} onClick={() => chooseInput(artifact)} className={`focusable flex w-full min-w-0 flex-col items-start gap-0.5 rounded-md border px-2.5 py-1.5 text-left text-meta ${on ? "border-accent/60 bg-accent/5 text-fg" : "border-line text-muted hover:text-fg"}`}>
                              <span className="break-words font-semibold text-fg">{artifactTitle(artifact)}</span>
                              <span className="break-words">{formatBytes(artifact.byteLength)}</span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </>
              )}
              <p className="text-meta text-muted">Exporting reads the bytes; it is not a measurement and does not touch the held-out ledger.</p>
            </fieldset>
          </li>
          {/* 2 · Compression */}
          <li className="min-w-0 py-3 lg:px-3 lg:py-0">
            <StageHead stage={stages[1]} index={1} />
            <fieldset className="min-w-0 space-y-1.5">
              <legend className="sr-only">2 · Codec</legend>
              <div role="radiogroup" aria-label="Codec preset" className="space-y-1.5">
                {CODEC_PRESETS.map((entry) => (
                  <CodecOption key={entry.id} label={entry.codecId === "raw/v1" ? "raw/v1 · store" : `zstd/v1 level ${entry.level}`} on={!chosenProfile && entry.id === preset.id} disabled={!capabilities.codecs[entry.codecId].available} onPick={() => choosePreset(entry.id)}
                    measured={sizes.get(armForCodec(entry.codecId, entry.level)) ?? null} original={original} title={entry.blurb} />
                ))}
              </div>
              <p className="text-meta text-muted">{preset.blurb} {codec.available ? "" : `Unavailable: ${codec.reason ?? "not offered"}`}{sizes.size ? ` Sizes are what run ${[...sizes.values()][0].runId.slice(0, 8)} measured for these exact bytes.` : " No benchmark measured these exact bytes, so no size is shown before packing."}</p>
              <Kicker className="pt-1">Research profiles</Kicker>
              {profiles.map((profile) => {
                const measured = sizes.get(profile.armId) ?? null;
                return (
                  <div key={profile.id} className="min-w-0 space-y-1">
                    <button type="button" role="radio" aria-checked={chosenProfile?.id === profile.id} disabled={!profile.selectable} onClick={() => { setProfileOn((on) => !on); setFrozen(null); }} aria-describedby={`riemann-profile-${profile.id.replace(/[^a-z0-9]/gi, "-")}`} className={profile.selectable ? `focusable w-full min-w-0 rounded-lg border px-2.5 py-1.5 text-left text-meta ${chosenProfile?.id === profile.id ? "border-accent/60 bg-accent/5" : "border-line hover:text-fg"}` : "w-full min-w-0 cursor-not-allowed rounded-lg border border-dashed border-line/70 px-2.5 py-1.5 text-left text-meta opacity-60"}>
                      <span className="flex min-w-0 flex-wrap items-baseline justify-between gap-2"><span className="text-fg">{profile.label} <Tag hue={profile.qualified ? "good" : "neutral"}>{profile.hypothesisId} {!profile.stateKnown ? "· reading" : profile.qualified ? "supported" : "not qualified"}</Tag></span><span className="tabular-nums text-muted">{measured ? `${measured.outputBytes.toLocaleString("en-US")} B` : ""}</span></span>
                    </button>
                    <p id={`riemann-profile-${profile.id.replace(/[^a-z0-9]/gi, "-")}`} className="text-meta text-muted">{profile.reason}</p>
                    <p className="text-meta text-muted">{profile.currentEvidence}</p>
                  </div>
                );
              })}
            </fieldset>
          </li>
          {/* 3 · Encryption */}
          <li className="min-w-0 py-3 lg:px-3 lg:py-0">
            <StageHead stage={stages[2]} index={2} />
            <fieldset className="min-w-0 space-y-2">
              <legend className="sr-only">3 · Envelope</legend>
              <label className="flex items-start gap-2 rounded-lg border border-line/70 px-2.5 py-1.5 text-meta">
                <input type="checkbox" disabled={!capabilities.envelope.available} checked={envelopeOn} onChange={(event) => toggleEnvelope(event.currentTarget.checked)} aria-describedby="riemann-envelope-reason" className="mt-0.5" />
                <span className="text-fg/90">Encrypt to recipients <span className="text-muted">(official age)</span></span>
              </label>
              <p id="riemann-envelope-reason" className="text-meta text-muted">{capabilities.envelope.available
                ? envelopeOn ? "The .zre is encrypted to exactly the recipients chosen below, then decrypted with the recovery identity and verified in full before the .zre.age is published. Plaintext filename, size and timing of the outer file stay visible." : "Off: no envelope, integrity only — the export is an unencrypted .zre."
                : `Unavailable: ${envelopeReason}`}</p>
              {envelopeOn && (
                <div className="min-w-0 space-y-1" role="radiogroup" aria-label="Envelope profile">
                  {ENVELOPE_PROFILE_OPTIONS.map((option) => {
                    const on = envelopeProfile === option.id;
                    const offered = option.id === CLASSICAL_ENVELOPE_PROFILE_ID || capabilities.postQuantumEnvelope.available;
                    return (
                      <button key={option.id} type="button" role="radio" aria-checked={on} disabled={!offered} onClick={() => chooseEnvelopeProfile(option.id)}
                        className={`focusable w-full min-w-0 rounded-lg border px-2.5 py-1.5 text-left text-meta ${on ? "border-accent/70 bg-accent/5" : "border-line/70 hover:border-line-strong"} ${offered ? "" : "cursor-not-allowed opacity-50"}`}>
                        <span className="flex items-center gap-2"><span aria-hidden className={`h-3 w-3 shrink-0 rounded-full border ${on ? "border-accent bg-accent" : "border-line-strong"}`} /><span className="text-fg">{option.label}</span></span>
                        <span className="mt-0.5 block break-words pl-5 text-[10.5px] leading-snug text-muted">{offered ? option.note : `Unavailable: ${capabilities.postQuantumEnvelope.reason ?? "not listed by the capabilities route"}`}</span>
                      </button>
                    );
                  })}
                </div>
              )}
              {capabilities.envelope.available && (
                <div className="rounded-lg border border-line/60 bg-bg/40 p-2 text-meta text-muted">
                  <p><b className="text-fg">Recovery.</b> {identities.length ? `${identities.length} registered ${identities.length === 1 ? "identity" : "identities"} on this host; choose one as the recovery identity.` : "No recovery identity is registered. Without one, losing every recipient key loses the data; register one locally (below, when encryption is on)."}</p>
                  <p className="mt-1">{recipients.filter((r) => !r.retired).length} active public {recipients.filter((r) => !r.retired).length === 1 ? "recipient" : "recipients"}.</p>
                </div>
              )}
            </fieldset>
          </li>
          {/* 4 · Verification */}
          <li className="min-w-0 py-3 lg:px-3 lg:py-0" data-workbench-panel="riemann-receipt">
            <StageHead stage={stages[3]} index={3} />
            <p className="mb-1.5 text-meta font-semibold text-fg">{panel.title}</p>
            {panel.mode === "result"
              ? <p className="mb-2 break-words text-meta text-muted">The checks recorded by run <span className="select-all break-all font-mono">{panel.runId}</span>, exactly as its result shows them.</p>
              : <p className="mb-2 text-meta text-muted">Every export and restore runs these checks before anything is published.</p>}
            <EvidenceRows rows={panel.rows} />
            <p className="mt-2 text-meta text-muted">Author signature · local proof: not applicable in v1. The original Forensics verifier runs only when restoring a container made from a finalized Forensics export, as its own row. Envelope integrity does not establish sender identity or historical authenticity.</p>
          </li>
          {/* 5 · Artifact */}
          <li className="min-w-0 py-3 lg:pl-3 lg:py-0">
            <StageHead stage={stages[4]} index={4} />
            <div className="mx-auto w-32 rounded-lg border border-brand-violet/60 bg-panel-2/40 p-2" aria-hidden>
              <div className="mb-1 rounded bg-warm/70 py-0.5 text-center text-3xs font-bold tracking-wider text-bg">ZRE 1.0 HEADER</div>
              {[0, 1, 2, 3].map((i) => <div key={i} className="mt-1 h-2 rounded bg-accent/40" />)}
              <p className="mt-1 text-center text-3xs text-muted">chunks · digests · footer</p>
            </div>
            <p className="mt-2 text-meta text-muted">{chosenMeasure?.framingBytes !== null && chosenMeasure?.framingBytes !== undefined ? `Container framing on this file: ${chosenMeasure.framingBytes.toLocaleString("en-US")} B (measured by run ${chosenMeasure.runId.slice(0, 8)}).` : "Container framing is counted in the delivered size."} {envelopeOn ? "The age envelope adds its own bytes; its size appears after packing." : ""}</p>
          </li>
        </ol>
        {envelopeOn && <div className="mt-3"><EnvelopeSetup lab={lab} profileId={envelopeProfile} identityId={identityId} selected={recipientIds} onIdentity={chooseIdentity} onToggle={toggleRecipient} onRegistered={registered} /></div>}
      </section>

      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <section aria-labelledby="riemann-result-title" className="min-w-0 rounded-xl border border-line/80 bg-panel/70 p-3.5">
          <Eyebrow>{exportRun?.state === "completed" ? "Result · from this export's own record" : "Result preview · from measurement, not yet an export"}</Eyebrow>
          <h3 id="riemann-result-title" className="mt-1 break-words text-base font-semibold text-fg">
            {exportRun?.state === "completed" ? `${codecLabel(exportRun.codec) ?? "Export"} of ${runSource ? artifactTitle(runSource) : exportRun.input ? `input ${exportRun.input.sha256.slice(0, 12)}…` : "its input"}` : chosenMeasure && selected ? `${preset.codecId === "raw/v1" ? "raw/v1" : `zstd/v1@${preset.level}`} on ${artifactTitle(selected)}: what the ${chosenMeasure.hypothesisId ?? "benchmark"} run measured for these exact bytes` : "No measurement of these exact bytes yet"}
          </h3>
          {(selected && chosenMeasure) || delivered !== null ? (
            <>
              <ul className="mt-3 space-y-1.5" aria-label="Sizes">
                {[
                  ["source", shownOriginal, "var(--color-accent-soft)"],
                  [delivered !== null ? "delivered" : `${preset.codecId === "raw/v1" ? "raw" : `zstd L${preset.level}`} artifact`, delivered ?? chosenMeasure?.outputBytes ?? null, "var(--color-accent)"],
                ].map(([label, value, color]) => value !== null && (
                  <li key={label as string} className="grid min-w-0 grid-cols-[6.5rem_minmax(0,1fr)_auto] items-center gap-2 text-meta">
                    <span className="text-right text-fg/85">{label}</span>
                    <span className="h-3.5 rounded" style={{ width: `${Math.max(1, ((value as number) / Math.max(shownOriginal, value as number)) * 100).toFixed(1)}%`, background: color as string }} />
                    <span className="tabular-nums text-muted">{(value as number).toLocaleString("en-US")} B</span>
                  </li>
                ))}
              </ul>
              <dl className="mt-3 grid min-w-0 grid-cols-2 gap-px overflow-hidden rounded-lg border border-line/60 bg-line/40 sm:grid-cols-4">
                <div className="bg-panel p-2"><dt className="text-2xs uppercase tracking-[0.12em] text-muted">Original</dt><dd className="text-lg font-semibold tabular-nums text-fg">{shownOriginal.toLocaleString("en-US")}</dd><dd className="text-[10.5px] text-muted">bytes</dd></div>
                <div className="bg-panel p-2"><dt className="text-2xs uppercase tracking-[0.12em] text-muted">Delivered</dt><dd className="text-lg font-semibold tabular-nums text-fg">{(delivered ?? chosenMeasure?.outputBytes ?? 0).toLocaleString("en-US")}</dd><dd className="text-[10.5px] text-muted">{delivered !== null ? "bytes, published" : "bytes, measured · before envelope"}</dd></div>
                <div className="bg-panel p-2"><dt className="text-2xs uppercase tracking-[0.12em] text-muted">Ratio</dt><dd className="text-lg font-semibold tabular-nums text-fg">{ratio?.ratio ?? "—"}</dd><dd className="text-[10.5px] text-muted">{ratio?.saved ?? ""}</dd></div>
                <div className="bg-panel p-2"><dt className="text-2xs uppercase tracking-[0.12em] text-muted">Time</dt><dd className="text-lg font-semibold tabular-nums text-fg">{exportRun?.state === "completed" ? formatDuration(exportRun.measurements?.encodeNanoseconds) : chosenMeasure?.encodeMedianNs !== null && chosenMeasure?.encodeMedianNs !== undefined ? `${(chosenMeasure.encodeMedianNs / 1e6).toFixed(2)} ms` : "—"}</dd><dd className="text-[10.5px] text-muted">{exportRun?.state === "completed" ? "encode, recorded" : "encode median, in memory, warm"}</dd></div>
              </dl>
            </>
          ) : <p className="mt-2 text-meta text-muted">{selected ? "No benchmark measured these exact bytes on this installation, so nothing is predicted: the sizes appear from the export's own record once it is packed." : "Choose a source first."}</p>}
        </section>

        <section aria-labelledby="riemann-after-title" className="min-w-0 space-y-2.5 rounded-xl border border-line/80 bg-panel/70 p-3.5 shadow-[inset_0_2px_0_0_rgba(34,204,255,0.35)]">
          <Eyebrow>After packing</Eyebrow>
          <h3 id="riemann-after-title" className="text-base font-semibold text-fg">{exportHistory.some((r) => r.state === "completed" && runOperation(r) !== "restore") ? "Exports on this installation" : "No export has run on this installation yet"}</h3>
          <p className="text-meta text-muted">Packing runs on the shared CPU lane under the server&apos;s baseline profile; the numbers on the left are replaced by the artifact&apos;s own record. Nothing is queued until you press Create export.</p>
          <div className="flex flex-wrap items-start gap-2">
            {selected
              ? <button type="button" onClick={preview} className={buttonClass("primary", "sm")}>Preview request</button>
              : <UnavailableAction id="riemann-preview" label="Preview request" reason="Choose an input first." />}
          </div>
          {frozen && (
            <div className="space-y-2">
              <p role="status" className="sr-only">Export request frozen. Review it below, then press Create export.</p>
              <Kicker>Exactly what Create export sends</Kicker>
              <MonoBlock label="Frozen pack request">{`POST /api/riemann/runs\nIdempotency-Key: ${frozen.key}\n\n${JSON.stringify(frozen.request, null, 2)}`}</MonoBlock>
              <FactList rows={[
                { label: "Protection", value: "envelope" in frozen.request && frozen.request.envelope ? `${protectionLabel(frozen.request.envelope.recipientIds.length)} (${frozen.request.envelope.profileId})` : "Unencrypted (.zre)" },
                ...("profile" in frozen.request && frozen.request.profile ? [{ label: "Profile", value: `${frozen.request.profile.profileId} · admission ${frozen.request.profile.admissionId} (opt-in; restored by the profile decoder)` }] : []),
                { label: "Budget", value: "Resolved and frozen by the server (baseline profile); the request cannot raise it." },
                { label: "Providers", value: "Pinned by the server at admission and recorded in the frozen spec." },
                { label: "Costs", value: "Not measured" },
              ]} />
              {blocker
                ? <UnavailableAction id="riemann-create" label="Create export" reason={blocker} />
                : <button type="button" disabled={busy} onClick={() => { void lab.submitPack(frozen.request, frozen.key); }} className={buttonClass("primary", "sm")}>{busy ? "Queuing…" : "Create export"}</button>}
              {lab.submit.phase === "failed" && <Notice tone="error" title="Not queued">{lab.submit.message}</Notice>}
            </div>
          )}
          <div>
            <Kicker>Exact-restoration evidence</Kicker>
            <div className="mt-1 grid min-w-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 text-meta">
              <span className="min-w-0 rounded-md border border-line/70 px-2 py-1"><span className="block text-muted">source</span><span className="block truncate font-mono text-fg/85">{selected ? `${selected.sha256.slice(0, 16)}…` : "—"}</span></span>
              <span aria-hidden className="text-muted">≟</span>
              <span className="min-w-0 rounded-md border border-dashed border-line/70 px-2 py-1"><span className="block text-muted">restored</span><span className="block truncate text-fg/85">{exportRun?.evidence?.bitExactRoundTrip === "passed" ? "matches the source digest" : "after pack"}</span></span>
            </div>
          </div>
          <div className="grid min-w-0 gap-1.5">
            {exportRun?.state === "completed" && exportRun.output && (exportRun.output.kind === "zre" || exportRun.output.kind === "zre-age")
              ? <a href={`/api/riemann/artifacts/${exportRun.output.artifactId}`} download className={buttonClass("subtle", "sm", "justify-start")}>{exportRun.output.kind === "zre-age" ? "Download .zre.age" : packOutputFacts(exportRun, { bytes: formatBytes, delta: formatByteDelta })?.downloadLabel ?? "Download .zre"}</a>
              : <span className={buttonClass("subtle", "sm", "cursor-not-allowed justify-start opacity-50")} aria-disabled="true">Download — once a pack has produced an artifact</span>}
            <a href="#riemann-open-verify" className={buttonClass("subtle", "sm", "justify-start")}>Verify or restore an artifact…</a>
          </div>
          <TechDetails title="Capabilities on this host">
            <p className="font-sans">pack: {pack.available ? "offered" : pack.reason}</p>
            <p className="font-sans">raw/v1: {capabilities.codecs["raw/v1"].available ? "offered" : capabilities.codecs["raw/v1"].reason} · zstd/v1: {capabilities.codecs["zstd/v1"].available ? `levels ${capabilities.codecs["zstd/v1"].levels.join(", ") || "not listed"}` : capabilities.codecs["zstd/v1"].reason}</p>
            <p className="font-sans">age envelope: {capabilities.envelope.available ? "offered" : envelopeReason}</p>
            {selected && <><p>source sha-256 {selected.sha256}</p><p>artifact {selected.artifactId}</p></>}
          </TechDetails>
        </section>
      </div>

      {watched && (
        <WorkbenchPanel id="riemann-monitor" title="Run" meta={display ? <StatusChip tone={display.tone} live>{display.label}</StatusChip> : <StatusChip tone="neutral" live>Reading</StatusChip>}
          actions={display?.cancellable ? <button type="button" onClick={() => { void lab.cancelRun(watched.runId); }} className={buttonClass("danger", "xs")}>Request cancellation</button> : undefined}>
          <div className="space-y-2.5">
            {watched.connection === "lost" && <Notice tone="warning" title="Connection lost">{watched.reason}</Notice>}
            {watched.connection === "missing" && <Notice tone="warning" title="Run not found">{watched.reason}</Notice>}
            {watched.connection === "reading" && !run && <LoadingLine>Reading run {watched.runId}.</LoadingLine>}
            {lab.cancelMessage && <Notice tone="info" announce="polite">{lab.cancelMessage}</Notice>}
            {run && display && (
              <>
                <p className="text-meta text-fg/90">{display.sentence}</p>
                {(run.state === "queued" || run.state === "requested") && capabilities.laneNote && <p className="text-meta text-muted">Why it may wait: {capabilities.laneNote}</p>}
                <FactList rows={[
                  { label: "Run ID", value: run.runId, mono: true },
                  { label: "Stage", value: stageText(run) },
                  { label: "Progress", value: formatProgress(run) },
                  { label: "Frozen spec", value: run.specSha256 ?? "Not reported", mono: true },
                ]} />
                {run.reason && <Notice tone={run.state === "refused" ? "refusal" : "error"} announce="none" title={run.reason.code}>{run.reason.message}</Notice>}
                {(run.state === "failed" || run.state === "refused" || run.state === "cancelled") && !isExperimentRun(run) && (
                  <>
                    <p className="text-meta text-fg/90">Nothing was produced: no {runOperation(run) === "restore" ? "restored file" : run.envelope ? ".zre.age" : run.profile ? ".zrap" : ".zre"} was published by this run.</p>
                    <ForensicRestoreRows run={run} />
                  </>
                )}
                {isExperimentRun(run) && run.state === "completed" && <button type="button" onClick={() => onReport(run.runId)} className={buttonClass("subtle", "sm")}>Open its report in Compare →</button>}
                {run.state === "completed" && run.output && !isExperimentRun(run) && !isComputationRun(run) && (
                  <div className="space-y-2 border-t border-line/60 pt-2.5">
                    <Kicker>Result</Kicker>
                    <ResultFacts run={run} capabilities={capabilities} library={library} />
                  </div>
                )}
              </>
            )}
          </div>
        </WorkbenchPanel>
      )}

      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 xl:grid-cols-2">
        <OpenAndVerify capabilities={capabilities} lab={lab} />
        <WorkbenchPanel id="riemann-history" title="Recorded exports and restores">
          {runs.phase === "loading" ? <LoadingLine>Reading recorded runs.</LoadingLine>
            : runs.phase === "unreadable" ? <Notice tone="warning" title="Runs could not be read">{runs.reason}</Notice>
              : exportHistory.length === 0 ? <p className="text-meta text-muted">No pack or restore has run on this installation yet.</p>
                : (
                  <ul className="space-y-1.5">
                    {exportHistory.map((entry) => <RunSummaryRow key={entry.runId} run={entry} current={watched?.runId === entry.runId} onOpen={() => lab.watch(entry.runId)} />)}
                  </ul>
                )}
        </WorkbenchPanel>
      </div>
    </div>
  );
}
