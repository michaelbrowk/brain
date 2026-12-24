---
name: Brain
description: Paper is the whole window. Chrome is glass floating over it.
colors:
  paper: "oklch(0.988 0.004 91)"
  ink: "oklch(0.232 0.004 286)"
  ink-2: "oklch(0.480 0.010 278)"
  ink-3: "oklch(0.540 0.008 286)"
  ink-4: "oklch(0.622 0.007 286)"
  hair: "color-mix(in oklch, var(--ink) 10%, transparent)"
  blue: "oklch(0.520 0.186 258)"
  accent: "oklch(0.232 0.004 286)" # = ink; dark inverts to paper
  accent-ink: "oklch(0.988 0.004 91)" # = paper; dark inverts to ink
  yellow: "oklch(0.821 0.149 85)" # transient handles + stickers only
  yellow-ink: "oklch(0.262 0.053 91)"
  red: "oklch(0.553 0.225 27)"
  glass-thin: "oklch(1 0 0 / 0.70)"
  glass-reg: "oklch(1 0 0 / 0.66)"
  glass-thick: "oklch(1 0 0 / 0.58)"
  sticker: "oklch(0.94 0.083 95)"
  sticker-ink: "oklch(0.32 0.045 95)"
typography:
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, SF Pro Display, Inter, system-ui, sans-serif"
    fontSize: "30px"
    fontWeight: 700
    lineHeight: 1.15
    letterSpacing: "-0.02em"
  heading:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, SF Pro Display, Inter, system-ui, sans-serif"
    fontSize: "22px"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.015em"
  subheading:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, SF Pro Display, Inter, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "-0.02em"
  h3:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, SF Pro Display, Inter, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "-0.01em"
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, SF Pro Display, Inter, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "-0.2px"
  table:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, SF Pro Display, Inter, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.35
    letterSpacing: "-0.15px"
  control:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, SF Pro Display, Inter, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 500
    lineHeight: 1
    letterSpacing: "-0.08px"
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, SF Pro Display, Inter, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 600
    lineHeight: "18px"
    letterSpacing: "0.06px"
  caption:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, SF Pro Display, Inter, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.35
    letterSpacing: "0"
  kbd:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, SF Pro Display, Inter, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 500
    lineHeight: 1
    letterSpacing: "0.06px"
  mono:
    fontFamily: "JetBrains Mono, ui-monospace, monospace"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "normal"
rounded:
  block: "8px"
  table: "10px"
  row: "14px"
  popover: "14px"
  sticker: "14px"
  field: "16px"
  group: "16px"
  pill: "18px"
  sheet: "20px"
  palette: "22px"
  panel: "26px"
components:
  pill:
    backgroundColor: "{colors.glass-reg}"
    textColor: "{colors.ink}"
    typography: "{typography.control}"
    rounded: "{rounded.pill}"
    padding: "0 14px"
    height: "36px"
  panel:
    backgroundColor: "{colors.glass-thick}"
    textColor: "{colors.ink}"
    rounded: "{rounded.panel}"
    padding: "12px"
  row:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.control}"
    rounded: "{rounded.row}"
    padding: "0 4px 0 10px"
    height: "28px"
  accent-button:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-ink}"
    rounded: "50%"
    size: "34px"
  ink-button:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    typography: "{typography.control}"
    rounded: "10px"
    padding: "0 12px"
    height: "32px"
  glass-button:
    backgroundColor: "{colors.glass-reg}"
    textColor: "{colors.ink}"
    typography: "{typography.control}"
    rounded: "9999px"
    padding: "0 12px"
    height: "32px"
  chip:
    backgroundColor: "oklch(1 0 0 / 0.50)"
    textColor: "{colors.ink}"
    typography: "{typography.control}"
    rounded: "{rounded.row}"
    padding: "0 10px 0 8px"
    height: "28px"
  field:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    typography: "{typography.table}"
    rounded: "10px"
    padding: "0 10px"
    height: "32px"
  menu:
    backgroundColor: "{colors.glass-reg}"
    textColor: "{colors.ink}"
    typography: "{typography.control}"
    rounded: "{rounded.popover}"
    padding: "6px"
  dialog:
    backgroundColor: "{colors.glass-thick}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sheet}"
  toast:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    typography: "{typography.control}"
    rounded: "9999px"
---

# Design System: Brain — v2 "Liquid Glass"

## North Star

**Paper is the whole window. Chrome is glass that floats over it.** The document fills the canvas edge to edge and has no borders of its own. Every piece of navigation and control is a floating glass panel with one shared inset of 12px, and the content scrolling under it stays visible through it. Glass in Brain is functional, not decorative: it answers exactly one question — what is above what — and nothing else. Text always sits on opaque paper. The system's one memorable object is the ink-filled round button in the corner of a glass panel — the single primary action per surface, black on paper and inverted in dark. The chrome carries no hue: yellow exists only as a transient handle and on stickers.

What v2 keeps from v1 "Ink on Paper": warm paper, one type scale, Solar icons, the ban on decorative cards, the absence of a second accent. What it lifts: the bans on glass, on shadows under floating panels, and on system blue. Chrome stops being "compact and quiet" and becomes a separate layer with its own physics.

Sources in this repository: tokens in `app/globals.css`, motion presets in `lib/motion.ts`, atoms in `components/ui/`. The look came from a standalone HTML concept and from Apple's guidance on materials, motion and typography, neither of which ships here. This document is the contract; where it and a memory of the concept disagree, this document wins.

## 1. Materials

Three thicknesses. Thickness encodes hierarchy: the larger the surface, the thicker the glass.

| Material | blur / saturate | Fill light | Fill dark | Edge | Shadow | Radius | Where |
|---|---|---|---|---|---|---|---|
| **thin** `mat-thin` | 12px / 160% | white .70 | rgb(44 44 48 / .55) | inset top white .80 | `--shadow-1` | capsule | block drag handle, tooltip, kbd on paper, floating "new mail" chip |
| **regular** `mat-reg` | 18px / 170% | white .66 | rgb(40 40 44 / .60) | `--edge-light` + `--rim` | `--shadow-2` | 18 (36px capsule), popover 14 | toolbar pills, breadcrumb, menus, popovers, floating text toolbar, share popover |
| **thick** `mat-thick` | 28px / 180% | white .58 + top sheen | rgb(34 34 38 / .62) + sheen white .10 | `--edge-light` + `--rim` | `--shadow-3` | 26 (sidebar), 20 (sheet, dialog), 22 (palette) | floating sidebar, command palette, dialogs and sheets, settings navigation |

Rules:

- **Opaque surfaces**: paper (canvas, editor, tables, hub, settings content, the HTML message sheet and the reader strip in Mail — §13's ground rule leaves the mail column and the reader pane on the canvas), sticker (yellow gradient — content), toast (inverted ink capsule — a transient must read over anything, HTML mail included), the ink-filled primary (the round button in a panel's corner, the primary in dialogs).
- **No glass on glass.** A second `backdrop-filter` inside an element that has one is forbidden. The selected row in the sidebar (white .78 under an ink veil .04, rim ink .14 + `0 1px 2px` — white alone measured ΔL .006 on the thick material over paper), pinned chips (white .50), kbd on glass — these are **fills**, not materials: `mat-fill-selected`, `mat-fill-chip`, `mat-fill-hover`. Text on a fill is 600 and full ink.
- **Text on glass**: ink (100%) and ink-2 only; weight ≥ 500. ink-3 on glass is forbidden; ink-4 is never text (dividers, disabled icons).
- **Text in toolbar pills and the breadcrumb is ink only** (adopted at the Phase 0 review): weight ≥ 500, no ink-2, no blue. The Phase 0 stand measured ink-2 on regular glass over a dark cover at ~3:1 and blue lower still, and a pill travels over anything the canvas shows. Consequences: the "Edited 2h ago" meta leaves the pill and lives on paper in the title block (Phase 2), where the head says when a page was edited and speaks only when a save fails — "Not saved" or "Conflict", never "Saving…" or "Saved", since a notes app keeping what is typed is not news; the breadcrumb parent is ink 500 followed by a chevron — blue stays for links on paper. Planned, not built: Phase 2 adds a **pill polarity** atom, `data-polarity="dark"` → dark material + light ink, so a pill over a dark cover follows the cover's luminance instead of fighting it.
- **Glass only over its own scroller.** A panel blurs the content that passes under it in the same window. Glass over foreign heavy content (HTML mail with images) is forbidden — the message keeps its own paper sheet and anything above it (the reader strip) is opaque paper, never a material.
- **Fallback** — three conditions, one result ("matte glass"), remapped in one block in `globals.css`:
  - `prefers-reduced-transparency: reduce` → fill white .97 / dark .97, blur off, rim 1px ink .14, sheen off, scroll-edge becomes a paper gradient, and the white fills take a paper rule — white on a .97 white surface is invisible: the selected capsule becomes the blue tint .08 (dark keeps white .14), the pinned chip an ink tint .05 (dark keeps white .08), kbd and skeleton their paper fills. Hover stays the layered ink tint.
  - `prefers-contrast: more` → fill .98, border 1px ink .50, ink-2 → `#3E3F44`, hair → .30.
  - `@supports not (backdrop-filter: blur(1px))` → same as reduced transparency.
  - `html[data-glass-fallback="matte|contrast"]` forces either for tests and the dev stand.

## 2. Colour

Tokens are stored in oklch. The hex values are the concept's; every conversion round-trips within ΔE 0.1.

| Token | Light | Dark | Role |
|---|---|---|---|
| paper | `#FCFBF8` | `oklch(.205 .006 75)` | canvas, all content |
| edge tint | sky `#CBDDF0` @.42 / sand `#EEDFC6` @.38, two radials, both on the left | same hues, chroma ×0.5, alpha **.06** | glass needs something to refract, so a tint lives where glass passes over it; the third radial sat on open canvas at the window's right edge and read as a glow on a wall — removed. Static by default. **Drawn from 768 up and nowhere else**, and **the two alphas are set to the same measured effect, not the same number** (see below) |
| ink | `#1D1D1F` | `oklch(.92 .006 85)` | text, icons in pills |
| ink-2 | `#5C5D63` | `oklch(.75 .006 85)` | secondary, the only grey on glass |
| ink-3 | `#6E6E73` | `oklch(.62 .006 75)` | sources, captions — paper only |
| ink-4 | `#86868B` | `oklch(.52 .006 75)` | not text: dividers, faint markers, disabled |
| hair / hair-soft | ink .10 / .07 | white .12 / .08 | table grid, hr, structural lines inside paper |
| hair-field / hair-field-strong | ink .53 / .62 | white .36 / .50 | the one hairline held to WCAG 1.4.11: a field's boundary is what says "type here". Measured against paper by `e2e/mail-connect.spec.ts`: 3.42:1 rest and 4.46:1 hover (light), 3.36:1 and 5.26:1 (dark). The .10 hair reads 1.22:1 and is not a boundary |
| hair-field-invalid | red .70 (3.75:1) | red .70 (3.69:1) | the same ring on a field the form rejected. Rest keeps 1.4.11's 3:1 on its own, so the hue is the extra signal and never the only one; hover and focus step to full `--red` (5.20:1 light, 6.34:1 dark) |
| fill-tint | ink .05 | white .10 | the quiet tint of a small paper object — status badge, 28px icon tile, segmented track. Dark cannot reuse .05: it lands under the noise floor of the dark ground |
| blue | `#0B63D1` (5.6:1 on paper) | `#4C9CF5` | links on paper, focus ring (.55), toggle on, and the two selection tints: a table row on paper at .06–.08, a mail row on the canvas at .18 / .24 with a 1px rim of the same blue at .22 / .28 (`--blue-rim`). Mail is the higher pair because it has nothing else left to lean on — see §13 — never text on glass (the breadcrumb parent is ink) |
| accent / accent-ink | ink `#1D1D1F` fill + paper `#FCFBF8` glyph (16.3:1, hover 12.7:1) | inverted: `oklch(.92 .006 85)` fill + `oklch(.205 .006 75)` glyph (14.1:1, hover 10.9:1) | **one** ink-filled primary action per surface; hover lightness ±.08 (`--accent-hover`), press scale .97 |
| yellow | `#F0BC3C` + yellow-ink `#2E2300` (9:1) | `#F2C24D` | transient handles and insertion indicators, stickers — never a button |
| red | `#D70015` | `#FF6961` | destructive confirmations and errors only — red text, a red tint .08 on hover (`--red-tint`), never a red fill |
| sticker / tc-* / tb-* | unchanged | unchanged | content, not chrome |

Dark ink-2 is `.75`, not the v1 `.72`: on thick glass over the lightest dark backdrop the Phase 0 stand measured 4.12:1 at `.72`; `.75` clears AA.

**The edge tints are a desktop thing, and the dark alpha answers to light's effect rather than light's number.** Two findings, both measured at 1440 in Chromium against the same page with `--tint-sky` / `--tint-sand` forced transparent, ΔL in oklch.

*A tint follows the glass it exists for.* Both radials sit on the left because that is where the sidebar passes over them, which is also why the third one was deleted. Below 768 there is no sidebar. `.brain-sidebar` is `display: none` and `--canvas-offset` closes to 0, so on a phone nothing passes over them and the rule's own words make them a glow on a wall. The geometry says the same thing louder: the radials are sized in pixels and were never gated, so the sky one's 540px reach (900 × the 60% stop) is a corner accent at 1440 and the entire screen at 390. Measured dark on a phone it carried ΔL .125 in the corner and still .051 at the far corner of the same head, a wash over everything, against §8's .03 for one hover step. Nothing had touched these since they were written, so this was never a regression, only a rule that had no width in it. The gate takes `max-width: 767px`, the sidebar's own query, in the `768px` form the hand-written queries in `globals.css` use rather than Tailwind's `48rem`: a tint that exists for the sidebar follows the sidebar.

*The same alpha does different work on the two papers.* Dark was `.18`, under half of light's `.42` / `.38`, which reads as restraint and is not. A tint of L .89 laid on the dark paper (L .205) lifts lightness several times harder than it lowers the light paper (L .97). Measured on the two surfaces that carry controls, the open canvas beside the sidebar and the sidebar's own glass at the sand corner:

| surface | light .42/.38 | dark .18 | dark .06 |
|---|---|---|---|
| open canvas | .016 | .052 | .018 |
| under the glass | .010 | .046 | .017 |

§8 sets `.03` as the *smallest* step a hover may be and measures the built ones at `.043–.080`, so at `.18` the ambient ground was arriving as loud as a state on both surfaces. At `.06` both sit under §8's floor with room and land within `.002` of what light has always done. The gradient's own peak is hotter than either, `.048` dark and `.042` light, but it falls in the 12px gutter between the window edge and the sidebar, where the canvas shows raw and nothing stands. A gradient's corner is not a step on an object, so §8's floor is not the test there. Parity with light is, and it holds. Light is unchanged. Its numbers were never the problem, only the analogy drawn from them.

Dosage:

- **Primary**: one ink-filled control per surface, where a **surface is a panel or a pane, not the window** — the sidebar and an open sheet each get one, and a screenshot showing both is not a violation (§13 pins this against the mail frames). Sidebar → New, the circle that opens the New menu; the phone's bottom line → the same circle standing beside the tab bar, 54 square rather than the sidebar's 34 because it is the one control a thumb reaches without the hand moving; Mail → none in the column, the composer sheet's Send when a sheet is open; Login → Sign in; Settings → none at rest, and the submit of whatever form is open — Connect, Save changes, Apply import — because a form is a surface with exactly one way out. Light: ink fill, paper glyph; dark: the inverse. Resting area ≤ 0.1% of the viewport (a 34px circle at 1440×900 is 0.07%). Hover lightens (light) or darkens (dark) the fill by .08 oklch, 80ms in / 160ms out; press is `PRESS` (scale .97, 100ms). A second filled control on the same surface is forbidden.
- **Yellow**: transient handles and insertion indicators only (hover and drag in the table and tree), gone with the gesture — and the sticker, which is content. No button is ever yellow.
- **Blue**: link text, focus, selection. No blue filled buttons — that would be two primary colours.
- **Chrome without hue**: glass is white or graphite only. Coloured glass is forbidden.

## 3. Typography

Stack: `-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Inter", system-ui, "Segoe UI", Roboto, sans-serif` (`--font-sf`, Tailwind `font-system`). On Apple devices this is SF with automatic Text/Display switching at ≥ 20px and native Cyrillic. Elsewhere (share pages on Windows) the self-hosted Inter with its Cyrillic subsets comes second — it stays in the repo as the fallback. JetBrains Mono stays for code. Literata stays as the one "Reading typeface" option. `font-optical-sizing: auto`, `-webkit-font-smoothing: antialiased`, `font-variant-numeric: tabular-nums` in tables, dates, counters (`text-table`, `text-kbd`, or `tabular-nums`).

Registers (the only allowed set; a new size is a design decision, not a styling shortcut):

| Register | Utility | Size / weight / lh / tracking | Where |
|---|---|---|---|
| Title | `text-title` | 30 / 700 / 1.15 / −0.02em | page title |
| Heading | `text-heading` | 22 / 700 / 1.2 / −0.015em | H1 in a document |
| Subheading | `text-subheading` | 17 / 600 / 1.3 / −0.02em | H2, lead line, dialog title |
| H3 | `text-h3` | 15 / 600 / 1.35 / −0.01em | H3, settings group titles |
| Body | `text-body` | 16 / 400 / 1.5 / −0.2px | editor, hub, settings descriptions |
| Table | `text-table` | 14 / 400 / 1.35 / −0.15px | tables, mail list, palette rows |
| Control | `text-control` | 13 / 500 / 1 / −0.08px | sidebar, pills, menus, buttons, dialog rows |
| Label | `text-label` | 11 / 600 / 18px / +0.06px | "Pinned", "Pages", menu section titles, palette group headings, a dialog's list label ("History") — sentence case, never uppercase |
| Caption | `text-caption` | 12 / 400 / 1.35 / 0 | timestamps, captions |
| Kbd | `text-kbd` | 11 / 500 / 1 / +0.06px | shortcuts |

Weight inside the Table register carries meaning, so it is not a taste call. **600 (`font-semibold`) is a subject** — the thing the row is about, with its own Caption line under it: an account, a connected app, a backup verdict, an archive being imported. **500 (`font-medium`) is a label** — it names a setting or a destination whose control, value, or chevron sits at the row's right: "Security", "Archives kept", "Open Mail", every form label. **400 is a sentence** — a status line or an explanation that is neither ("Stale — no recent backup attempt was recorded."). A row never carries two 600s.

Tracking is tied to size (Apple): ≥ 20px negative −0.015…−0.02em, 14–17px −0.15…−0.2px, 13px −0.08px, ≤ 11px positive. One value for all sizes is forbidden. Body line-height is 1.5 (was 1.7 under Inter); on review of a long editor page 1.55 is acceptable, nothing higher.

Single-line labels: Control's line-height 1 is for the control box, not for a truncating span — `overflow: hidden` on a 13px line box clips descenders ("g j p y q"). Every truncated label inside a control (tree row, chip, breadcrumb, menu item, palette row, toast) takes a 1.25 line box (one rule in the `Components (v2)` block of `globals.css`), and a decoration such as the breadcrumb underline goes on the label span, never on the emoji or icon beside it. The stand's "Truncation · descenders" row and `e2e/design-audit.spec.ts` hold it.

Cyrillic: SF covers it fully; the Inter fallback ships Cyrillic and Cyrillic-ext subsets. Page emoji render natively (Apple Color Emoji): 14px in rows, 44px in the page title; Segoe UI Emoji is acceptable on share pages.

## 4. Geometry

- **One inset, 12px** (`--inset`): sidebar top/left/bottom 12; toolbar top 12; sidebar↔canvas gap 12; right 12. Nothing floating touches the window edge. Mobile: 8px + safe area.
- **The inset is kept from the edge of the surface an object floats over, and the canvas is a surface.** The document column starts at `--canvas-offset` = inset + sidebar + inset (304 with the 280 sidebar), so the canvas's own left edge stands 12 from the sidebar's glass, and a pill floating over the canvas keeps the same 12 inside it: the breadcrumb, the mail nav pill and the settings crumb all land at 316, **24 from the sidebar's right edge**, at every width and on every surface. That 24 is two insets, not a wider one — the toolbar keeps to the canvas at its left what it keeps to the window at its right, and the sidebar keeps to the canvas what it keeps to the window. An earlier line here read "sidebar↔toolbar gap 12" and named half of it: the product was right by this rule and the line was wrong. The toast column is centred on the same canvas (§12, Toast).
- **What floats is sized by its content, not by the window.** The inset says how close a floating object may come to the edge; it never says the object reaches it. Every pill in the product is shrink-to-fit (breadcrumb, toolbar, toast) and so is the phone's bottom line, which is **two objects rather than one**: the **mobile tab bar** at the left inset, five slots of `--tabbar-slot` plus the row's 4px ends, and the **New circle** at the right inset, `--tabbar-h` square. Both stand `--tabbar-h` tall on one line. **One measurement gives the slot**: the widest label is still "Search" at 37.6 (Label 11/500), and "Tasks" measures 30.6 and does not take it. 9.2 of air on each side is 56.0, which is the 4px step. Five of them plus the ends is 288. **What the bar may take is the window less three insets and the circle**, those being its own inset, the circle's, and the air between them, which never closes tighter than the inset the two objects stand on. So the bar holds 288 down to 366, where the air is exactly 8, and the air is what the width spends: 32 at 390, 17 at 375, 72 at 430, 82 at 440, 409 at 767. Below 366 the slots give evenly instead, `(w − 78 − 8) / 5` a track, which is 46.8 at 320, and `minmax(44px, var(--tabbar-slot))` makes the tracks reach their floor at 306, where the bar is 228 and the circle still has its inset. Narrower again the two boxes stay 8 apart and what escapes is the bar's own content: `max-width` beats `fit-content`, so the box keeps shrinking past the 228 its five 44px tracks need, the row overflows a capsule that sets no `overflow`, and the last tab paints on bare canvas outside its own material and slides under the circle. Nothing ships there, so the floor stays where it is rather than being bought back by dropping the 44. New used to be the middle slot of six, a create standing between two destinations in a run of identical cells, and before that the bar divided the full width into five equal parts, 73px slots holding a 38px word, which reads as a backing laid under the screen rather than as an object standing on it. Measured per width by `e2e/mail-shots.spec.ts`.
- **Air around a word is not air between two words.** Two labels centred in equal tracks leave `track − (w₁ + w₂) / 2` between them, so the quantity to read is the widest adjacent **pair**, never the widest single label counted twice. Every slot carries a word now that the plus stands outside the bar, which gives four pairs and puts Tasks next to Pages. At the 56 slot Home↔Search measures 21.1, Search↔Tasks 21.9, Tasks↔Pages 24.3 and Pages↔Mail 28.4, so the minimum is still Home↔Search and the pair New left behind does not overtake it. A 20px minimum would be met by 54.9, so the check passes from 361 up and not below it: at 361 the track is 55 and Home↔Search measures 20.1, at 360 it is 54.8 and 19.9, and at 320 the track is 46.8 and the gap is 11.9, against 14.4 on the six-slot bar and 24.3 on the five-slot one that filled the window. 320 is the narrowest phone the e2e set still shoots, so unlike the 306 floor this one lands on a width that ships, and it is the measured cost of the circle taking 62 of the line. The 20 is a check the 56 slot passes above 361 and does not below it. It is not where the slot comes from, and the first draft of the bullet above said it was, on arithmetic for a pair the bar does not have.
- **The canvas runs between floating chrome, not only under it.** §7 gives the page canvas no edge band, so a paragraph passing the bottom line is drawn to the window's own edge and shows **between the two objects** as well as behind them: 32 of page at 390, 17 at 375, 8 from 366 down, and 72, 82 and 409 at 430, 440 and 767, the last width before the line is `display: none` and the sidebar takes over. Both objects stand on the 8px inset, inside the canvas's own 20px rule by 12, so the strip that used to show beside a centred capsule is gone and what replaces it is a column of the page between the bar and the circle. That is the better of the two: a strip 3px wide at 390 was a sliver of a word, and 32 is a run of text with an object at either end of it. The full-width bar had neither, by accident of its width rather than by anyone's decision, and least of all where it mattered most: a five-slot bar stretched across 767 is 751 wide with 150px slots, which is the failure this change is about, at its worst. Keeping the page hidden costs either a band on the canvas (§7's named ban) or a bar sized by the window (the bullet above), and text passing beside chrome is already what this product does at the top of a full-width page, where the article runs under the toolbar pills. So it stays visible: it is the two objects standing on the screen that make it so, and that is the change, not a side effect of it.
- **Concentric radii**: `R_outer = R_inner + padding`. Sidebar: row 14 + padding 12 = 26 (`--r-panel`). Toolbar pill: 36px tall → 18 (`--r-pill`, full capsule). Popover: item 8 + padding 6 = 14 (`--r-popover`). Dialog/sheet: control 10 (`--r-control` — buttons and fields in dialogs, palette rows) + padding 10 = 20 (`--r-sheet`). Palette 22. Table 10. Block 8. Sticker 14. Sidebar search field 16 (32px). Settings group 16 (row 8 + padding 8). A settings row is full-bleed inside its group and its content sits at a 14px inset, so it hosts **controls** (field, segmented, button — `--r-control` 10) and never a bordered box of its own: an r10 box at a 14px inset would need an r24 group to be concentric. A value that wants emphasis takes mono or a tint, not a ring.
- **4px step**; canonical spacing 4/8/12/16/24/32/48. Control heights: 28 (dense row), 32 (field), 34 (primary circle), 36 (toolbar pill), 44 invisible touch minimum (`brain-touch-hit`); `brain-touch-min` is the 24 of WCAG 2.5.8, for a dense row whose 44 would overlap its neighbour.
- **Widths**: sidebar 280, editor column 700 centred in the space right of the sidebar, palette 560, settings content 640, mail thread list 360.
- **Z-scale** (one, in tokens; components never write numbers): bg −1 / content 0 / scroll-edge 9 / toolbar 10 / stickers 15 / sidebar 20 / popover 30 / drawer 40 / modal 50 / toast 60.

