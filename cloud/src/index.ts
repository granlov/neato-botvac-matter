// Dammsugaren: tar emot robotens egna kartor via ESP32:n i roboten, ritar en
// snygg bild, sparar historik i D1 och skickar en ntfy-notis med kartan.
//
//   POST /api/upload        ESP32:n (Bearer DEVICE_TOKEN), robotens tar.gz
//   GET  /                  kartsidan (bakom Cloudflare Access)
//   GET  /runs/<id>.png     en karta (bakom Cloudflare Access)
//   GET  /icon.svg          ikon för hemskärmen

import { verifyAccess } from './access';
import { ICON_SVG, renderPage, type RunRow } from './page';
import { renderMap } from './render';
import { parseRobotUpload } from './upload';

export interface Env {
  DB: D1Database;
  DEVICE_TOKEN: string;
  NTFY_TOPIC?: string;
  NTFY_SERVER?: string;
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
  /** Only for `wrangler dev`: skip the Access check locally. */
  DEV_SKIP_ACCESS?: string;
}

const MAX_UPLOAD = 20 * 1024 * 1024;
const MAX_RAW_KEEP = 1_800_000; // D1 rows are limited to 2 MB
const KEEP_RUNS = 365;

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
};

function timingSafeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a), eb = new TextEncoder().encode(b);
  if (ea.length !== eb.length) return false;
  let diff = 0;
  for (let i = 0; i < ea.length; i++) diff |= ea[i] ^ eb[i];
  return diff === 0;
}

function toMs(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v < 1e12 ? v * 1000 : v;
  if (typeof v === 'string' && v) {
    const t = Date.parse(v);
    return Number.isNaN(t) ? null : t;
  }
  return null;
}

async function notify(env: Env, run: { id: string; coverage: number | null }, png: Uint8Array, origin: string) {
  if (!env.NTFY_TOPIC) return false;
  const server = env.NTFY_SERVER || 'https://ntfy.sh';
  const message = run.coverage != null
    ? `Städade ${Math.round(run.coverage * 100)} % av golvet. Tryck för att se alla kartor.`
    : 'Tryck för att se alla kartor.';
  // Headers must be ASCII, so Swedish text goes in the query string.
  const q = new URLSearchParams({
    title: 'Dammsugaren är klar',
    message,
    filename: 'karta.png',
    click: origin + '/',
    tags: 'sparkles',
  });
  const res = await fetch(`${server}/${encodeURIComponent(env.NTFY_TOPIC)}?${q}`, { method: 'PUT', body: png });
  if (!res.ok) console.error('ntfy failed', res.status, await res.text());
  return res.ok;
}

