import type { Metadata } from "next";
import "./globals.css";
import Link from "next/link";
import Script from "next/script";
import { ConnectionStatus } from "@/components/connection-status";
import { NavLinks } from "@/components/nav-links";
import { DirectorBadge } from "@/components/director/director-badge";
import { Monitor } from "@/components/monitor";
import { ImageLightbox } from "@/components/image-lightbox";
import { RadioPlayer } from "@/components/radio-player";
import { ToastHost } from "@/components/toast";
import { ConfirmHost } from "@/components/confirm";
import { CommandPalette, CommandPaletteTrigger } from "@/components/command-palette";
import { ConsoleBackdrop } from "@/components/console-backdrop";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { HeaderHeight } from "@/components/header-height";
import { TipLayer } from "@/components/tip-layer";

export const metadata: Metadata = {
  title: "ZeroBandwidth Studio",
  description: "One platform. Multiple creative worlds. Fully local.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    // suppressHydrationWarning: the no-flash script below mutates data-theme +
    // --color-bg on <html> BEFORE hydration — the sanctioned Next 16 pattern
    // (docs: preventing-flash-before-hydration; its theme example is this exact
    // shape). Without it, a saved midnight theme is a hydration mismatch.
    <html lang="en" className="h-full antialiased" suppressHydrationWarning>
      <head>
        {/*
          THE NO-FLASH SCRIPT, AND IT HAS TO BE `next/script` TO RUN AT ALL.

          This was a bare `<script dangerouslySetInnerHTML>` in <head>, described
          in a comment as the sanctioned pattern. It was not running. Measured
          against the served HTML on 2026-09-01: the theme code appeared ZERO
          times as an executable script tag and once, escaped, inside the RSC
          flight payload -- React 19 does not emit scripts rendered inside a
          component, which is exactly what its console warning says. So a saved
          midnight theme flashed on every single load, which is the one thing
          this script exists to prevent, and the bug was invisible because the
          only symptom is a flicker somebody blames on the browser.

          `beforeInteractive` is injected into the initial HTML by Next itself
          rather than rendered by React, so it executes before first paint. The
          check that matters is not the absence of a warning: it is
          `curl / | grep 'localStorage.getItem("zb-theme")'` returning a real
          script tag.

          It also marks a viewer who folded the project header
          (zb-workspace-header, components/workspace/use-workspace-head.ts), so
          the project page does not draw the full header and then fold it on
          hydration (app/globals.css, data-ws-head-pending).
        */}
        <Script id="zb-no-flash" strategy="beforeInteractive">
          {`(function(){try{var t=localStorage.getItem("zb-theme");if(t==="midnight")document.documentElement.dataset.theme=t;var b=localStorage.getItem("zb-custom-bg");if(b)document.documentElement.style.setProperty("--color-bg",b);var h=localStorage.getItem("zb-workspace-header");if(h==="collapsed")document.documentElement.dataset.zbWsHead=h;}catch(e){}})()`}
        </Script>
      </head>
      <body className="min-h-full flex flex-col">
        <ConsoleBackdrop />
        {/*
          THE APP HEADER (owner, 2026-11-16: "we need to overhaul the header as well ... make sure everything follows
          this branding"). Glass over the page in the projects' language: the studio's light behind the wordmark, a
          signal line along the foot (it carries a running light while the machine renders, app/globals.css zb-hdr),
          the brand line beside the wordmark on a wide screen and under it on hover or focus elsewhere. The chips on
          the right share one glass surface (zb-hdr-chip). Every control is the component it was.
        */}
        <header className="sticky top-0 z-40 bg-bg/85 backdrop-blur-xl supports-[backdrop-filter]:bg-bg/70">
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
            <div className="absolute -left-32 -top-28 h-56 w-[34rem] rounded-full bg-radial from-accent/15 to-transparent blur-2xl" />
            <div className="absolute -right-24 -top-32 h-56 w-[30rem] rounded-full bg-radial from-brand-magenta/10 to-transparent blur-2xl" />
          </div>
          <div aria-hidden="true" className="zb-hdr-signal pointer-events-none absolute inset-x-0 -bottom-px h-[3px] overflow-hidden" />
          <div className="mx-auto flex w-full max-w-[1920px] flex-wrap items-center justify-between gap-x-2 gap-y-2 px-3 py-3 sm:gap-x-3 sm:px-4 xl:flex-nowrap xl:gap-4 xl:px-5">
            <div className="flex shrink-0 items-center gap-2.5 sm:gap-3">
              <DirectorBadge />
              <Link href="/projects" className="group/brand focusable relative flex items-center gap-3 rounded-md">
                <span className="flex flex-col">
                  <span className="text-sm font-semibold leading-none tracking-tight text-fg sm:text-base">
                    Zero<span className="bg-linear-to-r from-accent to-brand-violet bg-clip-text text-transparent">Bandwidth</span>
                  </span>
                  <span className="mt-1.5 text-3xs font-semibold uppercase leading-none tracking-[0.42em] text-accent/80">
                    Studio
                  </span>
                </span>
                {/* The brand line: beside the wordmark where the header has room, under it on hover or focus where it has not. */}
                <span className="hidden max-w-52 border-l border-line/70 pl-3 text-meta leading-snug text-muted min-[1760px]:block">
                  One platform. Multiple creative worlds. <span className="text-fg/90">Fully local.</span>
                </span>
                <span aria-hidden="true" className="zb-hdr-tip pointer-events-none absolute left-0 top-full z-50 mt-3 w-max max-w-[calc(100vw-2rem)] translate-y-1 rounded-full px-3 py-1.5 text-meta text-muted opacity-0 transition duration-200 group-hover/brand:translate-y-0 group-hover/brand:opacity-100 group-focus-visible/brand:translate-y-0 group-focus-visible/brand:opacity-100 motion-reduce:translate-y-0 motion-reduce:transition-none min-[1760px]:hidden">
                  One platform. Multiple creative worlds. <span className="text-fg/90">Fully local.</span>
                </span>
              </Link>
            </div>
            <div className="order-last flex w-full justify-center xl:order-none xl:w-auto">
              <NavLinks />
            </div>
            <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5 sm:gap-2.5">
              <CommandPaletteTrigger />
              <Monitor />
              <ConnectionStatus />
              <ThemeSwitcher />
            </div>
          </div>
        </header>
        {/* Writes the header's measured height to --header-h, which the pinned tabs and panels sit under. */}
        <HeaderHeight />
        {/* The sticky header occupies its actual row height; pb (--page-end, 4rem) clears the fixed radio transport, and a held column reads the same variable. */}
        <main className="mx-auto w-full max-w-[1920px] flex-1 px-5 pb-(--page-end) pt-8">
          {children}
        </main>
        <ImageLightbox />
        <RadioPlayer />
        <TipLayer />
        <ToastHost />
        <ConfirmHost />
        <CommandPalette />
      </body>
    </html>
  );
}
