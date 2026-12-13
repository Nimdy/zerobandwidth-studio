import { cockpitDb } from "@/lib/server/sqlite";

/**
 * A RECOVERED TELEMETRY DEAD LETTER, MARKED AS HISTORY (2026-11-23).
 *
 * `telemetryDeadLetter` (lib/qa/intelligence.ts) keeps a persistent count of telemetry write failures per call
 * site in cockpit_kv 'telemetry_dead_letters', and the AI Director reports it (`checkDeadLetters`,
 * lib/director/service.ts). The counter has no reset, on purpose: it is the only record that a write was lost.
 * So a failure that was found and fixed was reported on every review for as long as the row lived, as
 * "1 historical telemetry write failure(s), none since 2026-11-11", and the only ways to quiet it were deleting
 * the row by hand or learning to skip the finding.
 *
 * An acknowledgement is the third way, and it is kept BESIDE the counter, never in it: cockpit_kv
 * 'telemetry_dead_letters_acknowledged' holds, per site, the exact count and last failure time the producer
 * read and judged to be history, with when, and an append-only `history` of every acknowledgement. The counter
 * row is never read for writing here, let alone changed. The Director leaves out a site whose CURRENT count and
 * last failure both equal its acknowledged ones; any new failure moves the last failure time, so it comes back
 * as a new finding without anyone remembering to clear anything.
 *
 * Refused with 409, writing nothing:
 *  - a site the counter does not hold: there is no failure to acknowledge;
 *  - a stale press: the posted count or last failure differ from the counter's now, so the producer judged a
 *    different state from the one that would be acknowledged;
 *  - a site telemetry has not written past: with nothing written since its last failure the failure may be
 *    current, which is the Director's warning form, never its history form.
 */

type Db = ReturnType<typeof cockpitDb>;

export const DEAD_LETTER_COUNTER_KEY = "telemetry_dead_letters";
export const DEAD_LETTER_ACKNOWLEDGED_KEY = "telemetry_dead_letters_acknowledged";

export interface DeadLetterEntry {
  count: number;
  lastError: string;
  lastAt: string;
}

export interface DeadLetterAcknowledgement {
  count: number;
  lastAt: string;
  acknowledgedAt: string;
}

/** One press, as it was recorded: the site, the counter state it acknowledged, and that state's last error. */
export interface DeadLetterAcknowledgementEvent extends DeadLetterAcknowledgement {
  site: string;
  lastError: string;
}

export interface DeadLetterAcknowledgements {
  sites: Record<string, DeadLetterAcknowledgement>;
  history: DeadLetterAcknowledgementEvent[];
}

export interface DeadLetterAcknowledgementRequest {
  site: string;
  count: number;
  lastAt: string;
}

/** A refusal in its own words, answered as such by the route. Nothing was written when one is thrown. */
export class DeadLetterAcknowledgementRefusal extends Error {
  readonly status: 400 | 409;

