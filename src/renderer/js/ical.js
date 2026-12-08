/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Minimal iCalendar (RFC 5545) reader/writer. Components and properties
 * are kept in order, including ones this app does not understand
 * (VTIMEZONE, X-MOZ-*, …), so files round-trip unchanged.
 */

/** A property: {name, params: [[k, v]], value} (value is the raw text). */
export class Component {
  constructor(name) {
    this.name = name;
    this.props = [];
    this.children = [];
  }

  get(name) { return this.props.find((p) => p.name === name) || null; }
  value(name) { return this.get(name)?.value ?? null; }
  text(name) { const v = this.value(name); return v == null ? '' : unescapeText(v); }

  set(name, value, params = null) {
    const p = this.get(name);
    if (value == null) { this.props = this.props.filter((x) => x.name !== name); return; }
    if (p) { p.value = String(value); if (params) p.params = params; }
    else this.props.push({ name, params: params || [], value: String(value) });
  }

  setText(name, text) { this.set(name, text == null || text === '' ? null : escapeText(text)); }
  param(name, key) { return this.get(name)?.params.find(([k]) => k === key)?.[1] ?? null; }
  find(name) { return this.children.filter((c) => c.name === name); }
}

export function escapeText(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

export function unescapeText(s) {
  return String(s).replace(/\\([\\;,nN])/g, (m, c) => (c === 'n' || c === 'N' ? '\n' : c));
}

/** Split "NAME;P1=a;P2="b;c":value" honouring quoted parameter values. */
function parseLine(line) {
  let i = 0;
  const len = line.length;
  const readUntil = (stops) => {
    let out = '';
    let quoted = false;
    for (; i < len; i++) {
      const c = line[i];
      if (c === '"') { quoted = !quoted; continue; }
      if (!quoted && stops.includes(c)) break;
      out += c;
    }
    return out;
  };
  const name = readUntil([';', ':']).toUpperCase();
  const params = [];
  while (line[i] === ';') {
    i++;
    const k = readUntil(['=', ';', ':']).toUpperCase();
    let v = '';
    if (line[i] === '=') { i++; v = readUntil([';', ':']); }
    params.push([k, v]);
  }
  const value = line[i] === ':' ? line.slice(i + 1) : '';
  return { name, params, value };
}

export function parseICS(text) {
  const raw = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  // Unfold continuation lines.
  const lines = [];
  for (const l of raw) {
    if ((l.startsWith(' ') || l.startsWith('\t')) && lines.length) lines[lines.length - 1] += l.slice(1);
    else if (l.trim()) lines.push(l);
  }
  const root = new Component('ROOT');
  const stack = [root];
  for (const l of lines) {
    const p = parseLine(l);
    if (p.name === 'BEGIN') {
      const c = new Component(p.value.trim().toUpperCase());
      stack[stack.length - 1].children.push(c);
      stack.push(c);
    } else if (p.name === 'END') {
      if (stack.length > 1) stack.pop();
    } else {
      stack[stack.length - 1].props.push(p);
    }
  }
  return root.children.find((c) => c.name === 'VCALENDAR') || (() => {
    const cal = new Component('VCALENDAR');
    cal.set('VERSION', '2.0');
    cal.set('PRODID', '-//Cymrx//Cymrx//EN');
    return cal;
  })();
}

function fold(line) {
  // Fold at 75 octets (approximate with characters, never splitting surrogates).
  const out = [];
  let rest = line;
  while (rest.length > 75) {
    let cut = 75;
    if (/[\uD800-\uDBFF]/.test(rest[cut - 1])) cut -= 1;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  out.push(rest);
  return out.join('\r\n ');
}

function quoteParam(v) { return /[;:,"]/.test(v) ? `"${v.replace(/"/g, '')}"` : v; }

export function serializeICS(cal) {
  const out = [];
  const write = (c) => {
    out.push(`BEGIN:${c.name}`);
    for (const p of c.props) {
      const params = p.params.map(([k, v]) => (v === '' ? `;${k}` : `;${k}=${quoteParam(v)}`)).join('');
      out.push(fold(`${p.name}${params}:${p.value}`));
    }
    for (const ch of c.children) write(ch);
    out.push(`END:${c.name}`);
  };
  write(cal);
  return out.join('\r\n') + '\r\n';
}

/* ---- dates ---- */

/** "YYYYMMDD" date key from a DATE or DATE-TIME value. */
export function dateKey(value) {
  const m = /^(\d{8})/.exec(value || '');
  return m ? m[1] : null;
}

export function keyToDate(key) {
  return new Date(Number(key.slice(0, 4)), Number(key.slice(4, 6)) - 1, Number(key.slice(6, 8)));
}

export function dateToKey(d) {
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

export function addDays(key, n) {
  const d = keyToDate(key);
  d.setDate(d.getDate() + n);
  return dateToKey(d);
}

/** Local floating date-time value "YYYYMMDDTHHMMSS". */
export function dateTime(key, minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${key}T${String(h).padStart(2, '0')}${String(m).padStart(2, '0')}00`;
}

export function minutesOf(value) {
  const m = /T(\d{2})(\d{2})/.exec(value || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
}

export function uid() {
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('').replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
}

export function stamp() {
  return new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

/* ---- recurrence ---- */

const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

export function parseRRule(v) {
  if (!v) return null;
  const r = {};
  for (const part of v.split(';')) {
    const [k, val] = part.split('=');
    if (k && val != null) r[k.toUpperCase()] = val;
  }
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(r.FREQ)) return null;
  return {
    freq: r.FREQ,
    interval: Math.max(1, Number(r.INTERVAL) || 1),
    count: r.COUNT ? Number(r.COUNT) : null,
    until: r.UNTIL ? dateKey(r.UNTIL) : null,
    byday: r.BYDAY ? r.BYDAY.split(',').map((d) => d.slice(-2)).filter((d) => WEEKDAYS.includes(d)) : null,
  };
}

export function buildRRule({ freq, interval = 1, until = null, count = null, byday = null }) {
  const parts = [`FREQ=${freq}`];
  if (interval > 1) parts.push(`INTERVAL=${interval}`);
  if (byday?.length) parts.push(`BYDAY=${byday.join(',')}`);
  if (until) parts.push(`UNTIL=${until}`);
  else if (count) parts.push(`COUNT=${count}`);
  return parts.join(';');
}

function daysBetween(a, b) {
  return Math.round((keyToDate(b) - keyToDate(a)) / 86400000);
}

/**
 * Dates (YYYYMMDD) on which an event occurs within [fromKey, toKey].
 * Supports DAILY/WEEKLY(+BYDAY)/MONTHLY/YEARLY with INTERVAL, COUNT,
 * UNTIL and EXDATE. Non-recurring events return their start date if in range.
 */
export function occurrences(event, fromKey, toKey, limit = 1000) {
  const start = dateKey(event.value('DTSTART'));
  if (!start) return [];
  const rule = parseRRule(event.value('RRULE'));
  const ex = new Set(event.props.filter((p) => p.name === 'EXDATE').flatMap((p) => p.value.split(',').map(dateKey)).filter(Boolean));
  if (!rule) return start >= fromKey && start <= toKey && !ex.has(start) ? [start] : [];
  const out = [];
  const end = rule.until && rule.until < toKey ? rule.until : toKey;
  let n = 0; // occurrences generated (for COUNT), including ones before the range
  const emit = (k) => {
    if (k < start) return true;
    if (rule.count != null && n >= rule.count) return false;
    if (rule.until && k > rule.until) return false;
    n += 1;
    if (k >= fromKey && k <= end && !ex.has(k)) out.push(k);
    return out.length < limit;
  };
  const sd = keyToDate(start);
  for (let i = 0; i < 5000; i++) {
    let keys = [];
    if (rule.freq === 'DAILY') keys = [addDays(start, i * rule.interval)];
    else if (rule.freq === 'WEEKLY') {
      const weekStart = addDays(start, i * 7 * rule.interval - sd.getDay());
      const days = rule.byday?.length ? rule.byday.map((d) => WEEKDAYS.indexOf(d)).sort() : [sd.getDay()];
      keys = days.map((d) => addDays(weekStart, d));
    } else if (rule.freq === 'MONTHLY') {
      const d = new Date(sd.getFullYear(), sd.getMonth() + i * rule.interval, 1);
      if (sd.getDate() <= new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()) { d.setDate(sd.getDate()); keys = [dateToKey(d)]; }
    } else {
      const d = new Date(sd.getFullYear() + i * rule.interval, sd.getMonth(), 1);
      if (sd.getDate() <= new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()) { d.setDate(sd.getDate()); keys = [dateToKey(d)]; }
    }
    if (!keys.length) continue;
    if (keys[0] > end && daysBetween(end, keys[0]) > 0) break;
    for (const k of keys) if (!emit(k)) return out;
  }
  return out;
}
