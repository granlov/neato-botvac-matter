// Dammsugaren: tar emot robotens egna kartor via ESP32:n i roboten, ritar en
// snygg bild, sparar historik i D1 och skickar en ntfy-notis med kartan.
//
//   POST /api/upload        ESP32:n (Bearer DEVICE_TOKEN), robotens tar.gz
//   POST /api/event         ESP32:n (Bearer DEVICE_TOKEN), fel, låg batterinivå, klar
//                           Header "X-Test: 1" skickar notisen till testkanalen.
//   GET  /                  städhistorik med kartor (bakom Cloudflare Access)
//   GET  /runs/<id>.png     en karta (bakom Cloudflare Access)
//   POST /api/maintenance   "Klart" för ett underhåll (bakom Cloudflare Access)
//   GET  /icon.svg          ikon för hemskärmen

import { verifyAccess } from './access';
import { noticeFor, parseEvent } from './events';
import { loadStates, markDone, toRemind } from './maintenance';
import { APP_JS } from './app-js';
import { ICON_SVG, mergeHistory, renderPage, renderRunPage, type RunRow, type SessionRow } from './page';
import { renderMap } from './render';
import { parseRobotUpload } from './upload';

export interface Env {
  DB: D1Database;
  DEVICE_TOKEN: string;
  NTFY_TOPIC?: string;
  /** Tests (header X-Test: 1) go here, never to the family's topic. */
  NTFY_TEST_TOPIC?: string;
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

const CSP = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'";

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

interface NtfyMessage {
  title: string;
  message: string;
  tags: string;
  priority?: 'default' | 'high';
  click: string;
  image?: Uint8Array;
}

function topicFor(req: Request, env: Env): string | undefined {
  return req.headers.get('x-test') === '1' ? env.NTFY_TEST_TOPIC : env.NTFY_TOPIC;
}

async function sendNtfy(env: Env, topic: string | undefined, msg: NtfyMessage): Promise<boolean> {
  if (!topic) return false;
  const server = env.NTFY_SERVER || 'https://ntfy.sh';
  // Headers must be ASCII, so Swedish text goes in the query string.
  const q = new URLSearchParams({ title: msg.title, message: msg.message, click: msg.click });
  if (msg.tags) q.set('tags', msg.tags);
  if (msg.priority === 'high') q.set('priority', 'high');
  if (msg.image) q.set('filename', 'karta.png');
  const url = `${server}/${encodeURIComponent(topic)}?${q}`;
  // ntfy.sh can rate-limit shared Cloudflare IPs; retry a few times.
  for (const wait of [0, 2000, 6000]) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    try {
      const res = msg.image ? await fetch(url, { method: 'PUT', body: msg.image }) : await fetch(url, { method: 'POST' });
      if (res.ok) return true;
      console.error('ntfy failed', res.status, await res.text());
    } catch (e) {
      console.error('ntfy error', String(e));
    }
  }
  return false;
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
    const topic = topicFor(req, env);
    const minutes = startedAt && endedAt && endedAt > startedAt ? Math.round((endedAt - startedAt) / 60_000) : null;
    const coverage = map.coverage != null ? `${Math.round(map.coverage * 100)} % av golvet` : null;
    const message = coverage && minutes ? `Klar. ${coverage} på ${minutes} min.` : coverage ? `Klar. ${coverage}.` : 'Klar.';
    ctx.waitUntil((async () => {
      if (await sendNtfy(env, topic, { title: 'Dammsugaren', message, tags: '', click: origin + '/', image: map.png }))
        await env.DB.prepare('UPDATE runs SET notified = 1 WHERE id = ?').bind(id).run();
    })());
  }
  ctx.waitUntil(env.DB.prepare(
    'DELETE FROM runs WHERE id NOT IN (SELECT id FROM runs ORDER BY received_at DESC LIMIT ?)',
  ).bind(KEEP_RUNS).run());

  return json({ id, coverage: map.coverage, width: map.width, height: map.height }, 201);
}

const QUIET_MS: Record<string, number> = { done: 10 * 60_000 };
const DEFAULT_QUIET_MS = 30 * 60_000;

