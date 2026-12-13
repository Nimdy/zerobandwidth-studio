#!/usr/bin/env node
/**
 * DOES THIS SLOT ACTUALLY REACH THE SUBMITTED GRAPH? — a differential trace.
 *
 * ## Why this exists when five scanners already run
 *
 * Because every one of them can pass while the wire is cut. On 2026-09-19 an
 * audit found a reference-sheet lane with a live route, a live UI, a builder, a
 * cast-drift guard and GREEN TESTS, whose bytes were thrown away at render time
 * and replaced by a different sheet composed from the cast — while the prompt
 * described the discarded one. It found a camera-move picker whose directive
 * function (`ltxCameraDirective`) has zero callers, a negative-prompt editor
 * whose text reaches no sampler, and a package (`ltx25-i2v-two-stage-bf16`) that
 * no menu can select and no resolver can return. Two of those were PROTECTED by
 * prose-matching tests asserting the false claim.
 *
 * `scan-module-reachability` cannot see any of it: AGENTS.md records that it
 * works at MODULE granularity, so a module stays "reachable" while the one
 * export that matters has no production caller.
 *
 * ## What this does instead
 *
 * It does not read code and it does not match prose. For each Declared Slot of
 * each execution package it compiles the package TWICE — once with a baseline
 * value, once with a perturbed one — and DIFFS THE TWO SUBMITTED GRAPHS. A slot
 * that changes nothing in the graph is dead, whatever any doc, test or menu
 * says. A slot that changes a path it did not declare is mis-routed.
 *
 * This needs no GPU and no ComfyUI: `compileWorkflowPackage` is pure and says so
 * ("prepares evidence; it does not queue, promote, or mutate catalog state").
 *
 * ## What it deliberately does NOT claim
 *
 * That a live slot is REACHABLE BY A PRODUCER. A slot can route perfectly and
 * still have no control that ever sets it — that is a second question, and the
 * `--coverage` pass below answers the part of it that is decidable from the
 * catalog alone. It also cannot see a value that is bound but INERT: a negative
 * prompt compiled into a graph whose `CFGGuider.cfg` is 1 carries zero weight,
 * so it reaches the graph and still cannot affect a pixel. Those are reported
 * separately as warnings, not as routing failures.
 *
 * Usage (needs the path-alias loader, like every lib-importing script here):
 *   npm run trace:slots
 *   npm run trace:slots -- ltx25-msr-two-stage    # only these artifact ids
 *   npm run trace:slots -- --json                 # machine-readable
 */
import { getWorkflowCatalog } from "@/lib/comfy/workflow-catalog";
import { compileWorkflowPackage } from "@/lib/comfy/workflow-package-server";
import {
  LTX_MOTION_CAPABILITIES,
  LTX_OFFERED_PACKAGE_IDS,
  ltxPackageForHost,
  resolveLtxMotionConfiguration,
  resolveLtxPackageId,
} from "@/lib/comfy/ltx-package-selection";
import { STILL_ENGINES } from "@/lib/projects/still-engine";
import { filmShotAdapterLane, filmShotAdapterPackageId } from "@/lib/projects/film-adapter-lane";
import { CLIP_EFFECTS, clipEffectRunPackageId } from "@/lib/projects/clip-effects";
import { STORYBOARD_SKETCH_ENGINES } from "@/lib/projects/storyboard-board-types";
import {
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_ID,
} from "@/lib/comfy/qwen-image-edit-2511-project-keyframe";
import { PROJECT_KEYFRAME_PACKAGE_ID } from "@/lib/projects/project-keyframe-workflow-package-contract";
import { LTX25_EXTEND_PACKAGE_ID } from "@/lib/comfy/ltx25-extend-package";
import { LTX25_LAB_MULTISHOT_PACKAGE_ID_LIST } from "@/lib/comfy/ltx25-lab-multishot-packages";
import { LTX25_RETAKE_PACKAGE_ID } from "@/lib/comfy/ltx25-retake-package";
import { ITEM_REFERENCE_PACKAGE_ID } from "@/lib/projects/item-workflow-package-contract";
import { CHARACTER_REFERENCE_PACKAGE_ID } from "@/lib/projects/character-reference-workflow-package-contract";
import { LOCATION_ESTABLISHING_PACKAGE_ID } from "@/lib/projects/location-workflow-package-contract";
import { STYLE_PREVIEW_PACKAGE_ID } from "@/lib/projects/style-preview-workflow-package-contract";
import { STORYBOARD_PANEL_FILM_PLACE_PACKAGE_ID } from "@/lib/projects/storyboard-panel-workflow-package-contract";
import { LAB_MODES, LAB_MODE_IDS } from "@/lib/lab/lab-modes";
import { characterManagedReferencePackage } from "@/lib/comfy/character-managed-reference-package";
import { FLUX2_KLEIN_BASE_WORDS_STILL } from "@/lib/comfy/words-still-package";
import {
  characterManagedReferenceLiveRecipes,
} from "@/lib/projects/character-managed-reference-recipe";

