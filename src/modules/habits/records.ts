export type DayMode = { kind: 'check' | 'items' } | { kind: 'measure'; unit: string };
export type DayValue = true | number | string[] | null;

export class HabitConflict extends Error {
  constructor(readonly detail: string) {
    super(`Habit data conflict: ${detail}`);
  }
}

export function validDate(ds: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ds) || ds.startsWith('0000')) return false;
  const date = new Date(`${ds}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === ds;
}

const numeral = '(?:\\d+(?:\\.\\d+)?)(?:e[+-]?\\d+)?';
const numeric = new RegExp(`^${numeral}$`, 'i');
const hours = /^(?:h|hrs?|hours?)$/i;
const minutes = /^(?:m|mins?|minutes?)$/i;
const pages = /^(?:pg|pages?)$/i;
const hourQuantity = new RegExp(`^(${numeral})\\s*(?:hours?|hrs?|h)(?:\\s*(\\d+)\\s*(?:minutes?|mins?|m))?$`, 'i');
const minuteQuantity = new RegExp(`^(${numeral})\\s*(?:minutes?|mins?|m)$`, 'i');

function quantity(raw: string, unit: string): number | undefined {
  if (raw === '') return 0; // A historical checkmark without an amount is not a quantity.
  if (numeric.test(raw)) return Number(raw);
  const u = unit.trim().toLowerCase();
  if (hours.test(u) || minutes.test(u)) {
    const hm = raw.match(hourQuantity);
    const colon = raw.match(/^(\d+):([0-5]?\d)$/);
    const min = raw.match(minuteQuantity);
    const scale = minutes.test(u) ? 60 : 1;
    if (hm || colon) {
      const parts = hm || colon!;
      return (Number(parts[1]) + Number(parts[2] || 0) / 60) * scale;
    }
    if (min) return Number(min[1]) * scale / 60;
  }
  const suffix = raw.match(new RegExp(`^(${numeral})\\s*(\\D.*)$`, 'i'));
  if (suffix && (suffix[2].toLowerCase() === u || (pages.test(u) && pages.test(suffix[2])))) return Number(suffix[1]);
  return undefined;
}

interface Row { index: number; prefix: string; comment: string; payload: string; on: boolean }
interface Day { value: DayValue; conflict: boolean; rows: Row[]; signature: string }

function interpret(row: Row, mode: DayMode): [DayValue, string] | undefined {
  if (!row.on) return [null, 'skip'];
  const raw = row.payload.trim();
  if (mode.kind === 'measure') {
    const v = quantity(raw, mode.unit);
    return v === undefined || !Number.isFinite(v) ? undefined : [v || null, `quantity:${v}`];
  }
  if (mode.kind === 'items') {
    if (raw && Number.isFinite(quantity(raw, 'hours'))) return [[], `legacy:${raw}`];
    const items = [...new Set(raw.split(/[,，、]/).map(s => s.trim()).filter(Boolean))];
    return [items, JSON.stringify([...items].sort())];
  }
  return [true, `check:${raw}`];
}

export function sameDayValue(a: DayValue, b: DayValue): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    const sorted = [...b].sort();
    return [...a].sort().every((s, i) => s === sorted[i]);
  }
  return a === b;
}

function scan(text: string, mode: DayMode) {
  const lines = text.split(/(\r\n|\n|\r)/);
  const days = new Map<string, Day>();
  let fence: string | undefined;
  let blockComment: string | undefined;
  let front = /^\ufeff?---[ \t]*$/.test(lines[0]);
  let insertAfter = front ? -1 : 0;
  for (let i = 0; i < lines.length; i += 2) {
    const line = lines[i];
    if (front) {
      if (i > 0 && /^(?:---|\.\.\.)[ \t]*$/.test(line)) { front = false; insertAfter = i + 2; }
      continue;
    }
    if (blockComment) { if (line.includes(blockComment)) blockComment = undefined; continue; }
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = undefined;
      continue;
    }
    if (marker) { fence = marker[1]; continue; }
    const opening = /<!--|%%/.exec(line);
    const commentAt = opening?.index ?? -1;
    if (opening) {
      const close = opening[0] === '%%' ? '%%' : '-->';
      if (!line.includes(close, commentAt + opening[0].length)) blockComment = close;
    }
    const body = commentAt === -1 ? line : line.slice(0, commentAt).trimEnd();
    const comment = line.slice(body.length);
    const match = body.match(/^(\ufeff? {0,3}[-*][ \t]*\[([xX ])\][ \t]*)(\d{4}-\d{2}-\d{2})(?=$|[ \t])([\s\S]*)$/);
    if (!match || !validDate(match[3])) continue;
    const row = { index: i, prefix: match[1], comment, payload: match[4], on: match[2] !== ' ' };
    // An unchecked dated task with trailing text is ordinary Markdown, not a legacy skip marker.
    if (!row.on && row.payload.trim()) continue;
    const old = days.get(match[3]);
    const value = interpret(row, mode);
    if (!old) days.set(match[3], { value: value?.[0] ?? null, conflict: !value, rows: [row], signature: value?.[1] ?? '' });
    else {
      old.rows.push(row);
      if (!value || old.signature !== value[1]) { old.conflict = true; old.value = null; }
    }
    if (!blockComment) insertAfter = i + 2;
  }
  return { lines, days, insertAfter };
}

export function readDays(text: string, mode: DayMode) { return scan(text, mode).days; }

export function rewriteDay(text: string, ds: string, expected: DayValue, desired: DayValue, mode: DayMode, expectedSignature?: string): string {
  if (!validDate(ds)) throw new Error('Invalid habit date');
  if (mode.kind === 'measure') {
    if (desired !== null && (typeof desired !== 'number' || desired < 0 || !Number.isFinite(desired))) throw new Error('Invalid habit quantity');
    if (desired === 0) desired = null;
  } else if (mode.kind === 'items') {
    if (desired !== null && (!Array.isArray(desired) || desired.some(s => !s.trim() || /[\r\n,，、]|<!--|-->|%%/.test(s)))) throw new Error('Invalid habit item');
    if (Array.isArray(desired)) desired = [...new Set(desired.map(s => s.trim()))];
  } else if (desired !== null && desired !== true) throw new Error('Invalid habit completion');

  const { lines, days, insertAfter } = scan(text, mode);
  const day = days.get(ds);
  if (day?.conflict) throw new HabitConflict(ds);
  const current = day?.value ?? null;
  if (sameDayValue(current, desired)) return text;
  if (!sameDayValue(current, expected) || (expectedSignature !== undefined && day?.signature !== expectedSignature)) throw new HabitConflict(ds);
  const payload = Array.isArray(desired) ? desired.join(', ') : typeof desired === 'number' ? String(desired) : '';
  const line = `${ds}${payload ? ` ${payload}` : ''}`;
  if (day) {
    for (const [position, row] of day.rows.entries()) {
      if (position === 0 && desired !== null) {
        lines[row.index] = `${row.prefix.replace('[ ]', '[x]')}${line}${row.comment}`;
      } else if (row.comment) {
        lines[row.index] = (row.prefix.startsWith('\ufeff') ? '\ufeff' : '') + row.comment.trimStart();
      } else {
        lines[row.index] = row.prefix.startsWith('\ufeff') ? '\ufeff' : '';
        if (row.index + 1 < lines.length) lines[row.index + 1] = '';
      }
    }
    return lines.join('');
  }
  if (insertAfter < 0) throw new HabitConflict(ds);
  const eol = lines[1] || '\n';
  if (insertAfter >= lines.length) return text + eol + `- [x] ${line}`;
  if (text === '') return `- [x] ${line}\n`;
  if (insertAfter === 0 && lines[0].startsWith('\ufeff')) { lines[0] = lines[0].slice(1); return '\ufeff' + `- [x] ${line}${eol}` + lines.join(''); }
  lines.splice(insertAfter, 0, `- [x] ${line}`, eol);
  return lines.join('');
}

export function safeFileName(name: string): string {
  return name.trim().normalize('NFC').replace(/^\.+|[\\/:*?"<>|#^\[\]\u0000-\u001f]/g, '').replace(/[. ]+$/, '').trim();
}
