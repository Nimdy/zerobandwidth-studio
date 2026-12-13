"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { actualSizeView, fitView, focusNativeRegion, nativePointInView, nativeRegionBetween, validNativeRegion, ORIENTATION_LABELS, orientationMatrix, orientedSize, pixelAt, rawPoint, zoomAbout, type NativeImageRegion, type Orientation, type View } from "./image-viewer-geometry";
import styles from "./image-viewer.module.css";

export interface ImageViewerProps {
  /** Governed display derivative with the same pixel dimensions as the native raster. */
  src: string; width: number; height: number; alt: string;
  /** Declared EXIF orientation and where it was read; null when none was inspected. */
  orientation: Orientation | null; orientationSource?: string;
  onError?: () => void;
  onAddRegion?: (region: NativeImageRegion) => void;
  focusRegion?: { token: string; region: NativeImageRegion } | null;
}

/** Large zoom/pan viewer for one governed display image. Display only: the cursor
 * readout names native raster coordinates, never a measured pixel value. */
export function ImageViewer({ src, width, height, alt, orientation, orientationSource, onError, onAddRegion, focusRegion }: ImageViewerProps) {
  const viewport = useRef<HTMLDivElement>(null), drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 }), [view, setView] = useState<View>({ scale: 1, x: 0, y: 0 });
  const [oriented, setOriented] = useState(false), [pointer, setPointer] = useState<{ x: number; y: number } | null>(null), [fitted, setFitted] = useState(false);
  const [selecting, setSelecting] = useState(false), [region, setRegion] = useState<NativeImageRegion | null>(null);
  const [regionDraft,setRegionDraft]=useState({x:"",y:"",width:"",height:""}),[regionDirty,setRegionDirty]=useState(false),[regionError,setRegionError]=useState("");
  const regionDrag = useRef<{id:number; start:{x:number;y:number}} | null>(null), appliedFocus = useRef("");
  const applied: Orientation = oriented && orientation ? orientation : 1;
  const box = orientedSize(width, height, applied);
  // Keep the pointer in the same inner viewport coordinates as the stage.
  // Derive its pixel from the current view, including keyboard/drag changes.
  const raw = pointer ? rawPoint((pointer.x - view.x) / view.scale, (pointer.y - view.y) / view.scale, width, height, applied) : null;
  const pixel = raw ? pixelAt(raw.x, raw.y, width, height) : null;
  const fit = useCallback(() => setView(fitView(box.width, box.height, size.width, size.height)), [box.width, box.height, size.width, size.height]);

  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure); observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // Refit when the image, its displayed orientation or a first real measurement changes.
  useEffect(() => { setFitted(false); }, [src, applied]);
  useEffect(() => { if (!fitted && size.width > 0 && size.height > 0) { fit(); setFitted(true); } }, [fitted, size.width, size.height, fit]);
  useEffect(() => { setRegion(null); regionDrag.current=null; appliedFocus.current=""; }, [src]);
  useEffect(()=>{setRegionDraft(region?{x:String(region.left),y:String(region.top),width:String(region.right-region.left),height:String(region.bottom-region.top)}:{x:"",y:"",width:"",height:""});setRegionDirty(false);setRegionError("");},[region]);
  useEffect(() => {
    if (!focusRegion || focusRegion.token===appliedFocus.current || size.width<=0 || size.height<=0 || !validNativeRegion(focusRegion.region,width,height)) return;
    appliedFocus.current=focusRegion.token; setRegion({...focusRegion.region}); setSelecting(false); setView(focusNativeRegion(focusRegion.region,width,height,applied,size.width,size.height)); setFitted(true);
  }, [focusRegion,src,width,height,applied,size.width,size.height]);
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const point = { x: event.clientX - rect.left - element.clientLeft, y: event.clientY - rect.top - element.clientTop };
      setPointer(point);
      setView(old => zoomAbout(old, old.scale * Math.exp(-event.deltaY * 0.0015), point.x, point.y));
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, []);

  function locate(clientX: number, clientY: number) {
    const element = viewport.current;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    setPointer({ x: clientX - rect.left - element.clientLeft, y: clientY - rect.top - element.clientTop });
  }
  function rawAt(clientX:number,clientY:number) { const element=viewport.current; if(!element)return null; const r=element.getBoundingClientRect(); return nativePointInView(clientX-r.left-element.clientLeft,clientY-r.top-element.clientTop,view,width,height,applied); }
  function applyRegionDraft(){const values=Object.values(regionDraft);if(values.some(v=>! /^(0|[1-9][0-9]*)$/.test(v))){setRegionError("Use nonnegative integer pixel edges and positive width/height. The existing selection remains unchanged.");return;}const [x,y,w,h]=[regionDraft.x,regionDraft.y,regionDraft.width,regionDraft.height].map(Number),candidate={left:x,top:y,right:x+w,bottom:y+h};if(!validNativeRegion(candidate,width,height)){setRegionError("The entire region must fit the original stored raster; no clipping or substitute region is applied.");return;}setRegion(candidate);setRegionDirty(false);setRegionError("");}
  const zoomCentre = (factor: number) => setView(old => zoomAbout(old, old.scale * factor, size.width / 2, size.height / 2));
  function key(event: KeyboardEvent) {
    const pan: Record<string, [number, number]> = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] };
    if (event.key === "+" || event.key === "=") zoomCentre(1.25);
    else if (event.key === "-") zoomCentre(0.8);
    else if (event.key === "0") fit();
    else if (event.key === "1") setView(actualSizeView(box.width, box.height, size.width, size.height));
    else if (pan[event.key]) setView(old => ({ ...old, x: old.x + pan[event.key][0], y: old.y + pan[event.key][1] }));
    else return;
    event.preventDefault();
  }
  const matrix = orientationMatrix(width, height, applied);
  return <section className={styles.viewer} aria-label="Image viewer">
    <div className={styles.toolbar}>
      <div className={styles.zoom}>
        <button type="button" onClick={fit} aria-label="Fit image to view">Fit</button>
        <button type="button" onClick={() => setView(actualSizeView(box.width, box.height, size.width, size.height))} aria-label="Actual size, one image pixel per screen pixel">1:1</button>
        <button type="button" onClick={() => zoomCentre(0.8)} aria-label="Zoom out">−</button>
        <output aria-label="Zoom level">{Math.round(view.scale * 1000) / 10}%</output>
        <button type="button" onClick={() => zoomCentre(1.25)} aria-label="Zoom in">+</button>
      </div>
      {onAddRegion && <div className={styles.zoom}><button type="button" aria-pressed={selecting} onClick={()=>{setSelecting(v=>!v);regionDrag.current=null;}}>{selecting?"Pan image":"Select image region"}</button><button type="button" disabled={!region||regionDirty} onClick={()=>{if(region&&!regionDirty)onAddRegion({...region});}}>Add finding at image region</button></div>}
      {orientation && orientation !== 1
        ? <label className={styles.orientation}><input type="checkbox" checked={oriented} onChange={event => setOriented(event.target.checked)} /> Apply declared EXIF orientation {orientation} for display ({ORIENTATION_LABELS[orientation]})</label>
        : <span className={styles.muted}>{orientation === 1 ? "Declared EXIF orientation 1: shown as stored" : "No orientation declaration inspected; shown as stored"}</span>}
    </div>
    <div ref={viewport} className={styles.viewport} tabIndex={0} aria-label={`${alt}. Drag to pan, scroll or use + and − to zoom, 0 to fit, 1 for actual size.`}
      onKeyDown={key}
      onPointerDown={event => { if(selecting){const start=rawAt(event.clientX,event.clientY);if(start&&start.x>=0&&start.y>=0&&start.x<=width&&start.y<=height){regionDrag.current={id:event.pointerId,start};setRegion(null);}}else drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY }; event.currentTarget.setPointerCapture?.(event.pointerId); }}
      onPointerMove={event => {
        const selection=regionDrag.current;
        if(selection&&selection.id===event.pointerId){const end=rawAt(event.clientX,event.clientY);if(end)setRegion(nativeRegionBetween(selection.start,end,width,height));locate(event.clientX,event.clientY);return;}
        const active = drag.current;
        if (active && active.id === event.pointerId) { const dx = event.clientX - active.x, dy = event.clientY - active.y; drag.current = { ...active, x: event.clientX, y: event.clientY }; setView(old => ({ ...old, x: old.x + dx, y: old.y + dy })); }
        locate(event.clientX, event.clientY);
      }}
      onPointerUp={event => { if (drag.current?.id === event.pointerId) drag.current = null; if(regionDrag.current?.id===event.pointerId){const end=rawAt(event.clientX,event.clientY);if(end)setRegion(nativeRegionBetween(regionDrag.current.start,end,width,height));regionDrag.current=null;} }}
      onPointerCancel={()=>{drag.current=null;regionDrag.current=null;}}
      onPointerLeave={() => setPointer(null)}>
      <div className={styles.stage} style={{ width: box.width, height: box.height, transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}>
        <img src={src} alt={alt} width={width} height={height} draggable={false} onError={onError} className={view.scale >= 4 ? styles.pixelated : undefined}
          style={{ width, height, transform: applied === 1 ? undefined : `matrix(${matrix.join(", ")})` }} />
        {region && <svg className={styles.regionOverlay} width={width} height={height} viewBox={`0 0 ${width} ${height}`} style={{transform:applied===1?undefined:`matrix(${matrix.join(", ")})`}} aria-label="Selected native image region"><rect x={region.left} y={region.top} width={region.right-region.left} height={region.bottom-region.top} vectorEffect="non-scaling-stroke" /></svg>}
      </div>
    </div>
    {onAddRegion&&region&&<details className={styles.adjust}><summary>Adjust native selection coordinates</summary><div>{(["x","y","width","height"]as const).map(field=><label key={field}>{field}<input aria-label={`Image region ${field}`} inputMode="numeric" maxLength={12} value={regionDraft[field]} onChange={e=>{setRegionDraft(old=>({...old,[field]:e.target.value}));setRegionDirty(true);setRegionError("");}}/></label>)}<button type="button" onClick={applyRegionDraft}>Apply native region</button><button type="button" onClick={()=>{setRegionDraft({x:String(region.left),y:String(region.top),width:String(region.right-region.left),height:String(region.bottom-region.top)});setRegionDirty(false);setRegionError("");}}>Discard coordinate edits</button></div><p>Stored-raster integer pixel edges, independent of zoom and declared EXIF display orientation. This edits a human annotation, not a measurement.</p>{regionError&&<p role="alert">{regionError}</p>}</details>}
    <div className={styles.readout} aria-live="polite">
      <span>{pixel ? <>Native pixel <strong>x {pixel.x} · y {pixel.y}</strong> (stored raster coordinates)</> : "Point at the image for its native pixel position"}</span>
      <span>Stored raster {width} × {height}{applied !== 1 ? ` · displayed ${box.width} × ${box.height} with EXIF orientation ${applied} applied` : " · displayed as stored"}{orientationSource ? ` · orientation from ${orientationSource}` : ""}</span>
      {region && <span>Native region [{region.left}, {region.right}) × [{region.top}, {region.bottom}) · pixel edges, right/bottom exclusive · human selection, no pixel measurement</span>}
    </div>
  </section>;
}
