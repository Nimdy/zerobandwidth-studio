"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import type * as THREE from "three";
import type { ResearchCameraPose, ResearchScene, ResearchSplit } from "@/lib/forensics/research-scene-types";
import { researchCameraCenter, researchCameraFrustum } from "@/lib/forensics/research-scene-navigation";
import { cameraPaths } from "@/lib/forensics/scene-workspace";
import { decodeResearchBrowserPly } from "@/lib/forensics/research-browser-ply";
import { guardResearchRendererLifetime, type ResearchAsyncRenderer } from "@/lib/forensics/research-browser-lifecycle";
import { researchImageUrl } from "@/lib/forensics/research-image-url";
import browserBinding from "@/lib/forensics/research-scenes/lego-30k-browser.json";
import { browserCameraProjection, browserCameraWorld, browserViewportCalibration, browserWorldToResearch } from "@/lib/forensics/research-browser-camera";

const CHECKPOINT = "ab2111eb526715f773ef5b4927c3a34751e86eb2520a083b0a1544b82d5a9e30";
const ASSET_BASE = "/api/forensics/research-scenes/lego-30k/browser-asset";
const GAUSSIANS = 286285;
const DISPLAY_QUALITY = "All 286,285 Gaussians · full SH3 · quantized browser display";
/** The selected camera is outlined, and its photograph placed, at this depth in scene units. */
const PHOTO_DEPTH = .5;
const BACKDROPS = { white: 0xffffff, graphite: 0x0b111a } as const;

export interface ResearchGaussianStatus {
  phase: "preview" | "loading" | "decoding" | "ready" | "fallback" | "disposed";
  progress: number; message: string; fps: number | null; backend: string; device: string; quality: string;
  memoryBytes: number | null; memorySource: "performance.memory" | "accounted-assets" | null;
  loadMs: number | null; setupMs: number | null; interactionMs: number | null;
  shDegree: 3; fidelity: "float32-asset/quantized-browser-display";
  assetIdentity?: { sha256: string; byteLength: number; format: string; checkpointSha256: string; converter?: unknown; precision?: unknown; browserDisplay?: unknown };
  resolution?: { cssWidth: number; cssHeight: number; drawingWidth: number; drawingHeight: number; pixelRatio: number; maximumPixels: number };
}
export interface ResearchGaussianHandle {
  reset(): void; fit(): void; selectCamera(id: string): void; getCamera(): ResearchCameraPose | null;
  /** Dolly toward (factor < 1) or away from (factor > 1) the orbit target, within the control limits. */
  zoom(factor: number): void;
}
/** What is drawn over the reconstruction. Every layer is supplied metadata, never reconstructed radiance. */
export interface ResearchGaussianLayers { reconstruction?: boolean; positions: boolean; frustums: boolean; path: boolean; photo: boolean; selectedFrustum: boolean;
  /** SYN-1: F4's image-only cameras, their residual lines to the oracle cameras, and F4's sparse points. */
  recovered?: boolean; residuals?: boolean; sparse?: boolean }
/** One verified SYN-1 arm, already in scene coordinates. Supplied cameras F4 did not register have no aligned pose. */
export interface ResearchRecoveryOverlay {
  cameras: { cameraId: string; oracle: readonly [number, number, number]; aligned: readonly [number, number, number] | null; corners: readonly (readonly [number, number, number])[] | null }[];
  points: readonly number[] | null;
}
export interface ResearchGaussianProps {
  scene: ResearchScene; cameraId: string; showCameras?: boolean; cameraSplits: ResearchSplit[]; diagnostics: boolean;
  layers?: ResearchGaussianLayers; backdrop?: keyof typeof BACKDROPS; recovery?: ResearchRecoveryOverlay | null;
  /** The host draws its own status labels; the viewport keeps only its loading card and axis gizmo. */
  chromeless?: boolean;
  /** Space the host's floating panels cover, kept clear of the loading card and axis gizmo. */
  overlayInsets?: { left: number; right: number; bottom: number };
  paused?: boolean; className?: string;
  onCameraSelect(id: string): void; onStatus(status: ResearchGaussianStatus): void; onPose(pose: ResearchCameraPose): void;
  /** True while the browser camera sits exactly on the selected supplied camera, where its photograph aligns pixel for pixel. */
  onAlignment?(aligned: boolean): void;
}
type Runtime = ResearchGaussianHandle & { overlays(): void; pause(paused: boolean): void; dispose(): void };
type Asset = { url: string; sha256: string; byteLength: number; gaussians: number; shDegree: number; format: string; checkpointSha256: string; converter?: unknown; precision?: unknown; browserDisplay?: unknown };
const INITIAL: ResearchGaussianStatus = { phase: "preview", progress: 0, message: "Authenticated retained prediction · preparing interactive display", fps: null,
  backend: "Not initialized", device: "UNKNOWN", quality: DISPLAY_QUALITY, memoryBytes: null, memorySource: null,
  loadMs: null, setupMs: null, interactionMs: null, shDegree: 3, fidelity: "float32-asset/quantized-browser-display" };

function rowMajor(matrix: THREE.Matrix4): number[] {
  const e = matrix.elements; return [e[0], e[4], e[8], e[12], e[1], e[5], e[9], e[13], e[2], e[6], e[10], e[14], e[3], e[7], e[11], e[15]];
}


