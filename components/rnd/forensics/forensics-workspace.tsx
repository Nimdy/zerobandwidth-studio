"use client";

import { useCallback, useEffect, useState } from "react";
import { useAnalystWorkspace } from "./use-analyst-workspace";
import { AnalysisSurface, ComparisonPanel, ContextInspector, EvidencePanel, HistoryPanel } from "./analyst-panels";
import { KnownLineageWorkbench } from "./known-lineage-workbench";
import { CaseReportWorkbench } from "./case-report-workbench";
import { InvestigatorCasePanel, InvestigatorFindingDrawer } from "./investigator-workbench";
import { CoverageMap } from "./coverage-map";
import { DerivedComparison } from "./derived-comparison";
import { ArtifactCreatedNotice, ArtifactNoticeRegion } from "./artifact-created-notice";
import { CaseBrowser, InvestigationHeader, StageNavigation } from "./workspace-chrome";
import { EvidenceRail } from "./evidence-rail";
import { OverviewPanel } from "./investigation-overview";
import { SourceMediaGuidance } from "./evidence-stage";
import { GlassBox } from "./glassbox";
import type { ResearchScenePresence } from "@/lib/forensics/research-scene-types";
import styles from "./analyst-workspace.module.css";

const INSTRUMENT_COMPARE = new Set(["jpeg", "pixel", "videoTiming", "videoInspection", "visualContinuity", "audioInspection"]);

/** A single selection owner. Visited views retain their drafts while hidden; only the selected view is visible
 * and no navigation admits a job. The workspace is organised as Explore → Examine → Interpret → Report. */
