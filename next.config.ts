import type { NextConfig } from "next";
import GpuWorkerRevisionPlugin from "./scripts/gpu-worker-revision-plugin.cjs";

const nextConfig: NextConfig = {
  devIndicators: false,
  /*
   * THE DGX SPARK SERVES A PRODUCTION BUILD (owner, 2026-09-15). Its launcher
   * builds into the slot not being served (.next/slot-a or .next/slot-b) and
   * then restarts onto it, so a build never runs under the live server. Both
   * are unset everywhere else, and the 5090 keeps `.next` and its type check.
   */
  distDir: process.env.ZB_NEXT_DIST_DIR || ".next",
  typescript: { ignoreBuildErrors: process.env.ZB_NEXT_SKIP_TYPECHECK === "1" },
  experimental: {
    /*
     * NO UPGRADE CHECKS AGAINST THE NPM REGISTRY (owner, 2026-11-23). Next
     * 16.4 defaults this to "security": `next dev` and `next build` then ask
     * registry.npmjs.org for advisories, and the first eligible reminder stops
     * a command a coding agent runs. false turns the reminders and that request
     * off; an upgrade stays a deliberate change to package.json. Telemetry is
     * a separate switch, NEXT_TELEMETRY_DISABLED, set by every launcher.
     */
    agentUpgrade: false,
  },
  webpack(config, { dev, isServer, nextRuntime }) {
    if (dev && isServer && nextRuntime === "nodejs") {
      config.plugins.push(new GpuWorkerRevisionPlugin());
    }
    return config;
  },

  // The audio bridge (lib/audio/analyze.ts) shells out to a librosa venv via
  // execFile. Turbopack's file tracer can't know what that subprocess reads,
  // so it conservatively traces the whole project and emits a benign
  // "whole project traced unintentionally" warning. This app runs locally
  // (next start), not as a standalone/serverless bundle, so the over-trace is
  // harmless — suppress just this one issue so real warnings stay visible.
  turbopack: {
    ignoreIssue: [{ path: "**", title: /unexpected file in NFT list/i }],
  },
};

export default nextConfig;
