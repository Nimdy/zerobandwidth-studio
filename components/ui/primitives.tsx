"use client";
import * as React from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";

// ── Button ───────────────────────────────────────────────────────────────────

type ButtonVariant = "primary" | "subtle" | "ghost" | "danger" | "warm" | "chip";
type ButtonSize = "xs" | "sm" | "md";

const BUTTON_BASE =
  "focusable inline-flex items-center justify-center gap-2 rounded-md font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 select-none";

/** THE ACCENT WASH: cyan for "this one" (the chosen tab, mode, filter or chip) and for a lit control. The one
 *  place it is spelled (tests/selection-vocabulary.test.mjs); a screen asks for it through `optionTone`, a
 *  `chip` Button's `selected`, `Segmented`, or this constant. */
export const ACCENT_WASH = "bg-accent/15 text-accent";
/** An option in a set of options: the wash when it is the one, muted with a hover when it is not. */
export function optionTone(on: boolean): string {
  return on ? ACCENT_WASH : "text-muted hover:bg-panel-2/60 hover:text-fg";
}

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary:
    "bg-accent text-bg hover:brightness-125 disabled:hover:brightness-100 shadow-[0_0_18px_rgba(0,200,255,0.24)]",
  warm: "bg-warm text-bg hover:brightness-110 shadow-[0_0_14px_rgba(247,199,120,0.18)]",
  subtle: "bg-panel-2 text-fg border border-line hover:border-line-strong hover:bg-panel hover:shadow-[0_0_18px_rgba(0,200,255,0.08)]",
  ghost: "text-muted hover:text-fg hover:bg-panel-2",
  danger: "bg-transparent text-danger border border-danger/40 hover:bg-danger/10",
  /* A chip: one of a set (a stage, a key, a version, a filter). `selected` lights it. */
  chip: "border border-line bg-panel-2/60 text-muted hover:border-line-strong hover:text-fg",
};
const CHIP_SELECTED = `border border-accent/50 ${ACCENT_WASH}`;

const BUTTON_SIZES: Record<ButtonSize, string> = {
  xs: "h-6 px-2 text-meta",
  sm: "h-8 px-3 text-xs",
  md: "h-10 px-4 text-sm",
};

/** A Button's classes for an element that must stay itself (a file input's <label>, a link): the same look, one recipe. */
export function buttonClass(variant: ButtonVariant = "subtle", size: ButtonSize = "md", className?: string): string {
  return cn(BUTTON_BASE, BUTTON_VARIANTS[variant], BUTTON_SIZES[size], className);
}

/** A chip's classes for a raw <button> that must stay itself: lit when `selected`. Say its state (aria-pressed) yourself. */
export function chipClass(selected: boolean, size: ButtonSize = "xs", className?: string): string {
  return cn(BUTTON_BASE, selected ? CHIP_SELECTED : BUTTON_VARIANTS.chip, BUTTON_SIZES[size], className);
}

export function Button({
  variant = "subtle",
  size = "md",
  selected,
  className,
  // Default to "button" so a Button inside a <form> never submits by accident —
  // submit must be opt-in (type="submit"). Buttons like "✨ Suggest" / brain
  // "Send" live inside the create form; without this they render as native
  // submit buttons and clicking them (or pressing Enter) fires the form's
  // onSubmit — creating + GPU-rendering a character the user never asked for.
  type = "button",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Lights a `chip`. Said to assistive tech as aria-pressed unless the caller names the state itself
   *  (aria-current for a step, aria-selected for a tab, aria-checked for a radio). */
  selected?: boolean;
}) {
  const named = "aria-pressed" in props || "aria-current" in props || "aria-selected" in props || "aria-checked" in props;
  return (
    <button
      type={type}
      aria-pressed={selected === undefined || named ? undefined : selected}
      className={cn(BUTTON_BASE, variant === "chip" && selected ? CHIP_SELECTED : BUTTON_VARIANTS[variant], BUTTON_SIZES[size], className)}
      {...props}
    />
  );
}

