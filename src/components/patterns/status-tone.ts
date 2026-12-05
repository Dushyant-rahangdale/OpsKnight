import type { StatusTone } from '@/lib/design/status-palette';

/**
 * Class recipes per semantic tone. Every colour comes from the `status-*` Tailwind
 * scale generated from `src/lib/design/status-palette.ts`; dark mode keeps the
 * palette fill/border at low alpha and lifts the text to the `-300` shade for AA
 * contrast on zinc surfaces. Tailwind JIT needs the literal strings below.
 */
/**
 * `orange` sits between elevated (amber) and critical (red) for states that are worse than degraded
 * but not a full outage; it is deliberately not part of the status palette.
 */
export type ToneKey = StatusTone | 'neutral' | 'orange';

type ToneRecipe = {
  /** Soft pill: tinted fill, hairline border, deep text. */
  soft: string;
  /** Solid dot / accent bar fill. */
  solid: string;
  /** Filled pill (white or near-black text, AA on the fill) for high-signal row badges. */
  filled: string;
  /** Hover border for rows tinted by tone. */
  hoverBorder: string;
  /** Left accent rule colour (pair with a `border-l-*` width). */
  borderLeft: string;
  /** Foreground text tinted by tone. */
  text: string;
};

const TONE_RECIPES: Record<ToneKey, ToneRecipe> = {
  critical: {
    soft: 'border-status-critical-border/25 bg-status-critical-soft text-status-critical-deep dark:border-status-critical/25 dark:bg-status-critical/12 dark:text-rose-300',
    solid: 'bg-status-critical',
    filled: 'border-transparent bg-status-critical text-white dark:bg-rose-700 dark:text-rose-50',
    hoverBorder: 'hover:border-status-critical-border/40',
    borderLeft: 'border-l-status-critical',
    text: 'text-status-critical-deep dark:text-rose-300',
  },
  elevated: {
    soft: 'border-status-elevated-border/30 bg-status-elevated-soft text-status-elevated-deep dark:border-status-elevated/25 dark:bg-status-elevated/12 dark:text-amber-300',
    solid: 'bg-status-elevated',
    filled: 'border-transparent bg-amber-500 text-zinc-950 dark:bg-amber-500/85 dark:text-zinc-950',
    hoverBorder: 'hover:border-status-elevated-border/40',
    borderLeft: 'border-l-status-elevated',
    text: 'text-status-elevated-deep dark:text-amber-300',
  },
  ok: {
    soft: 'border-status-ok-border/30 bg-status-ok-soft text-status-ok-deep dark:border-status-ok/25 dark:bg-status-ok/12 dark:text-emerald-300',
    solid: 'bg-status-ok',
    filled:
      'border-transparent bg-status-ok-deep text-white dark:bg-emerald-700 dark:text-emerald-50',
    hoverBorder: 'hover:border-status-ok-border/40',
    borderLeft: 'border-l-status-ok',
    text: 'text-status-ok-deep dark:text-emerald-300',
  },
  info: {
    soft: 'border-status-info-border/25 bg-status-info-soft text-status-info-deep dark:border-status-info/25 dark:bg-status-info/12 dark:text-blue-300',
    solid: 'bg-status-info',
    filled: 'border-transparent bg-blue-600 text-white dark:bg-blue-700 dark:text-blue-50',
    hoverBorder: 'hover:border-status-info-border/40',
    borderLeft: 'border-l-status-info',
    text: 'text-status-info-deep dark:text-blue-300',
  },
  shift: {
    soft: 'border-status-shift-border/25 bg-status-shift-soft text-status-shift-deep dark:border-status-shift/25 dark:bg-status-shift/12 dark:text-violet-300',
    solid: 'bg-status-shift',
    filled: 'border-transparent bg-violet-600 text-white dark:bg-violet-700 dark:text-violet-50',
    hoverBorder: 'hover:border-status-shift-border/40',
    borderLeft: 'border-l-status-shift',
    text: 'text-status-shift-deep dark:text-violet-300',
  },
  orange: {
    soft: 'border-orange-600/30 bg-orange-50 text-orange-800 dark:border-orange-500/25 dark:bg-orange-500/12 dark:text-orange-200',
    solid: 'bg-orange-500',
    filled: 'border-transparent bg-orange-600 text-white dark:bg-orange-600/90 dark:text-zinc-950',
    hoverBorder: 'hover:border-orange-600/40',
    borderLeft: 'border-l-orange-500',
    text: 'text-orange-800 dark:text-orange-200',
  },
  neutral: {
    // ink-600, not muted-foreground: muted text on the muted fill is only 4.3:1 in light mode. The ink ramp flips
    // in dark mode but not inside an always-dark `.ok-inverse-surface` (page heroes), where bg-muted turns dark
    // and ink-600 stays slate (1.96:1), so that surface names its own light text.
    soft: 'border-border bg-muted text-ink-600 [.ok-inverse-surface_&]:text-zinc-300',
    solid: 'bg-ink-400',
    filled: 'border-transparent bg-ink-600 text-white dark:bg-ink-300 dark:text-zinc-950',
    hoverBorder: 'hover:border-ink-300',
    borderLeft: 'border-l-ink-400',
    text: 'text-muted-foreground',
  },
};

export function toneClasses(tone: ToneKey | null | undefined): ToneRecipe {
  switch (tone) {
    case 'critical':
      return TONE_RECIPES.critical;
    case 'elevated':
      return TONE_RECIPES.elevated;
    case 'ok':
      return TONE_RECIPES.ok;
    case 'info':
      return TONE_RECIPES.info;
    case 'shift':
      return TONE_RECIPES.shift;
    case 'orange':
      return TONE_RECIPES.orange;
    default:
      return TONE_RECIPES.neutral;
  }
}