/**
 * CAN ANYTHING ACTUALLY SELECT THIS PACKAGE?
 *
 * A slot can route perfectly on a package no menu can reach, and the trace would
 * call it healthy. `ltx25-i2v-two-stage-bf16` is documented as the Spark's BF16
 * lane and is structurally unreturnable: `resolveLtxMotionConfiguration` picks
 * with `LTX_PACKAGE_IDS.find(...)` and `ltx25-i2v-two-stage` carries an identical
 * signature earlier in the list, so the find never reaches it.
 *
 * Reachability is therefore computed by ASKING THE RESOLVERS what they can
 * return, never by counting references — bf16 has seven references and is still
 * unselectable, which is the module-granularity trap one level up.
 *
 * An entry point this function does not model makes a package UNCLASSIFIED,
 * never dead. Absence of proof is not proof of death; claiming otherwise is how
 * the 2026-09-19 audit came to call shot 04-wide broken for hours when it was
 * simply unrendered.
 *
 * HAND-VERIFIED STATUS OF THE FOUR IT CANNOT CLASSIFY (2026-09-19):
 *
 *   ltx25-i2v-two-stage-bf16
 *     GENUINELY UNREACHABLE, and this file's own resolver proves it: no
 *     capability/outputSize/temporal2x triple returns it, because
 *     `ltx25-i2v-two-stage` carries an identical signature earlier in
 *     `LTX_PACKAGE_IDS`, and it is absent from `LTX_OFFERED_PACKAGE_IDS`.
 *     docs/RIG_DGX_SPARK.md still lists it as the Spark's BF16 lane.
 *
 *   qwen-image-edit-2511-official-full
 *   qwen-image-edit-2511-official-full-two-reference
 *     REACHABLE, via `qwenImageEdit2511ManagedReferencePackage` (character look
 *     and managed references). That is a FUNCTION of a selector rather than a
 *     list, so it cannot be enumerated here without inventing selector shapes.
 *
 *   qwen-image-edit-2511-official-full-three-reference
 *     A WORKING THREE-REFERENCE GRAPH THAT NOTHING SELECTS. The catalog
 *     browser's own copy says so: "Historical managed views with identity,
 *     rear-view and wardrobe references. No current artist still action selects
 *     this graph." Worth knowing, because `artist-still-direction.ts` refuses
 *     `inputs.length > 2`, and a raw-ComfyUI three-reference test the same day
 *     beat the two-reference pipeline on both characters (MEASURED_REFERENCE).
 */
