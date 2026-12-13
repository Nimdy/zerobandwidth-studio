import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  claimLocationCastLibraryRepublish,
  locationCastLibraryIdentity,
  locationRenderEvidence,
  locationWorkflowPackageRunInFlight,
} from "@/lib/projects/location-render-evidence";
import { pollLocation, renderLocation } from "@/lib/api-client";

const LOCATION = {
  id: "location-1",
  name: "Empty soundstage",
  description: "A huge black soundstage with one practical light.",
  image: null,
  promptId: "run-1",
  lastRenderRunId: "run-1",
  imageRunId: null,
  renderError: null,
  createdAt: "2026-07-13T12:00:00.000Z",
  updatedAt: "2026-07-13T12:00:00.000Z",
};

const RUN = {
  id: "run-1",
  status: "queued",
  promptId: "run-1",
  packageId: "z-image-turbo",
  revisionId: "sha256:exact",
  recipeId: "location-establishing",
  recipeVersion: "1",
  bindings: [{ slotId: "prompt", value: LOCATION.description }],
  error: null,
  createdAt: "2026-07-13T12:00:00.000Z",
  updatedAt: "2026-07-13T12:00:00.000Z",
  startedAt: null,
  finishedAt: null,
  receiptPath: "/runs/run-1",
};

test("location image provenance stays distinct from the most recent Run", () => {
  const generated = locationRenderEvidence(
    {
      ...LOCATION,
      image: {
        filename: "establishing.png",
        subfolder: "location-library/location-1/establishing",
        type: "output",
      },
      promptId: null,
      imageRunId: "run-that-made-current-image",
      lastRenderRunId: "run-latest-attempt",
    },
    { id: "run-latest-attempt", receiptPath: "/runs/run-latest-attempt" },
  );

  assert.deepEqual(generated, {
    provenance: "generated",
    provenanceLabel: "Generated establishing image",
    imageRunId: "run-that-made-current-image",
    lastRunId: "run-latest-attempt",
    receiptPath: "/runs/run-latest-attempt",
  });

  const uploaded = locationRenderEvidence(
    {
      ...LOCATION,
      image: {
        filename: "upload.png",
        subfolder: "location-library/location-1",
        type: "output",
      },
      promptId: null,
      imageRunId: null,
      lastRenderRunId: null,
    },
    RUN,
  );

  assert.deepEqual(uploaded, {
    provenance: "uploaded-or-legacy",
    provenanceLabel: "Uploaded / legacy establishing image",
    imageRunId: null,
    lastRunId: null,
    receiptPath: null,
  });
});

test("Location polling survives the exact adoption-to-terminal cleanup window", () => {
  const adopted = {
    ...LOCATION,
    image: {
      filename: "establishing.png",
      subfolder: "location-library/location-1/establishing",
      type: "output",
    },
    promptId: null,
    imageRunId: RUN.id,
    lastRenderRunId: RUN.id,
  };
  assert.equal(
    locationWorkflowPackageRunInFlight(adopted, { ...RUN, status: "running" }),
    true,
  );
  assert.equal(
    locationWorkflowPackageRunInFlight(adopted, { ...RUN, status: "succeeded" }),
    false,
  );
  assert.equal(
    locationWorkflowPackageRunInFlight(
      { ...LOCATION, promptId: "legacy-prompt", lastRenderRunId: null },
      null,
    ),
    false,
  );
});

