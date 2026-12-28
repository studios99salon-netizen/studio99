// Reads an owner's staff file: who is listed, what each cell says, what can't be read, and what would change for people
// already on the team. Pure functions shared by the import dialog (screens/dashboard/ImportStaff.tsx), the Worker and tests.
import type { EmployeeOverview } from './compensation';
import { AGE_RANGE, DETAIL_LIMITS, GENDERS, JOB_TITLES, PHONE_RE, genderLabel, type Gender } from './employee-details';

/** Most people one POST /api/admin/employees/import may change. */
export const MAX_STAFF_UPDATES = 50;

/** What the import may change for one person. Fields left out stay as they are. */
export interface StaffUpdate {
  id: number; salaryPaise?: number; jobTitle?: string; phone?: string; gender?: Gender; birthYear?: number; dateOfBirth?: string; joinedOn?: string; siteId?: number;
}

export type StaffField = 'salary' | 'jobTitle' | 'phone' | 'gender' | 'age' | 'dateOfBirth' | 'joinedOn' | 'branch';
export const FIELD_LABEL: Record<StaffField, string> = {
  salary: 'Salary', jobTitle: 'Role', phone: 'Phone', gender: 'Gender', age: 'Age', dateOfBirth: 'Date of birth', joinedOn: 'Joined', branch: 'Branch',
};
const FIELDS = Object.keys(FIELD_LABEL) as StaffField[];

/** One person as the file lists them, with each cell as typed so a wrong one can be shown and corrected. */
export interface StaffRow { key: number; name: string; sheet: string; login: string; cells: Partial<Record<StaffField, string>> }
export interface StaffFile {
  rows: StaffRow[];
  /** Headings nothing was read from. */
  unread: string[];
  /** Rows with a salary or phone but no name, left out. */
  nameless: number;
}

/** Someone new to add, with what the file says about them. */
export interface ImportedPerson {
  name: string; sheet: string; jobTitle: string; salaryPaise: number | null; phone: string; gender: Gender; age: number | null;
  dateOfBirth: string | null; joinedOn: string | null; siteId: number | null;
}

export interface ReadContext { today: string; sites: { id: number; name: string }[] }

// ---- Columns ----

