/**
 * Studio99 has two addresses, each with its own sign-in and session: dashboard.<domain> for owners and managers (the
 * dashboard only) and app.<domain> for the staff app, including its management screens. The Worker sends a page asked
 * for on the wrong address to the right one (DASHBOARD_HOSTS and APP_HOSTS in wrangler.jsonc). Anywhere else, such as
 * local development or a preview, both live on one address.
 */

/** The address of an app page as seen from the dashboard: on app.<domain> when the dashboard runs on dashboard.<domain>. */
export function appHref(path: string): string {
  if (typeof window === 'undefined') return path;
  const { protocol, hostname } = window.location;
  return hostname.startsWith('dashboard.') ? `${protocol}//app.${hostname.slice('dashboard.'.length)}${path}` : path;
}
