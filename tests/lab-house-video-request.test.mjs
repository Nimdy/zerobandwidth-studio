/*
 * THE STARTER PACK SENDS WHAT IMAGE → VIDEO'S RENDER SENDS (2026-11-12).
 *
 * `labHouseImageToVideoRequest` builds the House request for a caller with no form (Train's starter pack). It is held
 * here to the Image → Video page's OWN posted body for the same pictures and words, rendered through the real tab, so a
 * change to the page's House (a slot, a size rule, the CRF-12 switch, the bridge) that the builder does not follow turns
 * this red instead of quietly rendering the pack on something else.
 */
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes } from "./component-runtime.mjs";

const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; });

const { labModeOffers } = await import("@/lib/lab/lab-package-bindings");
const { labHouseImageToVideoRequest } = await import("@/lib/lab/lab-house-video-request");

const OFFERS = labModeOffers("dgx-spark");
const I2V = OFFERS.find((offer) => offer.mode === "i2v");
const T2V = OFFERS.find((offer) => offer.mode === "t2v");
const START = "b".repeat(64);
const END = "c".repeat(64);
const RUN_ID = "11111111-2222-4333-8444-555555555555";
/* A portrait Canvas picture (Bandwidth's own are 1086x1448), so the size rule is exercised off the 16:9 default. */
const SHAPE = { width: 1086, height: 1448 };

let restoreFetch = null;
afterEach(() => { restoreFetch?.(); restoreFetch = null; });

async function pageRequest({ masterEncode, end }) {
  const requests = [];
  const original = globalThis.fetch;
  let uploads = 0;
  globalThis.fetch = async (url, init = {}) => {
    requests.push({ url: String(url), method: init.method ?? "GET", body: typeof init.body === "string" ? JSON.parse(init.body) : null });
    const target = String(url);
    if (target.startsWith("/api/lab/runs?")) return Response.json({ runs: [] });
    if (target === "/api/lab/inputs" && init.method === "POST") {
      const sha = uploads++ === 0 ? START : END;
      return Response.json({ input: { sha256: sha, ref: { filename: `${sha}.png`, subfolder: "lab/inputs", type: "output" }, ...SHAPE } });
    }
    if (target === "/api/lab/runs" && init.method === "POST") return Response.json({ runs: [{ runId: RUN_ID, status: "queued", seed: 1, packageId: "x" }] }, { status: 202 });
    if (target === `/api/lab/runs/${RUN_ID}`) return Response.json({ run: { runId: RUN_ID, status: "queued", packageId: "x", seed: 1, starred: false, createdAt: "2026-11-12T12:00:00Z", startedAt: null, finishedAt: null, relation: null }, intent: null, parent: null, children: [], reproduction: null });
    throw new Error(`unexpected ${init.method ?? "GET"} ${target}`);
  };
  restoreFetch = () => { globalThis.fetch = original; };
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/video-tab", "@/components/rnd/lab/picture-well", "@/components/rnd/lab/slot-control"] });
  try {
    const { LabVideoTab } = await runtime.load("@/components/rnd/lab/video-tab");
    const draw = () => runtime.render(LabVideoTab, { mode: "i2v", offer: I2V, offers: OFFERS, masterEncode, onOpenRun() {}, onCompare() {} });
    const settle = async () => { draw(); await runtime.flushEffects(); return draw(); };
    draw();
    await runtime.flushEffects();
    for (let well = 0; well < (end ? 2 : 1); well += 1) {
      const [input] = renderedNodes(draw(), (node) => node.type === "input" && node.props.type === "file");
      await input.props.onChange({ target: { files: [new File([new Uint8Array([1, 2, 3])], "still.png", { type: "image/png" })] } });
      for (let tick = 0; tick < 8; tick += 1) await new Promise((resolve) => setImmediate(resolve));
      await settle();
    }
    const [box] = renderedNodes(draw(), (node) => node.props?.id === "lab-i2v-prompt");
    box.props.onChange({ target: { value: "She laughs, then looks back at the viewer." } });
    await settle();
    await clickRendered(renderedButton(draw(), "Render"));
    return requests.find((request) => request.url === "/api/lab/runs" && request.method === "POST").body;
  } finally {
    runtime.dispose();
  }
}

for (const masterEncode of ["codec-default", "crf12"]) {
  for (const end of [false, true]) {
    test(`the pack's House request is the page's own Render body (${masterEncode}, ${end ? "start and end" : "start only"})`, async () => {
      const page = await pageRequest({ masterEncode, end });
      const built = labHouseImageToVideoRequest({ offer: I2V, masterEncode, start: { sha256: START, ...SHAPE }, end: end ? { sha256: END, ...SHAPE } : null, prompt: "She laughs, then looks back at the viewer.", seed: page.seeds[0] });
      assert.ok("request" in built, built.refusal);
      assert.deepEqual(JSON.parse(JSON.stringify(built.request)), page, "the same package, revision, inputs, words, slot values and seed");
      assert.equal(built.request.packageId, `ltx25-i2v-${end ? "bridge" : "two-stage"}${masterEncode === "crf12" ? "-crf12" : ""}`);
    });
  }
}

test("the builder refuses another tool's offer, and a machine without the lane, in words", () => {
  const other = labHouseImageToVideoRequest({ offer: T2V, masterEncode: "crf12", start: { sha256: START, ...SHAPE }, end: null, prompt: "x", seed: 1 });
  assert.match(other.refusal, /another tool's/);
  const bare = { ...I2V, engines: I2V.engines.filter((engine) => engine.id !== "ltx-two-stage-crf12") };
  const missing = labHouseImageToVideoRequest({ offer: bare, masterEncode: "crf12", start: { sha256: START, ...SHAPE }, end: { sha256: END, ...SHAPE }, prompt: "x", seed: 1 });
  assert.match(missing.refusal, /first-and-last bridge is not offered on this machine/);
});
