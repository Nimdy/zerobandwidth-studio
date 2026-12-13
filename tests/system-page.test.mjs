/**
 * THE SYSTEM PAGE, MOUNTED (overhaul of 2026-11-16).
 *
 * The page, its tiles, its service cards and the app's one ConfirmHost execute together; GET /api/system and
 * POST /api/system/service are intercepted, and no service command, script or live endpoint is reached. What is held
 * here is behaviour a producer sees or a server receives: what the summary concludes from a snapshot, that a missing
 * reading never reads as 0, that unified memory is one pool, and that every switch sends exactly the request the page
 * always sent, with a stop or restart asked first and a cancel sending nothing.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedText, renderedNodes, renderedButton, clickRendered } from "./component-runtime.mjs";

const MODULES = ["@/app/system/page", "@/components/system/hardware-tiles", "@/components/system/service-card", "@/components/confirm"];
const response = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const flat = (node) => renderedText(node).replace(/\s+/g, " ").trim();

const service = (id, name, overrides = {}) => ({
  id, name, description: `${name} does one job (:8000). An operating note for experts.`, port: 8000, installed: true, running: true, setupHint: `./${id}/setup.sh`, ...overrides,
});
const SNAPSHOT = {
  gpu: { available: true, name: "Fixture RTX", utilGpu: 40, utilMem: 10, memUsedMB: 8192, memTotalMB: 32768, memUsedPct: 25, memoryKind: "discrete", tempC: 61, powerW: 200, powerLimitW: 575, fanPct: 30 },
  hardware: {
    cpu: { cores: 16, load1: 2, loadPct: 12, model: "Fixture CPU" },
    ram: { totalGB: 64, usedGB: 40, usedPct: 63, availableGB: 48, swapUsedGB: 0 },
    disk: { mount: "/home", totalGB: 1000, usedGB: 400, usedPct: 40 },
  },
  services: [service("brain", "Fixture Brain"), service("comfyui", "Fixture Comfy")],
  busy: null,
  workers: { gpu: { generation: 3, running: true, runningGeneration: 3, supersedes: 0, lastSupersedeAt: null, lastRetiredAt: null, authoritative: { generation: 3, updatedAt: null } } },
  plannerStartRefusal: null,
  platform: { arch: "x86_64", topology: "native-linux", memoryModel: "discrete", gpuName: "Fixture RTX", computeCapability: "12.0", sm: "sm_120", physicalCapacityBytes: 34359738368, profileId: "fixture", generationQualified: true },
};
const withServices = (...services) => ({ ...SNAPSHOT, services });

/** The page beside the app's ConfirmHost, as the root layout mounts them; polling is driven by hand. */
async function systemPage(t, initial) {
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: MODULES });
  t.after(() => runtime.dispose());
  const intervals = [];
  t.mock.method(globalThis, "setInterval", (callback) => { intervals.push(callback); return intervals.length; });
  t.mock.method(globalThis, "clearInterval", () => {});
  let answer = initial;
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url, init });
    return typeof answer === "function" ? answer(url, init) : answer.clone();
  });
  const Page = (await runtime.load("@/app/system/page")).default;
  const { ConfirmHost } = await runtime.load("@/components/confirm");
  const Shell = () => [{ type: Page, props: {}, key: "page" }, { type: ConfirmHost, props: {}, key: "confirm" }];
  const draw = () => runtime.render(Shell, {});
  draw(); await runtime.flushEffects(); draw(); await runtime.flushEffects();
  return {
    runtime, draw, calls,
    answer: (value) => { answer = value; },
    tick: async () => { await intervals.at(-1)(); await runtime.flushEffects(); },
    posts: () => calls.filter(({ init }) => init?.method === "POST"),
  };
}

