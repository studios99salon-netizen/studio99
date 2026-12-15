# Where Dingg keeps the salon's data

Checked on 15 December 2026 from the salon's own Dingg login (old interface, `vendor.dingg.app`), by looking
at what the pages load and store and at Dingg's settings. Read-only: nothing was changed or sent.

## Short answer

Everything (customers, bills, payments, prepaid balances, stock, staff, attendance) lives **in Dingg's cloud**,
not on the salon's computer. The browser keeps only settings and the signed-in user's details. Copies of how
staff use the screens also go to outside analytics and screen-recording services.

## Where the records are

| What | Where |
|---|---|
| Customers, invoices, payments, stock, staff, attendance | Dingg's server `api.dingg.app`, on Amazon Web Services (an AWS address range likely in the Mumbai region) |
| The Dingg web app itself | Amazon S3 behind CloudFront (served from Chennai) |
| Dingg's stated storage | India, plus its providers' servers "including the United States" (privacy policy, section 6.5) |

Dingg calls itself the salon's **data processor**: the salon is responsible (the Data Fiduciary under the DPDP
Act) for its customers' data, and Dingg handles it on the salon's instructions.

## What stays on the salon's computer

Nothing that holds records. In the browser:

- **No offline database:** no IndexedDB, no service worker, no cache storage. Dingg doesn't work offline.
- **Local storage:** settings (date format, currency, timezone, payment modes), the business name, address and
  contact number, the signed-in staff member's name, email and login mobile, and a cached receipt template.
  No customer list, bills or stock.
- **Cookies:** the signed-in user, the branch, and analytics IDs.
- **WhatsApp helper:** Dingg can send WhatsApp messages through a program on the salon's own computer
  (`localhost:4001`). It is **disconnected** and not set up.
- **Attendance:** Dingg can map staff to a **biometric device**; that is the only device link it offers.

## What leaves to other companies

Loaded on every page of the Dingg app:

| Service | What it does | What it gets |
|---|---|---|
| **FullStory** (`rs.fullstory.com`) | Records each session: clicks, typing and what's on screen, to replay later | Only passwords, hidden fields and card-number fields are excluded. No page marks anything else private, so names, phone numbers and amounts shown on screen are very likely recorded. |
| **Segment** (`api.segment.io`) | Collects usage events | The signed-in staff member's email and user ID, plus page and click events. Passes them on to **Mixpanel**, **Google Analytics** and FullStory. |
| **Bugsnag** (`notify.bugsnag.com`) | Error reports | Errors, with the page address and recent actions |
| **Prefero CORA** (`prefero.ai`) | Dingg's support chat widget | A visitor ID and page-visit events |

The privacy policy's provider list names Google Analytics, Microsoft Clarity, Inspectlet, Vercel and Firebase. It
does **not** name FullStory, Segment, Mixpanel or Bugsnag, which the app loads.

## Integrations

Settings → Third Party Integration offers Zoho Books (accounting), MSG91 and Twilio (SMS), and WhatsApp through
Sobot, Aisensy, Gupshup or Gallabox. None shows as connected for this salon. Alert Settings (SMS and email
for appointments, OTPs and promotions) go out through Dingg's own providers.

## What this means for leaving Dingg

- Only Dingg's exports get the data out: **Reports → Invoice** (invoice and item-wise CSV), **Clients**, and the
  services export, for every financial year. Nothing is on the salon's PC to copy.
- After closing the account, Dingg says it deletes or anonymises the data "within a defined retention period".
  Export first, because GST invoices must be kept for 6 years.
- Studio99 keeps its data in its own database, with nightly backups the salon controls, and loads no
  screen-recording or analytics tools on the dashboard.
