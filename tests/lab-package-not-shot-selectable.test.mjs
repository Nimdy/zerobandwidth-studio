/**
 * THE LAB'S LTX PACKAGES NEVER BECOME A SHOT LANE (lab plan step 6).
 *
 * The Lab fork carries levers production has never measured; if a shot could
 * pin one, an unmeasured graph would slip into a film under a production
 * label, and the Lab would stop being a place to test things. The Lab's mode
 * registry is the ONLY thing that offers them. This holds that on the DGX
 * Spark, the one machine that can run them (so a refusal here is the pin
 * gate's, not the host scope's): a shot PATCH or POST naming one is a 400
 * that stores nothing, the resolver never returns one, and neither shot-lane
 * registry knows it.
 *
 * Break-tested 2026-09-26 by adding `ltx25-lab-i2v-two-stage` to
 * LTX_PACKAGE_IDS (lib/comfy/ltx-package-selection.ts): the PATCH then answers
 * 200 and stores the pin, and the first test fails; restored.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);

const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
const store = await import("@/lib/projects/store");
const shotRoute = await import("@/app/api/projects/[projectId]/shots/[shotId]/route");
const shotsRoute = await import("@/app/api/projects/[projectId]/shots/route");
const { LTX25_LAB_PACKAGE_IDS: FORK_IDS } = await import("@/lib/comfy/ltx25-lab-packages");
const { LTX25_LAB_PRISM_PACKAGE_IDS } = await import("@/lib/comfy/ltx25-lab-prism-packages");
const { LTX25_LAB_ADAPTER_PACKAGE_IDS } = await import("@/lib/comfy/ltx25-lab-adapter-packages");
const { LTX25_LAB_RETAKE_PACKAGE_ID } = await import("@/lib/comfy/ltx25-lab-retake-package");
const { LTX25_LAB_EXTEND_PACKAGE_ID } = await import("@/lib/comfy/ltx25-lab-extend-package");
const { LTX25_LAB_MULTISHOT_PACKAGE_ID_LIST } = await import("@/lib/comfy/ltx25-lab-multishot-packages");
/*
 * The Counterfactual Prism's four (2026-09-27) are Lab packages too, and held to the same line;
 * so are the four adapter-capable forks (2026-09-28, #181: adapters are offered in the Lab only,
 * shot lanes are Phase 9), the retake (2026-11-20: the editor's Range Retake is wired later,
 * on the owner's word), and the multi-shot takes (2026-12-09: measured in the Lab, §8ee; a Film's
 * "Shoot shots N–M as one take" runs the same packages as a clip candidate, never as a shot lane).
 */
const LTX25_LAB_PACKAGE_IDS = [...FORK_IDS, ...LTX25_LAB_PRISM_PACKAGE_IDS, ...LTX25_LAB_ADAPTER_PACKAGE_IDS, LTX25_LAB_RETAKE_PACKAGE_ID, LTX25_LAB_EXTEND_PACKAGE_ID, ...LTX25_LAB_MULTISHOT_PACKAGE_ID_LIST];
const { LTX_PACKAGE_IDS, isLtxPackageId, resolveLtxPackageId } = await import("@/lib/comfy/ltx-package-selection");
const { ACCEPTED_LTX_PACKAGE_IDS } = await import("@/lib/receipts/ltx-accepted-packages");
const { ltxCandidateRecipe } = await import("@/lib/projects/run-evidence");
const { labPackageIds } = await import("@/lib/lab/lab-modes");
const { workflowPackageRunsOn } = await import("@/lib/system/hardware/workflow-hosts");

const DB_FILE = () => path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");

async function onTheSpark(fn) {
  const previous = process.env.COCKPIT_HARDWARE_PROFILE;
  process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
  resetRuntimePolicyCache();
  try {
    return await fn();
  } finally {
    process.env.COCKPIT_HARDWARE_PROFILE = previous;
    resetRuntimePolicyCache();
  }
}

const json = (method, body) => new Request("http://sandbox/api/shots", {
  method, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});

test("on the Spark, a shot pin to any Lab LTX package is a 400 that stores nothing", async () => {
  await onTheSpark(async () => {
    const project = await store.createProject({ name: "Lab pins" });
    const shot = await store.addShot(project.id, { label: "a shot", prompt: "a shot" });
    for (const packageId of LTX25_LAB_PACKAGE_IDS) {
      assert.ok(workflowPackageRunsOn(packageId, "dgx-spark"), `${packageId} runs on the Spark, so only the pin gate can refuse it here`);
      const before = await fs.readFile(DB_FILE(), "utf8");
      const patched = await shotRoute.PATCH(json("PATCH", { ltxPackageId: packageId }), {
        params: Promise.resolve({ projectId: project.id, shotId: shot.id }),
      });
      assert.equal(patched.status, 400, `${packageId}: ${await patched.clone().text()}`);
      assert.match((await patched.json()).error, /Unknown render package/);
      const created = await shotsRoute.POST(json("POST", { label: "lab", prompt: "a shot", ltxPackageId: packageId }), {
        params: Promise.resolve({ projectId: project.id }),
      });
      assert.equal(created.status, 400, `${packageId}: ${await created.clone().text()}`);
      assert.equal(await fs.readFile(DB_FILE(), "utf8"), before, `${packageId}: neither route wrote the project`);
    }
    /* The production lane the fork copies still pins, so the gate is not simply closed. */
    const production = await shotRoute.PATCH(json("PATCH", { ltxPackageId: "ltx25-i2v-two-stage" }), {
      params: Promise.resolve({ projectId: project.id, shotId: shot.id }),
    });
    assert.equal(production.status, 200, await production.clone().text());
  });
});

test("no shot resolver or shot-lane registry knows a Lab LTX package, and the Lab registry offers every one", () => {
  for (const packageId of LTX25_LAB_PACKAGE_IDS) {
    assert.equal(isLtxPackageId(packageId), false, packageId);
    assert.ok(!LTX_PACKAGE_IDS.includes(packageId), packageId);
    for (const hardwareProfileId of ["dgx-spark", "rtx5090", null]) {
      assert.notEqual(resolveLtxPackageId({ shotPackageId: packageId, projectPackageId: packageId, hardwareProfileId }), packageId);
    }
    assert.ok(!ACCEPTED_LTX_PACKAGE_IDS.includes(packageId), `${packageId} is not an accepted shot-lane package`);
    assert.throws(() => ltxCandidateRecipe(packageId), /No LTX candidate Recipe/, `${packageId} has no shot-lane candidate recipe`);
    assert.ok(labPackageIds().includes(packageId), `${packageId} is reachable from the Lab`);
    assert.equal(workflowPackageRunsOn(packageId, "rtx5090"), false, `${packageId} is Spark-only`);
  }
});
