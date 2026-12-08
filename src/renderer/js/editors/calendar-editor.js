/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Production calendar over an iCalendar file: month, week and day views,
 * repeating events (RRULE), to-dos (VTODO), and the project's shoot days
 * shown alongside.
 */
import {
  parseICS, serializeICS, Component, dateKey, dateToKey, keyToDate, addDays, dateTime, minutesOf, uid, stamp,
  occurrences, parseRRule, buildRRule,
} from '../ical.js';
import { Schedule } from '../schedule.js';
import { History, editingText } from '../history.js';

const h = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

const HOUR_PX = 40;
const FIRST_HOUR = 6;
const LAST_HOUR = 23;
const REPEATS = [['none', 'Does not repeat'], ['DAILY', 'Every day'], ['WEEKLY', 'Every week'], ['WEEKDAYS', 'Every weekday (Mon–Fri)'], ['MONTHLY', 'Every month'], ['YEARLY', 'Every year']];

export class CalendarEditor {
  constructor({ app, project, res }) {
    this.app = app;
    this.project = project;
    this.res = res;
    this.dirty = false;
    this.view = 'month';
    this.cursor = dateToKey(new Date());
    this.el = h('div', 'cal-desk');
    this.shoot = new Map(); // dateKey -> [{label, off}]
    this.history = new History(() => serializeICS(this.cal), (s) => {
      this.cal = parseICS(s);
      this.markDirty();
      this.render();
    });
  }

  async load() {
    const file = this.project.localFile(this.res);
    const text = file ? await window.cymrx.project.readText(this.project.workdir, file) : null;
    this.cal = parseICS(text || '');
    if (!this.cal.value('VERSION')) this.cal.set('VERSION', '2.0');
    if (!this.cal.value('PRODID')) this.cal.set('PRODID', '-//Cymrx//Cymrx//EN');
    this.history.reset();
    await this.loadShootDays();
    const first = this.events().map((e) => dateKey(e.value('DTSTART'))).filter(Boolean).sort()[0];
    if (first) this.cursor = first;
    this.render();
  }

  async loadShootDays() {
    this.shoot = new Map();
    const p = this.project;
    for (const n of p.tree().filter((x) => p.doctype(x.res) === 'ScheduleDocument')) {
      let s = this.app.editors?.get(n.res)?.editor?.schedule;
      if (!s && p.localFile(n.res)) s = new Schedule(await window.cymrx.project.readText(p.workdir, p.localFile(n.res)) || '');
      if (!s) continue;
      for (const d of s.shootDays()) {
        const list = this.shoot.get(d.key) || [];
        list.push({ label: d.off ? 'Day off' : `Shoot day ${d.number}`, off: d.off, scenes: s.scenesOn(d.key).length, doc: p.docTitle(n.res) });
        this.shoot.set(d.key, list);
      }
    }
  }

  events() {
    return this.cal.find('VEVENT').filter((e) => !e.value('X-CELTX-SCENE') && !e.value('X-CELTX-SHOOT-START') && !e.value('X-CELTX-SHOOT-END'));
  }

  todos() { return this.cal.find('VTODO'); }

  serialize() { return serializeICS(this.cal); }

  async save() {
    let file = this.project.localFile(this.res);
    if (!file) { file = this.project.uniqueFileName('calendar', 'ics'); this.project.setLocalFile(this.res, file); }
    await window.cymrx.project.writeText(this.project.workdir, file, this.serialize());
    this.dirty = false;
  }

  markDirty() { if (!this.dirty) { this.dirty = true; this.app.onEditorDirty(this); } }

  changed() {
    this.markDirty();
    this.history.commit();
  }

  undo() { if (editingText(this.el)) document.execCommand('undo'); else this.history.undo(); }
  redo() { if (editingText(this.el)) document.execCommand('redo'); else this.history.redo(); }

  /* ---------------- occurrences ---------------- */

