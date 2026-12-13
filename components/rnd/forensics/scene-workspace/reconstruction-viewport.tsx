"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import type * as THREE from "three";
import { cameraFrustum, type Vec3 } from "@/lib/forensics/geometry-types";
import { SPLAT_STANDING, lookThroughView, readVerifiedSplat, reconstructionSplatEndpoint, stageVisibility, type OpeningView, type ReconstructionCamera, type ViewportArea, type ReconstructionLayerId, type ReconstructionSource } from "@/lib/forensics/scene-source-types";
import { decodeResearchBrowserPly } from "@/lib/forensics/research-browser-ply";
import { guardResearchRendererLifetime, type ResearchAsyncRenderer } from "@/lib/forensics/research-browser-lifecycle";

/** Status of the browser display. A drawing of recorded geometry, never an evidence receipt. */
export interface ReconstructionViewportStatus { phase: "loading" | "ready" | "fallback"; message: string; backend: string }
export interface ReconstructionSplatStatus { phase: "idle" | "loading" | "ready" | "refused"; progress: number; message: string }
export interface ReconstructionViewpoint { cameraToWorld: number[]; projection: number[]; width: number; height: number }
export interface ReconstructionViewportHandle {
  fit(): void; zoom(factor: number): void;
  /** Back to the opening view (Fit when there is none). */
  start(): void;
  /** Snap the view onto one recovered camera's pose and intrinsics (or a saved view's), in its model's display placement. */
  lookThrough(camera: ReconstructionCamera): void;
  viewpoint(): ReconstructionViewpoint | null;
}
export interface ReconstructionViewportProps {
  source: ReconstructionSource; offsets: readonly Vec3[];
  layers: Readonly<Record<ReconstructionLayerId, boolean>>; models: readonly boolean[];
  selectedFrameId: string | null;
  /** Where the view opens (`openingView`): a registered camera's pose and intrinsics, orbiting about `pivot`. Null opens on Fit. */
  opening: OpeningView | null;
  /** The looked-through camera's photograph over the view, while the view sits exactly on that camera. */
  overlay: { url: string; opacity: number } | null;
  className?: string;
  /** Changes whenever the elements covering the stage (data-stage-obstruction) change, so the view re-frames into what is left. */
  layoutKey?: string;
  onSelect(frameId: string, modelIndex: number): void;
  onAligned(aligned: boolean): void;
  onStatus(status: ReconstructionViewportStatus): void;
  /** The trained splat's load: downloading and verifying, ready, or refused with the reason. Never called when none is bound. */
  onSplatStatus?(status: ReconstructionSplatStatus): void;
  /** Where the bound splat's bytes come from when it is not this source's own case route: a caller that binds a splat
   * from elsewhere fetches it here. The bytes are verified against the binding (length, SHA-256) exactly as before. */
  fetchSplat?(signal: AbortSignal): Promise<Response>;
}

const COLOURS = { camera: 0xb9a1ff, flagged: 0xe8b45c, selected: 0xffffff, strong: 0xb9a1ff, weak: 0x5fd6e4 } as const;
function rowMajor(m: THREE.Matrix4): number[] { const e = m.elements; return [e[0], e[4], e[8], e[12], e[1], e[5], e[9], e[13], e[2], e[6], e[10], e[14], e[3], e[7], e[11], e[15]]; }

/** The reconstruction drawn in three dimensions: every model in its own group, never merged, moved only by its display
 * offset. Points are coloured from the photograph that sees them (a display colour); weakly supported points are faint. */
