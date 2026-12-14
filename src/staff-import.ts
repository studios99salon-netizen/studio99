// Turns the sheets of an owner's staff spreadsheet into people to add: name, role, salary, phone, gender and age,
// whichever columns it has. Each sheet is usually one branch, so the sheet name is kept to match a branch.
import { AGE_RANGE, JOB_TITLES, type Gender } from './employee-details';

export interface ImportedPerson {
  name: string; sheet: string; jobTitle: string; salaryPaise: number | null; phone: string; gender: Gender; age: number | null;
}

const COLUMNS = {
  name: /^(?:(?:employee|staff|team\s*member|member)\s*)?(?:full\s*)?name$|^(?:employee|staff|member)$/i,
  salary: /salary|pay|wage|ctc/i,
  jobTitle: /profile|role|designation|job|position|post|work/i,
  phone: /phone|mobile|contact|number/i,
  gender: /gender|sex/i,
  age: /^age\b/i,
} as const;
type Column = keyof typeof COLUMNS;

/** Where each known column is, from the first row that has a "Name" heading. */
function header(rows: string[][]): { at: number; cols: Partial<Record<Column, number>> } | null {
  for (let at = 0; at < Math.min(rows.length, 10); at++) {
    const cols: Partial<Record<Column, number>> = {};
    rows[at].forEach((cell, i) => {
      const key = (Object.keys(COLUMNS) as Column[]).find((k) => cols[k] === undefined && COLUMNS[k].test(cell));
      if (key) cols[key] = i;
    });
    if (cols.name !== undefined) return { at, cols };
  }
  return null;
}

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
  const n = Number(cell.replace(/rs\.?|inr|₹|,|\s|\/-/gi, ''));
  return cell.trim() && Number.isFinite(n) && n >= 0 && n < 10_000_000 ? Math.round(n * 100) : null;
}

function gender(cell: string): Gender {
  const g = cell.trim().toLowerCase();
  return /^(f|female|woman|lady)$/.test(g) ? 'female' : /^(m|male|man|gent)$/.test(g) ? 'male' : g ? 'other' : '';
}

function age(cell: string): number | null {
  const n = Number(cell.trim());
  return Number.isInteger(n) && n >= AGE_RANGE.min && n <= AGE_RANGE.max ? n : null;
}

/** Everyone listed in the sheets, in order. Sheets without a "Name" column are skipped. */
export function peopleIn(sheets: { name: string; rows: string[][] }[]): ImportedPerson[] {
  return sheets.flatMap((sheet) => {
    const h = header(sheet.rows);
    if (!h) return [];
    const at = (row: string[], key: Column) => (h.cols[key] === undefined ? '' : row[h.cols[key]!] ?? '');
    return sheet.rows.slice(h.at + 1).flatMap((row) => {
      const name = tidyName(at(row, 'name'));
      if (!name || /^total\b/i.test(name)) return [];
      return [{
        name: name.slice(0, 100), sheet: sheet.name.trim(), jobTitle: matchRole(at(row, 'jobTitle')).slice(0, 80),
        salaryPaise: salaryPaise(at(row, 'salary')), phone: at(row, 'phone').trim(), gender: gender(at(row, 'gender')), age: age(at(row, 'age')),
      }];
    });
  });
}
