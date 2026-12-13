import Link from "next/link";
import { LEGO_SCENE_ROUTE } from "@/lib/forensics/scene-workspace";
import styles from "./research-scene-workspace.module.css";

/** Entry to the immersive scene workspace. Following it reads the retained archive only; it submits no GPU job and writes nothing. */
export function ResearchSceneWorkbench() {
  return <section aria-label="Retained research scenes" className={styles.launcher}>
    <div className={styles.launcherMark}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10" /></svg></div>
    <div className={styles.launcherCopy}><span className={styles.eyebrow}>FORENSICS / SPATIAL RESEARCH</span><h2>F5 research reconstruction</h2><p>LEGO 30K · 286,285 Gaussians · full SH3 · scene, cameras, comparison and hypothesis modes <span>EXPERIMENTAL / UNQUALIFIED</span></p></div>
    <Link href={LEGO_SCENE_ROUTE} className={styles.launchButton}>Enter the 3D workspace<span aria-hidden="true">↗</span></Link>
  </section>;
}
