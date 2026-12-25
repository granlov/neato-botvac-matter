// Client-side map renderer, served as /app.js.
//
// The robot's FloorMap/RunMap are small grey-level grids. Drawing them in the
// browser gives smooth, anti-aliased shapes at the screen's full resolution
// and colours that follow light and dark mode, without any server CPU.
//
// Pixel meanings (Neato, see render.ts): FloorMap < 60 floor, > 220 wall;
// RunMap 128 untouched, 100/200 dock marker, anything else driven.

export const APP_JS = String.raw`(() => {
  'use strict';
  const FREE_MAX = 60, WALL_MIN = 220, RUN_BG = 128;
  const cache = new Map();

  function load(url) {
    if (!cache.has(url)) {
      cache.set(url, new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          const c = document.createElement('canvas');
          c.width = img.naturalWidth; c.height = img.naturalHeight;
          const ctx = c.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(img, 0, 0);
          const d = ctx.getImageData(0, 0, c.width, c.height).data;
          const g = new Uint8Array(c.width * c.height);
          for (let i = 0; i < g.length; i++) g[i] = d[i * 4];
          resolve({ w: c.width, h: c.height, g });
        };
        img.onerror = reject;
        img.src = url;
      }));
    }
    return cache.get(url);
  }

  // Masks (0..1) for floor, cleaned, wall edge and furniture, plus the dock.
  function analyse(floor, run) {
    const { w, h } = floor;
    const n = w * h;
    const free = new Float32Array(n), clean = new Float32Array(n), wall = new Float32Array(n), obst = new Float32Array(n);
    let dx = 0, dy = 0, dn = 0;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let i = 0; i < n; i++) {
      const f = floor.g[i];
      const isWall = f > WALL_MIN, isFree = f < FREE_MAX;
      if (isFree) free[i] = 1;
      if (isWall) wall[i] = 1;
      if (run) {
        const r = run.g[i];
        if (r === 100 || r === 200) { dx += i % w; dy += (i / w) | 0; dn++; }
        else if (r !== RUN_BG && !isWall) { clean[i] = 1; free[i] = 1; }
      }
      if (isWall || free[i]) {
        const x = i % w, y = (i / w) | 0;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
    // Wall pixels more than 2 px from floor are furniture or thick walls.
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!wall[i]) continue;
      let near = false;
      for (let yy = Math.max(0, y - 2); yy <= Math.min(h - 1, y + 2) && !near; yy++)
        for (let xx = Math.max(0, x - 2); xx <= Math.min(w - 1, x + 2); xx++)
          if (free[yy * w + xx]) { near = true; break; }
      if (!near) { wall[i] = 0; obst[i] = 1; }
    }
    return { w, h, free: blur(free, w, h), clean: blur(clean, w, h), wall: blur(wall, w, h), obst: blur(obst, w, h),
      dock: dn ? { x: dx / dn, y: dy / dn } : null, box: x1 < 0 ? null : { x0, y0, x1, y1 } };
  }

  // 3x3 box blur: rounds off the robot's stair-stepped pixels.
  function blur(m, w, h) {
    const t = new Float32Array(m.length), o = new Float32Array(m.length);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      t[i] = (m[i] + (x > 0 ? m[i - 1] : 0) + (x < w - 1 ? m[i + 1] : 0)) / 3;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      o[i] = (t[i] + (y > 0 ? t[i - w] : 0) + (y < h - 1 ? t[i + w] : 0)) / 3;
    }
    return o;
  }

  function colors(el) {
    const s = getComputedStyle(el);
    const rgb = (v) => { const m = s.getPropertyValue(v).trim().match(/\d+/g); return m ? m.slice(0, 3).map(Number) : [0, 0, 0]; };
    return { floor: rgb('--map-floor'), clean: rgb('--map-clean'), wall: rgb('--map-wall'), obst: rgb('--map-obst'), dock: rgb('--map-dock'), ring: rgb('--map-ring') };
  }

  function draw(canvas, a) {
    const pad = 6;
    const b = a.box;
    const bx = Math.max(0, b.x0 - pad), by = Math.max(0, b.y0 - pad);
    const bw = Math.min(a.w - 1, b.x1 + pad) - bx + 1, bh = Math.min(a.h - 1, b.y1 + pad) - by + 1;
    const cssW = canvas.clientWidth || canvas.parentElement.clientWidth;
    const fit = canvas.dataset.fit === 'cover';
    const cssH = canvas.dataset.fixedHeight ? canvas.clientHeight : Math.round(cssW * bh / bw);
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const W = Math.max(1, Math.round(cssW * dpr)), H = Math.max(1, Math.round(cssH * dpr));
    canvas.width = W; canvas.height = H;
    if (!canvas.dataset.fixedHeight) canvas.style.height = cssH + 'px';
    const scale = fit ? Math.max(W / bw, H / bh) : Math.min(W / bw, H / bh);
    const ox = (W - bw * scale) / 2, oy = (H - bh * scale) / 2;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(W, H);
    const px = img.data;
    const c = colors(canvas);
    const e = Math.min(0.35, 0.6 / scale);   // anti-alias width in mask units
    const smooth = (v) => v <= 0.5 - e ? 0 : v >= 0.5 + e ? 1 : (v - 0.5 + e) / (2 * e);
    const sample = (m, sx, sy) => {
      const x = Math.floor(sx), y = Math.floor(sy);
      if (x < 0 || y < 0 || x >= a.w - 1 || y >= a.h - 1) return 0;
      const fx = sx - x, fy = sy - y, i = y * a.w + x;
      return (m[i] * (1 - fx) + m[i + 1] * fx) * (1 - fy) + (m[i + a.w] * (1 - fx) + m[i + a.w + 1] * fx) * fy;
    };
    for (let y = 0; y < H; y++) {
      const sy = by + (y + 0.5 - oy) / scale - 0.5;
      for (let x = 0; x < W; x++) {
        const sx = bx + (x + 0.5 - ox) / scale - 0.5;
        const aFloor = smooth(Math.max(sample(a.free, sx, sy), sample(a.obst, sx, sy)));
        if (aFloor === 0 && sample(a.wall, sx, sy) < 0.5 - e) continue;
        const aClean = smooth(sample(a.clean, sx, sy));
        const aObst = smooth(sample(a.obst, sx, sy));
        const aWall = smooth(sample(a.wall, sx, sy) + 0.12);   // walls a touch bolder
        let r = c.floor[0], g = c.floor[1], bl = c.floor[2];
        const mix = (col, t) => { r += (col[0] - r) * t; g += (col[1] - g) * t; bl += (col[2] - bl) * t; };
        mix(c.clean, aClean); mix(c.obst, aObst); mix(c.wall, aWall);
        const alpha = Math.max(aFloor, aWall);
        const o = (y * W + x) * 4;
        px[o] = r; px[o + 1] = g; px[o + 2] = bl; px[o + 3] = alpha * 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    if (a.dock && canvas.dataset.dock !== 'off') {
      const x = ox + (a.dock.x - bx + 0.5) * scale, y = oy + (a.dock.y - by + 0.5) * scale;
      const rad = Math.max(3 * dpr, Math.min(W, H) / 70);
      ctx.beginPath(); ctx.arc(x, y, rad + 1.5 * dpr, 0, Math.PI * 2);
      ctx.fillStyle = 'rgb(' + c.ring + ')'; ctx.fill();
      ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2);
      ctx.fillStyle = 'rgb(' + c.dock + ')'; ctx.fill();
    }
  }

  async function render(canvas) {
    try {
      const id = canvas.dataset.run;
      const [floor, run] = await Promise.all([load('/runs/' + id + '/floor.png'), load('/runs/' + id + '/run.png').catch(() => null)]);
      if (!canvas._a) canvas._a = analyse(floor, run);
      if (canvas._a.box) draw(canvas, canvas._a);
      canvas.classList.add('ready');
    } catch (err) {
      canvas.classList.add('failed');
    }
  }

  const all = () => document.querySelectorAll('canvas[data-run]');
  const io = 'IntersectionObserver' in window ? new IntersectionObserver((es) => {
    for (const e of es) if (e.isIntersecting) { io.unobserve(e.target); render(e.target); }
  }, { rootMargin: '200px' }) : null;
  all().forEach((c) => io ? io.observe(c) : render(c));
  const redraw = () => all().forEach((c) => c._a && c._a.box && draw(c, c._a));
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', redraw);
  let t; addEventListener('resize', () => { clearTimeout(t); t = setTimeout(redraw, 150); });

  // Underhåll: "Klart".
  document.addEventListener('click', async (ev) => {
    const btn = ev.target.closest('button[data-done]');
    if (!btn) return;
    btn.disabled = true;
    try {
      const res = await fetch('/api/maintenance', { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'fetch' }, body: JSON.stringify({ item: btn.dataset.done }) });
      if (!res.ok) throw new Error();
      location.reload();
    } catch { btn.disabled = false; }
  });
})();`;