export function ForensicsWorkspace({ legoScene = null }: { legoScene?: ResearchScenePresence | null } = {}) {
  const w = useAnalystWorkspace(legoScene);
  const [analysisVisited, setAnalysisVisited] = useState(false);
  const [findingsVisited, setFindingsVisited] = useState(false);
  const [lineageVisited, setLineageVisited] = useState(false);
  const [reportsVisited, setReportsVisited] = useState(false);
  const [browserOpen, setBrowserOpen] = useState(false);
  useEffect(() => { if (w.tab === "reports") setReportsVisited(true); }, [w.tab]);
  useEffect(() => { if (w.tab === "lineage") setLineageVisited(true); }, [w.tab]);
  useEffect(() => { if (w.tab === "findings") setFindingsVisited(true); }, [w.tab]);
  const instrumentCompare = w.tab === "compare" && INSTRUMENT_COMPARE.has(w.tool?.surface ?? "");
  useEffect(() => { if (w.tab === "analyze" || instrumentCompare) setAnalysisVisited(true); }, [w.tab, instrumentCompare]);
  const closeBrowser = useCallback((restoreFocus: boolean) => {
    setBrowserOpen(false);
    if (restoreFocus && typeof document !== "undefined") document.querySelector<HTMLButtonElement>('button[aria-controls="forensics-case-browser"]')?.focus();
  }, []);
  const analyzeEvidence = (evidenceId: string, analyzerId: string, receiptId: string) => { w.chooseEvidence(evidenceId); w.chooseTool(w.tools.find(t => t.analyzerIds.includes(analyzerId))?.id ?? analyzerId); w.openReceipt(receiptId); w.setTab("analyze"); };
  const compareReceipts = (evidenceId: string, sourceReceiptId: string, targetReceiptId: string, analyzerId: string) => { const selectedTool = w.tools.find(t => t.analyzerIds.includes(analyzerId)); w.chooseEvidence(evidenceId); if (selectedTool) w.chooseTool(selectedTool.id); w.setCompareA(sourceReceiptId); w.setCompareB(targetReceiptId); w.setSelectedReceipt(sourceReceiptId); w.setTab("compare"); if (selectedTool?.surface !== "recorded") w.setMessage("Choose the recorded A and B receipts in the instrument’s comparison controls. The displayed table identifies the current selections."); };
  const examine = w.tab === "analyze" || w.tab === "compare";
  return <section aria-label="Forensics Lab" data-workspace="analyst" data-case-id={w.caseId} data-evidence-id={w.evidenceId} data-view={w.tab}
    className={`${styles.workspace} ${!w.railOpen ? styles.railClosed : ""} ${!w.inspectorOpen ? styles.inspectorClosed : ""}`}>
    <InvestigationHeader workspace={w} browserOpen={browserOpen} onToggleBrowser={() => setBrowserOpen(open => !open)} />
    <CaseBrowser workspace={w} open={browserOpen} onClose={closeBrowser} />
    <StageNavigation workspace={w} />
    {/* Always mounted, so a created archive's identity is announced when it arrives. */}
    <ArtifactNoticeRegion>{w.created && <ArtifactCreatedNotice creation={w.created} onDismiss={w.dismissCreated} />}</ArtifactNoticeRegion>
    <div className={styles.body}>
      <EvidenceRail workspace={w} />
      <main aria-label="Primary investigation" className={styles.center}>
        {(w.error || w.message || w.busy) && <div className={styles.messages}>
          {w.error && <div role="alert"><strong>Action unavailable</strong><span>{w.error}</span><button type="button" aria-label="Dismiss error" onClick={() => w.setError(null)}>×</button></div>}
          {w.message && <div role="status"><span>{w.message}</span><button type="button" aria-label="Dismiss notification" onClick={() => w.setMessage(null)}>×</button></div>}
          {w.busy && <p role="status">{w.busy}…</p>}
        </div>}
        <div className={styles.centerScroll} role="tabpanel" aria-labelledby={`Investigation-workspace-${w.tab}`}>
          {examine && <SourceMediaGuidance workspace={w} compare={w.tab === "compare"} />}
          {w.tab === "overview" && <div className={styles.view}><OverviewPanel workspace={w} /></div>}
          {w.tab === "evidence" && <EvidencePanel workspace={w} />}
          {w.tab === "coverage" && <div className={`${styles.panel} ${styles.view}`}><CoverageMap workspace={w} /></div>}
          {w.tab === "compare" && w.detail && <div className={styles.panel}><DerivedComparison workspace={w} /></div>}
          {analysisVisited && <div hidden={w.tab !== "analyze" && !instrumentCompare}><AnalysisSurface workspace={w} /></div>}
          {findingsVisited && w.detail && <div hidden={w.tab !== "findings"} className={`${styles.panel} ${styles.view}`}><InvestigatorCasePanel key={w.caseId} workspace={w} /></div>}
          {lineageVisited && w.detail && <div hidden={w.tab !== "lineage"} className={`${styles.panel} ${styles.view}`}><GlassBox workspace={w} />
            <div className={styles.lineageDeclarations}><KnownLineageWorkbench detail={w.detail} evidenceId={w.evidenceId} pending={!!w.busy} refresh={w.refresh} onSelectEvidence={w.chooseEvidence} onViewReceipt={w.openReceipt} onAcquireManifest={() => w.setTab("evidence")} onExport={w.exportReceipt}
              onAnalyzeEvidence={analyzeEvidence} onCompareReceipts={compareReceipts} /></div></div>}
          {reportsVisited && w.detail && <div hidden={w.tab !== "reports"} className={`${styles.panel} ${styles.view}`}><CaseReportWorkbench key={w.detail.case.id} detail={w.detail} pending={!!w.busy} onCreateReport={w.createCaseReport} onArtifactCreationStart={w.beginArtifactCreation} onArtifactCreated={w.announceArtifact} onViewReceipt={w.openReceipt} onSelectEvidence={w.chooseEvidence} onReopenFinding={w.reopenFinding}
            onAnalyzeEvidence={analyzeEvidence} onCompareReceipts={compareReceipts} /></div>}
          {w.tab === "compare" && !instrumentCompare && <ComparisonPanel workspace={w} />}
          {w.tab === "history" && <HistoryPanel workspace={w} />}
        </div>
      </main>
      {w.inspectorOpen && <ContextInspector workspace={w} />}
    </div>
    {w.findingDraft && <InvestigatorFindingDrawer key={`${w.caseId}:${w.findingDraft.editing?.event.id ?? JSON.stringify(w.findingDraft.selection ?? w.findingDraft.source)}:${w.findingDraft.cite?.receiptId ?? ""}`} workspace={w} />}
    <footer className={styles.statusBar}><span><i aria-hidden="true" />Preserved source → analysis → recorded observation → receipt → finding → report</span><span>{w.cases.length} {w.cases.length === 1 ? "investigation" : "investigations"} · {w.detail?.evidence.length ?? 0} sources · {w.detail?.receipts.length ?? 0} receipts</span><span>No universal authenticity verdict</span></footer>
  </section>;
}