async function handleUpload(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const auth = req.headers.get('authorization') ?? '';
  if (!env.DEVICE_TOKEN || !timingSafeEqual(auth, `Bearer ${env.DEVICE_TOKEN}`)) return json({ error: 'unauthorized' }, 401);
  const len = Number(req.headers.get('content-length') ?? 0);
  if (len > MAX_UPLOAD) return json({ error: 'too large' }, 413);
  const body = new Uint8Array(await req.arrayBuffer());
  if (body.length === 0 || body.length > MAX_UPLOAD) return json({ error: 'bad size' }, 400);

  const now = Date.now();
  const serialHeader = req.headers.get('x-neato-serial')?.slice(0, 64) ?? null;
  const jobHeader = req.headers.get('x-neato-job')?.slice(0, 128) ?? null;

  let parsed;
  try {
    parsed = await parseRobotUpload(body);
  } catch {
    parsed = null;
  }

  if (!parsed || (!parsed.floorMap && !parsed.runMap)) {
    // Not a map we understand (yet). Keep it so we can learn the format.
    await env.DB.prepare(
      'INSERT INTO raw_uploads (received_at, robot_serial, job_id, size, files, body) VALUES (?, ?, ?, ?, ?, ?)',
    ).bind(now, serialHeader, jobHeader, body.length, JSON.stringify(parsed?.files ?? []),
      body.length <= MAX_RAW_KEEP ? body : null).run();
    return json({ stored: 'raw', files: parsed?.files ?? [] }, 202);
  }

  const manifest = (parsed.manifest ?? {}) as { robot_serial?: string; run?: Record<string, unknown> };
  const runInfo = manifest.run ?? {};
  const id = String(runInfo.id ?? jobHeader ?? crypto.randomUUID()).slice(0, 128);
  const serial = (manifest.robot_serial ?? serialHeader ?? null)?.slice(0, 64) ?? null;

  const map = await renderMap(parsed.floorMap, parsed.runMap);
  const startedAt = toMs(runInfo.started_at ?? runInfo.start);
  const endedAt = toMs(runInfo.ended_at ?? runInfo.end);

  // The robot can upload the same run more than once (during and after the
  // run). Keep the newest map, notify once.
  const existing = await env.DB.prepare('SELECT notified FROM runs WHERE id = ?').bind(id).first<{ notified: number }>();
  await env.DB.prepare(
    `INSERT INTO runs (id, robot_serial, received_at, started_at, ended_at, coverage, width, height, map_png, floor_png, run_png, manifest, notified)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
     ON CONFLICT(id) DO UPDATE SET received_at=excluded.received_at, started_at=excluded.started_at,
       ended_at=excluded.ended_at, coverage=excluded.coverage, width=excluded.width, height=excluded.height,
       map_png=excluded.map_png, floor_png=excluded.floor_png, run_png=excluded.run_png, manifest=excluded.manifest`,
  ).bind(id, serial, now, startedAt, endedAt, map.coverage, map.width, map.height, map.png,
    parsed.floorMap ?? null, parsed.runMap ?? null, JSON.stringify(parsed.manifest ?? null)).run();

  const origin = new URL(req.url).origin;
  if (!existing?.notified) {
    ctx.waitUntil((async () => {
      // ntfy.sh can rate-limit shared Cloudflare IPs; retry a few times.
      for (const wait of [0, 2000, 6000]) {
        if (wait) await new Promise((r) => setTimeout(r, wait));
        try {
          if (await notify(env, { id, coverage: map.coverage }, map.png, origin)) {
            await env.DB.prepare('UPDATE runs SET notified = 1 WHERE id = ?').bind(id).run();
            return;
          }
        } catch (e) {
          console.error('ntfy error', String(e));
        }
      }
    })());
  }
  ctx.waitUntil(env.DB.prepare(
    'DELETE FROM runs WHERE id NOT IN (SELECT id FROM runs ORDER BY received_at DESC LIMIT ?)',
  ).bind(KEEP_RUNS).run());

  return json({ id, coverage: map.coverage, width: map.width, height: map.height }, 201);
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);

    if (url.pathname === '/api/upload' && req.method === 'POST') return handleUpload(req, env, ctx);
    if (url.pathname === '/icon.svg')
      return new Response(ICON_SVG, { headers: { 'content-type': 'image/svg+xml', 'cache-control': 'public, max-age=86400' } });

    if (req.method !== 'GET') return json({ error: 'not found' }, 404);
    const user = env.DEV_SKIP_ACCESS === '1' ? 'dev' : await verifyAccess(req, env.ACCESS_TEAM_DOMAIN, env.ACCESS_AUD);
    if (!user) return new Response('Logga in via Cloudflare Access.', { status: 403 });

    if (url.pathname === '/') {
      const { results } = await env.DB.prepare(
        'SELECT id, received_at, started_at, ended_at, coverage FROM runs ORDER BY COALESCE(ended_at, received_at) DESC LIMIT 60',
      ).all<RunRow>();
      return new Response(renderPage(results), {
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
          'content-security-policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'", ...SECURITY_HEADERS },
      });
    }

    const m = url.pathname.match(/^\/runs\/([^/]+)\.png$/);
    if (m) {
      const row = await env.DB.prepare('SELECT map_png FROM runs WHERE id = ?')
        .bind(decodeURIComponent(m[1])).first<{ map_png: ArrayBuffer | number[] }>();
      if (!row) return new Response('Hittades inte', { status: 404 });
      // D1 returns BLOBs as an array of numbers.
      const png = row.map_png instanceof ArrayBuffer ? new Uint8Array(row.map_png) : Uint8Array.from(row.map_png);
      return new Response(png, {
        headers: { 'content-type': 'image/png', 'cache-control': 'private, max-age=86400', ...SECURITY_HEADERS },
      });
    }

    return new Response('Hittades inte', { status: 404 });
  },
} satisfies ExportedHandler<Env>;
