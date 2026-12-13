#!/usr/bin/env node
/**
 * riemann identity — LOCAL OPERATOR SETUP of the private identities that verify and open encrypted exports
 * (docs/riemann/04-security-and-encryption.md §3). Never an HTTP route; nothing in Studio calls it.
 *
 * Run on the host that serves Studio, as the serving user, from the checkout, with the SAME environment as the server
 * (RIEMANN_IDENTITY_ROOT, or COCKPIT_RIEMANN_ROOT, or COCKPIT_DB_PATH — the registry is resolved from them exactly as
 * the server resolves it; by default ~/.local/share/zerobandwidth/riemann-identities/<installation>, outside data/):
 *
 *   node --experimental-strip-types --disable-warning=ExperimentalWarning scripts/riemann/identity.mjs register <identity-file> --label <label>
 *   node --experimental-strip-types --disable-warning=ExperimentalWarning scripts/riemann/identity.mjs create-synthetic --label <label> [--pq]
 *   node --experimental-strip-types --disable-warning=ExperimentalWarning scripts/riemann/identity.mjs list
 *
 * `register` copies ONE existing age identity — native X25519 (`AGE-SECRET-KEY-1…`) or upstream age's hybrid
 * post-quantum one (`AGE-SECRET-KEY-PQ-1…`, from `age-keygen -pq`, age v1.3+) — into the private 0700 registry as a
 * 0600 file. The source must already be private to you (no group or other permission bits, your own regular file, not
 * a symlink) — it is refused otherwise, never chmod'ed. Keep your own offline backup of the source: deleting a
 * registered identity can make historical exports unreadable.
 * `create-synthetic` makes a DISPOSABLE identity with the pinned age-keygen, recorded `synthetic: true` — for trying
 * the encrypted export, never an owner key; `--pq` makes it a hybrid ML-KEM-768 + X25519 one (`age-keygen -pq`) for
 * the `age-mlkem768x25519/v1` profile.
 *
 * Output: the NONSECRET record only (identityId, label, public recipient, fingerprint, createdAt, synthetic, and
 * `kind: "mlkem768x25519"` for a hybrid identity) as JSON on stdout. No secret key, key-file path or authorization is ever printed. After registering, add the printed public
 * recipient as a recipient in the Riemann Lab (Exports → Recipients) so an export can select it.
 * Exit: 0 done; 2 usage; 3 key/identity refused; 5 provider or I/O failure.
 */
import path from "node:path";
import { pathToFileURL } from "node:url";

import { RiemannContractError } from "../../lib/riemann/contracts.ts";
import {
  createSyntheticIdentityForOperator,
  listIdentityRecords,
  registerIdentityFromFile,
} from "../../lib/riemann/crypto/identities-server.ts";

const USAGE = `usage:
  identity.mjs register <identity-file> --label <label>
  identity.mjs create-synthetic --label <label> [--pq]
  identity.mjs list`;

function nonsecret(record) {
  return {
    identityId: record.identityId, label: record.label, recipient: record.recipient, fingerprint: record.fingerprint,
    synthetic: record.synthetic, createdAt: record.createdAt,
    ...(record.kind ? { kind: record.kind } : {}),
  };
}

function flag(args, name) {
  const index = args.indexOf(name);
  if (index === -1) return false;
  args.splice(index, 1);
  return true;
}

function option(args, name) {
  const index = args.indexOf(name);
  if (index === -1) return null;
  const value = args[index + 1];
  if (value === undefined || value.startsWith("--")) return null;
  args.splice(index, 2);
  return value;
}

export async function main(argv) {
  const args = [...argv];
  const command = args.shift();
  try {
    if (command === "list" && args.length === 0) {
      process.stdout.write(`${JSON.stringify({ items: (await listIdentityRecords()).map(nonsecret) }, null, 2)}\n`);
      return 0;
    }
    if (command === "register") {
      const label = option(args, "--label");
      if (!label || args.length !== 1) throw new UsageError();
      const record = await registerIdentityFromFile(path.resolve(args[0]), { label });
      process.stdout.write(`${JSON.stringify(nonsecret(record), null, 2)}\n`);
      return 0;
    }
    if (command === "create-synthetic") {
      const postQuantum = flag(args, "--pq");
      const label = option(args, "--label");
      if (!label || args.length !== 0) throw new UsageError();
      const record = await createSyntheticIdentityForOperator({ label, postQuantum });
      process.stdout.write(`${JSON.stringify(nonsecret(record), null, 2)}\n`);
      return 0;
    }
    throw new UsageError();
  } catch (error) {
    if (error instanceof UsageError) { process.stderr.write(`${USAGE}\n`); return 2; }
    if (error instanceof RiemannContractError) {
      // Fixed sentences from the identity owner: they never contain a key, a key path or a handle.
      process.stderr.write(`${error.code}: ${error.message}\n`);
      return error.code === "PROVIDER_UNAVAILABLE" || error.code === "PROVIDER_DRIFT" || error.code === "HOST_UNQUALIFIED" ? 5 : 3;
    }
    process.stderr.write("The identity operation failed; nothing was registered.\n");
    return 5;
  }
}

class UsageError extends Error {}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2));
}
