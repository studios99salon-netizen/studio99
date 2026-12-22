# Studio99 design system

## Current direction (November 2026): editorial register

The root README defines the [design principles](../README.md#design-principles) for new features. The app's tokens live in [its stylesheet](../src/styles.css); the dashboard has [its own](../src/screens/dashboard/dashboard.css).

The attendance clock uses three blue states. Clock-in `01 (CI)` uses deep blue with white text, at work `02 (AW)` uses sky blue with navy text, and day complete `03 (DC)` uses a navy-to-night gradient. Home groups request counts and open tasks under labeled hairlines. The white dock and active deep-blue pill carry across both themes.

Light, dark, and system themes are available in **Profile → Appearance**. Home also offers a light/dark switch. The app saves the preference in `localStorage` and applies it before first paint.

---

## Previous review (Unslop pass)

Applied [Unslop by Damir Sokolovsky](https://github.com/heydamir/unslop), licensed under CC BY 4.0.

## Direction

- Product: attendance and daily work for the Studio99 team
- Character: calm, practical, precise
- World: a studio's daily work register
- Moments: the clock-in action and readable task information
- Signature: aligned, consistently formatted time figures

## Audit and changes

1. **Spacing:** replaced cramped task cards and uneven gaps with a 4px spacing scale, consistent panel padding, and clear section breaks.
2. **Color:** kept the green brand accent, darkened it for readable white button text, and replaced gradients, glass, and colored shadows with neutral surfaces and quiet borders.
3. **Icons:** retained the existing line icon set, standardized its stroke and default size, and added visible navigation labels.
4. **Copy:** used specific screen titles, sentence case, and direct attendance instructions. Marked request and task fixtures as sample data.
5. **Type:** retained system fonts, increased task metadata sizes, removed negative tracking from small text, and aligned numeric figures. Time labels use colons consistently.
6. **Layout:** replaced the phone-width desktop shell with a 240px sidebar and fluid workspace. Mobile keeps bottom navigation and stacks task cards in reading order.
7. **Details:** used 8px controls and 12px cards, subtle hover states, visible keyboard focus, and accessible request selection states.
8. **Visuals:** the attendance action, time figures, task content, and existing portraits supply the visual interest. No generated imagery was needed.
9. **Motion:** replaced the bouncing navigation spring with a short eased transition and removed loading shimmer and decorative scanning motion. Reduced-motion support remains.

The shared styles also cover attendance, history, profile, login, admin lists, forms, dialogs, and loading states. Attendance validation, authentication, API requests, and storage remain in the existing implementation.

## Preview

`/preview/` shows sample content without signing in. `/preview/attendance/`, `/preview/requests/`, and `/preview/tasks/` use the same styles as the authenticated app. Request and task data are still fixtures; clock-out and work-hour fields remain unavailable in the current API.
