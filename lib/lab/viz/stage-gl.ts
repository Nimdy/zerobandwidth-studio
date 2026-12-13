import {
  ADD_TEXTURE,
  FULLSCREEN_VERTEX,
  KAWASE_DOWN,
  KAWASE_UP,
  LabGlError,
  compileProgram,
  createTarget,
  deleteTarget,
  uniforms,
  type RenderTarget,
  type Uniforms,
} from "@/lib/lab/viz/gl";
import { STAGE_FOV_Y, pointLight } from "@/lib/lab/viz/stage-scene";
import type { StageData, StageFrameInput, StageRenderer } from "@/lib/lab/viz/stage-renderer";

/**
 * THE STAGE IN WEBGL2 (client-only). Four passes, all time-based and all
 * from the data the tab loaded:
 *
 *   edges   the block's twelve edges at its current cut, faint;
 *   points  one per latent position, in ONE draw call, back to front: a
 *           point's resting place is its cell (set off by a fixed sub-cell
 *           jitter against moiré); before the split it sits at its stage-1
 *           parent (only one child of four shows); its wander is the σ-scaled
 *           depiction; its colour runs from the MAKE violet to the take's own
 *           latent-group mean as decode settles it. Noisy points ADD into
 *           light; as decode settles the blend becomes alpha-over, front
 *           slabs covering back ones, so a dark cell occludes and a bright
 *           one does not sum to white: what shows is the measured mean;
 *   faces   the solid block: the atlas (or the lattice) sampled on each face
 *           at its own x, y and time, the live video on the front face in
 *           PLAY, alpha-over the points as the save folds them in;
 *   glow    the points again into a half-size target, a dual-Kawase blur, and
 *           an additive composite. The glow belongs to the depiction: it is
 *           zero on the film, so the film's pixels are shown as they are.
 */


const POINT_VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec4 aA;
layout(location = 1) in vec4 aB;
layout(location = 2) in vec3 aColor;
uniform mat4 uViewProjection;
uniform vec3 uHalf;
uniform float uNoise;
uniform float uSlabMask;
uniform float uHasMask;
uniform float uSplit;
uniform float uSettle;
uniform float uSlab0Colour;
uniform float uTime;
uniform float uAlpha;
uniform float uIntensity;
uniform float uPointScale;
uniform float uCell;
uniform float uCellParent;
uniform vec3 uMake;
uniform float uOver;
out vec4 vColor;
out float vOver;
float hash(float seed, float k) { return fract(sin(seed * 91.3458 + k * 47.853) * 43758.5453); }
void main() {
  float s = smoothstep(0.0, 1.0, uSplit);
  vec2 own = aA.xy;
  vec2 parent = vec2(aA.w, aB.x);
  vec2 xy = mix(parent, own, s);
  float visible = aB.y < 0.5 ? 1.0 : s;
  float slab0 = aB.w;
  float noise = uNoise * ((slab0 > 0.5 && uHasMask > 0.5) ? uSlabMask : 1.0);
  float seed = aB.z * 1000.0;
  vec3 phase = vec3(hash(seed, 1.0), hash(seed, 2.0), hash(seed, 3.0)) * 6.28318;
  vec3 speed = vec3(0.9 + hash(seed, 4.0) * 1.4, 0.8 + hash(seed, 5.0) * 1.3, 0.7 + hash(seed, 6.0) * 1.2);
  vec3 wander = sin(phase + speed * uTime);
  vec3 world = vec3(xy.x * uHalf.x, xy.y * uHalf.y, uHalf.z * 0.5 - aA.z * uHalf.z);
  world += wander * noise * vec3(0.55, 0.55, 0.42);
  gl_Position = uViewProjection * vec4(world, 1.0);
  float cell = mix(uCellParent, uCell, s);
  float size = cell * uPointScale / max(gl_Position.w, 0.001);
  gl_PointSize = clamp(size, 1.6, 40.0);
  /* A point smaller than its sprite loses its light to the falloff: give a sub-pixel point back what it lost. */
  float small = clamp(2.4 / max(size, 0.4), 1.0, 3.0);
  vec3 make = uMake * (0.55 + 0.45 * noise);
  float own_colour = max(uSettle, slab0 * uSlab0Colour);
  vColor = vec4(mix(make, aColor, own_colour), min(1.0, uAlpha * visible * uIntensity * small));
  vOver = uOver;
}`;

/*
 * Blended with (ONE, ONE_MINUS_SRC_ALPHA): the colour is premultiplied, and
 * the alpha written is a * vOver, so vOver 0 adds (dst + src) and vOver 1 is
 * alpha-over (src + dst * (1 - a)). A settled point's centre is near-opaque,
 * so it covers what lies behind it.
 */
const POINT_FRAGMENT = `#version 300 es
precision mediump float;
in vec4 vColor;
in float vOver;
out vec4 outColor;
void main() {
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(d, d);
  if (r2 > 1.0) discard;
  float a = exp(-r2 * mix(3.5, 2.2, vOver)) * vColor.a;
  outColor = vec4(vColor.rgb * a, a * vOver);
}`;

const FACE_VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aCorner;
layout(location = 1) in float aFace;
uniform mat4 uViewProjection;
uniform vec3 uHalf;
uniform vec3 uMin;
uniform vec3 uMax;
out vec3 vUvw;
flat out int vFace;
void main() {
  vec3 n = mix(uMin, uMax, aCorner);
  vUvw = n;
  vFace = int(aFace + 0.5);
  vec3 world = vec3((n.x * 2.0 - 1.0) * uHalf.x, (1.0 - n.y * 2.0) * uHalf.y, uHalf.z * 0.5 - n.z * uHalf.z);
  gl_Position = uViewProjection * vec4(world, 1.0);
}`;

