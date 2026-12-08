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
