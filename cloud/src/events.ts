// Händelser från ESP32:n som blir ntfy-notiser på svenska.
//
//   POST /api/event  { "type": "error", "code": "stuck", "text": "<robotens egen text>" }
//                    { "type": "low_battery", "percent": 12 }
//                    { "type": "done", "minutes": 42 }

export type RobotEvent =
  | { type: 'error'; code: string; text?: string }
  | { type: 'low_battery'; percent: number }
  | { type: 'done'; minutes?: number };

export interface Notice {
  title: string;
  message: string;
  tags: string;
  priority: 'default' | 'high';
  /** Same key within the quiet period is sent only once. */
  key: string;
}

const ERRORS: Record<string, { title: string; message: string }> = {
  stuck: { title: 'Dammsugaren har fastnat', message: 'Hjälp den loss, så fortsätter den.' },
  dust_bin_full: { title: 'Töm dammbehållaren', message: 'Dammsugaren städar vidare när den är tömd.' },
  dust_bin_missing: { title: 'Dammbehållaren saknas', message: 'Sätt tillbaka den, så fortsätter dammsugaren.' },
  failed_to_find_dock: { title: 'Hittar inte laddstationen', message: 'Bär den till laddstationen.' },
  unable_to_complete: { title: 'Dammsugaren behöver hjälp', message: 'Den kunde inte städa klart.' },
  unable_to_start: { title: 'Dammsugaren kunde inte starta', message: 'Kolla att inget är i vägen.' },
  battery_critical: { title: 'Batteriet är slut', message: 'Ställ dammsugaren på laddstationen.' },
  laser: { title: 'Lasern behöver kollas', message: 'Kolla att inget sitter fast i tornet på toppen.' },
};

const clean = (s: unknown, max = 120) =>
  typeof s === 'string' ? s.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '';

export function parseEvent(body: unknown): RobotEvent | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  if (b.type === 'error' && typeof b.code === 'string' && /^[a-z_]{1,40}$/.test(b.code))
    return { type: 'error', code: b.code, text: clean(b.text) || undefined };
  if (b.type === 'low_battery' && typeof b.percent === 'number' && b.percent >= 0 && b.percent <= 100)
    return { type: 'low_battery', percent: Math.round(b.percent) };
  if (b.type === 'done') {
    const m = typeof b.minutes === 'number' && b.minutes > 0 && b.minutes < 600 ? Math.round(b.minutes) : undefined;
    return { type: 'done', minutes: m };
  }
  return null;
}

export function noticeFor(ev: RobotEvent): Notice {
  switch (ev.type) {
    case 'error': {
      const known = ERRORS[ev.code];
      const title = known?.title ?? 'Dammsugaren behöver hjälp';
      // Unknown errors show the robot's own words so nothing is lost.
      const message = known?.message ?? (ev.text ? `Roboten säger: ${ev.text}` : 'Titta till den.');
      return { title, message, tags: 'warning', priority: 'high', key: `error:${ev.code}` };
    }
    case 'low_battery':
      return {
        title: 'Låg batterinivå',
        message: `Dammsugaren har ${ev.percent} % kvar. Ställ den på laddstationen.`,
        tags: 'battery',
        priority: 'default',
        key: 'low_battery',
      };
    case 'done':
      return {
        title: 'Dammsugaren är klar',
        message: ev.minutes ? `Städade i ${ev.minutes} min. Tryck för att se historiken.` : 'Tryck för att se historiken.',
        tags: 'sparkles',
        priority: 'default',
        key: 'done',
      };
  }
}
