import { useId, useState, type CSSProperties } from 'react';
import Icon from '../Icon';

export const initialsOf = (name: string) => name.split(' ').filter(Boolean).map((part) => part[0]).slice(0, 2).join('').toUpperCase();

export default function AvatarStack<T extends { id: number; name: string }>({ people, working, onSelect }: {
  people: T[];
  working: (person: T) => boolean;
  onSelect: (person: T) => void;
}) {
  const [open, setOpen] = useState(false);
  const railId = useId();
  const sorted = [...people].sort((a, b) => Number(working(b)) - Number(working(a)));
  const shown = sorted.length > 4 ? sorted.slice(0, 3) : sorted;
  const rest = sorted.length - shown.length;
  const avatar = (person: T) => <span aria-hidden="true" className={`avatar${working(person) ? ' is-on' : ''}`}>{initialsOf(person.name)}</span>;

  if (!sorted.length) return <div />;
  return <div className="avatar-stack" data-open={open || undefined}>
    <button type="button" className="roster-toggle" aria-controls={railId} aria-expanded={open}
      aria-label={open ? 'Collapse employee list' : `Show all ${sorted.length} employees`} onClick={() => setOpen(!open)}>
      {open ? <Icon name="close" size={18} /> : <>
        {shown.map((person, index) => <span className="roster-preview" key={person.id} style={{ zIndex: shown.length - index }}>{avatar(person)}</span>)}
        {rest > 0 && <span className="roster-preview"><span className="avatar is-more">+{rest}</span></span>}
      </>}
    </button>
    <div id={railId} hidden={!open} className="roster-rail" role="group" aria-label="Employees">
      {open && sorted.map((person, index) => <button type="button" className="roster-person" key={person.id}
        aria-label={person.name + (working(person) ? ', at work' : '')} onClick={() => onSelect(person)}
        style={{ '--start': `${Math.min(index, 3) * 38 - index * 76}px`, '--delay': `${Math.min(index, 4) * 10}ms`, zIndex: sorted.length - index } as CSSProperties}>
        {avatar(person)}<span className="roster-name">{person.name}</span>
      </button>)}
    </div>
  </div>;
}
