"use client";
import type { ReactNode } from "react";
import { ARTIFACT_KIND_LABEL, type ArtifactCreation } from "@/lib/forensics/artifact-identity";
import styles from "./artifact-created-notice.module.css";

/** Shown immediately after an investigator creates an archive: the exact artifact, from that creation's own
 * sealed server record, with the instruction to retain its SHA-256. An unavailable identity says so and offers
 * no value to copy, so an earlier archive's hash can never stand in for this one. */
export function ArtifactCreatedNotice({ creation, onDismiss }: { creation: ArtifactCreation; onDismiss: () => void }) {
  const label = ARTIFACT_KIND_LABEL[creation.kind];
  if (creation.status === "unavailable") {
    return <div role="alert" className={styles.notice} data-artifact-kind={creation.kind} data-artifact-identity="unavailable">
      <div className={styles.body}>
        <strong>{label} created · identity unavailable</strong>
        <p>{creation.reason} Do not record a SHA-256 from this screen. Open the sealed record to read the identity of the archive that was created.</p>
      </div>
      <button type="button" aria-label="Dismiss created artifact identity" onClick={onDismiss}>×</button>
    </div>;
  }
  return <div role="status" className={styles.notice} data-artifact-kind={creation.kind} data-artifact-id={creation.exportId} data-artifact-sha256={creation.sha256}>
    <div className={styles.body}>
      <strong>{label} created</strong>
      <dl className={styles.identity} aria-label={`Identity of the ${label.toLowerCase()} just created`}>
        <dt>Artifact ID</dt><dd><code>{creation.exportId}</code></dd>
        <dt>Archive SHA-256</dt><dd><code>{creation.sha256}</code></dd>
        <dt>Archive size</dt><dd>{creation.byteLength.toLocaleString()} bytes</dd>
        <dt>Original media</dt><dd>{creation.includeOriginals ? "Included" : "Omitted · source bytes cannot be verified from this archive"}</dd>
        {creation.receiptId && <><dt>Packaged receipt</dt><dd><code>{creation.receiptId}</code></dd></>}
      </dl>
      <p><strong>Retain this SHA-256 independently now,</strong> outside this application. It identifies this archive only, not a receipt, a printed copy or another report.</p>
      <p>To verify the archive offline, use your own trusted copy of the verifier, obtained separately and checked against its published SHA-256, with <code>--expected-sha256</code> and this value. The copy inside the archive is not its own trust anchor.</p>
      <a href={creation.downloadUrl} download>Download this archive</a>
    </div>
    <button type="button" aria-label="Dismiss created artifact identity" onClick={onDismiss}>×</button>
  </div>;
}

/** A polite live region that stays mounted, so the notice placed in it is announced when it appears. */
export function ArtifactNoticeRegion({ children }: { children: ReactNode }) {
  return <div aria-live="polite" className={styles.region}>{children}</div>;
}
