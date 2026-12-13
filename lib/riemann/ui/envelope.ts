/**
 * Riemann Lab encrypted-export view models: pure, browser-safe readings of GET /api/riemann/recipients and
 * GET /api/riemann/identities, the recipient registration body, and the rules the Exports view enforces BEFORE a
 * request is sent. Nothing here fetches, and nothing here ever holds a secret: an identity is its nonsecret record
 * (ID, label, public recipient, fingerprint), and the authorization an export needs is issued by the server, in its
 * own memory, at admission — the page never sees it.
 *
 * Held here because each is a way the page could mislead:
 *  - the recovery identity's own recipient must be in the explicit selection; the page shows it as required and never
 *    adds a recipient the preview does not show (no hidden recipient);
 *  - a retired recipient is not selectable for a new export;
 *  - no identity registered → the only guidance is the LOCAL operator command; there is no upload or paste path;
 *  - the post-quantum hybrid profile (age-mlkem768x25519/v1, upstream age's ML-KEM-768 + X25519 mode) takes ONLY
 *    hybrid `age1pq1…` recipients and a hybrid recovery identity: the page offers only those for it and blocks a
 *    mixed selection, and the server refuses one anyway (RECIPIENT_INVALID) before age runs.
 */

import { RIEMANN_API_VERSION, isSha256, isUuid } from "@/lib/riemann/contracts";
import { API_RECIPIENTS_MAX } from "@/lib/riemann/limits";
import { CLASSICAL_ENVELOPE_PROFILE_ID, PQ_ENVELOPE_PROFILE_ID, type EnvelopeChoice, type EnvelopeProfileChoice } from "@/lib/riemann/ui/view-model";

export interface RecipientView {
  readonly recipientId: string;
  readonly recipient: string;
  readonly fingerprint: string;
  readonly shortFingerprint: string;
  readonly label: string;
  readonly retired: boolean;
  readonly createdAt: string | null;
}

export interface IdentityView {
  readonly identityId: string;
  readonly label: string;
  readonly recipient: string;
  readonly fingerprint: string;
  readonly synthetic: boolean;
  readonly createdAt: string | null;
}

/** A native X25519 recipient (62 characters) or a hybrid post-quantum one (age1pq1…, 1,959 characters). */
const RECIPIENT_TEXT = /^age1(?:[02-9ac-hj-np-z]{58}|pq1[02-9ac-hj-np-z]{1952})$/;

export type RecipientKindView = "x25519" | "mlkem768x25519";

/** The kind of a (listed, already validated) public recipient, by its prefix. */
export function recipientKindView(recipient: string): RecipientKindView {
  return recipient.startsWith("age1pq1") ? "mlkem768x25519" : "x25519";
}

/** The one recipient kind an envelope profile takes. */
export function kindForProfile(profileId: EnvelopeProfileChoice): RecipientKindView {
  return profileId === PQ_ENVELOPE_PROFILE_ID ? "mlkem768x25519" : "x25519";
}

export function parseRecipient(value: unknown): RecipientView | null {
  const outer = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  const record = outer && outer.recipient && typeof outer.recipient === "object" ? (outer.recipient as Record<string, unknown>) : outer;
  if (!record || !isUuid(record.recipientId) || typeof record.recipient !== "string" || !RECIPIENT_TEXT.test(record.recipient) || !isSha256(record.fingerprint)) return null;
  return {
    recipientId: record.recipientId,
    recipient: record.recipient,
    fingerprint: record.fingerprint,
    shortFingerprint: typeof record.shortFingerprint === "string" ? record.shortFingerprint : `SHA256:${record.fingerprint.slice(0, 16)}`,
    label: typeof record.label === "string" && record.label ? record.label : "Unlabelled recipient",
    retired: record.retired === true,
    createdAt: typeof record.createdAt === "string" ? record.createdAt : null,
  };
}

export function parseRecipients(body: unknown): RecipientView[] {
  const items = body && typeof body === "object" ? (body as { items?: unknown }).items : null;
  return Array.isArray(items) ? items.map(parseRecipient).filter((r): r is RecipientView => r !== null) : [];
}

export function parseIdentities(body: unknown): IdentityView[] {
  const items = body && typeof body === "object" ? (body as { items?: unknown }).items : null;
  if (!Array.isArray(items)) return [];
  return items.flatMap((item): IdentityView[] => {
    const r = item && typeof item === "object" ? (item as Record<string, unknown>) : null;
    if (!r || !isUuid(r.identityId) || typeof r.recipient !== "string" || !RECIPIENT_TEXT.test(r.recipient) || !isSha256(r.fingerprint)) return [];
    return [{
      identityId: r.identityId, label: typeof r.label === "string" && r.label ? r.label : "Unlabelled identity", recipient: r.recipient,
      fingerprint: r.fingerprint, synthetic: r.synthetic === true, createdAt: typeof r.createdAt === "string" ? r.createdAt : null,
    }];
  });
}

/** The short display form of a fingerprint. Display only; never an identity check. */
export function shortFingerprint(fingerprint: string): string {
  return `SHA256:${fingerprint.slice(0, 16)}`;
}

