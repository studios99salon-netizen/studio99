---
name: quiet-design
description: "Studio99's design language. The app (employee, owner, sign-in, Android) uses white cards on light grey, Bricolage Grotesque, the icon's blue, small touches of black and cards that fit their content; the dashboard uses warm neutrals, near-square panes and short expo-out motion. Use before adding, changing or reviewing any screen, dialog, chart, loading state or sign-in in either one, and whenever a choice of colour, type, shape, motion or wording comes up."
---

> **The dashboard follows Dingg's layout (owner's decision, December 2026).** The salon knows Dingg, so `/dashboard`
> uses its frame and colours: a white top bar, the menu down the left, tabs above the page, white cards on pale grey,
> amber primary buttons with dark text and 6px corners. The rules are the `.dg-` classes at the end of `corbel.css`.
> A modern glass and capsule restyle was tried on 22 December 2026 and the owner rejected it: keep Dingg's look.
> Where this guide's shapes, colours or navigation differ, Dingg's layout wins in the dashboard; the rest still holds.


> **The app has its own look (owner's decision, December 2026).** For employee and owner screens, sign-in and Android,
> follow [README.md → Design principles](../../../README.md#design-principles): white cards on `#EBEBEB`, Bricolage Grotesque,
> black only for small controls, blue with white text for the main card and picked options, cards sized by their content. The owner rejected large black cards (hard to read), Inter,
> Space Grotesk and Figtree (too plain), a light red accent, layouts that resize while loading, uneven space above and below text, and cards with fixed heights. Everything below about colour, type, shape, motion and tokens is for the
> **dashboard**; voice, one idea per section and accessibility hold for both.

# Quiet design

Studio99's look comes from reason.bot's design principles, applied to our product and tuned "warm and black". Nothing competes for attention. The product's real figures and actions carry the interest, and each view has exactly one obvious thing to do. It should read like a well-made tool, not a marketing page.

The rules below are for the dashboard. [README.md → Design principles](../../../README.md#design-principles) is the short project-wide summary. This skill explains how to apply it. If the two ever disagree, the code and the README win: fix this file.

Don't copy reason.bot's brand assets: its wordmark, robot mascot, font or illustrations. We take the principles only. Our motif is the Studio 99 wordmark ([Wordmark.tsx](../../../src/components/Wordmark.tsx)), which keeps its blue.

## The eight principles

### 1. Colour: about 95% neutrals

- **Canvas and panes.** The canvas is a warm grey (`#F4F3EF`) and panes are off-white (`#FCFCFB`). Nothing is pure white or a cold grey.
- **Ink and grey.** Ink is `#111110`, a black with a slight warm tint. Secondary text is `#5E5E5E` and faint text is `#6B6B68`. The step from ink to grey separates heading from paragraph without changing the font.
- **Soft fills.** A soft fill is ink at a low opacity, never a separate grey. Selected states (the current tab, a pressed segment, an active filter, avatars) use ink at 7% (`--soft`, `--cb-soft`). Wells use ink at 5%.
- **Hairlines.** Lines are ink at 9% (`--line`, `--cb-line`), or 18% for a stronger edge.
- **Colour carries meaning only.**
  - Green `#22735C` is good news; red `#B1412A` is bad news or a destructive action. Always pair them with a text label.
  - The wordmark keeps its blue `#2F5BEA`.
  - An amber caution (`--cb-warn`) exists for the few warnings that already use it.
  - Add no other colour.
- **Charts are black against grey.** The figure that matters is ink. The rest is mid-grey on a pale track, and heatmaps run from pale grey to ink.
- **No dark theme.** The app is light only.

### 2. Typography: one family, contrast from size and grey

- **One typeface.** Use the system stack from [styles.css](../../../src/styles.css) (SF Pro on Apple devices). Don't add a webfont.
- **Weights stay low.** Regular is 420 (`--font-weight-normal` on `.cb`), and medium (500) is the most there is. Nothing is bold or heavy. Headings that would be semibold are medium.
- **Large text is tightly tracked.**
  - Titles: about −3% (`tracking-[-0.03em]` to `-0.035em`), line height about 1.05–1.1.
  - Section headings: 17px medium at −0.02em.
  - Body text: 13–17px in the softer grey, with roomy line heights.
- **Fluid sizes.** Big titles and figures scale with the window using `clamp()`. For example, `RiseTitle` uses `clamp(32px,3.4vw,52px)` and `KpiTile` figures `clamp(28px,2.4vw,38px)`. In the app, size type in rem so it follows the phone's text-size setting.
- **Tabular figures.** Use them anywhere numbers line up or change: clocks, counts, money.
- **Small labels** (eyebrows, tile labels) are 12.5–13px in muted grey. Don't use uppercase tracking.

### 3. Layout: one idea per section, whitespace as the separator

- **One idea per section.** Each section has one heading, an optional short line of explanation, and then the real content: figures, a list or a chart. Lead with the feature's real output or next action.
- **Separate with space and tone.** Sections are divided by space and by the change from canvas to pane, not by rules, dots or heavy dividers.
- **One pane per section.** Never nest panes. Inside a pane, group with spacing, a hairline or a well.
- **Same layout in every state.** Loading, empty, error and success states keep the layout. Skeletons match the real layout ([ShellSkeleton in Shell.tsx](../../../src/screens/dashboard/Shell.tsx), [Skeleton.tsx](../../../src/components/Skeleton.tsx)).
- **Phone spacing.** In the app, space pages with `--gutter`, `--page-start`, `--page-end` and `--space-section`. These scale with screen width and include the safe areas. Give every control a 44px hit area (`--hit`).

### 4. Shape: round controls, near-square containers

- **Controls are full pills** (999px): buttons, tabs, segmented controls, chips, filters and status tags.
- **Containers are near-square.**
  - Dashboard panes and tiles: 12px (`--cb-radius`).
  - Small details: 8px (`--cb-radius-sm`) or 5px (`--cb-radius-xs`).
  - App panes: 16px.
- **Depth comes from tone and hairlines.** Panes have a 1px inset rim and no shadow. Only things that float cast a shadow: the dock, sheets, dialogs, menus, tooltips and the tour card. Use `--cb-shadow-pop`, a faint wide blur plus a tight contact shadow and a hairline.
- **No blur.** No glass, no backdrop blur, and no animated or fixed backgrounds.

### 5. Buttons and actions: one obvious thing to do

- **One primary per view.** It is a solid near-black pill with off-white text: `cb-btn cb-btn-ink` in the dashboard, `.btn` / `--primary` in the app. Never put two on one view.
- **Secondary actions are text links with an arrow.** Use `cb-link` with a lucide `ArrowRight`, for example "Open attendance →". Don't use outlined or grey buttons. A plain `cb-btn` (off-white pill with a hairline) is for tools inside a pane, such as a date picker or Export, when a link would not fit.
- **Quiet navigation.** Navigation is muted grey text. The current item gets the 7% ink pill, with no underline and no box.
- **Destructive actions** use red text with a label, and are confirmed in a dialog.

### 6. Motion: short, soft, and it never performs

Motion confirms that something happened.

- **One curve: expo-out** `cubic-bezier(.16, 1, .3, 1)`.
  - In dashboard code it is `EXPO` from [corbel.tsx](../../../src/screens/dashboard/corbel.tsx) and `--cb-ease` in CSS.
  - In the app it is `EASE` from [motion/tokens.ts](../../../src/motion/tokens.ts).
- **Short durations.**
  - Dashboard: `DUR.fast` 0.16s (hover and menus), `DUR.base` 0.26s (arrivals), `DUR.draw` 0.6s (charts drawing).
  - App: `DUR.base` 0.3s.
  - Longer moments come from staggering, never from a slow tween. Use `step(i)` (0.03s apart, capped at 6) in the dashboard.
- **Opacity and transform only.** No blur, filter, width, height or colour tweens on large areas. Entrances are a fade with at most an 8px rise or a 0.97 scale.
- **Headings fade.** Text doesn't slide or rise: use `RiseTitle` in the dashboard, and `PageHeader` / `FlashText` in the app.
- **Page changes crossfade** under a still header and dock, using React's `<ViewTransition key={pathname} enter="dash-in" exit="dash-out" default="none">` in [Shell.tsx](../../../src/screens/dashboard/Shell.tsx). The CSS is at the end of [corbel.css](../../../src/screens/dashboard/corbel.css): the old page leaves in 120ms and the new one arrives in 260ms with a 6px rise.
- **Native scrolling.** No scroll hijacking and no scroll-driven animation.
- **Reduced motion is respected everywhere.** The shared pieces already handle it; any new keyframes need a `prefers-reduced-motion` rule.
- **Budget phones** (`data-perf="lite"`) get the same motion with shorter staggers.
- **Imports.**
  - Import motion components as `import * as m from 'motion/react-m'`, never `motion` or `m` from `motion/react`, which pulls the whole feature set into startup JavaScript.
  - Reveals in `src/motion` use the Web Animations API. Don't add an animation library.

### 7. Voice: plain, short, declarative

- **Plain sentences.** Use short sentences, concrete verbs and sentence case, with no exclamation marks or hype words.
  - "Nothing open. New tasks from your admin will show here."
  - "Sign in again after updating."
- **Labels name the thing or the outcome:** "Open attendance", "Salaries & targets", "Take the tour".
- **Errors** say what happened and what to do next, in one line, with a "Try again" link.
- **Tour steps** are one or two sentences.

### 8. Imagery: the product is the picture

- No decorative illustrations, gradients, meshes or stock photos.
- The visual interest is the real data: figures, charts, attendance photos and the live clock.
- Icons are lucide line icons at the text's size, in ink or muted grey.

## Tokens

The app and the dashboard have separate stylesheets: styles.css for the app and [dashboard.css](../../../src/screens/dashboard/dashboard.css) (which imports corbel.css) for `/dashboard`. A page loads only its own, so an app change never reaches the dashboard, and a class both use must be edited in both files.

The two surfaces use the same palette values under two prefixes. In the app, the warm layer at the end of [styles.css](../../../src/styles.css) sets them on `:root`. In the dashboard, [corbel.css](../../../src/screens/dashboard/corbel.css) sets them on `.cb`.

| Role | App (`:root`) | Dashboard (`.cb`) | Value |
| --- | --- | --- | --- |
| Canvas | `--bg` | `--cb-bg` | `#F4F3EF` |
| Pane, tile, input, dock | `--pane`, `--surface-raised`, `--white` | `--cb-glass`, `--cb-surface` | `#FCFCFB` |
| Quiet surface | `--surface` | `--cb-glass-3`, `--cb-surface-2` | `#F2F1ED` |
| Text, primary action | `--text`, `--primary` | `--cb-text`, `--cb-pill` | `#111110` |
| Secondary text | `--muted` | `--cb-muted` | `#5E5E5E` |
| Faint text | `--faint` | `--cb-faint` | `#6B6B68` |
| Selected, soft fill | `--soft` | `--cb-soft` | ink at 7% |
| Hairline | `--line` / `--line-strong` | `--cb-line` / `--cb-line-2` | ink at 9% / 18% |
| Good / bad | `--ok` / `--bad` | `--cb-up` / `--cb-down` | `#22735C` / `#B1412A` |
| Float shadow | (sheets, dock) | `--cb-shadow-pop` | wide faint blur, contact shadow, hairline |
| Chart series | | `--cb-c1` … `--cb-c5` | ink, then greys |
| Heat scale | | `--cb-heat-0` … `--cb-heat-4` | pale grey to ink |

The old `--brand-blue*`, `--accent` and `--primary` names are re-pointed to ink in both places, so older shared classes follow automatically. Don't introduce a new colour token. Use an existing one, or ink at an opacity.

## Where things live

- **Dashboard building blocks** ([corbel.tsx](../../../src/screens/dashboard/corbel.tsx)):
  - Motion: `EXPO`, `DUR`, `step`.
  - Layout and headings: `Land` (a pane arriving in reading order), `PaneHeader`, `RiseTitle`.
  - Controls: `PillTabs`. `Segmented` is internal to corbel.tsx; export it if a new page needs it.
  - Figures: `KpiTile`, `Odometer`, `Delta`. `Count` is internal and used by `KpiTile`.
  - Charts: `Gauge`, `MonthBars`, `Heatmap`, `Donut`, `MiniBars`, `Spark`, `MiniRing`, `Equaliser`.
  - People: `Avatar`.
- **Dashboard classes** ([corbel.css](../../../src/screens/dashboard/corbel.css)):
  - Panes and text: `cb-pane`, `cb-well`, `cb-muted`, `cb-faint`.
  - Actions: `cb-btn`, `cb-btn-ink`, `cb-link`.
  - Floating pieces: `cb-tip`, `cb-dock-btn`.
- **App pieces:**
  - Headings and reveals: `PageHeader`, `FlashText` (in `src/motion`).
  - Content and dialogs: `Dialog`, `TaskCards`, `Skeleton`.
  - Shared classes in styles.css: `.btn`, `.pill`, `.stat-strip`, `.empty-card`, `.section-heading`.
- **Page shell:** [Shell.tsx](../../../src/screens/dashboard/Shell.tsx) holds the dock, the view transition and the `Canvas` wrapper. The `.cb` wrapper is what turns a page into the dashboard look.

## Recipes

### A new dashboard page

1. Render it inside the dashboard shell. Any early return (loading, error, staff-only, a sign-in prompt) must still be wrapped in `.cb`, as `Canvas` does in Shell.tsx. Otherwise it falls back to the app's look.
2. Start with a `RiseTitle` and an optional one-line muted subtitle. Put the one primary action, if there is one, top right as `cb-btn cb-btn-ink`. Other actions are `cb-link`s.
3. Give each section one `Land i={n}` containing a `cb-pane` with a `PaneHeader`. Number `i` in reading order so the stagger follows the eye.
4. Show figures with `KpiTile` (or `Odometer`), with a `Delta` for change. Show trends with the chart components, which already draw in ink on grey with the right timings.
5. Use Tailwind utilities for layout. Use tokens through `var(--cb-…)`, for example `bg-[var(--cb-soft)]`, never a raw hex.
6. Add a matching skeleton, plus empty and error states in the same layout.
7. If the page is a main destination, add a `data-tour` step and keep the tour text to one sentence.

### A new app screen (employee, owner or Android)

1. Start with `PageHeader`, then cards: `Tile` for a figure with a name, `.card` for a form or a longer section, `.list` for rows. They already sit on the right surface.
2. Let content set the height. No `min-height` on a card, no truncated names; use `size="slim"` for a card with nothing to report.
3. One `.btn.primary` per card at most; everything else is a plain `.btn` or `.link`. Use `SlideToConfirm` only for clocking in and out.
4. Filters are `PillSwitch`. Anything that opens or changes size glides: `SmoothHeight`, or a `.person-tile` for a card that opens.
5. Check it at 320px and 360px wide, at 150% text size, with reduced motion and with the keyboard open (the dock hides).

### Dialogs, forms and side panels

- Dialogs and sheets float: near-square corners and `--cb-shadow-pop`. Their content is plain panes and fields, with one ink primary and a "Cancel" text button.
- Fields have an ink border and a soft ring on focus. Other elements get the 2px ink outline 3px out (`.cb :focus-visible:not(input, select, textarea)`). Never give a field both.

## Pitfalls we have already hit

- **Unlayered CSS beats `@layer`.** dashboard.css rules are unlayered, so a `.cb` override inside `@layer components` silently loses. Overrides of shared classes go in dashboard.css, or the unlayered block after the layer in corbel.css. If a filter stays blue or a focus ring stays at 2px, this is why.
- **Double focus rings on inputs.** Fields keep their own focus style, so the global outline excludes them.
- **A chart arc at zero.** A round-capped SVG arc at 0 draws a dot. Hide it with opacity when the value is 0, as `Gauge` does with `arcOn`.
- **Animations look frozen in a hidden tab.** A hidden browser pane throttles `requestAnimationFrame`, so motion values sit at their start. Show the pane before judging an animation; it isn't a code bug.
- **Forgetting the wrapper.** A screen rendered outside `.cb` (an early return, a portal) shows blue buttons and app radii. Wrap it or portal into a `.cb` element.

## Don't

- Add a colour, gradient, mesh, glass or blur effect, or a coloured tile.
- Use bold or semibold weights, or uppercase letter-spaced labels.
- Put two near-black buttons in one view, or use an outlined button for a secondary action.
- Nest panes or give a resting pane a shadow.
- Tween anything but opacity and transform, add a smooth-scroll or animation library, or slow an entrance past about 0.3s.
- Write with exclamation marks, hype words or title case.
- Use reason.bot's own font, mascot, wordmark or imagery.

## Before you call it done

- [ ] One primary action at most. Secondary actions are arrow links.
- [ ] Only neutral tokens, plus green, red or the wordmark blue where they carry meaning, each with a text label.
- [ ] Weights at 420 or 500. Big text is tightly tracked and fluid.
- [ ] Panes have 12px (dashboard) or 16px (app) corners and a hairline. Shadows only on floating things.
- [ ] Motion uses `EXPO`/`EASE` with `DUR` and a capped stagger, opacity and transform only, and works with reduced motion.
- [ ] Loading, empty, error and success states keep the layout.
- [ ] Keyboard focus is visible, text contrast holds, and hit areas are at least 40–44px.
- [ ] Checked at phone and desktop widths, including the Android app's size.
- [ ] `npm run typecheck` and `npm run build` pass.