test("renderLocation submits only the four visible establishing settings and preserves the Run projection", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    assert.equal(input, "/api/locations/location-1/render");
    assert.equal(init?.method, "POST");
    assert.deepEqual(init?.headers, { "Content-Type": "application/json" });
    assert.deepEqual(JSON.parse(String(init?.body)), {
      prompt: "Exact visible prompt, including deliberate whitespace. ",
      seed: 4242,
      width: 1024,
      height: 576,
    });
    return Response.json(
      {
        phase: "queued",
        location: LOCATION,
        run: RUN,
        runId: RUN.id,
        error: null,
      },
      { status: 202 },
    );
  };

  try {
    const projection = await renderLocation(LOCATION.id, {
      prompt: "Exact visible prompt, including deliberate whitespace. ",
      seed: 4242,
      width: 1024,
      height: 576,
    });
    assert.equal(projection.runId, RUN.id);
    assert.equal(projection.run?.receiptPath, RUN.receiptPath);
    assert.deepEqual(projection.run?.bindings, RUN.bindings);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("pollLocation is a pure no-store GET that preserves the latest receipt projection", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    assert.equal(input, "/api/locations/location-1/render");
    assert.deepEqual(init, { cache: "no-store" });
    return Response.json({
      phase: "rendering",
      location: LOCATION,
      run: { ...RUN, status: "running" },
      runId: RUN.id,
      error: null,
    });
  };

  try {
    const projection = await pollLocation(LOCATION.id);
    assert.equal(projection.run?.id, RUN.id);
    assert.equal(projection.run?.status, "running");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("creating a Location only creates the reusable record", () => {
  const source = readFileSync(
    new URL("../components/location-library.tsx", import.meta.url),
    "utf8",
  );
  const createHandler = source.slice(
    source.indexOf("async function handleCreate"),
    source.indexOf("return (", source.indexOf("async function handleCreate")),
  );

  assert.match(createHandler, /await newLocation\(/);
  assert.doesNotMatch(createHandler, /renderLocationViews|renderLocation\(/);
  assert.match(source, /Create location/);
  assert.doesNotMatch(source, /Create & scout 4 angles/);
});

test("Location Studio exposes the exact establishing Recipe settings and receipt evidence", () => {
  const source = readFileSync(
    new URL("../components/location-library.tsx", import.meta.url),
    "utf8",
  );

  assert.match(source, /compileLocationEstablishingPrompt/);
  assert.match(source, /LOCATION_ESTABLISHING_PROMPT_POLICY\.id/);
  assert.match(source, /LOCATION_ESTABLISHING_RECIPE_ID/);
  assert.match(source, /LOCATION_ESTABLISHING_RECIPE_VERSION/);
  assert.match(source, /Exact final prompt/);
  assert.match(source, /Seed/);
  assert.match(source, /Width/);
  assert.match(source, /Height/);
  assert.match(source, /renderLocation\(location\.id, \{/);
  assert.match(source, /locationWorkflowPackageRunInFlight/);
  assert.match(source, /runsByLocationId\[location\.id\]/);
  assert.match(source, /LOCATION_ESTABLISHING_MAX_DESCRIPTION_LENGTH/);
  assert.match(source, /maxLength=\{LOCATION_ESTABLISHING_MAX_DESCRIPTION_LENGTH\}/);
  assert.match(source, /!name\.trim\(\)/);
  assert.match(source, /prompt,/);
  assert.match(source, /seed,/);
  assert.match(source, /width,/);
  assert.match(source, /height,/);
  assert.match(source, /locationRenderEvidence/);
  assert.match(source, /evidence\.provenanceLabel/);
  assert.match(source, /evidence\.imageRunId/);
  assert.match(source, /evidence\.lastRunId/);
  assert.match(source, /href=\{evidence\.receiptPath\}/);
  assert.match(source, /Open receipt/);
});

/*
 * The legacy four-view coverage review was replaced on 2026-11-17 by the location's angles (Side, Closer, Reverse),
 * which read a view stored before angles existed in its slot exactly as before
 * (tests/location-angles-ui.test.mjs, "a picture stored in a slot before angles existed reads as before").
 */
test("legacy lighting stays visible but cannot queue work or hide the primary image", () => {
  const source = readFileSync(
    new URL("../components/location-library.tsx", import.meta.url),
    "utf8",
  );

  assert.match(source, /Legacy lighting looks · review only/);
  assert.match(source, /location\.image \? \(/);
  assert.match(source, /LegacyLooksReview/);
  assert.doesNotMatch(source, /renderLocationViews|renderLocationLook|pollLocationViews|pollLocationLook/);
  assert.doesNotMatch(source, /Scout 4 angles|Rescout all|Custom light|The place stays; only the light changes/);
});

test("the latest Location Run exposes every exact declared binding as historical evidence", () => {
  const source = readFileSync(
    new URL("../components/location-library.tsx", import.meta.url),
    "utf8",
  );

  assert.match(source, /Last Run declared settings/);
  assert.match(source, /exactRun\.bindings\.map/);
  assert.match(source, /binding\.slotId/);
  assert.match(source, /formatBindingValue\(binding\.value\)/);
  assert.match(source, /whitespace-pre-wrap/);
});

test("Location record APIs reject invalid source text instead of silently slicing it", () => {
  const createRoute = readFileSync(
    new URL("../app/api/locations/route.ts", import.meta.url),
    "utf8",
  );
  const editRoute = readFileSync(
    new URL("../app/api/locations/[id]/route.ts", import.meta.url),
    "utf8",
  );
  const inputBoundary = readFileSync(
    new URL("../lib/projects/location-input.ts", import.meta.url),
    "utf8",
  );

  assert.match(createRoute, /parseLocationCreateInput/);
  assert.match(editRoute, /parseLocationPatchInput/);
  assert.match(inputBoundary, /LOCATION_ESTABLISHING_MAX_DESCRIPTION_LENGTH/);
  assert.match(inputBoundary, /validatePromptText/);
  assert.doesNotMatch(editRoute, /\.slice\(0,\s*80\)|\.slice\(0,\s*2000\)/);
  assert.doesNotMatch(editRoute, /description\.trim\(\)/);
});

const ADOPTED_IMAGE = {
  filename: "establishing.png",
  subfolder: "location-library/location-1/establishing",
  type: "output",
};

test("an adopted establishing image republishes the cast libraries exactly once", () => {
  // Seeded at mount from the server-rendered record, the way the Studio does.
  const pending = { ...LOCATION, image: null, promptId: "run-1", lastRenderRunId: "run-1" };
  const published = new Map([[pending.id, locationCastLibraryIdentity(pending)]]);

  // Ticks before adoption re-deliver the same record and owe nothing.
  assert.equal(claimLocationCastLibraryRepublish(published, pending), false);
  assert.equal(claimLocationCastLibraryRepublish(published, { ...pending }), false);

  const adopted = { ...pending, image: ADOPTED_IMAGE, promptId: null, imageRunId: "run-1" };

  assert.equal(claimLocationCastLibraryRepublish(published, adopted), true);
  // The poll delivers the SAME settled record twice per tick (the projection
  // upsert plus the poller's onUpdate) and keeps ticking after that. One
  // adoption must still cost exactly one refetch.
  assert.equal(claimLocationCastLibraryRepublish(published, adopted), false);
  assert.equal(claimLocationCastLibraryRepublish(published, { ...adopted }), false);
});

test("a re-render, an upload, and a rename each claim their own republish", () => {
  const adopted = { ...LOCATION, image: ADOPTED_IMAGE, promptId: null, imageRunId: "run-1" };
  const published = new Map([[adopted.id, locationCastLibraryIdentity(adopted)]]);

  // A second Run adopting a different file under a different Run id.
  const rerendered = {
    ...adopted,
    image: { ...ADOPTED_IMAGE, filename: "establishing_00002_.png" },
    imageRunId: "run-2",
    lastRenderRunId: "run-2",
  };
  assert.equal(claimLocationCastLibraryRepublish(published, rerendered), true);
  assert.equal(claimLocationCastLibraryRepublish(published, rerendered), false);

  // An upload replaces the image and drops the Run provenance.
  const uploaded = {
    ...rerendered,
    image: { filename: "upload.png", subfolder: "location-library/location-1", type: "input" },
    imageRunId: null,
  };
  assert.equal(claimLocationCastLibraryRepublish(published, uploaded), true);
  assert.equal(claimLocationCastLibraryRepublish(published, uploaded), false);

  // The name is what a cast picker labels the entry with.
  assert.equal(
    claimLocationCastLibraryRepublish(published, { ...uploaded, name: "Renamed soundstage" }),
    true,
  );
  // The description is not drawn by the picker and must not force a refetch.
  assert.equal(
    claimLocationCastLibraryRepublish(published, { ...uploaded, name: "Renamed soundstage", description: "reworded" }),
    false,
  );
});

test("one Location's adoption never satisfies another Location's claim", () => {
  const published = new Map();
  const first = { ...LOCATION, id: "location-1", image: null, imageRunId: null };
  const second = { ...LOCATION, id: "location-2", image: null, imageRunId: null };

  assert.equal(claimLocationCastLibraryRepublish(published, first), true);
  assert.equal(claimLocationCastLibraryRepublish(published, second), true);
  assert.equal(claimLocationCastLibraryRepublish(published, first), false);
  assert.equal(claimLocationCastLibraryRepublish(published, second), false);
  assert.equal(published.size, 2);
});

test("every post-mount Location change funnels through the republishing upsert", () => {
  const source = readFileSync(
    new URL("../components/location-library.tsx", import.meta.url),
    "utf8",
  );
  const upsert = source.slice(
    source.indexOf("const upsert = ("),
    source.indexOf("const rememberProjection"),
  );

  // The claim guards the invalidate, so a poll tick that adopted nothing costs
  // no refetch.
  assert.match(
    upsert,
    /claimLocationCastLibraryRepublish\(publishedToCastLibraries\.current, location\)/,
  );
  assert.match(upsert, /invalidateCastLibraries\(\)/);

  // …and every writer really does reach it: the establishing-Run projection,
  // the poller, upload, and the record editor.
  assert.match(source, /if \(projection\.location\) upsert\(projection\.location\)/);
  assert.match(source, /onUpdate: upsert/);
  assert.match(source, /onChange=\{upsert\}/);
  assert.match(source, /publishedToCastLibraries = useRef\(new Map\(/);
});
