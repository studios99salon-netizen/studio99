'use client';

import { useMemo, useRef, useState } from 'react';
import useSWR from 'swr';
import { api, type ApiError, type Site } from '../../api';
import type { EmployeeOverview, EmployeesResponse } from '../../compensation';
import Dialog from '../../components/Dialog';
import Icon from '../../components/Icon';
import { GENDERS } from '../../employee-details';
import { readSpreadsheet } from '../../spreadsheet';
import {
  FIELD_LABEL, MAX_STAFF_UPDATES, changesFor, issuesIn, matchPerson, readStaff, toPerson,
  type Change, type ImportedPerson, type Issue, type ReadContext, type StaffField, type StaffFile, type StaffRow, type StaffUpdate,
} from '../../staff-import';
import { monthLabel } from './parts';

/** Who a row is: someone on the team, someone new, nobody (left out), or null while the owner hasn't said. */
type Who = number | 'new' | 'skip' | null;
/** One row of the file, worked out against the team as it is now. */
interface Item { row: StaffRow; who: Who; asked: boolean; maybe: number[]; person: EmployeeOverview | null; changes: Change[]; issues: Issue[]; twice: boolean }

const ACCEPT = '.xlsx,.xlsm,.csv,.tsv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const id = (row: StaffRow, field: StaffField) => `${row.key}:${field}`;

/** A cell that can't be used, with a box to correct it. Stays open while it is being typed in. */
function Fix({ row, field, message, sites, busy, onChange }: {
  row: StaffRow; field: StaffField; message?: string; sites: Site[]; busy: boolean; onChange: (value: string) => void;
}) {
  const value = row.cells[field] ?? '';
  const options = field === 'branch' ? sites.map((s) => s.name) : field === 'gender' ? GENDERS.map((g) => g.label) : null;
  const shared = { value, disabled: busy, 'aria-invalid': !!message, 'aria-label': `${FIELD_LABEL[field]} for ${row.name}` };
  return <div className="db-import-fix">
    <span className="muted">{message ? FIELD_LABEL[field] : `Correct ${FIELD_LABEL[field].toLowerCase()}`}</span>
    {options ? <select {...shared} onChange={(e) => onChange(e.target.value)}>
      {!options.includes(value) && <option value={value}>{value ? `“${value}” in the file` : 'Leave as it is'}</option>}
      {value && <option value="">Leave as it is</option>}
      {options.map((o) => <option key={o} value={o}>{o}</option>)}
    </select> : <input {...shared} autoComplete="off" onChange={(e) => onChange(e.target.value)} />}
    {message && <span className="small db-field-error">{message}</span>}
  </div>;
}

/**
 * Updates the team from a staff file (Excel or CSV). Each row is matched to a person, and only what differs is shown,
 * old value beside new, for the owner to tick. Cells that can't be read and salaries that look wrong are pointed out to
 * be fixed here. People not on the team go on to the Add employees dialog. The file is read in the browser; only the
 * ticked changes are sent.
 */