  /** [{event, key, allDay, start, end}] for days in [from, to]. */
  occurrencesIn(from, to) {
    const out = [];
    for (const e of this.events()) {
      const allDay = e.param('DTSTART', 'VALUE') === 'DATE';
      const s = dateKey(e.value('DTSTART'));
      let span = 0;
      if (allDay) {
        const endKey = dateKey(e.value('DTEND'));
        if (endKey && endKey > s) span = Math.round((keyToDate(endKey) - keyToDate(s)) / 86400000) - 1;
      }
      for (const k of occurrences(e, addDays(from, -span), to)) {
        for (let d = 0; d <= Math.min(span, 61); d++) {
          const key = addDays(k, d);
          if (key < from || key > to) continue;
          out.push({ event: e, key, allDay, start: allDay ? 0 : minutesOf(e.value('DTSTART')), end: allDay ? 0 : minutesOf(e.value('DTEND')) || minutesOf(e.value('DTSTART')) + 60 });
        }
      }
    }
    return out.sort((a, b) => a.key.localeCompare(b.key) || a.start - b.start);
  }

  /* ---------------- rendering ---------------- */

  range() {
    const d = keyToDate(this.cursor);
    if (this.view === 'day') return [this.cursor, this.cursor];
    if (this.view === 'week') { const s = addDays(this.cursor, -d.getDay()); return [s, addDays(s, 6)]; }
    const first = dateToKey(new Date(d.getFullYear(), d.getMonth(), 1));
    const start = addDays(first, -keyToDate(first).getDay());
    return [start, addDays(start, 41)];
  }

  title() {
    const d = keyToDate(this.cursor);
    if (this.view === 'month') return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    if (this.view === 'day') return d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
    const [s, e] = this.range();
    const f = (k) => keyToDate(k).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    return `${f(s)} – ${f(e)}, ${keyToDate(e).getFullYear()}`;
  }

  step(dir) {
    const d = keyToDate(this.cursor);
    if (this.view === 'month') this.cursor = dateToKey(new Date(d.getFullYear(), d.getMonth() + dir, 1));
    else this.cursor = addDays(this.cursor, dir * (this.view === 'week' ? 7 : 1));
    this.render();
  }

  render() {
    const head = h('div', 'cal-head');
    const prev = h('button', null, '◀'); const next = h('button', null, '▶'); const today = h('button', null, 'Today');
    prev.addEventListener('click', () => this.step(-1));
    next.addEventListener('click', () => this.step(1));
    today.addEventListener('click', () => { this.cursor = dateToKey(new Date()); this.render(); });
    const seg = h('div', 'segmented');
    for (const [v, label] of [['month', 'Month'], ['week', 'Week'], ['day', 'Day']]) {
      const b = h('button', this.view === v ? 'on' : '', label);
      b.addEventListener('click', () => { this.view = v; this.render(); });
      seg.append(b);
    }
    const add = h('button', 'primary', '＋ Event');
    add.addEventListener('click', () => this.editEvent(null, this.cursor));
    head.append(prev, today, next, h('h2', null, this.title()), h('span', 'grow'), seg, add);

    const body = h('div', 'cal-body');
    const main = this.view === 'month' ? this.renderMonth() : this.renderTimeGrid();
    body.append(main, this.renderTodos());
    this.el.replaceChildren(head, body);
  }

  eventChip(o) {
    const label = `${o.allDay ? '' : fmtTime(o.start) + ' '}${o.event.text('SUMMARY') || '(untitled)'}${o.event.value('RRULE') ? ' ↻' : ''}`;
    const ev = h('div', 'cal-event', label);
    ev.title = [o.event.text('SUMMARY'), o.event.text('LOCATION'), o.event.text('DESCRIPTION'), o.event.value('RRULE') ? 'Repeats' : ''].filter(Boolean).join('\n');
    ev.addEventListener('click', (x) => { x.stopPropagation(); this.editEvent(o.event, o.key); });
    return ev;
  }

  shootBadges(key) {
    return (this.shoot.get(key) || []).map((sd) => {
      const b = h('div', `cal-shoot${sd.off ? ' off' : ''}`, sd.off ? 'Day off' : `${sd.label} · ${sd.scenes} sc`);
      b.title = sd.doc;
      return b;
    });
  }