async function handleEvent(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const auth = req.headers.get('authorization') ?? '';
  if (!env.DEVICE_TOKEN || !timingSafeEqual(auth, `Bearer ${env.DEVICE_TOKEN}`)) return json({ error: 'unauthorized' }, 401);
  if (Number(req.headers.get('content-length') ?? 0) > 4096) return json({ error: 'too large' }, 413);
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'bad json' }, 400);
  }
  const ev = parseEvent(body);
  if (!ev) return json({ error: 'unknown event' }, 400);
  const test = req.headers.get('x-test') === '1';
  const now = Date.now();

  // Cleanings go into the history, with or without a map (tests excluded).
  if (!test && (ev.type === 'session' || (ev.type === 'done' && ev.minutes))) {
    const endedAt = Math.floor(now / 60_000) * 60_000;
    await env.DB.prepare('INSERT OR IGNORE INTO sessions (ended_at, minutes, started_from_home) VALUES (?, ?, ?)')
      .bind(endedAt, ev.minutes, ev.type === 'done' ? 1 : 0).run();
  }

  // After a cleaning: remind about maintenance that is due (max once a week each).
  const origin = new URL(req.url).origin;
  if (!test && (ev.type === 'session' || ev.type === 'done')) {
    ctx.waitUntil((async () => {
      for (const st of toRemind(await loadStates(env.DB, now), now)) {
        if (await sendNtfy(env, env.NTFY_TOPIC, { title: 'Dammsugaren', message: st.item.notice, tags: '', click: origin + '/' }))
          await env.DB.prepare('UPDATE maintenance SET reminded_at = ? WHERE item = ?').bind(now, st.item.id).run();
      }
    })());
  }

  const notice = noticeFor(ev);
  if (!notice) return json({ sent: false, reason: 'history only' }, 202);
  const key = (test ? 'test:' : '') + notice.key;

  // One notice per key within the quiet period, so a stuck robot or a
  // flapping battery reading does not spam the family.
  const last = await env.DB.prepare('SELECT sent_at FROM notices WHERE key = ?').bind(key).first<{ sent_at: number }>();
  if (last && now - last.sent_at < (QUIET_MS[notice.key] ?? DEFAULT_QUIET_MS)) return json({ sent: false, reason: 'quiet' });
  await env.DB.prepare('INSERT INTO notices (key, sent_at) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET sent_at = excluded.sent_at')
    .bind(key, now).run();

  ctx.waitUntil(sendNtfy(env, topicFor(req, env), { ...notice, click: origin + '/' }));
  return json({ sent: true, title: notice.title }, 202);
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);

    if (url.pathname === '/api/upload' && req.method === 'POST') return handleUpload(req, env, ctx);
    if (url.pathname === '/api/event' && req.method === 'POST') return handleEvent(req, env, ctx);
    if (url.pathname === '/app.js')
      return new Response(APP_JS, { headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'public, max-age=300' } });
    if (url.pathname === '/icon.svg')
      return new Response(ICON_SVG, { headers: { 'content-type': 'image/svg+xml', 'cache-control': 'public, max-age=86400' } });

    const user = env.DEV_SKIP_ACCESS === '1' ? 'dev' : await verifyAccess(req, env.ACCESS_TEAM_DOMAIN, env.ACCESS_AUD);
    if (!user) return new Response('Logga in via Cloudflare Access.', { status: 403 });

    // "Klart" on the page. The custom header can't be sent cross-site without
    // CORS, which stops other sites from posting here with the login cookie.
    if (url.pathname === '/api/maintenance' && req.method === 'POST') {
      if (req.headers.get('x-requested-with') !== 'fetch') return json({ error: 'forbidden' }, 403);
      const body = (await req.json().catch(() => null)) as { item?: unknown } | null;
      if (typeof body?.item !== 'string' || !(await markDone(env.DB, body.item, Date.now()))) return json({ error: 'unknown item' }, 400);
      return json({ ok: true });
    }

    if (req.method !== 'GET') return json({ error: 'not found' }, 404);

    if (url.pathname === '/') {
      const [runs, sessions] = await Promise.all([
        env.DB.prepare('SELECT id, received_at, started_at, ended_at, coverage FROM runs ORDER BY COALESCE(ended_at, received_at) DESC LIMIT 60').all<RunRow>(),
        env.DB.prepare('SELECT ended_at, minutes FROM sessions ORDER BY ended_at DESC LIMIT 120').all<SessionRow>(),
      ]);
      const upkeep = await loadStates(env.DB, Date.now());
      return new Response(renderPage(mergeHistory(runs.results, sessions.results).slice(0, 60), upkeep), {
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
          'content-security-policy': CSP, ...SECURITY_HEADERS },
      });
    }

    const detail = url.pathname.match(/^\/run\/([^/]+)$/);
    if (detail) {
      const id = decodeURIComponent(detail[1]);
      const row = await env.DB.prepare('SELECT id, received_at, started_at, ended_at, coverage FROM runs WHERE id = ?').bind(id).first<RunRow>();
      if (!row) return new Response('Hittades inte', { status: 404 });
      const near = await env.DB.prepare('SELECT ended_at, minutes FROM sessions WHERE ended_at BETWEEN ? AND ?')
        .bind((row.ended_at ?? row.received_at) - 20 * 60_000, (row.ended_at ?? row.received_at) + 20 * 60_000).all<SessionRow>();
      const [entry] = mergeHistory([row], near.results);
      return new Response(renderRunPage(entry), {
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': CSP, ...SECURITY_HEADERS },
      });
    }

    // The robot's own map images, for the browser to draw.
    const raw = url.pathname.match(/^\/runs\/([^/]+)\/(floor|run)\.png$/);
    if (raw) {
      const col = raw[2] === 'floor' ? 'floor_png' : 'run_png';
      const row = await env.DB.prepare(`SELECT ${col} AS png FROM runs WHERE id = ?`)
        .bind(decodeURIComponent(raw[1])).first<{ png: ArrayBuffer | number[] | null }>();
      if (!row?.png) return new Response('Hittades inte', { status: 404 });
      const png = row.png instanceof ArrayBuffer ? new Uint8Array(row.png) : Uint8Array.from(row.png);
      return new Response(png, { headers: { 'content-type': 'image/png', 'cache-control': 'private, max-age=31536000, immutable', ...SECURITY_HEADERS } });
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
