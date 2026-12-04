/** The Studio 99 name set in the app's own type: the logo wherever the brand appears on its own. */
export default function Wordmark({ className = '' }: { className?: string }) {
  return <span className={`wordmark ${className}`} role="img" aria-label="Studio 99">Studio <b>99</b></span>;
}
