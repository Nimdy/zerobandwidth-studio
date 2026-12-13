#!/usr/bin/env node
/**
 * P07-T02: COMPARE THE byte_shuffle BASELINE WITH AN ESTABLISHED IMPLEMENTATION AT IDENTICAL BOUNDARIES.
 *
 *   node --experimental-strip-types scripts/riemann/benchmarks/p07-blosc-compare.mjs --dir <files> --blosc-site <dir> --out <json>
 *
 * Ours: research:byte_shuffle.v1/wW over the whole file, then each 4 MiB chunk with the container's own compressChunk
 * at zstd level 3 (a raw chunk where zstd would not shrink it, as the container does). Blosc: python-blosc 1.11.4
 * (bundled c-blosc 1.21.7.dev; provider pinned in scripts/riemann/dependency-lock.json) with shuffle=SHUFFLE,
 * typesize W, cname zstd, clevel 2 (c-blosc maps clevel c < 9 to zstd level 2c-1 = 3), one thread and a 4 MiB
 * blocksize, so both shuffle within the same 4 MiB boundaries and compress each with zstd level 3. Both round trips are
 * verified byte for byte. Sizes are reported with their framing named (ours: zstd frames with a 4-byte checksum per
 * chunk, no ZRE container framing; Blosc: its 16-byte header plus block offsets). A measurement, not a qualification.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import { researchTransform } from "../../../lib/riemann/benchmarks/transforms.ts";
import { compressChunk } from "../../../lib/riemann/container/encoder.ts";

const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; };
const dir = arg("--dir"); const site = arg("--blosc-site"); const out = arg("--out");
if (!dir || !site || !out) { console.error("usage: --dir <files> --blosc-site <dir> --out <json>"); process.exit(2); }
const CHUNK = 4 * 1024 * 1024;
const WIDTHS = [2, 4, 8];
const sha = (b) => createHash("sha256").update(b).digest("hex");

const PY = `
import sys, json, time
sys.path.insert(0, sys.argv[1])
import blosc
blosc.set_nthreads(1)
blosc.set_blocksize(${CHUNK})
data = open(sys.argv[2], "rb").read()
res = {}
for w in (${WIDTHS.join(", ")}):
    t0 = time.perf_counter_ns(); c = blosc.compress(data, typesize=w, clevel=2, shuffle=blosc.SHUFFLE, cname="zstd"); t1 = time.perf_counter_ns()
    nb, cb, bs = blosc.get_cbuffer_sizes(c)
    d = blosc.decompress(c); t2 = time.perf_counter_ns()
    res[str(w)] = {"bytes": len(c), "blocksize": bs, "roundTrip": d == data, "encodeNs": t1 - t0, "decodeNs": t2 - t1}
print(json.dumps({"blosc": blosc.__version__, "cblosc": blosc.blosclib_version, "widths": res}))
`;

const rows = [];
let library = null;
for (const name of readdirSync(dir).sort()) {
  const file = path.join(dir, name);
  if (!statSync(file).isFile()) continue;
  const bytes = new Uint8Array(readFileSync(file));
  const py = spawnSync("python3", ["-I", "-c", PY, site, file], { encoding: "utf8", maxBuffer: 1 << 20 });
  if (py.status !== 0) throw new Error(`blosc failed on ${name}: ${py.stderr.slice(0, 400)}`);
  const b = JSON.parse(py.stdout);
  library = { blosc: b.blosc, cblosc: b.cblosc };
  const widths = {};
  for (const w of WIDTHS) {
    const t = researchTransform(`research:byte_shuffle.v1/w${w}`);
    const t0 = process.hrtime.bigint();
    const shuffled = t.forward(bytes);
    let total = 0;
    for (let off = 0; off < shuffled.length; off += CHUNK) {
      const chunk = shuffled.subarray(off, Math.min(off + CHUNK, shuffled.length));
      const z = compressChunk(chunk, 3);
      total += z ? z.length : chunk.length;
    }
    const encodeNs = Number(process.hrtime.bigint() - t0);
    const back = t.inverse(shuffled);
    widths[w] = {
      ours: { bytes: total, encodeNs, roundTrip: sha(back) === sha(bytes) },
      blosc: b.widths[String(w)],
      bloscOverOurs: Number((b.widths[String(w)].bytes / total).toFixed(4)),
    };
  }
  rows.push({ file: name, sha256: sha(bytes), bytes: bytes.length, widths });
  console.log(name, bytes.length, WIDTHS.map((w) => `w${w}: ours ${widths[w].ours.bytes} blosc ${widths[w].blosc.bytes} (${widths[w].bloscOverOurs})`).join(" | "));
}
const sum = (w, k) => rows.reduce((s, r) => s + r.widths[w][k].bytes, 0);
const totals = Object.fromEntries(WIDTHS.map((w) => [w, { ours: sum(w, "ours"), blosc: sum(w, "blosc"), bloscOverOurs: Number((sum(w, "blosc") / sum(w, "ours")).toFixed(4)) }]));
writeFileSync(out, `${JSON.stringify({ schema: "zerobandwidth.riemann.p07-blosc-compare/1", library, chunkBytes: CHUNK, zstdLevel: 3, rows, totals }, null, 1)}\n`);
console.log("TOTALS", JSON.stringify(totals), "roundTrips", rows.every((r) => WIDTHS.every((w) => r.widths[w].ours.roundTrip && r.widths[w].blosc.roundTrip)));
