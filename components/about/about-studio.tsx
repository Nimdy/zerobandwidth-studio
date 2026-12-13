"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import {
  ABOUT_CREDIT_GROUPS,
  ABOUT_FEATURED,
  ABOUT_GLASS_BOX,
  ABOUT_LINKS,
  type AboutCredit,
} from "@/lib/about/about-credits";
import { EMPTY_ABOUT_STUDIO, type AboutStudioSnapshot } from "@/lib/about/about-studio-data";
import { UNDECLARED_STUDIO_LICENCE, type StudioLicenceNotice } from "@/lib/about/studio-licence";
import { Icon } from "@/components/ui/icon";
import { PANEL_2 } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import { AboutMonitor, AboutSignalBars, AboutWall } from "@/components/about/about-wall";
import { AboutNumbers, useAboutMachine } from "@/components/about/about-numbers";
import { AboutPipeline } from "@/components/about/about-pipeline";
import { AboutReceipt } from "@/components/about/about-receipt";
import { AboutLicence } from "@/components/about/about-licence";

/**
 * THE ABOUT PAGE (owner, 2026-11-16): a thank-you for downloading and playing with the studio, why it was made ("to
 * help others learn about AI generative models and how they work ... showing how the magic works without black
 * boxes"), links to zerobandwidth.com and the owner's GitHub, and as much credit as can be given to the projects it
 * stands on, LTX-2.5 and ComfyUI first.
 *
 * ITS FINAL POLISH, A FLEX PAGE (owner, 2026-11-16: "noticed width and stuff could be updated.. and make it just
 * cutting edge... just stupid like oh thats cool its a about page a flex page"). Full width, made of the studio's own
 * work, top to bottom:
 *   1. the thanks over a wall of this studio's real stills, the latest real take playing on a monitor beside it;
 *   2. the studio in numbers, live: projects, stills, clips, final cuts, footage, models and the machine;
 *   3. why it was made;
 *   4. how the magic works: eight steps, each with its model and what goes in and comes out, held in a panel as the
 *      page scrolls;
 *   5. one real receipt of a finished take, and where to look inside: receipts, the R&D Lab, Train and the
 *      Forensics Lab;
 *   6. the credits, as a wall of respect;
 *   7. the sign-off, with the licence block (components/about/about-licence.tsx): the licence this copy declares and
 *      no other, where its source is, and how to reach the project without an email address.
 * The studio's work comes from the server's read-only read of the projects (app/about/page.tsx) and the machine from
 * the routes the header already reads; with no projects every part says so in its own still way. Motion is CSS
 * (app/globals.css, zb-about-*) plus a playing take and rolling numbers, and all of it stops under
 * prefers-reduced-motion.
 *
 * A client component because it reads a named surface (PANEL_2) from the client primitives module: in a server
 * component that arrives as a client reference and the class attribute held a thrown-error stub instead of the surface
 * (deploy 68, 2026-11-16; tests/server-components-read-no-client-class-constants.test.mjs).
 */

const EXTERNAL = { target: "_blank", rel: "noopener noreferrer" } as const;

/** The page's width: wide, with real gutters, and a 16px gutter on a phone. */
const WRAP = "mx-auto w-full max-w-[1760px] px-4 sm:px-8 xl:px-14";

const PRIMARY_CTA = "focusable inline-flex items-center justify-center gap-2 rounded-full bg-accent px-6 py-3 text-sm font-semibold text-bg shadow-[0_10px_40px_-12px_var(--color-accent)] transition hover:brightness-110";
const GLASS_CTA = "zb-about-glass focusable inline-flex items-center justify-center gap-2 rounded-full px-6 py-3 text-sm font-semibold text-fg transition hover:text-accent";

