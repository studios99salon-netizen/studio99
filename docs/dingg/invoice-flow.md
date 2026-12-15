# Dingg invoice flow, and what Studio99 must match

Recorded on 15 December 2026 from the live Dingg account of Studio99 Unisex Salon, Devanahalli
(`vendor.dingg.app`, the old interface). Nothing was saved in Dingg while recording this: no invoice, no client,
no redemption. Customer names and numbers are left out on purpose.

Scope for the new Studio99: **attendance, correct invoices, and keeping that data.** Everything else Dingg does
(campaigns, inventory, leads, appointments) is out of scope.

## How the salon uses Dingg billing today

- About 500 bills a month (invoice number 4380 by mid-December in FY 2026-27). Saturday 13 December: 23 bills.
- Every bill has **5% GST** shown as CGST 2.5% + SGST 2.5%. Prices on the menu are **before** GST
  (₹299 haircut → ₹313.95).
- Almost every bill is paid by **UPI**. A few are paid from a customer's **prepaid balance**.
- No dues, tips, fees, round-off or cancellations appeared on 13 December.

## The flow, screen by screen

### 1. Open Invoice (`/invoice2`)

Top row, left to right:

| Field | Dingg behaviour |
|---|---|
| Client | One search box, `+91` prefix: finds a client by **name, mobile, email or client code** and offers matches while typing. No match → an **Add Client** button appears next to it. |
| Date | Today by default; can be changed (back-dating is a permission). |
| Invoice number | Prefix picker (`V/2026-27`) and the next number (`4380`), read-only. Numbered per financial year. |

Right-hand panel, filled once a client is chosen: Name (editable), Membership, Total visits, Card on file, Last
visit, Points, Prepaid balance, **Apply discount** (loyalty level), **Coupon code** + Apply.

### 2. Add Client (only when the number isn't on file)

| Field | Required | Notes |
|---|---|---|
| First name, Last name | First name yes | |
| Mobile | yes | country code + number, WhatsApp toggle. "Generate dummy number" for walk-ins who won't share one. |
| Email | no | |
| Gender | yes | Male, Female, Other, Prefer not to say |
| Date of birth | no | day / month / year |
| Anniversary | no | day / month / year |
| GST number, State | no | State defaults to Karnataka (decides CGST+SGST vs IGST) |
| Address, Zip code | no | |
| Client code, Identification no. | no | |
| Consent | | Promotion: SMS / Email / WhatsApp; Transaction: SMS / Email / WhatsApp (all ticked by default) |
| Lead source | no | Walk-in, Referral, Internet, Friend, Word of mouth, Advertisement, Facebook, JustDial, Google, Instagram, Other |
| Customer referral | no | toggle |

### 3. Add items

Bottom-left picker: **item type** + **staff** + **search or scan**.

- Item types: Service, Product, Membership, Package, Voucher, Prepaid, Gift card.
- Staff must be picked first; search lists matching items; a tick adds the line.
- Products show **current stock** beside each name (negative stock is allowed).
- Prepaid plans offered at this branch: Platinum, Family membership, Gold, Diamond membership 3.

Each line (click it to edit):

| Column | Notes |
|---|---|
| Stylist | changeable per line; a **split** button shares the line between staff (fixed ₹ or %). |
| Service / item | changeable |
| Qty | |
| Price | editable (a permission) |
| Disc | **flat ₹ (F)** and **%** per line |
| Total | line total **including GST** |
| Action | remove line |

Bill-level discount on the right: **Percentage** or **Fixed**.

### 4. Totals (bottom-middle)

```
Sub Total            ₹299.00
Discount             ₹0
Net                  ₹299.00
CGST (2.5%)          ₹7.48
SGST (2.5%)          ₹7.48
Total                ₹313.95
Add Tip              ₹0        (No tip, 10%, 20%, 30%, custom)
Payable              ₹313.95
Paid                 ₹0
Balance              ₹313.95
```

### 5. Payment

Shown once a client is selected:

- **Manual payment**: Cash, Card, UPI, Online, Prepaid. Several can be used on one bill (split payment);
  Paid and Balance update as each is added.
- **Redemption**: pays from the client's prepaid / voucher / package balance.
- **Continue without payment**: saves the bill with the whole amount **due**.

Save without a client fails with "Customer is not selected".

### 6. After saving: View invoice (`/view-invoice?id=…`)

Actions: Download, Print, Email invoice, Send message (SMS/WhatsApp), Feedback, Prebook. A **Payments** list shows
each payment (mode, date, amount; for prepaid, the plan name).

### 7. The printed tax invoice

```
TAX INVOICE
<Salon name>
<Address>
GSTIN : 29AJVPK3567E1ZN
Contact : <salon phone>

Name : <customer>                 Invoice : V/2026-27/4378
Mobile : 91<mobile>               Date : 13/12/2026

#  TYPE     NAME                         RATE     QTY  PRICE    DISCOUNT  AMOUNT
1  SERVICE  Classic Hair Cut - Women     ₹499.00  1    ₹499.00  ₹0.00     ₹499.00
…
                                         SUBTOTAL     ₹4,295.00
                                         NET          ₹4,295.00
                                         CGST (2.5%)  ₹107.38
                                         SGST (2.5%)  ₹107.38
                                         GRAND TOTAL  ₹4,509.75
                                         Paid         ₹4,509.75
Please visit again !
Generated By : <login> at 13/12/2026
```