type Column = StaffField | 'name' | 'login';
const SOMEONE_ELSE = /emergency|alternate|parent|father|mother|guardian|spouse|reference/i;
/** Pay columns that are not the monthly salary, such as "Old salary", "Net pay", "Payment mode" and "Annual CTC". */
const NOT_SALARY = /\b(old|previous|prev|last|mode|method|date|days?|day[’']s|advance|status|net|overtime|deductions?|slip|account|annual|annum|yearly|year|hour|hourly|bonus|incentive|pending|balance|payable|paid|grade|type|payments?)\b/i;

/** How well a heading fits a column; 0 when it doesn't. The best heading in the row wins, so "New salary" beats "Salary". */
const FIT: Record<Column, (h: string) => number> = {
  name: (h) => (/^(?:(?:employee|staff|team\s*member|member|emp\.?)(?:[’']s)?\s*)?(?:full\s*)?name$|^name of (?:the )?(?:employee|staff)$/i.test(h) ? 2 : /^(?:employee|staff|member)$/i.test(h) ? 1 : 0),
  login: (h) => (/^e-?mail\b|^user\s?name$/i.test(h) ? 1 : 0),
  salary: (h) => (!/salary|pay|wage|ctc/i.test(h) || NOT_SALARY.test(h) ? 0 : /\b(new|revised|updated|current)\b/i.test(h) ? 3 : /\b(base|basic|monthly)\b/i.test(h) ? 2 : 1),
  phone: (h) => (SOMEONE_ELSE.test(h) ? 0 : /phone|mobile|whats\s?app/i.test(h) ? 2 : /^contact(?:\s*(?:no\.?|number))?$|^number$/i.test(h) ? 1 : 0),
  dateOfBirth: (h) => (/^d\.?o\.?b\.?$|birth/i.test(h) ? 1 : 0),
  joinedOn: (h) => (/^d\.?o\.?j\.?$|\bjoin(?:ed|ing)?\b|^start date$/i.test(h) ? 1 : 0),
  gender: (h) => (/\b(?:gender|sex)\b/i.test(h) ? 1 : 0),
  age: (h) => (/^age\b/i.test(h) ? 1 : 0),
  branch: (h) => (/^(?:home\s*)?(?:branch|location|outlet)(?:\s*name)?$/i.test(h) ? 1 : 0),
  jobTitle: (h) => (/\b(?:days?|hours?|date|code|from home|id)\b/i.test(h) ? 0 : /profile|role|designation|job|position|post|work/i.test(h) ? 1 : 0),
};
const COLUMNS = Object.keys(FIT) as Column[];

/** Where each known column is, from the first row that has a "Name" heading. */
function header(rows: string[][]): { at: number; cols: Partial<Record<Column, number>> } | null {
  for (let at = 0; at < Math.min(rows.length, 10); at++) {
    const cols: Partial<Record<Column, number>> = {};
    for (const key of COLUMNS) {
      let best = 0;
      rows[at].forEach((cell, i) => { const fit = FIT[key](cell.trim()); if (fit > best) { best = fit; cols[key] = i; } });
    }
    if (cols.name !== undefined) return { at, cols };
  }
  return null;
}

/** Everyone listed in the sheets, in order. Sheets without a "Name" column are skipped. */
export function readStaff(sheets: { name: string; rows: string[][] }[]): StaffFile {
  const file: StaffFile = { rows: [], unread: [], nameless: 0 };
  for (const sheet of sheets) {
    const h = header(sheet.rows);
    if (!h) continue;
    const used = new Set(Object.values(h.cols));
    for (const [i, cell] of sheet.rows[h.at].entries()) if (cell && !used.has(i) && !file.unread.includes(cell)) file.unread.push(cell);
    for (const row of sheet.rows.slice(h.at + 1)) {
      const at = (key: Column) => (h.cols[key] === undefined ? '' : (row[h.cols[key]!] ?? '').trim());
      const name = tidyName(at('name')).slice(0, 100);
      if (/^(?:grand\s*)?total\b/i.test(name) || row.some((c) => /^(?:grand\s*)?total\b/i.test(c))) continue;
      if (!name) { if (at('salary') || at('phone')) file.nameless++; continue; }
      const cells: StaffRow['cells'] = {};
      for (const f of FIELDS) if (at(f)) cells[f] = at(f);
      file.rows.push({ key: file.rows.length, name, sheet: sheet.name.trim(), login: at('login').toLowerCase(), cells });
    }
  }
  return file;
}

// ---- Cells ----

/** "AFZAL ALI" → "Afzal Ali"; names typed in mixed case are left as they are. */
export function tidyName(name: string): string {
  const n = name.replace(/\s+/g, ' ').trim();
  if (n !== n.toUpperCase() && n !== n.toLowerCase()) return n;
  return n.toLowerCase().replace(/(^|[\s.'-])\p{L}/gu, (m) => m.toUpperCase());
}

const squash = (s: string) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z]/g, '');
const KNOWN = new Map(JOB_TITLES.map((t) => [squash(t), t]));
const ALIASES = new Map([['manager', 'Salon manager'], ['hairdresser', 'Unisex hairdresser'], ['makeup', 'Makeup artist'], ['nailart', 'Nail artist']]);

/** A role from the built-in list when the sheet says the same thing ("Unisex Hair Dresser" → "Unisex hairdresser"); otherwise as written. */
export function matchRole(role: string): string {
  const r = role.replace(/\s+/g, ' ').trim();
  return KNOWN.get(squash(r)) ?? ALIASES.get(squash(r)) ?? (r === r.toUpperCase() && /[A-Z]/.test(r) ? tidyName(r) : r);
}

/** "₹35,000", "35000", "Rs. 35000.00" → paise; null when the cell has no amount. */
export function salaryPaise(cell: string): number | null {
  const digits = cell.replace(/rs\.?|inr|₹|,|\s|\/-/gi, '');
  const n = Number(digits);
  return digits && Number.isFinite(n) && n >= 0 && n < 9_999_999.99 ? Math.round(n * 100) : null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** A date as Excel stores it (days since 1900) or as people here type it (day first) → YYYY-MM-DD; null when it is not a real date. */
export function readDate(cell: string, today: string): string | null {
  const c = cell.trim();
  if (/^\d{5}(?:\.\d+)?$/.test(c)) return new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(c)) * 86_400_000).toISOString().slice(0, 10);
  let y = 0, m = 0, d = 0, hit: RegExpMatchArray | null;
  if ((hit = c.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ].*)?$/))) [y, m, d] = [Number(hit[1]), Number(hit[2]), Number(hit[3])];
  else if ((hit = c.match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4}|\d{2})$/))) [d, m, y] = [Number(hit[1]), Number(hit[2]), Number(hit[3])];
  else if ((hit = c.match(/^(\d{1,2})(?:st|nd|rd|th)?[-/. ]*([a-z]{3,9})[-/., ]*(\d{4}|\d{2})$/i))) [d, m, y] = [Number(hit[1]), MONTHS.indexOf(hit[2].slice(0, 3).toLowerCase()) + 1, Number(hit[3])];
  else if ((hit = c.match(/^([a-z]{3,9})\.? (\d{1,2}),? (\d{4})$/i))) [m, d, y] = [MONTHS.indexOf(hit[1].slice(0, 3).toLowerCase()) + 1, Number(hit[2]), Number(hit[3])];
  else return null;
  // Two-digit years: 24 is 2024, 98 is 1998.
  if (y < 100) y += 2000 + y > Number(today.slice(0, 4)) + 1 ? 1900 : 2000;
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? date.toISOString().slice(0, 10) : null;
}