const FACE_FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec3 vUvw;
flat in int vFace;
uniform sampler3D uVolume;
uniform sampler2D uVideo;
uniform int uVolumeKind;
uniform float uFrames;
uniform float uStride;
uniform float uSlices;
uniform float uAlpha;
uniform float uVideoOn;
uniform vec3 uFallback;
out vec4 outColor;
void main() {
  vec3 colour = uFallback;
  if (vFace == 0 && uVideoOn > 0.5) {
    colour = texture(uVideo, vUvw.xy).rgb;
  } else if (uVolumeKind > 0) {
    float frame = vUvw.z * max(uFrames - 1.0, 0.0);
    float w;
    if (uVolumeKind == 2) {
      float group = frame <= 0.5 ? 0.0 : ceil(frame / 8.0 - 0.0001);
      w = (group + 0.5) / uSlices;
    } else {
      w = (frame / uStride + 0.5) / uSlices;
    }
    colour = texture(uVolume, vec3(vUvw.x, vUvw.y, clamp(w, 0.0, 1.0))).rgb;
  }
  float shade = vFace == 0 ? 1.0 : (vFace == 4 ? 0.9 : (vFace == 3 ? 0.78 : 0.7));
  outColor = vec4(colour * shade * uAlpha, uAlpha);
}`;

const LINE_VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aCorner;
uniform mat4 uViewProjection;
uniform vec3 uHalf;
uniform vec3 uMin;
uniform vec3 uMax;
void main() {
  vec3 n = mix(uMin, uMax, aCorner);
  vec3 world = vec3((n.x * 2.0 - 1.0) * uHalf.x, (1.0 - n.y * 2.0) * uHalf.y, uHalf.z * 0.5 - n.z * uHalf.z);
  gl_Position = uViewProjection * vec4(world, 1.0);
}`;

const LINE_FRAGMENT = `#version 300 es
precision mediump float;
uniform vec4 uColor;
out vec4 outColor;
void main() { outColor = vec4(uColor.rgb * uColor.a, uColor.a); }`;

/* A unit cube in (x, y, t) with y down (0 top) and t back (0 front), wound so the OUTSIDE is front-facing. */
function cubeFaces(): Float32Array {
  const quads: [number, number[][]][] = [
    [0, [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]]],
    [1, [[1, 0, 1], [1, 1, 1], [0, 1, 1], [0, 0, 1]]],
    [2, [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]]],
    [3, [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]]],
    [4, [[0, 0, 1], [0, 0, 0], [1, 0, 0], [1, 0, 1]]],
    [5, [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]]],
  ];
  const out: number[] = [];
  for (const [face, corners] of quads) {
    for (const index of [0, 1, 2, 0, 2, 3]) out.push(...corners[index], face);
  }
  return new Float32Array(out);
}

