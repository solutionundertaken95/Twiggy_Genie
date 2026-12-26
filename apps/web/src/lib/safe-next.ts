/** Only allow in-app redirects after login (never `//evil.example` or absolute URLs). */
export function safeNextPath(raw: string | null, fallback = '/restaurants'): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) return fallback;
  return raw;
}
