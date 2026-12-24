import Wordmark from './Wordmark';

/** Shared by the root route and session gates before we know which screen to show. */
export default function SessionLoading() {
  return <div role="status" aria-label="Opening Studio 99"
    style={{ minHeight: '100svh', display: 'grid', placeItems: 'center', background: 'var(--bg, #f4f3ef)' }}>
    <Wordmark />
  </div>;
}