// ── Segmented ───────────────────────────────────────────────────────────────

type SegmentedSize = "xs" | "sm" | "md";
const SEGMENTED_TRACK: Record<SegmentedSize, string> = {
  xs: "rounded-md p-0.5",
  sm: "gap-1 rounded-lg p-1",
  md: "gap-0.5 rounded-lg p-0.5",
};
const SEGMENTED_ITEM: Record<SegmentedSize, string> = {
  xs: "rounded px-2.5 py-1 text-meta font-semibold",
  sm: "rounded-md px-3 py-1.5 text-xs font-semibold",
  md: "rounded-md px-3 py-1.5 text-sm font-medium",
};
/* What the set is, said the way assistive tech expects it: one of several values (radio), which panel is
   shown (tabs), or a set of pressed toggles (pressed). */
const SEGMENTED_ROLES = {
  radio: { group: "radiogroup", item: "radio", state: "aria-checked" },
  tabs: { group: "tablist", item: "tab", state: "aria-selected" },
  pressed: { group: "group", item: undefined, state: "aria-pressed" },
} as const;

/**
 * ONE OF A FEW, SIDE BY SIDE (the Lab's INT8/BF16 and House/Max/Custom, promoted 2026-09-27): a track holding
 * its options, the chosen one in the accent wash. For a set whose items carry more than a label (the
 * workspace's stage tabs, with their status dots) use `optionTone` on your own buttons instead.
 */