function selectablePackageIds() {
  const byEntry = new Map();
  const add = (id, entry) => {
    if (!byEntry.has(id)) byEntry.set(id, new Set());
    byEntry.get(id).add(entry);
  };
  /*
   * DERIVED, NOT TYPED OUT. This list was a hand-written literal and it went
   * stale the first time a capability was added: `slow-motion` shipped, the
   * resolver selected it, and this tracer reported the lane UNCLASSIFIED —
   * "no modelled entry point selects this package" — which is the single
   * strongest signal this script emits and it was pointing at its own omission.
   * A tracer that enumerates a registry by hand can only ever be as current as
   * the day someone last remembered it. `reference-only` is appended because it
   * is a RETIRED capability that no longer appears in the live menu registry and
   * must still resolve to its refusal.
   */
  /*
   * THE HOST RESOLVER IS AN ENTRY POINT TOO (2026-09-26). A menu saves a LANE;
   * the machine then picks which revision of it a Run executes, and on the DGX
   * Spark with its encode switch on (COCKPIT_ENCODE_PROFILE=spark-master, an
   * opt-in until measured) that is the lane's CRF-12 master encode. Asked, not
   * listed: every lane the motion resolver or the offered menu can return, and
   * the unpinned default, is passed through `ltxPackageForHost` for each
   * first-party machine with the switch ON, so a revision nothing maps to even
   * then stays UNCLASSIFIED.
   */
  const lanes = new Set();
  for (const capability of [...LTX_MOTION_CAPABILITIES.map(({ id }) => id), "reference-only"]) {
    for (const outputSize of ["native", "upscaled"]) {
      for (const temporal2x of [false, true]) {
        const resolved = resolveLtxMotionConfiguration({ capability, outputSize, temporal2x });
        if (resolved.ok) { add(resolved.packageId, "motion resolver"); lanes.add(resolved.packageId); }
      }
    }
  }
  for (const id of LTX_OFFERED_PACKAGE_IDS) { add(id, "offered LTX menu"); lanes.add(id); }
  lanes.add(resolveLtxPackageId({}));
  for (const host of ["rtx5090", "dgx-spark"]) {
    for (const lane of lanes) {
      const executed = ltxPackageForHost(lane, host, "crf12");
      if (executed !== lane) add(executed, `host resolver (${host} master encode of ${lane}, switch on)`);
    }
  }
  /*
   * THE FILM SHOT ADAPTER RULE IS AN ENTRY POINT (2026-11-20, #181 Phase 9). No menu saves the trained-adapter lane:
   * the Film composer asks `filmShotAdapterLane` per shot and the build pins what its recorded answer names
   * (`filmShotAdapterPackageId`). Asked here with one cast member who has one available adapter and a subject line
   * that opens on her, so the lane is classified only while the rule can still return it.
   */
  {
    const chosen = filmShotAdapterLane({
      presence: { kind: "cast", characterId: "zb-trace-cast" },
      person: { pronoun: "she", form: "a woman" },
      subjectLine: "She walks to the door.",
      adapters: [{ characterId: "zb-trace-cast", sha256: "c".repeat(64), subject: "Trace", trigger: "zbtrace", state: "available" }],
    });
    if (chosen.adapter) {
      const lane = filmShotAdapterPackageId({ adapter: chosen.adapter });
      add(lane, "Film shot adapter rule (filmShotAdapterLane)");
      /* And the machine picks its revision, as for every lane: asked, not listed. */
      for (const host of ["rtx5090", "dgx-spark"]) {
        const executed = ltxPackageForHost(lane, host, "crf12");
        if (executed !== lane) add(executed, `host resolver (${host} master encode of ${lane}, switch on)`);
      }
    }
  }
  for (const engine of STILL_ENGINES) for (const id of engine.packages) add(id, `still engine ${engine.id}`);
  for (const effect of CLIP_EFFECTS ?? []) {
    if (effect.packageId) add(effect.packageId, "clip effect");
    for (const host of ["rtx5090", "dgx-spark"]) {
      const executed = clipEffectRunPackageId(effect.id, host, "crf12");
      if (executed && executed !== effect.packageId) add(executed, `clip effect (${host} master encode, switch on)`);
    }
  }
  for (const engine of STORYBOARD_SKETCH_ENGINES ?? []) for (const id of engine.packages ?? []) add(id, `sketch engine ${engine.id}`);
  /*
   * THE R&D LAB IS AN ENTRY POINT (2026-09-26). Its mode registry is the ONLY
   * thing that offers a Lab package, and the Lab admission refuses any package
   * the registry does not name, so reading the registry is asking the
   * selector. Later Lab-only graphs (the ladder forks, text-to-video) are
   * classified here and nowhere in the shot resolver, by design.
   */
  for (const mode of LAB_MODE_IDS) {
    for (const engine of LAB_MODES[mode].engines) {
      for (const id of engine.packagesByInputCount) if (id) add(id, `R&D Lab ${mode} mode (${engine.id})`);
    }
  }
  /* Single-package contracts: one constant names the graph a producer verb submits. */
  for (const [id, entry] of [
    [QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID, "conditioned keyframe lane"],
    [QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_ID, "conditioned keyframe lane (two reference)"],
    [PROJECT_KEYFRAME_PACKAGE_ID, "project keyframe contract"],
    [ITEM_REFERENCE_PACKAGE_ID, "item reference contract"],
    [CHARACTER_REFERENCE_PACKAGE_ID, "character reference contract"],
    [LOCATION_ESTABLISHING_PACKAGE_ID, "location establishing contract"],
    [STYLE_PREVIEW_PACKAGE_ID, "style preview contract"],
    /* The DGX Spark's words-only twin of three of them (2026-09-28): klein base where it runs. */
    [FLUX2_KLEIN_BASE_WORDS_STILL.packageId, "item/character/location reference contracts on the DGX Spark"],
    /* A Film board's sketch over its place's picture (issue #255): one constant names the graph the panel sketch verb submits. */
    [STORYBOARD_PANEL_FILM_PLACE_PACKAGE_ID, "Film board sketch over its place's picture"],
    /* A shot's longer take (2026-12-06): `admitShotExtendTake` compiles exactly this package for "Make this shot longer". */
    [LTX25_EXTEND_PACKAGE_ID, "shot longer take (Make this shot longer)"],
    /* A stretch of a shot's take retaken (2026-12-08): `admitShotRetakeTake` compiles exactly this package for "Retake a stretch". */
    [LTX25_RETAKE_PACKAGE_ID, "shot retake of a stretch (Retake a stretch)"],
    /* A Film's shots as one take (2026-12-10): `admitFilmMultishotTake` compiles the Lab's multi-shot package for its shot count. */
    ...LTX25_LAB_MULTISHOT_PACKAGE_ID_LIST.map((id) => [id, "Film shots as one take (Shoot shots N–M as one take)"]),
  ]) if (id) add(id, entry);
  /*
   * Managed character views (2026-09-28): the two live sets are closed lists
   * now, one per machine, so the dispatcher's answer for each is enumerable.
   */
  for (const engine of ["qwen-image-edit", "flux2-klein-base"]) {
    for (const definition of characterManagedReferenceLiveRecipes(engine)) {
      add(characterManagedReferencePackage(definition).packageId, `managed character ${definition.targetView} view (${engine})`);
    }
  }
  return byEntry;
}


