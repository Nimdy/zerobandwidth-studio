import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { attachHostIdentity } from "@/lib/system/cockpit-health";
import { runtimePolicyForProfileId } from "@/lib/system/hardware/profiles";

test("health identity names the 5090 even when Comfy is the same loopback URL", () => {
  const health = attachHostIdentity(
    { online: true, url: "http://127.0.0.1:8188" },
    runtimePolicyForProfileId("rtx5090"),
    "env",
  );
  assert.equal(health.online, true);
  assert.equal(health.url, "http://127.0.0.1:8188");
  assert.equal(health.profileId, "rtx5090");
  assert.equal(health.hostLabel, "RTX 5090");
  assert.equal(health.generationQualified, true);
  assert.equal(health.policySource, "env");
});

test("health identity names DGX Spark on the same loopback URL", () => {
  const health = attachHostIdentity(
    { online: false, url: "http://127.0.0.1:8188", detail: "HTTP 502" },
    runtimePolicyForProfileId("dgx-spark"),
    "env",
  );
  assert.equal(health.online, false);
  assert.equal(health.profileId, "dgx-spark");
  assert.equal(health.hostLabel, "DGX Spark");
  assert.equal(health.generationQualified, true);
});

test("the header pill reads hostLabel from /api/health and keeps the loopback URL secondary", () => {
  const header = readFileSync("components/connection-status.tsx", "utf8");
  const route = readFileSync("app/api/health/route.ts", "utf8");
  assert.match(header, /\/api\/health/);
  assert.match(header, /hostLabel/);
  /* The loopback URL is secondary: hidden until the header is wide enough to carry it (2026-11-16, the header overhaul). */
  assert.match(header, /studio-connection-endpoint hidden text-muted min-\[1920px\]:inline/);
  assert.match(route, /cockpitHealth/);
});

test(".env.example documents the per-machine hardware pin", () => {
  const example = readFileSync(".env.example", "utf8");
  assert.match(example, /COCKPIT_HARDWARE_PROFILE=rtx5090/);
  assert.match(example, /dgx-spark/);
});
