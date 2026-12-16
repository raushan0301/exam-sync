import type { Config } from 'tailwindcss';

/**
 * Exam-Sync design tokens (FRONTEND_UX_ARCHITECTURE.md §1).
 *
 * Breakpoint mapping (Tailwind defaults kept as-is, not a parallel scale):
 *   sm  (640px)  ~ mobile/tablet boundary   — UX doc's <768px "mobile" starts below `md`
 *   md  (768px)  = UX doc's "tablet" (768–1023px) lower bound
 *   lg  (1024px) = UX doc's "laptop" (1024–1279px) lower bound
 *   xl  (1280px) = UX doc's "desktop" (≥1280px) lower bound
 *   2xl (1536px) unused by the UX doc's own scale, left at Tailwind default for headroom
 *
 * Colors: implemented as Tailwind theme.extend.colors (not CSS custom properties)
 * for `text-*`/`bg-*`/`border-*` utility ergonomics and JIT purging; the few things
 * Tailwind's theme cannot express as utilities (named z-index layers as var() escape
 * hatches for arbitrary contexts, and any raw CSS need) live in styles/tokens.css.
 * Semantic aliases (background/surface/border/text/text-muted) are defined below as
 * named colors on top of the neutral ramp so components reference them by intent
 * (`bg-surface`, `border-default`, `text-muted`) rather than raw neutral-N shades.
 */
const config: Config = {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['var(--font-sans)', 'system-ui', 'sans-serif'],
        mono: ['var(--font-mono)', 'ui-monospace', 'monospace'],
      },
      fontSize: {
        // The only text sizes pages should use (seat maps keep a few smaller ones so a roll number fits a seat).
        '2xs': ['0.75rem', { lineHeight: '1.5' }], // 12px — badges, small caps labels
        xs: ['0.8125rem', { lineHeight: '1.5' }], // 13px
        sm: ['0.875rem', { lineHeight: '1.5' }], // 14px
        base: ['0.9375rem', { lineHeight: '1.5' }], // 15px — default body
        md: ['1rem', { lineHeight: '1.5' }], // 16px
        lg: ['1.125rem', { lineHeight: '1.3' }], // 18px
        xl: ['1.25rem', { lineHeight: '1.2' }], // 20px
        '2xl': ['1.5rem', { lineHeight: '1.2' }], // 24px
        '3xl': ['2rem', { lineHeight: '1.15' }], // 32px — page titles
      },
      fontWeight: {
        normal: '400',
        medium: '500',
        semibold: '600',
      },
      colors: {
        // Warm, paper-like neutral ramp (slight cream undertone, not pure black/white).
        neutral: {
          50: '#f6f4ef',
          100: '#edeae3',
          200: '#e1ddd4',
          300: '#cbc6bb',
          400: '#a49e93',
          500: '#7a746a',
          600: '#5a554d',
          700: '#433f39',
          800: '#2d2a26',
          900: '#1c1a18',
          950: '#110f0e',
        },
        // Restrained teal-blue accent (not purple/violet).
        primary: {
          50: '#eff8fa',
          100: '#dceff3',
          200: '#b8dfe7',
          300: '#89c8d6',
          400: '#4fa8bc',
          500: '#2e8aa1',
          600: '#256f83',
          700: '#20596a',
          800: '#1d4a58',
          900: '#1a3e4a',
          950: '#0d2731',
        },
        // Five-color semantic status system — each a 3-step ramp: subtle bg / border / solid text-or-icon.
        success: { bg: '#eaf6ee', border: '#a9d9b8', text: '#1e6b3a' },
        warning: { bg: '#fdf3e2', border: '#f0cd8c', text: '#8a5a10' },
        danger: { bg: '#fbeaea', border: '#e8a9a9', text: '#9c2626' },
        info: { bg: '#e9f2fa', border: '#a8cbe8', text: '#1e5a92' },
        statusneutral: { bg: '#efece6', border: '#cfcac0', text: '#544f47' },
        // Semantic aliases over the neutral ramp.
        background: '#f0ede6', // warm cream, one step darker than the cards on it
        surface: '#fdfcfa', // cards: off-white, so they sit softly on the cream
        border: {
          DEFAULT: '#e1ddd4', // neutral-200 — the one hairline border color used everywhere
          strong: '#cbc6bb', // neutral-300
        },
        text: {
          DEFAULT: '#1c1a18', // neutral-900
          muted: '#5a554d', // neutral-600
          subtle: '#676258', // between neutral-500 and -600: over 5:1 on both cream and cards, so hints stay readable (WCAG AA)
        },
      },
      borderRadius: {
        sm: '6px', // chips/badges
        DEFAULT: '10px', // controls
        md: '10px',
        lg: '16px', // cards/modals
        xl: '18px', // page sections
        '2xl': '22px',
      },
      boxShadow: {
        // Resting card shadow: wide and faint, with a warm tint so it reads as paper rather than a grey edge.
        card: '0 1px 2px rgba(68, 58, 40, 0.04), 0 6px 20px rgba(68, 58, 40, 0.05)',
        sm: '0 1px 2px rgba(68, 58, 40, 0.04), 0 6px 20px rgba(68, 58, 40, 0.05)',
        md: '0 2px 4px rgba(68, 58, 40, 0.06), 0 10px 26px rgba(68, 58, 40, 0.09)',
        // Elevated overlays: popovers/dropdowns/modals.
        elevated: '0 8px 30px rgba(68, 58, 40, 0.16)',
      },
      transitionDuration: {
        DEFAULT: '150ms',
      },
      transitionTimingFunction: {
        DEFAULT: 'ease',
      },
      zIndex: {
        dropdown: '1000',
        sticky: '1100',
        drawer: '1200',
        'modal-backdrop': '1300',
        modal: '1310',
        toast: '1400',
        tooltip: '1500',
      },
    },
  },
  plugins: [],
};

export default config;
