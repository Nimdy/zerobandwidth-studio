import { test } from "node:test";
import assert from "node:assert/strict";

const { generationReceiptArtifactMedia } = await import(
  "@/lib/receipts/media"
);

function binding({
  mediaKind = "video",
  state = "present",
  identity = {
    artifactId: `sha256:${"a".repeat(64)}`,
    sha256: "a".repeat(64),
    byteLength: 704_703,
    mediaKind,
    locator: {
      filename: "receipt canary.mp4",
      subfolder: "video/ltx canary",
      type: "output",
    },
  },
} = {}) {
  return {
    direction: "output",
    bindingId: "output:generated-video:0",
    contractVersion: 2,
    role: "generated-video",
    ordinal: 0,
    mediaKind,
    state,
    identity,
    producer: {
      state: "present",
      runId: "receipt-media-run",
      bindingId: "output:generated-video:0",
    },
    derivedFrom: {
      state: "not-applicable",
      reason: "No declared input artifact.",
    },
    latestEvent: {},
  };
}

test("receipt artifact media builds a same-origin, encoded video URL", () => {
  const media = generationReceiptArtifactMedia(binding());
  assert.deepEqual(media, {
    kind: "video",
    mediaKind: "video",
    filename: "receipt canary.mp4",
    src: "/api/comfy/view?filename=receipt+canary.mp4&subfolder=video%2Fltx+canary&type=output",
  });
});

test("receipt artifact media distinguishes image, audio, and unknown files", () => {
  for (const [mediaKind, kind, filename] of [
    ["image", "image", "frame.png"],
    ["audio", "audio", "mix.wav"],
    ["application/octet-stream", "file", "evidence.bin"],
  ]) {
    const media = generationReceiptArtifactMedia(
      binding({
        mediaKind,
        identity: {
          artifactId: `sha256:${"b".repeat(64)}`,
          sha256: "b".repeat(64),
          byteLength: 123,
          mediaKind,
          locator: { filename, subfolder: "receipts", type: "input" },
        },
      }),
    );
    assert.equal(media.kind, kind);
    assert.equal(media.filename, filename);
    assert.match(media.src, /type=input$/);
  }
});

test("receipt artifact media fails closed for unavailable or unsafe locators", () => {
  assert.equal(
    generationReceiptArtifactMedia(binding({ state: "failed", identity: null })),
    null,
  );
  assert.equal(
    generationReceiptArtifactMedia(binding({ identity: null })),
    null,
  );
  for (const locator of [
    { filename: "", subfolder: "", type: "output" },
    { filename: "clip.mp4", subfolder: "", type: "temp" },
    { filename: "clip.mp4", subfolder: 42, type: "output" },
    { filename: "../clip.mp4", subfolder: "", type: "output" },
    { filename: "clip.mp4", subfolder: "../../outside", type: "output" },
    { filename: "clip.mp4", subfolder: "/absolute", type: "output" },
  ]) {
    assert.equal(
      generationReceiptArtifactMedia(
        binding({
          identity: {
            artifactId: `sha256:${"c".repeat(64)}`,
            sha256: "c".repeat(64),
            byteLength: 123,
            mediaKind: "video",
            locator,
          },
        }),
      ),
      null,
    );
  }
});