## 5. Elevation

No shadows inside paper: tables are a 1px hairline ring, blocks a tint, sections an hr. Shadows belong only to what floats, graded by material thickness:

| Level | Shadow | Who |
|---|---|---|
| L0 | — | paper and everything on it |
| L1 thin | `--shadow-1`: `0 1px 2px ink/.05, 0 4px 12px -4px ink/.10` | chip, handle, tooltip |
| L2 regular | rim + edge-light + `--shadow-2`: `0 1px 1.5px .05, 0 8px 20px -8px .14` | pills, menus, popovers |
| L3 thick | rim + edge-light + `--shadow-3`: `0 1px 2px .05, 0 16px 40px -12px .16` | sidebar, palette, sheets |
| L4 modal | L3 + scrim `rgb(20 30 40 / .18)` (dark .50) | blocking dialogs; non-blocking panels have no scrim |
| Lift | `--lift`: `0 12px 28px -8px .22` | during drag only |

The sticker carries its own warm shadow (`--shadow-sticker`, `0 10px 24px -10px rgb(120 84 0 / .35)`) — it is an object on the desk, not chrome. Dark theme shadows have alpha ×1.8.

## 6. Motion

Springs in Apple terms (damping / response) mapped to framer-motion `{ type: "spring", bounce, duration }`. Presets live in `lib/motion.ts`; components never hardcode curves.

| Preset | damping / response | framer | Use |
|---|---|---|---|
| `SPRING_PANEL` | 1.0 / 0.30 | bounce 0, duration .30 | sidebar collapse/expand (focus mode), sidebar slot swap, settings section |
| `SPRING_SELECT` | 1.0 / 0.25 | bounce 0, duration .25 | selection capsule flowing between rows (`layoutId`), segmented control |
| `materialize()` | 1.0 / 0.22 | opacity 0→1, scale .96→1, `transform-origin` = trigger | menus, popovers, palette, dialogs; exit retraces the path in 120ms ease-in |
| `SPRING_SHEET` / `SPRING_SHEET_GESTURE` | 1.0 / 0.30, or 0.8 / 0.30 **after a gesture only** | bounce 0 / .2 | mobile sheets, drawer |
| `PRESS` / `PRESS_ICON` | — | scale .97 on pointer-down, 100ms ease-out; icons .90 | all buttons; respond on down, not on up |
| `HOVER` | — | 80ms in / 160ms out | all hover fills |
| `pageTransition` | — | crossfade 220ms + y 8→0, exit 80ms | page switch |
| `SPRING` (toast) | 500 / 32 | — | snackbar, countdown ring stays |

On materialising: a blur ramp on the glass element itself (animating `filter` on top of `backdrop-filter`) is double compositing. Materialize through opacity + scale; the "glass has arrived" feeling comes from the edge-light, which appears at 60% progress on its own `::before` layer. **Radix surfaces (menus, popovers, dialogs, the palette) materialize through keyframes on `data-state`** — `materialize-in` / `materialize-out` / `materialize-edge` and `dialog-pop` in `globals.css`, `transform-origin` from the Radix variable — so Radix keeps the unmount timing and focus-return leases; framer is for what physically moves (sidebar, selection capsule, sheets, drag). A dialog leaves the way it was dismissed: `dialog-pop-out` retreats, scale back to .96 over 120ms, because nothing happened, and `dialog-commit` lets go, scale out to 1.02 over 200ms `--ease-out`, because what the surface was holding has just been put on the page underneath. The second is opt-in through `data-commit` on the Content, set before the close and left there until the next run, since the keyframe reads the attribute at the moment it starts. A second closed state on a shared class has to be named in the reduced-motion block beside the first (`globals.css`), or reduced motion keeps a scale in exactly one place. Everything the user drags (tree rows, stickers, sheets) runs on springs from the current value, never on CSS transitions. Theme change is a 200ms colour crossfade, no brightness jump.

`prefers-reduced-motion: reduce` → opacity crossfades ≤ 160ms only, no scale/translate/blur/layout springs; `pageFade` instead of `pageTransition`, `materializeFade` instead of `materialize`; press without scale (the fill change stays); the live background stops. "Maximum animation" is delivered through springs and materialize, not through the number of moving objects.

## 7. Scroll-edge — an atom