const flat = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
/** The number without its country code or spacing, so "+91 98450 11111" and "9845011111" count as the same. */
const lastDigits = (phone: string) => phone.replace(/\D/g, '').slice(-10);
const addYears = (ymd: string, years: number) => `${Number(ymd.slice(0, 4)) + years}${ymd.slice(4)}`;

type Value = string | number;
type Cell = { value: Value } | { error: string };

/** What a cell means, or why it can't be used. Blank cells are null: they never clear anything. */
export function readCell(field: StaffField, raw: string | undefined, ctx: ReadContext): Cell | null {
  const cell = (raw ?? '').trim();
  if (!cell || /^(?:-+|—|n\/?a|nil)$/i.test(cell)) return null;
  switch (field) {
    case 'salary': {
      const value = salaryPaise(cell);
      return value === null ? { error: 'Not an amount. Enter the monthly salary in rupees, such as 25000.' } : { value };
    }
    case 'jobTitle': {
      const value = matchRole(cell);
      return value.length > DETAIL_LIMITS.jobTitle ? { error: `Keep the role under ${DETAIL_LIMITS.jobTitle} characters.` } : { value };
    }
    case 'phone': {
      const value = /^\d+(?:\.\d+)?e\+?\d+$/i.test(cell) ? String(Number(cell)) : cell.replace(/\.0+$/, '');
      const n = value.replace(/\D/g, '').length;
      return !PHONE_RE.test(value) || n < 10 || n > 15 ? { error: `Not a full phone number${n && n < 10 ? `: it has ${n} digits` : ''}.` } : { value };
    }
    case 'gender': {
      const g = cell.toLowerCase().replace(/\.$/, '');
      const value = /^(?:f|female|woman|lady|ladies)$/.test(g) ? 'female' : /^(?:m|male|man|gent|gents)$/.test(g) ? 'male' : /^(?:o|other|others)$/.test(g) ? 'other' : null;
      return value ? { value } : { error: `Choose ${GENDERS.map((x) => x.label.toLowerCase()).join(', ')}.` };
    }
    case 'age': {
      const value = Number(cell);
      return Number.isInteger(value) && value >= AGE_RANGE.min && value <= AGE_RANGE.max ? { value } : { error: `Enter an age between ${AGE_RANGE.min} and ${AGE_RANGE.max}.` };
    }
    case 'dateOfBirth': {
      const value = readDate(cell, ctx.today);
      if (!value) return { error: 'Not a date. Write it as day/month/year.' };
      return value > addYears(ctx.today, -AGE_RANGE.min) || value < addYears(ctx.today, -AGE_RANGE.max) ? { error: `${showDate(value)} makes them younger than ${AGE_RANGE.min} or older than ${AGE_RANGE.max}.` } : { value };
    }
    case 'joinedOn': {
      const value = readDate(cell, ctx.today);
      if (!value) return { error: 'Not a date. Write it as day/month/year.' };
      return value < '1950-01-01' || value > addYears(ctx.today, 1) ? { error: `${showDate(value)} can’t be a joining date.` } : { value };
    }
    case 'branch': {
      const site = ctx.sites.find((s) => flat(s.name) === flat(cell));
      return site ? { value: site.id } : { error: `No branch is called “${cell}”.` };
    }
  }
}

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2, minimumFractionDigits: 0 });
export const showDate = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

