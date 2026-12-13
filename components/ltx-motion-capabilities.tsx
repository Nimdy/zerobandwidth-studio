"use client";

import { useState } from "react";
import { Button, Field, Select } from "@/components/ui/primitives";
import { LTX_MOTION_CAPABILITIES, ltxMotionCapabilitiesOn, ltxMotionConfigurationForPackage, ltxPackageRetirementReason, resolveLtxMotionConfiguration, resolveLtxPackageId, type LtxMotionCapability, type LtxMotionConfiguration } from "@/lib/comfy/ltx-package-selection";
import { LTX_RENDER_BUDGETS, ltxRenderSizeRefusal, resolveLtxRenderBudget } from "@/lib/projects/ltx-render-budget";

/** The artist chooses capabilities; only the shared resolver chooses graph IDs. */
export function LtxMotionCapabilities({ packageId, budgetId, projectPackageId, projectBudgetId, canvas, offered: offeredMethods, disabled, onChange }: {
  packageId: string | null; budgetId: string | null;
  /** The shot's canvas. With it, a size its lane cannot render at this geometry is shown unavailable with the reason. */
  canvas?: { width: number; height: number };
  projectPackageId?: string | null; projectBudgetId?: string | null;
  /** The methods this machine renders; absent means only the methods every machine renders. A saved method stays visible either way. */
  offered?: readonly LtxMotionCapability[];
  disabled: boolean;
  onChange: (change: { ltxPackageId: string | null; ltxRenderBudgetId: string | null }) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const exactPackage = packageId ?? projectPackageId ?? resolveLtxPackageId({});
  const stored = ltxMotionConfigurationForPackage(exactPackage);
  const retirementReason = ltxPackageRetirementReason(exactPackage);
  const offered = !!stored && !retirementReason;
  const budget = resolveLtxRenderBudget({ pinnedBudgetId: budgetId, projectBudgetId });
  const config: LtxMotionConfiguration = { capability: stored?.capability ?? "animate", temporal2x: stored?.temporal2x ?? false, outputSize: budget.id === "native" ? "native" : "upscaled" };
  /* The resolver picks the graph; the one size rule (`ltxRenderSizeRefusal`) says whether that graph can render this
   * shot's canvas at that size, the rule admission applies (deploy 212, 2026-11-27). Never a substitute size or graph. */
  function resolveRenderable(next: LtxMotionConfiguration) {
    const resolved = resolveLtxMotionConfiguration(next);
    if (!resolved.ok || !canvas) return resolved;
    const reason = ltxRenderSizeRefusal({ packageId: resolved.packageId, canvas, targetPixels: LTX_RENDER_BUDGETS[next.outputSize === "native" ? "native" : "upscaled-2x"].targetPixels });
    return reason ? { ok: false as const, reason } : resolved;
  }
  function choose(next: LtxMotionConfiguration, explicitMethod = false) {
    if (disabled) return;
    if (!offered && !explicitMethod) { setError("Choose the motion method explicitly before changing its other settings."); return; }
    const resolved = resolveRenderable(next);
    if (!resolved.ok) { setError(`${resolved.reason} Current settings are unchanged.`); return; }
    setError(null);
    onChange({ ltxPackageId: resolved.packageId, ltxRenderBudgetId: next.outputSize === "native" ? "native" : "upscaled-2x" });
  }
  const temporal = resolveLtxMotionConfiguration({ ...config, temporal2x: true });
  const matching = resolveRenderable(config);
  const nativeSize = resolveRenderable({ ...config, outputSize: "native" });
  const upscaledSize = resolveRenderable({ ...config, outputSize: "upscaled" });
  return <section aria-label="Motion capabilities" className="space-y-3">
    <Field label="Motion method"><Select aria-label="Motion method" disabled={disabled} value={offered ? config.capability : ""} onChange={event => choose({ ...config, capability: event.target.value as LtxMotionConfiguration["capability"] }, true)}>
      {!offered && <option value="" disabled>{retirementReason ? "Reference-only Ingredients · retired experiment" : "Unrecognized saved package"}</option>}
      {LTX_MOTION_CAPABILITIES.filter(method => (offeredMethods ?? ltxMotionCapabilitiesOn(null)).includes(method.id) || (offered && method.id === config.capability)).map(method => { const result = resolveLtxMotionConfiguration({ ...config, capability: method.id }); return <option key={method.id} value={method.id} disabled={!result.ok}>{method.label}{!result.ok ? " · unavailable with these settings" : ""}</option>; })}
    </Select></Field>
    <p className="text-xs text-muted">{LTX_MOTION_CAPABILITIES.find(method => method.id === config.capability)?.description}</p>
    <Field label="Output size"><Select aria-label="Motion output size" disabled={disabled || !offered} value={config.outputSize} onChange={event => choose({ ...config, outputSize: event.target.value as LtxMotionConfiguration["outputSize"] })}>
      <option value="native" disabled={!nativeSize.ok}>Native · 960×544{!nativeSize.ok ? " · unavailable" : ""}</option>
      <option value="upscaled" disabled={!upscaledSize.ok}>Upscaled 2× · 1920×1088{!upscaledSize.ok ? " · unavailable" : ""}</option>
    </Select></Field>
    <label className="flex items-center gap-2 text-xs"><input type="checkbox" aria-label="Temporal 2×" checked={config.temporal2x} disabled={disabled || !offered || (!config.temporal2x && !temporal.ok)} onChange={event => choose({ ...config, temporal2x: event.target.checked })} />Temporal 2× · twice the video frames</label>
    {offered && !temporal.ok && <p className="text-xs text-muted">{temporal.reason}</p>}
    {retirementReason && <p role="alert" className="text-xs text-warm">{retirementReason}</p>}
    {!stored && <p role="alert" className="text-xs text-warm">Saved package {exactPackage} is not recognized. Choose a supported method explicitly.</p>}
    {offered && matching.ok && matching.packageId !== exactPackage && <p role="alert" className="text-xs text-warm">The saved package and output size disagree. Choose a size to save the matching package.</p>}
    {offered && !matching.ok && <p role="alert" className="text-xs text-warm">{matching.reason}</p>}
    {error && <p role="alert" className="text-xs text-warm">{error}</p>}
    <Button size="sm" variant="ghost" disabled={disabled || (packageId === null && budgetId === null)} onClick={() => { if (!disabled) { setError(null); onChange({ ltxPackageId: null, ltxRenderBudgetId: null }); } }}>Use project motion defaults</Button>
    <p className="text-xs text-muted">{packageId === null && budgetId === null ? "Using project defaults." : "This shot has its own motion settings."} Save changes or Start render applies this draft.</p>
    <details className="rounded border border-line px-2 py-1"><summary className="focusable cursor-pointer text-xs text-muted">Technical package</summary><p className="mt-2 break-all font-mono text-2xs text-muted">{exactPackage}</p></details>
  </section>;
}