const args = process.argv.slice(2);
const asJson = args.includes("--json");
const only = new Set(args.filter((a) => !a.startsWith("--")));

/** Two distinguishable values per kind; neither may equal a plausible template default. */
function probeValues(kind) {
  if (kind === "text") return ["zb-trace-alpha", "zb-trace-beta"];
  if (kind === "integer") return [704, 928];
  if (kind === "number") return [0.3125, 0.8125];
  return ["zb-trace-alpha", "zb-trace-beta"];
}

/*
 * AN ADAPTER SLOT (2026-09-28, #181 Phase 3) binds a REGISTERED adapter's
 * content-addressed name, and compile resolves it in the adapter registry
 * before anything else (lib/comfy/workflow-adapter-overlay.ts), so a text
 * probe would be refused and the slot would read REFUSED, not traced. It is
 * probed with two such names instead, both resolved IN MEMORY for this trace
 * (the registry itself, and the refusals, are held by
 * tests/adapter-compile.test.mjs): the question here is only whether the name
 * reaches the loader's lora_name and nothing else.
 */
const ADAPTER_PROBES = [`cockpit/${"a".repeat(64)}.safetensors`, `cockpit/${"b".repeat(64)}.safetensors`];

function slotProbes(manifest, slot) {
  return (manifest.adapterSlots ?? []).some((adapter) => adapter.locatorSlotId === slot.id) ? ADAPTER_PROBES : probeValues(slot.valueKind);
}

