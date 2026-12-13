/**
 * THE CANDIDATE RUNTIME (2026-09-03): the pins the next validation targets,
 * gathered from upstream and dated, and the script that moves the stack to
 * them deliberately. Held: every revision is a full commit, the script never
 * starts or stops ComfyUI (the owner owns the stack), refuses to apply while
 * the server answers, snapshots before it moves anything, and keeps torch on
 * cu130 and kornia on 0.7.4 whatever the vendor's requirements say.
 */
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";

const env = await readFile("ComfyUI/candidate-runtime.env", "utf8");
const script = await readFile("ComfyUI/update-runtime.sh", "utf8");
const strip = (text) => text.split("\n").filter((line) => !/^\s*#/.test(line)).join("\n");

test("every candidate revision is a full commit and the roots that move are named", () => {
  const pins = Object.fromEntries([...strip(env).matchAll(/^(CANDIDATE_[A-Z0-9_]+)=(.*)$/gm)].map((m) => [m[1], m[2]]));
  for (const key of ["CANDIDATE_COMFYUI_REVISION", "CANDIDATE_COMFYUI_LTXVIDEO_REVISION", "CANDIDATE_COMFYUI_MSR_REVISION", "CANDIDATE_COMFYUI_KJNODES_REVISION", "CANDIDATE_TEXT_ENCODER_HUB_COMMIT", "CANDIDATE_TRANSFORMER_HUB_COMMIT"]) {
    assert.match(pins[key] ?? "", /^[0-9a-f]{40}$/, `${key} must be a full 40-hex commit, not a tag or a short id`);
  }
  assert.match(pins.CANDIDATE_COMFYUI_MSR_REPOSITORY, /^https:\/\/github\.com\/liconstudio\/ComfyUI-LTX2\.5-MSR\.git$/);
  assert.match(pins.CANDIDATE_TEXT_ENCODER_BYTES, /^[1-9][0-9]+$/);
  assert.equal(pins.CANDIDATE_COMFYUI_TAG, "v0.34.0");
});

test("the update script never starts or stops the render server, snapshots before applying, and holds the CUDA pins", () => {
  const body = strip(script);
  /*
   * BROKEN ON PURPOSE the first time: the regex wanted a space right after
   * comfyui-server.sh and the real call has a closing quote there, so a
   * planted --start passed. A quote is optional now, and every line that
   * names start.sh must be a copy or a message, never a launch.
   */
  assert.doesNotMatch(body, /comfyui-server\.sh"?\s+--(start|stop|restart)/, "the owner owns the stack");
  assert.doesNotMatch(body, /\bpkill\b|\bkill\s+-/, "it signals nothing");
  const startLines = body.split("\n").filter((line) => /start\.sh/.test(line));
  for (const line of startLines) {
    assert.ok(/^\s*(cp |\[ -f .*start\.sh.* \] && cp |echo )/.test(line) || /start\.sh\.bak/.test(line), `a line naming start.sh must copy it or talk about it, never run it: ${line.trim()}`);
  }
  assert.doesNotMatch(body, /\bnohup\b|\bsetsid\b/, "it launches nothing");
  assert.match(body, /is_up && die "ComfyUI answers/, "apply refuses while the server answers");
  assert.match(body, /snap="\$\(snapshot \| tail -1\)"/, "apply snapshots first");
  assert.match(body, /"torch==\$COMFY_TORCH_VERSION" "torchvision==\$COMFY_TORCHVISION_VERSION" "kornia==\$COMFY_KORNIA_VERSION" "comfy-kitchen==\$COMFY_KITCHEN_VERSION"/, "torch, kornia and comfy-kitchen are re-pinned in the same install");
  assert.match(body, /startswith\("13"\)/, "verify insists on cu130");
  assert.match(body, /read -r -p .*\[type yes\]/, "promotion asks for the word");
});
