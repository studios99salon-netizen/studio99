/**
 * iphone.salon99.studio is for iPhones. The page itself turns other devices away (src/theme-script.ts); this keeps them
 * from signing in or reading anything through that address either. An iPhone asking for desktop sites calls itself a
 * Macintosh, so Apple's names pass here. A browser can lie about its name: sign-in is what protects the records.
 */
export function refusedDevice(request: Request): Response | null {
  const { hostname, pathname } = new URL(request.url);
  if (!hostname.startsWith('iphone.') || hostname.endsWith('.localhost') || !pathname.startsWith('/api/')) return null;
  if (/iPhone|iPod|iPad|Macintosh/.test(request.headers.get('User-Agent') ?? '')) return null;
  return Response.json({ error: 'Use an Apple device to open Studio99 at this address.' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
}