const byData = (tree, name, value) => renderedNodes(tree, (node) => node.props?.[name] !== undefined && (value === undefined || node.props[name] === value));
const health = (tree) => byData(tree, "data-system-health")[0]?.props["data-system-health"];
const attention = (tree) => byData(tree, "data-attention").map((node) => node.props["data-attention"]);
const tile = (tree, name) => {
  const found = byData(tree, "data-system-tile", name);
  assert.equal(found.length, 1, `one ${name} tile`);
  return found[0];
};
const serviceButtons = (tree) => renderedNodes(tree, (node) => node.type === "button" && node.props["data-service-action"]);
/* ConfirmHost's Modal is a leaf here (components/ui/overlay is not executed); its children are the dialog's words and buttons. */
const openDialog = (tree) => {
  const found = renderedNodes(tree, (node) => node.type === "opaque-component" && /ui\/overlay:Modal$/.test(node.props.component ?? "") && node.props.open);
  assert.equal(found.length, 1, "one confirmation is open");
  return found[0];
};
const dialogButtons = (tree) => renderedNodes(tree, (node) => node.type === "button" && !node.props["data-service-action"]);

test("System's summary says whether the machine is ready, what needs attention, and when it cannot be read", async (t) => {
  const healthy = await systemPage(t, response(SNAPSHOT));
  assert.equal(health(healthy.draw()), "good");
  assert.deepEqual(attention(healthy.draw()), []);

  /* Optional services stopped or missing are counted, never alarmed. */
  healthy.answer(response(withServices(service("brain", "Fixture Brain", { running: false }), service("voice", "Fixture Voice", { installed: false, running: false }), service("comfyui", "Fixture Comfy"))));
  await healthy.tick();
  assert.equal(health(healthy.draw()), "good", "an optional service stopped or not installed is not a problem");
  assert.match(flat(byData(healthy.draw(), "data-system-health")[0]), /1 of 3 services running · 1 not installed/);

  /* What stops or slows the studio is named, one item each, and counted in the headline. */
  const degraded = {
    ...withServices(service("brain", "Fixture Brain"), service("comfyui", "Fixture Comfy", { running: false })),
    gpu: { ...SNAPSHOT.gpu, tempC: 90 },
    hardware: { ...SNAPSHOT.hardware, ram: { totalGB: 64, usedGB: 63, usedPct: 98, availableGB: 3, swapUsedGB: 6 }, disk: { mount: "/home", totalGB: 1000, usedGB: 950, usedPct: 95 } },
  };
  healthy.answer(response(degraded)); await healthy.tick();
  const tree = healthy.draw();
  assert.equal(health(tree), "attention");
  assert.deepEqual(attention(tree), ["service-comfyui-stopped", "memory-full", "memory-swap", "gpu-hot", "disk-full"]);
  assert.match(flat(byData(tree, "data-system-tile", "memory")[0]), /Swapping/, "swap beside a full pool is flagged on its tile");
  assert.match(flat(renderedNodes(tree, (node) => node.props?.id === "system-summary")[0]), /^5 /, "the headline counts the items it lists");
  assert.match(flat(byData(tree, "data-attention", "service-comfyui-stopped")[0]), /Fixture Comfy/);
  assert.match(flat(byData(tree, "data-attention", "memory-full")[0]), /95%/, "memory in use is total less available, not total less free");

  /* Swap with the pool comfortably free is old pages, not slowness: no item, and the machine reads ready (owner's DGX, 2026-11-17: 16 GB in swap, 68 GB free). */
  healthy.answer(response({ ...withServices(service("comfyui", "Fixture Comfy")), hardware: { ...SNAPSHOT.hardware, ram: { totalGB: 128, usedGB: 54, usedPct: 42, availableGB: 74, swapUsedGB: 16 } } }));
  await healthy.tick();
  assert.equal(health(healthy.draw()), "good", "swap parked while the pool is free needs no one");
  assert.deepEqual(attention(healthy.draw()), []);
  assert.doesNotMatch(flat(byData(healthy.draw(), "data-system-tile", "memory")[0]), /Swapping/, "the memory tile reads the same rule");

  /* The render engine missing is named with the command that sets it up. */
  healthy.answer(response(withServices(service("comfyui", "Fixture Comfy", { installed: false, running: false }))));
  await healthy.tick();
  assert.deepEqual(attention(healthy.draw()), ["service-comfyui-missing"]);
  assert.match(flat(byData(healthy.draw(), "data-attention")[0]), /\.\/comfyui\/setup\.sh/);
});

