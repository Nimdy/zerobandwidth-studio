#!/usr/bin/env node
/**
 * RUN ONE BOUNDED GP SCRIPT WITH THE PINNED PARI/GP 2.19.1 PROVIDER (Riemann Lab H-CRYPTO-2).
 *
 *   node --experimental-strip-types --disable-warning=ExperimentalWarning scripts/riemann/research/pari-run.mjs \
 *     <script.gp> [--timeout-ms <n>] [--stack-max-bytes <n>] [--output-max-bytes <n>] [--json]
 *
 * The researcher's entry point to lib/riemann/research/numberfield/pari-server.ts: the same script check, verified gp
 * descriptor, fixed argv, empty environment and limits as every other caller. The script file is read here (at most
 * PARI_SCRIPT_MAX_BYTES) and handed to the provider as text; gp never sees this path. Prints gp's standard output, or
 * with --json one object {stdout, elapsedMs, provider}. Writes nothing.
 *
 * Exit: 0 completed; 2 usage, or a script the provider refuses or gp rejects (SPEC_INVALID); 3 provider unavailable,
 * drifted or host unqualified; 5 timeout, stack or output limit; 1 anything else.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { RiemannContractError } from "../../../lib/riemann/contracts.ts";
import { PARI_SCRIPT_MAX_BYTES, runPariScript } from "../../../lib/riemann/research/numberfield/pari-server.ts";

const USAGE = "usage: pari-run.mjs <script.gp> [--timeout-ms <n>] [--stack-max-bytes <n>] [--output-max-bytes <n>] [--json]";

const EXIT_FOR = {
  SPEC_INVALID: 2,
  PROVIDER_UNAVAILABLE: 3,
  PROVIDER_DRIFT: 3,
  HOST_UNQUALIFIED: 3,
  TIMEOUT: 5,
  RESOURCE_UNAVAILABLE: 5,
  PAYLOAD_LIMIT: 5,
};

/** Parses argv; returns {file, options, json} or throws a usage Error. Exported for its test. */
export function parsePariRunArgs(argv) {
  const options = {};
  let file = null;
  let json = false;
  const numeric = { "--timeout-ms": "timeoutMs", "--stack-max-bytes": "stackMaxBytes", "--output-max-bytes": "outputMaxBytes" };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--json") json = true;
    else if (arg in numeric) {
      const value = argv[i + 1];
      if (value === undefined || !/^[0-9]+$/.test(value)) throw new Error(`${arg} needs a positive integer`);
      options[numeric[arg]] = Number(value);
      i += 1;
    } else if (arg.startsWith("--")) throw new Error(`unknown option ${arg}`);
    else if (file === null) file = arg;
    else throw new Error("exactly one script file");
  }
  if (file === null) throw new Error("a script file is required");
  return { file, options, json };
}

async function main(argv) {
  let parsed;
  try {
    parsed = parsePariRunArgs(argv);
  } catch (error) {
    process.stderr.write(`pari-run: ${error.message}\n${USAGE}\n`);
    return 2;
  }
  let script;
  try {
    const stat = fs.statSync(parsed.file);
    if (!stat.isFile()) throw new Error("not a regular file");
    if (stat.size > PARI_SCRIPT_MAX_BYTES) throw new Error(`larger than ${PARI_SCRIPT_MAX_BYTES} bytes`);
    script = fs.readFileSync(parsed.file, "utf8");
  } catch (error) {
    process.stderr.write(`pari-run: cannot read ${path.basename(parsed.file)}: ${error.message}\n`);
    return 2;
  }
  try {
    const result = await runPariScript(script, parsed.options);
    process.stdout.write(parsed.json ? `${JSON.stringify(result)}\n` : result.stdout);
    return 0;
  } catch (error) {
    if (error instanceof RiemannContractError) {
      process.stderr.write(`pari-run: ${error.code}: ${error.message}\n`);
      return EXIT_FOR[error.code] ?? 1;
    }
    process.stderr.write(`pari-run: ${error?.message ?? error}\n`);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