function cubeEdges(): Float32Array {
  const c = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
  const pairs = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
  return new Float32Array(pairs.flatMap(([a, b]) => [...c[a], ...c[b]]));
}

/**
 * Parents first (every point that shows before the split), shuffled, then the
 * rest shuffled: any prefix is a fair sample. The drawn prefix is then sorted
 * by depth (`depthSorted`), so alpha-over draws back to front.
 */
function drawOrder(data: StageData): Uint32Array {
  const { attributes, count, stride } = data.layout;
  const parents: number[] = [];
  const rest: number[] = [];
  for (let index = 0; index < count; index += 1) (attributes[index * stride + 5] < 0.5 ? parents : rest).push(index);
  let state = 0x9e3779b9;
  const random = () => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return (state >>> 0) / 4294967296; };
  const shuffle = (list: number[]) => { for (let i = list.length - 1; i > 0; i -= 1) { const j = Math.floor(random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; } };
  shuffle(parents);
  shuffle(rest);
  return Uint32Array.from([...parents, ...rest]);
}

/** The first `count` of `order`, sorted by slab: back (t = 1) first when the camera is in front of the block, front first when it is behind. */
function depthSorted(order: Uint32Array, count: number, attributes: Float32Array, stride: number, cameraInFront: boolean): Uint32Array {
  const prefix = Array.from(order.subarray(0, count));
  const t = (index: number) => attributes[index * stride + 2];
  prefix.sort((a, b) => (cameraInFront ? t(b) - t(a) : t(a) - t(b)));
  return Uint32Array.from(prefix);
}