test("System says it cannot read the machine, and claims nothing, until a first reading arrives", async (t) => {
  const page = await systemPage(t, response({ error: "status unavailable" }, 503));
  assert.equal(health(page.draw()), "problem");
  assert.match(flat(renderedNodes(page.draw(), (node) => node.props?.role === "alert")), /503/);
  assert.equal(serviceButtons(page.draw()).length, 0);
  assert.doesNotMatch(flat(page.draw()), /healthy|not answer|not reported/, "no reading is neither health nor a GPU or value fault");

  page.answer(response(SNAPSHOT)); await page.tick();
  assert.equal(health(page.draw()), "good");
  assert.equal(renderedNodes(page.draw(), (node) => node.props?.role === "alert").length, 0);
});

test("System shows a GPU reading the route did not report as not reported, never as 0", async (t) => {
  const page = await systemPage(t, response({
    ...SNAPSHOT,
    gpu: { available: true, name: "Fixture GPU", utilGpu: null, utilMem: null, memUsedMB: null, memTotalMB: null, memUsedPct: null, tempC: null, powerW: null, powerLimitW: null, fanPct: null },
  }));
  const tree = page.draw();
  for (const name of ["gpu", "gpu-memory", "gpu-sensors"]) {
    const text = flat(tile(tree, name));
    assert.match(text, /not reported/, `${name} says what it did not get`);
    assert.doesNotMatch(text, /(^|\s)0(\.0)?\s?(%|°C|W|GB)/, `${name} prints no missing value as 0`);
    assert.equal(renderedNodes(tile(tree, name), (node) => node.props?.role === "meter").length, 0, `${name} draws no meter for a missing reading`);
  }
  assert.match(flat(byData(tree, "data-system-readings")[0]), /Fan not reported/, "the raw readings say it too");

  /* A GPU that does not answer at all is named in the summary; loading never says so. */
  page.answer(response({ ...SNAPSHOT, gpu: { available: false } })); await page.tick();
  assert.ok(attention(page.draw()).includes("gpu-silent"));
  assert.match(flat(tile(page.draw(), "gpu")), /did not answer/);
});

test("System names the CPU when the machine reports a name, and shows nothing for one that says \"unknown\"", async (t) => {
  const named = await systemPage(t, response(SNAPSHOT));
  assert.match(flat(tile(named.draw(), "cpu")), /Fixture CPU/);
  /* Node's os.cpus() reads "unknown" for the model on the DGX Spark's Arm cores (seen live on deploy 69). */
  const arm = await systemPage(t, response({ ...SNAPSHOT, hardware: { ...SNAPSHOT.hardware, cpu: { ...SNAPSHOT.hardware.cpu, model: "unknown" } } }));
  const text = flat(tile(arm.draw(), "cpu"));
  assert.doesNotMatch(text, /unknown/i);
  assert.match(text, /across 16 cores/);
});

test("System shows unified memory as one pool shared with the CPU, and a discrete card's memory as its own", async (t) => {
  const page = await systemPage(t, response({
    ...SNAPSHOT,
    gpu: { ...SNAPSHOT.gpu, name: "NVIDIA GB10", memUsedMB: 40960, memTotalMB: 122880, memUsedPct: 33, memoryKind: "unified" },
  }));
  let tree = page.draw();
  assert.equal(byData(tree, "data-system-tile", "gpu-memory").length, 0, "no separate GPU memory pool is implied");
  const memory = tile(tree, "memory");
  assert.match(flat(memory), /40\.0 of 120\.0 GB/);
  assert.match(flat(memory), /shared with the CPU/i);
  assert.equal(renderedNodes(memory, (node) => node.props?.role === "meter")[0].props["aria-valuenow"], 33, "the pool's meter is the GPU reading of the shared pool");
  assert.match(flat(tile(tree, "gpu")), /shared with the CPU/i);

  page.answer(response(SNAPSHOT)); await page.tick();
  tree = page.draw();
  assert.match(flat(tile(tree, "gpu-memory")), /8\.0 of 32\.0 GB/);
  assert.match(flat(tile(tree, "memory")), /16 of 64 GB/, "system memory in use is total less MemAvailable");
});