// ---- Who a row is ----

type Member = Pick<EmployeeOverview, 'id' | 'name' | 'email' | 'username' | 'phone' | 'active'>;
/** `id` when the row is certainly that person; otherwise the people it might be (none: someone new). */
export interface Match { id: number | null; maybe: number[] }

const plain = (name: string) => name.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim();

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** "Asha" and "Asha Verma", "Priya R" and "Priya Rao", "Asha Varma" and "Asha Verma". */
function alike(a: string, b: string): boolean {
  const [short, long] = [a.split(' '), b.split(' ')].sort((x, y) => x.length - y.length);
  if (short[0] === long[0] && short.every((w, i) => long[i].startsWith(w) || w.startsWith(long[i]))) return true;
  const n = Math.min(a.length, b.length);
  return n >= 6 && distance(a, b) <= (n > 10 ? 2 : 1);
}

/** Finds the row's person by email or username, then full name, then the phone when two share a name. */
export function matchPerson(row: StaffRow, team: Member[]): Match {
  const byLogin = row.login ? team.find((p) => p.email.toLowerCase() === row.login || p.username === row.login) : undefined;
  if (byLogin) return { id: byLogin.id, maybe: [] };
  const name = plain(row.name);
  const phone = lastDigits(row.cells.phone ?? '');
  const samePhone = phone.length === 10 ? team.filter((p) => lastDigits(p.phone) === phone) : [];
  const same = team.filter((p) => plain(p.name) === name);
  for (const list of [same, same.filter((p) => p.active), same.filter((p) => samePhone.includes(p))]) if (list.length === 1) return { id: list[0].id, maybe: [] };
  if (same.length) return { id: null, maybe: same.map((p) => p.id) };
  return { id: null, maybe: [...new Set([...samePhone, ...team.filter((p) => p.active && alike(name, plain(p.name)))].map((p) => p.id))] };
}

// ---- What would change ----

export interface Change {
  field: StaffField; from: string; to: string; patch: Omit<StaffUpdate, 'id'>;
  /** Why the owner should look twice. These start unticked. */
  warning?: string;
}
export interface Issue { field: StaffField; message: string }

/** The cells of a row that can't be used. */
export function issuesIn(row: StaffRow, ctx: ReadContext): Issue[] {
  return FIELDS.flatMap((field) => { const c = readCell(field, row.cells[field], ctx); return c && 'error' in c ? [{ field, message: c.error }] : []; });
}