export default function ImportStaffDialog({ month: startMonth, onClose, onSaved, onAdd }: {
  month: string; onClose: () => void; onSaved: (message: string) => void;
  /** Carries on with the people who aren't on the team yet. */
  onAdd: (people: ImportedPerson[], month: string) => void;
}) {
  const [month, setMonth] = useState(startMonth);
  const { data, error: teamError, mutate } = useSWR<EmployeesResponse, Error>(`/api/admin/employees?month=${month}`, { keepPreviousData: true });
  const { data: siteData, error: siteError } = useSWR<{ sites: Site[] }, Error>('/api/admin/sites');
  const [file, setFile] = useState<{ name: string } & StaffFile | null>(null);
  const [whos, setWhos] = useState<Record<number, Who>>({});
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  /** Cells being corrected, so their box stays while the value becomes valid. */
  const [fixing, setFixing] = useState<ReadonlySet<string>>(new Set());
  const [saved, setSaved] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  const ready = !!data && !!siteData;
  const ctx = useMemo<ReadContext>(() => ({ today: data?.today ?? '', sites: siteData?.sites ?? [] }), [data?.today, siteData]);

  const items = useMemo<Item[]>(() => {
    if (!file || !data || !siteData) return [];
    const seen = new Set<number>();
    return file.rows.map((row) => {
      const match = matchPerson(row, data.employees);
      const asked = match.id === null && match.maybe.length > 0;
      const who = whos[row.key] !== undefined ? whos[row.key] : match.id ?? (asked ? null : 'new');
      const person = typeof who === 'number' ? data.employees.find((e) => e.id === who) ?? null : null;
      const twice = !!person && seen.has(person.id);
      if (person) seen.add(person.id);
      return { row, who, asked, maybe: match.maybe, person, twice, changes: person ? changesFor(row, person, ctx) : [], issues: who === 'skip' ? [] : issuesIn(row, ctx) };
    });
  }, [file, data, siteData, whos, ctx]);

  const ticked = (item: Item, change: Change) => ticks[id(item.row, change.field)] ?? (!change.warning && !item.twice);
  const chosen = items.flatMap((item) => item.changes.filter((c) => ticked(item, c)).map((change) => ({ item, change })));
  const newcomers = items.filter((i) => i.who === 'new');
  const toFix = items.reduce((n, i) => n + i.issues.length + (i.who === null ? 1 : 0), 0);
  const needsLook = (i: Item) => i.asked || i.issues.length > 0 || i.twice || i.changes.some((c) => c.warning) || [...fixing].some((k) => k.startsWith(`${i.row.key}:`));
  const look = items.filter(needsLook);
  const changing = items.filter((i) => !needsLook(i) && i.changes.length > 0);
  const same = items.filter((i) => !needsLook(i) && i.person && !i.changes.length).length;
  const quietNew = newcomers.filter((i) => !needsLook(i));

  const pick = async (picked: File | undefined) => {
    if (!picked) return;
    setError(null);
    try {
      const read = readStaff(await readSpreadsheet(picked));
      if (!read.rows.length) { setError('No one found in that file. Put the names in a column headed “Name”.'); return; }
      setFile({ name: picked.name, ...read });
      setWhos({}); setTicks({}); setFixing(new Set());
    } catch (err) { setError(err instanceof Error ? err.message : 'That file could not be read.'); }
  };

  const tick = (item: Item, change: Change, on: boolean) => {
    const next = { ...ticks, [id(item.row, change.field)]: on };
    // Someone listed twice can only take one of the two values.
    if (on) for (const other of items) if (other !== item && other.person && other.person === item.person) next[id(other.row, change.field)] = false;
    setTicks(next);
  };

  const fix = (row: StaffRow, field: StaffField, value: string) => {
    if (!file) return;
    setFixing(new Set([...fixing, id(row, field)]));
    setFile({ ...file, rows: file.rows.map((r) => (r.key === row.key ? { ...r, cells: { ...r.cells, [field]: value } } : r)) });
  };

  const save = async () => {
    if (running.current || !chosen.length || data?.month !== month) return;
    running.current = true; setBusy(true); setError(null);
    const byPerson = new Map<number, StaffUpdate>();
    for (const { item, change } of chosen) byPerson.set(item.person!.id, { ...byPerson.get(item.person!.id), ...change.patch, id: item.person!.id });
    const people = [...byPerson.values()];
    let done = 0;
    try {
      for (let i = 0; i < people.length; i += MAX_STAFF_UPDATES) {
        const batch = people.slice(i, i + MAX_STAFF_UPDATES);
        await api(`/api/admin/employees/import?month=${month}`, { method: 'POST', body: JSON.stringify({ people: batch }) });
        done += batch.length;
      }
      await mutate();
      const left = toFix ? ` ${count(toFix, 'thing')} in the file ${toFix === 1 ? 'was' : 'were'} left out.` : '';
      onSaved(`Updated ${count(done, 'person', 'people')} from ${file!.name}.${left}`);
      if (newcomers.length) setSaved(done); else onClose();
    } catch (err) {
      // Whatever was saved drops off the list once the team is read again, so saving again carries on.
      setError(`${(err as ApiError).message}${done ? ` ${count(done, 'person was', 'people were')} updated before this.` : ' Nothing was changed.'}`);
      await mutate();
    } finally { running.current = false; setBusy(false); }
  };

  const addNew = () => onAdd(newcomers.map((i) => toPerson(i.row, ctx)), month);
  const heading = (title: string) => <div className="section-heading"><h2>{title}</h2>
    <button type="button" className="icon-button" disabled={busy} onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>;

  if (!file) return <Dialog label="Import a staff file" onClose={onClose}>
    <div className="dialog-form db-dialog-wide">
      {heading('Import a staff file')}
      <p className="muted small">Choose a file with new salaries or staff details. You see what would change, and anything wrong in the file, before it is saved.</p>
      <label className="db-import-file">Excel or CSV file
        <input type="file" accept={ACCEPT} onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
        <span className="small">It needs a “Name” column, and any of Salary, Role, Phone, Gender, Age, Date of birth, Joining date and Branch. Empty cells change nothing.</span>
      </label>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  </Dialog>;

  if (!ready) return <Dialog label="Check the file" onClose={onClose}>
    <div className="dialog-form db-dialog-wide">
      {heading('Check the file')}
      {teamError || siteError ? <p className="error" role="alert">{(teamError ?? siteError)!.message}</p> : <p className="muted" role="status">Loading your team…</p>}
    </div>
  </Dialog>;

  if (saved > 0) return <Dialog label="Changes saved" onClose={onClose}>
    <div className="dialog-form db-dialog-wide">
      {heading(`${count(saved, 'person', 'people')} updated`)}
      <p>{newcomers.length === 1 ? `${newcomers[0].row.name} is in the file but isn’t on the team yet.` : `${newcomers.length} people in the file aren’t on the team yet: ${newcomers.map((i) => i.row.name).join(', ')}.`}</p>
      <button type="button" className="btn primary" onClick={addNew}>Add {count(newcomers.length, 'new person', 'new people')}</button>
      <button type="button" className="btn secondary" onClick={onClose}>Not now</button>
    </div>
  </Dialog>;

  const card = (item: Item) => {
    const { row, person, changes, issues } = item;
    // A salary that looks wrong gets a box too, so a slipped digit can be put right here.
    const boxes = (Object.keys(FIELD_LABEL) as StaffField[]).filter((f) =>
      fixing.has(id(row, f)) || issues.some((x) => x.field === f) || (f === 'salary' && changes.some((c) => c.field === f && c.warning)));
    const others = data.employees.filter((e) => !item.maybe.includes(e.id));
    const known = (list: EmployeeOverview[]) => list.map((e) => <option key={e.id} value={e.id}>{e.name}{e.branch ? ` · ${e.branch}` : ''}{e.active ? '' : ' (access removed)'}</option>);
    return <li key={row.key}>
      <div className="db-import-who"><b>{row.name}</b><span className="muted small">{item.who === 'new' ? 'New' : person && person.name !== row.name ? `Updates ${person.name}` : person?.branch ?? ''}</span></div>
      {item.twice && <p className="small db-field-error">Listed more than once in the file. Tick the value that is right.</p>}
      {item.asked && <label className="db-import-ask"><span className={item.who === null ? 'db-field-error' : 'muted'}>{item.maybe.length === 1 ? `Is this ${data.employees.find((e) => e.id === item.maybe[0])!.name}?` : 'Who is this?'}</span>
        <select value={item.who ?? ''} disabled={busy} onChange={(e) => { const v = e.target.value; setWhos({ ...whos, [row.key]: v === '' ? null : v === 'new' || v === 'skip' ? v : Number(v) }); }}>
          <option value="">Choose…</option>
          {known(data.employees.filter((e) => item.maybe.includes(e.id)))}
          <option value="new">Someone new</option>
          <option value="skip">Leave out</option>
          <optgroup label="Someone else on the team">{known(others)}</optgroup>
        </select></label>}
      {changes.map((c) => <label key={c.field} className="check db-import-change">
        <input type="checkbox" checked={ticked(item, c)} disabled={busy} onChange={(e) => tick(item, c, e.target.checked)} />
        <span className="muted"><span className="sr-only">{row.name}: </span>{FIELD_LABEL[c.field]}</span>
        <span className="db-num">{c.from ? <><span className="sr-only">from </span><s className="muted">{c.from}</s></> : <span className="muted">Not set</span>}<span aria-hidden="true"> → </span><span className="sr-only"> to </span>{c.to}
          {c.warning && <span className="small db-field-error">{c.warning}</span>}</span>
      </label>)}
      {boxes.map((f) => <Fix key={f} row={row} field={f} message={issues.find((i) => i.field === f)?.message} sites={ctx.sites as Site[]} busy={busy} onChange={(v) => fix(row, f, v)} />)}
    </li>;
  };

  return <Dialog label="Check the file" onClose={onClose} dismissible={!busy}>
    <div className="dialog-form db-dialog-wide db-import-review">
      {heading('Check the file')}
      <p className="muted small">{file.name} · {count(items.length, 'person', 'people')}{same > 0 && ` · ${same} already up to date`}</p>
      <label className="db-import-month">Salaries are for<input type="month" value={month} disabled={busy} onChange={(e) => { if (e.target.value) { setMonth(e.target.value); setTicks({}); } }} /></label>
      <div className="db-import-list">
        {look.length > 0 && <section><h3 className="db-subhead">Check these · {look.length}</h3><ul>{look.map(card)}</ul></section>}
        {changing.length > 0 && <section><h3 className="db-subhead">Changes · {changing.length}</h3><ul>{changing.map(card)}</ul></section>}
        {quietNew.length > 0 && <section><h3 className="db-subhead">Not on the team yet · {quietNew.length}</h3><p className="small muted">{quietNew.map((i) => i.row.name).join(', ')}</p></section>}
        {!look.length && !changing.length && !quietNew.length && <p className="muted">Everything in this file already matches your team for {monthLabel(month)}.</p>}
      </div>
      {file.unread.length > 0 && <p className="muted small">Columns not read: {file.unread.slice(0, 6).join(', ')}{file.unread.length > 6 && ` and ${file.unread.length - 6} more`}.</p>}
      {file.nameless > 0 && <p className="muted small">{count(file.nameless, 'row has', 'rows have')} no name and {file.nameless === 1 ? 'was' : 'were'} left out.</p>}
      {toFix > 0 && <p className="muted small">{count(toFix, 'thing')} still to fix. Anything you don’t fix is left out.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {chosen.length > 0 || !newcomers.length
        ? <button type="button" className="btn primary" disabled={busy || !chosen.length || data.month !== month} onClick={() => void save()}>{busy ? 'Saving…' : `Save ${count(chosen.length, 'change')}`}</button>
        : <button type="button" className="btn primary" disabled={busy} onClick={addNew}>Add {count(newcomers.length, 'new person', 'new people')}</button>}
      <button type="button" className="btn secondary" disabled={busy} onClick={() => { setFile(null); setError(null); }}>Choose another file</button>
    </div>
  </Dialog>;
}