export const ResearchGaussianViewport = forwardRef<ResearchGaussianHandle, ResearchGaussianProps>(function ResearchGaussianViewport(props, forwarded) {
  const root = useRef<HTMLDivElement>(null), mount = useRef<HTMLDivElement>(null), axis = useRef<SVGSVGElement>(null);
  const latest = useRef(props), runtime = useRef<Runtime | null>(null), statusRef = useRef<ResearchGaussianStatus>({ ...INITIAL });
  const [status, setStatus] = useState<ResearchGaussianStatus>({ ...INITIAL }); latest.current = props;
  const previewCamera = props.scene.cameras.find(c => c.id === props.cameraId && researchImageUrl(c.retained?.prediction))
    ?? props.scene.cameras.find(c => c.id === "train:r_0" && researchImageUrl(c.retained?.prediction)) ?? props.scene.cameras.find(c => researchImageUrl(c.retained?.prediction));
  const previewUrl = researchImageUrl(previewCamera?.retained?.prediction);
  useImperativeHandle(forwarded, () => ({ reset: () => runtime.current?.reset(), fit: () => runtime.current?.fit(),
    selectCamera: id => runtime.current?.selectCamera(id), getCamera: () => runtime.current?.getCamera() ?? null, zoom: factor => runtime.current?.zoom(factor) }), []);

  useEffect(() => {
    const candidate = mount.current; if (!candidate) return;
    const container: HTMLDivElement = candidate;
    const abort = new AbortController(), started = performance.now(); let closed = false, engineDispose: (() => void) | null = null;
    let bootTimer: ReturnType<typeof setTimeout> | null = null;
    const emit = (patch: Partial<ResearchGaussianStatus>) => {
      if (closed) return;
      statusRef.current = { ...statusRef.current, ...patch }; setStatus(statusRef.current); latest.current.onStatus(statusRef.current);
      root.current?.dispatchEvent(new CustomEvent("forensics:browser-renderer-status", { detail: statusRef.current }));
    };
    const fail = (error: unknown) => {
      if (closed || abort.signal.aborted) return;
      engineDispose?.(); runtime.current = null; abort.abort(); if (bootTimer !== null) clearTimeout(bootTimer);
      emit({ phase: "fallback", fps: null, message: `Interactive display unavailable: ${error instanceof Error ? error.message : String(error)} Retained research prediction remains visible.` });
    };
    emit({ ...INITIAL, phase: "loading", progress: .01 });
    bootTimer = setTimeout(() => fail(new Error("The bounded scene-loading deadline expired.")), 90000);
    void (async () => {
      const response = await fetch(ASSET_BASE, { signal: abort.signal, credentials: "same-origin", cache: "no-store" });
      if (!response.ok) throw new Error(`Browser research asset is unavailable (${response.status}).`);
      const body = await response.json() as Asset | { available: false; reason: string };
      if ("available" in body && body.available === false) throw new Error(body.reason);
      const asset = body as Asset, url = new URL(asset.url, location.origin);
      if (asset.format !== "graphdeco-ply-f32/v1" || asset.gaussians !== GAUSSIANS || asset.shDegree !== 3 || asset.checkpointSha256 !== CHECKPOINT
        || asset.sha256 !== browserBinding.sha256 || asset.byteLength !== browserBinding.byteLength || !Number.isSafeInteger(asset.byteLength) || asset.byteLength < 1 || asset.byteLength > 80 * 1024 ** 2
        || url.origin !== location.origin || url.pathname !== `${ASSET_BASE}/model.ply` || url.username || url.password || url.hash)
        throw new Error("Browser asset identity or scope differs from LEGO 30K.");
      const download = await fetch(`${ASSET_BASE}/model.ply`, { signal: abort.signal, credentials: "same-origin", cache: "force-cache" });
      if (!download.ok || !download.body || download.headers.get("x-content-sha256") !== asset.sha256) throw new Error("Verified browser asset response is unavailable.");
      const reader = download.body.getReader(), chunks: Uint8Array[] = []; let total = 0, reported = 0;
      try {
        while (true) {
          const { done, value } = await reader.read(); if (done) break;
          total += value.byteLength; if (total > asset.byteLength) throw new Error("Browser asset exceeds its registered byte bound."); chunks.push(value);
          if (performance.now() - reported > 120) { reported = performance.now(); emit({ progress: .04 + .54 * total / asset.byteLength, message: `Loading verified full-SH3 scene · ${Math.round(total / asset.byteLength * 100)}%` }); }
        }
      } finally { reader.releaseLock(); }
      if (total !== asset.byteLength) throw new Error("Browser asset is incomplete.");
      const bytes = new Uint8Array(total); let cursor = 0; for (const chunk of chunks) { bytes.set(chunk, cursor); cursor += chunk.length; } chunks.length = 0;
      const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), n => n.toString(16).padStart(2, "0")).join("");
      if (digest !== asset.sha256) throw new Error("Browser asset SHA-256 verification failed.");
      if (closed) return;
      const loadMs = performance.now() - started, setupStart = performance.now();
      emit({ phase: "decoding", progress: .6, loadMs, assetIdentity: { sha256: digest, byteLength: total, format: asset.format, checkpointSha256: asset.checkpointSha256, converter: asset.converter, precision: asset.precision, browserDisplay: asset.browserDisplay }, message: "Integrity verified · preparing all Gaussian fields and full SH3" });
      const [THREE, spark, { OrbitControls }] = await Promise.all([import("three"), import("@sparkjsdev/spark"), import("three/addons/controls/OrbitControls.js")]);
      if (closed) return;
      const renderer = new THREE.WebGLRenderer({ alpha: false, antialias: false, preserveDrawingBuffer: true });
      engineDispose = () => { renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove(); };
      const canvas = renderer.domElement; canvas.setAttribute("aria-label", "Interactive full SH3 Gaussian radiance viewport"); canvas.tabIndex = 0;
      canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;touch-action:none;outline:none;opacity:0;transition:opacity 180ms ease";
      canvas.dataset.gaussians = String(GAUSSIANS); canvas.dataset.shDegree = "3"; canvas.dataset.assetSha256 = asset.sha256;
      renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.NoToneMapping; renderer.setClearColor(0xffffff, 1);
      const gl = renderer.getContext(), debug = gl.getExtension("WEBGL_debug_renderer_info"), device = String(debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
      const software = /swiftshader|llvmpipe|softpipe|software|lavapipe/i.test(device);
      emit({ backend: `WebGL2 · ${software ? "software rendering" : "reported graphics device"}`, device });
      const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(45, 1, .01, 1e10); camera.up.set(0, 0, 1);
      const controls = new OrbitControls(camera, canvas); controls.enableDamping = true; controls.dampingFactor = .13; controls.rotateSpeed = .65; controls.panSpeed = .75; controls.zoomSpeed = .8;
      controls.enabled = false;
      controls.minDistance = .08; controls.maxDistance = 80; controls.minPolarAngle = .015; controls.maxPolarAngle = Math.PI - .015;
      controls.listenToKeyEvents(canvas);
      let raf = 0, frames = 0, width = 1, height = 1, selected = latest.current.cameraId, paused = !!latest.current.paused, disposed = false, firstFrame = false;
      let source = props.scene.cameras.find(c => c.id === selected) ?? props.scene.cameras[0], calibration = source.K;
      let poseTimer: ReturnType<typeof setTimeout> | null = null, frameWindow: number[] = [], lastReport = 0, interactionAt: number | null = null, accountedBytes = total;
      let mesh: InstanceType<typeof spark.SplatMesh> | null = null;
      let animation: { start: number; position: THREE.Vector3; quaternion: THREE.Quaternion; target: THREE.Vector3; toPosition: THREE.Vector3; toQuaternion: THREE.Quaternion; toTarget: THREE.Vector3 } | null = null;
      const overlayGeometry = new THREE.BufferGeometry(), overlayColors = new Float32Array(props.scene.cameras.length * 48), overlayPositions = new Float32Array(props.scene.cameras.length * 48);
      overlayGeometry.setAttribute("position", new THREE.BufferAttribute(overlayPositions, 3)); overlayGeometry.setAttribute("color", new THREE.BufferAttribute(overlayColors, 3)); overlayGeometry.setDrawRange(0, 0);
      const overlayMaterial = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: .7, depthTest: false });
      const overlay = new THREE.LineSegments(overlayGeometry, overlayMaterial); overlay.frustumCulled = false; overlay.renderOrder = 10; scene.add(overlay);
      const centersGeometry = new THREE.BufferGeometry(), centerPositions = new Float32Array(props.scene.cameras.length * 3), centerColors = new Float32Array(props.scene.cameras.length * 3);
      centersGeometry.setAttribute("position", new THREE.BufferAttribute(centerPositions, 3)); centersGeometry.setAttribute("color", new THREE.BufferAttribute(centerColors, 3)); centersGeometry.setDrawRange(0, 0);
      const centersMaterial = new THREE.PointsMaterial({ size: 4, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: .9, depthTest: false });
      const centers = new THREE.Points(centersGeometry, centersMaterial); centers.frustumCulled = false; centers.renderOrder = 11; scene.add(centers);
      const cameraMetadata = props.scene.cameras.map(c => ({ camera: c, center: new THREE.Vector3(...researchCameraCenter(c)), corners: researchCameraFrustum(c, .16) }));
      let projectedCameras: { id: string; x: number; y: number }[] = [];
      const scratch = new THREE.Vector3(), projected = new THREE.Vector3(), inverseRotation = new THREE.Quaternion(), scratchColor = new THREE.Color();
      const colors = { train: new THREE.Color(0x318baf), validation: new THREE.Color(0xb18a34), test: new THREE.Color(0x9465b3), selected: new THREE.Color(0x151d25), selectedOnDark: new THREE.Color(0x9cecf5) };
      const layersNow = (): ResearchGaussianLayers => latest.current.layers ?? { positions: !!latest.current.showCameras, frustums: !!latest.current.showCameras, path: false, photo: false, selectedFrustum: false };
      const selectedColor = () => latest.current.backdrop === "graphite" ? colors.selectedOnDark : colors.selected;
      const reducedMotion = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      // Frame-index path: consecutive cameras of one split, in recorded frame order. Absent when ids carry no index.
      const order = cameraPaths(props.scene), byId = new Map(props.scene.cameras.map(c => [c.id, new THREE.Vector3(...researchCameraCenter(c))]));
      const pathGeometry = new THREE.BufferGeometry(), pathPositions = new Float32Array(props.scene.cameras.length * 6), pathColors = new Float32Array(props.scene.cameras.length * 6);
      pathGeometry.setAttribute("position", new THREE.BufferAttribute(pathPositions, 3)); pathGeometry.setAttribute("color", new THREE.BufferAttribute(pathColors, 3)); pathGeometry.setDrawRange(0, 0);
      const pathMaterial = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: .55, depthTest: false });
      const pathLines = new THREE.LineSegments(pathGeometry, pathMaterial); pathLines.frustumCulled = false; pathLines.renderOrder = 9; pathLines.visible = false; scene.add(pathLines);
      let pathSplits = "";
      // SYN-1: rebuilt only when a different verified record arrives. Lines carry F4's aligned frustums and the residual from each
      // oracle centre; points carry F4's centres, the supplied cameras it did not register, and its sparse points.
      const recoveryKinds = { frustums: 0xd9480f, residuals: 0xd9480f, centres: 0xd9480f, missing: 0xc92a2a, sparse: 0x343a40 } as const;
      const recoveryDark = { frustums: 0xff922b, residuals: 0xff922b, centres: 0xff922b, missing: 0xff6b6b, sparse: 0xced4da } as const;
      const recoveryObjects = (Object.keys(recoveryKinds) as (keyof typeof recoveryKinds)[]).map(kind => {
        const geometry = new THREE.BufferGeometry(); geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3), 3)); geometry.setDrawRange(0, 0);
        const lines = kind === "frustums" || kind === "residuals";
        const material = lines ? new THREE.LineBasicMaterial({ color: recoveryKinds[kind], transparent: true, opacity: kind === "residuals" ? .95 : .85, depthTest: false })
          : new THREE.PointsMaterial({ color: recoveryKinds[kind], size: kind === "sparse" ? 2.5 : kind === "missing" ? 9 : 7, sizeAttenuation: false, transparent: true, opacity: kind === "sparse" ? .8 : .95, depthTest: false });
        const object = lines ? new THREE.LineSegments(geometry, material) : new THREE.Points(geometry, material);
        object.frustumCulled = false; object.renderOrder = kind === "sparse" ? 8 : 13; object.visible = false; scene.add(object);
        return { kind, geometry, material: material as THREE.LineBasicMaterial | THREE.PointsMaterial, object };
      });
      let recoveryFor: ResearchRecoveryOverlay | null | undefined = undefined, recoveryCentres: { id: string; center: THREE.Vector3 }[] = [];
      function buildRecovery(record: ResearchRecoveryOverlay | null) {
        recoveryFor = record; recoveryCentres = [];
        const data: Record<keyof typeof recoveryKinds, number[]> = { frustums: [], residuals: [], centres: [], missing: [], sparse: [...(record?.points ?? [])] };
        for (const camera of record?.cameras ?? []) {
          if (!camera.aligned) { data.missing.push(...camera.oracle); continue; }
          data.centres.push(...camera.aligned); data.residuals.push(...camera.oracle, ...camera.aligned); recoveryCentres.push({ id: camera.cameraId, center: new THREE.Vector3(...camera.aligned) });
          if (camera.corners) for (let i = 0; i < 4; i++) data.frustums.push(...camera.aligned, ...camera.corners[i], ...camera.corners[i], ...camera.corners[(i + 1) % 4]);
        }
        for (const item of recoveryObjects) {
          const values = new Float32Array(data[item.kind].length ? data[item.kind] : [0, 0, 0]);
          item.geometry.setAttribute("position", new THREE.BufferAttribute(values, 3)); item.geometry.setDrawRange(0, data[item.kind].length / 3);
        }
      }
      // The selected camera: a larger outline, and its own photograph in that outline.
      const selectedGeometry = new THREE.BufferGeometry(), selectedPositions = new Float32Array(16 * 3);
      selectedGeometry.setAttribute("position", new THREE.BufferAttribute(selectedPositions, 3));
      const selectedMaterial = new THREE.LineBasicMaterial({ color: 0x151d25, transparent: true, opacity: .95, depthTest: false });
      const selectedFrame = new THREE.LineSegments(selectedGeometry, selectedMaterial); selectedFrame.frustumCulled = false; selectedFrame.renderOrder = 12; selectedFrame.visible = false; scene.add(selectedFrame);
      const photoGeometry = new THREE.BufferGeometry(), photoPositions = new Float32Array(4 * 3);
      photoGeometry.setAttribute("position", new THREE.BufferAttribute(photoPositions, 3)); photoGeometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]), 2)); photoGeometry.setIndex([0, 1, 2, 0, 2, 3]);
      const photoMaterial = new THREE.MeshBasicMaterial({ transparent: true, opacity: .96, side: THREE.DoubleSide, depthTest: false, toneMapped: false });
      const photo = new THREE.Mesh(photoGeometry, photoMaterial); photo.frustumCulled = false; photo.renderOrder = 11; photo.visible = false; scene.add(photo);
      const photoLoader = new THREE.TextureLoader(); let photoFor = "", photoReady = false, photoTexture: THREE.Texture | null = null, selectedCenter = new THREE.Vector3();
      let selectedPose: { position: THREE.Vector3; quaternion: THREE.Quaternion } | null = null, aligned: boolean | null = null;
      // OrbitControls.update() re-aims the camera with lookAt and clamps its polar angle, which moves a supplied pose that has
      // roll or looks almost straight down. So it runs only while the investigator moves the view and its damping coasts, never
      // on an idle frame: a placed camera stays exactly on its calibration until someone moves it.
      let manipulating = false, coasting = false;
      const schedule = () => { if (!disposed && !paused && !document.hidden && !raf) raf = requestAnimationFrame(draw); };
      const engine = new spark.SparkRenderer({ renderer, onDirty: schedule, enableLod: false, accumExtSplats: true, sortRadial: false,
        preBlurAmount: .3, blurAmount: 0, minAlpha: 1 / 255, maxStdDev: 3, maxPixelRadius: 2048 }); scene.add(engine);
      const disposeEngine = guardResearchRendererLifetime(engine as unknown as ResearchAsyncRenderer, fail);
      function cameraPose(): ResearchCameraPose {
        camera.updateMatrixWorld(true);
        return { width, height, K: [...calibration], w2c: browserWorldToResearch(rowMajor(camera.matrixWorldInverse)) };
      }
      function reportAlignment(value: boolean) { if (aligned !== value) { aligned = value; latest.current.onAlignment?.(value); } }
      function settled() {
        if (poseTimer !== null) clearTimeout(poseTimer);
        poseTimer = setTimeout(() => {
          poseTimer = null; if (disposed || !firstFrame) return;
          latest.current.onPose(cameraPose());
          reportAlignment(!animation && !!selectedPose && camera.position.distanceTo(selectedPose.position) < 1e-3 && camera.quaternion.angleTo(selectedPose.quaternion) < 2e-3);
        }, 180);
      }
      function applyCamera(id: string, animate = true) {
        const next = props.scene.cameras.find(c => c.id === id); if (!next) return;
        if (animate && selected === id && animation) return;
        selected = id; source = next; calibration = browserViewportCalibration(source, width, height);
        const outline = researchCameraFrustum(next, PHOTO_DEPTH), apex = researchCameraCenter(next); selectedCenter.set(...apex);
        for (let i = 0; i < 4; i++) { selectedPositions.set([...apex, ...outline[i], ...outline[i], ...outline[(i + 1) % 4]], i * 12); photoPositions.set(outline[i], i * 3); }
        selectedGeometry.attributes.position.needsUpdate = true; photoGeometry.attributes.position.needsUpdate = true; reportAlignment(false);
        camera.projectionMatrix.set(...browserCameraProjection(calibration, width, height) as Parameters<THREE.Matrix4["set"]>); camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
        const world = new THREE.Matrix4().set(...browserCameraWorld(next) as Parameters<THREE.Matrix4["set"]>), position = new THREE.Vector3(), quaternion = new THREE.Quaternion();
        world.decompose(position, quaternion, new THREE.Vector3());
        const pivot = new THREE.Vector3(...props.scene.navigation.center), distance = Math.max(.2, position.distanceTo(pivot));
        const target = new THREE.Vector3(0, 0, -1).applyQuaternion(quaternion).multiplyScalar(distance).add(position);
        selectedPose = { position: position.clone(), quaternion: quaternion.clone() }; coasting = false;
        if (animate && firstFrame && !reducedMotion()) {
          animation = { start: performance.now(), position: camera.position.clone(), quaternion: camera.quaternion.clone(), target: controls.target.clone(), toPosition: position, toQuaternion: quaternion, toTarget: target }; controls.enabled = false;
        } else { camera.position.copy(position); camera.quaternion.copy(quaternion); controls.target.copy(target); camera.updateMatrixWorld(true); }
        schedule(); if (!animation) settled();
      }
      function resize() {
        const box = container.getBoundingClientRect(); width = Math.max(1, Math.round(box.width)); height = Math.max(1, Math.round(box.height));
        const dpr = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(3840 * 2160 / (width * height)));
        renderer.setPixelRatio(dpr); renderer.setSize(width, height, false);
        emit({ resolution: { cssWidth: width, cssHeight: height, drawingWidth: canvas.width, drawingHeight: canvas.height, pixelRatio: dpr, maximumPixels: 3840 * 2160 } });
        calibration = browserViewportCalibration(source, width, height);
        camera.projectionMatrix.set(...browserCameraProjection(calibration, width, height) as Parameters<THREE.Matrix4["set"]>); camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
        camera.aspect = width / height; schedule();
      }
      function updateOverlays() {
        const layers = layersNow(), splits = latest.current.cameraSplits;
        overlay.visible = layers.frustums; centers.visible = layers.positions; projectedCameras = [];
        if (layers.positions || layers.frustums) {
          let vertex = 0, point = 0;
          for (const record of cameraMetadata) {
            if (!splits.includes(record.camera.split)) continue;
            projected.copy(record.center).project(camera);
            if (!Number.isFinite(projected.z) || projected.z < -1 || projected.z > 1 || Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1) continue;
            const color = record.camera.id === selected ? selectedColor() : colors[record.camera.split];
            const append = (v: readonly number[]) => { overlayPositions.set(v, vertex * 3); overlayColors.set([color.r, color.g, color.b], vertex * 3); vertex++; };
            if (layers.frustums) for (let i = 0; i < 4; i++) { append(record.center.toArray()); append(record.corners[i]); append(record.corners[i]); append(record.corners[(i + 1) % 4]); }
            centerPositions.set(record.center.toArray(), point * 3); centerColors.set([color.r, color.g, color.b], point * 3); point++;
            projectedCameras.push({ id: record.camera.id, x: (projected.x + 1) * width / 2, y: (1 - projected.y) * height / 2 });
          }
          overlayGeometry.setDrawRange(0, vertex); centersGeometry.setDrawRange(0, point);
          for (const geometry of [overlayGeometry, centersGeometry]) { geometry.attributes.position.needsUpdate = true; geometry.attributes.color.needsUpdate = true; }
        }
        const record = latest.current.recovery ?? null; if (record !== recoveryFor) buildRecovery(record);
        const dark = latest.current.backdrop === "graphite";
        for (const item of recoveryObjects) {
          item.object.visible = !!record && (item.kind === "sparse" ? !!layers.sparse : item.kind === "residuals" ? !!layers.residuals : !!layers.recovered || (item.kind === "missing" && !!layers.residuals));
          item.material.color.setHex((dark ? recoveryDark : recoveryKinds)[item.kind]);
        }
        if (record && layers.recovered) for (const { id, center } of recoveryCentres) {
          projected.copy(center).project(camera);
          if (Number.isFinite(projected.z) && projected.z >= -1 && projected.z <= 1 && Math.abs(projected.x) <= 1 && Math.abs(projected.y) <= 1) projectedCameras.push({ id, x: (projected.x + 1) * width / 2, y: (1 - projected.y) * height / 2 });
        }
        pathLines.visible = layers.path && order !== null;
        if (pathLines.visible && pathSplits !== splits.join(",")) {
          pathSplits = splits.join(","); let vertex = 0;
          for (const split of splits) {
            const ids = order![split], color = colors[split];
            for (let i = 1; i < ids.length; i++) for (const id of [ids[i - 1], ids[i]]) { pathPositions.set(byId.get(id)!.toArray(), vertex * 3); pathColors.set([color.r, color.g, color.b], vertex * 3); vertex++; }
          }
          pathGeometry.setDrawRange(0, vertex); pathGeometry.attributes.position.needsUpdate = true; pathGeometry.attributes.color.needsUpdate = true;
        }
        // Standing in (or just behind) the selected camera, its outline and photograph would cover the scene: hide them there.
        const inside = camera.position.distanceTo(selectedCenter) < PHOTO_DEPTH * 1.6;
        selectedMaterial.color.copy(selectedColor()); selectedFrame.visible = layers.selectedFrustum && !inside;
        if (layers.photo && photoFor !== selected) {
          const id = selected, url = researchImageUrl(props.scene.cameras.find(c => c.id === id)?.source);
          photoFor = id; photoReady = false; photoTexture?.dispose(); photoTexture = null; photoMaterial.map = null; photoMaterial.needsUpdate = true;
          if (url) photoLoader.load(url, texture => {
            if (disposed || photoFor !== id) { texture.dispose(); return; }
            texture.colorSpace = THREE.SRGBColorSpace; photoTexture = texture; photoMaterial.map = texture; photoMaterial.needsUpdate = true; photoReady = true; schedule();
          }, undefined, () => { if (photoFor === id) photoReady = false; });
        }
        photo.visible = layers.photo && photoReady && photoFor === selected && !inside;
      }
      function updateAxes() {
        inverseRotation.copy(camera.quaternion).invert();
        for (const [name, v] of [["x", [1, 0, 0]], ["y", [0, 1, 0]], ["z", [0, 0, 1]]] as const) {
          scratch.set(v[0], v[1], v[2]).applyQuaternion(inverseRotation);
          const line = axis.current?.querySelector(`[data-axis="${name}"]`), label = axis.current?.querySelector(`[data-label="${name}"]`);
          line?.setAttribute("x2", String(30 + scratch.x * 19)); line?.setAttribute("y2", String(30 - scratch.y * 19));
          label?.setAttribute("x", String(30 + scratch.x * 25)); label?.setAttribute("y", String(33 - scratch.y * 25));
        }
      }
      function draw(time: number) {
        raf = 0; if (disposed || paused || document.hidden) return;
        try {
          let moving = false;
          if (animation) {
            const t = Math.min(1, (time - animation.start) / 550), smooth = t * t * (3 - 2 * t);
            camera.position.lerpVectors(animation.position, animation.toPosition, smooth); camera.quaternion.slerpQuaternions(animation.quaternion, animation.toQuaternion, smooth); controls.target.lerpVectors(animation.target, animation.toTarget, smooth);
            if (t === 1) { animation = null; controls.enabled = true; settled(); } else moving = true;
          } else if (firstFrame && coasting) { moving = controls.update(); if (!moving && !manipulating) coasting = false; }
          const showMesh = layersNow().reconstruction !== false; if (mesh && mesh.visible !== showMesh) mesh.visible = showMesh;
          camera.updateMatrixWorld(true); updateOverlays(); updateAxes(); const clear = BACKDROPS[latest.current.backdrop ?? "white"]; if (renderer.getClearColor(scratchColor).getHex() !== clear) renderer.setClearColor(clear, 1); renderer.render(scene, camera); frames++;
          canvas.dataset.frameCount = String(frames);
          if (!firstFrame && mesh && engine.activeSplats > 0) { firstFrame = true; controls.enabled = !paused; if (bootTimer !== null) clearTimeout(bootTimer); canvas.style.opacity = "1"; emit({ phase: "ready", progress: 1, setupMs: performance.now() - setupStart, message: "Interactive Gaussian radiance · browser display, not admitted forensic evidence" }); settled(); }
          frameWindow.push(time); frameWindow = frameWindow.filter(t => time - t < 1500).slice(-180);
          const fps = frameWindow.length > 2 && time - frameWindow[0] > 450 ? (frameWindow.length - 1) * 1000 / (time - frameWindow[0]) : null;
          if (interactionAt !== null) { statusRef.current.interactionMs = performance.now() - interactionAt; interactionAt = null; }
          const memory = (performance as Performance & { memory?: { usedJSHeapSize?: number } }).memory?.usedJSHeapSize;
          const diag = { ...statusRef.current, frames, width, height, drawingBufferWidth: canvas.width, drawingBufferHeight: canvas.height, assetSHA256: digest,
            fps, memoryBytes: memory ?? accountedBytes, memorySource: memory ? "performance.memory" : "accounted-assets", activeGaussians: engine.activeSplats, paused };
          canvas.dataset.phase = statusRef.current.phase; canvas.dataset.diagnostics = JSON.stringify(diag);
          if (time - lastReport > 1000) { lastReport = time; emit({ fps, interactionMs: statusRef.current.interactionMs, memoryBytes: memory ?? accountedBytes, memorySource: memory ? "performance.memory" : "accounted-assets" }); }
          if (moving) { schedule(); if (!animation) settled(); }
        } catch (error) { fail(error); }
      }
      function fit() {
        if (!mesh) return;
        const box = mesh.getBoundingBox(true), center = box.getCenter(new THREE.Vector3()), radius = Math.max(.2, box.getSize(new THREE.Vector3()).length() / 2);
        const direction = camera.position.clone().sub(controls.target).normalize(), fov = 2 * Math.atan(height / (2 * calibration[4]));
        camera.position.copy(center).addScaledVector(direction, radius / Math.sin(fov / 2) * 1.03); controls.target.copy(center); controls.update(); schedule(); settled();
      }
      // "change" means the view really moved (a drag, wheel, keyboard pan or a dolly button), never a plain click.
      const controlChange = () => { coasting = true; interactionAt ??= performance.now(); schedule(); settled(); };
      const controlStart = () => { manipulating = true; }, controlEnd = () => { manipulating = false; schedule(); };
      controls.addEventListener("change", controlChange); controls.addEventListener("start", controlStart); controls.addEventListener("end", controlEnd);
      const observer = new ResizeObserver(resize); observer.observe(container);
      window.addEventListener("resize", resize);
      const visibility = () => { if (document.hidden && raf) { cancelAnimationFrame(raf); raf = 0; } else schedule(); };
      document.addEventListener("visibilitychange", visibility);
      const contextLost = (event: Event) => { event.preventDefault(); fail(new Error("WebGL context was lost; close and reopen the scene to retry.")); };
      canvas.addEventListener("webglcontextlost", contextLost);
      let pointerStart = [0, 0];
      const pointerDown = (event: PointerEvent) => { pointerStart = [event.clientX, event.clientY]; interactionAt = performance.now(); };
      const pointerUp = (event: PointerEvent) => {
        if (!(layersNow().positions || layersNow().frustums || layersNow().recovered) || Math.hypot(event.clientX - pointerStart[0], event.clientY - pointerStart[1]) > 4) return;
        const rect = canvas.getBoundingClientRect(), x = event.clientX - rect.left, y = event.clientY - rect.top;
        const hit = projectedCameras.map(c => ({ ...c, distance: Math.hypot(c.x - x, c.y - y) })).filter(c => c.distance < 11).sort((a, b) => a.distance - b.distance)[0];
        if (hit) { applyCamera(hit.id); latest.current.onCameraSelect(hit.id); }
      };
      const keyDown = (event: KeyboardEvent) => { if (event.key.toLowerCase() === "r" || event.key === "Home") { event.preventDefault(); applyCamera(selected); } if (event.key.toLowerCase() === "f") { event.preventDefault(); fit(); } };
      canvas.addEventListener("pointerdown", pointerDown); canvas.addEventListener("pointerup", pointerUp); canvas.addEventListener("keydown", keyDown);
      renderer.debug.onShaderError = (_gl, _program, vertex, fragment) => { throw new Error(`Gaussian shader compilation failed: ${[_gl.getShaderInfoLog(vertex), _gl.getShaderInfoLog(fragment)].filter(Boolean).join(" ").slice(0, 600)}`); };
      engineDispose = () => {
        if (disposed) return; disposed = true; if (raf) cancelAnimationFrame(raf); if (poseTimer !== null) clearTimeout(poseTimer);
        observer.disconnect(); window.removeEventListener("resize", resize); document.removeEventListener("visibilitychange", visibility);
        canvas.removeEventListener("webglcontextlost", contextLost); canvas.removeEventListener("pointerdown", pointerDown); canvas.removeEventListener("pointerup", pointerUp); canvas.removeEventListener("keydown", keyDown);
        controls.removeEventListener("change", controlChange); controls.removeEventListener("start", controlStart); controls.removeEventListener("end", controlEnd); controls.dispose(); mesh?.dispose(); disposeEngine();
        overlayGeometry.dispose(); overlayMaterial.dispose(); centersGeometry.dispose(); centersMaterial.dispose();
        pathGeometry.dispose(); pathMaterial.dispose(); selectedGeometry.dispose(); selectedMaterial.dispose(); photoGeometry.dispose(); photoMaterial.dispose(); photoTexture?.dispose();
        for (const item of recoveryObjects) { item.geometry.dispose(); item.material.dispose(); }
        renderer.dispose(); renderer.forceContextLoss(); canvas.remove();
      };
      function zoom(factor: number) {
        if (!firstFrame || !Number.isFinite(factor) || factor <= 0) return;
        const offset = camera.position.clone().sub(controls.target), distance = Math.min(controls.maxDistance, Math.max(controls.minDistance, offset.length() * factor));
        camera.position.copy(controls.target).add(offset.setLength(distance)); controls.update(); schedule(); settled();
      }
      runtime.current = { reset: () => applyCamera(selected), fit, selectCamera: id => applyCamera(id), getCamera: cameraPose, zoom,
        overlays: schedule, pause: value => { paused = value; controls.enabled = !value && firstFrame && !animation; if (value && raf) { cancelAnimationFrame(raf); raf = 0; } else schedule(); }, dispose: engineDispose };
      container.append(canvas); resize(); applyCamera(selected, false);
      let decodeReported = 0;
      const decoded = await decodeResearchBrowserPly(bytes.buffer, spark, abort.signal, fraction => {
        if (performance.now() - decodeReported > 120 || fraction === 1) { decodeReported = performance.now(); emit({ progress: .62 + fraction * .3, message: `Preparing all SH3 coefficients · ${Math.round(fraction * 100)}%` }); }
      });
      if (closed || disposed) { decoded.splats.dispose(); return; }
      accountedBytes = decoded.accountedBytes * 3 + canvas.width * canvas.height * 8;
      mesh = new spark.SplatMesh({ extSplats: decoded.splats, enableLod: false, lod: false, editable: false, raycastable: false });
      mesh.maxSh = 3; mesh.updateGenerator(); await mesh.initialized;
      if (closed || disposed) { mesh.dispose(); return; }
      if (mesh.numSplats !== GAUSSIANS || !mesh.extSplats || mesh.extSplats.getNumSh() !== 3) throw new Error("Browser renderer omitted a Gaussian or SH band.");
      scene.add(mesh); emit({ progress: .96, message: "Full SH3 loaded · sorting first interactive frame", memoryBytes: accountedBytes, memorySource: "accounted-assets" }); schedule();
    })().catch(fail);
    return () => {
      closed = true; abort.abort(); engineDispose?.(); runtime.current = null;
      if (bootTimer !== null) clearTimeout(bootTimer);
      statusRef.current = { ...statusRef.current, phase: "disposed", fps: null, message: "Graphics resources disposed" };
      latest.current.onStatus(statusRef.current);
    };
  }, [props.scene.id, props.scene.checkpoint.sha256]);

  useEffect(() => { runtime.current?.selectCamera(props.cameraId); }, [props.cameraId]);
  useEffect(() => { runtime.current?.overlays(); }, [props.showCameras, props.cameraSplits, props.layers?.positions, props.layers?.frustums, props.layers?.path, props.layers?.photo, props.layers?.selectedFrustum, props.layers?.reconstruction,
    props.layers?.recovered, props.layers?.residuals, props.layers?.sparse, props.recovery, props.backdrop]);
  useEffect(() => { runtime.current?.pause(!!props.paused); }, [props.paused]);
  const ready = status.phase === "ready";
  const dark = props.backdrop === "graphite", inset = props.overlayInsets ?? { left: 0, right: 0, bottom: 0 };
  return <div ref={root} className={props.className} data-research-gaussian-viewport="true" data-renderer-phase={status.phase} data-backdrop={props.backdrop ?? "white"}
    style={{ position: "relative", width: "100%", height: "100%", minHeight: 240, overflow: "hidden", background: dark ? "#0b111a" : "#fff" }}>
    {previewCamera && previewUrl && <img src={previewUrl} alt={`Authenticated retained historical prediction · ${previewCamera.id} · temporary preview`}
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain", opacity: ready ? 0 : 1, transition: "opacity 180ms ease", pointerEvents: "none" }} />}
    <div ref={mount} style={{ position: "absolute", inset: 0 }} />
    {!ready && <div role="status" style={{ position: "absolute", bottom: 58 + inset.bottom, left: 18 + inset.left, right: 18 + inset.right, maxWidth: 560, padding: "12px 15px", color: "#e9edf1", background: "rgba(15,19,24,.94)", border: "1px solid #35404b", borderRadius: 5, pointerEvents: "none" }}>
      <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: ".09em", color: "#b6c9d6", marginBottom: 5 }}>Retained prediction · {previewCamera?.id ?? "UNKNOWN"} · temporary preview</div>
      <div style={{ fontSize: 12, lineHeight: 1.5 }}>{status.phase === "fallback" ? "Browser graphics are unavailable. This is the retained historical prediction." : status.message}</div>
      {status.phase !== "fallback" && <progress aria-label="Interactive Gaussian scene loading" max={1} value={status.progress} style={{ width: "100%", height: 3, marginTop: 8, accentColor: "#7ab1c5" }} />}
    </div>}
    {ready && !props.chromeless && <span style={{ position: "absolute", left: 14, bottom: 13, padding: "4px 7px", background: "rgba(255,255,255,.88)", color: "#303c45", fontSize: 10, letterSpacing: ".04em", pointerEvents: "none" }}>INTERACTIVE DISPLAY · FULL SH3 · NOT AN EVIDENCE RECEIPT</span>}
    {props.diagnostics && !props.chromeless && <div aria-label="Browser renderer diagnostics" style={{ position: "absolute", left: 14, top: 13, padding: "7px 9px", background: "rgba(14,19,24,.9)", color: "#dce8ed", fontSize: 11, fontFamily: "monospace", pointerEvents: "none" }}>{status.backend}<br />{status.fps === null ? "On-demand / idle" : `${status.fps.toFixed(1)} FPS measured`} · {status.loadMs === null ? "Loading" : `${(status.loadMs / 1000).toFixed(2)}s asset`}<br />{status.memoryBytes === null ? "Memory UNKNOWN" : `${(status.memoryBytes / 1048576).toFixed(0)} MiB ${status.memorySource === "performance.memory" ? "JS heap" : "accounted buffers"}`}</div>}
    <svg ref={axis} aria-label="Research world-axis orientation" width="60" height="60" viewBox="0 0 60 60" style={{ display: ready ? undefined : "none", position: "absolute", right: 12 + inset.right, bottom: 12 + inset.bottom, background: dark ? "rgba(13,21,32,.72)" : "rgba(255,255,255,.76)", borderRadius: 30, pointerEvents: "none" }}>
      {[["x", "#a34b49"], ["y", "#4b7f61"], ["z", "#487b9b"]].map(([name, color]) => <g key={name}><line data-axis={name} x1="30" y1="30" x2="30" y2="30" stroke={color} strokeWidth="1.5" /><text data-label={name} x="30" y="30" fill={color} fontSize="9" textAnchor="middle">{name.toUpperCase()}</text></g>)}
    </svg>
  </div>;
});
