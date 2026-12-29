import { useId, useRef, useState, type CSSProperties } from 'react';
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
  const rail = useRef<HTMLDivElement>(null);
  const previewCount = sorted.length > 4 ? 3 : sorted.length;
  const rest = sorted.length - previewCount;

  function toggle() {
    if (rail.current) rail.current.scrollLeft = 0;
    setOpen(!open);
  }

  if (!sorted.length) return <div />;
  return <div className="avatar-stack" data-open={open || undefined}>
    <div ref={rail} id={railId} className="roster-rail" role="group" aria-label="Employees" inert={!open}>
      {sorted.map((person, index) => <button type="button" className="roster-person" key={person.id}
        data-preview={index < previewCount || undefined} aria-label={person.name + (working(person) ? ', at work' : '')}
        onClick={() => onSelect(person)} style={{
          '--index': index, '--packed': `${Math.min(index, previewCount) * 25}px`,
          '--delay': `${Math.min(index, 3) * 22}ms`, zIndex: sorted.length - index,
        } as CSSProperties}>
        <span className={`avatar${working(person) ? ' is-on' : ''}`} aria-hidden="true">{initialsOf(person.name)}</span>
        <span className="roster-name">{person.name}</span>
      </button>)}
    </div>
    <button type="button" className="roster-toggle" aria-controls={railId} aria-expanded={open}
      aria-label={open ? 'Collapse employee list' : `Show all ${sorted.length} employees`} onClick={toggle}>
      {open ? <Icon name="close" size={18} /> : rest > 0 && <span className="avatar is-more">+{rest}</span>}
    </button>
  </div>;
}
