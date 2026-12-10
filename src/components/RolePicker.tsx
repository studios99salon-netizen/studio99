'use client';

import { useId, useMemo, useState, type KeyboardEvent } from 'react';
import useSWR from 'swr';
import { DETAIL_LIMITS, ROLE_GROUPS } from '../employee-details';

type Option = { kind: 'role'; role: string; group: string } | { kind: 'new'; role: string };

/**
 * Picks what someone does at the salon: a searchable list of salon roles by department, plus the roles the owner has
 * added before. Anything not on the list can be typed and kept as a new role; once saved on an employee it is offered
 * for everyone (GET /api/admin/job-titles).
 */
export default function RolePicker({ label = 'Role', value, onChange, disabled, autoFocus }: {
  label?: string; value: string; onChange: (role: string) => void; disabled?: boolean; autoFocus?: boolean;
}) {
  const id = useId();
  const listId = `${id}-roles`;
  const { data } = useSWR<{ custom: string[] }>('/api/admin/job-titles');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const groups = useMemo(() => {
    const all = data?.custom.length ? [{ group: 'Added by you', roles: data.custom }, ...ROLE_GROUPS] : ROLE_GROUPS;
    const q = value.trim().toLowerCase();
    return all.map((g) => ({ group: g.group, roles: q ? g.roles.filter((r) => r.toLowerCase().includes(q) || g.group.toLowerCase().includes(q)) : g.roles }))
      .filter((g) => g.roles.length);
  }, [data, value]);

  const typed = value.trim();
  const exact = groups.some((g) => g.roles.some((r) => r.toLowerCase() === typed.toLowerCase()));
  const options: Option[] = [
    ...groups.flatMap((g) => g.roles.map((role): Option => ({ kind: 'role', role, group: g.group }))),
    ...(typed && !exact ? [{ kind: 'new', role: typed } as Option] : []),
  ];
  const isNew = typed !== '' && !exact && !open;

  const choose = (o: Option) => { onChange(o.role); setOpen(false); };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) { setOpen(true); setActive(0); return; }
      setActive((i) => (options.length ? (i + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length : 0));
    } else if (e.key === 'Enter' && open && options[active]) {
      e.preventDefault(); // pick the role instead of submitting the form
      choose(options[active]);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault(); e.stopPropagation(); // close the list, not the dialog
      setOpen(false);
    }
  };

  let index = -1;
  return <div className="role-picker">
    <label htmlFor={id}>{label}</label>
    <input id={id} role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
      aria-activedescendant={open && options[active] ? `${listId}-${active}` : undefined}
      autoComplete="off" autoFocus={autoFocus} disabled={disabled} maxLength={DETAIL_LIMITS.jobTitle} placeholder="Search or type a role"
      value={value} onFocus={() => { setOpen(true); setActive(0); }} onBlur={() => setOpen(false)} onKeyDown={onKey}
      onChange={(e) => { onChange(e.target.value); setOpen(true); setActive(0); }} />
    {open && options.length > 0 && <ul id={listId} role="listbox" aria-label={`${label} options`} className="role-list">
      {groups.map((g) => <li key={g.group} role="presentation">
        <span className="role-group" aria-hidden="true">{g.group}</span>
        <ul role="group" aria-label={g.group}>{g.roles.map((role) => {
          index += 1;
          const i = index;
          return <li key={role} id={`${listId}-${i}`} role="option" aria-selected={i === active} className={i === active ? 'active' : undefined}
            onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setActive(i)} onClick={() => choose(options[i])}>{role}</li>;
        })}</ul>
      </li>)}
      {typed && !exact && <li id={`${listId}-${options.length - 1}`} role="option" aria-selected={active === options.length - 1}
        className={`role-new${active === options.length - 1 ? ' active' : ''}`} onMouseDown={(e) => e.preventDefault()}
        onMouseEnter={() => setActive(options.length - 1)} onClick={() => choose(options[options.length - 1])}>
        Add “{typed}” as a new role
      </li>}
    </ul>}
    {isNew && <span className="small muted">New role. Once saved, it is offered for everyone.</span>}
  </div>;
}