test("System service controls bind the displayed service and hold pending decisions", async (parent) => {
  for (const [label, action, running] of [["▶ Start", "start", false], ["↻ Restart", "restart", true], ["■ Stop", "stop", true]]) {
    await parent.test(action, async (t) => {
      const snapshot = withServices(service("brain", "Fixture Brain", { running }));
      const page = await systemPage(t, response(snapshot));
      let finish;
      page.answer((_url, init) => init?.method === "POST" ? new Promise((resolve) => { finish = resolve; }) : response(snapshot));
      await clickRendered(renderedButton(page.draw(), label));
      if (action !== "start") {
        assert.equal(page.posts().length, 0, `${action} asks before it sends`);
        await clickRendered(renderedButton(page.draw(), action === "stop" ? "Stop Fixture Brain" : "Restart Fixture Brain"));
      } else {
        assert.equal(dialogButtons(page.draw()).length, 0, "start asks nothing, as it never did");
      }
      const pending = serviceButtons(page.draw());
      assert.ok(pending.length > 0 && pending.every((node) => node.props.disabled), "all service actions wait for the pending command");
      assert.deepEqual(page.posts().map(({ url, init }) => ({ url, method: init.method, headers: init.headers, body: JSON.parse(init.body) })), [
        { url: "/api/system/service", method: "POST", headers: { "content-type": "application/json" }, body: { id: "brain", action } },
      ]);
      finish(response({ ok: false, output: "Fixture command refused" }, 500));
      await page.runtime.flushEffects();
      assert.match(flat(page.draw()), /Fixture command refused/);
      assert.equal(renderedButton(page.draw(), label).props.disabled, false);
    });
  }
});

test("System asks before a stop or restart, says what it interrupts, and a cancel posts nothing", async (t) => {
  const busy = "A Shot render is queued or rendering. One heavy job runs at a time.";
  const snapshot = { ...withServices(service("comfyui", "Fixture Comfy")), busy };
  const page = await systemPage(t, response(snapshot));
  assert.match(flat(byData(page.draw(), "data-system-busy")[0]), /A Shot render is queued/);

  await clickRendered(renderedButton(page.draw(), "■ Stop"));
  const dialog = flat(openDialog(page.draw()));
  assert.match(dialog, /Stop Fixture Comfy\?/, "the question names the service");
  assert.match(dialog, /render in progress/, "and says what stopping it interrupts");
  assert.match(dialog, /A Shot render is queued/, "and quotes the work on the GPU now");
  await clickRendered(renderedButton(page.draw(), "Cancel"));
  assert.equal(page.posts().length, 0, "a cancelled stop sends nothing");
  assert.ok(serviceButtons(page.draw()).every((node) => !node.props.disabled), "and holds nothing");

  await clickRendered(renderedButton(page.draw(), "↻ Restart"));
  await clickRendered(renderedButton(page.draw(), "Restart Fixture Comfy"));
  assert.deepEqual(page.posts().map(({ url, init }) => [url, JSON.parse(init.body)]), [["/api/system/service", { id: "comfyui", action: "restart" }]]);
});

