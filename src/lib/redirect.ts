// Once you have your own domain (PUBLIC_URL), send visitors on the old railway.app address
// (or yourdomain.co.uk when PUBLIC_URL is www.yourdomain.co.uk) to it,
// so Google only sees one copy of the site. /api/ is left alone (Railway's health check uses it).
export function canonicalRedirect(publicUrl: string, host: string | undefined, method: string, originalUrl: string): string | null {
  if (!publicUrl || !host || (method !== 'GET' && method !== 'HEAD')) return null;
  if (originalUrl.startsWith('/api/')) return null;
  const want = new URL(publicUrl).host.toLowerCase();
  const got = host.toLowerCase();
  if (got === want) return null;
  // the old railway.app address, or the same domain with/without "www."
  const sameSite = got.replace(/^www\./, '') === want.replace(/^www\./, '');
  if (!got.endsWith('.up.railway.app') && !sameSite) return null;
  return publicUrl + originalUrl;
}
