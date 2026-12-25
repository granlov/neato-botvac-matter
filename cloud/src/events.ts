// Händelser från ESP32:n som blir ntfy-notiser på svenska.
//
//   POST /api/event  { "type": "error", "code": "stuck", "text": "<robotens egen text>" }
//                    { "type": "low_battery", "percent": 12 }
//                    { "type": "done", "minutes": 42 }

export type RobotEvent =
  | { type: 'error'; code: string; text?: string }
  | { type: 'low_battery'; percent: number }
  | { type: 'done'; minutes?: number }
  /** A cleaning seen only from the dock (robot button or its own schedule): history, no notice. */
  | { type: 'session'; minutes: number };

export interface Notice {
  title: string;
  message: string;
  tags: string;
  priority: 'default' | 'high';
  /** Same key within the quiet period is sent only once. */
  key: string;
}

// Apple/Hue style: the title is always the device, the message one short line.
const TITLE = 'Dammsugaren';

const ERRORS: Record<string, string> = {
  stuck: 'Har fastnat. Hjälp den loss.',
  dust_bin_full: 'Dammbehållaren är full.',
  dust_bin_missing: 'Dammbehållaren saknas.',
  failed_to_find_dock: 'Hittar inte tillbaka till laddstationen.',
  unable_to_complete: 'Kunde inte städa klart.',
  unable_to_start: 'Kunde inte starta.',
  battery_critical: 'Batteriet är slut.',
  laser: 'Lasertornet behöver kollas.',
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
  if (b.type === 'session' && typeof b.minutes === 'number' && b.minutes > 0 && b.minutes < 600)
    return { type: 'session', minutes: Math.round(b.minutes) };
  if (b.type === 'done') {
    const m = typeof b.minutes === 'number' && b.minutes > 0 && b.minutes < 600 ? Math.round(b.minutes) : undefined;
    return { type: 'done', minutes: m };
  }
  return null;
}

export function noticeFor(ev: RobotEvent): Notice | null {
  switch (ev.type) {
    case 'error': {
      // Unknown errors keep the robot's own words, so nothing is lost.
      const message = ERRORS[ev.code] ?? (ev.text ? `Behöver hjälp (${ev.text}).` : 'Behöver hjälp.');
      return { title: TITLE, message, tags: '', priority: 'high', key: `error:${ev.code}` };
    }
    case 'low_battery':
      return { title: TITLE, message: `${ev.percent} % batteri kvar.`, tags: '', priority: 'default', key: 'low_battery' };
    case 'session':
      return null;
    case 'done':
      return {
        title: TITLE,
        message: ev.minutes ? `Klar efter ${ev.minutes} min.` : 'Klar.',
        tags: '',
        priority: 'default',
        key: 'done',
      };
  }
}