test("System keeps a held planner's Start, shows the route's reason, and shows a missing service's setup instead of switches", async (t) => {
  const reason = "Fixture refusal: GPU work is running or queued.";
  const page = await systemPage(t, response({
    ...withServices(service("planner", "Fixture Planner", { running: false }), service("voice", "Fixture Voice", { installed: false, running: false })),
    plannerStartRefusal: reason,
  }));
  const tree = page.draw();
  const planner = byData(tree, "data-service-card", "planner")[0];
  assert.match(flat(planner), /Fixture refusal: GPU work is running or queued\./);
  const voice = byData(tree, "data-service-card", "voice")[0];
  assert.match(flat(voice), /\.\/voice\/setup\.sh/);
  assert.equal(serviceButtons(voice).length, 0, "a service that is not installed has no switches");

  page.answer((url, init) => init?.method === "POST" ? response({ ok: false, error: reason, output: reason }, 409) : response({ ...SNAPSHOT, services: [] }));
  await clickRendered(renderedButton(planner, "▶ Start"));
  assert.deepEqual(page.posts().map(({ init }) => JSON.parse(init.body)), [{ id: "planner", action: "start" }], "the server stays the authority on the refusal");
});

/*
 * A HELD PLANNER START (2026-11-24, the planner guard's active mode): GET /api/system names it with the guardian's
 * reason and the hold's end, and while its one early check is left the card offers "Check again now", which posts
 * {id: planner, action: check} and leaves the decision to the guardian. In shadow mode the field is absent and the
 * card reads as it always did.
 */
test("a held planner start shows the guardian's reason and the hold's end, and Check again now posts the check; without the field nothing changes", async (t) => {
  const hold = { reason: "Fixture: both launches failed.", until: "2026-11-24T15:00:00.000Z", earlyCheck: true };
  /* As GET /api/system answers in active mode: the refusal the script by hand reads carries the same hold. */
  const holdRefusal = `${hold.reason} Nothing was started, and the start is held until ${hold.until}: a planning pass or another Start tries again then.`;
  const page = await systemPage(t, response({ ...withServices(service("planner", "Fixture Planner", { running: false })), plannerStartHold: hold, plannerStartRefusal: holdRefusal }));
  const planner = byData(page.draw(), "data-service-card", "planner")[0];
  assert.match(flat(byData(planner, "data-planner-hold")[0]), /Fixture: both launches failed\. Held until 2026-11-24T15:00:00\.000Z\./);
  assert.equal(flat(planner).split("Fixture: both launches failed.").length - 1, 1, "the hold is said once, as the hold");
  assert.doesNotMatch(flat(planner), /Start waits for the GPU/);
  assert.deepEqual(serviceButtons(planner).map((node) => node.props["data-service-action"]), ["start", "check"]);

  page.answer((url, init) => init?.method === "POST" ? response({ ok: false, error: "Not tried early: fixture.", output: "Not tried early: fixture." }, 409) : response({ ...SNAPSHOT, services: [] }));
  await clickRendered(renderedButton(planner, "⟳ Check again now"));
  assert.deepEqual(page.posts().map(({ init }) => JSON.parse(init.body)), [{ id: "planner", action: "check" }], "the guardian decides");
  assert.equal(dialogButtons(page.draw()).length, 0, "a check asks nothing: it starts nothing the guardian does not allow");

  const ledger = "Fixture refusal: GPU work is running or queued.";
  const both = await systemPage(t, response({ ...withServices(service("planner", "Fixture Planner", { running: false })), plannerStartHold: hold, plannerStartRefusal: ledger }));
  const busyCard = byData(both.draw(), "data-service-card", "planner")[0];
  assert.match(flat(busyCard), /Start waits for the GPU.*Fixture refusal: GPU work is running or queued\./, "the ledger's refusal is said as before");
  assert.equal(byData(busyCard, "data-planner-hold").length, 0, "and no early check is offered under it");
  assert.deepEqual(serviceButtons(busyCard).map((node) => node.props["data-service-action"]), ["start"]);

  const used = await systemPage(t, response({ ...withServices(service("planner", "Fixture Planner", { running: false })), plannerStartHold: { ...hold, earlyCheck: false }, plannerStartRefusal: holdRefusal }));
  const usedCard = byData(used.draw(), "data-service-card", "planner")[0];
  assert.equal(byData(usedCard, "data-planner-hold").length, 1, "the hold is still said");
  assert.deepEqual(serviceButtons(usedCard).map((node) => node.props["data-service-action"]), ["start"], "the one early check used: no button");
  const shadow = await systemPage(t, response(withServices(service("planner", "Fixture Planner", { running: false }))));
  const card = byData(shadow.draw(), "data-service-card", "planner")[0];
  assert.equal(byData(card, "data-planner-hold").length, 0, "shadow mode: no hold shown");
  assert.deepEqual(serviceButtons(card).map((node) => node.props["data-service-action"]), ["start"]);
});

