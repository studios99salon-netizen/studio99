/** Matching silhouettes for the dock and the shortcuts to each workspace. */
const artwork = {
  home: <><path fill="#3159dc" d="M2 10Q2 8 4 7L10 2.8Q12 1.4 14 2.8L20 7Q22 8 22 10V19Q22 22 19 22H5Q2 22 2 19Z"/><path fill="#dce7ff" d="M9 22V16a3 3 0 0 1 6 0v6Z"/></>,
  clock: <><circle cx="12" cy="12" r="10" fill="#137e74"/><path fill="#81e6cf" d="M12 4a8 8 0 0 1 6 13.3L12 12Z"/><path d="M12 6v6l4 3" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></>,
  history: <><rect x="2" y="4" width="20" height="18" rx="4" fill="#cb5938"/><path d="M2 10V8a4 4 0 0 1 4-4h12a4 4 0 0 1 4 4v2Z" fill="#ffab79"/><path stroke="#923e2a" strokeWidth="2" strokeLinecap="round" d="M7 2v4m10-4v4"/><path stroke="white" strokeWidth="2" strokeLinecap="round" d="M7 14h10M7 18h5"/></>,
  clipboard: <><rect x="3" y="3" width="18" height="19" rx="4" fill="#7950ca"/><rect x="8" y="1" width="8" height="6" rx="2" fill="#c7afff"/><path d="m8 14 3 3 5-6" stroke="white" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/></>,
  user: <><circle cx="12" cy="7" r="5" fill="#ed8ea9"/><path fill="#ac3c68" d="M2 19c0-8 20-8 20 0q0 3-3 3H5q-3 0-3-3"/></>,
};

export type WorkspaceName = keyof typeof artwork;

export default function WorkspaceIcon({ name, size = 24 }: { name: WorkspaceName; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none">{artwork[name]}</svg>;
}
