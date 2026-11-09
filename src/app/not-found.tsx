import Link from 'next/link';

export default function NotFound() {
  return <div className="mx-auto mt-12 max-w-sm p-6"><div className="card"><h1 className="text-xl">Page not found</h1><p className="muted">Let’s get you back to your day.</p><Link className="btn primary" href="/">Back to home</Link></div></div>;
}