Staff names are **not** printed. No SAC code, no place of supply.

### 8. Previous invoices (`/invoices`)

Filters: Today / Yesterday / Custom range; All / Regular / Redemption invoices; search by name, mobile, email
or invoice number.

Tiles: Value (excluding redemption), Invoice total, Collection, Redemption, Bills, Cancelled, then one tile per
payment mode used (e.g. UPI, Prepaid).

Columns: Invoice no., Date, Client, Mobile, Net, Tax, Fee, Round off, Total, Tip, Current due, Last payment
date, Payment amount, Payment methods, Cancel reason, Status (PAID / DUE / CANCELLED).

## Dingg's tax engine (Settings → Invoice Configuration)

- **Apply tax** is on. Tax groups: **GST 5%** (CGST 2.5 + SGST 2.5) and **GST** at 18% (CGST 9 + SGST 9).
- **Services** use GST 5%, **added on top** ("service tax inclusive" off): ₹299 → ₹313.95.
- **Products** use 18%, **already in the price** ("product tax inclusive" on): a ₹708 shampoo stays ₹708,
  of which ₹600 is the taxable value and ₹108 is GST.
- Discounts come off **before** tax. Auto round-off is off. Invoice OTP and redeem OTP are off.
- Payment methods switched on: Cash, Card, UPI, Prepaid, Wallet, Package, Online, Points, Voucher, iPrepaid.
  Studio99 takes Cash, Card, UPI, Online and Other; prepaid, wallet, package, points and vouchers stay in Dingg
  until those balances are used up.

Studio99 matches this in **Invoice details**: GST on services 5% (not in the price), GST on products 18%
(already in the price). Packages and other charges follow the services rule.

## Dingg mistakes to *not* copy

- **CGST + SGST don't add up.** Each half is rounded on its own: ₹7.48 + ₹7.48 = ₹14.96, but the bill charges
  ₹14.95 (and ₹107.38 + ₹107.38 = ₹214.76 vs ₹214.75). Studio99 already does this right: CGST = floor(tax/2),
  SGST = tax − CGST (`src/screens/dashboard/InvoiceView.tsx:74`).
- Splitting ₹313.95 between two staff gives ₹156.98 + ₹156.98 and "Remaining −₹0.01".
- Points and balances shown with float noise (`1811.7100000000003`).

## Studio99 today vs Dingg: what to add

Studio99 invoices live in [worker/invoices.ts](../../worker/invoices.ts) and
[src/invoices.ts](../../src/invoices.ts).

| Dingg | Studio99 | Status |
|---|---|---|
| Client search by name / mobile, prefilled panel | Mobile first; name fills in from the last visit, with visits this year and anything still due | done |
| Add client: name, mobile, gender, DOB, anniversary, GST no., state | Name + optional mobile on the bill only | later: minimal client record |
| Invoice number `V/2026-27/4380` | `S99/26-27/0001` | decide before switching (see below) |
| Staff per line, split between staff | Staff per line | split later, if commission needs it |
| Per-line discount ₹ or % | Per-line "Disc ₹ or %" (type `50` or `10%`) | done |
| Bill discount % or fixed | Bill "Discount ₹ or %", shared across lines in whole paise | done |
| GST 5% on services added, 18% in product prices | Two rules in Invoice details, one CGST/SGST pair per rate; halves always add up | done (owner sets 5 and 18) |
| Tip (10/20/30 %/custom) | none | not used by the salon |
| Payment: Cash, Card, UPI, Online; several per bill | Cash, Card, UPI, Online, Other; up to 8 per bill with Paid and Balance | done |
| Continue without payment → due; receive later | Save with nothing or part paid → **Due** / **Part paid**; **Take payment** on the invoice later | done |
| Redemption from prepaid / vouchers / packages | none | keep redeeming in Dingg until those balances are used up |
| Print: tax invoice, # / type / name / rate / qty / price / discount / amount, CGST/SGST, paid, "Generated By" | Same columns and totals, payments by method, balance due | done |
| Previous invoices: tiles per payment mode, due, status | Collected, Due and per-method figures; Due / Part paid tags; **Due only** filter; CSV with paid, due and status | done |
| Cancel with reason | Cancel with reason | ok |

## Keeping the data

- Studio99 already keeps every invoice (cancelled ones too), journals each change, and backs the database up
  nightly to R2 for 30 days (`worker/backup.ts`).
- GST law needs invoices kept for at least 6 years. Before leaving Dingg, export from **Reports → Invoice**
  (invoice and invoice item-wise reports, CSV) and **Clients**, for every financial year in Dingg, and store
  them with the backups. Importing old Dingg invoices into Studio99 is optional (read-only history).
- Invoice numbering: on switching mid-year, either continue Dingg's series in Studio99 (next number after the
  last Dingg bill) or start a new prefix from the switch date. Both are allowed; the series must not reuse
  numbers.

## Rules for anyone testing against Dingg

- Never press **Save** on a Dingg invoice, never use **Redemption**, coupons or points, and never send a bill,
  message or email from Dingg. It is the live billing system with real customers' money and balances.
- Only open existing records to look; leave the page to discard a draft.
