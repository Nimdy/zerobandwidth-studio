import { test } from "node:test";
import assert from "node:assert/strict";

import {
  adoptLocationEstablishingRender,
  claimLocationEstablishingRender,
  createLocation,
  failLocationEstablishingRender,
  getLocation,
  locationEstablishingSourceSha256,
  locationEstablishingSourceSnapshot,
  updateLocation,
} from "@/lib/projects/location-store";

const priorImage = {
  filename: "prior.png",
  subfolder: "location-library/prior",
  type: "output",
};

test("location establishing source is frozen, stable, and excludes mutable render state", async () => {
  const location = await createLocation({
    name: "Neon motel",
    description: "A rain-soaked roadside motel after midnight.",
    config: { place: "1950s motor court", palette: "cyan and magenta" },
  });
  const snapshot = locationEstablishingSourceSnapshot({
    ...location,
    promptId: "ignored-run",
    image: priorImage,
  });

  assert.deepEqual(snapshot, {
    id: location.id,
    name: "Neon motel",
    description: "A rain-soaked roadside motel after midnight.",
    config: { place: "1950s motor court", palette: "cyan and magenta" },
  });
  assert.ok(Object.isFrozen(snapshot));
  assert.equal(
    locationEstablishingSourceSha256(snapshot),
    locationEstablishingSourceSha256({
      ...snapshot,
      config: { palette: "cyan and magenta", place: "1950s motor court" },
    }),
    "config object key order is not source identity",
  );
});

test("claim and adoption preserve the previous image until verified output wins", async () => {
  const location = await createLocation({
    name: "Empty soundstage",
    description: "A huge black soundstage with a single practical light.",
  });
  await updateLocation(location.id, { image: priorImage });
  const sourceSha256 = locationEstablishingSourceSha256(
    locationEstablishingSourceSnapshot(await getLocation(location.id)),
  );

  const claim = await claimLocationEstablishingRender(
    location.id,
    "run-location-a",
    sourceSha256,
  );
  assert.equal(claim.outcome, "claimed");
  assert.equal(claim.location.promptId, "run-location-a");
  assert.equal(claim.location.lastRenderRunId, "run-location-a");
  assert.equal(claim.location.renderError, null);
  assert.deepEqual(claim.location.image, priorImage);
  assert.equal(claim.location.imageRunId, null);

  const replay = await claimLocationEstablishingRender(
    location.id,
    "run-location-a",
    sourceSha256,
  );
  assert.equal(replay.outcome, "already-owned");

  const output = {
    filename: "establishing_00001_.png",
    subfolder: `location-library/${location.id}/establishing`,
    type: "output",
  };
  const adoption = await adoptLocationEstablishingRender(
    location.id,
    "run-location-a",
    sourceSha256,
    output,
  );
  assert.equal(adoption.outcome, "adopted");
  assert.equal(adoption.location.promptId, null);
  assert.equal(adoption.location.imageRunId, "run-location-a");
  assert.deepEqual(adoption.location.image, output);

  const adoptedReplay = await adoptLocationEstablishingRender(
    location.id,
    "run-location-a",
    sourceSha256,
    output,
  );
  assert.equal(adoptedReplay.outcome, "already-adopted");
});

test("source divergence and stale writers cannot adopt or clear another location Run", async () => {
  const location = await createLocation({
    name: "Glass atrium",
    description: "A vast glass atrium with pale stone floors.",
  });
  const originalSha256 = locationEstablishingSourceSha256(
    locationEstablishingSourceSnapshot(location),
  );
  await updateLocation(location.id, { description: "A vast glass atrium filled with fog." });

  const staleClaim = await claimLocationEstablishingRender(
    location.id,
    "run-stale",
    originalSha256,
  );
  assert.equal(staleClaim.outcome, "diverged");
  assert.equal(staleClaim.location.promptId, null);

  const current = await getLocation(location.id);
  const currentSha256 = locationEstablishingSourceSha256(
    locationEstablishingSourceSnapshot(current),
  );
  assert.equal(
    (await claimLocationEstablishingRender(location.id, "run-current", currentSha256)).outcome,
    "claimed",
  );

  const staleFailure = await failLocationEstablishingRender(
    location.id,
    "run-stale",
    "Late stale failure.",
  );
  assert.equal(staleFailure.outcome, "stale");
  assert.equal(staleFailure.location.promptId, "run-current");

  await updateLocation(location.id, { name: "Glass atrium revised" });
  const divergedAdoption = await adoptLocationEstablishingRender(
    location.id,
    "run-current",
    currentSha256,
    {
      filename: "stale.png",
      subfolder: "location-library/stale",
      type: "output",
    },
  );
  assert.equal(divergedAdoption.outcome, "diverged");
  assert.equal(divergedAdoption.location.promptId, "run-current");
});

test("failure releases only its exact owner and preserves the last good location image", async () => {
  const location = await createLocation({
    name: "Desert radio tower",
    description: "An isolated radio tower in an empty desert basin.",
  });
  await updateLocation(location.id, {
    image: priorImage,
    imageRunId: "run-known-good",
  });
  const sourceSha256 = locationEstablishingSourceSha256(
    locationEstablishingSourceSnapshot(await getLocation(location.id)),
  );
  await claimLocationEstablishingRender(location.id, "run-failing", sourceSha256);

  const failed = await failLocationEstablishingRender(
    location.id,
    "run-failing",
    "Sampler failed.",
  );
  assert.equal(failed.outcome, "failed");
  assert.equal(failed.location.promptId, null);
  assert.equal(failed.location.lastRenderRunId, "run-failing");
  assert.equal(failed.location.renderError, "Sampler failed.");
  assert.deepEqual(failed.location.image, priorImage);
  assert.equal(failed.location.imageRunId, "run-known-good");

  const replay = await failLocationEstablishingRender(
    location.id,
    "run-failing",
    "Sampler failed.",
  );
  assert.equal(replay.outcome, "already-failed");
});

test("concurrent location claims admit exactly one establishing owner", async () => {
  const location = await createLocation({
    name: "Concrete tunnel",
    description: "A long empty brutalist tunnel lit by sodium lamps.",
  });
  const sourceSha256 = locationEstablishingSourceSha256(
    locationEstablishingSourceSnapshot(location),
  );
  const claims = await Promise.all([
    claimLocationEstablishingRender(location.id, "run-left", sourceSha256),
    claimLocationEstablishingRender(location.id, "run-right", sourceSha256),
  ]);
  assert.deepEqual(
    claims.map((claim) => claim.outcome).sort(),
    ["busy", "claimed"],
  );
  const observed = await getLocation(location.id);
  const winner = claims.find((claim) => claim.outcome === "claimed");
  assert.equal(observed.promptId, winner.location.promptId);
  assert.equal(observed.lastRenderRunId, winner.location.promptId);
});