/* The overhaul of 2026-11-17: the hero names the machine and gives one answer. */
test("System names the machine and answers in one line: ready, working, or needs you", async (t) => {
  const spark = { ...SNAPSHOT, platform: { ...SNAPSHOT.platform, profileId: "dgx-spark" } };
  const page = await systemPage(t, response(spark));
  const verdict = () => flat(byData(page.draw(), "data-system-verdict-line")[0]);
  assert.match(verdict(), /^DGX Spark is ready\b/);

  /* GPU work in flight is "working", and the route's own sentence says what it is. */
  page.answer(response({ ...spark, busy: "A Shot render is queued or rendering." })); await page.tick();
  assert.match(verdict(), /^DGX Spark is working\b/);
  assert.match(flat(byData(page.draw(), "data-system-busy")[0]), /A Shot render is queued or rendering\./);

  /* A GPU reading busy with the ledger clear (seen live on the Spark, 2026-11-17) is working too, said as exactly that. */
  page.answer(response({ ...spark, gpu: { ...spark.gpu, utilGpu: 94 } })); await page.tick();
  assert.match(verdict(), /^DGX Spark is working\b/);
  assert.match(flat(byData(page.draw(), "data-system-gpu-busy")[0]), /94% busy.*something the queue does not track/);
  assert.equal(byData(page.draw(), "data-system-busy").length, 0, "no queued work is claimed");

  /* Something to act on outranks work in flight, and each item points at the service it concerns. */
  page.answer(response({ ...spark, busy: "A Shot render is queued or rendering.", services: [service("comfyui", "Fixture Comfy", { running: false })] })); await page.tick();
  assert.match(verdict(), /^DGX Spark needs you\b/);
  const item = byData(page.draw(), "data-attention", "service-comfyui-stopped")[0];
  assert.deepEqual(renderedNodes(item, (node) => node.type === "a").map((node) => node.props.href), ["#service-comfyui"]);
  assert.equal(byData(page.draw(), "id", "service-comfyui").length, 1, "the link's target is the service's row");

  /* A machine with no first-party profile is named by the GPU it reported. */
  page.answer(response(SNAPSHOT)); await page.tick();
  assert.match(verdict(), /^Fixture RTX is ready\b/);
});

test("System names a first-party machine as the header does, and a generic card by its GPU", async () => {
  const { MACHINE_PROFILE_NAMES } = await import("@/lib/system/system-health");
  const { FIRST_PARTY_PROFILE_IDS, hostLabelForProfileId } = await import("@/lib/system/hardware/profiles");
  for (const id of FIRST_PARTY_PROFILE_IDS) {
    if (id === "generic-nvidia") assert.equal(MACHINE_PROFILE_NAMES[id], undefined, "a generic card is named by its GPU, not as \"NVIDIA\"");
    else assert.equal(MACHINE_PROFILE_NAMES[id], hostLabelForProfileId(id), id);
  }
});

test("System's stack holds the studio app and the GPU worker beside the services, with no switches", async (t) => {
  const page = await systemPage(t, response({ ...SNAPSHOT, workers: { gpu: { ...SNAPSHOT.workers.gpu, running: false } } }));
  const tree = page.draw();
  const studio = byData(tree, "data-system-builtin", "studio")[0];
  const worker = byData(tree, "data-system-builtin", "worker")[0];
  assert.match(flat(studio), /cannot stop or restart itself from here/);
  assert.match(flat(worker), /not running/);
  assert.match(flat(worker), /idle or its work has stalled/, "a loop that is not running is never said to be an empty queue");
  for (const row of [studio, worker]) assert.equal(renderedNodes(row, (node) => node.type === "button").length, 0);
  assert.equal(serviceButtons(tree).length, 4, "each running service keeps its Restart and Stop");
});

