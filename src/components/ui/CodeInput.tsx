'use client';

import { useState } from 'react';

/**
 * A row of digit boxes over one real input, so the keyboard, paste and screen readers treat it as a single field.
 * The boxes and the digit that drops in follow OpenSourceUI's boxed OTP input (https://opensourceui.in).
 */
export default function CodeInput({ value, length, label, invalid, disabled, onChange }: {
  value: string;
  length: number;
  label: string;
  invalid?: boolean;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const [focused, setFocused] = useState(false);
  const caret = Math.min(value.length, length - 1);
  return <div className="code-boxes" data-invalid={invalid || undefined} style={{ gridTemplateColumns: `repeat(${length}, minmax(0, 1fr))` }}>
    {Array.from({ length }, (_, i) => <span key={i} aria-hidden="true" data-filled={i < value.length || undefined} data-active={(focused && i === caret) || undefined}>
      {value[i] !== undefined && <b key={value[i]}>{value[i]}</b>}
    </span>)}
    <input type="text" inputMode="numeric" autoComplete="off" aria-label={label} aria-invalid={invalid || undefined} pattern={`[0-9]{${length}}`} title={`${length} digits`}
      required disabled={disabled} maxLength={length} value={value} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
      onChange={(event) => onChange(event.target.value.replace(/\D/g, '').slice(0, length))} />
  </div>;
}
