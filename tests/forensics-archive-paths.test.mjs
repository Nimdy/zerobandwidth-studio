import { test } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { forensicsArchivePath, zerobandwidthDataPath } from "@/lib/forensics/archive-paths";
import { SYN1_ARCHIVE, SYN1B_ARCHIVE } from "@/lib/forensics/camera-recovery-server";
import { LEGO_BROWSER_ASSET_ROOT } from "@/lib/forensics/research-browser-asset";
import { LEGO_RESEARCH_ARCHIVE } from "@/lib/forensics/research-scene";
import syn1Binding from "../lib/forensics/research-scenes/lego-30k-syn1.json" with { type: "json" };
import syn1bBinding from "../lib/forensics/research-scenes/lego-30k-syn1b.json" with { type: "json" };

// The research readers used to hard-code one login's home folder. They now
// resolve the same folder under whichever home runs the app, so on the Spark
// the path is unchanged and on any other host it names no one.

test("an archive resolves under the running user's data root unless its variable names another place", () => {
  assert.equal(
    forensicsArchivePath("FORENSICS_SYN1_ARCHIVE", "forensics-syn1-lego-20261108", {}, "/srv/operator"),
    "/srv/operator/.local/share/zerobandwidth/forensics-syn1-lego-20261108",
  );
  assert.equal(
    forensicsArchivePath("FORENSICS_SYN1_ARCHIVE", "forensics-syn1-lego-20261108", { FORENSICS_SYN1_ARCHIVE: "/data/syn1" }, "/srv/operator"),
    "/data/syn1",
  );
  // An empty variable is unset, as FORENSICS_RUNTIME_DIR treats it.
  assert.equal(
    forensicsArchivePath("FORENSICS_SYN1_ARCHIVE", "forensics-syn1-lego-20261108", { FORENSICS_SYN1_ARCHIVE: "" }, "/srv/operator"),
    "/srv/operator/.local/share/zerobandwidth/forensics-syn1-lego-20261108",
  );
  assert.equal(zerobandwidthDataPath("forensics-f5-visual-flagship-20261025/asset", "/srv/operator"),
    "/srv/operator/.local/share/zerobandwidth/forensics-f5-visual-flagship-20261025/asset");
});

test("the deployed readers resolve the same folders under this host's home", () => {
  const root = path.join(os.homedir(), ".local", "share", "zerobandwidth");
  const unset = (name) => !process.env[name];
  if (unset("FORENSICS_SYN1_ARCHIVE")) assert.equal(SYN1_ARCHIVE, path.join(root, "forensics-syn1-lego-20261108"));
  if (unset("FORENSICS_SYN1B_ARCHIVE")) assert.equal(SYN1B_ARCHIVE, path.join(root, "forensics-syn1b-lego-20261108"));
  if (unset("FORENSICS_RESEARCH_SCENE_ARCHIVE")) {
    assert.equal(LEGO_RESEARCH_ARCHIVE, path.join(root, "forensics-f5-reference-reconstruction-20261004"));
  }
  assert.equal(LEGO_BROWSER_ASSET_ROOT, path.join(root, "forensics-f5-visual-flagship-20261025", "asset"));
  // The camera-recovery folders are the bindings' own archive names.
  assert.equal(path.basename(SYN1_ARCHIVE), syn1Binding.archive);
  assert.equal(path.basename(SYN1B_ARCHIVE), syn1bBinding.archive);
});
