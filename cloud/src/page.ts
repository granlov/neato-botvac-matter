// The map page: latest cleaning first, history below. Swedish, system fonts,
// light and dark mode, no external resources.

export interface RunRow {
  id: string;
  received_at: number;
  started_at: number | null;
  ended_at: number | null;
  coverage: number | null;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const TZ = 'Europe/Stockholm';

function dayLabel(ms: number, now = Date.now()): string {
  const d = (t: number) => new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, dateStyle: 'short' }).format(t);
  if (d(ms) === d(now)) return 'I dag';
  if (d(ms) === d(now - 86_400_000)) return 'I går';
  const s = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' }).format(ms);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const clock = (ms: number) => new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, timeStyle: 'short' }).format(ms);

function details(r: RunRow): string {
  const parts: string[] = [];
  if (r.coverage != null) parts.push(`${Math.round(r.coverage * 100)} % av golvet`);
  if (r.started_at && r.ended_at && r.ended_at > r.started_at) {
    const min = Math.round((r.ended_at - r.started_at) / 60_000);
    parts.push(min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`);
  }
  return parts.join(' · ');
}

const when = (r: RunRow) => r.ended_at ?? r.received_at;

export function renderPage(runs: RunRow[]): string {
  const [latest, ...older] = runs;
  const body = latest
    ? `
    <section class="hero">
      <p class="eyebrow">Senaste städningen</p>
      <h2>${esc(dayLabel(when(latest)))} ${esc(clock(when(latest)))}</h2>
      <p class="meta">${esc(details(latest))}</p>
      <a href="/runs/${encodeURIComponent(latest.id)}.png"><img src="/runs/${encodeURIComponent(latest.id)}.png" alt="Karta över senaste städningen"></a>
      <ul class="legend">
        <li><i class="c"></i>Städat</li><li><i class="f"></i>Inte städat</li><li><i class="d"></i>Laddstation</li>
      </ul>
    </section>
    ${older.length ? `<h3>Tidigare</h3><div class="grid">${older
      .map((r) => `<a class="tile" href="/runs/${encodeURIComponent(r.id)}.png">
          <img loading="lazy" src="/runs/${encodeURIComponent(r.id)}.png" alt="">
          <span><b>${esc(dayLabel(when(r)))}</b> ${esc(clock(when(r)))}</span>
          <small>${esc(details(r))}</small></a>`)
      .join('')}</div>` : ''}`
    : `<section class="empty"><h2>Inga kartor än</h2><p>Kartan dyker upp här efter nästa städning.</p></section>`;

  return `<!doctype html>
<html lang="sv"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Dammsugaren">
<link rel="apple-touch-icon" href="/icon.svg">
<link rel="icon" href="/icon.svg">
<title>Dammsugaren</title>
<style>
:root{--bg:#f5f5f7;--card:#fff;--text:#1d1d1f;--sub:#6e6e73;--line:#d2d2d7}
@media (prefers-color-scheme:dark){:root{--bg:#000;--card:#1c1c1e;--text:#f5f5f7;--sub:#98989d;--line:#38383a}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:17px/1.4 -apple-system,BlinkMacSystemFont,"SF Pro Text","Helvetica Neue",sans-serif;-webkit-font-smoothing:antialiased}
main{max-width:880px;margin:0 auto;padding:calc(env(safe-area-inset-top) + 28px) 20px 48px}
h1{font-size:34px;font-weight:700;letter-spacing:-.02em;margin:0 0 20px}
h2{font-size:28px;font-weight:700;letter-spacing:-.015em;margin:2px 0 4px}
h3{font-size:22px;font-weight:600;margin:36px 0 12px}
.eyebrow{margin:0;color:var(--sub);font-size:13px;font-weight:600;text-transform:uppercase;letter-spacing:.04em}
.meta{margin:0 0 16px;color:var(--sub)}
.hero,.empty{background:var(--card);border-radius:22px;padding:22px;box-shadow:0 1px 2px rgba(0,0,0,.04)}
.hero img{display:block;width:100%;height:auto;border-radius:14px;border:1px solid var(--line)}
.legend{display:flex;gap:18px;list-style:none;padding:0;margin:14px 0 0;color:var(--sub);font-size:14px}
.legend i{display:inline-block;width:11px;height:11px;border-radius:3px;margin-right:6px;vertical-align:-1px}
.c{background:#b0d6ff}.f{background:#e8e8ed;border:1px solid var(--line)}.d{background:#ff9f0a;border-radius:50%!important}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:14px}
.tile{display:block;background:var(--card);border-radius:16px;padding:10px;color:inherit;text-decoration:none}
.tile img{width:100%;aspect-ratio:4/3;object-fit:contain;background:#fff;border-radius:10px;border:1px solid var(--line)}
.tile span{display:block;margin-top:8px;font-size:15px}.tile small{color:var(--sub);font-size:13px}
.empty{text-align:center;padding:48px 22px}.empty p{color:var(--sub);margin:6px 0 0}
</style></head>
<body><main><h1>Dammsugaren</h1>${body}</main></body></html>`;
}

export const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 180"><rect width="180" height="180" rx="40" fill="#0a84ff"/><circle cx="90" cy="92" r="52" fill="#fff"/><circle cx="90" cy="92" r="40" fill="#e8f2ff"/><rect x="74" y="56" width="32" height="10" rx="5" fill="#0a84ff"/><circle cx="90" cy="100" r="9" fill="#0a84ff"/></svg>`;
