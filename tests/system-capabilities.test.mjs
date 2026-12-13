import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedText } from "./component-runtime.mjs";

test("System opens the shared capability reader explicitly and keeps service mutations out of its controls", async () => {
  const requests = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    requests.push({ url: String(url), method: init.method ?? "GET" });
    assert.equal(String(url), "/api/lab/engines");
    assert.equal(init.method ?? "GET", "GET");
    return new Response("unavailable", { status: 503 });
  };
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/system-capabilities", "@/components/rnd/lab/engines-tab"] });
  try {
    const { SystemCapabilities } = await runtime.load("@/components/system-capabilities");
    const draw = () => runtime.render(SystemCapabilities, {});
    draw(); await runtime.flushEffects();
    assert.equal(requests.length, 0, "opening System alone does not probe all workflow dependencies");
    const open = renderedButton(draw(), "Read workflow capabilities");
    assert.equal(open.props["aria-expanded"], false);
    await clickRendered(open); draw(); await runtime.flushEffects();
    assert.equal(requests.length, 1);
    assert.match(renderedText(draw()), /answered 503/);
    assert.equal(renderedButton(draw(), "Hide workflow capabilities").props["aria-expanded"], true);
    await clickRendered(renderedButton(draw(), "Read again"));
    assert.equal(requests.length, 2);
    await clickRendered(renderedButton(draw(), "Hide workflow capabilities"));
    draw(); await runtime.flushEffects();
    assert.equal(requests.length, 2, "closing the report performs no service action");
    await clickRendered(renderedButton(draw(), "Read workflow capabilities"));
    draw(); await runtime.flushEffects();
    assert.equal(requests.length, 3, "reopening reads the current report");
  } finally { globalThis.fetch = original; runtime.dispose(); }
});
