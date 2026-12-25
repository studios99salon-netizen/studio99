import type { CSSProperties, ReactNode } from 'react';

export interface PillOption<T extends string> { value: T; label: ReactNode; count?: number }

/** Equal slots in a grey pill with one white capsule that slides to the chosen slot. */
export default function PillSwitch<T extends string>({ label, options, value, onChange, small = false }: {
  label: string;
  options: PillOption<T>[];
  value: T;
  onChange: (value: T) => void;
  small?: boolean;
}) {
  const index = Math.max(0, options.findIndex((option) => option.value === value));
  return <div className={`pill-switch${small ? ' small-switch' : ''}`} role="group" aria-label={label} style={{ '--slots': options.length, '--slot': index } as CSSProperties}>
    <i className="pill-switch-thumb" aria-hidden="true" />
    {options.map((option) => <button key={option.value} type="button" aria-pressed={option.value === value} onClick={() => onChange(option.value)}>
      {option.label}{option.count !== undefined && <b>{option.count}</b>}
    </button>)}
  </div>;
}