test("an on-demand service at rest says so: the planner brain reads Resting and why, another stopped service still reads Stopped", async (t) => {
  const page = await systemPage(t, response(withServices(
    service("planner", "Fixture Planner", { running: false }),
    service("brain", "Fixture Brain", { running: false }),
  )));
  const tree = page.draw();
  const card = (id) => byData(tree, "data-service-card", id)[0];
  assert.match(flat(card("planner")), /Resting/);
  assert.doesNotMatch(flat(card("planner")), /Stopped/);
  assert.match(flat(card("planner")), /starts by itself for the next planning pass/i);
  assert.match(flat(card("brain")), /Stopped/);
  assert.equal(byData(card("brain"), "data-service-on-demand").length, 0, "only an on-demand service explains its rest");
});

/*
 * THE SPARK'S COMFYUI CARD READS THE GUARDIAN (2026-11-23): GET /api/system's `comfy` block becomes one condition, its
 * word, its switches and the guardian's refusal of them. Without the block (every fixture above) the card is as it was.
 * Break-tested 2026-11-23 on the Spark: a card that ignores the condition's switches fails the first two tests below;
 * calling one missed reading a hang fails the first.
 */
const SPARK_NOW = new Date().toISOString();
const sparkAgo = (seconds) => new Date(Date.parse(SPARK_NOW) - seconds * 1000).toISOString();
const COMFY = {
  answering: true,
  policy: { id: "studio", argv: "--gpu-only", detail: null },
  unit: { ok: true, activeState: "active", subState: "running", result: "success", nRestarts: 0, mainPid: 4242, mainStartedAt: sparkAgo(86_400), inactiveSince: null, output: "LoadState=loaded" },
  unitPolicy: "studio",
  setBy: "hand",
  inFlight: null,
  hold: null,
  last: null,
  codingMode: false,
  refusals: { start: "ComfyUI is already running under studio", stop: null, restart: null },
  observedAt: SPARK_NOW,
};
const sparkComfy = (comfy, running = comfy.answering) => ({
  ...SNAPSHOT,
  services: [service("comfyui", "Fixture Comfy", { running })],
  platform: { ...SNAPSHOT.platform, profileId: "dgx-spark" },
  comfy,
});
const HUNG = { ...COMFY, answering: false, policy: { id: "unknown", argv: null, detail: "no answer" }, refusals: { start: null, stop: "ComfyUI is not answering, so nothing can show that it is idle; recover it instead", restart: null } };

test("the Spark's ComfyUI that runs and does not answer is checked once, then offered Recover, which asks first and sends the guardian's start", async (t) => {
  const page = await systemPage(t, response(sparkComfy(HUNG)));
  const card = () => byData(page.draw(), "data-service-card", "comfyui")[0];
  assert.equal(byData(card(), "data-service-state")[0].props["data-service-state"], "checking", "one missed reading is not a hang");
  assert.equal(serviceButtons(card()).length, 0, "nothing to press while the page reads it again");
  assert.doesNotMatch(flat(card()), /Stopped/, "never Stopped over an active unit");

  await page.tick();
  assert.equal(byData(card(), "data-service-state")[0].props["data-service-state"], "not-answering");
  assert.match(flat(card()), /has not answered 2 readings in a row/);
  assert.deepEqual(serviceButtons(card()).map((node) => node.props["data-service-action"]), ["recover"]);
  assert.ok(attention(page.draw()).includes("service-comfyui-not-answering"), "and the summary names it");

  let posted = null;
  page.answer((url, init) => {
    if (init?.method === "POST") {
      posted = JSON.parse(init.body);
      return response({ ok: true, output: "ComfyUI was not answering; the guardian restarted its unit under studio, and it answered in 41 s." });
    }
    return response(sparkComfy(COMFY));
  });
  await clickRendered(renderedButton(card(), "⟲ Recover"));
  assert.equal(posted, null, "Recover asks first: it ends whatever ComfyUI was doing");
  const dialog = flat(openDialog(page.draw()));
  assert.match(dialog, /Recover Fixture Comfy\?/);
  assert.match(dialog, /The guardian restarts the unit under the memory mode it holds, so whatever ComfyUI was doing is lost/);
  await clickRendered(renderedButton(page.draw(), "Recover Fixture Comfy"));
  await page.runtime.flushEffects();
  assert.deepEqual(posted, { id: "comfyui", action: "start" }, "the route's start is what recovers a hung unit");
  assert.match(flat(card()), /the guardian restarted its unit under studio/);
});

