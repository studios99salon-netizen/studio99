/**
 * The hero opens on its empty paper-coloured card, so that is what shows while the page arrives. Without this file
 * the app's own loading screen (the workspace skeleton, ../loading.tsx) would flash here first.
 */
export default function WelcomeLoading() {
  return <div style={{ minHeight: '100svh', background: '#f8f6f1' }} />;
}
