# Bringing the salon's history over from Dingg

Studio99 can take the bills and clients the salon has in Dingg, so the old visits, sales and dues are in one place.
The owner does it in **Dashboard → Settings → Import from Dingg**. Nothing talks to Dingg directly: the owner
exports Dingg's own reports and picks the files.

## 1. Export from Dingg

In Dingg, open **Reports**, choose the report, set **Custom Range**, then **Full Report**, **CSV** and **Export**.
Only use Export (Download). Never use Send, and never save or change a bill while doing this.

| Report | Where | Longest range Dingg allows | What it brings |
| --- | --- | --- | --- |
| Invoice Item wise | Reports → Invoice | 93 days | Every line of every bill: service or product, rate, quantity, discount, GST, who did it |
| Invoice | Reports → Invoice | 366 days | How each bill was paid (cash, card, online, prepaid…), tips, fees, round-off |
| New Customers | Reports → Customer | 366 days | Every client with their gender, membership and first visit |

The salon's Dingg bills start on 27 June 2024. So the full history is:

- Item wise: one file per three months (Jun–Aug 2024, Sep–Nov 2024, … up to today), 11 files as of December 2026.
- Invoice: one file per financial year (2024-25, 2025-26, 2026-27).
- New Customers: one file per year (from 2024, then year by year to today).

The files come out of Dingg as `.xlsx` even with CSV chosen; either works. They hold customers' names and mobile
numbers, so keep them out of shared folders and never add them to this repository.

Check the branch first: the name is at the top of Dingg, and in every report's **Location** column. The salon uses
**Chikkajala, North Bengaluru**. Two branches number their bills and clients the same way (`V/2026-27/0022`), so
files from another branch would be skipped or mixed up with this one's. If a wrong branch was imported, undo it in
**History & control** before importing the right one.

## 2. Import

Pick all the files at once (or add more in several goes). The dialog says which report each file is, how many
bills and clients it found, the dates they cover and the total, and lists any rows to check before anything is
saved. **Import** then sends them in batches of 100 bills (500 clients), with progress.

- A bill keeps its Dingg number (`V/2026-27/0022`). Studio99's own numbers (`S99/26-27/0001`) carry on untouched.
- Lines keep their type (service, product sold, package; prepaid cards, memberships and vouchers as other),
  rate, quantity, discount and GST exactly as Dingg charged it: 5% added on services since late 2025, 18% added
  before that, 18% included in product prices.
- Staff are matched to the team by name. A name with no match (someone who has left) is kept as text and still
  gets their own line in Sales by employee.
- Payments: Dingg's Online becomes UPI when the bill was paid by UPI or GPay; prepaid, voucher, package, wallet
  and advance redemptions are recorded as Other, with what they were. Part-paid and unpaid bills stay due.
- Tips, fees and round-off become their own lines, so the bill's total matches Dingg's.
- A bill whose lines don't add up to Dingg's total keeps Dingg's total and is listed to check (2 in the
  salon's history).
- Clients with no usable mobile number (Dingg's `9999999999` placeholders) are left out of the client list;
  their bills still come over.

Importing the same files again adds nothing twice: a bill whose number is already here is skipped, and a client
already here only gains what was missing (gender, Dingg code, an earlier first visit, membership). If an import
stops halfway (a dropped connection), run it again to carry on.

Each batch is one transaction with one entry in **History & control**, and every bill is in the change journal,
so an import can be looked at or undone there like any other change. A frozen month refuses imported bills too.

## What does not come over

- Prepaid card, package and wallet **balances**. Those stay in Dingg; keep redeeming them there until they run out.
- Appointments, stock and loyalty points.
