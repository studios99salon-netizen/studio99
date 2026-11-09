'use client';

import { useTheme } from '../theme';
import Icon from './Icon';

/** One-tap light/dark switch. The full System/Light/Dark choice lives in Profile. */
export default function ThemeToggle() {
  const { resolved, setTheme } = useTheme();
  const next = resolved === 'dark' ? 'light' : 'dark';
  return <button type="button" className="icon-button filled" onClick={() => setTheme(next)} aria-label={`Switch to ${next} mode`}>
    <Icon name={resolved === 'dark' ? 'sun' : 'moon'} size={20} />
  </button>;
}