export function createGlStage(canvas: HTMLCanvasElement): StageRenderer {
  const gl = canvas.getContext("webgl2", { antialias: true, alpha: false, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: "high-performance" });
  if (!gl) throw new LabGlError("WebGL2 is not available.");
  const halfFloat = Boolean(gl.getExtension("EXT_color_buffer_float"));
  const max3d = Number(gl.getParameter(gl.MAX_3D_TEXTURE_SIZE)) || 256;

  const pointProgram = compileProgram(gl, POINT_VERTEX, POINT_FRAGMENT);
  const pointU = uniforms(gl, pointProgram, ["uViewProjection", "uHalf", "uNoise", "uSlabMask", "uHasMask", "uSplit", "uSettle", "uSlab0Colour", "uTime", "uAlpha", "uIntensity", "uPointScale", "uCell", "uCellParent", "uMake", "uOver"]);
  const faceProgram = compileProgram(gl, FACE_VERTEX, FACE_FRAGMENT);
  const faceU = uniforms(gl, faceProgram, ["uViewProjection", "uHalf", "uMin", "uMax", "uVolume", "uVideo", "uVolumeKind", "uFrames", "uStride", "uSlices", "uAlpha", "uVideoOn", "uFallback"]);
  const lineProgram = compileProgram(gl, LINE_VERTEX, LINE_FRAGMENT);
  const lineU = uniforms(gl, lineProgram, ["uViewProjection", "uHalf", "uMin", "uMax", "uColor"]);
  const downProgram = compileProgram(gl, FULLSCREEN_VERTEX, KAWASE_DOWN);
  const downU = uniforms(gl, downProgram, ["uSource", "uTexel"]);
  const upProgram = compileProgram(gl, FULLSCREEN_VERTEX, KAWASE_UP);
  const upU = uniforms(gl, upProgram, ["uSource", "uTexel"]);
  const addProgram = compileProgram(gl, FULLSCREEN_VERTEX, ADD_TEXTURE);
  const addU = uniforms(gl, addProgram, ["uSource", "uStrength"]);
  const emptyVao = gl.createVertexArray();

  const faceVao = gl.createVertexArray();
  const faceBuffer = gl.createBuffer();
  gl.bindVertexArray(faceVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, faceBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, cubeFaces(), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 16, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 16, 12);
  const lineVao = gl.createVertexArray();
  const lineBuffer = gl.createBuffer();
  gl.bindVertexArray(lineVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, lineBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, cubeEdges(), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);

  const pointVao = gl.createVertexArray();
  const pointBuffer = gl.createBuffer();
  const colourBuffer = gl.createBuffer();
  const indexBuffer = gl.createBuffer();
  gl.bindVertexArray(null);

  const volumeTexture = gl.createTexture();
  const videoTexture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, videoTexture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));

  let data: StageData | null = null;
  let pointCount = 0;
  let parentCount = 0;
  let order: Uint32Array = new Uint32Array(0);
  let uploadedOrder = "";
  let volumeKind = 0;
  let volumeSlices = 1;
  let volumeStride = 1;
  let videoReadyFor: HTMLVideoElement | null = null;
  let lastVideoTime = -1;
  let width = 1;
  let height = 1;
  let glow: RenderTarget[] = [];
  let lost = false;
  canvas.addEventListener("webglcontextlost", (event) => { event.preventDefault(); lost = true; });

  function allocateGlow() {
    for (const target of glow) deleteTarget(gl!, target);
    const sizes = [2, 4, 8, 16, 8, 4];
    glow = sizes.map((divisor) => createTarget(gl!, Math.max(1, width / divisor), Math.max(1, height / divisor), halfFloat));
  }

  function setData(next: StageData) {
    data = next;
    const layout = next.layout;
    pointCount = layout.count;
    parentCount = layout.parentCount;
    gl!.bindVertexArray(pointVao);
    gl!.bindBuffer(gl!.ARRAY_BUFFER, pointBuffer);
    gl!.bufferData(gl!.ARRAY_BUFFER, layout.attributes, gl!.STATIC_DRAW);
    gl!.enableVertexAttribArray(0);
    gl!.vertexAttribPointer(0, 4, gl!.FLOAT, false, 32, 0);
    gl!.enableVertexAttribArray(1);
    gl!.vertexAttribPointer(1, 4, gl!.FLOAT, false, 32, 16);
    gl!.bindBuffer(gl!.ARRAY_BUFFER, colourBuffer);
    const colours = next.colors && next.colors.length === pointCount * 3 ? next.colors : new Uint8Array(pointCount * 3).fill(150);
    gl!.bufferData(gl!.ARRAY_BUFFER, colours, gl!.STATIC_DRAW);
    gl!.enableVertexAttribArray(2);
    gl!.vertexAttribPointer(2, 3, gl!.UNSIGNED_BYTE, true, 3, 0);
    order = drawOrder(next);
    uploadedOrder = "";
    gl!.bindVertexArray(null);

    const volume = next.volume;
    volumeKind = 0;
    if (volume) {
      let source = volume;
      if (volume.width > max3d || volume.height > max3d || volume.slices > max3d) {
        /* Past this GPU's 3D-texture limit: halve the sides (nearest), keeping every slice. */
        const halfW = Math.max(1, Math.floor(volume.width / 2));
        const halfH = Math.max(1, Math.floor(volume.height / 2));
        const shrunk = new Uint8Array(halfW * halfH * volume.slices * 3);
        for (let slice = 0; slice < volume.slices; slice += 1) {
          for (let y = 0; y < halfH; y += 1) {
            for (let x = 0; x < halfW; x += 1) {
              const from = ((slice * volume.height + y * 2) * volume.width + x * 2) * 3;
              const to = ((slice * halfH + y) * halfW + x) * 3;
              shrunk[to] = volume.data[from];
              shrunk[to + 1] = volume.data[from + 1];
              shrunk[to + 2] = volume.data[from + 2];
            }
          }
        }
        source = { ...volume, width: halfW, height: halfH, data: shrunk };
      }
      gl!.bindTexture(gl!.TEXTURE_3D, volumeTexture);
      gl!.pixelStorei(gl!.UNPACK_ALIGNMENT, 1);
      gl!.texImage3D(gl!.TEXTURE_3D, 0, gl!.RGB8, source.width, source.height, source.slices, 0, gl!.RGB, gl!.UNSIGNED_BYTE, source.data);
      const filter = source.kind === "lattice" ? gl!.NEAREST : gl!.LINEAR;
      gl!.texParameteri(gl!.TEXTURE_3D, gl!.TEXTURE_MIN_FILTER, filter);
      gl!.texParameteri(gl!.TEXTURE_3D, gl!.TEXTURE_MAG_FILTER, filter);
      gl!.texParameteri(gl!.TEXTURE_3D, gl!.TEXTURE_WRAP_S, gl!.CLAMP_TO_EDGE);
      gl!.texParameteri(gl!.TEXTURE_3D, gl!.TEXTURE_WRAP_T, gl!.CLAMP_TO_EDGE);
      gl!.texParameteri(gl!.TEXTURE_3D, gl!.TEXTURE_WRAP_R, gl!.CLAMP_TO_EDGE);
      volumeKind = source.kind === "lattice" ? 2 : 1;
      volumeSlices = source.slices;
      volumeStride = source.stride;
    }
  }

  function resize(nextWidth: number, nextHeight: number) {
    const w = Math.max(1, Math.floor(nextWidth));
    const h = Math.max(1, Math.floor(nextHeight));
    if (w === width && h === height && glow.length > 0) return;
    width = w;
    height = h;
    canvas.width = w;
    canvas.height = h;
    allocateGlow();
  }

  function uploadVideo(video: HTMLVideoElement | null): boolean {
    if (!video || video.readyState < 2 || video.videoWidth === 0) return false;
    if (videoReadyFor === video && video.currentTime === lastVideoTime && !video.seeking) return true;
    gl!.bindTexture(gl!.TEXTURE_2D, videoTexture);
    gl!.pixelStorei(gl!.UNPACK_ALIGNMENT, 4);
    try {
      gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA8, gl!.RGBA, gl!.UNSIGNED_BYTE, video);
    } catch {
      return false;
    }
    videoReadyFor = video;
    lastVideoTime = video.currentTime;
    return true;
  }

  function drawPoints(input: StageFrameInput, alpha: number, targetHeight: number, over: number) {
    if (!data || alpha <= 0.001) return;
    const block = data.block;
    const layout = data.layout;
    gl!.useProgram(pointProgram);
    gl!.uniformMatrix4fv(pointU.uViewProjection, false, input.camera.viewProjection);
    gl!.uniform3f(pointU.uHalf, block.halfWidth, block.halfHeight, block.depth);
    gl!.uniform1f(pointU.uNoise, input.look.noise);
    gl!.uniform1f(pointU.uSlabMask, input.look.slab0Mask ?? 1);
    gl!.uniform1f(pointU.uHasMask, input.look.slab0Mask === null ? 0 : 1);
    gl!.uniform1f(pointU.uSplit, layout.parent ? input.look.split : 1);
    gl!.uniform1f(pointU.uSettle, data.colors ? input.look.settle : 0);
    gl!.uniform1f(pointU.uSlab0Colour, data.colors && input.look.slab0Mask !== null ? 0.9 : 0);
    gl!.uniform1f(pointU.uTime, input.displaySec);
    gl!.uniform1f(pointU.uAlpha, alpha);
    gl!.uniform1f(pointU.uPointScale, (targetHeight / 2) / Math.tan(STAGE_FOV_Y / 2));
    const budget = Math.max(Math.min(pointCount, 16_384), parentCount, Math.min(pointCount, Math.floor(input.pointBudget)));
    const drawn = input.look.split <= 0.001 && layout.parent ? parentCount : Math.min(pointCount, budget);
    const light = pointLight(input.look.noise, layout);
    gl!.uniform1f(pointU.uCell, (2 * block.halfHeight / layout.grid.height) * light.cellFraction);
    gl!.uniform1f(pointU.uCellParent, (2 * block.halfHeight / (layout.parent?.height ?? layout.grid.height)) * light.cellFraction);
    gl!.uniform1f(pointU.uIntensity, light.intensity);
    gl!.uniform3f(pointU.uMake, input.theme.make[0], input.theme.make[1], input.theme.make[2]);
    gl!.uniform1f(pointU.uOver, over);
    gl!.bindVertexArray(pointVao);
    /* Back to front for the camera's side of the block: re-sorted only when the drawn count or the side changes. */
    const inFront = input.camera.eye[2] >= 0;
    const key = `${drawn}:${inFront ? "front" : "back"}`;
    if (key !== uploadedOrder) {
      gl!.bindBuffer(gl!.ELEMENT_ARRAY_BUFFER, indexBuffer);
      gl!.bufferData(gl!.ELEMENT_ARRAY_BUFFER, depthSorted(order, drawn, layout.attributes, layout.stride, inFront), gl!.STATIC_DRAW);
      uploadedOrder = key;
    }
    gl!.drawElements(gl!.POINTS, drawn, gl!.UNSIGNED_INT, 0);
    gl!.bindVertexArray(null);
  }

  function blockExtents(input: StageFrameInput): { min: [number, number, number]; max: [number, number, number] } {
    const x = Math.min(1, Math.max(0.02, input.cut.x));
    const y = Math.min(1, Math.max(0.02, input.cut.y));
    const front = Math.min(0.999, Math.max(0, input.look.frontT));
    return { min: [0, 1 - y, front], max: [x, 1, 1] };
  }

  function render(input: StageFrameInput) {
    if (lost || !data) return;
    const { background } = input.theme;
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, null);
    gl!.viewport(0, 0, width, height);
    gl!.clearColor(background[0], background[1], background[2], 1);
    gl!.clear(gl!.COLOR_BUFFER_BIT);
    gl!.disable(gl!.DEPTH_TEST);
    gl!.enable(gl!.BLEND);
    const extents = blockExtents(input);
    const block = data.block;

    /* Edges: the block's outline at its cut. */
    gl!.blendFunc(gl!.ONE, gl!.ONE_MINUS_SRC_ALPHA);
    gl!.useProgram(lineProgram);
    gl!.uniformMatrix4fv(lineU.uViewProjection, false, input.camera.viewProjection);
    gl!.uniform3f(lineU.uHalf, block.halfWidth, block.halfHeight, block.depth);
    gl!.uniform3f(lineU.uMin, ...extents.min);
    gl!.uniform3f(lineU.uMax, ...extents.max);
    gl!.uniform4f(lineU.uColor, input.theme.line[0], input.theme.line[1], input.theme.line[2], 0.55 * (1 - input.look.faceAlpha * 0.6));
    gl!.bindVertexArray(lineVao);
    gl!.drawArrays(gl!.LINES, 0, 24);

    /* Points: additive while noisy, alpha-over as decode settles (the alpha the shader writes decides which). */
    gl!.blendFunc(gl!.ONE, gl!.ONE_MINUS_SRC_ALPHA);
    drawPoints(input, input.look.pointAlpha, height, input.look.over);

    /* Faces, alpha over, outside only. */
    if (input.look.faceAlpha > 0.001) {
      const videoOn = input.look.videoFront && uploadVideo(input.video);
      gl!.enable(gl!.CULL_FACE);
      gl!.cullFace(gl!.BACK);
      gl!.frontFace(gl!.CCW);
      gl!.blendFunc(gl!.ONE, gl!.ONE_MINUS_SRC_ALPHA);
      gl!.useProgram(faceProgram);
      gl!.uniformMatrix4fv(faceU.uViewProjection, false, input.camera.viewProjection);
      gl!.uniform3f(faceU.uHalf, block.halfWidth, block.halfHeight, block.depth);
      gl!.uniform3f(faceU.uMin, ...extents.min);
      gl!.uniform3f(faceU.uMax, ...extents.max);
      gl!.activeTexture(gl!.TEXTURE0);
      gl!.bindTexture(gl!.TEXTURE_3D, volumeTexture);
      gl!.uniform1i(faceU.uVolume, 0);
      gl!.activeTexture(gl!.TEXTURE1);
      gl!.bindTexture(gl!.TEXTURE_2D, videoTexture);
      gl!.uniform1i(faceU.uVideo, 1);
      gl!.uniform1i(faceU.uVolumeKind, volumeKind);
      gl!.uniform1f(faceU.uFrames, input.frames);
      gl!.uniform1f(faceU.uStride, volumeStride);
      gl!.uniform1f(faceU.uSlices, volumeSlices);
      gl!.uniform1f(faceU.uAlpha, input.look.faceAlpha);
      gl!.uniform1f(faceU.uVideoOn, videoOn ? 1 : 0);
      gl!.uniform3f(faceU.uFallback, input.theme.line[0] * 0.6, input.theme.line[1] * 0.6, input.theme.line[2] * 0.6);
      gl!.bindVertexArray(faceVao);
      gl!.drawArrays(gl!.TRIANGLES, 0, 36);
      gl!.disable(gl!.CULL_FACE);
      gl!.activeTexture(gl!.TEXTURE0);
    }

    /* Glow: the depiction's points only, blurred, added. */
    const strength = input.bloomEnabled ? input.look.bloom * input.look.pointAlpha : 0;
    if (strength > 0.01 && glow.length === 6) {
      const [g0, d1, d2, d3, u2, u1] = glow;
      gl!.bindFramebuffer(gl!.FRAMEBUFFER, g0.framebuffer);
      gl!.viewport(0, 0, g0.width, g0.height);
      gl!.clearColor(0, 0, 0, 0);
      gl!.clear(gl!.COLOR_BUFFER_BIT);
      gl!.blendFunc(gl!.ONE, gl!.ONE);
      drawPoints(input, input.look.pointAlpha, g0.height, 0);
      gl!.disable(gl!.BLEND);
      gl!.bindVertexArray(emptyVao);
      const pass = (program: WebGLProgram, u: Uniforms, source: RenderTarget, target: RenderTarget) => {
        gl!.bindFramebuffer(gl!.FRAMEBUFFER, target.framebuffer);
        gl!.viewport(0, 0, target.width, target.height);
        gl!.useProgram(program);
        gl!.activeTexture(gl!.TEXTURE0);
        gl!.bindTexture(gl!.TEXTURE_2D, source.texture);
        gl!.uniform1i(u.uSource, 0);
        gl!.uniform2f(u.uTexel, 0.5 / source.width, 0.5 / source.height);
        gl!.drawArrays(gl!.TRIANGLES, 0, 3);
      };
      pass(downProgram, downU, g0, d1);
      pass(downProgram, downU, d1, d2);
      pass(downProgram, downU, d2, d3);
      pass(upProgram, upU, d3, u2);
      pass(upProgram, upU, u2, u1);
      gl!.bindFramebuffer(gl!.FRAMEBUFFER, null);
      gl!.viewport(0, 0, width, height);
      gl!.enable(gl!.BLEND);
      gl!.blendFunc(gl!.ONE, gl!.ONE);
      gl!.useProgram(addProgram);
      gl!.activeTexture(gl!.TEXTURE0);
      gl!.bindTexture(gl!.TEXTURE_2D, u1.texture);
      gl!.uniform1i(addU.uSource, 0);
      gl!.uniform1f(addU.uStrength, 0.75 * strength);
      gl!.drawArrays(gl!.TRIANGLES, 0, 3);
    }
    gl!.bindVertexArray(null);
    gl!.disable(gl!.BLEND);
  }

  function dispose() {
    for (const target of glow) deleteTarget(gl!, target);
    glow = [];
    for (const program of [pointProgram, faceProgram, lineProgram, downProgram, upProgram, addProgram]) gl!.deleteProgram(program);
    for (const buffer of [faceBuffer, lineBuffer, pointBuffer, colourBuffer, indexBuffer]) gl!.deleteBuffer(buffer);
    for (const vao of [faceVao, lineVao, pointVao, emptyVao]) gl!.deleteVertexArray(vao);
    gl!.deleteTexture(volumeTexture);
    gl!.deleteTexture(videoTexture);
  }

  return { kind: "webgl2", setData, resize, render, dispose };
}