**Edge blur/fade is reserved for lists and panels** (sidebar tree, mail list, settings content, palette results). **It is invisible at rest and appears only where content continues under the chrome. The page canvas has no edge band: toolbar pills are self-blurring glass.** A surface can still be read as carrying one without owning one, and on a phone it is easy to: the canvas is paper plus the two edge radials (§2), whose 900×560 sky footprint covers the whole top of a 390 window, so any opaque plate laid across that band cuts the ramp with a hard horizontal line and draws exactly the thing §7 forbids. That is what the mail reader strip was doing (§13). A gate that fires correctly is not the same as an edge that is absent — check what is painted, not only what `data-scrolled` says. Each edge is gated by what it stands for: the **top** edge by `data-scrolled` (the scroller's first pixel out of view, scrollTop > 0), the **bottom** edge by `data-scroll-more` (the last pixel out of view — content continues below; a list that fits, or one scrolled to its end, shows no bottom edge). Two variants of one atom (`components/ui/scroll-edge.tsx`):

1. **edge-blur** `<ScrollEdge variant="blur" />` — where a *list* goes under floating chrome (mail thread list under its pill toolbar, settings content top, a list bottom under a floating chip or the mobile tab bar). A sticky layer of height `chrome + inset + 28` (toolbar 36 → 76px), `backdrop-filter` + `mask-image`, `pointer-events: none`, z 9, a direct child of the scroller. Its layers sit at opacity 0 and fade in over 160ms ease-out (opacity only; instant under reduced motion) once the scroller carries `data-scrolled`. The two-step version — 12px solid to 30% and gone by 65% (the band the pill occupies) over 2px solid to 65% and gone at 100% — is the progressive blur; other scrollers take a single 10px step. The last step is 2px on purpose: a masked backdrop layer crossfades its blurred copy over the sharp content rather than shrinking the radius, so a 4px→sharp fade put a grey double image of a whole text line under the pill (the "shelf" found at the Phase 0 review). 2px→sharp reads as a faint halo. Edge-blur exists only where chrome overlaps a list — never on the page canvas, never decoratively at a bottom with nothing floating over it.
2. **edge-fade** `<ScrollEdge variant="fade">` — inside glass panels (tree in the sidebar, lists in popovers, settings navigation, palette results): `mask-image` on the scroller itself, 12px at the top with `data-scrolled`, 20px at the bottom with `data-scroll-more`, eased over the same 160ms. No backdrop-filter — cheap. One exception, `data-edge="chips"`: a wrapped tile flow (Smart sort's chips) has no repeating row band and ends wherever the fold falls, so 20px under a 28px chip reads as one chip dimming rather than as a list continuing, and the bottom edge carries 34px, a whole chip and its gap.

`data-scrolled` and `data-scroll-more` are set by `useScrollEdge` from IntersectionObservers on two 1px sentinels (first and last child of the scroller), off the scroll event path. The fade scroller and each blur edge own their sentinel; a scroller that is not one of those calls the hook itself (`ref`, `sentinelRef`, `endRef`).

**Cover edges — the two always-on bands.** The page cover does not end, it dissolves, and it does it twice. The alpha runs `--cover-dissolve`, 80% of the banner at both sizes (176 of 220 desktop, 144 of 180 mobile). The blur is shorter and sits inside it: `.brain-cover-foot` (124px desktop / 88 mobile, at the banner's bottom) and `.brain-cover-left` (the open canvas between the sidebar's right edge and the point the cover reaches full density, 160px) hold the scroll edge's construction ungated. The foot runs the pair — 4px fading in over the first third, 20px taking the last half, the step between them blur-to-blur and never blur-to-sharp. The left ramp does it with one 20px layer: it is longer than the foot's blur band and its alpha starts at the residue rather than at nothing, so a single radius fades in gently enough. Measured against a two-layer left band on the ray fixture the two frames are the same, and one layer is what keeps a covered page at 7 backdrop layers with a slot left for a popover. Neither band is a scroll edge and neither takes `data-scrolled`: the cover is a material boundary, not chrome over a list, and these are the only two places a blur band is permanent. Both stop at the sidebar's right edge — under the glass they would only compound the sidebar's own blur. The layers use `--cover-blur-1` / `--cover-blur-2`, remapped to `none` in every fallback block, where the mask carries the whole fade alone.

**A band lets its blur go before its own far edge.** A scroll edge may hold full blur to the end of its box because the scroller clips there. Neither cover band has anything clipping it, and a backdrop layer at full opacity does not stop where its box does: a 20px radius drags the cover's colour ~20px past the point the alpha has already given it up, and then vanishes with the layer. The foot ends in open canvas, so that showed as a 14px plateau and a one-pixel cliff — 26/255 across the whole width on a saturated cover, 3/255 on a pale one, which is why a pale fixture alone will not find it, and why measuring across a band never finds what only a walk down it can. So the blur's zero lands where the alpha's does, and on the way out the radii step down in the order the scroll edge uses on its trailing end: the wide one goes first and hands to the narrow one, which carries the last stretch to nothing. Measured on the ray fixture, worst 1px step down the band 29 → 4 dark and 28 → 4 light, at rest and travelling under the pills. Since the dissolve grew, the same walk covers the whole banner rather than its lower half and returns 6 dark and 7 light — both in the picture's own texture near the ramp, not at any edge. (`measureFoot` walks every open column of the canvas, since the failure is a line across the whole width and one probe column can sit on the only place it does not show). The left band's far edge lands on the sidebar's right edge, where the sidebar's own 28px takes over — the cut is invisible there by a coincidence of two numbers, not by construction, so it lets go too.

**The alpha is a mask, never a fill.** The ground under the cover is the canvas — `--paper` plus three static radial tints, on a shell that does not scroll — so what sits behind a given cover pixel changes with the scroll position and with x. A paper fill can match one of those and no more, which is what the pre-#198 foot got wrong once the canvas took over from paper. A mask matches all of them, because it takes the cover away instead of painting over it. It is also the only reason the cover can reach the sidebar as something glass can refract. Both edges run the same curve, `3u² - 2u³`, sampled at twelve equal steps of u; the left ones are that curve with its floor lifted onto `--cover-residue`.

**The dissolve is a curve over a long run, and that is two decisions.** A gradient interpolates linearly between the stops it is handed, so a short stop list is a polyline and every stop is a corner where the rate changes in one pixel. The seven-stop list this replaced put corners at 47% and 78% of the band: the rate crossed one of them 1.4 → 2.3 levels per pixel and the other 1.4 → 0.7, and a corner in a gradient is an edge — the fade acquired a beginning about 70px above the cover's bottom, vivid above it and draining below. That is what a reader means by a sharp fade, and the bottom edge, which by then measured clean, was not it. Smoothstep leaves the top and lands on the canvas with zero slope, so there is no corner to find at either end, and twelve steps hold the worst interior corner to 0.5 levels per pixel — under 8-bit quantisation over a band this tall.

Shape alone would not have been enough. The same curve over the old 124px band still peaks at 2.7 levels per pixel: the density has to go somewhere, and a short band concentrates it. So the run grew to 80% of the banner, which spreads the same loss over 139px of the ray fixture instead of 98 and drops the peak to 1.89 (dark 1.92, and 1.92 / 1.93 at 1180). What it costs is the picture: the banner holds full density for its top 44px only, and by its own midline the cover is at ~75%. On a radial fixture that reads as haze and costs nothing. On a photograph it is a real spend — the second one this cover makes, after the 452px of its left side — and it buys the one thing a cover cannot have, an edge. A longer run is available and keeps buying: at 200px the peak falls to about 1.7, and the picture holds full density for 20px. That is the trade, and 80% is where it was drawn.

`measureFoot` gates both. The cliff bar (worst 1px step ≤ 11) is read per column, because a layer stopping at its own box edge shows on the row it stops on. The rate is read off the mean of every open column instead: the mask is the same gradient at every x, so what varies between columns is the picture — on the ray fixture the worst single column returns 2.7 where the mean row returns 1.9. Off that profile it asserts a rate ceiling of 2.3 levels per pixel and a 5%→95% run of at least half the banner, and prints the onset and the whole shape. The list this replaced measured 2.75 over a 98px run and fails both. Neither is asserted on a pale cover, which swings 25 levels top to canvas and whose rate numbers are quantisation, nor on a scrolled frame, whose top is off-screen; those print and are read by eye. Mobile is not gated either — the banner is 180px and the harness runs at one device pixel per CSS pixel, so its 2.57 would need a bar of its own to mean anything, while on a phone's own screen the same fade lands at under 1.3 levels per physical pixel.

**The cover runs under the sidebar.** It bleeds left to the window's edge, and the sidebar — thick glass — blurs and re-saturates what passes beneath it, so a page with a strong cover tints its own sidebar. That is the decision, not a leak. It holds only because the cover arrives spent: the ramp does ~86% of its work on the open canvas, and `--cover-residue` (0.22) is what travels on under the glass, flat across the panel and tapering to nothing over the 12px that show raw at the window edge. Measured on the ray fixture, the sidebar's own content loses at most 0.43 of a contrast ratio in light (the Journal row 16.38 → 15.95) and 0.65 in dark (the Journal row 9.90 → 9.25); everything below the cover's 220px is untouched. The one item under AA is the Search placeholder, which is under it already without a cover (dark 4.31:1, by the ink-3 placeholder exception in §12) and reads 3.93:1 with one — no residue value rescues a number that starts below the line, so pay it on the placeholder if it matters, not on the cover. Focus mode and mobile have no sidebar and no offset: every left token is 0 and the mask is a no-op. `--cover-glass` and `--cover-ramp` are registered (`@property`) and transition over 220ms, so entering or leaving focus mode slides the dissolve with the sidebar instead of repainting a third of the picture in one frame; the offset itself still moves in one reflow (B5), and reduced motion drops the transition.

What it costs the image: 292px under the glass plus 160px of ramp is 452px of the cover's left side spent on the dissolve — 31% of the width at 1440, 38% at 1180. A symmetric fixture pays nothing for that. A photograph with its subject on the left pays all of it, and a cover has no repositioning. That is the price of the decision, not an argument against it — the alternative was the cut.

Performance: ≤ 2 layers per scroller, none on rows. Backdrop layer budget per viewport ≤ 8 (sidebar 1 + pills 3 + cover edges 3 or list edge 2 + popover 1). A covered `/p` counts 7 at rest, 8 with a popover open and 8 with the command palette open — the deepest stack the app can put over a cover, and it lands on the ceiling with nothing to spare. The palette costs one layer, not three: its list fades on `.edge-fade`, a mask on the scroller itself, which carries no backdrop-filter. All three counts are measured in `e2e/cover-shots.spec.ts`, since the `@release` budget test runs on a coverless page. iOS Safari edge-blur on sticky during momentum scroll may flicker (hypothesis, checked in Phase 0 on a device) — there the fallback is edge-fade with a paper gradient.

## 8. Hover — the rule

The concept's white-on-glass row hover (white .42 on glass .58) fails: ΔL ≈ 0.01. The norm:

- **Every interactive element has five states**: rest, hover, active (press), focus-visible, disabled. None is optional — a breadcrumb parent, a disclosure toggle and a menu item react like a button does. A text field has a **sixth, invalid**: it is the one control a form can reject, so it is the one control that has something to say about itself.
- **Minimum visibility**: lightness difference rest→hover ≥ 0.03 oklch (measured on the dev stand by `scripts/glass-stand-shots.mjs`: .043–.080) **and** a second signal where the element has one (icon ink-2→ink, the "…" button appearing, an underline on a link).
- **One mechanism**: hover is the **ink tint** `rgb(29 29 31 / .07)` (dark: white .08) **layered over whatever fill the element has** — on an element without a fill of its own it is the `background-color`; on one that has a fill (glass pill, chip, the selected capsule, the toast's paper pill, table handles) it is a `::after` layer (`.tint-hover`, `--hover-tint`) fading in by opacity, so the 80ms in / 160ms out timing is the same everywhere (a background-image swap would snap). Lightening a white fill (the concept's pill .80, chip .72, selected .86) measured ΔL < .01 over paper on the stand: white on white. So a pill, a chip and the selected capsule all take the tint; the filled primary and the ink button shift their fill lightness by .08 instead. Dark: the tint over the selected capsule darkens (`--hover-tint-selected`, black .12) because white over white .14 dropped ink to 4.36:1.
- On paper: list and table rows — blue .06–.08; editor blocks — ink .035 + 8px outset; fields — the ring strengthens one step (`--hair-field` → `--hair-field-strong`), blue on focus.
- **Invalid** is `aria-invalid="true"` on the input and nothing else — one source for the assistive name and the paint, so the two can never disagree (`.field:has(input[aria-invalid="true"])`). It walks the same ladder in red: `--hair-field-invalid` (red .70 — 3.75:1 against paper, 3.69:1 dark) at rest, full `--red` on hover (5.20:1 / 6.34:1), 1.5px `--red` on focus — the error colour holds through focus, because blue there would say the value had been accepted. Hue is never the only signal: the message that set `aria-invalid` sits on the row, and the rest ring keeps 1.4.11's 3:1 on its own.
- Press: scale .97 on pointer-down (icons .90), 100ms ease-out, the hover fill stays; reduced motion keeps the fill and drops the scale. Disabled: opacity .4, no pointer events.
- **Every `:hover` rule lives inside `@media (hover: hover)`** (`app/globals-hover.test.ts` holds it). A touch screen that can reach one paints it on the tap and keeps it until another tap takes it away, which reads as a selection that will not clear — the second half of "the greys are too bright on the phone". A finger gets `:active` instead, carrying the same tint: `.tint-hover` for anything with a fill, and its own rule on the four row families that have no press scale to fall back on (tree row, palette row, menu item, dialog row). What is deliberately outside the guard is everything in those selector lists that was never a pointer state — `:focus-visible`, `:focus-within`, Radix's `[data-highlighted]`, an open menu's `:has([data-state="open"])`, a selected row's `[data-selected]`.
- Hover applies instantly on pointer-down; `@media (hover: none)` removes hover-only affordances (handles, the "…" reveal) but not press fills. The same query gates **autofocus**: the hub's field takes focus on arrival only under `(hover: hover)` — a focused field on a touch device raises the keyboard on every visit to Home, and the width says nothing about the finger (an iPad at 1024 and a phone in landscape at 844 both read `hover: none`, and both used to arrive with the field focused).
- Focus: `html[data-kbd] :focus-visible` → `outline: 3px solid blue/.55; outline-offset: 2px; border-radius: inherit`; inside capsules offset −3 (`.focus-inset`). **The ring is keyboard focus only** (`data-kbd` + `:focus-visible`): a pointer press shows scale + tint, never the ring — no `:focus` / `:active` rule draws an outline, and the stand's active column carries none. A text field is the exception by convention: its own 1.5px blue ring is `:focus-within` on the field for every modality, never the keyboard ring.
- **The editor keeps Tab, and Escape is the way out.** Inside a page Tab indents a code block, moves through table cells (adding a row from the last one) and nests a list item; whatever none of those take is still kept, so the focus never drops out of the text with the keys typed after it. Escape, when no menu or popover answered it first, moves the focus to the first control after the editor (where Tab would have gone), not to the title, whose field would take the next keys as a rename. A page that cannot be edited lets the browser have Tab.
- Guardrails: `e2e/design-audit.spec.ts` hovers every control on the stand and asserts a computed change, and clicks a button (no ring) then Tabs to it (ring); `scripts/glass-stand-shots.mjs` measures ΔL from pixels.

## 9. Icons

Solar stays (`scripts/gen-icons.mjs` + `solar-icons.generated.ts`).

- **Linear at rest, Bold when selected** — a pair like SF Symbols regular/fill (mobile tab bar, settings navigation, pinned chips when active). `<Icon name="home" variant="bold" />`. Pairs are declared in `PAIRS` in the generator; a bold exists only for those.
- Sizes: 16 in rows and pills, 18 in toolbar buttons, 20 in settings navigation and empty states. Stroke 1.5 in a 24 box at 16px gives ~1px — visually equal to SF regular at 13pt.
- Colour: ink-2 in rows, ink in pills and on hover; a meaningful icon is never ink-4.
- Optical alignment: asymmetric glyphs (share, pen) shift by 1px; checked on the stand next to SF text 13/500.
- `gen-icons` is the only path; new names are added as `-linear` / `-bold` pairs.

## 10. Named bans

1. **No glass on glass** — a second backdrop-filter inside glass.
2. **No text over a backdrop-filter** — a blurred layer is never the ground under a paragraph, a table, a long list or anything editable. Which opaque ground a surface stands on is that surface's own decision: the editor and tables take paper, Mail takes the canvas and gives paper only to the HTML message (§13).
3. **No hard edge** — no 1px line between chrome and scroll; only scroll-edge.
4. **No shadow in paper** — shadows only on what floats. Home's tiles float over the sky (§12, Home) and are the one exception on a content surface.
5. **One ink-filled primary per surface**; yellow only as a transient handle or on a sticker; no blue fills, no coloured glass.
6. **No per-row glass** — no backdrop-filter on rows, cards, cells, or inside lists > 20 items.
7. **No edge-hugging chrome** — everything floating keeps the 12px inset.
8. **No CSS transition for gestures** — anything dragged runs on springs from the current value.
9. **No new type size** outside the registers, no fixed tracking.
10. **No glass on share/print** — the public page and print are paper only.
11. **No side stripes, no gradient text, no decorative cards** — carried over from v1. A Home tile is not decoration: it holds live content or it is not drawn.
12. **No emoji/icon substitution** — never swap Solar for another set in one place.
13. **No plus, cross or check inside a circle or a square** — the control already
    supplies the shape. A ring drawn inside a round button is a second shape for
    one action, and at the 14–18px these run at, the enclosure takes the weight
    the glyph itself needs to read: the ringed check on a section header spends
    most of its ink on the ring and about 4px on the mark that carries the
    meaning. The enclosure is not information. `add`, `close` and `check` are
    drawn bare (`scripts/gen-icons.mjs` → BARE, held by
    `ops/design-guardrails.test.ts`), and a plain-X close button never gets
    there by hiding a ring in CSS. No exception for the check that marks the
    chosen row in a menu or a list: that mark has the least room of the three,
    so the ring costs it the most. What this does not ban is every circle —
    `smile-circle` is a face, `pen-new-square` is a page, `clock-circle` is a
    clock. There the shape is the drawing.

## 11. Atoms in the repo

| Atom | Where |
|---|---|
| Tokens | `app/globals.css` `:root` / `.dark` / `@theme inline` — v2 block (`--accent` / `--accent-ink` / `--accent-hover`), matte fallbacks, z-scale, concentric radii |
| Materials | `@utility mat-thin / mat-reg / mat-thick`, fills `mat-fill-selected / mat-fill-chip / mat-fill-hover` |
| Type registers | `@utility text-title … text-kbd` |
| Scroll-edge | `components/ui/scroll-edge.tsx` (`ScrollEdge`, `useScrollEdge`) + `.edge` / `.edge-fade` |
| Background | `components/ui/background.tsx` (`Background`), `html[data-bg]`, `lib/appearance.ts` (`setBackgroundMode`) |
| Springs | `lib/motion.ts` (`SPRING_PANEL`, `SPRING_SELECT`, `SPRING_SHEET`, `SPRING_SHEET_GESTURE`, `materialize`, `PRESS`, `HOVER`) |
| Icons | `components/ui/icon.tsx` (`variant`, `IconSize`), `scripts/gen-icons.mjs` (`PAIRS`) |
| Focus ring | `html[data-kbd] :focus-visible`, `.focus-inset` |
| Components | §12 — `components/ui/*` on the `Components (v2)` block in `globals.css` |
| Dev stand | `/dev/glass` (development only); `scripts/glass-stand-shots.mjs` re-shoots the frames and re-derives the contrast and hover tables beside them, into a directory this repository does not carry — the script's header says where |
| Guardrails | `ops/design-guardrails.test.ts` (blur only in the material layer, register sizes in `components/ui`), `e2e/design-audit.spec.ts` `@release` (hover walk, no nested material, materialize without filter, scroll-edge gating) |

## 12. Components

**A child page is a link in its parent.** Creating a child appends a standalone
`[icon title](/p/id)` paragraph at the end of an ordinary parent's Markdown,
unless the body already links it. Moving a child removes its standalone rows
from the old parent and files it in the new one; Trash removes those rows and
restore files it again. Inline mentions stay as written. Boards, collections,
collection rows and app pages do not receive automatic child links. The owner
editor has no separate “Not in this page” footer. Child links use the ordinary
page-reference block, its keyboard behavior and its motion. Shared pages keep
their existing authorized child list. Existing notebooks are backfilled once;
see `docs/superpowers-notes/child-page-links.md` for the startup mechanism.

Delivered in Phase 1. Styled by the `Components (v2)` block in `globals.css` (plain classes, so a consumer's stale utilities lose); every interactive one carries the five states of §8 and renders statically on the stand through `data-hover` / `data-active` / `data-focus` / `disabled`. Type is Control 13/500 unless noted.

| Component | API | Spec |
|---|---|---|
| Button | `<Button variant="glass" \| "quiet" \| "ink" \| "accent" \| "destructive">` (`ui/button.tsx`; `solid` / `ghost` / `pill` are v1 and go with the train) | glass: regular capsule 32, floats on paper, hover tint. quiet: ink-2 text, hover tint + ink — except inside a toolbar pill or the breadcrumb, where the rest colour is ink (§1: a travelling pill carries ink only; `.brain-topbar` enforces it). ink: `--accent` fill r10 32, hover ±.08 — dialogs' primary. accent: ink circle 34, ≤ 1 per surface, never yellow. In the sidebar head it is the trigger of the New menu and answers to “New”, not “New page”: what it opens names the act, and ⌘⌥N still makes a page outright. destructive: red 600 text, red tint .08 hover — never a red fill. Press .97 (CSS `:active`). |
| IconButton | `<IconButton size={28 \| 34 \| 36}>` (`"sm"` / `"md"` are v1) | capsule; icon ink-2 → ink on hover + tint; press .90. 28 in rows and menus, **34 beside the accent circle** (the sidebar head’s bell: a pair of controls that mean the same kind of thing cannot be two sizes, and the size belongs to the atom rather than to a class at that one call site so the hover, the press and the focus ring stay the family’s), 36 inside a toolbar pill — where the rest colour is already ink (§1, same rule as Button quiet). The sidebar foot's Trash and theme toggle are this atom at 28: the toggle used to be a v1 square of its own (ink-3 at rest, a .04 tint, ΔL .035 on §8's .03 floor), and a sidebar rule pinned every icon button to ink-2 through its hover; both measure ΔL .08 light / .09 dark now, beside Settings at .056 / .076 (`docs/design/shell/foot-*`). |
| Field / SearchCapsule | `<Field on="paper" \| "glass" icon trailing>`, `<SearchCapsule shortcut>` (`ui/field.tsx`) | paper: 32, r10, ring `--hair-field` → `--hair-field-strong` on hover → 1.5px blue on focus, Table 14/400. All three states are the same 1px `box-shadow` ring, so the boundary keeps its corners; a settings field takes no patch of its own. `aria-invalid="true"` runs the same ladder in red (§8) — the atom's sixth state. glass: ink fill .055 → .10 on hover, blue ring on focus; never a second material. SearchCapsule = glass field as a capsule (r16) with a `Kbd` at the right. |
| Kbd | `<Kbd>` (`ui/primitives.tsx`) | Kbd 11/500, ink-2, r6, 18 tall; fill from the surface — `--kbd-fill`: white .70 + rim inside a material, ink .05 on paper. A label is written once in Mac glyphs and the chip carries the Ctrl spelling beside it (`⌘⌥N` and `Ctrl+Alt+N`, `lib/shortcut-keys.ts`); `data-platform` on `<html>`, stamped before the first paint, shows one and hides the other, so the chip is right in the first frame on Windows and Linux and the hydrated tree still matches the server's. A `title` cannot be swapped in CSS: `useShortcutTitle` leaves the shortcut off until the platform is known. |
| Chip | `<Chip emoji \| icon active>` (`ui/chip.tsx`) | pinned tile 28 r14: white .50 fill, highlight + rim, 600 ink; hover tint; `active` = bold icon pair. Matte: ink tint .05. |
| TreeRow / TreeInsertion | `<TreeRow title emoji \| icon depth selected hasChildren expanded onToggle menu dragging dropInto dropEdge dropDepth layoutId>` (`ui/tree-row.tsx`, presentational — `tree/sortable-tree.tsx` adopts it in the train) | 28 capsule r14: hover tint + "…" slot revealed (always on `hover: none`); selected white .78 capsule, 600, flowing on `SPRING_SELECT` via a shared `layoutId` (plain under reduced motion); `dragging` lifts (`--lift`, scale 1.02). A drop means one of two things and the row says which, never both: `dropInto` rings the whole row yellow (the page goes inside this one), `dropEdge` pins `TreeInsertion` — the 2px yellow line with a dot — to that edge at `dropDepth` (the page lands beside it, at that parent's indent). Neither appears where a drop is impossible. |
| Sidebar slot back row | `SlotBackRow` (`shell/sidebar.tsx`, `.brain-sidebar-back`) | while the sidebar slot hosts **Settings**, a quiet `tree-row` (28 capsule, Control 13/500, hover tint, press .97, 44px coarse target) above the slot content — chevron + **"Back"** — returns the way it came, through the surface's close semantics (history.back when entered in-app); the wordmark stays a secondary path. Mail had one of these too while the panel hosted its rail. It navigates itself from the head of its own column now (see §13), so the panel keeps the page tree with the Mail row marked in it, and there is no second surface in the slot to come back from. It said "Brain" until the word was standing twice in four lines, under the wordmark, naming the product the reader was already inside. A place-name cannot replace it either: the row follows history, so Settings opened out of Mail lands in Mail and "Pages" would be wrong exactly there. "Back" names no place and so cannot be wrong, and it matches the mobile settings header. The phone's Search and Pages used to draw a row like this one and now draw none: each owns a history entry, so the system Back and the iOS edge swipe leave them, and the Home tab owns the surface underneath. A surface that can be left three ways does not need a fourth drawn on it. |
| Mobile tab bar + New circle | `<MobileTabBar homeActive searchActive tasksActive pagesActive mailActive hidden searchRef pagesRef onHome onSearch onTasks onNew onNewTask onNewMessage onPages onMail>` (`mobile-tab-bar.tsx`, `.brain-mobile-tabbar` / `.brain-mobile-new`) | **two objects on one line** below md, both `--tabbar-h` (54) tall at the bottom inset. Left inset: the thick capsule at `--r-sheet` holding five slots of `--tabbar-slot` 56 on the row's 4px ends (Home, Search, Tasks, Pages, Mail), Linear at rest and Bold when current, the word under the glyph at Label 11, `brain-touch-min` and `.focus-inset` on every one. Right inset: the ink circle, 54 square, wearing the bare plus (§10 ban 13) and named "New" like the sidebar's, the surface's one ink-filled control (§2 → Primary). **It opens the New menu, as a sheet above the line**, the same menu the sidebar's circle opens, in the sheet form the When picker and the composer already take below md, so a phone that made a page outright while the desktop asked which of three things to make would be two products wearing one plus; hover lightens the fill by .08 and press scales .97 at 100ms, both on the circle inside the button so the hide's transform and the press's never contend for one property. §4 sizes the bar: the window less three insets and the circle, so it holds 288 down to 366 and gives its slots evenly below that, never under the 44 track floor. **They are siblings with no wrapper and one state**: `hidden` writes `data-hidden` on both, and both leave on the same 200ms transform and opacity, so a sheet, the keyboard or the palette takes the whole line rather than leaving a circle standing over an open sheet. The circle carries `fixed` beside `brain-touch-min`, which is the opt-out that helper's `:not(.fixed)` guard asks for; without it the touch rule pins the button to `position: relative` and it leaves the line. The circle comes last in the document, after Mail, so Tab reads the line left to right. `--tabbar-reserve` (`--tabbar-h` + two insets + the safe area) is what the canvas, the palette list, the Pages list and the mail column keep clear at their end. Search and Pages render their own copy inside their focus scope, so there is only ever one bar and one circle in the tree. Above md both are `display: none` and the sidebar takes over. New used to be the fourth of six slots inside the bar, a create between two destinations in a run of identical cells. |
| BreadcrumbPill | `<BreadcrumbPill items=[{ emoji, label, href \| onClick }]>` (`ui/breadcrumb-pill.tsx`) | regular pill 36: parents ink 500 in 28 r14 segments, hover tint + underline, press .97; `›` ink-4; current 600. Meta is not inside. **One segment waits for the title** — see below. |
| ToolbarPill / ToolbarDivider | `<ToolbarPill>` hosting `IconButton size={36}` / `Button variant="quiet"` (`ui/toolbar-pill.tsx`) | regular capsule 36, hairline 18 between groups; self-blurring, no edge band under it. |
| FloatingToolbar | `<FloatingToolbar container pages ai>` (`editor/floating-toolbar.tsx`, `role="toolbar"` `aria-label="Text formatting"`) | regular capsule 36 over a text selection: AI (capability-gated) · Bold · Italic · Strikethrough · Code · H1 to H3 · ¶ · Bullet list · Numbered list · Task · Quote · Table (that last group hidden inside a table) · Link · Colour. **Link is one field for both kinds of link** (`aria-label="Link"`, ⌘⇧K opens it too, since ⌘K is the palette's): it takes the bar's place in the same 260 submenu as the page search always did, the same input (13px, 16px below md so iOS never zooms) and the same 32px rows under it, and on a phone it fills the bar docked above the keyboard. Words typed search pages; text that reads as an address (`https://`, `http://`, `mailto:`, `www.`, `name.tld/…`, a mail address) puts one row, "Link to <address>", over the page rows, and Enter or that row puts the link on the selected words, which stay (`linkSelection`, the same path as a page). A bare domain with nothing after it (`notes.md`) is an address only while no page is titled like it: a page named like a file is a page first. One of this Brain's own page URLs, absolute or `/p/<id>`, typed or pasted over words, links the words to the page as `[words](/p/<id>#words)` (`hrefForWords`), never as a page href, which would read back as a chip and lose the words. A URL pasted over selected words links them the same way, across lines too, and a bare address typed into a line is a link once the space or Enter after it is typed (after the start, whitespace or `( * _ ~`, as GFM reads it; Backspace right after the space takes the link back out). An address typed alone on its line and finished with Enter becomes the card a paste of it makes, with the caret on the line after, so the two open the same next time. **A plain click on a web link opens the field over it** with its address and two rows, "Open link" and "Remove link"; Enter rewrites the address over the whole link, emptied it removes it, Escape gives the caret back; a modifier click stays the browser's, as for every link. A read-only editor (a lossy load, a frozen page) has no field at all: there a click opens the link. A page link, linked words, an attachment and a link card keep their own click. Link to page keeps the selected words and links them to the page as `[words](/p/<id>#words)`: the fragment marks words a reader linked, which every reader of a body takes for an ordinary link, so they never become a page ref (a chip with the live title), never count as a page row a move sweeps, and do not count as a structural child link. A click opens the page in the app. A hand-written `/p/<id>#words` meant as a heading anchor opens the page at its top. Task wraps the selected block(s) into an unchecked `- [ ] ` item and lifts back to a paragraph on a second press, `aria-pressed` carrying which state the line is in. |
| Writing bar + docked bars (phone) | `<WritingBar container tasks onHeight>` (`editor/writing-bar.tsx`, `role="toolbar"` `aria-label="Writing"`); the selection toolbar's `dockOffset`; `editor/touch-dock.ts`, `editor/scroll-band.ts` | **On a touch screen** (`(hover: none) and (pointer: coarse)`, the one query in `touch-dock.ts`) the two editor bars leave the capsule and dock **full width above the keyboard** on one material (`DOCK_CLASS`: hairline `line` on top, `paper`, the toolbar's own `TB` at 36, the lowest bar carrying the safe-area padding). The writing bar stands while the caret is in the page, no selection needed: Outdent · Indent · Task · Undo · Redo · Slash … Dismiss keyboard at the right edge, where iOS keeps its own; a press the line refuses is drawn disabled off a dry run of the same command (Tab parity, nothing else). The selection toolbar stacks on it while words are selected, through the height the bar reports. `bottom` is the visual viewport's inset (`visualViewport`), so both follow a pan over the page. The scroll band ProseMirror keeps the caret out of (`scroll-band.ts`, a plugin prop, never `setProps`) grows by the keyboard's **height** once it passes `KEYBOARD_MIN` (120, the shell's own tab-bar threshold) plus each docked bar, and the editor root is padded by the same so the last line can come up; the caret is scrolled up **once**, when the keyboard arrives, never per resize frame or pan. **A hardware keyboard shows no inset:** an iPhone with a Bluetooth keyboard gets the bar at `bottom: 0`, over the tab-bar line the shell hides only for a software keyboard; an iPad with a trackpad answers `hover: hover` and gets the capsule and no writing bar. Reduced motion: both bars fade, no travel. |
| Menu / popover | classes `brain-menu` (on Radix `Content`), `brain-menu-item`, `brain-menu-icon`, `brain-menu-sep`, `brain-menu-label`, `brain-menu-sheet` — `tree/row-menu`, `page-actions-menu`, `new-menu`, `category-picker`, `emoji-picker`, `mail-nav` | regular material r14, padding 6, items 32 r8 ink 500, icon ink-2 → ink on highlight, tint on highlight, disabled .4; Label 11 section titles (sentence case); lists inside scroll under an edge-fade. Materialize on `data-state` (keyframes), exit 120ms. **The New menu is the one under the plus** (`new-menu.tsx`, both the sidebar head’s accent circle and the phone’s circle): a **New** group of `Task` (`checklist-linear`) and `Message` (`letter-linear`), the glyphs the Tasks tab and the Mail row already wear, then a `brain-menu-sep`, then a **Page** group holding Blank page and the five templates with their emoji, unchanged. It was a template menu labelled “New page”, which meant the one button in the product that says MAKE SOMETHING could make only one of the three things Brain keeps. **Message is absent, not dimmed**, when no connected account carries both `compose` and `send` (`mail-compose-available.ts`, one answer per session, shared): a row that can only apologise is worse than no row. Task and Message run through `useDeferredMenuAction`, because both put a caret somewhere and a caret moved inside Radix’s focus scope is one Radix takes back as the layer tears down. **Below md it is a sheet**: `brain-menu-sheet`, `100vw − 16` on the inset above the phone’s line, the composer’s grip, `SPRING_SHEET` in and the drag out, the material animating nothing and the hold keyframe the When picker’s sheet already uses. Same rows, same order, because a sheet is a shape and not a second menu. |
| When picker (D4) | `<TasksWhenPicker value today mode onPick trigger ariaLabel>` and `renderWhenPicker({ value, today, mode, reduce, onPick, onDone })` (`tasks-when-picker.tsx`) | the **thick** material at r14 and 264, which is seven 36px day cells on the menu material's own 6px padding. It takes the composer sheet's glass and blur rather than the menu's regular pair, on a pointer and on a phone alike, because a 7x6 grid of numbers is the one popover in the app where a stray glyph read through the material is indistinguishable from content (ban 2: a blurred layer is never the ground under a table). In deadline mode a **Deadline** caption stands at the top of the panel in the label register at ink-3, since the chip that opened it has already turned into `15 Sep` and the word appeared nowhere else but on the button that clears it. Rows in order: **Today** with the star, **This Evening** with the moon while the picked day is today (taken out of the tree otherwise, never dimmed, because a control that advertises itself and then refuses is the one shape a control must not have), a Monday-first **month grid** with today ringed in `--blue-rim` and the picked day an ink capsule, **Someday** under the grid with the archive box, a **Reminder** row opening two spinners at 09:00 (an hour and five minutes a press), each spinner its value with a vertical pair of 16px chevrons 6px to its right, up over down, and the colon 12px clear of the hour's pair; then **Clear** and **Done** in the foot, Done the quiet button carrying ink text at 600 and Clear beside it at ink-3, because ban 5 allows one ink fill per surface and the chosen day has it. Outside the month is ink-4 and before today is ink-3, both still pickable, since a deadline in the past is a real thing to record. Hover on a cell is `--blue-tint`, the list-row value of §8. The Reminder row waits for a day to be picked, because `lib/tasks/model.ts` refuses a clock without one, and Someday takes the clock and the evening off with it. A quick row (Today, This Evening, Someday, Clear) commits at once and closes: one tap, one write. The grid and the clock edit a local value and leave the panel standing, so a reminder can follow its day. Done, a press outside and the sheet's drag away commit that value once and close, Escape closes and discards it unless a quick row or Done has already answered (that write is on its way, so the key is inert), and a value that ends where it began writes nothing. A pick is discarded when the panel goes away without a close at all: a refetch, a row leaving, a route change. The row folds only after the panel has gone, and the write leaves with the picker already out of the document. **A press inside a panel the row opened is not a press on the row.** The panel is portalled to the end of the document and React carries its events up the tree the portal was DECLARED in, so a day cell reached the row's own handler, folded the row, and took the picker away before the day it was holding had gone anywhere: `openRow` asks containment of its own element before it answers anything, which covers every panel a chip opens rather than marking each portal. The chips themselves are inside the row, so each one carries `data-task-control`. The Category chip was the one that did not, and its press folded the row instead of opening the list. In a note the `+ Task` popover is this picker with one Inbox row above it, a `role="dialog"` named When on an `aria-haspopup="dialog"` trigger, and there Done and the quick rows create the task while a press outside, Escape or the note scrolling under it cancels, because a create has no Undo. It opens on the line's own record, so Clear on a line with a date clears it, and a route that refuses leaves the value one press away rather than spending it. Its Inbox row is handed down to the picker like every row the picker draws, so the no-op rule (a line already in the Inbox sends nothing), the waiting state and the refusal path are one rule rather than two. **One write leaves at a time and nothing queues behind it.** From the press to the answer the panel is `aria-busy`, its rows, its month label and its grid at ink-3 with the pointer off, and Done, Clear, the month arrows and the clock disabled; a press made there is neither sent nor remembered, since a word held back is filed a moment later out of sight of the reader who named it. Escape still closes and cancels nothing, the value being already with the route. An acceptance closes the panel; a refusal gives it back with the route's own reason on its one refusal line, and the same press writes again. The no-op rule measures against the last value a host TOOK, never against an optimistic one, so a refused value is one the panel can send again and a line this panel has moved to Today sends nothing on a second Today. A reason that arrives with the panel already gone (Escape, the note scrolling under it) is dropped rather than written into a node that has left the document: this popover has no toast by the decision two sentences up, and the line still wearing its ghost is what says nothing was filed. The row's chip is the other host and does have one: a refused reschedule there puts the row back and speaks in the shell's toast (`tasks-actions.ts`). A panel opened over a line that is already saving refuses its press out loud ("The last change is still saving") rather than taking it, because two records contending for one checkbox is the state with no honest reading. Keyboard: arrows a day, up and down a week, Home and End the ends of the week, PageUp and PageDown a month, Enter picks. Cells carry `.focus-inset`, the grid having no gap for a ring at +2 to land in. The grid travels 6px from the side the month came from over `DUR.base`, and stands still under reduced motion. The month label is the one live region and is written only when the words change, so a clock step does not announce September again. Below md it is full width under the row it belongs to (`calc(100vw - 16px)`, the material's `min-width` floor taken off). **One object, one animation**: the material's materialize keyframes are off for the sheet form in both directions, so the arrival rises on `SPRING_SHEET` alone and the dismissal continues off the bottom on the same spring rather than dissolving where it stands over the list. What holds the node while that exit plays is a keyframe that draws nothing, at the spring's own 300ms. The composer's grip carries the drag (`use-sheet-gesture.ts`, shared with the mail composer) and a release short of both thresholds returns it on `SPRING_SHEET_GESTURE`, the one preset with bounce, because that one had a finger behind it. The body rides `ScrollEdge variant="fade"` capped on `--radix-popover-content-available-height` less the material's 12 and `--tabbar-reserve`, so a short window scrolls the grid instead of putting Done past the bottom edge. **It returns DOM and React wraps it**, because the note's promote popover is a ProseMirror widget with no React tree to hang a component from: one drawing, two hosts, the `tasks-checkbox.tsx` arrangement. **`input[type=date]` and `input[type=time]` are banned under `app/`, `components/` and `lib/`**, on a pointer and on touch alike (D4 reverses the 0.10.0 ruling that touch keeps the native control), and `ops/design-guardrails.test.ts` holds it. |
| Tasks row selection (D5) | `.brain-tasks:is(:focus-within, :has([data-state="open"])) .brain-task-row:not([data-expanded]) > .tree-row-capsule`, `.brain-task-row > .tree-row-capsule`, `html[data-kbd] .brain-task-row[data-selected]`, `html[data-kbd] .brain-task-row:focus-visible` (`tasks-row.tsx`, `TASKS_SELECT_LAYOUT_ID`) | **The selection is a place, not an emphasis.** A whole column of tasks is one weight of one size, and the grey plate under the row the arrows stood on read as the row being important rather than as the row being current. The capsule keeps its shape and its flow between rows on `SPRING_SELECT` through a shared `layoutId` (dropped under reduced motion, so it appears in place) and draws at `--fill-glass-hover`, the tint the sidebar's own rows take on hover: enough to find, not enough to shout. The title keeps its weight, so nothing on the line moves when the capsule arrives. **The cursor is drawn while the column is holding the focus**, and the fill is on the column's state rather than on the capsule's own box: a press somewhere else on the page takes the paint and leaves the place, so a Tab back finds the capsule on the same row. A panel the column opened counts as the column, since Radix moves the focus into a portal at the end of the document and `data-state="open"` on the trigger is inside the column; an expanded row is excluded by name, because it wears the one fill of I1. **The row is what holds that focus**: `tabIndex={-1}`, script-focusable and out of the Tab order, the roving convention the picker's own grid cells use. Nothing in the column could hold it before, so a press on a row sent the focus up to `.brain-main` and `:focus-within` was false in the one case it has to be true. Keyboard focus adds the ring as everywhere else, `outline-offset: -3px` so it cannot clip on the column's edge, gated on `html[data-kbd]`; a focusable row answers the global ring at +2 as well, and two outlines on one capsule is two rings, so `html[data-kbd] .brain-task-row:focus-visible` overrides the OFFSET alone and the colour and the width stay the global's. **An expanded row folds on a press that lands outside it**, and a press is a pointer that goes down and comes back up within `PRESS_SLOP_PX` (8) of where it landed: `pointerdown` is the first event of a touch scroll, so a fold spent on the way down took the row with every finger dragged past it. The decision is still taken on the way down, where a layer the row opened is still flagged to be seen, because the press that dismisses a layer belongs to that layer and the row is the next press. A fold the reader pressed for leaves the focus where the press put it; every other fold hands it back to the row, so Escape from a chip cannot take the paint away with the chips and leave the reader neither fill nor ring. The selection is a roving attribute, the way the palette's is. A selected row's hover fill steps aside rather than stacking a second tint on the first, through `:not(:where([data-selected]))`, which weighs nothing, so the completed and history refusals go on beating it on order. **An expanded row is ONE layer.** It painted `--blue-tint-2` plus a `--blue-rim` hairline with the capsule still stacked under it, three fills on one row, and since a row cannot be expanded without being selected the quiet version above was never what a reader saw. It takes `--blue-tint`, the list-row value of §8, once, and the capsule under it draws nothing. **The tail reserves its 16px glyph slot on every row**, with or without a glyph to put in it, so a row carrying `restart` does not push its clock 22px left of where a clockless row ends: one right-aligned column down the axis a reader scans. **A completion does not travel.** The struck row fades out where it stands over `DUR.base`, the rows below close the gap on the layout spring, and it fades in at the foot of its group; it used to ride that spring down the group at full opacity and print itself over the rows it passed, so an open task briefly wore a filled box and a strike. Reduced motion reorders instantly and fades nothing. |
| Tasks head | `<TasksListTitle view categories titleRef onSelect>` and `<TasksListMenu>` (`tasks-list-menu.tsx`), `.brain-tasks-title-block`, `.brain-tasks-title`, `.brain-page-meta`, `.brain-tasks-head > .toolbar-pill` | **The column has the head a note has.** It started at the pill band plus 8, so the first thing on it was a row and a short list hung off the top of the screen with nothing to read it against; it starts at `--canvas-top` now, the line a page title sits on, 76 on desktop and 72 on a phone, on the same 700 measure. The first line is the list's own word in the Title register — Today, Upcoming, Inbox, Someday, Logbook, or the category, "No category" when the word is empty. **That word IS the list switcher**: the same menu the band's pill opens, the same rows, the same `onSelect`, drawn as a quiet button with the breadcrumb's marker weight (`alt-arrow-down-linear` 16 at ink-4) after it, hovering on the ink tint at r8 and pressing on the product's `scale(.97)`. It comes first in the column, so Tab reaches the switcher before the capture row. **Two `Dropdown.Root`s share one menu body**, because a Root has exactly one Trigger and whichever of the pair hosted it is the one Radix returns focus to on close — including while it is `visibility: hidden` and out of the tab order, which is a focus landing on nothing. Only one of the two is ever reachable: the title while it is on screen, the pill once it is not. **One caption, and only Today has one** — the weekday and the full month, "Tuesday, 16 September" (`longDayLabel`), on `.brain-page-meta`'s own spacing (min-height 20, margin −8 0 12), since Today is the one word here whose meaning is a date. Every other list and every category carries no caption and no reserved space, and no count: the group headers already say "Today · 2". **The band's pill waits**, on the lone breadcrumb's rule shared by selector rather than copied (§12 → Breadcrumb): hidden at rest, out of the tree and the tab order, still holding its box, materialising on opacity + scale .96 → 1 over 220ms `--ease-out` and retraced in 120ms, opacity alone under reduced motion, keyed on `data-title-out` written to `.brain-tasks` by `useTitleReveal` (`shell/use-title-reveal.ts`, the note's own observer, which now takes its scroller and its flag host as selectors). **The column had to be told it is the thing that scrolls** for any of that to hold: it asked for `min-height: 100%` inside a wrapper of indefinite height, so the percentage resolved to nothing, the surface grew to its content and the shell's scroller moved instead — which carried the floating head, its scroll edge and the pill away the moment a list ran past one window. It takes the window's own height, the way Mail's frame does, and **the head moved inside the scroller with it**: as a sibling of the scroller it was a hole in the wheel's scroll chain, because the pill is a hit target from the moment it is up — which is the moment the reader is scrolling — and from it the chain reached nothing that scrolls. It floats on the scroll edge's own construction now, `position: sticky` at the inset with a negative margin cancelling its own height, so it stands where it always stood and takes no box in the flow. The top edge stays where §7 put it (`--task-chrome` + inset + 28): the band is chrome and the rows pass under it, and the column reserves that band as its own `scroll-padding-top` (the band + 16, the figure `.brain-page-scroll` reserves from `--chrome-top`), so nothing the browser scrolls into view lands under the pill. |
| Notification bell and centre | `<NotificationsBell onNavigate refreshToken>` in the sidebar head (`notifications-bell.tsx`, `.brain-bell-badge`) | **The head holds a second control now, and only one: the bell, inboard of the accent circle**, so the circle keeps the corner it has always had. **`IconButton size={34}`, the circle's own size, with 12 of air between them** (`gap-3` on the pair). It stood at 28 with `gap-1`, so two controls that mean the same kind of thing were drawn a fifth apart in size and 4px apart on the line: what a reader saw was one lopsided object, and the smaller half of it was the half carrying a number. The row is still 36 and the panel still 280: 280 − 24 of panel padding − 6 of head padding leaves 250, the pair takes 34 + 12 + 34 = 80, the wordmark's box measures 74.4 at 1440, so 95.6 is spare and the wordmark is the only thing there that can grow (measured, not derived). `bell` at 17, `linear` at rest and `bold` while mail or a task reminder/missed row is unread; agent history never affects the badge or glyph weight. The count rides `.brain-bell-badge` at **`top: 0; right: 0`, the 34 box's own corner**: at 28 it hung 3px out on both sides to clear the crown, and the 34 box IS that hang, so the clearance measured on the 28 is unchanged while the badge stops reaching into the air beside New page. `--ink` on `--paper` at the pill radius over a 2px `--paper` ring (two ink shapes stay two; the head sits on translucent glass, so a ring drawn from the material would blend into whatever is behind it), `pointer-events: none` so the whole 34 box stays the press target, and it crossfades at `DUR.fast` keyed on the number, the construction the sidebar's Tasks count already uses one panel down and for the same reason: it changes while the reader is looking elsewhere, and a number that swaps in one frame reads as a glitch. It draws nothing when nothing is unread, so the head's resting shape is what it always was, and it caps at `99+`, past which the number is wider than the glyph it rides and says nothing "a lot" does not. The bell stands on Settings too, where the accent circle does not: "nothing there is a create" is an argument about creating, and a reminder fires whatever surface is open. There is no red anywhere in it, because §2 keeps a red fill out of the chrome, so the bold glyph is the second signal. **The centre is a menu**: a short list of things that happened, each one a way into the place it happened. `brain-menu` at 320 with `brain-menu-item` rows, the kind's glyph in `brain-menu-icon` (`alarm-linear` fired, `clock-circle-linear` missed, `letter-linear` mail), the title in ink while the row is unread and ink-3 once it is read, the body in ink-3 after it **on the same line** (the item is 32 across the whole product and a second line here would be a second row height in a menu system that has exactly one, and Home's mail rows already read a sender and a subject this way), the relative time tabular at the tail, and the list on `ScrollEdge variant="fade"` capped on `--radix-dropdown-menu-content-available-height` so 800 rows scroll inside the material rather than under the fold. **New mail is ONE row in it, and it counts**: "10 new messages", no body, the letter glyph, opening Mail on its main screen and naming no thread. It was one row per thread until 0.12.2, so a morning's mail was thirty rows to be pressed one at a time and the centre had become a second inbox — the count grows while the row is unread and resets the moment Mail is opened, however it was opened, and stays reset for as long as Mail is on screen, because a poll that lands during an hour in Mail is about letters already in the list. The badge is still rows and not letters: how many things want you, with the row itself saying how many letters are behind that one. "Mark all read" is a row under a `brain-menu-sep`, drawn only while something is unread, because a control that would do nothing is worse than an absent one. **Agent activity is one quiet digest per agent per owner-local day**, regardless of tool, target or read state: "ChatGPT · 23 pages, 2 tasks, 4 threads". Its `plug-circle-linear` glyph stays in the existing gutter; the summary is Control 500 at ink-2 and may wrap with a 32px minimum row and the menu's 8px padding so the counts remain visible at narrow widths. The bare `alt-arrow-right-linear` at the tail turns 90° on `SPRING_SELECT`; pressing the header only toggles `aria-expanded`, keeping the menu open. The revealed day is Caption ink-2, followed by up to 50 newest target links on the menu's existing 32px rows, indented to the title gutter, then "+N more". Expansion and collapse animate height and opacity on `SPRING_SELECT`; reduced motion keeps only the ≤120ms opacity fade and swaps the chevron without rotation. Collapsed targets are inert, and revealed links join the menu's keyboard navigation. Targets open pages, selected tasks or mail threads; only the link navigates. Digests always use read styling and never count toward the bell badge. Mail and reminder rows keep their existing layout, navigation and Mark all read behavior. **Below md there is no bell and no rows**: the tab slots are full and stay full, so the centre is a desktop object. Push is the phone's signal, Mail's own block on Home already names the new letters, and nothing stands above Home's capture field at any width. Home carried up to three unread rows there for one release, which put the centre's list where the page's opening line belongs and asked the reader to read a list before writing a line. |
| Dialog / sheet | `.brain-dialog` (+ `.brain-sheet` for the mobile form), `ConfirmDialog`, `DialogHeader`, `DialogBody` (`ui/confirm-dialog.tsx`, `ui/dialog-header.tsx`) | thick material r20, no border, L4 scrim (`--scrim-v2`), `dialog-pop` materialize with the sheen + edge-light at 60%, `dialog-pop-out` to leave and `dialog-commit` (`data-commit`) where the dismissal committed something (§6 → Motion); header Subheading 17 without a hairline — the body is `DialogBody`, the fade scroller (12px top once scrolled, 20px bottom while content continues); close = IconButton 28; buttons are `quiet` / `ink` / `destructive` (rename, move, trash, confirm); **list rows are `.brain-dialog-row`** — the palette row's construction on the same material: the r10 control the sheet's radius is derived from, at the body's 10px inset, 36 tall, Control 13/500 in ink, hover the ink tint, the chosen one the white capsule at 600, glyph and title the tree row's atoms so a page emoji stands off its title on the tree's 7px (Move's destinations, History's versions — both used to be r6 on an ink tint with the emoji touching the word); a search inside a dialog is the `Field` atom on glass; two-pane sheets keep the navigation on the material and put the main pane on paper (settings content, history preview — text lives on paper). Mobile sheets keep their slide; the full-screen settings page stays paper. **On `/share` the same dialog stands on paper**, not the thick material (`.brain-share-dialog`, the visitor's naming step in `share-subpage-dialog.tsx`): ban 10 keeps glass off the public page, and a share link is opened in the browsers whose `backdrop-filter` cannot be relied on. It is not the dialog class with a material painted over, so it carries no v2 ink flip either — the page under it is on the same ink. Radius, centring, the phone's `.brain-sheet` slide, the scrim, both retraces, the reduced-motion crossfade and print are shared by selector rather than copied, so the two cannot drift apart. |
| Share card | `<SharePopover isPublic pageId pageTitle hasPassword hasEdit expiresAt inheritedFrom expiredInheritedFrom scopeRevision onPrepareShare onEnableShare onAbsorbNestedShares onDisableShare onCopyLink onOpenShareSettings onSetProtection onSetEditable>` (`share-popover.tsx`, `.brain-share-plate` inside `.brain-share-popover`, and inside the `.brain-dialog`/`.brain-sheet` bottom sheet below sm) | **a ledger on glass**: one status sentence at the head (`.brain-share-head`, the Subheading register), then a row per fact or setting on a hairline (`.brain-share-row` — label Table 500 ink-2 at the left, the fact or the control in ink at the right, a note in Caption ink-3 under it), and the action last (`.brain-share-row-act`, right-aligned, the one ink fill on the surface). **The overlap state is a state of that same ledger, not a message in place of it**: the rows are replaced by what already overlaps this scope — one line per root, its title, whether it is a shared parent or a shared nested page, and `· expired` where it is — and the action row says what can be done about it. Where every overlap is **nested inside** this page, that is one primary action, `Share <title> instead`, over a sentence that states the whole consequence in the reader's terms, the widening as well as the reassurance ("Furniture's link will open inside this one and show everything Apartment shares; anyone who has it keeps it."), and `Review shared links` stays beside it as the quiet second; the press folds the nested grants into this page and the ledger turns into the ordinary shared state, since there is nothing left to resolve. Where the overlap is a **parent's** grant, or a live nested link carrying a gate this page does not — a password or a deadline — the ledger keeps `Resolve the existing grant before creating this link.` and the lone quiet button: the first is already the authority for this page, and the second would have its gate taken away by the fold, so the owner lifts it where it stands. A title too long for the capsule is cut at 24 code points, which keeps a surrogate pair whole. |
| Command palette | `.brain-palette` on the desktop `Dialog.Content`, `.brain-palette-sheet` on the phone (`command-palette.tsx`) | thick r22, 560 × ≤ 60vh at 12vh, input Subheading 17, group headings Label 11, cmdk's list is the fade scroller (`useScrollEdge` with both sentinels: the first row dissolves under the input once scrolled, the bottom edge goes at the end of the list), selected row the white .78 capsule r10 — **the plate is a cursor, so it needs one**: cmdk parks its selection on the first row as the list renders and moves it on `pointermove`, which makes the plate the row hover on a mouse and the arrow cursor on a keyboard, and nothing at all on a phone, where it used to park on "New page" for the whole session. It paints under `(hover: hover)` or `html[data-kbd]`, and a finger gets `:active` instead. Materialize on `data-state`. **On a phone it is a section, not a panel**: the Pages surface's construction — the canvas ground over the whole screen, arriving on the canvas's own `pageTransition` (a crossfade under reduced motion), the Radix content the transparent focus scope — with a 44px head (H3 "Search" centred, no Back row: the surface owns a history entry, so Back, the edge swipe and the Home tab all leave it), the `Field` atom on glass as its capsule (16px input, so iOS never zooms), the same headings and rows by the same two rules, the same fade scroller, and the floating tab bar and the New circle over its foot with the positions and material they wear on every other tab, cleared by a reserve at the end of the list. It stays glass-free because the bar above it is glass and a second backdrop-filter under that one is §10 ban 1, and because a list of text on a blurred layer is ban 2. It was a thick sheet on the 8px inset at r20 rising on `SPRING_SHEET`, with the app showing through the gutter on all four sides and the bar riding inside it as a plain row; before that it was a paper page of its own with uppercase 11/500 labels, r6 rows on an ink tint and a "← Editor" header no other surface on the phone said. |
| Table | `editor/table-block.css` | paper: 1px hairline ring r10 (separate borders, rounded corner cells), th ink .045 600, row hover blue tint, tabular numbers; handles yellow with `--yellow-ink` glyphs, transient; the handle's action group is a regular-material popover r14 (material declared in `globals.css`). |
| Sticker | `stickers.tsx` (`.brain-sticker`, `.brain-sticker-inline`, `.brain-sticker-label`) | r14, `--sticker-gradient` (#FFF5BF → #FFEC95), Label 11 header "Note" with a dot, `--shadow-sticker` at rest, `--lift` added while dragging (spring drag unchanged). |
| Empty-block hint | `editor/milkdown.css` `.brain-slash-hint` | "Press / for a block" in ink-3 behind a 1px ink caret marker at the block's left — the documented placeholder exception: ink-3 may voice a hint on paper (ink-4 vanished on the warm paper at the T3 review); it stays banned on glass. |
| Toast | `Snackbar` (`ui/primitives.tsx`, `.brain-toast`) | opaque ink capsule, `--shadow-3`, Control 600 title + Caption subtitle, countdown ring unchanged, and drawn only where there is a deadline to draw — `durationMs: null` is a pill with no window, which stands until something replaces it or its action is spent and wears no ring while it does; the pill action hovers with the tint. An action that answers with a promise is spent when the promise settles, not at the press: the pill stands, its button out of reach and wearing the message's `pendingLabel` (a sender decision's and Move to Inbox's read "Undoing…"), and a second press or ⌘Z meanwhile does nothing — the shape of an undo whose own request is still going out. Every pill is a row of ONE bottom-anchored column (`SnackbarStack`, `.brain-toast-stack`), so two that are up at the same beat — a refusal over a live undo — stack on the column's 8 instead of being placed by hand, and no pill carries an offset of its own. **An undo that arrives while another undo stands goes on top of it, at once** (`toastAdmit`): block a sender, then press a section's Done, and there are two pills, each with its own ring counted from its own press, its own Undo that takes back only its own action, its own window and its own hover pause — the pill under the pointer stops, the one beside it goes on counting. ⌘Z reaches the newest, and once that one has gone a second ⌘Z reaches the one under it; while the newest's own undo is still going out, ⌘Z is swallowed and does nothing, because a second press inside that moment is the same gesture twice and not a request for the pill underneath, and a held key's repeats are ignored for the same reason. **A pill whose action is settling is spent as far as the column goes**: it stands wearing its pending label ("Undoing…") until the action settles, its window closing meanwhile does not take it down, and it never hears `onExpire`, which run after `onAction` would flush the very thing the Undo is bringing back. At most three stand at once; a fourth commits the oldest settled one, which is exactly what that pill's window closing would have done, and while all three are settling the fourth waits for the first place to free. **An undo wearing a standing pill's id is a new gesture**: the old pill goes (and is told, through `onExpire`), and the new one enters at the head of the column as the newest, first for ⌘Z, with a ring of its own counted from its press — a second Done after a Block is the Done the reader just pressed, not the first Done's place and elapsed ring. Only a REPORT of a standing id replaces in place, since it is the same sentence said again; a waiting report of the id an arriving undo wears is dropped, because played later it would say the past last. A report with nothing to reach for still waits until the last undo has gone. An action that throws spends nothing: the pill stays live with its window and its `onExpire`, and the error goes on to the page. Making the second undo wait was the rule until 0.20.5, and it hid a Done's section with no pill at all for up to nine seconds. The general channel's pills share one live region (`SnackbarSlot`, not atomic, so a pill joining is read on its own), newest first; the slot is a centred column so each pill stays shrink-to-fit, and `popLayout` takes a leaving pill out of the flow as its exit starts, pinned by its BOTTOM (`anchorY`) because the column is fixed to the foot of the window and grows upward — pinned by its top it drifted down as the pills under it closed up — so it fades where it stood while the others settle into its place on the toast `SPRING` (reduced motion: the global `MotionConfig` keeps the opacity and drops the travel). **The column is centred on the canvas, not the window** — its left edge is `--canvas-offset` — so a pill stands on the line the editor column is centred on and never on the sidebar's glass: centred on the window it sat 152px left of the canvas centre at 1440, and at 768 it crossed onto the sidebar by 64px, over Settings and Trash. On a phone and once focus mode has settled the offset is 0 and the two centres coincide (`docs/design/shell/toast-*`). The column clears the mobile tab bar below md: it stands on the strip's reserve (`--inset` × 2 + `--tabbar-h`, the same figure `.brain-mail-scrollfoot` keeps), because the bar occupies safe+8 to safe+62 and a pill at safe+24 covered Search, Tasks and Pages for a whole ten-second undo. Kept whether or not the bar is up — a pill that moved with the bar would move under the reader's hand. **A pill can offer several answers at once** (`choices`, `SnackbarChoice`), when the answers are equals rather than one action and its undo: a page in conflict asks which version stays, Keep mine · Take theirs · Save a copy, each the same paper pill, one running at a time with the others out of reach. Its words take the free width and the answers sit at the right; on a phone they wrap under the words and start at the words' left edge, so the pill is drawn at `--r-panel` (26), which is still the capsule on one 52px row and a rounded panel on two, where a full capsule would cut into the words. Each answer ends the conflict on the page and the page saves again; none of them navigates. |
| Skeleton | `<Skeleton>` (`ui/primitives.tsx`, `.skeleton`) | fill from the surface — `--skeleton-fill`: ink .05 on paper, white .40 on glass (paper fill on matte); no pulse under reduced motion. |
| Agent rows (Settings → Connections) | `ConnectionsSection` (`settings/connections-section.tsx`), `MailRow`'s `sentByAgent` (`mail-row.tsx`) | Three additions in the surface's existing grammar, no new atom. **A grant names what it can reach**, not the words stored on it (`ownerEffectiveScopes`), so a connection minted before 0.11.0 reads "Read · Write · Import · Mail · Send mail" on the one screen a person revokes from. **What agents may do** is two rows of the v2 segmented control, the construction Notifications already uses for its kinds: "Tell recipients when an agent writes" resting Off and "Let agents send mail" resting On, each writing once, disabled while that write is out, and each toast naming the new rule rather than reporting that something saved. **Agent activity** is the last fifty lines an agent wrote, newest first, in the lead-row shape the grants above already use: client · tool in Table, then the change, the account's head and the outcome in Caption under it, `formatAgo` compact and tabular at the tail. Clear sits in the group header and is disabled while there is nothing to clear, and the `Empty` atom holds the ring when the log is empty or unreadable, the same rule that keeps a settings group from collapsing into a stray hairline. No row can carry a subject, an address or a title, because `lib/mcp/activity-log.ts` writes no field one could enter through. **In Mail**, a Sent row an agent put on the wire carries "Sent by ‹app›" in Caption at ink-3 on the second line, left of the paperclip. Only in the Sent mailbox, resolved once as that mailbox opens and never polled: a thread the agent sent that has since been replied to is a conversation, not an agent's message. A row from a first-party SMTP account never carries the caption, because the mark has no provider thread to join on. The tools those lines come from, what each one may reach and the exact words of every refusal are `docs/mcp-tools.md`. |

**A breadcrumb with one segment says nothing the page does not.** On a root page the crumb holds a single segment — the page's own icon and title, repeated a few centimeters above the icon and title on paper. It is not even a control there: the last segment is the current page, so it renders as text with `aria-current`, links nowhere and opens no menu. What it is instead is the only thing naming the page once the title has scrolled off. So it waits. `.brain-crumb-lone` (the class the topbar puts on a one-item crumb) is hidden at rest and materializes when `.brain-main` takes `data-title-out` — set by an IntersectionObserver on the title itself (`shell/page-head.tsx` → `useTitleReveal`), the scroll-edge atom's pattern from §7: off the scroll event path, and a flag on the DOM rather than in state, so crossing the line never re-renders the shell. The line is the scroller's own top, not the bottom of the pill band. Handing over at the pill band would put the same word in two places at once on a default page, where the pills cover a strip at the left and the document column runs to the right of them, so a title level with the pills is still on screen and still naming itself. But that argument holds only at the 720 measure: on a full-width page or a board the article takes the whole canvas and its text passes directly under the pills. The top edge is the line that is right in **both** layouts, which is why it is the line — and it made the handover exact in both directions on both breakpoints, and deleted a measurement and its resize listener along the way.

Three things it does not do. It does not animate itself into existence: the arrival is the materialize canon of §6 (opacity + scale .96 → 1 over 220ms `--ease-out`, retraced in 120ms ease-in), opacity alone under reduced motion, and the reveal itself stays there — it carries the meaning, it is not decoration. It does not use opacity alone: hidden it is `visibility: hidden`, out of the accessibility tree and out of the tab order, and still holding its box, so the [Share] and [pin │ …] pills at the other end of the absolute layer never move and no gap opens under the scroll. And it does not touch a crumb that carries an ancestor — that one says something the title cannot, and is on screen throughout, on every page below the root.

### Home — the sky and the tiles

Home is the only surface that is neither paper nor glass. It is read at a
glance, several times a day, so it borrows the grammar of a phone's widget
screen: one ground, one kind of tile, one grid. Nothing here travels to another
surface.

- **The sky** (`.brain-home-sky`, `--sky-morning / -day / -evening / -night`) is
  a still gradient behind the first screen that dissolves into paper. The
  reader's own hour picks it: morning 5–11, day 11–17, evening 17–22, night the
  rest. It is the ground for two lines, the date and the headline, in
  `--home-on-sky`; every sky keeps both at **4.5:1 or better in both themes**.
  It never animates and never carries a control's meaning.
- **The tile** (`components/home/widget.tsx`, `.brain-widget`) is opaque
  `--home-card` with `--home-shadow`, radius 26 with a continuous corner where
  the browser has `corner-shape`. No blur, so ban 1 and ban 6 hold. Two tones
  beside the plain one: the sticker's own paper, and a page's cover with a
  scrim under its title. A tile brings no colour and no icon of its own.
- **The grid** is four columns, two below 720px of container. Small is 1×1,
  medium 2×1, large 2×2. Row height is fixed because a tile holds a counted
  number of lines; what does not fit is behind the tile's own press. An odd
  small tile grows to medium, so there is no hole. One exception: below 720px a
  large tile an agent wrote is as tall as its rows, because it has the row to
  itself and an empty half would be all that is left of it.
- **The order** (`lib/home/rank.ts`) is arithmetic, not a model: what kind of
  tile, what hour, what is overdue. It is worked out on arrival and held until
  the reader leaves or comes back after ten minutes. A tile may grow while Home
  is open and never moves or shrinks under a hand.
- **An empty tile is absent.** No mail account, no mail tile; nothing stalled,
  no Untouched. Today is the exception, because its empty state is an answer.
- **A tile an agent wrote** (`components/home/block-widget.tsx`,
  `lib/home/model.ts`) is data drawn by the grid: text, a number, a list, bars,
  a progress line, a picture from the notebook, buttons. It has no field for a
  colour, an icon or markup, and one that would not fit its size is refused when
  it is written. The heights are in both files; change them together.
- **The tile's menu** pins it or hides it. Right click, long press, or the "…"
  that shows on hover and focus: one menu. What is hidden is listed under the
  grid and comes back with a press.

## 13. Mail — the three-pane surface (P5)

Mail is where the material rules meet content the system does not own, so it is
the one surface documented as a whole rather than component by component.
Layout: the thread list, then the pane that holds either the reader or the
composer. **Account and folder navigation lives in ONE control, in the head of
the column it navigates** — see "One control owns mail navigation" below. It
used to be a glass rail hosted inside the shell sidebar, which made "is the
rail on screen" a question the column had to answer too.

**Compose has one place: the thread column's toolbar pill.** It used
to be portalled into the sidebar head as the shell's accent circle as well,
which put two controls for one action on the same screen and made that circle
mean Compose in mail and New page in notes — the same fill, the same 34 slot,
the same corner, a different action, and ⌘⌥N (the shortcut written on it) went
on making pages either way. The circle is New page on every surface now, and it
came off the composing pen it used to share with that pill: the two were the
same drawing 370px apart, and once one of them made a note and the other a
message the only thing separating them was a fill inversion, which in this
system encodes accent and not meaning — a miss puts an empty page in the tree
and says nothing. Compose keeps the pen and the circle takes the **plus**, so
the two controls are two drawings and the 370px between them separates two
acts. **That plus is drawn bare** (§10 ban 13), which leaves no shape around
the stroke to carry a meaning, and the adds that used to differ by their
enclosure now differ by nothing: the template menu's blank entry, the tree row
menu's New page inside, the palette's New page and New page inside, the board's
card and its section, the account list's Add account. **The word beside the
mark says which add it is.** The palette's two page rows are one drawing and
two words, and what separates them is not the act but the destination — the row
menu's word, not "here". The two adds that carry no word are the same accent
circle making the same page: the sidebar's at 34, whose label, tooltip and ⌘⌥N
all say New page, and the phone's at 54, standing at the right inset beside the
tab bar and answering to the same name. What those two carry is the mark for
the ACT, and `document-text`, the noun, is a slot away in the bar, under the
word "Pages". **`/dev/glass` draws what
the shell draws**: every sample there labelled "New page" wears the bare plus,
since a reference stand that contradicts the product is a second source of
truth.

**One control owns mail navigation** (`components/mail-nav.tsx`). An account and
a folder are one thing — **the address the column stands at** — and the rail
split it into two controls and paid a whole sidebar for the privilege, while
the list beside it stood with no head at all. The control names that address in
one line at the head of the column and opens one menu where accounts, mailboxes,
smart views and Drafts lie in a single list.

**What it says at rest is the DESTINATION**, and the account only where the
account distinguishes one: `All inboxes` in the merged mode, `Inbox` for a lone
account, `Inbox misha` where more than one is connected, the view's own word
where a smart view is open. The address moves rarely and the folder constantly,
so the question the control answers is *what am I looking at*. The account word
is `accountWords()`'s — the shortest token no neighbour shares — and it earns
its place because the single-account rows carry no account word of their own:
with more than one address connected, the trigger is the only thing on that
screen that says which mailbox the column is showing. The full address is one
press away in the Accounts block, where there is one — a lone account has
neither the word nor the block, since neither would say anything (see "The
Accounts block names what "all" is made of"). The two words are
separated by colour, not a mark: ink and ink-3, the same construction as the
`label + count` pill.

**No count on the trigger, ever.** Its one tail slot belongs to the account
word, which has no second home; the count has one. The rule that governs where
a count may stand survives the move word for word — *the count stands only on a
row that names one mailbox of one account* — but it is now a consequence of the
menu's shape rather than a guard: the `Inbox` row carries it, `All inboxes` is
not one mailbox, and an account row would be reporting the loaded merge window.
The trade, stated: the number is one press further away than the rail kept it.
Sitting in the inbox, which is most of the time, it is redundant — the volume
of unread mail reads off the column's own dot rail in one pass.

**Three blocks, and a block is drawn only where the mode has one.** This
account's destinations, then `Smart`, then `Accounts`. Rows are the `brain-menu`
object exactly as it is elsewhere: 32 tall, r8, gap 10, Control 13/500, a 16
Solar glyph in ink-2, the label truncating, and a tail carrying the count and a
**bare** `check` 14 (§10 ban 13). There are two checks in a full menu, one per
block, and they read as the trigger's own line top to bottom: *I am in Inbox,
at misha*. The accounts block is the same shape in every mode and in the same
place, so switching account is always the same gesture at the same point.

**Two blocks, two radio groups** — `Dropdown.RadioGroup`, destinations and
Smart in one and Accounts in the other, so every row is `menuitemradio` and the
current one carries `aria-checked`. The check is a drawing and drawings are
`aria-hidden`: without the group a reader who cannot see it would be told the
destinations and not which one they are standing in, which is the one thing the
rail's `aria-current` did say. The grouping is not a device for that — the two
groups ARE the two checks, and there is exactly one selected row in each.

**Drafts is a destination and stands between Sent and All Mail.** Not a taste
call: `MailDraftsList` renders the same `.brain-mail-list` with the same head,
so it occupies exactly the slot a folder does — and so its head is this control
too, naming `Drafts`, rather than a Back button and a title. The Back button
went with the second door it was: the menu names every destination including
the one you came from. **And pressing that one costs what Back cost.**
Choosing a destination rebuilds the column — it drops the query, the open
thread and the sticky hold, and re-reads that mailbox's stored sort — which is
right for a move and wrong for a return: a reader who searched `invoice`,
looked at Drafts and came back would have been charged a search they never
asked to lose. So the destination the column was already standing on, pressed
while Drafts holds it, closes the drafts list and touches nothing else. One
flag, which is all the button ever set. `"Go to Drafts"` in the palette stays;
it stands outside the head entirely. **The toolbar's drafts icon exists only while
`failedDraftCount > 0`** — a control lives exactly as long as its reason. What
the menu cannot do is shout, and a send that failed has to be visible without a
press; an in-flight send is not a reason, because it corrects itself.

**The trigger is `.toolbar-pill > .btn-quiet`** — the pill and the quiet button
the toolbars already use, so no new material and one backdrop layer rather than
two. `.brain-mail-nav` is a layout modifier on that button and nothing else: it
lets the label truncate and pushes it to the left of the capsule. 36 tall on
`--r-pill`, padding
0 14, Control 13/500 in `--ink` with the account word in `--ink-3` and
`alt-arrow-down` 16 in ink-3 after it. **The chevron does not turn**: the menu
materialising is the feedback, and a second one says the same thing twice. The
trigger holds its hover tint while `[data-state=open]`, because a pressed
control has to stay findable under the thing it opened. The menu is 264 wide
(a 25-character address at Control 13 measures ~172, plus the glyph, the
check and the padding), `side="bottom" align="start" sideOffset={6}
collisionPadding={8}`, with the existing materialize keyframes and no framer.
On a phone it is the same popover, not a sheet — the trigger stays a button and
so keeps Control 13 at every width, and the 16px floor that keeps iOS from
zooming is the search `input`'s rule, not a button's. Its touch target is the
existing `brain-touch-hit` 44.

**The list scrolls, the material does not.** Fourteen rows is 534px, and this
menu is the only way out of an account — so a window shorter than it (a phone
in landscape, an iPad split view, a short laptop window) put the Accounts block
past the foot with nothing to roll, and the keyboard walked focus onto rows
nobody could see. Measured at 1024×420 and 844×390 before the fix: 136 and
166px past the window, three and four rows unreachable, `End` leaving focus off
screen. The body sits in a `ScrollEdge variant="fade"` capped at
`--radix-dropdown-menu-content-available-height` less the material's own 12px
of padding — Radix measures the room and publishes it, and this is what reads
it. Both routes to the last row land on screen now, by pointer and by `End`,
and `e2e/mail-client.spec.ts` holds it at `@release`. It is **this menu's
scroller, not `.brain-menu`'s**, which is the answer this system already gave
across the menus: the emoji and
category pickers keep their search field above the scroller and roll only the
list under it (§12: *lists inside scroll under an edge-fade*). `.brain-menu` is
the material — glass, radius, padding, the materialize keyframes and the
`::before` edge-light — and a scroller on it would clip that layer against its
own rounded corner and would roll the pickers' chrome away with their lists.
This menu is all list and no chrome, so the scroller wraps its whole body. The
fade is a mask, not a backdrop layer, so the 7 of 8 above is unchanged.

**The keyboard's row stays whole inside that scroller.** Two things a scroller
does to a focused row, both measured at 1024×420. Focus scrolls a row in to the
nearest edge, and the edge is where the mask is: Down into the fold left People
at 374–406 in a scroller that ends at 406, its lower 20px dissolved, and Up left
Starred with its top 12 under the other fade. The scroller takes
`scroll-padding` of the fade's own two sizes (12 above, 20 below), so the same
two rows stop at 354–386 and 72–104. And the global ring stands 2px outside its
element, which for a row that fills the scroller edge to edge is outside the
scroller: it drew as one bar across the row and nothing at the sides. The rows
take `focus-inset`, §8's ring for anything that would clip on its panel.
`e2e/mail-client.spec.ts` walks every row at both heights and holds both. The
stand's own walk used to report that the keyboard "cannot reach the last row",
which was the walk: it sent 24 presses about 2ms apart, and Radix moves the
roving focus on a timer and reads "next" off the row that holds focus at the
keydown, so presses faster than the timer are the same press again. A held key
repeats about 30ms apart at the fastest system setting, an order slower. The
walk waits for each press to land now.

**The ring in this menu belongs to the keys.** `html[data-kbd]` is set by an
arrow key and cleared only by a pointer down, and Radix focuses the row under
the pointer as it moves, so after one arrow key the ring followed the mouse
from row to row. Outside the row and half lost in the menu's padding that
passed. As a full inset ring it says "the keyboard is here" about a row the
keyboard is not on. The menu's content says which of the two moved focus last
(`data-key-ring`, written by `useMenuKeyRing` in `components/ui/menu-key-ring.ts`):
`keys` after a key press inside the menu (a modifier on its own claims nothing),
`pointer` after the mouse next goes somewhere. A mouse, because Radix moves
focus for a mouse and for no other pointer, so a pen or a finger over the menu
has taken the focus nowhere. And somewhere, because a list scrolling under a
resting pointer is reported as a move to where it already was. Coming into the
menu from outside is a move by itself, except the first entry into a menu the
keyboard opened, which may have opened under a pointer resting there. Under
`pointer` a focused row draws no ring, and the hover tint says where the
pointer is. A focused row also keeps
its own radius (`--r-block`): the global ring's `border-radius: inherit` took
it from the row's parent, which has none, and the row under the keys stood
square among rounded ones. The Tasks list menu is the same menu with other
rows and carries all of it: the scroll padding, `focus-inset`, and the ring for
the keys.

**Backdrop budget: 7 of §7's 8, counted rather than added up.** Sidebar, nav
pill, search capsule, toolbar pill, the reader's pill, the scroll edge, and the
menu — measured on the surface that carries the most of them (one account, a
thread open, the menu up) by `e2e/mail-shots.spec.ts`. The estimate that
planned this head said 8, because it counted the edge as two layers; the mail
edge runs `steps={1}` and renders one. So there is a layer of headroom, and
one only: a second glass object in this head is the ceiling, not "one more
pill" — which is why Compose rides the toolbar pill rather than taking a pill
of its own.

**Where three panes stop fitting.** The pane switch is mail's own breakpoint —
`--breakpoint-panes`, **1160** — and it answers a different question from `md`.
`md` asks whether the viewport is a phone. This one asks whether the reader
still has room to be a reader, and the two came apart the moment the column
took its 360: with the sidebar reserving 304 (`--inset` × 2 + the 280), a 900px
window left the reader 236 and a 768px one left it 104. The action pill does
not shrink — the pill is `shrink-0` and its buttons carry a fixed 14px padding
— so it ran past the window instead. Measured, its right edge sat at 967.7 at
900, at 820 and at 768 alike, clipped identically, while the subject beside it
was squeezed to exactly 0. Three panes were promised at a width that could not
hold them.

**The number is a judgement inside a band the measurements set, not a figure
they force.** Two things are measured, both in Chromium on the SF stack with a
thread open. **The head** wants 490: `32` for the article column's rule, which
the strip's left edge shares, plus `159` for the subject's box, plus the head's
`10` gap, plus `277` for the pill at its resting labels (Mark unread 105 +
Archive 74 + Reply 62 + the ⋯ menu 36), plus `12` for §4's one inset on the
window side. Three of those figures need a word.

The `159` is **the caption's** number before it is the subject's. "12 messages
· Dec 24, 2025" measures 157 and starts truncating there — an ordinary caption
in this format, measured rather than guessed — and twenty characters of subject
at its own 15/600 happen to land within 3px of it. The twenty was chosen; the 157 was
measured, so the caption is what the floor rests on.

The `277` is measured **on the inbox**, where the direct action reads Archive.
That is the case taken, not the widest one: spam's "Not spam" is a character
longer, about 4px, which fits inside the 6px between 1154 and 1160 without
moving anything. "Mark unread" is the label that stands there at rest, because
opening a thread marks it read.

**The body** wants 456 and does not set the line: `324` for forty-five
characters at the message's own 16px, the floor of the 45–75 measure, inside
`8`+`8` of content padding, `26`+`26` of sheet and `32`+`32` of article.

What the two of them *force* is a good deal less than 490. The subject is
`truncate`, so losing it is a soft failure and the head still works without it
— strip it and the hard floor is `32 + 10 + 277 + 12` = **331**, the width at
which the head stops overflowing. The 490 buys 159 of headroom, and buying it
is a choice. The two bounds also read the room from opposite postures: the head
is generous (give the caption its whole width, though it degrades softly) while
the body is at the floor (forty-five, the bottom of its measure). Read both at
the floor and the body sets the line — 456 + 360 + 304 = **1120**. Read both
generously — the body at sixty characters rather than forty-five, 432 + 132 =
564 — and it moves to **1228**. **1160** is a judgement inside that band:
490 + 360 + 304 = 1154, rounded up to where the pill's right edge lands on
§4's 12 and the subject keeps 165, six pixels over the floor it came from.

One caveat on that 45–75, and it is the product's own. `mail-reader.tsx` caps
the sheet at `max-w-[76ch]`, and `ch` is the zero's advance — about 9.03px at
the message's 16px — while prose averages nearer 7.2px a character, which is
the figure the `324` above is built from. So the cap admits about **95**
characters, not 76; measured on `panes-one-1159-light.png` the longest line
runs 87. A 76-character cap would be about 61ch. The measure is cited above as
the source of a floor, which is where it holds — it is not cited as a ceiling,
because the product's own ceiling overshoots it by twenty characters.
**Known gap**: the `76ch` → ~61ch recalculation predates this change and is
not made here.

**One pane has a second line, and it is the strip's own.** 1160 is where three
panes hold the head at its 490. Below it the reader has the window less the
sidebar, and the head is the same head plus the Back button, which exists
exactly when the list does not: 32 + 20 (the 28 capsule hung 8 into the
gutter) + 10 + 159 + 10 + 277 + 12 = 520, and 520 + 304 = **824**. What used
to decide the resting label was `sm` — 640, a phone's number, right while the
strip was the whole window and wrong the moment the panes switch put it inside
the desktop shell from 768 up. Measured on one pane: 768 left the subject 103
and clipped the caption under it, 800 left it 135, 824 exactly 159. So `Mark
unread` — 105 of the 277 — is drawn from `--breakpoint-strip` up and lives in
the ⋯ menu below it, where it has always also been. **830** is the same
judgement 1160 made, six over the floor: the subject keeps 165 at 830 on one
pane and 165 at 1160 on three, so either switch hands it the same width, and
one pixel under the line it keeps 269 — the 105 back and then some. 768 keeps
208. A phone held sideways at 844 is a desktop with a sidebar to the query,
which is right: it keeps the label and 179. The number is the token and the
`strip:` variant Tailwind makes of it, nothing else — `ops/design-guardrails.test.ts`
holds the sum against the parts it can read and the one call site, and
`e2e/mail-client.spec.ts` reads the line off `:root` rather than carrying a
copy. Frames: `strip-768-{light,dark}` beside their `strip-768-before-*`
pairs, from `e2e/mail-shots.spec.ts`.

**The phone is nine short, and that is written down rather than fixed.** At
390 the strip is the window: 20 + 20 + 10 + 159 + 10 + 172 (the pill without
its resting label) + 8 = 399, and the subject gets 150 — fourteen characters,
and a caption at its widest, `12 messages · Dec 24, 2025`, loses its last two.
The two ways to the floor are design calls, not arithmetic: Reply as a glyph
saves 26 (176), Archive as a glyph saves 38 (188), and Archive has no row in
the ⋯ menu to fall back on. **Known gap** until one of them is chosen; the
e2e holds 390 at its 150 so a move either way is a move someone made.

**Below it mail shows ONE pane, inside the ordinary desktop shell.** The
sidebar is not a phone affordance and a 900px window is a small desktop, so
nothing switches to the mobile chrome: the shell keeps its sidebar with its
page tree in it, and mail alone changes shape. The pane is the behaviour a
phone has always had — the list, or the reader, or the composer, with the
reader's Back leading home and Escape doing the same from the keyboard, and
`j`/`k` still walking the column from inside the reader. The three occupants
are named in that order, so composing over an open message replaces it and
closing the draft gives the pane back to the message.

**It is a jump, not a cliff — and the measure is what jumps.** At 1160 the
reader keeps 496 of pane, about fifty characters to a line; at 1159 it takes
the window and the `76ch` cap lets the line run to about ninety. The list
leaving and Back arriving is the standard idiom and reads at once, so that half
costs nothing. What a reader feels is the measure, and 1159 is the worse of the
two rather than the better: the best frame in the whole set is **900**, at
about sixty-three characters. The band this change opens holds both the best
line length in mail and the worst, and the worst is the cap's doing, not the
switch's.

**What moved with the switch, and what did not.** `md` held several questions
that only looked like this one:

- **Moved** — they belong to *three panes do not fit*: which pane is on screen;
  `.brain-mail-list`'s 360, because a column is only a column when something
  stands beside it, and below the breakpoint it is the whole pane; the reader's
  Back button, which exists exactly when the list does not; the reader's
  "Choose a message" rest state, which is what an empty **third** pane says;
  and Escape's return to the list.
- **Stayed on `md`** — they belong to *the viewport is a phone*: the mobile tab
  bar's reserve at the column's foot (`.brain-mail-scrollfoot`) and the bottom
  edge-blur over it, the surface's own top and bottom chrome reserve, `--inset`
  stepping to 8, the reader strip's 20/32 and the sheet's 18/22 (touch
  density), the 16px form fields that keep iOS from zooming, and the composer's
  drag-to-dismiss, which is a gesture and not a width.

**The head left the width system, and then left the question.** The list head
used to have two modes — two native selects in flow, or a toolbar row floating
over the rows — and which one it drew answered a question about somewhere else
on the screen: *does the rail own account and folder navigation?* No width can
answer that, so the shell handed mail one boolean and the head read it.

That question no longer exists. Navigation has one owner at every width and in
every mode, so the head floats, always, and `--mail-chrome` is the only thing
that varies: 36 for a column whose head is the nav pill alone, 80 for one that
carries the search capsule under it. The two diseases the boolean was written
to cure went with the rail. 768–1023 used to draw the rail **and** the selects
— two account switchers, two folder pickers, and a native `<select>` stretched
to 596 wearing its system chevron at the far edge — because the rail has been
hosted in the sidebar since 768 while the selects hid at `lg`. And focus mode
takes the sidebar off-canvas **and** out of the accessibility tree at any
width, so ≥1024 had no account or folder control on the surface at all, only
the palette. Neither is reachable now, and neither is the cure.

**The pane query is conservative in exactly one place.** Focus mode (⌘\) takes
the sidebar away and hands mail its 304 back, so three panes would fit from 856
up and mail still shows one. Not because CSS cannot see it — the shell already
stamps `data-sidebar-collapsed` on `.brain-shell` and `--canvas-offset` zeroes
itself off that attribute. The attribute lands **only when the collapse spring
settles**, which is deliberate: one reflow at the end instead of a per-frame
padding animation. A pane switch honouring it would therefore arrive as a
visible re-snap about 300ms after the keypress, the layout changing its mind a
third of a second after it was asked. One pane early is never a false promise;
that is.

The number itself is written three times — the token, the raw query that gives
the column its 360, and `MAIL_PANES_MIN_WIDTH` for the Escape handler — because
a media query cannot read a custom property. `ops/design-guardrails.test.ts`
asserts the three agree; two of three agreeing is worse than one wrong number,
since the layout would then switch at one width and the keyboard at another.

The head's own numbers are held on the stand rather than asserted from memory:
`e2e/mail-shots.spec.ts` records the two-row band (120px, worst 1px step 2/255
light and 3/255 dark on the render, 1/255 for the dissolve alone over a flat
plate), the right edges from 768 to 1159 (spread 0.00px — the toolbar pill, the
search capsule and the row capsule land on the same inset at every width in the
band), and the Inbox row's two tail marks (10px between the count and the bare
check, not the 6 the mock read).

`e2e/mail-client.spec.ts` holds the line at `@release`: 1160 keeps the column,
the reader beside it and no Back button, with the pill on §4's 12 and the
subject at or above its 159 floor — read after "Mark unread" appears, since the
resting label is the one the 277 was measured from; 1159 gives the reader the
whole pane; and 900 — the width the pill used to overflow by 68px — puts the
pill back on the inset with a subject beside it. A second test holds the owner:
one navigation control at 390, 900, 1160 and 1280, in focus mode and out of it,
in the merged mode and the single-account one — one at every stop, never two
and never none. A third holds the strip's own line, read off `:root`: the
resting label in the pill at `--breakpoint-strip` with the subject at or above
159, in the ⋯ menu one pixel under it with the subject at or above 264, and in
the menu at 768 and at 390 with the pill on the inset at both.

**"One ink-filled primary per surface" means per PANEL, not per window.**
`confirm-discard-light.png` has two on screen — the sidebar's New circle
and the composer's Send — and that is the rule holding, not breaking: the
sidebar is one surface and the sheet over the pane is another, each with
exactly one. Read the other way the rule would demote a control every time a
sheet opened, which is the demotion this PR removed. Classes live in the
`Mail surfaces (v2, P5)` block of `globals.css`.

**The canvas is the only ground (v3).** No pane declares paper. `.brain-mail-list`
and the reader/composer pane both stand on the canvas the shell stands on, and
separation is carried by distance, density and the scroll edge — never by a
plane. The plate that used to hold the column had an edge, and that edge read as
a seam down the sidebar gutter; removing the plate removes the seam, because
there is nothing left to draw a boundary. **The rule down the column's right
edge went the same way (v4)**: 360px of two-line rows beside an article column
is not a pane a reader can confuse with its neighbour, and the reader's own left
padding is wider than any hairline could be. Measured on the stand
(`e2e/mail-shots.spec.ts`): the canvas under the column is L 0.979 in
light and L 0.203 in dark, ink holds 15.85:1 / 14.17:1 on it, ink-2 6.18 /
8.12, and ink-3 — the snippet, the time, the count chip —
4.78 / 4.95, so the quietest register on this surface still clears 4.5:1.

**The one exception is the message body.** HTML mail is foreign content written
for a white page, so each message keeps its own **paper sheet** at r14 with a
`--hair-soft` ring (`.brain-mail-sheet`) inside the reader, while our own
sender and meta markup sit on the canvas around it. The sheet is opaque and
nothing floats over it, so the ban on glass over the message iframe is
satisfied by construction rather than by vigilance. In light the sheet's paper
and the canvas beside it measure ΔL 0.000 — the sheet is its hairline, not a
tone.

**Inside the sheet a picture is bound by the box around it** (`max-width:100%`,
`lib/mail/reader-html.ts`), which is how every mail client draws one and what
the commonest newsletter shape depends on: a hero in a padded cell. Bounding
every sized picture by the column instead widened that hero past its cell by
the padding, and the whole message panned 36px at 390 and at 620. The column
is the bound only where nothing nearer applies — a picture sized by height
alone — and, picture by picture, where the sender declared the box NARROWER
than the picture and meant it to overflow (a 16px badge in an 8px
cell, its 101px wordmark in an 84px anchor): the builder finds those in the
markup and writes the column bound inline. A cell with a pixel width is read
the way email writes it, width for the content box and padding on top
(`box-sizing:content-box`), so a 48px logo in a `width:48px;padding-right:8px`
cell is 48 and the cell 56. The column is `100cqw` of the frame's root, not
`100vw`: it reads the content box, scrollbar excluded. Measured by
`e2e/mail-shots.spec.ts`, frames `image-hero-*` beside `image-*`.

**The reader strip declares no ground either (v6).** It painted opaque paper,
and the reason given was that it is the one thing the message scrolls under.
It is not. The strip is a flex sibling **above** the reader's scroller, and
the scroller clips the frame at its own top edge: a tall message keeps its
whole box in the layout and that box does run up behind the strip, but no
pixel of it is ever painted there — which is why `e2e/design-audit.spec.ts`
measures the rule against the **visible** part of the iframe. The plate was
defending a case this layout does not have.

What paid for it was the tint. The canvas is paper plus the two edge radials
(§2), and the sky one is 900×560 at the window's top-left corner. On a desktop
the reader pane starts past 700px, where that radial is spent, and flat paper
there measures ΔL 0.001 light / 0.004 dark against the canvas — the figure
"invisible at rest" was read off. **On a phone the reader was the window**: the
strip sat in the radial's hot corner, and the same flat paper measured 13/8/2
in RGB against the canvas beside it at 390. That is a lit band with a hard
horizontal edge under it, sitting at the top of the screen — and it gets read
twice over, once as a plate laid over the page and once as a progressive blur
that has fired before anything scrolled. One artefact, two complaints. (Per §2
the radials are drawn from 768 up now, so a phone's canvas is flat paper and
the hot corner that made this case no longer exists. The plate stays gone with
it: what the strip stands on at any width is the canvas.) The paper is gone: the canvas runs behind the subject the way
it runs behind every other piece of chrome in this product, the same column
now measures ≤1 in every channel top to bottom, and §7's one edge here is the
scroller's own fade, which stays at 0 until `data-scrolled`.

**What ruled the glass out was its shape, not its absence.** There is glass in
that band and there always was. `.toolbar-pill` carries
`backdrop-filter: var(--blur-reg)` like every pill in the product, and the
reader's action pill stands inside the top 52 of the phone screen: before the
change the band held two of them, the shell's breadcrumb pill and this one, and
it still holds this one — measured 172.2 × 36 at x 209.8, the only
`backdrop-filter` intersecting the top 260px of the reader at rest. Neither is
the shape the complaint describes. A blurred capsule 172 wide, r18 at both
ends, with a rim and a shadow and 8px of canvas past its right edge, is an
object with visible ends; what was reported was a lit band the full 390 across
with one hard horizontal line under it, and the only element in that layout shaped like that
was `.brain-mail-reader-head` with `background: var(--paper)` — full width by
construction, its bottom edge exactly on the scroller's top. The gate was
doing what it claims at the same time (at rest the scroller carries
`data-scroll-more`, no `data-scrolled`, and its mask reads
`transparent 0px, black 0px` — the top step is zero until something moves),
but a gate that fires correctly is not evidence about what is painted, which
is §7's rule and the reason the pill's presence changes nothing here. The pill
stays: glass over the canvas is what glass is for, and the ban it has to clear
is the one about the message below, which it clears by standing above the
scroller rather than over the frame.

**Mail has no title row on a phone.** The shell's mobile slot carries a
breadcrumb, which names an ancestor the page's own title does not. Mail put
the word "Mail" in it — the one fact the screen already states twice, in the
lit tab-bar slot and in the mailbox underneath. It was a `<span>`, so it was
not the way back from the reader either: that is the reader's own arrow, and
`ShellTopbar` returns nothing for mail on mobile the way it already does for
settings. The row went with the word, and mail's own head — the list's account
and folder selects, the reader's subject strip — moves up under the status
bar. The surface's height followed: it subtracted a bare 52 for that row while
the row is `52 + safe-area-inset-top` tall, so on any phone with an inset the
mail screen stood ~59px taller than its slot and could be dragged inside the
shell's scroller. It is `100dvh` with the top inset as padding now.

**Three things that paragraph does not buy, named so nobody reads them off
it.** *The composer's Send was under the keyboard.* `dvh` does not shrink for
it, and the old sheet's footer was a fixed row at the bottom of a box the
keyboard covers — Saved / Discard / Send included. Dropping the title row moved
the whole surface up by the 52 it was costing, which landed the footer on the
window's bottom edge instead of below it, and nearer is not reachable. That was
the standing `@mobile … without zoom triggers` failure for two releases. The
compose sheet closes it by construction rather than by measurement: the
actions row stands at the top of the window (the "Compose actions row" entry
below), which is the one place no keyboard reaches, and the `@mobile` case now
asserts Send's bottom edge within 120px of the top. No frame in that set was
shot with a keyboard up either — the composer frame blurs the active element
first. *The strip's
separation now rests on one thing.* With the plate gone, what stands between
the subject and the message is the scroller's own 12px `data-scrolled` mask and
nothing else — on a desktop the tone it replaces was ΔL 0.001 and below
noticing, but on a phone it measured 13/8/2 and was carrying part of the load.
The review reads the mask as sufficient and Chromium agrees; it has not been
read on a device, and a 12px fade at three device pixels per CSS pixel is
something a screen decides. *And `pt-[env(safe-area-inset-top,0px)]` carries no
`md:` guard*, so this is not only a phone rule: on an iPad in standalone
portrait the mail panes now start 24px lower. That is where they belong — the
sidebar beside them already stands at `--inset + safe-area-inset-top` and the
panes were running under the status bar — but it is an md+ move made inside a
mobile change, so it is written down rather than left to be found.

**Its two edges answer to two different rules.** The left one belongs to the
message: 20 below md, 32 above it, the article column's own padding, so the
subject and the sender under it stand on one rule. The right one belongs to
the window, and §4 knows one inset for that. Twelve — what the page's [Share]
and [pin │ …] pills keep on the absolute topbar layer, and what the column's
boundary rule, its row capsule and its Compose pill each keep at the edge
they belong to. The strip used to take the article's 32 on both sides, which
is symmetry borrowed from the left rule. Symmetry is not a reason, and this
one stood the only pill in mail 20px further off the window than every other
pill in the product — a difference visible in two screenshots side by side
before anyone measured it. Below md the reader is the whole window and keeps the
same rule at 8, beside the mobile topbar's own. Like that row it takes
`max(--inset, safe-area-inset-right)`, because a strip in flow at the
window's edge loses to the safe area when a phone is held sideways.
`e2e/design-audit.spec.ts` measures both ends of the rule against the window
in one pass at `@release`.

**A pill means the same thing everywhere.** `ToolbarPill` is chrome that
travels over content it does not own, so §1's ink-only rule and the pill's
14px button padding belong to `.toolbar-pill` itself, not to any one host —
the topbar, the reader strip and the thread-list toolbar all get them from the
same two rules. The corollary decides where a pill may not go: in the composer
the buttons float over nothing, because they are the sheet's own footer, so a
capsule there would be a borrowed sign (and a material inside a material,
ban #1). The reader is the opposite case — the pill belongs there precisely
because the message is not its content.

**The hard rule.** Glass may never overlay content the reader did not write:
HTML mail is foreign, arbitrarily dark, arbitrarily busy, and no fill passes
contrast over all of it (§1 → Materials, §2 → the contrast table). Anything
that floats over a message has to be an **opaque paper strip** with the pills
on top of it — and the way this surface keeps the rule is by having nothing
that floats over one: every piece of reader chrome is in flow above the
scroller, and the scroller clips the frame at its own top edge.
`e2e/design-audit.spec.ts` holds it at `@release`: with a tall HTML
message open, no element carrying a `backdrop-filter` may intersect the visible
part of an iframe at any scroll position. The frame is clipped to its
scrollports first — a tall message keeps its whole box in the layout, so while
the reader is scrolled the box runs up behind the strip, and only what a reader
can look at is the rule's business.

**A mode may drop a control, never restyle one.** Two lists share the list
slot — the single-account thread list and the unified inbox — and a reader who
switches between them must not feel a change of product. So the column, the
head, the row, the edge and the hover states are the same objects with the same
classes, and the only thing unified is allowed to do differently is offer
*less*: no search capsule, because search reads one account's cached headers
and no cross-account index exists behind it; no sort, because the sections are
the order; no drafts and no manual sync, because both are account-scoped (the
nav menu drops Drafts in unified for the same reason, and without a guard —
Drafts lives in the destinations block, and unified has no destinations
block). What is left in the head is the nav pill and the compose pill, and
compose keeps the toolbar's place at the column's right edge in both modes
rather than moving somewhere a lone control would look better. The corollary
runs the other way too: an absent control takes its chrome with it — an account
that cannot compose leaves the pill unrendered. The head itself no longer goes
with it: the nav pill is always there, so the scroll pad and the edge-blur are
unconditional and both read `--mail-chrome`.

**A section is a group bounded by ONE rule (v4).** It was a *hierarchy* of
separators: a soft hairline under every row, inset to the text rule, under a
heavier one across the column between groups. Two axes at once, and legible as
a hierarchy — and still wrong. Sixty rows of it made a **grid**: the reader met
a table before a single sender, and the boundary that carries the whole
structure had to be heard over its own children. So the per-row hairline is
gone, and what is left is one line in the column — the group's boundary, on
§4's `--inset` (12, 8 below md) at `--hair`'s full weight, a weight it can now
afford because
nothing else in the column is a line. Inside a group the letters separate the
way two paragraphs do: on the space between them. Air belongs to the block
below: 24px over the boundary rule, 12 between the rule and the header it
opens, 4 under the header.

Rhythm carries what the hairlines used to. The row runs on a **64px pitch** —
60 of row and 4 of air, the gap on the presence wrapper rather than the row's
own margin, which would collapse to 2. That gap is not decoration: the open
thread and the row under the pointer sit side by side, and two fills that touch
read as one taller fill.

The row's fill is a **capsule on §4's `--inset`**, r14, not a band across
it — 12 at the column's own width, 8 below md where `--inset` steps down, and
the same value the boundary rule and the Compose pill ride, so nothing in the
column has an edge of its own. It sat at a hard 8 while the boundary sat at 12,
which put the fill 4px OUTSIDE its own section on the first and last row of
every group. One row geometry in both lists, the same capsule in both, and one
left rule at 74 (70 below md) carrying the section label, the senders and both
digests. The
column's **first** group draws no boundary — there is nothing above it to be
divided from, and a rule under the pill would be a line between chrome and
scroll (ban #3). Everything else in the column is a group on the same terms: a
failed stream's notices, the loading window at the foot.

**A collapsed section is the same group holding one digest row.** Three rows can
stand for four threads; they cannot stand for sixty-four. So the collapsed
state has two forms and one rule: while a section hides no more than it shows
it **previews** its first `UNIFIED_SECTION_PREVIEW` (3) rows, and as soon as it
hides more it **bundles** into a single 64px row — the two freshest distinct
senders stacked in the **row's 32 avatar gutter** (the same gutter the header's
16 glyph rides, so the digest starts on the senders' rule at 74), "Field
Notes, Product Weekly and 62 more" (the names truncate, the count never does),
the newest subject under it and its time. Two faces, not three, because two is
what the line beside them names and the third would be one of the faces the
count has already promised to hide; they separate on a **cut** — 2px of the
mark behind is masked away around the one in front — never on a ring in the
ground's colour, which would break the moment a tint ran under the stack.
Sixty-four newsletters occupy sixty-four pixels. Seen hides all of itself,
so it always bundles, and its digest is a count on the same rule with the
rail and the gutter standing empty: "9 threads, nothing unread". A section
can cross the line without the reader touching anything — a refresh takes
Newsletters from 6 to 7 — so preview and bundle **swap through presence**: the
outgoing form leaves the flow and fades, the incoming one fades in, never a
cut. The height itself is **not** animated. It was, while the ring carried it,
because a contour that jumps 104px is a contour a reader watches jump; with no
contour left the animation had a box and no edge, and it only ever smoothed
itself — the DOM height changes at once, so every group below snapped while the
box's ghost went on shrinking over them. The column moves in one piece instead.
The
control is the chevron already in the header — a bundle is a different default
state of an object the system already had, never a new one, and the digest row
itself is inert so no second control says the same thing. Which sections are
open lives in `sessionStorage` (`brain.mail.unified-expand`, an external store
read through `useSyncExternalStore`): bundling answers the pile in front of
you, so it has to survive a mode switch, a thread, and a reload inside one
sitting, and be forgotten by tomorrow when the pile is a different pile.

**The Accounts block names what "all" is made of.** All inboxes has one mailbox
and no smart views, so a menu opened there has no destinations block and no
Smart block — the mode does not change the object, it takes out of it what the
mode does not have — and what is left is honest rather than empty: an
`Accounts` label over `All inboxes` and every connected address, each row
opening that account's own mailbox. No per-account unread counts: the menu
reports only a number it can stand behind, and a count here would be the loaded
merge window rather than the mailbox. The address rows wear the envelope, not
the inbox tray of the destinations block above them — these are addresses, not
mailboxes, and four identical trays in one column named neither — and
`All inboxes` wears a **stack** (`layers-minimalistic`) for exactly that
reason: the tray stands one block up meaning one mailbox, and "all" is not one
of them.

**And the block exists only where there is a second address.** A lone account
opens mail into its own Inbox, never the merge. `All inboxes` over one inbox is
a mode with nothing in it, and the row's account word — unique across the
connected accounts or the field says nothing — said nothing on every row of
the first screen a new user saw. The menu draws no Accounts block for one
account: its two rows would be a merge the surface never enters and the
address the reader is already at, and a block of one row is not a block. The
surface re-reads the account list on every refresh, so the moment a second
account connects the block appears with `All inboxes` in it and the trigger
takes the account word, with no reload — and a second account leaving closes
the merge the same way. The palette's `goto-*` routes straight through for
one account, since there is no merge to leave. `mail-surface.test.tsx` holds
both directions and the palette; `mail-nav.test.tsx` holds the block. Frames:
`single-inbox-*` and `single-menu-*` beside their `-before-` pairs, from
`e2e/mail-shots.spec.ts`.

**The row, and its rails.** Both lists render the same object
(`components/mail-row.tsx`), so a reader switching between them never meets a
second design. Two lines on a 64px pitch — a 60px capsule and 4px of air:

- **The snippet is a continuation, not a field.** It follows the subject on the
  same line after a `·`. If sanitising leaves nothing, the line ends — absence
  is shown by absence, and the words "No preview" appear nowhere in the
  product.
- **Snippet sanitising is a rule applied at render**: entities expanded,
  `[image]`-style extractor leftovers dropped, whitespace collapsed. Bounded on
  purpose, so `[Urgent] the lease` keeps its bracket.
- **A bracketed prefix that repeats the sender is dropped**: `[GitHub] The
  "Daily…"` → `The "Daily…"`. The sender is already on the line above and the
  prefix was eating a third of the subject. It fires only when the bracket
  really is the sender's name or its sending domain.
- **Unread is a rail, not a dot inside the text.** The 6px ink dot has its own
  10px column left of the avatar, so every dot in the column lines up and the
  volume of unread mail reads in one pass. Colour is never the only signal —
  unread text stays ink, read falls to ink-2 / ink-3.
- **The message count is a chip**: 16px, `--fill-tint`, Label 11/600 tabular,
  beside the sender. Never left of the date, where two tabular runs read as one
  number.
- **Attachment has a right-hand column** on the second line — a rail that
  truncation cannot eat, unlike the tail of the snippet where the paperclip
  used to live.
- **The merged list names no account on a row; the navigation and the reader
  do.** The source account used to be a word in the first line's meta column,
  Caption ink-3 before the time, and Michael read it as noise on every row:
  the section head and the reader say where a letter landed, and the row is
  the sender and the subject. The word lives on in the nav trigger (see "What
  it says at rest is the DESTINATION"), where `accountWords()` gives each
  account the shortest token no other account is offering at the same step —
  its local part, else the domain's first label, else the address in full — so
  `misha@example.test` and `misha@studio.example` read "example" and "studio"
  while `p.hart@work.example` reads "work". Data the reader cannot mis-set,
  unlike a display name. The single-account list drops the avatar as well: it
  knows whose mailbox it is showing.
- **`dir="auto"` on the subject and on the snippet**, so an Arabic subject
  flips its line and takes its ellipsis to the left while the sender and the
  time stay where they are.
- **Selected** is `--blue-tint-2` (blue .18 / .24) plus a 1px `--blue-rim`
  around the capsule; **hover** is `--blue-tint` (.07 / .10) in the same
  capsule; **press** is §8's scale .97, because a press that repaints the fill
  hover already wears says nothing. The selection used to be one tint step over
  hover with a hairline above and below, and those hairlines were the condition
  the review put on it: the step between the two fills measured ΔL .020 in
  light, under §8's .03 floor. They went with the rest of the grid, so the
  second signal had to come from somewhere that is not a line across the
  column — the rim, and a wider step. Measured on the canvas
  (`e2e/mail-shots.spec.ts`): ΔL rest→hover .035 light / .051 dark,
  rest→selected .090 / .122, and **hover→selected .055 / .071**. The open row
  keeps all five states of its own: its fill IS the blue capsule, so hover
  there is §8's other mechanism — the ink tint on a layer, fading by opacity
  over the blue — at ΔL .041 / .060.
- **Section header**: Label 11/600 in **full ink**, count tabular ink-3, the 16
  Solar glyph riding the row's avatar gutter so the title starts on the
  senders' left rule at 74 (70 below md, where `--inset` is 8). Register down,
  colour up — the rule above says
  where the group starts, so the header no longer has to compete with the rows
  for size.

| Surface | Where | Spec |
|---|---|---|
| Thread list (P5-a) | `mail-thread-list.tsx` — `.brain-mail-list` | column 360 **on the canvas** (v3 — no ground of its own), and 360 only above `panes`, where something stands beside it — below the breakpoint the column is the whole pane (see "Where three panes stop fitting") and no rule down its right edge either (v4 — distance and a change of density separate the panes). Head: **two rows, floating over the rows in every mode** (`.brain-mail-head`, absolute on `--inset`) — row A the nav pill (see "One control owns mail navigation") at the left and a `ToolbarPill` of 36 icon buttons at the right (the failed-send alarm, compose, sort, sync), row B the search capsule (`.brain-mail-search`, a regular material of its own, blue ring on `:focus-within`) at the column's full width. It used to have a second mode — selects in flow — drawn wherever the rail was not on screen; there is no such question now. `data-chrome-rows="2"` gives the column `--mail-chrome: 80px` (36 + 8 + 36), and the scroll pad and the edge-blur are both derived from it (`ops/design-guardrails.test.ts` holds the number against the heights it is made of). One edge-blur step (`<ScrollEdge variant="blur" steps={1}>`, only where the pills overlap the rows) and one at the **bottom below md**, where the column runs under the mobile tab bar — the scroller reserves the bar's height so the list can still end above it. Rows: `MailRow` (see "The row, and its rails" above) with the avatar dropped, because one account does not need it. No separators between them (v4) — the 64px pitch is what divides one letter from the next — and the sync/search status lines sit on the bare list's 28 rule. |
| Unified inbox (P5-d) | `mail-unified-list.tsx`, `mail-nav.tsx` — `.brain-mail-list`, `.brain-mail-section*` | the default mail screen where two or more accounts are connected — a lone account opens into its own Inbox (see "The Accounts block names what "all" is made of") — the thread list's column, rows, edge-blur and blue hover/selection, with its own head and three things besides. **The head is ONE row** (`data-chrome-rows="1"`, `--mail-chrome: 36px`): the nav pill and, at the right edge, the toolbar pill with Compose in it. No search capsule — unified reads no cross-account index — and so no second row. No folder row either, and never was: unified has exactly one folder by construction, so the nav pill names it once and nothing else here can be pressed to change it. **Compose no longer travels.** It used to ride the free right edge of the account select here and sit in the toolbar over there, on the argument that a toolbar row holding one right-aligned button is 52px of empty paper — so switching from All inboxes to one account on a phone moved the button between rows. The nav pill fills that row in both modes, so the toolbar has a right edge to keep and only one "New message" is ever in the a11y tree. **Sections** — People (sub-grouped by account when more than one contributes), Notifications, Newsletters, Seen — are **groups bounded by one rule** (see "A section is a group bounded by ONE rule" above), each carrying a **Label 11/600** sentence-case title in full ink above its rows, the count beside it in the same register, ink-3 and tabular, and the 16px Solar glyph riding the row's avatar gutter so the title starts on the senders' left rule. Sections separate on that boundary rule and on 24px of air; inside a group nothing separates the rows but the 4px between their capsules. **The column has one edge**: the boundary rule, the row capsule and the Compose pill all ride §4's `--inset`, and from it the two left rules follow — `--mail-rule` for a row with an avatar (inset + 4 of the row's own padding + the 10 unread rail + 6 + the 32 avatar + 10 = 74) and `--mail-rule-bare` for one without (32), which is where a failed stream's status line stands. The capsule used to sit at a hard 8 while the boundary sat at 12, so the fill reached 4px OUTSIDE its own section on the first and last row of every group — two rows out of three in a preview. Both ride `--inset` now: 12 at the column's own width, 8 below md, and the two left rules follow it down to 70 and 28 there. The boundary is the structural mark and stays outermost. The header is **one object for every section**, a `<div>` carrying two 28 `IconButton`s at its right edge so neither nests inside the other. **Done** clears the whole section: it archives every thread in it and marks each one read on the way out, so the group leaves the column — which is the point of pressing it. Archive alone is not enough; the provider's archive drops the INBOX label and touches nothing else, so both mutations are sent, archive first, because that is the one that can fail without moving a letter. It takes the section and the count it will MOVE in `aria-label` and `title` ("Done — archive all 8 in Newsletters"), and it acts on the section's **whole** contents — a bundled Newsletters showing one digest row still hands Done all sixty-four. **The count is what Done can archive, not what the section holds.** Not every account can: an account whose service withholds thread mutations puts rows in a section that Done will never move, and the label says so before the press — "Done — archive 11 of 14 in Newsletters". "All 14" would be a promise the button cannot keep, and the three left behind would sit in the column with nothing said about them, which unlike a rollback never corrects itself. Where Done can move **nothing** it is not drawn at all: an always-visible destructive control that silently does nothing is worse than an absent one, and an absent control takes its chrome with it (the rule above). Everywhere else it is **always drawn**, at the IconButton's resting ink-2 beside the chevron. It used to fade in on the header's hover, the tree row's "…" convention, which was right while it only marked mail read: a cheap action can afford to be found where the pointer already is. A control that REMOVES sixty-four letters cannot be one a reader meets by accident, and one nobody can find is not a feature. What makes it safe is not hiding it but the **undo**, and the order of the two buttons — the harmless chevron keeps the column's edge, the easiest target in the row, with Done inboard of it. **The section leaves the column at the press, in one commit, and nothing is sent**: the pill appears with it, and **its ring starts at the press**. **It leaves on a fade and comes back rising.** A section that empties unmounts whole, and a row that unmounts cannot play an exit of its own, so the press goes through `mail-flip.ts` the way a New senders decision does: the group goes as a ghost of its last frame, header and rows in one piece (only the rows that go when part of it stays on an account that cannot archive), fading over `DUR.fast` on `EASE_OUT` while the groups under it close up, and on Undo, or when a letter stays after all, it rises the 4px a row rises entering the list, on the same duration. Reduced motion keeps the opacity and nothing else. It used to empty row by row as the loop landed and report only after the last thread: on sixty-four newsletters that is the protection arriving half a minute after the gesture that needed it, long after the reader has looked away — and an always-drawn destructive control is defensible only because that protection is there. The count in the message is a statement about the COLUMN, true when it is made: this many letters just left the list. It is not a receipt from the provider. The pill is the shell's snackbar with an Undo and the window every other Undo in Brain has, 9s (`SMART_UNDO_MS`), counted from the press and drawn as the ring around its icon. **The commit is deferred behind that window.** The rows are hidden through an overlay keyed by account and thread (`mail-section-done.ts`), laid over every Inbox list the way a New senders decision is, and the streams keep them, so a list read that lands inside the window cannot bring them back and has nothing to put back wrong. The pill has had three lifetimes and this is the one that is true. First a window predicted from the count — 10s plus 6s a thread — which was wrong in both directions: too short to cover a run of slow mutations, and at 40 threads 250 seconds of a ring crawling a pixel a second. Then no window at all while the loop sent from the press, and the plain 10s once it landed: fifteen newsletters were half a minute of a pill with no ring, which read as hung, with every other mail action refused under the run's lock. **A ring is a promise of a deadline**, and the only way to have one at the press is for the press to owe the provider nothing yet: so the requests wait, the deadline is real, and the ring counts it. **The sentence does not count anything out loud**: the pill is one `role="status"` with `aria-atomic`, and by the time requests go out it is gone. **When the window closes the commit runs in the background, under no lock.** One request per account and up to fifty threads (`POST /api/mail/threads/batch`), archive and read flag together, one request at a time from one queue shared by every Done still going out; it takes no mutation lock and moves no list epoch, so every other mail action works while it sends — the run used to hold the lock from the press to the last request, and 40 threads was minutes of "Finish the current mail action first". The run used to be two requests a thread as well, archive then read: fifteen newsletters trickled out of the provider's Inbox over half a minute. The service now does a batch in a few provider calls whatever its size (on Gmail, one change to the named messages and one read of the change log, twice with the read flag; on a custom-domain account, one login). **The holds and the queue are the page's, not the Mail surface's** (module scope in `mail-section-done.ts`): a reader who leaves Mail mid-run and comes back finds the same rows still out and the same queue still sending, so nothing shows again to be pressed twice and no thread is sent twice. **A reply that arrived after the press is not filed away unseen, and the provider's own answer is what says so.** The press took a snapshot, and a provider's archive and read flag act on every message the thread has when they are called: a reply that arrived inside the window would be filed away, read, before anyone saw it. The lists cannot be trusted to know — they hear of a reply only through the change feed, which may be twenty seconds or a minute behind, and only while a list of that account is mounted — so they are a pre-filter and nothing more: a thread whose copy there already has more messages or a newer one is not sent at all. **The press travels with the batch, and the service holds every thread to it**: each thread goes with the count, the date and the read state the press saw. A thread whose cached copy already has mail the press did not see is not sent to the provider at all (Gmail's batch names the messages the cache holds, and a reply the background sync cached after the press would be among them) and answers `renewed`. A thread that got mail while the archive was going through is put back in the Inbox by the service, in the same request, read flag first if it went on, and answers `renewed` too. The read flag goes only on a thread that was unread when it was pressed. A `renewed` row rises back into the column with no request from Brain, so a page that closes on the answer loses nothing, and the report counts it (`1 got new mail and stayed`). A `done` answer is still compared with the press, and if the service could not put a thread back the queue takes it back with requests of its own, the read flag first, then the archive. Fewer messages than the press saw is a letter deleted elsewhere and not new mail. Two gaps remain. A reply that lands after the batch answered is in no answer and arrives unread, as new mail does, which is harmless. And on the per-thread path (a thread the provider's own batch did not take, which archives the whole thread and so the reply with it), a reply that lands while the thread is being archived is put back by the service; only if that put-back fails does the queue's take-back speak, and a closing page never sends it, so that reply stays archived, unread. It takes a reply in that second and a failed put-back together. The service's ten-second deadline does the same when it falls between the archive and the put-back on that path: the put-back is not started, and the reply stays archived but unread, as it would have in 0.20.3. A way back that fails leaves the thread archived and is counted with what moved; its account closes as any failure would. **A letter someone asks for by name comes out of the run**: a notification pressed, the palette, a link. While nothing has been sent for it, it leaves the run and the overlay and opens where the reader is; one whose archive is in flight or has landed is followed the way a request for any letter the list does not hold is, and opens from the row of a mailbox that draws it (All Mail lists it; the hold is the Inboxes' alone). The window closes three other ways, and each is a commit: a second Done is pressed, the Mail surface unmounts, or the page leaves. **Every request a Done makes goes with `keepalive`**, so one in flight when the page leaves is not cut with the document, and at `pagehide` the store's own listener — one, whether or not Mail is on screen — sends whatever is unsent at once, one batch per account, each carrying its read flag, so nothing waits on an answer a leaving page would never see. The browser gives every `keepalive` request on a page one 64 KiB quota between them and refuses the request that would pass it, so what leaves at `pagehide` is capped at 48 KiB of body together (`DONE_UNLOAD_BUDGET_BYTES`): fifty of the longest thread ids with their press are some 17 KiB, so two such batches go and a third stays unsent, its threads in the Inbox, which is the safe way to fall short; a page that comes back from the back-forward cache sends it with the rest of its run. In all three the sentence is said again under its id without its Undo, so no pill is left offering a way back over archives already out. **Success is silent**: the one sentence was said at the press and its pill is gone. A batch nobody answers is ended by the client's own clock at 15 seconds (`MAIL_MUTATION_TIMEOUT_MS`, above every deadline below it, so a slow answer still arrives as itself), a thread the service's own ten-second deadline left unreached comes back `failed` and counts the same, and an account that went quiet is closed for the rest of the run the way a refused one is and named apart from it (`that account stopped answering` — "no folder for it" would be a lie). A session that ended (401) and a connection that dropped close the account the same way, one attempt and not one a thread, and say what they are, since neither is about the account (`you were signed out`, `no connection to the server`); too many requests (429) is one thread's bad minute and the next is still tried. **Leaving All inboxes stops nothing**: the run goes on to its end, and the account's own Inbox the reader walked into lays the same overlay over its list, so the rows are not drawn there either — as far as the column, the keyboard walk, the section counts and the Inbox badge go, a letter Done is holding is gone from the press. An archive that answered keeps its hold until a list read OF ITS ACCOUNT begun AFTER the answer lands, the rule a block's archive keeps: a read that left earlier may still list the thread, and the mail events the run's own mutations raise bring exactly such reads, one per change at most. Another account's read says nothing — a refresh of four accounts lands in waves, and one that answered late in it used to end the hold while this account's own read was still on its way with the row in it. That later read is then the truth — a thread it does not list is swept from the lists as the hold lets go, and one it does list is back in the Inbox by someone's hand and shows. A letter opened while another action holds the lock is marked read once the lock lifts; it used to spend its one chance and skip. A letter the service no longer recognises (`mail_thread_stale`: moved by another client, or its mailbox re-keyed under the list) is neither refused nor stayed — it is named (`2 archived, 1 changed on the server`) and kept out of the column. There are **four forms**, and two of them are made at the press, before any request goes out, and carry the Undo — the press-time message has two titles, because a press that leaves rows behind has not cleared the section and the title is the first thing read: `Newsletters cleared / 8 threads out of your inbox` when Done can move the whole section — the column's fact in the column's words, since "archived" is the provider's verb and this sentence is not its receipt — and `Newsletters partly cleared` on the same press when part of the section sits on an account that cannot archive. The other two are the report of a run that fell short, said ONCE when it lands, and they carry **no Undo**: the window closed before the first request went out, and a letter comes back through Move to Inbox now. A report stands **5 seconds** (`SECTION_DONE_REPORT_MS`), not the 2.2 a plain message gets: it is a sentence of several clauses over rows that have just come back, and with nothing to reach for it wears no ring. `Newsletters partly cleared / 6 archived, 2 stayed put` when the provider refused some — a failed archive leaves that thread exactly where it was, unread and in its section, the queue keeps going rather than stopping at the first refusal, and the rows that stayed return to the column in one commit with the report — and `Couldn't clear Newsletters / 8 threads stayed put` when it refused all of them. A report wears no id of its own pill's: by the time it lands that id may belong to a later Done, and it waits behind a standing Undo like any other report. Threads on an account that cannot archive are named in whichever form appears, after the count (`11 threads out of your inbox, 3 can't leave`). It says LEAVE, not archive: that clause rides beside the column's own words and one sentence cannot carry both registers. A section made only of them refuses out loud instead: `Nothing in Newsletters can leave this account` — a whole sentence of its own, free to name where the limit lives. Neither says "yet": an account that reports no thread mutations is saying what it is, not where it stands in a queue, so "yet" would promise a later that may never arrive for that mailbox — the same kind of promise the count above refuses to make. A second refusal lives one layer down and never reaches this clause. A custom-domain account mutates threads through IMAP — `\Seen` and `\Flagged` in place, archive and trash as a MOVE into a folder found by SPECIAL-USE or by a well-known name — and a server that advertises no such folder and names none has nowhere to move mail TO. That is refused for the whole batch when the queue sends it, before anything moves, lands in `stayed put` where the run counts it, and on a single thread says `Your mail server has no folder for that.` rather than the generic failure, because "try again" would be a lie about a folder that does not exist. The clause above is about the account and can be known before the press; this one is about the folder and cannot. The `mail_thread_stale` code on a single action says `That conversation changed on the server. Refresh Mail to see it.`, and never "try again", which could not help. **Undo says nothing and sends nothing.** Inside the window it takes the threads off the overlay: the rows are back in one commit, each in the section its own read state puts it in, no request was ever made, and so it cannot fail and has nothing to report. It used to be a second run — stop the loop, wait for it to drop the lock, un-archive what had left, return the read flags, and report in three shapes of its own under a `Putting back…` pill — all of which existed only because the first run had already begun. A letter that was open in the reader when Done took it stays closed. After the window there is no Undo: the pill is gone, and a letter comes back the way any archived letter does, through Move to Inbox. **One Done waits at a time, and two cannot eat each other**: a second press inside the first's window is not refused — it lets the first go at once, stands as the newest pill at the head of the column under the same id (`mail-section-done`) with a ring and a window of its own, and the first's archives go out while the second can still be undone. An Undo of another id is not queued behind it either: a Done pressed while a sender's Block still offers its Undo stands at once on top of that pill with its own ring and its own window, and its archives go out when ITS window closes (§12 → Toast). Queued, as it was until 0.20.5, the section left the column at the press with no pill saying so for up to nine seconds. A REPORT arriving while a live Undo is standing waits for that window to close instead of replacing it. **A refusal does not wait.** It answers a gesture the reader has just made, so it speaks at once or not at all — queued behind a nine-second undo it would surface long after the press, detached from it and by then untrue. So a refusal takes a pill of its own, in an assertive live region, at the head of the pill column (`ToastOptions.urgent`), and never touches the queue. It used to be placed by hand, 60px over whatever stood below it — a figure measured on a one-line pill, which the mixed-account subtitle above wraps to two on a 390 phone, landing the refusal back on the report it was clearing. The column places them now (see Toast in the components table). **The refusal carries no icon**, and that is the rule rather than an omission: the icon slot is the countdown ring's HOST, so a pill with a window to count wears the ring and a pill with nothing to take back carries neither — the two save pills that offer no way back are bare for the same reason. Done's pill has both from the press: a way back, so it keeps its glyph, and a deadline, so the ring is around it at once. The slot and the ring stay separable (`durationMs: null` is a pill with its glyph and no ring), but nothing in Mail stands that way any more. Disabling Done while a run is live was rejected, and is not needed now that a run holds nothing: a disabled control with no stated reason is its own disease. An Undo whose run has already gone to the queue is not spent — the press returns `false` — though the sentence said again without its Undo means no reader should meet one. **Seen gets Done too.** It was the one section without it, on the argument that a read pile holds nothing to finish — a mark-all-read argument that outlived mark-all-read. Done files mail away, and a pile already read is precisely the pile a reader wants out of the column; the other half of that argument, that a stray press would remove what someone deliberately kept, is the one this section rejects when it says the protection is the undo and not the hiding. Spark puts the same control on the same header, so the position has precedent. **⌘Z reaches the Undo**, the way it already reaches a pending page delete: the pill is a `role="status"`, focus never moves there and the Tab order does not pass through it, so without the binding the nine seconds a bulk archive offers were mouse-only. One effect on the standing toast's own action, the model of the one page delete has had all along. **Known gap**: the pill still cannot be reached by Tab, so a keyboard reader who does not know ⌘Z has no way in. The **disclosure** is the chevron beside it, turning 90° over 200ms `--ease-out`, present wherever the collapsed section hides rows — always on Seen, past the 3-row preview on the others — and **its 28 slot is kept even when there is nothing to disclose**: People with two threads is the ordinary case, and without the spacer Done would inherit the column's edge there, which is the position the argument above reserves for the harmless control, and would shift 34px between one section of a column and the next. On touch the header spreads the two controls to 44 between centres, because two 28 controls 6 apart put their 44 hit strips 10px into each other and which one owned the contested strip was decided by document order — and it is the control for the bundle too, never a separate one under the rows: a reader who learns that the chevron opens Seen has to find the same chevron in the same place on Newsletters. The row is `MailRow` with its optional avatar present — a 32 sender avatar in the leading gutter, because the merged list is the one place a reader has to tell senders apart at a glance. It names no account on a row; the navigation and the reader do. The bottom of the merge window is **loading skeletons**, not a button: the column continues and reaching them is the request (`IntersectionObserver`, re-armed only when the loaded count moves), with an `sr-only` "Load more" kept for the keyboard and for assistive technology, since scrolling is a pointer gesture. They stand as **a group like everything else** — a loading state has the shape of the loaded state, bounded by the same rule — and so does a failed stream's notice. The bundle row is a `role="listitem"` and says its unread count in an `sr-only` word, because its dot is a mark and a mark is not announced. |
| New senders (0.20.0) | `mail-unified-list.tsx` (`NewSendersSection`), `mail-new-sender-row.tsx`, `mail-new-senders.ts`, `mail-flip.ts` — `.brain-mail-gate`, `.brain-mail-swipe*`, `.brain-mail-reader-scope` | **A first letter from a stranger waits first in the column for one decision**, Accept or Block (concept A, "Section"). It is a group like every other: the same header object with `user-plus-rounded-linear`, the label and the count, and **no Done and no disclosure**, because Done would archive letters nobody has decided about and a queue that hides part of itself hides decisions; the chevron's slot is kept like any section that shows itself whole. It stands first in All inboxes and first in a single account's plain Inbox, where the rest of the Inbox becomes a group under it (`.brain-mail-groups`, whose first group opens under the status caption with no rule); in a smart view, a search or another mailbox the same letters are ordinary rows. When nobody is waiting the section does not exist. **The row is `MailRow`** naming the sender the decision is about, the thread's first From (`newSenderFrom`, never `participants[0]` or a Reply-To), with its domain after the name in Caption ink-3 (the domain gives way first), and **Block and Accept where the time stands**. **Below `md` the row draws no domain at all**: there the column is a phone's whole screen, the decision keeps 128 of a row 320 to 430 wide, and what that left of the domain was a stub of three or four letters that named nobody, so the row is the name and its two buttons. The whole address is in the open letter, under the sender's name, and the row menu names the domain wherever a decision may take one whole, which is never a big provider or the owner's own (`max-md:hidden`; `md` is the column's own phone breakpoint, the one its bottom edge and its search field already switch on). The two buttons: the quiet button at the row's 28 capsule, Accept on the soft fill (`--fill-tint`, ink 600) with the tint as a layer for its hover. They are the row's siblings, since a button cannot hold a button, standing on the row's text rule 8 inside the capsule, and the row keeps their 128 (`.brain-mail-row_gate`). **A decision shows at once and moves the column** (`mail-flip.ts`): the column is measured, the decision committed in one synchronous render, and what moved is played back from where it stood on the Web Animations API. An accepted row travels to its section on `TRAVEL` (480ms on the drawer curve) lifted as paper with the thin shadow, its neighbours close up on `TRAVEL_NEIGHBOUR` (320ms), and it flashes the selection tint where it lands (`mail-row-arrive`, colour only). A blocked row leaves as a ghost, a copy of its last frame sliding left over `SLIDE_OUT`, and the last decided row takes the header with it. Undo plays the same moves backwards. Reduced motion keeps opacity and nothing else: nothing travels, ghosts and returning rows fade over 120ms. The toast is the shell's snackbar exactly: the 9s ring on the leading glyph (`user-check-rounded-linear`, `user-block-rounded-linear`, `users-group-rounded-linear` for a domain), Undo the plain pill on the right, and it arrives once the service has answered, since Undo has to name the decision. A refusal takes the decision off the column and speaks at once. **The reader decides too**: the pill carries Block and Accept instead of Reply and Archive, the caption ends "first letter from this sender", and a second strip line holds the settings segmented control, **Only this address / Everyone at <domain>**, drawn only where the service would take a domain (never the big providers or the owner's own); Accept reads "Accept N senders" when the domain holds more than one waiting sender. **The row menu** (right click, long press) is the tree's menu fed the row's actions (`ActionContextMenu`), and is where "everyone at the domain" lives in the list. **A phone swipes**: right Accept, left Block, starting only for a touch pointer and locked to the axis that moved first, the word under the row turning to full ink (red for Block) once the release would decide, at 35% of the row or a flick past 500 px/s after 48; the buttons stay, and reduced motion turns the swipe off rather than show a row that moves. A and B decide the focused row or the open letter. Settings › Mail carries the **Screen new senders** switch and the **Blocked senders** list with Unblock, which leaves old mail where it is. |
| Drafts column | `mail-drafts.tsx` — `.brain-mail-list` | the third column built on this class, and the one with the shortest head: **one row** (`data-chrome-rows="1"`, so `--mail-chrome` keeps its base 36 and nothing overrides it), the nav pill naming `Drafts` and nothing beside it. There is no cross-draft search and no sort, so neither row B nor the toolbar pill is drawn, and an absent control takes its chrome with it. Drafts is a destination reached and left through that pill (see "One control owns mail navigation"), so the head carries no Back button and no title of its own. Both edge-blurs stay: one step at the top where the pill overlaps the rows, one at the bottom below md where the column runs under the mobile tab bar. **The rows are not `MailRow`.** A draft has no unread rail, no avatar and no account word, and side by side its two fields read as one clipped sentence — so they stack: the subject at Control 13 in ink (`(no subject)` where there is none) with the draft's own time beside it (Caption ink-3, tabular — the subject gives way first when the line runs out, the time never), and under it what the draft is — `New message`, `Reply`, `Forward` — at Control ink-2, with a send state after a `·` in full ink where there is one. A draft the service will not reopen, mid-send or left ambiguous, is listed so the writer can see it and drawn as plain text, because a control that does nothing is worse than none. Delete stands on the row's text rule at rest — a 28 `IconButton` 8 inside the capsule at either inset, where the mailbox row keeps its time and its paperclip — the row reserving its room rather than handing it to a hover: the two lines reserve 36 before it, the capsule plus the rule, on one wrapper. The reserve used to be a `pr-10` on the row, which `.brain-mail-row`'s own padding in `globals.css` beat (a utility loses to an unlayered rule), so it was never there. Measured at 1440: a 39-character subject put its date 16px under the button, and a 95-character one grew the line past the capsule — a line left to fit its content under `align-items: flex-start` had no width to truncate against — and took the date 300px off the row. The lines take the row's width now (`self-stretch`), and the button, anchored on the window's inset before, stood 4px past the capsule on the desktop and flush with it on a phone. `e2e/mail-client.spec.ts` holds the date inside the capsule and 8 clear of the button at 336 and at 374, and `drafts-*.png` stands beside `drafts-before-*.png`. It asks before it deletes (see Mail confirmations). Loading is three skeleton rows, and empty and error are one centred message — Table ink over a Caption line, with `Try again` under the error. |
| Mail confirmations | `ConfirmDialog` (`ui/confirm-dialog.tsx`) | One question, and it was `window.confirm` until a review screenshot arrived asking what the browser window was — a system alert wearing the origin as its title, in the OS's own type, saying nothing about what would disappear. It is the system's `ConfirmDialog` now: **deleting a saved draft** from the Drafts list. Nothing else in mail asks, and that is the rule — the thread mutations all have inverses, the section Done has an undo and so does the composer's Discard (see the actions row), so deleting a stored draft from the list is the only mail action with no way back. The composer's Discard used to be the second question; it is an undo pill now, because a question in the way protects less than a way back does. The question **names what leaves** (the draft's own subject in quotes) rather than saying "this draft". What the native dialog gave for free is paid for explicitly: Esc dismisses (Radix `AlertDialog`), **Cancel holds focus on open** so Enter can never be the destructive answer, and `returnFocus` hands focus back to the control the press came from — Radix restores whatever was focused when it opened, which is not the button on a platform that does not focus buttons on click. |
| Reader strip (P5-b) | `mail-reader.tsx` — `.brain-mail-reader-head` | in flow above the scroller, **on the canvas** and with no ground of its own (v6) — no fill, no radius, no hairline, so it has no contour anywhere on the window, not only where the edge tint happens to be spent. It used to paint `--paper`, defended as the thing the message scrolls under, which the frame's clip at the scroller's top edge makes untrue; the plate measured ΔL 0.001 on a desktop and 13/8/2 in RGB at 390, where the reader is the window and the strip sits in the sky radial's corner. **Its two edges take two rules**: left padding on the article column's (20 / 32) so the two share a left edge, right padding on §4's one inset — `max(--inset, safe-area-inset-right)`, the 12 the page's own pills keep at the window and the 12 the column's marks ride at theirs — because the pill at that end is chrome on the window's edge, not a mirror of the text rule. The back button hangs its capsule into the left gutter at `-ml-2`. It carries the **subject** (H3 15/600, the `<h1>`) and the **message count** with the thread's last date on a `·` (Caption ink-2) — the one line every message in the thread shares. It carries no sender: the thread's first participant is the wrong name the moment you scroll to a reply, so each article names its own. Actions are `quiet` buttons in a `ToolbarPill` (ink by the pill rule above). `Mark unread`, the resting label, is drawn from `--breakpoint-strip` up and lives in the ⋯ menu below it (see "One pane has a second line"). |
| Reader scroller (P5-b) | `mail-reader.tsx` | the message — sandboxed iframe included — is clipped by this scroller's own top edge and never painted under a backdrop layer. `<ScrollEdge variant="fade">`: no scroll edge in Brain hard-clips, and inside mail the edge must be a **mask**, because a backdrop layer over the frame is the hard rule's exact violation. Each article opens with its own sender (Table 14/600), address and recipients (Caption ink-3) and date **on the canvas**, and its body sits on the article's own `.brain-mail-sheet` (r14 + `--hair-soft`) — the sheet's edge is the boundary between messages, so no rule runs between articles and the iframe draws no ring of its own. Attachments the reader cannot preview are 28 paper capsules r14 with a hairline ring, paperclip glyph, filename and tabular size, inside the sheet; the ones it can are tiles (next row). The security model (sandboxed iframe, sanitizer, remote images on open) is untouched by the restyle. |
| Attachment tiles | `mail-attachments.tsx` — `.brain-mail-tiles`, `.brain-mail-tile*` | a picture (JPEG, PNG, GIF, WebP to 15 MiB) or a PDF (to 30 MiB) is a **square** under the letter, in a row before the chips: 112 on a desktop, three to a row on a phone, 12 apart. The square is the chip's material at tile size: `--r-control`, `--fill-tint`, the `--hair` ring that strengthens to `--hair-strong` with the `--fill-hover` layer on hover, the family's .97 press (none under reduced motion). A picture fills it as a canvas of its centred square decoded at the tile's own size (112 to 448 device pixels a side, never above the picture's own), started 200px before the tile shows in the reader, named by the filename (`role="img"`); a strip past 8:1 is the blob in an `<img>`, cropped by `object-fit: cover`; a PDF shows the Solar `document-text` glyph at 24 over "PDF" in Label, ink-2. Under it the filename on one line (Caption, ink, ellipsis) and the size (Caption, ink-3, tabular). The whole tile is one button named "filename, size", and the keyboard ring goes round square and caption together. A picture that will not load becomes a chip. An inline image the body already draws is not listed. |
| Attachment viewer | `mail-attachment-viewer.tsx`, `mail-attachment-pdf.tsx` — `.brain-viewer*` | **the compose sheet's kind of surface for a letter's previews**: a Radix Dialog portal on `--z-modal`, the shell inert, receding and the tab bar gone (`blockingSurfaceOpen`, reported through `onSheetOpenChange`), the focus returned to the tile of the attachment shown last. It is **dark in both themes**: the root carries `.dark`, so its controls take the dark tokens, over `--scrim-viewer` (warm near-black at .96, the one token it adds). The bar is the compose actions row's (44 phone, 36 desktop, `--inset` all round): close ×, the filename (H3, ellipsis), ‹ "3 of 11" › over the letter's previews in list order (Control, ink-2, tabular; absent for a single preview), and Download (the `download-minimalistic` glyph as a 36 icon link). ← → and a sideways swipe on a phone move and **stop** at both ends; Esc closes. A picture is fitted whole (`object-fit: contain`) and fades in as it loads, with "Opening image…" (Control, ink-2) while it downloads. A PDF is one vertical scroll of canvas pages fitted to a column of at most 880, 12 apart, r4, each its own shape in `--fill-glass-hover` until drawn (at most eight drawn at once, the nearest to the page being read), with "Page 2 of 7" in a 28 `mat-thin` capsule in ink at the stage's foot; the scroll takes the keyboard focus when the pages stand (Space, Page Down, ↑ ↓), its ring inset. Past 1,000 pages the scroll ends on a glass "Download to read the rest". Motion: the surface fades in over `DUR.page` while the preview rises 12px (`SHEET_ENTER_Y` on `SPRING_SHEET` on a phone); a move slides the next one in 32px from the side it came from over `DUR.base` while the last fades in place; leaving is a `DUR.fast` fade. Reduced motion: opacity only. A preview that cannot be drawn says so in Table ink ("Couldn’t open this file", "This PDF is password protected") over a glass Download. |
| Compose sheet (P5-c) | `mail-composer.tsx` — `MailComposePaper`, `.brain-compose-paper` | **writing a letter takes the whole window.** An opaque `--paper` surface in a Radix Dialog portal at the body, `fixed; inset: 0` on `--z-modal`, `role="dialog" aria-modal` named by its mode (New message / Reply / Reply all / Forward) — there is no title row, the mode is the dialog's name and the first thing on the page is the letter. The shell under it is `inert` + `aria-hidden` on every width (`blockingSurfaceOpen`, shell.tsx) and **recedes**: scale .98 at opacity .5 over `DUR.page` as the sheet fades up 12px on `EASE_OUT`; on a phone the sheet rises from `SHEET_ENTER_Y` on `SPRING_SHEET`, no grip, and the tab bar leaves with the shell. The caret is placed from Radix's own mount hook (To for a new message, the body for a reply) so focus returns to the button that opened the sheet. It leaves by the way it was dismissed: a commit (the send landed) lets go outward to 1.02 over `DUR.page`; a dismissal drops 8px (48 on the phone) over `DUR.fast` ease-in. Reduced motion: an opacity crossfade over `DUR.fast`, nothing travels, staggers or blurs. Esc closes it and keeps the draft; ⌘K and ⌘\ are silent while it is up. |
| Compose document | `.brain-compose-column`, `-envelope`, `-row`, `-label`, `-input`, `-subject`, `-fold`, `-body` | **one document, no rings, no glass.** A 700 column, the editor's width: From, To (with quiet `Cc Bcc` text at the row's end — ink-3 that turns to ink under the pointer with no glass fill, a word and not a capsule, which fades as the two rows grow in on `SPRING_SELECT` with the caret in Cc), Subject at Subheading 17/600 with no label, the attachment shelf when the letter carries files (next rows), one `--hair` fold, the body at Body 16/400/1.5 capped at 72ch. **From is a switch when there is a choice**: with two or more accounts that can compose and send, and only on a new message (a reply goes from the account the letter arrived in), the value is a quiet menu button (`.brain-compose-from-switch`, `aria-haspopup="menu"`) — the same ink-2 word with a bare `alt-arrow-down-linear` after it, ink under the pointer and while open, no capsule and no glass, because it is the value and not a control beside it. Its menu is the reader's `MailActionsMenu` pattern: one row per account, the name over the address as a caption, the current one marked with a bare `check-linear`. Choosing another account opens the same letter there with the fields as they stand and closes the draft it leaves with delete at once, so no orphan waits in the first account's Drafts. **The switch happens in place**: the sheet stays (the new composer state keeps the old one's key, so nothing leaves and nothing arrives), the one thing that changes on it is the name in From, whose old and new words cross in one grid cell (`.brain-compose-from-name`) over `DUR.fast`, the caret goes back to the From button the menu opened from, and the files on the shelf stay with the letter; the draft moves underneath. The phone's From in the actions row is the same switch; CSS shows one of the two at any width. The envelope's labels (Control 13) hang in a gutter at ink-3 and turn to ink when their row holds the caret — that is the whole focus signal; no `.field` atom, no `box-shadow`, and the keyboard ring stays the global `html[data-kbd] :focus-visible`. The values stand on the rule to the gutter's right; the subject, the notice and the body start under the labels at the document's own left edge, so the letter reads as one block with the envelope's labels hanging in its margin. `aria-invalid` on a refused recipient colours its label `--red`; the sentence stands in the slot above. Inputs are 16px on touch (iOS never zooms), Table 14 only at md+ **with a fine pointer** (`(min-width: 768px) and (pointer: fine)`): an iPad at 1024 is past md and still a touch screen, so width alone cannot decide it. The rows arrive one after another (4px up over `DUR.base` at 50/80/110/140ms; a resumed Cc/Bcc and the notice, the parts a draft may or may not carry, take a half step at 95ms between To and Subject so the rows around them keep theirs) so the last lands with the sheet at 300ms. One fade scroller (`<ScrollEdge variant="fade">`) holds the whole document. |
| Compose actions row | `.brain-compose-actions`, `-slot`, `-send` | **on top, not at the foot** — 36 on a desktop, 44 on a phone: ×, the message slot, the paperclip (offered to an account that can send), the trash, `⌘↵` as the `Kbd` atom, and Send, the surface's one ink fill. Send is on top because the phone's footer stood under the keyboard for two releases and `dvh` never shrinks for it: the top of the window is the one place no keyboard reaches and a thumb does. The **slot always keeps its place**, so a sentence arriving in it moves nothing: a refused send is `role="alert"` in `--red` with a quiet `Mail settings` beside it on reauth; a failed autosave is `role="status"` "Not saved" with a quiet `Retry`. Autosave itself is silent (§1 — keeping what is typed is not news). On the phone From reads in this row as quiet text and keeps it; a sentence takes **a second line under the actions** (the row wraps, the slot is a closed grid row that opens to its content over `DUR.base`, and the sentence may wrap to two lines with `Mail settings` beside it) rather than sharing the 44 with five controls and truncating. Send is a 28 capsule like the controls beside it (32 on the phone, for the thumb) and at rest it is the one word, no glyph. Sending: the label swaps to "Sending" with the glyph turning on `SPIN` before it, through a 2px blur inside a box that keeps its width (a hidden cell holds the glyph and "Sending", both cells centred), fields go `readOnly`, ×/Esc/trash are inert, and nothing moves. **Discard does not ask.** The trash takes the sheet down by its dismiss exit and the shell's snackbar says `Draft discarded` with an Undo and the 9s ring (`SMART_UNDO_SEC`, the Smart sort window, so one deadline reads the same everywhere). The provider delete is **parked behind the pill**, not sent: `mail-deferred-discard.ts` holds the draft's sync record and the composer's state apart from the open-draft ref, and lets exactly one of two things happen — Undo hands them back and the sheet returns with the same draftId, revision and text (the autosave the press cut off is re-armed on its pause, not fired), or the way back closes and the delete goes out. The shell says when the way back closed through `ToastOptions.onExpire` (the window ran out, hover included, or a same-id message took the pill); the surface lets the delete go itself when the page unloads (`keepalive`) and when the writer starts another letter, saying the sentence again under the pill's id without an Undo that could bring nothing back. Resuming the still-listed draft from Drafts inside the window is its Undo. An empty composer has nothing to bring back and leaves without a pill. The question it replaced was a `ConfirmDialog` naming the subject; the protection is the way back, not the question. |
| Compose attachments | `mail-composer-attachments.ts`, `.brain-compose-shelf`, `-shelf-item`, `.brain-compose-attachment`, `-name`, `-size`, `-remove` | **the letter's files, in the sheet's memory only.** The paperclip opens the system's file chooser (an input nobody sees or tabs to; the clip is the control), and **the whole sheet is the drop zone**: a file dragged anywhere over it is claimed, so it can never navigate the window away and take the unsaved draft with it, and a folder in a drop is refused by name. Each file is a `Chip` on the **shelf under Subject, over the fold**: the `document-text-linear` glyph in the chip's own slot, the name (which gives way first, with an ellipsis), the size in Caption tabular at ink-2 (`formatBytes`, the reader's own), and a bare `close-linear`. The whole chip is the one button, named "Remove name, size", and pressing it takes the file off, the caret going to the chip that took its place or back to the paperclip. The chips wrap 6 apart; the shelf grows from 0 on `SPRING_SELECT` the way Cc and Bcc do, with the chips' ring room travelling with it (`CHIP_ROW_RING` / `CHIP_ROW_AIR`, the Tasks chips' own clip), a chip comes and goes by opacity over `DUR.fast` and the rest close up on the same spring; reduced motion keeps the fades only. **Every refusal is the codec's rule asked early** (`MAIL_SEND_ATTACHMENT_LIMITS`: 10 files, 10 MB of files, a name of at most 255 bytes) and said in the slot as `role="status"` at ink-2 until the writer types on, **naming the file it means** by the name the writer gave it (in curly quotes, its first 40 characters as a reader counts them, so an emoji, a flag or an accented letter is never cut in two; a name that is empty is never quoted, and the sentence says "a file" or "a folder" instead): "“site-survey.mov” is too large. A message can carry 10 MB of files.", "“notes.txt” wasn’t attached. A message can carry 10 files.", "“…” has a name too long to send.", "“Photos” is a folder. Folders can’t be attached.", and "A file with no name can’t be attached." for the one that has none. On the phone the sentence's second line starts on the column's 16 gutter, so it reads as the letter's first line. Each file is judged on its own against a running total, so one that does not fit never keeps out a smaller one after it, and the first refusal is the one said. A name's characters a header cannot carry become underscores (`safeAttachmentFilename`) and a type the codec cannot carry goes as `application/octet-stream`. Files are **never** in the draft (its API stores none) and never in localStorage: they are read as base64 only when Send is pressed (a file that cannot be read then is named in the slot and nothing is sent), and the sheet reads as sending through that read. **A letter with files leaves through the draft door like any other** (`POST /api/mail/drafts/[id]/send`, the files riding on the send mutation under the MCP tool's own codec, a 24 MiB body cap, 413 for a set past the total and 400 for anything else the codec refuses): the service builds them into the message it makes from the draft, so the draft goes to submitting with the send and can never be sent a second time from Drafts. A blocked sheet (a lost answer, an unknown delivery) keeps its From switch shut too, since a switch would open the letter afresh with Send live, and when it closes it says "Draft kept. Check Sent before sending it again." and nothing about files: its letter may already be on its way with them. The outbox proves a file's body against the service's own encoding of it byte for byte, never by decoding the message, so a body only a lenient decoder reads as the file is refused. A send that fails later says "Message didn’t send. It’s in Drafts without its files." A sheet that closes with files keeps the draft and says so urgently, "Draft kept without its files."; an empty one keeps nothing and says "Files discarded."; a discarded one says "Draft kept without its files." when its Undo brings the words back. |

## Migration from v1

Retired v1 rules (the old tokens stay in `globals.css` until the last surface is restyled):

- **The No Accent Rule** — system blue (links, focus, selection) is in and the ink-only focus ring is replaced by the blue ring. The primary stays ink: one ink-filled control per surface (`--accent` / `--accent-ink`, inverted in dark). Yellow is transient (handles) and content (stickers), never chrome.
- **The Flat by Default Rule** — floating chrome carries material shadows graded by thickness; paper stays flat.
- **No glassmorphism / no gradients** — functional glass (three materials with fallbacks) and the static edge tints are in; *decorative* glass and gradient text stay banned.
- **"Compact and quiet chrome"** — chrome is a separate floating layer with inset 12 and its own physics.
- **Body 16/1.7** → 16/1.5 under SF; **title 28–30/600** → 30/700; the "UI label 13–15" range → fixed registers.
- **Radii xs/sm/md/lg/xl** → concentric radii per component; the old scale stays for surfaces not yet restyled.
- **`--surface`** (raised paper) goes away once the sidebar is glass — there is one paper.
- **Transitional tokens**: `--ink-v2`, `--ink-2-v2`, `--ink-3-v2`, `--scrim-v2` carry the v2 values while `--ink`, `--ink-2`, `--ink-3`, `--scrim` keep the v1 ones for the current UI. Phase 2 points the old names at the new values and the `-v2` names are deleted in Phase 6.