test("the Spark's ComfyUI card: Restart and Stop with the guardian's refusal while work is on the GPU, Start for one that is stopped, nothing to press while the guardian restarts it", async (t) => {
  const busy = { ...COMFY, refusals: { start: "x", stop: "GPU work is on the ledger: lab-effect r1", restart: "GPU work is on the ledger: lab-effect r1" } };
  const page = await systemPage(t, response(sparkComfy(busy)));
  const card = () => byData(page.draw(), "data-service-card", "comfyui")[0];
  assert.deepEqual(serviceButtons(card()).map((node) => node.props["data-service-action"]), ["restart", "stop"]);
  assert.match(flat(card()), /GPU work is on the ledger: lab-effect r1/, "the refusal is said before the switch is pressed");

  page.answer(response(sparkComfy({ ...HUNG, unit: { ...HUNG.unit, activeState: "inactive", subState: "dead", mainPid: null, inactiveSince: sparkAgo(60) }, last: { id: "s", from: "studio", to: "stopped", reason: "system-page-stop", phase: "verified", issuedAt: sparkAgo(70), closedAt: sparkAgo(60), detail: null } })));
  await page.tick();
  assert.equal(byData(card(), "data-service-state")[0].props["data-service-state"], "stopped");
  assert.match(flat(card()), /Stopped from the System page at /);
  assert.deepEqual(serviceButtons(card()).map((node) => node.props["data-service-action"]), ["start"]);

  page.answer(response(sparkComfy({ ...HUNG, inFlight: { id: "s2", from: "studio", to: "d0", reason: "bf16-ltx", phase: "issued", issuedAt: sparkAgo(20), closedAt: null, detail: null } })));
  await page.tick();
  assert.equal(byData(card(), "data-service-state")[0].props["data-service-state"], "restarting");
  assert.equal(serviceButtons(card()).length, 0, "a restart in flight is not pressed again");
  assert.match(flat(byData(page.draw(), "data-system-comfy-now")[0]), /ComfyUI · Restarting….*from studio to d0, for a BF16 Run/);
  assert.match(flat(byData(page.draw(), "data-system-verdict-line")[0]), /^DGX Spark is working\b/, "work in hand, not ready and not needing anyone");
  assert.match(flat(page.draw()), /ComfyUI's go through the guardian/, "the page says whose switches these are");
});

test("the Spark's Stop asks in the guardian's words and sends the stop; a machine without the comfy block keeps the script's words", async (t) => {
  const page = await systemPage(t, response(sparkComfy(COMFY)));
  await clickRendered(renderedButton(page.draw(), "■ Stop"));
  const dialog = flat(openDialog(page.draw()));
  assert.match(dialog, /The guardian stops ComfyUI's unit once nothing is rendering or queued/);
  assert.doesNotMatch(dialog, /command line|ends any render in progress/);
  await clickRendered(renderedButton(page.draw(), "Stop Fixture Comfy"));
  assert.deepEqual(page.posts().map(({ init }) => JSON.parse(init.body)), [{ id: "comfyui", action: "stop" }]);

  const elsewhere = await systemPage(t, response(withServices(service("comfyui", "Fixture Comfy"))));
  assert.match(flat(elsewhere.draw()), /the same scripts as the command line/);
  assert.equal(byData(elsewhere.draw(), "data-comfy-condition").length, 0, "no condition without the Spark's block");
});
