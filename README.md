# Studio99

Next.js App Router, React, Tailwind CSS, and Motion (Framer Motion), with the reference mobile UI. Turbopack runs development and production builds. Tailwind uses its standalone CLI, including a watcher during development. Next prerenders individual routes into `out/`; the existing Cloudflare Worker serves those pages alongside the authenticated Hono API. This uses build-time rendering rather than a per-request Next.js server, so the same frontend can also ship inside the Android app.

Next links prefetch routes in production. The app shell and dock stay mounted between screens, with short transitions and a sliding selection indicator. SWR reuses attendance responses between screens, refreshes stale data, and isolates the cache per signed-in account. Animations respect reduced-motion preferences. MediaPipe loads only when check-in needs it, and its runtime/model are cached by the service worker. API responses and selfies are never stored in the service-worker cache.

## Design principles

The app and the dashboard have two different looks, on purpose. This part is the app: every employee and owner screen, sign-in, dialogs, loading states and Android. The dashboard's rules follow it. The app is light only.

1. **Reading comes first.** Near-black text on solid white cards, on a light grey canvas. No text sits on a black block. Lead each screen with its real figure or next action: the clock on Attendance, who is at work for the owner.
2. **Black is small.** It means "act here" (the main button, the slide knob) or "you are here" (the dock's disc). Blue (`--blue`, from the app icon) is the third colour: the one card a screen is about, picked filters and options, people at work and progress, always with white text on it (the `On blue` block in styles.css turns the tokens white). First use (the sign-up questions, the tour, the terms and choices) is a whole screen of it filled by the words, with no pictures (`.blue-page`, [blue-screen.ts](src/blue-screen.ts)); its steps slide with [move.ts](src/move.ts). Strong red marks only what is new, late or wrong, next to words.
3. **One typeface.** Bricolage Grotesque, served by the app itself from [src/fonts](src/fonts). Its `@font-face` overrides centre text in its line; keep them if the font ever changes, with values for the new one. Hierarchy comes from very large tabular figures against small grey labels. Use 400, 500 and 600.
4. **Cards fit their content.** Never give a card a fixed or minimum height to make a grid line up. A card with nothing to report is a slim row; a long name wraps, and the figure moves under it when there is no room beside it. Use [Tile.tsx](src/components/ui/Tile.tsx).
5. **Motion follows the hand.** Springs for what is dragged or pressed, a short rise for what arrives, rolling digits for what counts. A card that opens or changes size glides ([SmoothHeight.tsx](src/components/ui/SmoothHeight.tsx)). Always respect reduced motion.
6. **Circles and pills.** Icon buttons and the dock are white circles, buttons and filters are pills. Main controls are `--control` tall and nothing is smaller than `--hit` (44px).
7. **One vertical rhythm.** `--gap-card` (8px) between cards of a group, `--gap-block` (12px) between controls and what they filter, `--gap-head` (20px) under a title, `--gap-section` (28px) between sections. Content sits centred in its card: the space above the first line matches the space under the last.
8. **Adapt to the phone.** Space pages with `--page-start`/`--page-end`, which include the safe areas. Size type in rem so it follows the phone's text-size setting. Budget phones (`data-perf="lite"`, set in [device-profile.ts](src/adaptive/device-profile.ts)) skip the heavier motion. The dock hides while the keyboard is open.
9. **Nothing jumps.** Placeholders have the size of what replaces them (`.ghost`), and what sits under a list waits for it. The Android app opens on one blue sheet ([OpeningScreen.java](android/app/src/main/java/com/studio99/attendance/OpeningScreen.java), [Opening.tsx](src/components/Opening.tsx)) that shrinks into the first screen's main card once its data is in.

| Token | Color | Role |
| --- | --- | --- |
| `--bg` | `#EBEBEB` | Canvas, status bar and Android system bars |
| `--paper` | `#FFFFFF` | Cards, the dock |
| `--fill` | white, or `#F0F0F0` inside a card | The surface of a control |
| `--track` | `#DADADA` | Behind a segmented control or a progress bar |
| `--ink` / `--muted` | `#0A0A0A` / `#4D4D4D` | Text and the main action / secondary text |
| `--blue` | `#234FEC` | The main card, picked options and progress; everything on it is white |
| `--mark` / `--bad` | `#E5484D` / `#B3261E` | New or late / errors and destructive actions |

The building blocks are in [src/components/ui](src/components/ui): `Tile`, `SlideToConfirm`, `PillSwitch`, `CodeInput`, `Figure`, `AvatarStack` and `SmoothHeight`, with [ClockFace.tsx](src/components/ClockFace.tsx) and [Dock.tsx](src/components/Dock.tsx) beside them.

**Credits.** The slide-to-confirm button and the boxed code input are adapted from [OpenSourceUI](https://opensourceui.in). The motion is inspired by examples collected in [open-ui](https://github.com/21ar/open-ui); no code or artwork was copied from it. Bricolage Grotesque is by Mathieu Triay, under the [SIL Open Font License](src/fonts/BricolageGrotesque-OFL.txt).

The phone app and the dashboard have separate stylesheets, and each page loads only its own: [styles.css](src/styles.css) for the app (including `/admin` and sign-in) and [dashboard.css](src/screens/dashboard/dashboard.css) for `/dashboard`. They share data (attendance, salaries), not styling, so changing one never changes the other. Screens both use, such as Branches, keep shared markup and class names; style them in each file. Moving between the two is a full page load (`goTo` in [landing.ts](src/landing.ts)).

**The dashboard's signed-in pages** follow Dingg's own layout and look (December 2026): the `.dg-` rules in [corbel.css](src/screens/dashboard/corbel.css) win over the notes below. A rounder glass restyle was tried and rejected by the owner.

**The dashboard** (`/dashboard`) uses warm neutrals in a dense desktop layout, on every screen: sign-in, loading, onboarding, each page, its dialogs and side panels, and the tour. It uses the Corbel layout in [corbel.css](src/screens/dashboard/corbel.css) and [corbel.tsx](src/screens/dashboard/corbel.tsx), built with Tailwind utilities. Build new dashboard views from those pieces:

- Warm neutrals and near-black: off-white panes (`#FCFCFB`), figure tiles included, on a warm grey canvas (`#F4F3EF`), `#111110` ink and `#5E5E5E` secondary text. The one primary action of a view is a near-black pill (one `cb-btn-ink`). Charts are black against grey: the figure that matters is ink, the rest mid-grey on a pale track. Green and red are the only colours, for good and bad news. The Studio 99 wordmark keeps its blue.
- Selected states, such as the current tab, a pressed segment or an active filter, use ink at 7% (`--cb-soft`). Keyboard focus is a 2px ink outline, 3px out.
- Weights stay regular (420). Hierarchy comes from size, tight tracking on large titles and figures, and grey value. Use `font-medium` at most. Titles and figures scale with the window through `clamp()`.
- Controls are full pills. Panes and tiles use 12px corners (`--cb-radius`), small details 8px or 5px. Depth comes from tone and hairlines. Only floating things cast a shadow (`--cb-shadow-pop`: a faint wide blur plus a tight contact shadow).
- Secondary actions are text links with an arrow (`cb-link`), not outlined buttons.

Keep it quiet so it stays fast: no blur or animated backgrounds, one expo-out curve (`EXPO`, `--cb-ease`) with the `DUR` timings (0.16 s for hover, 0.26 s for arrivals, 0.6 s for charts drawing), small capped staggers (`step`), and native scrolling. The `.cb` wrapper re-points the app's shared tokens (`--primary`, `--accent`, the brand blues, radii, shadows), so shared classes such as `.btn`, `.pill`, inputs and `.dialog` follow without changes. Pages crossfade under a still header and dock through React's `<ViewTransition>` in [Shell.tsx](src/screens/dashboard/Shell.tsx).

**The guided tour** ([Tour.tsx](src/components/Tour.tsx)) runs once for each person after onboarding: in the app on Home, and in the dashboard on Overview. Point a step at an element with `data-tour="…"`, keep each step to one sentence or two, and keep the tours short. People replay it from **Profile → Help → Take the tour** or the dock's question mark. When a feature moves, update its step.

The full guide to the dashboard for agents and new contributors, with tokens, building blocks, recipes and known pitfalls, is the [quiet-design skill](.claude/skills/quiet-design/SKILL.md), adapted from reason.bot's design principles.

Before merging a feature, review it at phone and desktop widths. Check text and control contrast, keyboard focus, reduced motion, and the loading, empty, error, and success states that apply.

## Local development

```bash
npm install
npm run seed:dev      # local DB, test accounts, and a test location
npm run dev           # Next on http://127.0.0.1:5173; Worker API on port 8787
npm run typecheck
npm test              # API tests in the Workers runtime
npm run build         # Next/Turbopack production export plus Worker typecheck
npm run preview       # serve the production export and API through Wrangler
```

Stop the development server before running `npm run preview`, since both use port 5173. `npm run dev:web` starts only Next if the Worker is already running on port 8787; use `npm run styles` after CSS edits in that mode. The Next development server proxies `/api/*` to the local Worker; production uses same-origin API calls. The server-side API remains the authority for authentication, role checks, and attendance validation.

## Employee workflow

1. In the app, the owner opens **Profile → Manage team → Codes → New code**, chooses the branch and gives the five-digit code to one employee. The employee types it on the sign-in page, fills in their profile once and stays signed in while they keep using the app. A code works once, for one person on one phone; after that it is refused for everyone, and a new phone or a sign-out needs a new code (**Replace code**). **Codes** shows who used each code, their last 14 days of attendance and the devices they are signed in on. **Replace code** stops the old code and signs that person out everywhere. Employees never need a username or password; anyone who already has a password keeps using it, under **Owner sign in**, until the owner makes them a code. See [worker/codes.ts](worker/codes.ts).
2. In **People → Set up face**, an admin verifies each employee’s identity in person and supplies a front-facing JPEG reference. Employees then use **Attendance** to clock in and out at an approved work location. Both actions ask for a blink, eye movement, head turn, and head tilt in a randomized order. The server checks the movement, matches the employee’s face, and screens for presentation attacks. The Worker saves the final verified selfie privately in R2 and records the shift in MongoDB.
3. In **People**, an admin opens an employee’s **Pay & targets**, chooses a month, and enters the base salary plus up to ten targets, such as client appointments and product sales. Each target has its own quantity, completed count, and bonus in INR, and its full bonus is added to the base salary once that target is met. Up to ten **deductions** (a salary advance, unpaid leave, a fine) come off the gross to give the take-home pay; the dialog shows the daily rate and fills in 1–3 days of unpaid leave. A month with nothing saved starts from the latest earlier month’s salary and targets, with progress at zero, and **Dashboard → Employees → Copy last month’s pay and targets** does that for every employee at once. Once the salary is handed over, **Mark paid** records the date and how (bank transfer, UPI, cash or cheque); freeze the month in History & control to stop later edits. **Payroll CSV** downloads the month: salary, bonus, deductions, net pay, days present and paid status per person. Employees see their own monthly salary, earned bonuses, deductions, take-home, paid status and progress on each target in **Profile**.
4. In **Profile → My goals**, employees set personal goals, either counted toward a number or simply marked done, with an optional due date. They update progress with the + and − buttons, and a counted goal is done when it reaches its number. Admins can read each employee’s goals from **People → Goals**, and branch managers can read them through the API for their branches.

5. In **Dashboard → Employees → Import file**, the owner updates the team from a staff file (Excel .xlsx or CSV): a column headed **Name**, and any of **Salary** (a **New salary** column wins over **Old salary**), **Role** (or **Profile**), **Phone**, **Gender**, **Age**, **Date of birth**, **Joining date** and **Branch**. Each row is matched to a person by email, username, name or phone; a near match (“Asha Varma”) is asked about, never guessed. Only what differs is shown, old value beside new, to tick. **Check these** lists what looks wrong, with a box to correct it: amounts, phones, dates and branches that can't be read, a salary that doubles or halves, someone listed twice, a month already marked paid. Suspicious changes start unticked, and empty cells change nothing. Salaries go to the month chosen; targets, deductions and the paid mark stay. People not on the team go on to **Add several**, with their details filled in. The file is read in the browser and only the ticked changes are sent; each is in the activity log and can be undone in History & control ([src/staff-import.ts](src/staff-import.ts)). In **Add several**, the owner enters a list of names to create up to 25 staff logins at once. Each person gets a sign-in address on the studio's domain (`asha.verma@salon99.studio`, editable before creating) and a starting password. The list of addresses and passwords is shown once, to copy and hand over in person; afterwards a password can only be reset. Cloudflare Email Routing forwards mail sent to each address to the owner's inbox (`EMAIL_FORWARD_TO`); Cloudflare keeps no mailbox or password for the address. 
6. In **Dashboard → Employees**, **Profile** opens one employee's full record for a month: their details, branch and access, consent and face scan, salary, bonus, deductions and each target, every attendance day, their goals, requests, tasks and signed-in devices. **Edit details** keeps the HR record: name, gender, age, role, phone, joining date (with time at the salon), home address, emergency contact and private notes. Age comes from the date of birth, or, when the birthday isn't known, from an age the owner types (kept as a birth year, so it stays current). The role is picked from a searchable list of salon roles by department (hair, beauty and skin, makeup and bridal, nails, spa, clinic, front desk and management, support); a role that isn't listed can be typed and added, and from then on it is offered for everyone under **Added by you**. Role, gender, age, phone and joining date can also be filled in when the login is made. Owner only.

7. In **Manage team → Messages** (or the dashboard dock, or **Message** on an employee's dashboard profile), an admin writes a note of up to 500 characters and sends it to everyone or to the people they choose. Each recipient sees it on Home with a count on the bell and a dot on the Home tab until they tap **Got it** or open **Messages**. The sender sees how many people have read it and can remove it. Branch managers can message the people in their branches. Messages show inside the app only; nothing is sent by email, SMS or phone notification.

8. In **Dashboard → Invoices**, the owner bills a customer's visit. (Saving a new bill is switched off until OTP messages to customers work: `BILLING_LIVE` in [src/invoices.ts](src/invoices.ts). Until then **Save invoice** says billing isn't live.) **New invoice** takes the customer's name and mobile number (a returning customer's name fills in from their last visit), the date and the branch. Each service is found on the price list by typing (“facial”, “hair cut female”) and gets **who did it**. Below the services, the bill can also take **products sold** (with who sold them), **products used** on the customer (rate 0 records them without charging), **packages or memberships** and **other charges**; each prints in its own section of the invoice. Each line can take a discount in rupees or as a percentage (`50` or `10%`), and so can the whole bill; discounts come off before GST. Payment is taken the way Dingg takes it: tap **Cash**, **Card**, **UPI**, **Online** or **Other** to add a payment for what is still owed, split a bill across several, or save with nothing paid; whatever is left stays **due** and is collected later with **Take payment** on the invoice. **Save invoice** numbers it within India's financial year (`S99/26-27/0001`) and opens it to **Print or save PDF** or **Send on WhatsApp** (a message ready to send from the owner's own WhatsApp, nothing is sent automatically). A wrong invoice is **cancelled** with a reason: it stays on record, marked cancelled, and leaves the totals. **Clients** finds anyone by name, mobile or code; opening one shows their past record: every visit with what was done and by whom, what they paid and what they still owe (**See past record** opens it while billing). The Invoices page shows sales, invoice count, average bill, money **collected** and still **due** (with a total per payment method and a **Due only** filter) and **Sales by employee** (services done plus things they sold) for today, yesterday, this month or any dates, and **Export CSV** gives one row per line, with its type, its discount and the bill's paid, due and status. **Price list** starts from the salon's service sheet (217 services, [src/salon-services.ts](src/salon-services.ts)); importing a newer sheet (Excel or CSV with “Service Name” and “Service Price” columns) replaces it. **Invoice details** sets the salon name, address, phone, GSTIN and GST, as in Dingg: a rate for services and one for products, each either added to the price or already in it (both 0 by default; the salon's Dingg uses 5% added on services and 18% included in product prices). Each rate prints as CGST and SGST halves that always add up to the tax charged. Invoices made before this change read as fully paid by their one payment method. Invoices are in the change journal, so History & control can show, undo or freeze them (a month at a time, too). **Import from Dingg** brings the salon's past bills and clients over from Dingg's exported reports (Invoice, Invoice Item wise and New Customers, as Excel or CSV): the owner picks the files, checks what was read and imports. Bills keep their Dingg numbers, their lines, GST, discounts, staff (matched to the team by name) and payments, so they count in the totals like any other; importing the same files again adds nothing twice. Clients go into a new `customers` collection, one per mobile number ([docs/dingg/import.md](docs/dingg/import.md), [worker/dingg.ts](worker/dingg.ts)). Owner only ([worker/invoices.ts](worker/invoices.ts)).

**Any date reads the same later.** **Attendance** opens any past day with the previous and next buttons or the date box. It lists only the people who were on the team that day: their login existed and they had joined (their joining date), and they hadn't yet left (access removed). Each day is judged by the work rules in force on it: when the owner changes the shift in **Branches → Attendance rules**, the new rules apply from today (or an earlier **Apply from** day, to fix a mistake), and earlier days keep their lateness, overtime and day type. **Branches → Days off and holidays** sets the salon’s weekly closed days and holidays; on those days nobody is counted absent, and anyone who comes in is still recorded. Each employee’s profile lists their month day by day (present, late, absent, on leave, from home, day off, before joining), with working, absent and leave day counts that also appear in the payroll CSV. Today with no clock-in yet reads **Not in yet**, not absent. **History & control** has a date box to see every action, sign-in and record change from one day.

**Attendance start.** Until the owner starts attendance in **Branches → Attendance start**, every day reads **Not started**: nobody is marked absent, and overtime and absent days don’t touch pay, so the team can try clocking in first. Days before the start day stay not started after it too. Tests start each case with attendance already running (`test/db.ts`).

**Day’s pay and overtime.** **Branches → Pay and overtime** sets how pay follows attendance ([src/pay-rules.ts](src/pay-rules.ts), applied by [worker/attendance-pay.ts](worker/attendance-pay.ts)):
- A day’s pay is the monthly salary ÷ 30 (the default), ÷ 26 for six-day weeks, or ÷ the days in the month. An hour’s pay is a day’s pay ÷ the **Full day** hours in Attendance rules (8 h by default).
- Overtime is time worked beyond the shift’s length (10:00–19:00 is 9 h), on days with at least the minimum (30 minutes by default). It pays 2× the hourly rate by default, as Karnataka’s Shops and Commercial Establishments Act sets; the owner can pick 1×–3×. Only finished shifts count.
- Example on ₹30,000: ₹1,000 a day, ₹125 an hour, ₹250 for each hour of overtime.
- **Take absent days off pay** (off by default) takes a day’s pay off for each absent working day.

Overtime adds to gross pay and absent days come off take-home on the employee’s pay card, the profile, **Mark paid** and the payroll CSV, which gains Day’s pay, Overtime (h), Overtime pay and Absent days off pay columns.

Admins use **Profile → Manage team** for attendance, requests, tasks, accounts, locations, timezone, and CSV export. Branch managers can review attendance, requests, and tasks for their assigned branches. When someone worked but couldn’t clock in (a dead phone, no GPS, a face check that wouldn’t pass), an admin or their branch manager chooses **Add attendance** next to their name in **Manage team → Attendance** and gives a reason. The day is marked **Added by manager** on every screen and in the CSV export, and the reason is kept in the activity log. People with approved leave or work-from-home for the day are listed under **On leave** instead of **Absent**.

For existing installations, apply the pending migrations before deploying the updated app. Migration `0008_manual_attendance.sql` only adds a column, so it is safe on a live database. Migration `0006_targets_goals.sql` moves each month’s single target into the new targets table and keeps the salary, so the previous app version can’t save pay once it has run. Deploy the app right after it. Attendance writes require the [face verifier setup](#face-verifier) and an enrolled reference. Existing attendance records and photos remain readable.

## History & control

Admins open **Dashboard → History & control** to see, check, undo and freeze anything stored in the app.

- **Activity** lists every action with who did it and the reason they gave: clock-ins and clock-outs, corrections, approvals, pay, access changes, settings, undo and freezes. Open an entry to see each record it changed, field by field, and undo the whole action.
- **Sign-ins** lists every sign-in, sign-out and failed attempt, with the email used, why a failure failed (no such account, wrong password, access removed) and the approximate city. The password that was typed is never recorded, and neither is the network address.
- **Record changes** is the change journal. Any write to people, branches, settings, attendance, requests, tasks, face references, invites, pay or goals saves the whole record before and after the change, who made it and the request ID, in the same database transaction as the write ([worker/journal.ts](worker/journal.ts), applied in [worker/mongo.ts](worker/mongo.ts)). A route can't skip this, and a change can't be saved without its copy. Open a change to undo it, see that record's full history, or freeze it.
- **Undo** puts a record back the way it was before a change and requires a reason. If the record changed again afterwards, the app says so, and the admin can undo the newer change first or overwrite it. An undo is itself a logged change, so it can be undone too. Passwords, face templates and invite codes are not copied into history (only a short fingerprint that shows they changed), so undo leaves them as they are now. Use **Reset password** or **Face scan** for those instead.
- **Freeze** locks a person (their account, attendance, pay, requests, tasks and goals, which also stops them clocking in), one month of attendance, pay or requests (for example once payroll is done), one record, or every record of one kind. While something is frozen, nobody can change it, admins included, and anyone who tries sees the reason (HTTP 423). Unfreezing is logged.

History is append-only: the API has no way to edit or delete it. Scripts that write to the database directly (`seed:dev`, `sandbox`, `create-admin`) bypass the journal. Selfie and face photos deleted from R2 (a replaced check-out photo, a face reset) are not brought back by undo; the record points to the old key again.

## Client demo

Use `demo@studio99.example` in the normal app and dashboard sign-in forms. The account opens a read-only workspace with fictional Indian staff, four branches, attendance, requests, tasks, pay and targets, goals, and activity history. Sign-in sessions expire after 24 hours. The demo uses the dedicated `studio99_client_demo` database. Attendance records and employee profiles are photo-free.

Run `npm run seed:demo` to build or refresh the dataset relative to today's date in India. The first run generates and prints a password. Later runs keep it unless you provide a new value through `DEMO_PASSWORD`, which also signs out existing demo sessions. Use the same Neon branch as the Worker that will serve the demo.

## Test code

A five-digit code that starts with 0 opens the live app on its own database, `studio99_code_test`, so anyone can try the employee app without touching real staff, attendance or reports ([worker/test-code.ts](worker/test-code.ts)). It works on any number of phones, from anywhere, and never runs out. Each use starts as a new employee, and Attendance says it is a test account. Everything recorded with it is deleted on the first of each month. The code is the `TEST_CODE` secret ([docs/cloud.md](docs/cloud.md)); never write it in this public repository.

## Employee sandbox

`npm run sandbox` starts an isolated app at [http://localhost:5299](http://localhost:5299). It keeps its records in the `studio99_sandbox` database schema and its R2 photos in `.wrangler/employee-sandbox`. Use the sandbox admin `owner@sandbox.test` or employee `employee@sandbox.test` with the password `studio99-sandbox-123`.

The sandbox starts with a 150 m work zone at a sample Bengaluru location, a 10:00–19:00 IST shift with 10 minutes of grace, and an employee target at 39 of 40 appointments. To test with a phone’s real GPS, set the sandbox work location to a known map pin. You can also change the shift for a particular scenario.

```bash
npm run sandbox -- --lat 12.9716 --lng 77.5946 --radius 150 --shift-start 10:00 --shift-end 19:00
adb reverse tcp:5299 tcp:5299
```

Keep the server running and open **Studio99 Test** on the USB-connected phone, or open `http://127.0.0.1:5299` in its browser. Set up the face verifier, enroll a sandbox account in **People**, then use **Attendance** to test both captures. Try again from outside the radius to exercise the location rejection. In **People → Pay & targets**, set completed appointments to 40 to verify the bonus appears in the employee’s profile. The sandbox preserves its records between restarts.

## Face verifier

The Worker issues one prompt at a time. A short-lived attempt belongs to one signed-in session and one attendance action. The server runs [MediaPipe Face Landmarker](https://github.com/google-ai-edge/mediapipe) on the camera frames, [OpenCV SFace](https://github.com/opencv/opencv_zoo/tree/main/models/face_recognition_sface) for 1:1 face matching, and [Silent-Face MiniFASNet](https://github.com/minivision-ai/Silent-Face-Anti-Spoofing) for passive presentation-attack detection. The final frame becomes the attendance selfie. The verifier discards the other frames and MongoDB stores only the reference embedding. Admins can replace or remove the reference in **People**.

Build the CPU verifier and run it behind an HTTPS endpoint reachable by the Worker. Give the verifier and Worker the same random `FACE_VERIFIER_SECRET` of at least 32 characters and set `FACE_VERIFIER_URL` on the Worker to the verifier origin. Limit request bodies to 3 MiB at the HTTPS ingress and keep request-body logging disabled.

```bash
docker build --platform linux/amd64 -t studio99-face-verifier verifier
docker run --rm --platform linux/amd64 -p 127.0.0.1:8099:8080 -e FACE_VERIFIER_SECRET studio99-face-verifier
```

For local development, put `FACE_VERIFIER_URL=http://127.0.0.1:8099` and the same secret in the ignored `.dev.vars` file. For an isolated device test, pass `--env-file` to `npm run sandbox --` and optionally set a separate `--port` and `--persist-to`. On the production Worker, set both values with `wrangler secret put` and apply migration `0005_face_verification.sql` before deployment.

The RGB checks reduce photo and replay risk. Virtual cameras and generated feeds can still supply matching pixels to a compromised client. Validate the thresholds on the intended studio phones and lighting before rollout. [NIST FATE presentation-attack evaluation](https://pages.nist.gov/frvt/html/frvt_pad.html).

### The phone's own check (`FACE_CHECK_MODE=basic`, what production runs)

Each person scans their face once: straight, both sides, a blink, straight again. From then on they look at the camera and blink once to clock in or out. The scan is never repeated unless an admin resets it.

- **A picture fails** because it cannot blink. The photo is taken as the eyes reopen, in one unbroken look, so nothing can be swapped in. The anti-spoofing and liveness models run too, but on their own they are weak: 80 of 106 pictures in Human's sample set passed both.
- **Someone else fails** because the Worker compares the face with the saved scan ([src/face-scan.ts](src/face-scan.ts)). Blurry or dark frames are refused, since they look alike whoever is in them.
- **A refused picture is one tap from another try**: the camera stays open with the reason and **Try again**. Someone passing behind for under a second only pauses the clock-in check; the one-time scan still stops at once.
- **Changing looks keep matching**: a clock-in that clearly matches the original scan is kept as an extra reference (the last four).
- **What it does not stop**: a good video of the person blinking, a modified app, or an identical twin. The Worker trusts the scores the phone sends. Workers Logs event `face_match` has the scores of each clock-in, without any photo or face data.

## Address and sign-in

**The owner signs in at `https://dashboard.salon99.studio/login/` (browser or Android app), under **Owner sign in**, with the username `owner` and their password.** Forgot it? From this folder on the Mac, run the command below, type a new password when asked (the typing is hidden), and sign in again:

```bash
npm run create-admin -- --username owner --remote
```

Studio99 has **one address, `dashboard.salon99.studio`, and one sign-in page, `/login/`**, for everyone. iPhones use the same pages at `iphone.salon99.studio` ([iPhone and Android](#iphone-and-android)). Employees and branch managers type their **five-digit code**. Admins choose **Owner sign in** and type a **username** or email and their password. An admin can give anyone a short username in **People & access → (person) → Username**. The dashboard shows people by username. **Add a person** asks for a username, and email is optional: without one, the account gets an address on the company domain made from the username (`kiran@salon99.studio`), which is forwarded like any other. **Add several** gives each person a username that matches their address. After signing in, each person lands where they work ([landing.ts](src/landing.ts)):

| Who | Where they sign in | Where they land |
| --- | --- | --- |
| Owner, in the Android app | Studio99 | Attendance opens directly, with team tools in Profile. |
| Staff, on an iPhone | `iphone.salon99.studio`, added to the Home Screen | The same employee screens as the Android app |
| Owner, in a browser | `dashboard.salon99.studio` | The dashboard (`/dashboard/`). Opening the home page takes them there too. |
| Staff, in a browser or the Android app | `dashboard.salon99.studio` or the app | The staff app: clock in and out, hours, tasks, requests |
| Branch managers, in a browser or the Android app | `dashboard.salon99.studio` or the app | The staff app, where they clock in, with its management screens (requests, tasks, messages, branches) |

- The old dashboard sign-in address, `/dashboard/login/`, forwards to `/login/`.
- **The dashboard is the owner's alone** (admin accounts). A branch manager or staff account that opens it is shown a link to the staff app.
- Android opens Home for every role. Confirm usual hours once, then save the first face scan and clock in together. Usual hours are personal guidance. Salon rules still determine lateness and pay.
- The Android app bundles the frontend and uses `https://dashboard.salon99.studio/api/` for data and updates.
- **`app.salon99.studio` is being retired.** It serves the same site so that phones still on an older app version keep working, and so they can download the update that moves them to the new address. Once every phone has updated (Team management → App control shows each device's version), remove the `app.salon99.studio` custom domain from the Worker in Cloudflare. Phones on 1.14 or older have no updater and need one manual install.
- `salon99.studio` shows the public landing page.

## Cloudflare deployment

Day to day, merging into `live` on GitHub deploys, and native Android releases run from GitHub Actions. See [docs/cloud.md](docs/cloud.md) for that and the secrets it needs. First-time setup of a new Cloudflare account:

```bash
npx wrangler login
npx wrangler r2 bucket create studio99-selfies
npx wrangler secret put DATABASE_URL     # the Neon main branch's pooled connection string
npm run create-admin -- --username owner --email you@company.com --name "Your Name" --remote
npm run deploy
```

Staff addresses on the studio's domain are forwarded by the zone's Email Routing catch-all rule to `EMAIL_FORWARD_TO`, a verified destination address (`EMAIL_CATCH_ALL` is `"true"` in `wrangler.jsonc`). To forward only real staff addresses instead, set `EMAIL_CATCH_ALL` to `"false"`, disable the catch-all rule, and give the Worker `CLOUDFLARE_EMAIL_TOKEN`, a Cloudflare API token with only **Email Routing Rules: Edit** on the zone; the app then adds one rule per address, up to Cloudflare's 200 rules per domain ([worker/mail.ts](worker/mail.ts)).

Data lives in Neon Postgres. For local development, put the `dev` branch's `DATABASE_URL` and `DATABASE_SCHEMA="studio99_dev"` in `.dev.vars` (gitignored), then run `npm run seed:dev`. See [docs/runbook.md](docs/runbook.md) for backups and for moving the live data over.

The Worker serves `out/` and handles `/api/*` before static assets. Keep generated Next routes and hashed `_next/static` assets together when deploying. Do not reuse the old Vite `dist/` directory. The replacement service worker removes legacy Workbox caches when it activates.

## iPhone and Android

On iPhone, open `https://iphone.salon99.studio` in Safari and follow the steps on screen to add Studio99 to the Home Screen, then open it from there and type the employee code. There is nothing to build or sign: it is the live website, so a deploy updates it.

- **One site, one more address.** `iphone.salon99.studio` is served by the same Worker, with the same pages, API and database. In a browser it only shows the install guide; from the Home Screen it is the app. It is a custom domain set on the Worker in Cloudflare, like the others. Do not list it under `routes` in `wrangler.jsonc`: a deploy would then replace the whole list and disconnect the addresses that are not in it.
- **Install before signing in.** iOS keeps the Home Screen app's storage apart from Safari's, and a code works once. An iPhone's browser therefore shows the install guide ([InstallGuide.tsx](src/screens/InstallGuide.tsx)) instead of the code box. Removing the icon signs the person out, and they need a new code.
- **It counts as the app.** `iosMode()` in [phone-app.ts](src/phone-app.ts) tells the Home Screen app from a browser. The app passes the “in progress” curtain.
- **For employees and branch managers.** It has no **Owner sign in**: the owner uses the Android app or the dashboard.
- **iPhones only.** On any other device `iphone.salon99.studio` shows only that an iPhone is needed ([theme-script.ts](src/theme-script.ts)), and the API refuses devices that are not Apple's at that address ([iphone-only.ts](worker/iphone-only.ts)). For testing, `iphone.localhost` opens anywhere.
- **Install steps follow the iOS version** ([install-steps.ts](src/install-steps.ts)): Safari 27 starts from three lines, 26 from three dots, older ones from Share.
- **SF Pro.** The iPhone version uses Apple's system font instead of Bricolage Grotesque.
- **iOS decides when to ask for the camera.** It may ask again each time the app is reopened; a web app cannot change that.

Run `npm run build:android` to build the full Next export and sync it into the Android project. Screens, fonts, animations and face models ship inside the APK. Sign-in and saving records require connectivity. It needs Java 21 and the Android SDK to produce the APK:

```bash
cd android
JAVA_HOME=$(brew --prefix openjdk@21) ./gradlew assembleDebug
```

The APK is at `android/app/build/outputs/apk/debug/app-debug.apk`. A signed release bundle and your own keystore are needed for the Play Store.

## Reference UI preview

Open `/preview/` for the supplied summary design and `/preview/attendance/` for its attendance screen without signing in. The preview uses sample data. Signed-in screens read live attendance, request, and task data. Clock-out records hours worked, and attendance history shows the recorded times and duration.

## Performance choices

The app already uses prerendered routes, Next prefetching, immutable caching for hashed JavaScript/CSS, per-account SWR data caching, a self-hosted font, reduced-motion support, and transform/opacity transitions.

Additional changes keep startup work small: Motion layout features load after hydration, the reveals in `src/motion` (fading headings, staggered reveals, rolling hover labels) run on the browser's own Web Animations, so they need no animation library and are skipped entirely for reduced motion, the camera UI loads only on check-in, and service-worker registration waits for page load and idle time (with a Safari/WebView fallback). Admin selfies are fetched only as their thumbnails approach the viewport; leaving a screen aborts pending requests and releases object URLs. Public reference portraits use fixed dimensions and 1x/2x resized sources, and below-the-fold portraits decode lazily. Private selfies remain authenticated browser blob URLs, outside public image optimizers.

We keep Cloudflare hosting. Vercel, video streaming, Lottie, third-party analytics, a paid custom font, permanent `will-change`, and an image-optimizer server add no clear value to this attendance workflow. The short summary and monthly log do not justify extra containment or virtualization; visible-only photo fetching addresses the heavier work in admin lists. The service worker is retained for the offline screen and face-model cache. Edge location, negotiated Brotli/HTTP version, and real network timings need measurement on the deployed HTTPS site; localhost does not establish those results.

`npm test` runs the API suite plus visibility-loading regression checks.