function salaryWarning(from: number | null, to: number): string | undefined {
  if (to === 0) return 'This sets the salary to zero.';
  if (from) return to >= from * 2 ? 'More than double the salary now. Check for an extra digit.' : to <= from / 2 ? 'Half the salary now, or less. Check for a missing digit.' : undefined;
  return to < 100_000 ? 'Very low for a month.' : to > 50_000_000 ? 'Very high for a month. Is it a yearly figure?' : undefined;
}

/** The branch a sheet is named after, such as "Koramangala staff". */
const sheetBranch = (sheet: string, sites: ReadContext['sites']) =>
  sites.filter((s) => flat(sheet).includes(flat(s.name))).sort((a, b) => b.name.length - a.name.length)[0];

/** What the row would change for this person. Values that already match are left out. */
export function changesFor(row: StaffRow, person: EmployeeOverview, ctx: ReadContext): Change[] {
  const changes: Change[] = [];
  const read = (field: StaffField) => { const c = readCell(field, row.cells[field], ctx); return c && 'value' in c ? c.value : null; };
  const add = (field: StaffField, from: string, to: string, patch: Change['patch'], warning?: string) =>
    changes.push({ field, from, to, patch, warning: warning ?? (person.active ? undefined : 'Their access was removed.') });

  const salary = read('salary') as number | null;
  const now = person.compensation?.salaryPaise ?? null;
  if (salary !== null && salary !== now) {
    add('salary', now === null ? '' : inr.format(now / 100), inr.format(salary / 100), { salaryPaise: salary },
      person.compensation?.paidAt ? 'This month is already marked paid.' : salaryWarning(now, salary));
  }
  const role = read('jobTitle') as string | null;
  if (role !== null && flat(role) !== flat(person.jobTitle)) add('jobTitle', person.jobTitle, role, { jobTitle: role });
  const phone = read('phone') as string | null;
  if (phone !== null && lastDigits(phone) !== lastDigits(person.phone)) add('phone', person.phone, phone, { phone });
  const gender = read('gender') as Gender | null;
  if (gender !== null && gender !== person.gender) add('gender', genderLabel(person.gender), genderLabel(gender), { gender });
  const born = read('dateOfBirth') as string | null;
  if (born !== null && born !== person.dateOfBirth) add('dateOfBirth', person.dateOfBirth ? showDate(person.dateOfBirth) : '', showDate(born), { dateOfBirth: born });
  // A date of birth, here or in the file, says more than an age.
  const age = read('age') as number | null;
  if (age !== null && born === null && !person.dateOfBirth && age !== person.age) {
    add('age', person.age === null ? '' : String(person.age), String(age), { birthYear: Number(ctx.today.slice(0, 4)) - age });
  }
  const joined = read('joinedOn') as string | null;
  if (joined !== null && joined !== person.joinedOn) add('joinedOn', person.joinedOn ? showDate(person.joinedOn) : '', showDate(joined), { joinedOn: joined });
  const named = ctx.sites.find((s) => s.id === read('branch'));
  const site = named ?? (row.cells.branch ? undefined : sheetBranch(row.sheet, ctx.sites));
  if (site && site.name !== person.branch) {
    add('branch', person.branch ?? '', site.name, { siteId: site.id }, !named && person.branch ? `Only from the sheet’s name, “${row.sheet}”.` : undefined);
  }
  return changes;
}

/** A row for someone new, ready for the Add employees dialog. Cells that can't be used are left empty. */
export function toPerson(row: StaffRow, ctx: ReadContext): ImportedPerson {
  const read = <T extends Value>(field: StaffField) => { const c = readCell(field, row.cells[field], ctx); return c && 'value' in c ? c.value as T : null; };
  return {
    name: row.name, sheet: row.sheet, jobTitle: read<string>('jobTitle') ?? '', salaryPaise: read<number>('salary'), phone: read<string>('phone') ?? '',
    gender: read<string>('gender') as Gender | null ?? '', age: read<number>('age'), dateOfBirth: read<string>('dateOfBirth'), joinedOn: read<string>('joinedOn'), siteId: read<number>('branch'),
  };
}
