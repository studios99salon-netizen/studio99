# Studio99 reference board

Reviewed 6 November 2026. Method: Appllama app design skill v1.3.0 and usage skill v1.1.0, repository commit `dd5caaec3d5d50ad7fc0324da238119c6b7c3707`. Read README, both skills, and all eight reference guides before implementation.

## Access and evidence

This is **public-reference research**, not Appllama MCP research. No Appllama library tools were connected. The user selected public references and a compact native utility direction. The project is Next.js/Capacitor, so native-only Expo/Reanimated examples are adapted to web semantics, CSS, the existing Motion library, and Android verification. No stack migration.

Baseline mobile captures: `../../design-evidence/before/`. Home, attendance, requests, tasks, profile, history, admin attendance, people, and locations were opened before implementation. Login was inspected before local test-account sign-in; its screenshot appears in the task record. The preview profile incorrectly opened login; preview history duplicated attendance.

## Inspected public references

| Source | Inspected material | Adopt | Reject |
| --- | --- | --- | --- |
| [Clockify iOS](https://clockify.me/iphone-time-tracking) | Official `ios-time-tracker-light.png`: Time Tracker and Reports screens | Large clear title; date-grouped work rows; one main content column | Multicolor charts and project indicators: our API has no duration analytics |
| [Homebase mobile clock](https://www.joinhomebase.com/time-clock/mobile-time-clock) | Official geofence clock-in confirmation image and product workflow | Readiness/error adjacent to the action; compact facts; disabled action explained | Map, scheduled shift, clock-out, payroll claims unsupported by Studio99 |
| [Connecteam admin guide](https://help.connecteam.com/en/articles/6498736-the-mobile-admin-s-tab) | Admin root; activity GIF; time-clock team list GIF; update composer; events; recognition history | Labeled peer tabs; timestamped rows; person/status alignment; short management groups | Decorative charts, social features, emoji chrome, multiple accent families |
| [Connecteam employee clock](https://help.connecteam.com/en/articles/5826070-time-clock-for-users) | Documented clock → confirmation → timesheet workflow | Distinguish current state, action, recorded outcome, and history | Treating a screenshot as proof of navigation or motion |

Eight actual reference views were visually inspected, including two GIF snapshots; the employee workflow was read. This is a focused public sample, **not** the skill's 60-screen library board, a ten-reference-per-screen audit, or a complete competitor motion study. Public references do not grant rights to reuse their artwork. No reference artwork is shipped.

## Baseline diagnosis — three findings per surface

| Surface | Findings |
| --- | --- |
| Home | Placeholder clock-out consumes primary space; large stacked gaps hide tasks; tiny supporting text |
| Attendance | Four unsupported/empty metrics; large action-to-log separation; preview differs from production |
| History | Repeated introductory title displaces records; unsupported columns; preview renders the wrong screen |
| Requests | “Request requests” copy; giant empty summary; filter purpose not explained |
| Tasks | Repeated oversized card interiors; small metadata; overlay does not contain background scroll |
| Profile | Excessive centered whitespace; preview routes to login; long account data needs wrapping |
| Login | Brand/title separated by oversized gap; error not announced; submission needs synchronous duplicate guard |
| Admin attendance | Unlabeled date; narrow date/export row behavior; photo overlay lacks dialog keyboard handling |
| People | Form dominates list; action links crowd mobile rows; no loading/empty/retry state |
| Locations | Timezone initially displays an unrelated value; no pending guards; errors/retry distant from relevant section |
| Shared shell | Repeated global overrides; hardcoded light colors; whole-page translation on every tab |

## Locked implementation rules

- Primary screen order: date/profile → title → attendance action → request summary → tasks. No secondary metrics before clock-in.
- 4px spacing rhythm. Radius scale: inputs/actions 8px, cards 12px, dialogs 16px; avatars/status dots circular.
- Platform system font. Titles 1.75rem, sections 1.25rem, body 1rem, metadata .8125rem; tabular time numerals. Native date/month/select controls.
- One green accent and neutral family; semantic status colors. Complete system light/dark tokens, no gradient decoration.
- Five persistent labeled tabs. Desktop compact rail and bounded employee content; wider management content. No slide between tabs.
- Clock-in is a full-attention dialog. Back closes ephemeral UI before leaving. Submission is authoritative only after server success; never optimistically invent attendance.
- Requests/tasks remain sample data. Check-in-only API means no invented clock-out, break, or work-hour totals.
- Focus, 44px targets, dialog scroll containment, 200% type, reduced motion, and safe areas are acceptance criteria.

## Verification ledger

Implementation and final test evidence are recorded in `../../design-review.md`; unavailable native/performance checks must remain explicitly unverified.