  constructor(message: string, status: 400 | 409) {
    super(message);
    this.name = "DeadLetterAcknowledgementRefusal";
    this.status = status;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parse(value: string | null | undefined): unknown {
  if (!value) return undefined;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}

function own<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** The persisted counter, exactly as the Director reads it. An unreadable row reads as no dead letters. */
export function readDeadLetterCounter(db: Db = cockpitDb()): {
  letters: Record<string, DeadLetterEntry>;
  updatedAt: string | null;
} {
  const row = db
    .prepare(`SELECT value, updated_at FROM cockpit_kv WHERE key = ?`)
    .get(DEAD_LETTER_COUNTER_KEY) as { value?: string; updated_at?: string } | undefined;
  const parsed = parse(row?.value);
  return {
    letters: isRecord(parsed) ? (parsed as unknown as Record<string, DeadLetterEntry>) : {},
    updatedAt: row?.updated_at ?? null,
  };
}

function isAcknowledgement(value: unknown): value is DeadLetterAcknowledgement {
  return isRecord(value)
    && typeof value.count === "number"
    && typeof value.lastAt === "string"
    && typeof value.acknowledgedAt === "string";
}

/** `readable: false` when a row exists that is not an acknowledgement record: a writer must not overwrite it. */
function readAcknowledgementRow(db: Db): { value: DeadLetterAcknowledgements; readable: boolean } {
  const row = db
    .prepare(`SELECT value FROM cockpit_kv WHERE key = ?`)
    .get(DEAD_LETTER_ACKNOWLEDGED_KEY) as { value?: string } | undefined;
  const empty: DeadLetterAcknowledgements = { sites: {}, history: [] };
  if (!row) return { value: empty, readable: true };
  const parsed = parse(row.value);
  if (
    !isRecord(parsed)
    || !isRecord(parsed.sites)
    || !Object.values(parsed.sites).every(isAcknowledgement)
    || !Array.isArray(parsed.history)
  ) {
    return { value: empty, readable: false };
  }
  return { value: parsed as unknown as DeadLetterAcknowledgements, readable: true };
}

/**
 * The acknowledgements and their history. An unreadable record reads as none, so every dead letter is reported:
 * a broken acknowledgement can only ever show too much, never hide a failure.
 */
export function readDeadLetterAcknowledgements(db: Db = cockpitDb()): DeadLetterAcknowledgements {
  return readAcknowledgementRow(db).value;
}

/** A site is history only while its count AND last failure are exactly the ones acknowledged. */
export function deadLetterIsAcknowledged(
  entry: { count: number; lastAt?: string },
  acknowledgement: DeadLetterAcknowledgement | undefined,
): boolean {
  return acknowledgement !== undefined
    && typeof entry.lastAt === "string"
    && entry.count === acknowledgement.count
    && entry.lastAt === acknowledgement.lastAt;
}

/** The counter's sites that are not acknowledged at their current state, in the counter's order. */
export function unacknowledgedDeadLetters(
  letters: Record<string, DeadLetterEntry>,
  acknowledgements: DeadLetterAcknowledgements,
): [string, DeadLetterEntry][] {
  return Object.entries(letters).filter(
    ([site, entry]) => !deadLetterIsAcknowledged(entry, own(acknowledgements.sites, site)),
  );
}

const TELEMETRY_WRITE_STAMPS = [
  ["telemetry_render_attempts", "created_at"],
  ["telemetry_clip_metrics", "created_at"],
  ["generation_receipt_events", "recorded_at"],
] as const;

/*
 * The most recent moment telemetry is KNOWN to have written successfully.
 *
 * Used to tell a HISTORICAL write failure from a current one. There is no
 * per-site success timestamp -- adding one would mean touching all nineteen
 * `telemetryDeadLetter` call sites, and a site-to-table map beside them would be
 * a second copy of a rule with nothing to keep the copies honest (AGENTS.md 8a).
 * So this is deliberately a SUBSYSTEM-wide signal, and the finding says so
 * rather than claiming more than it has (contract rule 1). The Director's finding
 * and the acknowledgement's refusal both read it here, so the two cannot disagree
 * about what "recovered" means.
 */
export function lastTelemetryWriteAt(db: Db = cockpitDb()): { at: string | null; since: (t: string) => number } {
  const stamps: string[] = [];
  for (const [table, column] of TELEMETRY_WRITE_STAMPS) {
    try {
      const row = db.prepare(`SELECT MAX(${column}) AS m FROM ${table}`).get() as { m?: string };
      if (row?.m) stamps.push(row.m);
    } catch {
      /* a missing table is not a reason to fail the whole flight check */
    }
  }
  const at = stamps.sort().at(-1) ?? null;
  return {
    at,
    since: (t: string) => {
      let n = 0;
      for (const [table, column] of TELEMETRY_WRITE_STAMPS) {
        try {
          const row = db
            .prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} > ?`)
            .get(t) as { n?: number };
          n += row?.n ?? 0;
        } catch {
          /* as above */
        }
      }
      return n;
    },
  };
}

/** The route's body, checked: `{action: "acknowledge", site, count, lastAt}`. */
export function parseDeadLetterAcknowledgementRequest(body: unknown): DeadLetterAcknowledgementRequest {
  if (!isRecord(body) || body.action !== "acknowledge") {
    throw new DeadLetterAcknowledgementRefusal('action must be "acknowledge".', 400);
  }
  const { site, count, lastAt } = body;
  if (typeof site !== "string" || !site.trim()) {
    throw new DeadLetterAcknowledgementRefusal("site must name the dead-letter site, as the counter records it.", 400);
  }
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1) {
    throw new DeadLetterAcknowledgementRefusal("count must be the site's failure count as read, a whole number of at least 1.", 400);
  }
  if (typeof lastAt !== "string" || !lastAt) {
    throw new DeadLetterAcknowledgementRefusal("lastAt must be the site's last failure time as read.", 400);
  }
  return { site, count, lastAt };
}

/**
 * Records that `site`, at exactly `count` failures with the last at `lastAt`, is history.
 *
 * One immediate transaction holds the comparison and the write together, so a failure recorded by another
 * process between them cannot be acknowledged unseen. Pressing again on a site already acknowledged at the same
 * state writes nothing and says so.
 */
export function acknowledgeDeadLetter(
  request: DeadLetterAcknowledgementRequest,
  at: string = new Date().toISOString(),
): { site: string; acknowledgement: DeadLetterAcknowledgement; alreadyAcknowledged: boolean } {
  const db = cockpitDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = acknowledgeInTransaction(db, request, at);
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function acknowledgeInTransaction(
  db: Db,
  { site, count, lastAt }: DeadLetterAcknowledgementRequest,
  at: string,
): { site: string; acknowledgement: DeadLetterAcknowledgement; alreadyAcknowledged: boolean } {
  const entry = own(readDeadLetterCounter(db).letters, site);
  if (!entry || typeof entry.count !== "number") {
    throw new DeadLetterAcknowledgementRefusal(
      `No telemetry write failure is recorded at ${site}. Nothing was acknowledged.`,
      409,
    );
  }
  if (entry.count !== count || entry.lastAt !== lastAt) {
    throw new DeadLetterAcknowledgementRefusal(
      `The counter for ${site} now reads ×${entry.count}, last ${entry.lastAt}, not the ×${count}, last ${lastAt} `
        + "you read: it changed after the finding was shown. Nothing was acknowledged; run the flight check and read it again.",
      409,
    );
  }
  const writes = lastTelemetryWriteAt(db);
  if (writes.at === null || writes.at <= entry.lastAt) {
    throw new DeadLetterAcknowledgementRefusal(
      `No telemetry has been written since ${site} last failed at ${entry.lastAt}, so the failure may be current. `
        + "Nothing was acknowledged.",
      409,
    );
  }
  const stored = readAcknowledgementRow(db);
  if (!stored.readable) {
    throw new DeadLetterAcknowledgementRefusal(
      "The stored acknowledgements could not be read, so they were not overwritten. Nothing was acknowledged.",
      409,
    );
  }
  const current = own(stored.value.sites, site);
  if (current && deadLetterIsAcknowledged(entry, current)) {
    return { site, acknowledgement: current, alreadyAcknowledged: true };
  }
  const acknowledgement: DeadLetterAcknowledgement = { count: entry.count, lastAt: entry.lastAt, acknowledgedAt: at };
  const next: DeadLetterAcknowledgements = {
    sites: { ...stored.value.sites, [site]: acknowledgement },
    history: [...stored.value.history, { site, ...acknowledgement, lastError: String(entry.lastError ?? "") }],
  };
  db.prepare(
    `INSERT INTO cockpit_kv (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(DEAD_LETTER_ACKNOWLEDGED_KEY, JSON.stringify(next), at);
  return { site, acknowledgement, alreadyAcknowledged: false };
}