/** The LOCAL operator commands that register an identity — the only way one ever reaches this host. */
export const IDENTITY_SETUP_COMMANDS: readonly string[] = [
  "node --experimental-strip-types scripts/riemann/identity.mjs register /path/to/identity.txt --label \"Owner recovery\"",
  "node --experimental-strip-types scripts/riemann/identity.mjs create-synthetic --label \"Disposable trial\"",
];

/** The same, for a hybrid post-quantum identity (an `age-keygen -pq` file, or a disposable one made with --pq). */
export const PQ_IDENTITY_SETUP_COMMANDS: readonly string[] = [
  "node --experimental-strip-types scripts/riemann/identity.mjs register /path/to/pq-identity.txt --label \"Owner PQ recovery\"",
  "node --experimental-strip-types scripts/riemann/identity.mjs create-synthetic --pq --label \"Disposable PQ trial\"",
];

/** The active recipient record that IS this identity's own recipient (same canonical key and fingerprint), if any. */
export function recoveryRecipientFor(identity: IdentityView | null, recipients: readonly RecipientView[]): RecipientView | null {
  if (!identity) return null;
  return recipients.find((r) => !r.retired && r.recipient === identity.recipient && r.fingerprint === identity.fingerprint) ?? null;
}

/**
 * Why an encrypted export cannot be queued yet, or null. Mirrors the server's admission rules (it re-checks them all):
 * a chosen identity, its own recipient registered AND selected, 1–32 active selected recipients.
 */
export function envelopeBlocker(
  identityId: string | null, selected: readonly string[], identities: readonly IdentityView[], recipients: readonly RecipientView[],
  profileId: EnvelopeProfileChoice = CLASSICAL_ENVELOPE_PROFILE_ID,
): string | null {
  const pq = profileId === PQ_ENVELOPE_PROFILE_ID;
  const kind = kindForProfile(profileId);
  if (identities.length === 0) return "No recovery identity is registered on this host; register one locally first.";
  if (pq && !identities.some((i) => recipientKindView(i.recipient) === kind)) {
    return "No post-quantum (age1pq1…) recovery identity is registered on this host; register one locally first.";
  }
  const identity = identities.find((i) => i.identityId === identityId) ?? null;
  if (!identity) return "Choose the recovery identity that will decrypt and verify the export before it is published.";
  if (recipientKindView(identity.recipient) !== kind) {
    return pq
      ? "The post-quantum hybrid profile needs a post-quantum (age1pq1…) recovery identity; choose one."
      : "A post-quantum recovery identity belongs to the post-quantum hybrid profile; choose a classical one or switch profile.";
  }
  const recovery = recoveryRecipientFor(identity, recipients);
  if (!recovery) return "The recovery identity's public recipient is not registered as a recipient yet; register it first.";
  if (!selected.includes(recovery.recipientId)) return "The recovery identity's own recipient must be selected; none is added for you.";
  if (selected.length > API_RECIPIENTS_MAX) return `At most ${API_RECIPIENTS_MAX} recipients are allowed.`;
  for (const id of selected) {
    const record = recipients.find((r) => r.recipientId === id);
    if (!record) return "A selected recipient is no longer listed; choose again.";
    if (record.retired) return `${record.label} is retired and cannot be used for a new export.`;
    if (recipientKindView(record.recipient) !== kind) {
      return pq
        ? `${record.label} is a classical X25519 recipient; with the post-quantum hybrid profile every recipient must be post-quantum (age1pq1…).`
        : `${record.label} is a post-quantum recipient; it belongs to the post-quantum hybrid profile.`;
    }
  }
  return null;
}

/** The envelope choice exactly as the preview shows it, or null when the export is unencrypted. */
export function envelopeChoice(enabled: boolean, identityId: string | null, selected: readonly string[], profileId?: EnvelopeProfileChoice): EnvelopeChoice | null {
  if (!enabled || !identityId) return null;
  return { identityId, recipientIds: [...new Set(selected)].sort(), ...(profileId ? { profileId } : {}) };
}

export interface RecipientRequest { readonly apiVersion: typeof RIEMANN_API_VERSION; readonly label: string; readonly recipient: string }

/** Exactly the body POST /api/riemann/recipients receives: a label and a PUBLIC recipient, trimmed. */
export function buildRecipientRequest(label: string, recipient: string): RecipientRequest {
  return { apiVersion: RIEMANN_API_VERSION, label: label.trim(), recipient: recipient.trim() };
}

/** A quick local reading of a recipient field before sending (the server's Bech32 check is the authority). */
export function recipientDraftProblem(label: string, recipient: string): string | null {
  const text = recipient.trim();
  if (!label.trim()) return "Give the recipient a label (display text only).";
  if (!text) return "Paste a public age recipient (it starts with age1).";
  if (/^AGE-SECRET-KEY-/i.test(text)) return "That is a SECRET key. Never paste it here; paste the public recipient that starts with age1.";
  if (/^(ssh-|ecdsa-|sk-)/i.test(text)) return "SSH keys are not part of the age-x25519/v1 profile; paste a native age1 recipient.";
  if (!/^age1/i.test(text)) return "A native age recipient starts with age1.";
  return null;
}