function traceCompileOptions(manifest) {
  const families = new Set((manifest.adapterSlots ?? []).map((adapter) => adapter.engineFamily));
  if (families.size === 0) return {};
  const [engineFamily] = families;
  return { adapterResolver: (sha256) => ({ sha256, byteLength: 1, state: "available", engineFamily }) };
}

function walk(node, path, out) {
  if (Array.isArray(node)) {
    node.forEach((v, i) => walk(v, [...path, i], out));
  } else if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) walk(v, [...path, k], out);
  } else {
    out.set(path.join("."), node);
  }
}

/** Paths whose leaf value differs between two graphs. */
function graphDiff(a, b) {
  const left = new Map();
  const right = new Map();
  walk(a, [], left);
  walk(b, [], right);
  const changed = [];
  for (const [k, v] of left) if (right.get(k) !== v) changed.push(k);
  for (const k of right.keys()) if (!left.has(k)) changed.push(k);
  return [...new Set(changed)].sort();
}

/**
 * `CFGGuider.cfg === 1` makes the negative branch weightless, so a slot that
 * writes into it reaches the graph and still cannot move a pixel. Reported as a
 * warning because the routing IS correct — the control is simply powerless.
 */
function inertNegativeWarning(graph) {
  /*
   * Every guider that reads a negative: CFGGuider (one scale, `cfg`) and
   * LTXVDualCFGGuider (`video_cfg` and `audio_cfg`, the R&D Lab's dev
   * packages, 2026-09-26). The negative is inert only when EVERY scale of
   * EVERY guider is 1; a dual guider at [3, 3] makes it live in that stage.
   * Counting only CFGGuider called the dev packages' live negative inert.
   */
  const SCALES = { CFGGuider: ["cfg"], LTXVDualCFGGuider: ["video_cfg", "audio_cfg"] };
  const guiders = Object.values(graph).filter(
    (n) => n && typeof n === "object" && Object.hasOwn(SCALES, n.class_type),
  );
  if (guiders.length === 0) return null;
  const inert = guiders.every((g) => SCALES[g.class_type].every((input) => g.inputs?.[input] === 1));
  return inert ? "cfg is 1: the negative branch carries zero weight" : null;
}

const SELECTABLE = selectablePackageIds();
const catalog = await getWorkflowCatalog();
const packages = (catalog.artifacts ?? [])
  .filter((m) => m.artifactRole === "execution")
  .filter((m) => only.size === 0 || only.has(m.id));

