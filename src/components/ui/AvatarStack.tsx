export const initialsOf = (name: string) => name.split(' ').filter(Boolean).map((part) => part[0]).slice(0, 2).join('').toUpperCase();

/** Overlapping tiles for a group of people: those who are `on` come first and in white. */
export default function AvatarStack({ people, max = 4, label }: { people: { id: number; name: string; on: boolean }[]; max?: number; label: string }) {
  const sorted = [...people].sort((a, b) => Number(b.on) - Number(a.on));
  const shown = sorted.slice(0, sorted.length > max ? max - 1 : max);
  const rest = sorted.length - shown.length;
  return <div className="avatar-stack" role="img" aria-label={label}>
    {shown.map((person, i) => <span key={person.id} className={`avatar${person.on ? ' is-on' : ''}`} style={{ zIndex: max - i }}>{initialsOf(person.name)}</span>)}
    {rest > 0 && <span className="avatar is-more">+{rest}</span>}
  </div>;
}
