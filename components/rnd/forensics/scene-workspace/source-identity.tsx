"use client";

import type { SceneSourceIdentity } from "@/lib/forensics/scene-source-types";
import { SceneGlyph } from "./scene-glyphs";
import styles from "./scene-workspace.module.css";

const short = (id: string) => id.length > 14 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id;

/** Who made the open source and from what: method, sealed receipt and hashes. Shown for every source the workspace opens. */
export function SourceIdentity({ identity }: { identity: SceneSourceIdentity }) {
  return <details className={styles.sourceIdentity} data-source-kind={identity.kind}>
    <summary><SceneGlyph name="chain" size={13} /><span>{identity.methodLabel}</span><code>{identity.receiptId ? `receipt ${short(identity.receiptId)}` : "no receipt recorded"}</code></summary>
    <div><p className={styles.note}>{identity.note}</p><dl className={styles.identityList}>
      <div><dt>Method</dt><dd><code>{identity.method}</code></dd></div>
      <div><dt>Receipt</dt><dd><code>{identity.receiptId ?? "None recorded"}</code></dd></div>
      {identity.hashes.map(hash => <div key={hash.label}><dt>{hash.label}</dt><dd><code>{hash.value}</code></dd></div>)}
    </dl></div>
  </details>;
}