  renderMonth() {
    const grid = h('div', 'cal-grid');
    for (const d of ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']) grid.append(h('div', 'cal-dow', d));
    const [start, end] = this.range();
    const occ = this.occurrencesIn(start, end);
    const month = keyToDate(this.cursor).getMonth();
    const todayKey = dateToKey(new Date());
    for (let i = 0; i < 42; i++) {
      const key = addDays(start, i);
      const d = keyToDate(key);
      const cell = h('div', `cal-cell${d.getMonth() !== month ? ' other' : ''}${key === todayKey ? ' today' : ''}`);
      const num = h('span', 'cal-date', String(d.getDate()));
      num.title = 'Show this day';
      num.addEventListener('click', () => { this.cursor = key; this.view = 'day'; this.render(); });
      cell.append(num, ...this.shootBadges(key), ...occ.filter((o) => o.key === key).map((o) => this.eventChip(o)));
      for (const t of this.todos().filter((x) => dateKey(x.value('DUE')) === key && x.value('STATUS') !== 'COMPLETED')) {
        cell.append(h('div', 'cal-todo-due', `☐ ${t.text('SUMMARY')}`));
      }
      cell.addEventListener('dblclick', () => this.editEvent(null, key));
      grid.append(cell);
    }
    return grid;
  }

  renderTimeGrid() {
    const [start, end] = this.range();
    const days = [];
    for (let k = start; k <= end; k = addDays(k, 1)) days.push(k);
    const occ = this.occurrencesIn(start, end);
    const wrap = h('div', `cal-time cols-${days.length}`);
    wrap.style.setProperty('--cal-cols', String(days.length));
    // Header row and all-day strip.
    const headRow = h('div', 'cal-time-head');
    headRow.append(h('div', 'cal-gutter'));
    const allRow = h('div', 'cal-allday');
    allRow.append(h('div', 'cal-gutter', 'all day'));
    const todayKey = dateToKey(new Date());
    for (const k of days) {
      const d = keyToDate(k);
      const hd = h('div', `cal-time-day${k === todayKey ? ' today' : ''}`, d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' }));
      hd.addEventListener('click', () => { this.cursor = k; this.view = 'day'; this.render(); });
      headRow.append(hd);
      const cell = h('div', 'cal-allday-cell');
      cell.append(...this.shootBadges(k), ...occ.filter((o) => o.key === k && o.allDay).map((o) => this.eventChip(o)));
      cell.addEventListener('dblclick', () => this.editEvent(null, k));
      allRow.append(cell);
    }
    // Hour grid.
    const scroll = h('div', 'cal-time-scroll');
    const grid = h('div', 'cal-time-grid');
    const gutter = h('div', 'cal-gutter hours');
    for (let hr = FIRST_HOUR; hr <= LAST_HOUR; hr++) gutter.append(h('div', 'cal-hour-label', `${hr}:00`));
    grid.append(gutter);
    for (const k of days) {
      const col = h('div', 'cal-time-col');
      col.dataset.day = k;
      col.style.height = `${(LAST_HOUR - FIRST_HOUR + 1) * HOUR_PX}px`;
      col.addEventListener('dblclick', (e) => {
        if (e.target !== col) return;
        const minutes = FIRST_HOUR * 60 + Math.floor((e.offsetY / HOUR_PX) * 2) * 30;
        this.editEvent(null, k, minutes);
      });
      for (const o of occ.filter((x) => x.key === k && !x.allDay)) {
        const top = ((Math.max(o.start, FIRST_HOUR * 60) - FIRST_HOUR * 60) / 60) * HOUR_PX;
        const height = Math.max(18, ((Math.max(o.end, o.start + 15) - Math.max(o.start, FIRST_HOUR * 60)) / 60) * HOUR_PX - 2);
        const chip = this.eventChip(o);
        chip.classList.add('timed');
        chip.style.top = `${top}px`;
        chip.style.height = `${height}px`;
        col.append(chip);
      }
      grid.append(col);
    }
    scroll.append(grid);
    wrap.append(headRow, allRow, scroll);
    requestAnimationFrame(() => { scroll.scrollTop = (8 - FIRST_HOUR) * HOUR_PX; });
    return wrap;
  }

  renderTodos() {
    const panel = h('aside', 'cal-todos');
    panel.append(h('h3', null, 'To-dos'));
    const add = h('form', 'cal-todo-add');
    const input = h('input'); input.placeholder = 'New to-do';
    const due = h('input'); due.type = 'date'; due.title = 'Due date (optional)';
    const btn = h('button', null, 'Add');
    add.append(input, due, btn);
    add.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!input.value.trim()) return;
      this.addTodo(input.value.trim(), due.value ? due.value.replace(/-/g, '') : null);
    });
    panel.append(add);
    const list = h('ul', 'cal-todo-list');
    const todos = this.todos().slice().sort((a, b) => (a.value('STATUS') === 'COMPLETED') - (b.value('STATUS') === 'COMPLETED')
      || (dateKey(a.value('DUE')) || '99999999').localeCompare(dateKey(b.value('DUE')) || '99999999'));
    for (const t of todos) {
      const li = h('li', t.value('STATUS') === 'COMPLETED' ? 'done' : '');
      const cb = h('input'); cb.type = 'checkbox'; cb.checked = t.value('STATUS') === 'COMPLETED';
      cb.addEventListener('change', () => this.setTodoDone(t, cb.checked));
      const label = h('span', 'todo-text', t.text('SUMMARY') || '(untitled)');
      const d = dateKey(t.value('DUE'));
      const dueLabel = d ? h('span', `todo-due${d < dateToKey(new Date()) && !cb.checked ? ' late' : ''}`, keyToDate(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })) : null;
      const del = h('button', 'icon', '×'); del.title = 'Delete to-do';
      del.addEventListener('click', () => { this.cal.children = this.cal.children.filter((c) => c !== t); this.changed(); this.render(); });
      li.append(cb, label, ...(dueLabel ? [dueLabel] : []), del);
      list.append(li);
    }
    if (!todos.length) list.append(h('li', 'muted', 'Nothing to do.'));
    panel.append(list);
    return panel;
  }

  addTodo(summary, dueKey = null) {
    const t = new Component('VTODO');
    t.set('UID', uid()); t.set('CREATED', stamp()); t.set('DTSTAMP', stamp());
    t.setText('SUMMARY', summary);
    t.set('STATUS', 'NEEDS-ACTION');
    if (dueKey) t.set('DUE', dueKey, [['VALUE', 'DATE']]);
    this.cal.children.push(t);
    this.changed();
    this.render();
    return t;
  }

  setTodoDone(t, done) {
    if (done) { t.set('STATUS', 'COMPLETED'); t.set('COMPLETED', stamp()); t.set('PERCENT-COMPLETE', '100'); }
    else { t.set('STATUS', 'NEEDS-ACTION'); t.set('COMPLETED', null); t.set('PERCENT-COMPLETE', null); }
    t.set('DTSTAMP', stamp());
    this.changed();
    this.render();
  }

  /* ---------------- editing ---------------- */

  async editEvent(e, key, minutes = null) {
    const allDay = e ? e.param('DTSTART', 'VALUE') === 'DATE' : minutes == null;
    const startKey = e ? dateKey(e.value('DTSTART')) : key;
    const rule = e ? parseRRule(e.value('RRULE')) : null;
    const repeat = !rule ? 'none' : rule.freq === 'WEEKLY' && rule.byday?.join() === 'MO,TU,WE,TH,FR' ? 'WEEKDAYS' : rule.freq;
    const iso = (k) => (k ? `${k.slice(0, 4)}-${k.slice(4, 6)}-${k.slice(6, 8)}` : '');
    const fields = [
      ['summary', 'Title', e ? e.text('SUMMARY') : ''],
      ['date', 'Date (YYYY-MM-DD)', iso(startKey)],
      ['time', 'Time (HH:MM, blank for all day)', allDay ? '' : fmtTime(e ? minutesOf(e.value('DTSTART')) : minutes, true)],
      ['duration', 'Duration (minutes)', e && !allDay ? String(Math.max(15, minutesOf(e.value('DTEND')) - minutesOf(e.value('DTSTART')))) : '60'],
      ['repeat', 'Repeat', REPEATS.find(([v]) => v === repeat)[1], REPEATS.map((r) => r[1])],
      ['until', 'Repeat until (YYYY-MM-DD, optional)', iso(rule?.until)],
      ['location', 'Location', e ? e.text('LOCATION') : ''],
      ['description', 'Notes', e ? e.text('DESCRIPTION') : '', null, 'textarea'],
    ];
    if (e) fields.push(['delete', e.value('RRULE') ? 'Delete this event (all repeats)' : 'Delete this event', 'no', ['no', 'yes']]);
    const v = await this.app.formDialog(e ? 'Edit Event' : 'New Event', fields);
    if (!v) return;
    this.applyEventForm(e, v);
  }

  /** Apply the event dialog's values (separate from the dialog for testing). */
  applyEventForm(e, v) {
    if (v.delete === 'yes') {
      this.cal.children = this.cal.children.filter((c) => c !== e);
      this.changed();
      this.render();
      return null;
    }
    const k = /^(\d{4})-(\d{2})-(\d{2})$/.exec((v.date || '').trim());
    if (!k || !(v.summary || '').trim()) { this.app.toast('An event needs a title and a date (YYYY-MM-DD).'); return null; }
    const dk = k[1] + k[2] + k[3];
    let ev = e;
    if (!ev) {
      ev = new Component('VEVENT');
      ev.set('CREATED', stamp());
      ev.set('UID', uid());
      this.cal.children.push(ev);
    }
    ev.setText('SUMMARY', v.summary.trim());
    ev.setText('LOCATION', (v.location || '').trim());
    ev.setText('DESCRIPTION', (v.description || '').trim());
    const t = /^(\d{1,2}):(\d{2})$/.exec((v.time || '').trim());
    if (t) {
      const start = Number(t[1]) * 60 + Number(t[2]);
      const dur = Math.max(5, Number(v.duration) || 60);
      ev.set('DTSTART', dateTime(dk, start), []);
      const endMin = start + dur;
      ev.set('DTEND', dateTime(addDays(dk, Math.floor(endMin / 1440)), endMin % 1440), []);
    } else {
      ev.set('DTSTART', dk, [['VALUE', 'DATE']]);
      ev.set('DTEND', addDays(dk, 1), [['VALUE', 'DATE']]);
    }
    const rep = REPEATS.find((r) => r[1] === v.repeat || r[0] === v.repeat)?.[0] || 'none';
    const u = /^(\d{4})-(\d{2})-(\d{2})$/.exec((v.until || '').trim());
    if (rep === 'none') ev.set('RRULE', null);
    else ev.set('RRULE', buildRRule(rep === 'WEEKDAYS'
      ? { freq: 'WEEKLY', byday: ['MO', 'TU', 'WE', 'TH', 'FR'], until: u ? u[1] + u[2] + u[3] : null }
      : { freq: rep, until: u ? u[1] + u[2] + u[3] : null }));
    ev.set('LAST-MODIFIED', stamp());
    ev.set('DTSTAMP', stamp());
    this.changed();
    this.render();
    return ev;
  }

  stats() {
    const open = this.todos().filter((t) => t.value('STATUS') !== 'COMPLETED').length;
    return { text: `${this.events().length} events · ${open} open to-do${open === 1 ? '' : 's'}` };
  }

  // Kept for callers that set the month directly.
  set month(d) { this.cursor = dateToKey(d); }
}

function fmtTime(min, plain = false) {
  const hh = Math.floor(min / 60);
  const mm = String(min % 60).padStart(2, '0');
  return plain ? `${String(hh).padStart(2, '0')}:${mm}` : `${hh}:${mm}`;
}
