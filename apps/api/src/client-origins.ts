/** Exact browser origins only; native clients still authenticate normally. */
export function clientOrigins(value: string): string[] {
  const origins = value.split(',').map(s => s.trim());
  if (!origins.length || origins.length > 10) throw new Error('Invalid client-origin configuration');
  for (const origin of origins) {
    let url: URL;
    try { url = new URL(origin); } catch { throw new Error('Invalid client-origin configuration'); }
    if (url.origin !== origin || url.username || url.password || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) throw new Error('Invalid client-origin configuration');
  }
  return [...new Set(origins)];
}
