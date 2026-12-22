// Verify the Cloudflare Access JWT that Access adds in front of the Worker.
// Access already blocks anyone without a login; this check makes sure the
// Worker never serves maps if it is ever reached without Access in front.

interface Jwk { kid: string; kty: string; n: string; e: string; alg?: string }

let certCache: { keys: Jwk[]; at: number } | null = null;

const b64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function certs(teamDomain: string): Promise<Jwk[]> {
  if (certCache && Date.now() - certCache.at < 3600_000) return certCache.keys;
  const res = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error('could not load Access certs');
  const body = (await res.json()) as { keys: Jwk[] };
  certCache = { keys: body.keys, at: Date.now() };
  return body.keys;
}

export async function verifyAccess(req: Request, teamDomain: string, aud: string): Promise<string | null> {
  const token = req.headers.get('Cf-Access-Jwt-Assertion');
  if (!token || !teamDomain || !aud) return null;
  const [h, p, s] = token.split('.');
  if (!h || !p || !s) return null;
  try {
    const header = JSON.parse(new TextDecoder().decode(b64url(h))) as { kid: string; alg: string };
    if (header.alg !== 'RS256') return null;
    const jwk = (await certs(teamDomain)).find((k) => k.kid === header.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey(
      'jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'],
    );
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64url(s), new TextEncoder().encode(`${h}.${p}`));
    if (!ok) return null;
    const claims = JSON.parse(new TextDecoder().decode(b64url(p))) as { aud: string | string[]; exp: number; email?: string };
    const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!auds.includes(aud) || claims.exp * 1000 < Date.now()) return null;
    return claims.email ?? 'okänd';
  } catch {
    return null;
  }
}
