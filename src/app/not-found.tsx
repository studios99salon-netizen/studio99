/* Next adds this page's styles to every other page, so it carries its own instead of importing the app's stylesheet. */
const text = { margin: 0, fontFamily: 'system-ui, sans-serif', color: '#111110' };

export default function NotFound() {
  return <main style={{ display: 'grid', justifyItems: 'start', gap: 16, maxWidth: 384, margin: '48px auto 0', padding: 24 }}>
    <h1 style={{ ...text, fontSize: '1.5rem', fontWeight: 500 }}>Page not found</h1>
    <p style={{ ...text, color: '#5e5e5e' }}>Let’s get you back to your day.</p>
    {/* A full page load: the address may belong to the app or to the dashboard. */}
    <a href="/" style={{ ...text, display: 'inline-flex', alignItems: 'center', minHeight: 52, padding: '0 24px', borderRadius: 999, background: '#111110', color: '#fcfcfb', textDecoration: 'none' }}>Back to home</a>
  </main>;
}