export const ReconstructionViewport = forwardRef<ReconstructionViewportHandle, ReconstructionViewportProps>(function ReconstructionViewport(props, forwarded) {
  const mount = useRef<HTMLDivElement>(null), latest = useRef(props), api = useRef<ReconstructionViewportHandle & { sync(): void; relayout(): void } | null>(null);
  const [rect, setRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  latest.current = props;
  useImperativeHandle(forwarded, () => ({ fit: () => api.current?.fit(), zoom: f => api.current?.zoom(f), start: () => api.current?.start(), lookThrough: c => api.current?.lookThrough(c), viewpoint: () => api.current?.viewpoint() ?? null }), []);
  useEffect(() => { api.current?.sync(); });
  // Panels opening or closing, or the look-through bar appearing, move the uncovered area: re-frame into it.
  useEffect(() => { api.current?.relayout(); }, [props.layoutKey]);

  useEffect(() => {
    const container = mount.current; if (!container) return;
    let disposed = false, teardown: (() => void) | null = null;
    const status = (s: ReconstructionViewportStatus) => { if (!disposed) latest.current.onStatus(s); };
    status({ phase: "loading", message: "Preparing the reconstruction display", backend: "Pending" });
    void (async () => {
      const [THREE, { OrbitControls }] = await Promise.all([import("three"), import("three/addons/controls/OrbitControls.js")]);
      if (disposed) return;
      let renderer: THREE.WebGLRenderer;
      try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true }); }
      catch (error) { status({ phase: "fallback", message: `3D display unavailable: ${error instanceof Error ? error.message : String(error)} The photographs and their reasons stay listed.`, backend: "None" }); return; }
      const canvas = renderer.domElement; canvas.setAttribute("aria-label", "Interactive reconstruction viewport"); canvas.tabIndex = 0;
      canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;touch-action:none;outline:none";
      renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.setClearColor(0x060a11, 1); container.appendChild(canvas);
      const source = latest.current.source, offsets = latest.current.offsets;
      const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(50, 1, .001, 1e6);
      // World "up" for orbiting: the mean of the primary model's camera up axes (-Y of each camera), when they agree.
      const primary = source.models.find(m => m.primary) ?? source.models[0];
      const up = new THREE.Vector3(); for (const c of primary?.cameras ?? []) up.add(new THREE.Vector3(-c.worldToCameraR[1][0], -c.worldToCameraR[1][1], -c.worldToCameraR[1][2]));
      camera.up.copy(up.lengthSq() > 1e-6 ? up.normalize() : new THREE.Vector3(0, 1, 0));
      const controls = new OrbitControls(camera, canvas); controls.enableDamping = false; controls.rotateSpeed = .65; controls.panSpeed = .75; controls.zoomSpeed = .8; controls.listenToKeyEvents(canvas);
      let width = 1, height = 1, raf = 0, looking: { camera: ReconstructionCamera } | null = null, aligned = false, area: ViewportArea = { left: 0, top: 0, width: 1, height: 1 };
      const schedule = () => { if (!disposed && !raf) raf = requestAnimationFrame(() => { raf = 0; renderer.render(scene, camera); }); };
      const setAligned = (value: boolean) => { if (aligned !== value) { aligned = value; latest.current.onAligned(value); } sync(); };

      // One group per model, each in its own gauge, placed by its display offset.
      const loader = new THREE.TextureLoader(), textures: THREE.Texture[] = [], pick: { mesh: THREE.Mesh; frameId: string; model: number }[] = [];
      const groups = source.models.map((model, index) => {
        const group = new THREE.Group(); group.position.set(...(offsets[index] ?? [0, 0, 0])); scene.add(group);
        const centres = model.cameras.map(c => c.center), pts = model.points.positions;
        // Framing bounds (display only): every camera centre, and the points between their 5th and 95th percentile on
        // each axis, so a few far triangulations do not shrink the model to a speck.
        const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
        for (let a = 0; a < 3; a++) {
          const axis: number[] = []; for (let i = a; i < pts.length; i += 3) axis.push(pts[i]); axis.sort((x, y) => x - y);
          const trimmed = axis.length ? [axis[Math.floor(.05 * (axis.length - 1))], axis[Math.ceil(.95 * (axis.length - 1))]] : [];
          for (const v of [...centres.map(c => c[a]), ...trimmed]) { lo[a] = Math.min(lo[a], v); hi[a] = Math.max(hi[a], v); }
        }
        const any = centres.length + pts.length > 0, size = any ? [0, 1, 2].map(a => hi[a] - lo[a]) : [0, 0, 0];
        const radius = any ? Math.max(1e-3, Math.hypot(size[0], size[1], size[2]) / 2) : 1, depth = radius * .14;
        const frames: Record<"normal" | "flagged", number[]> = { normal: [], flagged: [] }, photos = new THREE.Group(), outlines = new Map<string, Vec3[]>();
        for (const c of model.cameras) {
          const corners = cameraFrustum(c.worldToCameraR, c.worldToCameraT, [c.fx, c.fy], [c.cx, c.cy], c.width, c.height, depth) as Vec3[];
          outlines.set(c.frameId, [c.center, ...corners]);
          const list = c.guard?.flagged ? frames.flagged : frames.normal;
          for (let i = 0; i < 4; i++) list.push(...c.center, ...corners[i], ...corners[i], ...corners[(i + 1) % 4]);
          const quad = new THREE.BufferGeometry(); quad.setAttribute("position", new THREE.BufferAttribute(new Float32Array(corners.flat()), 3));
          quad.setAttribute("uv", new THREE.BufferAttribute(new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]), 2)); quad.setIndex([0, 1, 2, 0, 2, 3]);
          const material = new THREE.MeshBasicMaterial({ color: 0x1b2636, transparent: true, opacity: .92, side: THREE.DoubleSide, toneMapped: false });
          const mesh = new THREE.Mesh(quad, material); photos.add(mesh); pick.push({ mesh, frameId: c.frameId, model: index });
          const photo = source.photos.find(p => p.frameId === c.frameId);
          if (photo) loader.load(photo.url, texture => { if (disposed) { texture.dispose(); return; } texture.colorSpace = THREE.SRGBColorSpace; textures.push(texture); material.map = texture; material.color.set(0xffffff); material.needsUpdate = true; schedule(); });
        }
        group.add(photos);
        const lines = (Object.keys(frames) as ("normal" | "flagged")[]).map(kind => {
          const geometry = new THREE.BufferGeometry(); geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(frames[kind].length ? frames[kind] : [0, 0, 0]), 3)); geometry.setDrawRange(0, frames[kind].length / 3);
          const object = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: kind === "flagged" ? COLOURS.flagged : COLOURS.camera, transparent: true, opacity: .9 })); group.add(object); return object;
        });
        // Points split at the declared support threshold; colour starts at the tier colour and becomes the photograph's colour.
        const N = source.weakSupportMinPhotos, split = { strong: [] as number[], weak: [] as number[] };
        model.points.trackLengths.forEach((length, i) => (length >= N ? split.strong : split.weak).push(i));
        const clouds = (["strong", "weak"] as const).map(kind => {
          const ids = split[kind], position = new Float32Array(Math.max(3, ids.length * 3)), colour = new Float32Array(Math.max(3, ids.length * 3)), tint = new THREE.Color(COLOURS[kind]);
          ids.forEach((p, j) => {
            position.set(pts.slice(p * 3, p * 3 + 3), j * 3);
            const rgb = model.points.recordedRgb.slice(p * 3, p * 3 + 3);
            if (rgb[0] >= 0) colour.set(rgb.map(v => v / 255), j * 3); else colour.set([tint.r, tint.g, tint.b], j * 3);
          });
          const geometry = new THREE.BufferGeometry(); geometry.setAttribute("position", new THREE.BufferAttribute(position, 3)); geometry.setAttribute("color", new THREE.BufferAttribute(colour, 3)); geometry.setDrawRange(0, ids.length);
          const material = new THREE.PointsMaterial({ size: kind === "strong" ? 3 : 2, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: kind === "strong" ? 1 : .38, depthWrite: kind === "strong" });
          const object = new THREE.Points(geometry, material); group.add(object); return { object, ids, colour, geometry };
        });
        return { group, photos, lines, clouds, outlines, radius, size: new THREE.Vector3(...size).addScalar(1e-3),
          centre: new THREE.Vector3((lo[0] + hi[0]) / 2 || 0, (lo[1] + hi[1]) / 2 || 0, (lo[2] + hi[2]) / 2 || 0) };
      });
      // Display colour from each photograph at the point's observation, after its image arrives. Never stored or measured.
      const sampled = new Set<number>();
      source.photos.forEach((photo, photoIndex) => {
        if (!source.models.some(m => m.points.samplePhoto.includes(photoIndex))) return;
        const image = new Image(); image.decoding = "async";
        image.onload = () => {
          if (disposed || sampled.has(photoIndex)) return; sampled.add(photoIndex);
          const board = document.createElement("canvas"); board.width = image.naturalWidth; board.height = image.naturalHeight;
          const context = board.getContext("2d", { willReadFrequently: true }); if (!context) return;
          context.drawImage(image, 0, 0); const pixels = context.getImageData(0, 0, board.width, board.height).data, sx = board.width / photo.width, sy = board.height / photo.height;
          source.models.forEach((model, m) => groups[m].clouds.forEach(cloud => {
            cloud.ids.forEach((p, j) => {
              if (model.points.samplePhoto[p] !== photoIndex || model.points.recordedRgb[p * 3] >= 0) return;
              const x = Math.min(board.width - 1, Math.max(0, Math.floor(model.points.sampleXY[p * 2] * sx))), y = Math.min(board.height - 1, Math.max(0, Math.floor(model.points.sampleXY[p * 2 + 1] * sy))), at = (y * board.width + x) * 4;
              const c = new THREE.Color().setRGB(pixels[at] / 255, pixels[at + 1] / 255, pixels[at + 2] / 255, THREE.SRGBColorSpace); cloud.colour.set([c.r, c.g, c.b], j * 3);
            });
            (cloud.geometry.attributes.color as THREE.BufferAttribute).needsUpdate = true;
          }));
          schedule();
        };
        image.src = photo.url;
      });
      // The trained splat, through the LEGO research scene's renderer (Spark) and decoder, loaded the first time its layer is
      // on. It sits in the primary model's group (the gauge it was trained in) and is drawn first, so cameras and points lie
      // over it. Its bytes are refused unless their length and SHA-256 are the bound ones.
      const splatAbort = new AbortController();
      let splatPhase: ReconstructionSplatStatus["phase"] = "idle", splatMesh: THREE.Object3D & { dispose(): void } | null = null, splatEngine: (THREE.Object3D) | null = null, disposeSplatEngine: (() => void) | null = null;
      const splatStatus = (s: ReconstructionSplatStatus) => { splatPhase = s.phase; if (!disposed) latest.current.onSplatStatus?.(s); };
      const splatFailed = (error: unknown) => {
        if (disposed || splatAbort.signal.aborted) return;
        if (splatMesh) { splatMesh.removeFromParent(); splatMesh.dispose(); splatMesh = null; }
        if (splatEngine) { splatEngine.removeFromParent(); disposeSplatEngine?.(); splatEngine = null; }
        splatStatus({ phase: "refused", progress: 0, message: `The splat is not drawn: ${error instanceof Error ? error.message : String(error)}` }); schedule();
      };
      async function loadSplat() {
        const binding = source.splat;
        if (!binding.available || splatPhase !== "idle") return;
        splatStatus({ phase: "loading", progress: 0, message: "Downloading the bound splat" });
        try {
          // The parser pins binding.asset.url to this same endpoint; naming it here keeps the request statically resolvable.
          const fetchSplat = latest.current.fetchSplat;
          const response = fetchSplat ? await fetchSplat(splatAbort.signal)
            : await fetch(reconstructionSplatEndpoint(source.caseId, source.receiptId, binding.receiptId), { signal: splatAbort.signal, credentials: "same-origin", cache: "no-store" });
          const bytes = await readVerifiedSplat(response, binding.asset, f => splatStatus({ phase: "loading", progress: f * .6, message: `Downloading and verifying the splat · ${Math.round(f * 100)}%` }));
          if (disposed) return;
          splatStatus({ phase: "loading", progress: .6, message: "SHA-256 verified · preparing the Gaussians" });
          const spark = await import("@sparkjsdev/spark");
          if (disposed) return;
          const engine = new spark.SparkRenderer({ renderer, onDirty: schedule, enableLod: false, accumExtSplats: true, sortRadial: false,
            preBlurAmount: .3, blurAmount: 0, minAlpha: 1 / 255, maxStdDev: 3, maxPixelRadius: 2048 });
          disposeSplatEngine = guardResearchRendererLifetime(engine as unknown as ResearchAsyncRenderer, splatFailed);
          engine.renderOrder = -1; splatEngine = engine; scene.add(engine);
          const decoded = await decodeResearchBrowserPly(bytes, spark, splatAbort.signal, f => splatStatus({ phase: "loading", progress: .6 + f * .35, message: `Preparing ${binding.gaussians.toLocaleString("en-US")} Gaussians · ${Math.round(f * 100)}%` }), binding.gaussians);
          if (disposed) { decoded.splats.dispose(); return; }
          const mesh = new spark.SplatMesh({ extSplats: decoded.splats, enableLod: false, lod: false, editable: false, raycastable: false });
          mesh.maxSh = 3; mesh.updateGenerator(); await mesh.initialized;
          if (disposed) { mesh.dispose(); return; }
          if (mesh.numSplats !== binding.gaussians) throw new Error("The renderer omitted a Gaussian.");
          mesh.renderOrder = -1; splatMesh = mesh; (groups[binding.modelIndex]?.group ?? scene).add(mesh);
          splatStatus({ phase: "ready", progress: 1, message: `${binding.gaussians.toLocaleString("en-US")} Gaussians drawn · ${SPLAT_STANDING.toLowerCase()}` });
          sync();
        } catch (error) { splatFailed(error); }
      }
      const selection = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: COLOURS.selected, transparent: true, opacity: 1, depthTest: false }));
      selection.renderOrder = 20; scene.add(selection);

      function sync() {
        const p = latest.current;
        // While a photograph lies over its own camera, the other photo quads and frustum lines are hidden: the quads would
        // ghost under it and the wireframes bury it. Only the points stay, so the alignment can be judged.
        const shown = stageVisibility(p.layers, { aligned: !!looking && aligned }), overSplat = !!splatMesh && !!p.layers.splat;
        groups.forEach((g, i) => {
          g.group.visible = !!p.models[i]; g.photos.visible = shown.photos; g.lines[0].visible = shown.cameras; g.lines[1].visible = shown.cameras;
          // Over a drawn splat the frustum lines are faint, so they mark where the cameras stood without caging the scene.
          g.lines.forEach(line => { (line.material as THREE.LineBasicMaterial).opacity = overSplat ? .3 : .9; });
          // A flagged camera stays drawn either way; the guard layer only decides whether its flag colour is shown.
          (g.lines[1].material as THREE.LineBasicMaterial).color.set(p.layers.guard ? COLOURS.flagged : COLOURS.camera);
          g.clouds[0].object.visible = shown.points; g.clouds[1].object.visible = shown.weakPoints;
        });
        // The splat follows its own switch (and its model's); cameras and points keep theirs on top of it.
        if (splatMesh) splatMesh.visible = !!p.layers.splat;
        if (p.layers.splat && splatPhase === "idle") void loadSplat();
        const owner = source.models.findIndex(m => m.cameras.some(c => c.frameId === p.selectedFrameId)), outline = owner >= 0 ? groups[owner].outlines.get(p.selectedFrameId!) : null;
        if (outline && p.models[owner] && shown.selection) {
          const [apex, ...corners] = outline, o = offsets[owner] ?? [0, 0, 0], v: number[] = [];
          const at = (q: Vec3) => [q[0] + o[0], q[1] + o[1], q[2] + o[2]];
          for (let i = 0; i < 4; i++) v.push(...at(apex), ...at(corners[i]), ...at(corners[i]), ...at(corners[(i + 1) % 4]));
          selection.geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(v), 3)); selection.visible = true;
        } else selection.visible = false;
        updateOverlay(); schedule();
      }
      function updateOverlay() {
        const p = latest.current;
        if (!looking || !aligned || !p.overlay) { setRect(null); return; }
        setRect(lookThroughView(looking.camera, [0, 0, 0], width, height, area).photoRect);
      }
      // The part of the canvas nothing covers: right of the side panel, left of the inspector, below the top bar items,
      // above the filmstrip and transport. Each covering element marks its side with data-stage-obstruction.
      function measureArea() {
        const box = container!.getBoundingClientRect(), gap = 12; let l = 0, t = 0, r = width, b = height;
        container!.ownerDocument.querySelectorAll<HTMLElement>("[data-stage-obstruction]").forEach(element => {
          const e = element.getBoundingClientRect(); if (e.width <= 0 || e.height <= 0) return;
          const side = element.dataset.stageObstruction;
          if (side === "left") l = Math.max(l, e.right - box.left + gap); else if (side === "right") r = Math.min(r, e.left - box.left - gap);
          else if (side === "top") t = Math.max(t, e.bottom - box.top + gap); else if (side === "bottom") b = Math.min(b, e.top - box.top - gap);
        });
        area = r - l >= 160 && b - t >= 120 ? { left: l, top: t, width: r - l, height: b - t } : { left: 0, top: 0, width, height };
      }
      function applyProjection() {
        if (looking) camera.projectionMatrix.set(...lookThroughView(looking.camera, offsets[looking.camera.modelIndex] ?? [0, 0, 0], width, height, area).projection as Parameters<THREE.Matrix4["set"]>);
        else {
          // The orbit target is drawn at the centre of the uncovered area, not of the whole canvas.
          camera.aspect = width / height;
          camera.setViewOffset(width, height, width / 2 - (area.left + area.width / 2), height / 2 - (area.top + area.height / 2), width, height);
          camera.updateProjectionMatrix();
        }
        camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      }
      function relayout() { measureArea(); applyProjection(); updateOverlay(); schedule(); }
      function resize() {
        const box = container!.getBoundingClientRect(); width = Math.max(1, Math.round(box.width)); height = Math.max(1, Math.round(box.height));
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2)); renderer.setSize(width, height, false); relayout();
      }
      function fit() {
        const visible = groups.filter((_, i) => latest.current.models[i]), use = visible.length ? visible : groups;
        const box = new THREE.Box3(); for (const g of use) box.union(new THREE.Box3().setFromCenterAndSize(g.centre.clone().add(g.group.position), g.size));
        const centre = box.getCenter(new THREE.Vector3()), radius = Math.max(1e-3, box.getSize(new THREE.Vector3()).length() / 2);
        // Stand behind the cameras' mean position, looking at the middle; for a ring of inward cameras that is above and outside.
        const mean = new THREE.Vector3(); let n = 0; for (const c of primary?.cameras ?? []) { mean.add(new THREE.Vector3(...c.center)); n++; }
        const away = n ? mean.divideScalar(n).sub(centre) : new THREE.Vector3(); if (away.lengthSq() < 1e-9 * radius * radius) away.set(1, .4, 1);
        away.normalize().add(camera.up.clone().multiplyScalar(.45)).normalize();
        looking = null; measureArea(); setAligned(false); applyProjection();
        // The bounding sphere fills the narrower side of the uncovered area (focal length in pixels from the vertical field).
        const focal = height / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
        const half = Math.min(Math.atan(area.height / 2 / focal), Math.atan(area.width / 2 / focal)), distance = radius / Math.sin(half) * 1.05;
        camera.position.copy(centre).addScaledVector(away, distance); controls.target.copy(centre); camera.lookAt(centre); controls.update(); schedule();
      }
      function lookThrough(target: ReconstructionCamera, pivot?: Vec3) {
        looking = { camera: target }; measureArea(); applyProjection();
        const offset = offsets[target.modelIndex] ?? [0, 0, 0];
        const view = lookThroughView(target, offset, width, height, area), world = new THREE.Matrix4().set(...view.cameraToWorld as Parameters<THREE.Matrix4["set"]>);
        const position = new THREE.Vector3(), quaternion = new THREE.Quaternion(); world.decompose(position, quaternion, new THREE.Vector3());
        camera.position.copy(position); camera.quaternion.copy(quaternion); camera.updateMatrixWorld(true);
        if (pivot) controls.target.set(pivot[0] + offset[0], pivot[1] + offset[1], pivot[2] + offset[2]);
        else {
          const g = groups[target.modelIndex], centre = g ? g.centre.clone().add(g.group.position) : new THREE.Vector3();
          controls.target.copy(new THREE.Vector3(0, 0, -1).applyQuaternion(quaternion).multiplyScalar(Math.max(1e-3, position.distanceTo(centre))).add(position));
        }
        setAligned(true); schedule();
      }
      // The opening view: the chosen camera's pose and intrinsics, orbiting about the scene in front of it. The workspace lays
      // no photograph over it. Without one (no splat bound), Fit, exactly as before.
      function start() { const o = latest.current.opening; if (o) lookThrough(o.camera, o.pivot); else fit(); }
      // The user moving the view leaves the camera: the photograph no longer aligns. Its intrinsics stay until Fit.
      controls.addEventListener("start", () => setAligned(false)); controls.addEventListener("change", schedule);
      let down: { x: number; y: number } | null = null;
      const pointerDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY }; };
      const pointerUp = (e: PointerEvent) => {
        if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) { down = null; return; } down = null;
        const box = canvas.getBoundingClientRect(), ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2((e.clientX - box.left) / box.width * 2 - 1, -(e.clientY - box.top) / box.height * 2 + 1), camera);
        const candidates = pick.filter(p => latest.current.models[p.model]), hit = ray.intersectObjects(candidates.map(p => p.mesh), false)[0];
        const chosen = hit && candidates.find(p => p.mesh === hit.object); if (chosen) latest.current.onSelect(chosen.frameId, chosen.model);
      };
      canvas.addEventListener("pointerdown", pointerDown); canvas.addEventListener("pointerup", pointerUp);
      const observer = new ResizeObserver(resize); observer.observe(container); resize();
      api.current = { fit, start, zoom: factor => { const offset = camera.position.clone().sub(controls.target).multiplyScalar(factor); camera.position.copy(controls.target).add(offset); setAligned(false); schedule(); },
        lookThrough: target => lookThrough(target), viewpoint: () => { camera.updateMatrixWorld(true); return { cameraToWorld: rowMajor(camera.matrixWorld), projection: rowMajor(camera.projectionMatrix), width, height }; }, sync, relayout };
      sync(); start();
      const gl = renderer.getContext(), info = gl.getExtension("WEBGL_debug_renderer_info"), device = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
      status({ phase: "ready", message: "Reconstruction ready", backend: `WebGL · ${/swiftshader|llvmpipe|software/i.test(device) ? "software rendering" : "graphics device"}` });
      teardown = () => {
        splatAbort.abort(); if (splatMesh) { splatMesh.removeFromParent(); splatMesh.dispose(); splatMesh = null; } if (splatEngine) { splatEngine.removeFromParent(); disposeSplatEngine?.(); splatEngine = null; }
        observer.disconnect(); canvas.removeEventListener("pointerdown", pointerDown); canvas.removeEventListener("pointerup", pointerUp); controls.dispose();
        if (raf) cancelAnimationFrame(raf); textures.forEach(t => t.dispose());
        scene.traverse(object => { const o = object as THREE.Mesh; o.geometry?.dispose(); const m = o.material as THREE.Material | THREE.Material[] | undefined; (Array.isArray(m) ? m : m ? [m] : []).forEach(x => x.dispose()); });
        renderer.dispose(); renderer.forceContextLoss(); canvas.remove(); api.current = null;
      };
    })().catch(error => status({ phase: "fallback", message: `3D display unavailable: ${error instanceof Error ? error.message : String(error)}`, backend: "None" }));
    return () => { disposed = true; teardown?.(); };
  }, [props.source]);

  return <div ref={mount} className={props.className} style={{ position: "absolute", inset: 0 }} data-reconstruction-viewport={props.source.receiptId}>
    {rect && props.overlay && <img src={props.overlay.url} alt="" aria-hidden="true" data-photo-overlay="true" style={{ position: "absolute", left: rect.left, top: rect.top, width: rect.width, height: rect.height, opacity: props.overlay.opacity, pointerEvents: "none", zIndex: 2 }} />}
  </div>;
});