function OutLink({ href, children, className }: { href: string; children: ReactNode; className: string }) {
  return (
    <a href={href} {...EXTERNAL} className={className}>
      {children}
      <Icon name="external" size={14} className="shrink-0 opacity-70" />
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

function SectionHead({ id, kicker, title, blurb, className }: { id: string; kicker: string; title: ReactNode; blurb?: ReactNode; className?: string }) {
  return (
    <header className={cn("zb-about-reveal max-w-4xl", className)}>
      <p className="flex items-center gap-3 text-meta font-semibold uppercase tracking-[0.35em] text-accent">
        <span aria-hidden="true" className="h-px w-10 bg-linear-to-r from-accent to-transparent" />
        {kicker}
      </p>
      <h2 id={id} className="mt-5 text-balance text-4xl font-semibold leading-[1.02] tracking-tight sm:text-6xl 2xl:text-7xl">{title}</h2>
      {blurb && <p className="mt-6 max-w-3xl text-lg leading-relaxed text-muted sm:text-xl">{blurb}</p>}
    </header>
  );
}

const GRADIENT_TEXT = "bg-linear-to-r from-accent via-brand-violet to-brand-magenta bg-clip-text text-transparent";

function FeaturedCredit({ credit, tone }: { credit: AboutCredit; tone: "accent" | "magenta" }) {
  const glow = tone === "accent" ? "from-accent/40 via-accent-soft/15" : "from-brand-magenta/40 via-brand-violet/15";
  return (
    <a
      href={credit.url}
      {...EXTERNAL}
      data-about-credit={credit.name}
      className="zb-about-glass zb-about-reveal focusable group relative isolate flex min-h-[22rem] flex-col justify-between overflow-hidden rounded-[2rem] p-8 transition duration-500 hover:-translate-y-1 hover:shadow-[0_40px_90px_-40px_var(--color-accent)] sm:p-12 motion-reduce:hover:translate-y-0"
    >
      <div aria-hidden="true" className={cn("pointer-events-none absolute -right-32 -top-32 -z-10 size-[28rem] rounded-full bg-radial to-transparent opacity-70 blur-2xl transition-opacity duration-700 group-hover:opacity-100", glow)} />
      <span aria-hidden="true" className="pointer-events-none absolute -bottom-[0.18em] right-6 -z-10 select-none font-semibold leading-none tracking-tighter text-fg/[0.04] [font-size:clamp(7rem,14vw,15rem)]">{credit.name}</span>
      <div>
        <p className="text-meta font-semibold uppercase tracking-[0.3em] text-muted">{credit.by}</p>
        <h3 className="mt-3 flex items-center gap-4 text-5xl font-semibold tracking-tighter sm:text-7xl 2xl:text-8xl">
          <span className={tone === "accent" ? "bg-linear-to-r from-fg to-accent bg-clip-text text-transparent" : "bg-linear-to-r from-fg to-brand-magenta bg-clip-text text-transparent"}>{credit.name}</span>
          <Icon name="external" size={22} className="shrink-0 text-muted transition-transform duration-300 group-hover:-translate-y-1 group-hover:translate-x-1 group-hover:text-accent" />
        </h3>
        <p className="mt-6 max-w-xl text-lg leading-relaxed text-fg/85">{credit.role}</p>
      </div>
      <p className="mt-10 truncate font-mono text-sm text-accent">{credit.url.replace(/^https:\/\//, "")}</p>
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

function CreditCard({ credit }: { credit: AboutCredit }) {
  return (
    <li className="min-w-0">
      <a
        href={credit.url}
        {...EXTERNAL}
        data-about-credit={credit.name}
        className={cn(PANEL_2, "focusable group relative isolate flex h-full flex-col overflow-hidden p-5 transition duration-300 hover:-translate-y-0.5 hover:border-accent/60 hover:shadow-[0_24px_60px_-34px_var(--color-accent)] motion-reduce:hover:translate-y-0")}
      >
        <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-px origin-left scale-x-0 bg-linear-to-r from-accent via-brand-violet to-brand-magenta transition-transform duration-500 group-hover:scale-x-100" />
        <span aria-hidden="true" className="pointer-events-none absolute -right-16 -top-16 -z-10 size-40 rounded-full bg-radial from-accent/20 to-transparent opacity-0 blur-2xl transition-opacity duration-500 group-hover:opacity-100" />
        <span className="flex items-start justify-between gap-3">
          <span className="text-lg font-semibold leading-tight tracking-tight text-fg">{credit.name}</span>
          <Icon name="external" size={13} className="mt-1 shrink-0 text-muted transition-colors group-hover:text-accent" />
        </span>
        <span className="mt-1 text-meta uppercase tracking-[0.18em] text-muted">{credit.by}</span>
        <span className="mt-3 text-sm leading-relaxed text-fg/80">{credit.role}</span>
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    </li>
  );
}

const GLASS_BOX_ICONS = ["list", "activity", "user", "search"] as const;

/** Every name the page credits, run past in outline type ahead of the credits. Decoration; the credits below are the links. */
function NameTicker() {
  const names = [...ABOUT_FEATURED, ...ABOUT_CREDIT_GROUPS.flatMap((group) => group.credits)].map((credit) => credit.name);
  const run = names.map((name, at) => (
    <span key={`${name}-${at}`} className="flex shrink-0 items-center gap-10">
      <span className={at % 3 === 0 ? "zb-about-outline" : "text-fg/15"}>{name}</span>
      <span className="size-2 rounded-full bg-accent/50" />
    </span>
  ));
  return (
    <div aria-hidden="true" className="overflow-hidden border-y border-line/60 py-6 [mask-image:linear-gradient(90deg,transparent,black_8%,black_92%,transparent)]">
      <div className="zb-about-marquee flex w-max items-center gap-10 text-5xl font-semibold tracking-tighter sm:text-7xl" style={{ animationDuration: "120s" }}>
        {run}{run}
      </div>
    </div>
  );
}

export function AboutStudio({ studio = EMPTY_ABOUT_STUDIO, licence = UNDECLARED_STUDIO_LICENCE }: { studio?: AboutStudioSnapshot; licence?: StudioLicenceNotice }) {
  const machine = useAboutMachine();
  const stills = studio.frames.filter((frame) => frame.kind === "still").length;
  const wallWords = studio.source === "unavailable"
    ? "The film behind this page is blank: the projects could not be read just now."
    : studio.frames.length > 0
      ? `Behind this page: ${stills > 0 ? `${stills} ${stills === 1 ? "still" : "stills"}` : `${studio.frames.length} board ${studio.frames.length === 1 ? "sketch" : "sketches"}`} from your own projects, made on this machine.`
      : "Behind this page: blank film, waiting for your first still.";
  return (
    <article data-about-page className="-mx-5 -mt-8 overflow-x-clip">
      {/* ── 1. Thank you ──────────────────────────────────────────────────────────────────────────────────────── */}
      <section aria-labelledby="about-title" className="relative isolate flex flex-col justify-center overflow-hidden lg:min-h-[min(calc(100svh-var(--header-h)),68rem)]">
        <AboutWall frames={studio.frames} />
        <div className={cn(WRAP, "grid items-center gap-12 py-16 sm:py-24 xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] xl:gap-14")}>
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-x-4 gap-y-2 text-meta font-semibold uppercase tracking-[0.35em] text-accent">
              About
              <span className="zb-about-glass inline-flex items-center gap-2 rounded-full px-3 py-1.5 normal-case tracking-normal text-fg/90">
                <span aria-hidden="true" className="zb-about-pulse size-1.5 rounded-full bg-good shadow-[0_0_8px_var(--color-good)]" />
                Fully local{machine.host ? ` on ${machine.host}` : ""}{machine.gpu ? ` · ${machine.gpu}` : ""}
              </span>
            </p>
            <h1 id="about-title" className="mt-7 font-semibold tracking-tight">
              <span className="block text-2xl leading-tight text-fg/80 sm:text-4xl">Thank you for downloading</span>
              <span className="zb-about-wordmark block w-fit pb-[0.06em] text-[clamp(2.25rem,9.5vw,8.5rem)] leading-[0.95] tracking-tighter xl:text-[min(5.6vw,8.75rem)]">ZeroBandwidth</span>
              <span className="zb-about-outline block w-fit text-[clamp(2.25rem,9.5vw,8.5rem)] leading-[0.95] tracking-tighter xl:text-[min(5.6vw,8.75rem)]">Studio.</span>
            </h1>
            <p className="mt-8 text-xl font-semibold tracking-tight text-fg sm:text-3xl">
              One platform. Multiple creative worlds. <span className={GRADIENT_TEXT}>Fully local.</span>
            </p>
            <p className="mt-5 max-w-2xl text-lg leading-relaxed text-fg/85 sm:text-xl">
              And thank you for playing with it. I made this studio to help people learn how generative AI models really
              work, by showing how the magic happens, with no black boxes.
            </p>
            <div className="mt-10 flex flex-wrap items-center gap-3">
              <OutLink href={ABOUT_LINKS.site} className={PRIMARY_CTA}>zerobandwidth.com</OutLink>
              <OutLink href={ABOUT_LINKS.github} className={GLASS_CTA}>GitHub</OutLink>
              <a href="#about-how" className="focusable inline-flex items-center gap-2 rounded-full px-4 py-3 text-sm font-semibold text-fg/80 transition hover:text-accent">
                See how it works <span aria-hidden="true">↓</span>
              </a>
            </div>
            <p className="mt-10 flex items-center gap-3 text-meta uppercase tracking-[0.25em] text-muted">
              <span aria-hidden="true" className="h-px w-8 bg-line-strong" />
              {wallWords}
            </p>
          </div>
          <AboutMonitor take={studio.latestTake} still={studio.frames.find((frame) => frame.kind === "still") ?? null} />
        </div>
      </section>

      {/* ── 2. The studio in numbers ─────────────────────────────────────────────────────────────────────────── */}
      <section aria-labelledby="about-numbers" className={cn(WRAP, "grid gap-8 py-16 sm:gap-12 sm:py-24 xl:grid-cols-[minmax(0,4fr)_minmax(0,8fr)] xl:gap-16")}>
        <SectionHead
          id="about-numbers"
          kicker="The studio in numbers"
          title={<>Your studio, <span className={GRADIENT_TEXT}>counted live.</span></>}
          blurb="Read from your projects as this page opened, and from the machine they run on."
          className="xl:pt-6"
        />
        <div className="min-w-0"><AboutNumbers studio={studio} machine={machine} /></div>
      </section>

      {/* ── 3. Why ───────────────────────────────────────────────────────────────────────────────────────────── */}
      <section aria-labelledby="about-why" className="relative isolate overflow-hidden py-16 sm:py-28">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 [mask-image:linear-gradient(to_bottom,transparent,black_18%,black_82%,transparent)]">
          <div className="zb-about-aurora absolute -left-1/4 top-0 h-full w-[60%] rounded-full bg-radial from-brand-violet/20 to-transparent blur-3xl" />
          <div className="absolute inset-0 bg-[linear-gradient(to_right,var(--color-line)_1px,transparent_1px),linear-gradient(to_bottom,var(--color-line)_1px,transparent_1px)] [background-size:64px_64px] opacity-20 [mask-image:radial-gradient(ellipse_at_30%_50%,black_10%,transparent_70%)]" />
        </div>
        <div className={cn(WRAP, "grid gap-12 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)] lg:gap-20")}>
          <header className="zb-about-reveal">
            <p className="flex items-center gap-3 text-meta font-semibold uppercase tracking-[0.35em] text-accent">
              <span aria-hidden="true" className="h-px w-10 bg-linear-to-r from-accent to-transparent" />
              Why I made it
            </p>
            <h2 id="about-why" className="mt-6 text-5xl font-semibold leading-[0.98] tracking-tighter sm:text-7xl 2xl:text-[7.5rem]">
              Show the magic.<br /><span className={GRADIENT_TEXT}>Hide nothing.</span>
            </h2>
          </header>
          <div className="space-y-7 self-end text-xl leading-relaxed sm:text-2xl">
            <p className="zb-about-ink text-fg/85">
              Generative models can feel like magic: you type a sentence and a picture, a song or a video appears. I
              wanted a place where you can see how that actually happens.
            </p>
            <p className="zb-about-ink text-fg/85">
              ZeroBandwidth Studio runs open models on your own machine and shows its work at every step: the words
              each model received, the graph that ran, the seed, the settings and what came out. Change one thing,
              render again, and see exactly what that one thing did.
            </p>
            <p className="text-muted">That is how I learned. I hope it helps you learn too.</p>
            <p className="flex items-center gap-3 font-semibold text-accent">
              <span aria-hidden="true" className="h-px w-8 bg-accent" />
              ZeroBandwidth
            </p>
          </div>
        </div>
      </section>

      {/* ── 4. How the magic works ───────────────────────────────────────────────────────────────────────────── */}
      <section id="about-how" aria-labelledby="about-how-title" className={cn(WRAP, "scroll-mt-(--sticky-top) py-16 sm:py-24")}>
        <SectionHead
          id="about-how-title"
          kicker="How the magic works"
          title={<>Eight steps from an idea <span className={GRADIENT_TEXT}>to a film.</span></>}
          blurb="Every piece walks the same path, and every step is done by a model or a tool you can name, open and read about. This is what really happens at each one."
        />
        <div className="mt-12 sm:mt-16"><AboutPipeline studio={studio} /></div>
      </section>

      {/* ── 5. One real receipt, and where to look inside ───────────────────────────────────────────────────────── */}
      <section aria-labelledby="about-receipt" className={cn(WRAP, "py-16 sm:py-24")}>
        <SectionHead
          id="about-receipt"
          kicker="No black boxes"
          title={<>Read one <span className={GRADIENT_TEXT}>real receipt.</span></>}
          blurb="The studio keeps a receipt for every render: the exact graph that ran, its seeds, its model files and the words it was given. Here are a few lines of one, read from your studio as this page opened."
        />
        <div className="zb-about-reveal mt-10 sm:mt-14"><AboutReceipt take={studio.receiptTake} /></div>

        <header className="zb-about-reveal mt-20 max-w-3xl sm:mt-28">
          <h3 id="about-inside" className="text-3xl font-semibold tracking-tight sm:text-5xl">Open it up and look</h3>
          <p className="mt-4 text-lg leading-relaxed text-muted">These are the places the studio shows you what it did and why, so nothing has to be taken on faith.</p>
        </header>
        <ul aria-labelledby="about-inside" className="mt-10 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {ABOUT_GLASS_BOX.map((entry, index) => (
            <li key={entry.href} className="zb-about-reveal min-w-0">
              <Link
                href={entry.href}
                className="zb-about-glass focusable group relative isolate flex h-full flex-col md:min-h-[18rem] overflow-hidden rounded-[1.75rem] p-7 transition duration-500 hover:-translate-y-1 hover:shadow-[0_40px_80px_-44px_var(--color-accent)] motion-reduce:hover:translate-y-0"
              >
                <span aria-hidden="true" className="pointer-events-none absolute -bottom-10 -right-10 -z-10 size-48 rounded-full bg-radial from-accent/25 to-transparent opacity-40 blur-2xl transition-opacity duration-500 group-hover:opacity-100" />
                <span className="flex items-center justify-between">
                  <span aria-hidden="true" className="grid size-12 place-items-center rounded-2xl bg-accent/10 text-accent ring-1 ring-accent/30 transition group-hover:bg-accent group-hover:text-bg">
                    <Icon name={GLASS_BOX_ICONS[index % GLASS_BOX_ICONS.length]} size={20} />
                  </span>
                  <span aria-hidden="true" className="zb-about-outline font-mono text-5xl font-semibold">{String(index + 1).padStart(2, "0")}</span>
                </span>
                <h4 className="mt-10 text-2xl font-semibold leading-tight tracking-tight">{entry.title}</h4>
                <p className="mt-3 flex-1 text-base leading-relaxed text-fg/75">{entry.words}</p>
                <span className="mt-8 inline-flex items-center gap-1.5 text-sm font-semibold text-accent">
                  {entry.link} <span aria-hidden="true" className="transition-transform group-hover:translate-x-1">→</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      {/* ── 6. Credit ────────────────────────────────────────────────────────────────────────────────────────── */}
      <section aria-labelledby="about-credits" className="py-16 sm:py-24">
        <NameTicker />
        <div className={cn(WRAP, "mt-16 sm:mt-24")}>
          <SectionHead
            id="about-credits"
            kicker="Much respect"
            title={<>Built on the shoulders <span className={GRADIENT_TEXT}>of giants.</span></>}
            blurb="None of this exists without the people who build these models and tools and share them in the open. Thank you."
          />
          <div className="mt-12 grid gap-5 sm:mt-16 lg:grid-cols-2">
            {ABOUT_FEATURED.map((credit, index) => (
              <FeaturedCredit key={credit.name} credit={credit} tone={index === 0 ? "accent" : "magenta"} />
            ))}
          </div>
          <div className="mt-16 space-y-14 sm:mt-20 sm:space-y-16">
            {ABOUT_CREDIT_GROUPS.map((group) => (
              <section key={group.id} aria-labelledby={`about-credits-${group.id}`} className="zb-about-reveal grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,3fr)] lg:gap-12">
                <header className="min-w-0">
                  <p aria-hidden="true" className="font-mono text-meta text-accent">{String(group.credits.length).padStart(2, "0")} credited</p>
                  <h3 id={`about-credits-${group.id}`} className="mt-2 text-3xl font-semibold tracking-tight">{group.title}</h3>
                  <p className="mt-3 max-w-sm text-base leading-relaxed text-muted">{group.blurb}</p>
                </header>
                <ul className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
                  {group.credits.map((credit) => <CreditCard key={credit.name} credit={credit} />)}
                </ul>
              </section>
            ))}
          </div>
        </div>
      </section>

      {/* ── 7. Sign-off ──────────────────────────────────────────────────────────────────────────────────────── */}
      <section aria-label="Thank you" className="relative isolate overflow-hidden py-20 text-center sm:py-28">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
          <div className="absolute inset-0 bg-radial from-brand-violet/25 via-accent/5 to-transparent" />
          <div className="absolute inset-x-0 top-0 h-px bg-linear-to-r from-transparent via-accent/60 to-transparent" />
        </div>
        <div className={WRAP}>
          <AboutSignalBars count={44} className="mx-auto mb-12 h-20 justify-center" />
          <p className="zb-about-reveal mx-auto max-w-5xl text-balance text-3xl font-semibold leading-tight tracking-tight sm:text-5xl 2xl:text-6xl">
            And to everyone who shares models, nodes, workflows and research in the open:{" "}
            <span className={GRADIENT_TEXT}>this studio exists because you did.</span>
          </p>
          <AboutLicence notice={licence} />
          <div className="mt-10 flex flex-wrap justify-center gap-3">
            <OutLink href={ABOUT_LINKS.site} className={PRIMARY_CTA}>zerobandwidth.com</OutLink>
            <OutLink href={ABOUT_LINKS.github} className={GLASS_CTA}>GitHub</OutLink>
          </div>
        </div>
      </section>
    </article>
  );
}