const report = [];
for (const manifest of packages) {
  const slots = manifest.declaredSlots ?? [];
  const revisionId = `${manifest.id}@sha256:${manifest.rawSha256}`;
  const baseline = slots.map((s) => ({ slotId: s.id, value: slotProbes(manifest, s)[0] }));
  const options = traceCompileOptions(manifest);
  let base;
  try {
    base = await compileWorkflowPackage({ artifactId: manifest.id, expectedRevisionId: revisionId, bindings: baseline }, options);
  } catch (error) {
    report.push({ package: manifest.id, error: `${error.code ?? error.name}: ${error.message}`, slots: [], selectableVia: [...(SELECTABLE.get(manifest.id) ?? [])] });
    continue;
  }
  const inert = inertNegativeWarning(base.workflow);
  const rows = [];
  for (const slot of slots) {
    const bindings = baseline.map((b) =>
      b.slotId === slot.id ? { slotId: slot.id, value: slotProbes(manifest, slot)[1] } : b);
    let other;
    try {
      other = await compileWorkflowPackage({ artifactId: manifest.id, expectedRevisionId: revisionId, bindings }, options);
    } catch (error) {
      rows.push({ slot: slot.id, verdict: "REFUSED", detail: error.message });
      continue;
    }
    const changed = graphDiff(base.workflow, other.workflow);
    const declared = slot.path.join(".");
    if (changed.length === 0) {
      rows.push({ slot: slot.id, verdict: "DEAD", declared, detail: "the submitted graph is byte-identical" });
    } else if (changed.length === 1 && changed[0] === declared) {
      rows.push({ slot: slot.id, verdict: "OK", declared, reaches: changed });
    } else if (changed.includes(declared)) {
      rows.push({ slot: slot.id, verdict: "OK+", declared, reaches: changed });
    } else {
      rows.push({ slot: slot.id, verdict: "MISROUTED", declared, reaches: changed });
    }
  }
  report.push({ package: manifest.id, nodes: manifest.nodeCount, inert, slots: rows,
    selectableVia: [...(SELECTABLE.get(manifest.id) ?? [])] });
}

if (asJson) {
  console.log(JSON.stringify(report, null, 1));
} else {
  let dead = 0, misrouted = 0, refused = 0, ok = 0;
  for (const entry of report) {
    console.log(`\n${entry.package}${entry.nodes ? `  (${entry.nodes} nodes)` : ""}`);
    if (entry.error) { console.log(`  COMPILE FAILED  ${entry.error}`); continue; }
    if (entry.inert) console.log(`  ! ${entry.inert}`);
    for (const row of entry.slots) {
      if (row.verdict === "OK") { ok += 1; continue; }
      if (row.verdict === "OK+") { ok += 1; console.log(`  OK+       ${row.slot.padEnd(24)} -> ${row.reaches.join(", ")}`); continue; }
      if (row.verdict === "DEAD") { dead += 1; console.log(`  DEAD      ${row.slot.padEnd(24)} declared ${row.declared} — ${row.detail}`); continue; }
      if (row.verdict === "MISROUTED") { misrouted += 1; console.log(`  MISROUTED ${row.slot.padEnd(24)} declared ${row.declared} -> actually ${row.reaches.join(", ")}`); continue; }
      refused += 1; console.log(`  REFUSED   ${row.slot.padEnd(24)} ${row.detail}`);
    }
    if (entry.slots.every((r) => r.verdict === "OK")) console.log(`  all ${entry.slots.length} slots route to exactly their declared path`);
    console.log((entry.selectableVia ?? []).length > 0
      ? `  selectable via ${entry.selectableVia.join(", ")}`
      : "  UNCLASSIFIED — no modelled entry point selects this package; verify its caller by hand");
  }
  const unclassified = report.filter((e) => !e.error && (e.selectableVia ?? []).length === 0);
  const reachableSlots = report.filter((e) => (e.selectableVia ?? []).length > 0).reduce((n, e) => n + e.slots.length, 0);
  console.log(`\n${packages.length} packages · ${ok} slots route · ${dead} DEAD · ${misrouted} MISROUTED · ${refused} refused`);
  console.log(`${reachableSlots} of those slots sit on a package something can select.`);
  if (unclassified.length > 0) {
    console.log(`\nUNCLASSIFIED (${unclassified.length}) — routing is fine, selection is unproven:`);
    for (const e of unclassified) console.log(`  ${e.package}`);
  }
  if (dead > 0 || misrouted > 0) process.exitCode = 1;
}