export function Segmented<T extends string>({ label, value, options, onChange, semantics = "radio", size = "xs", className }: {
  label: string;
  value: T;
  options: readonly { readonly id: T; readonly label: React.ReactNode; readonly disabled?: boolean; readonly title?: string }[];
  onChange: (value: T) => void;
  semantics?: keyof typeof SEGMENTED_ROLES;
  size?: SegmentedSize;
  className?: string;
}) {
  const roles = SEGMENTED_ROLES[semantics];
  return (
    <div role={roles.group} aria-label={label} className={cn("inline-flex max-w-full overflow-x-auto border border-line bg-bg/50", SEGMENTED_TRACK[size], className)}>
      {options.map((option) => (
        <button key={option.id} type="button" role={roles.item} {...{ [roles.state]: option.id === value }} title={option.title} disabled={option.disabled} onClick={() => onChange(option.id)} className={cn("focusable shrink-0 whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-40", SEGMENTED_ITEM[size], optionTone(option.id === value))}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

// ── Page header ─────────────────────────────────────────────────────────────

/**
 * ONE PAGE HEADER (2026-09-27). Pages had four: an 11px caps crumb line on the Lab, logs and libraries, an eyebrow
 * over a text-4xl title on Projects, a link over a text-3xl title on a project, text-xl on Styles and text-2xl on
 * New project, each at its own left edge. Every page now says where it is the same way: the crumb back to Projects on
 * a short line, then the title at one size (PAGE_TITLE) with its facts and a sentence beside it where they fit, and
 * the page's actions at the right, inside the app's one content column. Two short lines, not the ~90px the owner
 * rejected on 2026-07-05.
 */
export const PAGE_TITLE = "text-2xl font-semibold tracking-tight";

export function PageHeader({
  title,
  heading,
  blurb,
  meta,
  actions,
  crumb = { href: "/projects", label: "Projects" },
}: {
  title?: React.ReactNode;
  /** The page's own <h1> in PAGE_TITLE, when it is more than words (a project's title renames in place). */
  heading?: React.ReactNode;
  blurb?: React.ReactNode;
  /** Facts beside the title (a project's shots and runtime). */
  meta?: React.ReactNode;
  actions?: React.ReactNode;
  /** Where "back" goes; null on Projects itself. */
  crumb?: { href: string; label: string } | null;
}) {
  return (
    <header className="flex min-w-0 flex-wrap items-end gap-x-6 gap-y-2">
      {/* A basis, not flex-1's 0%: at 0% the title block never forced a wrap, so at 390px the actions kept their row
          and squeezed the title to one word a line ("Love / Has a / Shape", 2026-09-27). At 18rem the actions wrap
          under the title on a phone and share its line wherever both fit. */}
      <div className="min-w-0 flex-[1_1_18rem]">
        {/* The crumb has its own short line, so every page's title starts at the column's edge. */}
        {crumb && (
          <Link href={crumb.href} className="focusable text-meta font-semibold uppercase tracking-wider text-accent hover:underline">
            {crumb.label} <span aria-hidden className="text-muted/60">›</span>
          </Link>
        )}
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          {heading ?? <h1 className={PAGE_TITLE}>{title}</h1>}
          {meta}
          {blurb && <p className="min-w-0 max-w-[100ch] flex-1 basis-[22rem] text-sm leading-snug text-muted">{blurb}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

// ── Field wrapper ─────────────────────────────────────────────────────────────

/** THE CAPS LABEL recipe: the R&D Lab's (53 identical uses there), the only uppercase style. `SectionLabel` and a `Field`'s label both wear it. */
export const SECTION_LABEL = "text-2xs font-semibold uppercase tracking-wider text-muted";

export function Field({
  label,
  hint,
  htmlFor,
  className,
  children,
}: {
  label?: string;
  hint?: string;
  htmlFor?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      {label && (
        <label
          htmlFor={htmlFor}
          className={SECTION_LABEL}
        >
          {label}
        </label>
      )}
      {children}
      {hint && <p className="text-meta leading-snug text-muted/80">{hint}</p>}
    </div>
  );
}

// ── Inputs ────────────────────────────────────────────────────────────────────

const CONTROL_BASE =
  "focusable w-full rounded-md border border-line bg-panel-2 px-3 py-2 text-sm text-fg placeholder:text-muted/50 hover:border-line-strong";

export const TextInput = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(function TextInput({ className, ...props }, ref) {
  return <input ref={ref} className={cn(CONTROL_BASE, className)} {...props} />;
});

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(function Textarea({ className, ...props }, ref) {
  return (
    <textarea
      ref={ref}
      className={cn(CONTROL_BASE, "resize-y leading-relaxed", className)}
      {...props}
    />
  );
});

type SelectSize = "xs" | "sm" | "md";
/* Height, padding and type per size; the chevron (`select-chevron`) sits in the right padding. `cn` joins
   without merging, so a caller's `text-xs` or `w-auto` would be settled by stylesheet order (w-full beat
   w-auto): size and width are props, and a caller's className never repeats them. */
const SELECT_SIZES: Record<SelectSize, string> = {
  md: "px-3 py-2 pr-8 text-sm",
  sm: "h-8 pl-2.5 pr-7 text-xs",
  xs: "h-6 pl-2 pr-7 text-meta",
};

/** THE ONE DROPDOWN (2026-09-27: 34 raw <select>s drew the browser's arrow beside this one's). `inline` drops
 *  `w-full`, so the caller's width classes (`w-32`, `flex-1`, `max-w-full`) or the options' own width decide. */
export function Select({
  className,
  children,
  size = "md",
  inline = false,
  ...props
}: Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "size"> & { size?: SelectSize; inline?: boolean }) {
  return (
    <select className={cn("focusable appearance-none truncate rounded-md border border-line bg-panel-2 text-fg select-chevron hover:border-line-strong disabled:cursor-not-allowed disabled:opacity-50", inline ? null : "w-full", SELECT_SIZES[size], className)} {...props}>
      {children}
    </select>
  );
}

// ── Toggle ────────────────────────────────────────────────────────────────────

export function Toggle({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "focusable inline-flex items-center gap-2.5 text-left text-sm disabled:opacity-50",
      )}
    >
      {/* shrink-0: in a tight flex row the track must never collapse over the
          label (it rendered on top of the first characters). */}
      <span
        className={cn(
          "relative h-5 w-9 shrink-0 rounded-full transition-colors",
          checked ? "bg-accent" : "bg-line-strong",
        )}
      >
        <span
          className={cn(
            "absolute top-0.5 size-4 rounded-full bg-bg transition-transform",
            checked ? "translate-x-4" : "translate-x-0.5",
          )}
        />
      </span>
      {label && <span className="min-w-0 leading-tight text-fg">{label}</span>}
    </button>
  );
}

// ── Badge / status pill ─────────────────────────────────────────────────────

type Tone = "neutral" | "accent" | "warm" | "good" | "danger" | "muted";

const TONE_CLASSES: Record<Tone, string> = {
  neutral: "border-line-strong bg-panel-2 text-fg",
  accent: "border-accent/40 bg-accent/10 text-accent",
  warm: "border-warm/40 bg-warm/10 text-warm",
  good: "border-good/40 bg-good/10 text-good",
  danger: "border-danger/40 bg-danger/10 text-danger",
  muted: "border-line bg-panel-2 text-muted",
};

export function Badge({
  tone = "neutral",
  className,
  children,
}: {
  tone?: Tone;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-meta font-medium",
        TONE_CLASSES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

// ── Spinner ──────────────────────────────────────────────────────────────────

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-block size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent",
        className,
      )}
    />
  );
}

// ── Card ─────────────────────────────────────────────────────────────────────

/** RETIRED FOR `Panel` (2026-09-27): a level-1 Panel. It had its own recipe with a backdrop blur, which the design
 *  keeps for chrome floating over the work; every screen but Signal Lab (the owner's standing exclusion) says Panel. */
export function Card({ className, children }: { className?: string; children: React.ReactNode }) {
  return <Panel className={className}>{children}</Panel>;
}

// ── Layout vocabulary (2026-09-26) ───────────────────────────────────────────

/** THE CAPS LABEL (SECTION_LABEL). The text stays as written; CSS capitalises it. */
export function SectionLabel({ as = "p", className, children, ...rest }: React.HTMLAttributes<HTMLElement> & { as?: "p" | "span" | "div" | "h2" | "h3" | "h4" | "h5" | "dt" | "legend" }) {
  const Tag = as as React.ElementType;
  return <Tag className={cn(SECTION_LABEL, className)} {...rest}>{children}</Tag>;
}

/** THE TYPE RAMP'S TITLE STEP: a card's or group's title, one size wherever siblings sit side by side. Its colour is
 *  the text's (a caller's `text-danger` is never outranked by a default). */
export function PanelTitle({ as = "h3", className, children, ...rest }: React.HTMLAttributes<HTMLElement> & { as?: "h2" | "h3" | "h4" | "h5" | "p" }) {
  const Tag = as as React.ElementType;
  return <Tag className={cn("text-sm font-semibold tracking-tight", className)} {...rest}>{children}</Tag>;
}

/** THE TYPE RAMP'S HEADING STEP: a stage's, panel's or dialog's heading. Side-by-side panels always match (the audit
 *  found "Current still" at text-lg beside "Next still" at text-xl, and "Sound and length" beside "Creative Brief"). */
export function Heading({ as = "h2", className, children, ...rest }: React.HTMLAttributes<HTMLElement> & { as?: "h1" | "h2" | "h3" | "h4" | "p" }) {
  const Tag = as as React.ElementType;
  return <Tag className={cn("text-lg font-semibold tracking-tight", className)} {...rest}>{children}</Tag>;
}

type PanelLevel = 1 | 2;
type PanelTone = "default" | "selected" | "chosen" | "good" | "warm" | "danger" | "dashed";
/* One string per level and tone: `cn` joins without merging, so two background utilities on one
   element would be settled by stylesheet order, not intent. Callers never pass bg or border colour. */
const PANEL_SURFACE: Record<PanelLevel, Record<PanelTone, string>> = {
  1: {
    default: "rounded-xl border border-line bg-panel/70",
    selected: "rounded-xl border border-accent/50 bg-accent/5",
    chosen: "rounded-xl border border-good/55 bg-good/5 shadow-[0_0_28px_-12px_var(--color-good)]",
    good: "rounded-xl border border-good/40 bg-good/5",
    warm: "rounded-xl border border-warm/30 bg-warm/5",
    danger: "rounded-xl border border-danger/40 bg-danger/10",
    dashed: "rounded-xl border border-dashed border-line-strong/60",
  },
  2: {
    default: "rounded-lg border border-line bg-panel-2/40",
    selected: "rounded-lg border border-accent/50 bg-accent/5",
    chosen: "rounded-lg border border-good/55 bg-good/5 shadow-[0_0_28px_-12px_var(--color-good)]",
    good: "rounded-lg border border-good/40 bg-good/5",
    warm: "rounded-lg border border-warm/30 bg-warm/5",
    danger: "rounded-lg border border-danger/40 bg-danger/10",
    dashed: "rounded-lg border border-dashed border-line-strong/60",
  },
};

/** A BOX. Two levels only: deeper grouping is spacing, a SectionLabel or a left rule, never a third border. */
export function Panel({ as = "div", level = 1, tone = "default", className, children, ...rest }: React.HTMLAttributes<HTMLElement> & {
  as?: "div" | "section" | "article" | "aside" | "figure" | "li"; level?: PanelLevel; tone?: PanelTone;
}) {
  const Tag = as as React.ElementType;
  return <Tag className={cn(PANEL_SURFACE[level][tone], className)} {...rest}>{children}</Tag>;
}

type AlignFrom = "sm" | "md" | "lg" | "xl";
/* Static strings so Tailwind sees every class. */
const ALIGNED_CARD: Record<AlignFrom, string> = {
  sm: "sm:grid sm:row-span-(--rows) sm:grid-rows-subgrid sm:gap-y-0",
  md: "md:grid md:row-span-(--rows) md:grid-rows-subgrid md:gap-y-0",
  lg: "lg:grid lg:row-span-(--rows) lg:grid-rows-subgrid lg:gap-y-0",
  xl: "xl:grid xl:row-span-(--rows) xl:grid-rows-subgrid xl:gap-y-0",
};
/* Where the cards subgrid, the grid itself has no row gap: its gutters would sit between every one
   of the `rows` tracks, so a row empty in every card still cost 12px and the rhythm came out uneven
   (frames to palette 36px, colour to medium 24px, 12px elsewhere; 2026-09-27). CardRow's pt-3 alone
   spaces the sections. Below `from` the cards stack in one column and keep gap-3 between them. So an
   AlignedCards holds ONE line of cards from `from`: a card past the column count would sit flush
   under the one above it. */
const ALIGNED_GRID: Record<AlignFrom, string> = {
  sm: "sm:gap-y-0",
  md: "md:gap-y-0",
  lg: "lg:gap-y-0",
  xl: "xl:gap-y-0",
};
const ALIGNED_WRAP: Record<AlignFrom, string> = {
  sm: "sm:[&>*]:mb-3",
  md: "md:[&>*]:mb-3",
  lg: "lg:[&>*]:mb-3",
  xl: "xl:[&>*]:mb-3",
};
/* An empty row stays display:block where the cards align: display:none would take it out of the
   grid and move every later row of that card up one. With ALIGNED_GRID's zero row gap and no
   padding when empty, it is 0px tall unless another card fills that row. */
const CARD_ROW: Record<AlignFrom, string> = {
  sm: "empty:hidden sm:empty:block",
  md: "empty:hidden md:empty:block",
  lg: "empty:hidden lg:empty:block",
  xl: "empty:hidden xl:empty:block",
};
/* The space above a row where the cards align (the stacked card's gap-3 below that). A flush card's rows pad themselves. */
const CARD_ROW_SPACE: Record<AlignFrom, string> = {
  sm: "sm:pt-3 sm:first:pt-0 sm:empty:pt-0",
  md: "md:pt-3 md:first:pt-0 md:empty:pt-0",
  lg: "lg:pt-3 lg:first:pt-0 lg:empty:pt-0",
  xl: "xl:pt-3 xl:first:pt-0 xl:empty:pt-0",
};

/**
 * SIBLING CARDS THAT LINE UP (the owner's red lines on the look board, 2026-09-26). Each card
 * spans `rows` rows of this grid and lays its sections on them (CSS subgrid), so a section starts
 * at the same height in every card and every card is the same height. Columns come in as classes
 * (`lg:grid-cols-3`); the base is one minmax(0,1fr) column, so a phone never scrolls sideways.
 */
export function AlignedCards({ rows, from = "lg", as = "div", wrap = false, className, style, children, ...rest }: React.HTMLAttributes<HTMLElement> & {
  rows: number; from?: AlignFrom; as?: "div" | "ul" | "ol";
  /** More cards than columns: each card carries the gutter below it as margin, which its subgrid adds to its last
   *  row, so the lines of cards stay apart while no empty row costs a gutter. */
  wrap?: boolean;
}) {
  const Tag = as as React.ElementType;
  return <Tag {...rest} style={{ ...style, "--rows": rows } as React.CSSProperties} className={cn("grid grid-cols-1 gap-3", ALIGNED_GRID[from], wrap ? ALIGNED_WRAP[from] : null, className)}>{children}</Tag>;
}

/** One card of an AlignedCards grid: its direct children are exactly `rows` CardRows, always rendered. Its `from` is the grid's.
 *  Its own gap-y-0 is not redundant: a subgrid's own row gap overrides the grid's, and gap-3 (the stacked card's) would come back.
 *  `flush`: no padding or gap, for a card that is a picture over a caption (its rows pad themselves; add overflow-hidden
 *  to clip the picture to the card's corners, unless something must open past the card, like a menu). */
export function AlignedCard({ from = "lg", as = "section", level = 2, tone = "default", flush = false, className, children, ...rest }: React.HTMLAttributes<HTMLElement> & {
  from?: AlignFrom; as?: "section" | "article" | "div" | "li" | "figure"; level?: PanelLevel; tone?: PanelTone; flush?: boolean;
}) {
  return <Panel as={as} level={level} tone={tone} className={cn("flex min-w-0 flex-col", flush ? null : "gap-3 p-3", ALIGNED_CARD[from], className)} {...rest}>{children}</Panel>;
}

/** One row of an AlignedCard: rendered even when its content is empty, so the card keeps every row. `flush` in a flush card. */
export function CardRow({ name, from = "lg", flush = false, className, children, ...rest }: React.HTMLAttributes<HTMLDivElement> & { name: string; from?: AlignFrom; flush?: boolean }) {
  return <div data-row={name} className={cn("min-w-0", CARD_ROW[from], flush ? null : CARD_ROW_SPACE[from], className)} {...rest}>{children}</div>;
}

/**
 * MEDIA KEPT IN VIEW beside a long form or recipe (the Lab's take beside its recipe). From xl:
 * sticky under the header (and the workspace's stage tabs, via --sticky-top), never taller than the
 * space above the radio bar, scrolling itself when it is. Media sized from its WIDTH alone can make this oscillate:
 * within a scrollbar's width of the max height, the scrollbar narrows the media, the shorter content fits, the
 * scrollbar goes, and again at every relayout. The Visualize stage did (2026-09-27) and holds a fixed height with its
 * picture fitted to both dimensions instead (the stage-fit variant, app/globals.css). Taller than the window leaves,
 * it takes the wheel: a wheel over the media scrolls the column and not the page. Film mode's column did (1366x768:
 * 115 px) and now holds only its picture and transport, the notes in the page's flow under them (film-mode.tsx).
 */
export const STICKY_MEDIA = "xl:sticky xl:top-(--sticky-top) xl:z-10 xl:self-start xl:max-h-[calc(100dvh_-_var(--sticky-top)_-_var(--transport-h)_-_0.75rem)] xl:overflow-y-auto";
/**
 * A TAKE OR PICTURE SEEN WHOLE (2026-09-29, the owner: a 768x1536 turnaround "is too tall, I should be able to see
 * it fully without scrolling"). Sized from the column's width alone, a 1:2 take stood twice the column's width tall
 * and scrolled inside STICKY_MEDIA. This caps the media's box and fits the media inside by object-contain,
 * letterboxed; fitted to both dimensions, as the Visualize stage is, so it cannot set off the scrollbar
 * oscillation described above.
 *
 * Measured from where the Lab SHOWS it, not from the sticky position: the first cap (100dvh less the sticky top,
 * the radio bar and 13rem) still ran 65 px behind the radio bar at 1892x935, because at the top of the page the
 * Lab's title, tabs, queue strip and the result's own header put the take 343 px down, not under the header. So:
 * the screen, less the radio bar, less 22.5rem for those rows. At 1892x935 that is 535 px, the whole take in view
 * above the radio bar with nothing scrolled.
 */
export const SCREEN_FIT_MEDIA = "max-h-[calc(100dvh_-_var(--transport-h)_-_22.5rem)]";
/** The same held column from lg, for a view whose media and data sit side by side from lg (the Lab's Runs detail). Static strings so Tailwind sees every class. */
export const STICKY_MEDIA_FROM: Readonly<Record<"lg" | "xl", string>> = {
  lg: "lg:sticky lg:top-(--sticky-top) lg:z-10 lg:self-start lg:max-h-[calc(100dvh_-_var(--sticky-top)_-_var(--transport-h)_-_0.75rem)] lg:overflow-y-auto",
  xl: STICKY_MEDIA,
};
export function StickyMedia({ as = "div", className, children, ...rest }: React.HTMLAttributes<HTMLElement> & { as?: "div" | "aside" | "section" }) {
  const Tag = as as React.ElementType;
  return <Tag className={cn("min-w-0", STICKY_MEDIA, className)} {...rest}>{children}</Tag>;
}

/* THE SURFACES, named (2026-09-27: the project views had 148 hand-written box recipes, a panel's background alone in
   25 tints). A screen that needs a box's look on an element it keeps (a <details>, a <p> of words, a list row) says
   `cn(PANEL_2, "p-3")`; one that can be a Panel is a Panel. The two levels are Panel's own strings. */
/** A box's surface at a level and tone, for an element that keeps its own tag (a row that is a button, a toast). */
export function panelSurface(level: PanelLevel = 2, tone: PanelTone = "default"): string {
  return PANEL_SURFACE[level][tone];
}
/** A top-level box (Panel level 1). */
export const PANEL_1 = PANEL_SURFACE[1].default;
/** A group inside a box (Panel level 2). Deeper grouping is spacing, a SectionLabel or a left rule, never a third box. */
export const PANEL_2 = PANEL_SURFACE[2].default;
/*
 * A BOX THAT STAYS WHILE THE PAGE MOVES (a sticky element: the stage tabs pinned under the header, the Director's
 * held side panel): a panel level's shape on an OPAQUE ground. A level's own ground is translucent (bg-panel/70),
 * right for a box that scrolls with the page and wrong for one the page scrolls under: on 2026-09-27 the section
 * plan's rows ("8 · Verse 2 … 124.66 s …") printed through "Brief · Look · References · Board" at every scroll of a
 * long stage. The only other ground a sticky element may have is glass (translucent with backdrop-blur, as the app
 * header is); tests/sticky-reads-header-vars.test.mjs refuses anything else, except on a held media column
 * (STICKY_MEDIA), which has a grid track of its own that nothing scrolls under.
 */
/** A pinned top-level box (Panel level 1's shape), opaque. */
export const PINNED_1 = "rounded-xl border border-line bg-panel";
/** A pinned group (Panel level 2's shape), opaque. */
export const PINNED_2 = "rounded-lg border border-line bg-panel";
/** An inset on the page's own dark: words a model reads, code, a value to copy. */
export const WELL = "rounded-md border border-line bg-bg/60";
/** A control's face: a field, a hand-made button, a chip (the `Button`, `TextInput` and `Select` primitives wear it too). */
export const CONTROL_SURFACE = "rounded-md border border-line bg-panel-2";
/** A round chip. */
export const PILL = "rounded-full border border-line bg-panel-2";

/** A PICTURE'S GROUND: media is framed by a hairline ring on the page's own dark, never by a box. */
export const MEDIA_TILE = "rounded-md bg-bg ring-1 ring-inset ring-line";

/* One border colour per tone: `cn` joins, so a tone must replace the default border, never follow it. */
const OVERLAY_BORDER: Record<PanelTone, string> = {
  default: "border-line", selected: "border-accent/40", chosen: "border-good/55", good: "border-good/40", warm: "border-warm/30", danger: "border-danger/40", dashed: "border-dashed border-line-strong/60",
};
/** A SURFACE THAT FLOATS over the work (a dialog, a popover, a menu, a toast): opaque, lit by its shadow, above both panel levels. */
export function overlaySurface(tone: PanelTone = "default"): string {
  return `rounded-xl border ${OVERLAY_BORDER[tone]} bg-panel shadow-2xl`;
}
export const OVERLAY = overlaySurface();

/**
 * THE REST OF A CARD'S ACTIONS (2026-09-27: a style card carried seven equal buttons, Delete among them, and the row
 * wrapped to a different height on every card). The card keeps its one or two leading actions; the rest open from
 * here. A native disclosure, so it works by keyboard with no script; choosing an item closes it.
 */
export function OverflowMenu({ label = "More", className, children }: { label?: string; className?: string; children: React.ReactNode }) {
  return (
    <details className={cn("group/menu relative", className)}>
      <summary aria-label={`${label} actions`} className={buttonClass("ghost", "xs", "cursor-pointer list-none [&::-webkit-details-marker]:hidden")}>
        {label} <span aria-hidden className="transition-transform group-open/menu:rotate-180">▾</span>
      </summary>
      <div role="menu" className={cn(OVERLAY, "absolute right-0 z-30 mt-1 flex min-w-44 flex-col gap-0.5 p-1")} onClick={(event) => { if ((event.target as HTMLElement).closest("button")) (event.currentTarget.parentElement as HTMLDetailsElement).open = false; }}>
        {children}
      </div>
    </details>
  );
}

/** One item of an OverflowMenu. `tone="danger"` for the one that destroys. */
export function MenuItem({ tone = "default", className, type = "button", ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: "default" | "danger" }) {
  return <button type={type} role="menuitem" className={cn("focusable w-full rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-panel-2 disabled:cursor-not-allowed disabled:opacity-50", tone === "danger" ? "text-danger" : "text-fg", className)} {...props} />;
}

/**
 * ONE LABELLED FACT in a detail panel.
 *
 * Extracted because `reference-pack.tsx` had TWO of these, `ReferenceFact` and
 * `DetailRow`, twenty lines apart and differing only in whether long values
 * truncate or wrap. A third was about to be written for the style library. One
 * row, three options, one place.
 *
 * `title` carries the full value, because the whole point of a facts panel is
 * that a truncated seed or recipe id can still be read.
 */
export function Fact({
  label,
  value,
  mono = false,
  wrap = false,
  tone,
}: {
  label: string;
  value: string;
  mono?: boolean;
  /** Long values break rather than truncate. For prompts and ids. */
  wrap?: boolean;
  tone?: "warm" | "muted";
}) {
  return (
    <div className="flex min-w-0 items-start justify-between gap-3">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd
        title={value}
        className={[
          "min-w-0 text-right",
          wrap ? "break-words" : "truncate",
          mono ? "font-mono text-2xs" : "",
          tone === "warm" ? "text-warm" : tone === "muted" ? "text-muted" : "text-fg",
        ].filter(Boolean).join(" ")}
      >
        {value}
      </dd>
    </div>
  );
}
