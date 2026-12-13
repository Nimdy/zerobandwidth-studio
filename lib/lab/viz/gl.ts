/**
 * A FEW HUNDRED LINES OF OUR OWN WEBGL2 (client-only). The Visualize stage
 * needs points, textured faces and a glow, so it compiles its own shaders
 * rather than ship a 3D library (the plan's 60 KB budget; three.js alone is
 * several times that). Nothing here draws text: every word on the stage is
 * DOM or Canvas2D.
 */

export class LabGlError extends Error {}

export function compileProgram(gl: WebGL2RenderingContext, vertex: string, fragment: string): WebGLProgram {
  const shader = (type: number, source: string) => {
    const handle = gl.createShader(type);
    if (!handle) throw new LabGlError("The browser could not create a shader.");
    gl.shaderSource(handle, source);
    gl.compileShader(handle);
    if (!gl.getShaderParameter(handle, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(handle) ?? "";
      gl.deleteShader(handle);
      throw new LabGlError(`A shader did not compile: ${log}`);
    }
    return handle;
  };
  const vs = shader(gl.VERTEX_SHADER, vertex);
  const fs = shader(gl.FRAGMENT_SHADER, fragment);
  const program = gl.createProgram();
  if (!program) throw new LabGlError("The browser could not create a program.");
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) ?? "";
    gl.deleteProgram(program);
    throw new LabGlError(`A program did not link: ${log}`);
  }
  return program;
}

export type Uniforms = Record<string, WebGLUniformLocation | null>;

export function uniforms(gl: WebGL2RenderingContext, program: WebGLProgram, names: readonly string[]): Uniforms {
  return Object.fromEntries(names.map((name) => [name, gl.getUniformLocation(program, name)]));
}

export interface RenderTarget {
  readonly framebuffer: WebGLFramebuffer;
  readonly texture: WebGLTexture;
  readonly width: number;
  readonly height: number;
}

/** A colour target, half-float where the browser can render to it, else RGBA8. */
export function createTarget(gl: WebGL2RenderingContext, width: number, height: number, halfFloat: boolean): RenderTarget {
  const texture = gl.createTexture();
  const framebuffer = gl.createFramebuffer();
  if (!texture || !framebuffer) throw new LabGlError("The browser could not create a render target.");
  gl.bindTexture(gl.TEXTURE_2D, texture);
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  if (halfFloat) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
  else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  if (status !== gl.FRAMEBUFFER_COMPLETE) {
    gl.deleteTexture(texture);
    gl.deleteFramebuffer(framebuffer);
    if (halfFloat) return createTarget(gl, width, height, false);
    throw new LabGlError("A render target was incomplete.");
  }
  return { framebuffer, texture, width: w, height: h };
}

export function deleteTarget(gl: WebGL2RenderingContext, target: RenderTarget | null): void {
  if (!target) return;
  gl.deleteTexture(target.texture);
  gl.deleteFramebuffer(target.framebuffer);
}

/** The full-screen triangle every post pass draws (no buffer: gl_VertexID). */
export const FULLSCREEN_VERTEX = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

/** Dual-Kawase down: centre plus four diagonals at half a texel (Marius Bjørge, 2015). */
export const KAWASE_DOWN = `#version 300 es
precision mediump float;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
out vec4 outColor;
void main() {
  vec4 sum = texture(uSource, vUv) * 4.0;
  sum += texture(uSource, vUv + vec2(-1.0, -1.0) * uTexel);
  sum += texture(uSource, vUv + vec2( 1.0, -1.0) * uTexel);
  sum += texture(uSource, vUv + vec2(-1.0,  1.0) * uTexel);
  sum += texture(uSource, vUv + vec2( 1.0,  1.0) * uTexel);
  outColor = sum / 8.0;
}`;

/** Dual-Kawase up: eight taps on a ring, weighted 1 and 2. */
export const KAWASE_UP = `#version 300 es
precision mediump float;
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
out vec4 outColor;
void main() {
  vec4 sum = texture(uSource, vUv + vec2(-2.0, 0.0) * uTexel);
  sum += texture(uSource, vUv + vec2(-1.0, 1.0) * uTexel) * 2.0;
  sum += texture(uSource, vUv + vec2(0.0, 2.0) * uTexel);
  sum += texture(uSource, vUv + vec2(1.0, 1.0) * uTexel) * 2.0;
  sum += texture(uSource, vUv + vec2(2.0, 0.0) * uTexel);
  sum += texture(uSource, vUv + vec2(1.0, -1.0) * uTexel) * 2.0;
  sum += texture(uSource, vUv + vec2(0.0, -2.0) * uTexel);
  sum += texture(uSource, vUv + vec2(-1.0, -1.0) * uTexel) * 2.0;
  outColor = sum / 12.0;
}`;

export const ADD_TEXTURE = `#version 300 es
precision mediump float;
in vec2 vUv;
uniform sampler2D uSource;
uniform float uStrength;
out vec4 outColor;
void main() {
  outColor = vec4(texture(uSource, vUv).rgb * uStrength, 1.0);
}`;

/** `#rrggbb` (or `rgb(r, g, b)`) as 0..1 floats; the fallback when the token cannot be read. */
export function parseColor(text: string | null | undefined, fallback: readonly [number, number, number]): [number, number, number] {
  const value = (text ?? "").trim();
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) {
    const n = Number.parseInt(hex[1], 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  const rgb = /^rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)/i.exec(value);
  if (rgb) return [Number(rgb[1]) / 255, Number(rgb[2]) / 255, Number(rgb[3]) / 255];
  return [fallback[0], fallback[1], fallback[2]];
}
