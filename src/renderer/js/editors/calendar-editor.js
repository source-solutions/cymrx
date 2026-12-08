/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Production calendar: a month view over an iCalendar file, with the
 * project's shoot days shown alongside.
 */
import { parseICS, serializeICS, Component, dateKey, dateToKey, keyToDate, addDays, dateTime, minutesOf, uid, stamp } from '../ical.js';
import { Schedule } from '../schedule.js';
import { History, editingText } from '../history.js';

const h = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

export class CalendarEditor {
  constructor({ app, project, res }) {
    this.app = app;
    this.project = project;
    this.res = res;
    this.dirty = false;
    const now = new Date();
    this.month = new Date(now.getFullYear(), now.getMonth(), 1);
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
    // Open on the month of the first event, if any.
    const first = this.events().map((e) => dateKey(e.value('DTSTART'))).filter(Boolean).sort()[0];
    if (first) { const d = keyToDate(first); this.month = new Date(d.getFullYear(), d.getMonth(), 1); }
    this.render();
  }

  async loadShootDays() {
    this.shoot = new Map();
    const p = this.project;
    for (const n of p.tree().filter((x) => p.doctype(x.res) === 'ScheduleDocument')) {
      const open = this.app.editors.get(n.res)?.editor?.schedule;
      let s = open;
      if (!s && p.localFile(n.res)) s = new Schedule(await window.cymrx.project.readText(p.workdir, p.localFile(n.res)) || '');
      if (!s) continue;
      for (const d of s.shootDays()) {
        const list = this.shoot.get(d.key) || [];
        list.push({ label: d.off ? 'Day off' : `Shoot day ${d.number}`, off: d.off, scenes: s.scenesOn(d.key).length, doc: p.docTitle(n.res) });
        this.shoot.set(d.key, list);
      }
    }
  }

  events() { return this.cal.find('VEVENT').filter((e) => !e.value('X-CELTX-SCENE') && !e.value('X-CELTX-SHOOT-START') && !e.value('X-CELTX-SHOOT-END')); }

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

  render() {
    const head = h('div', 'cal-head');
    const prev = h('button', null, '◀'); const next = h('button', null, '▶'); const today = h('button', null, 'Today');
    prev.addEventListener('click', () => { this.month.setMonth(this.month.getMonth() - 1); this.render(); });
    next.addEventListener('click', () => { this.month.setMonth(this.month.getMonth() + 1); this.render(); });
    today.addEventListener('click', () => { const n = new Date(); this.month = new Date(n.getFullYear(), n.getMonth(), 1); this.render(); });
    const add = h('button', 'primary', '＋ Event');
    add.addEventListener('click', () => this.editEvent(null, dateToKey(new Date())));
    head.append(prev, today, next, h('h2', null, this.month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })), h('span', 'grow'), add);

    const grid = h('div', 'cal-grid');
    for (const d of ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']) grid.append(h('div', 'cal-dow', d));
    const first = new Date(this.month);
    const startKey = addDays(dateToKey(first), -first.getDay());
    const byDay = new Map();
    for (const e of this.events()) {
      const s = dateKey(e.value('DTSTART'));
      if (!s) continue;
      let end = dateKey(e.value('DTEND')) || s;
      if (e.param('DTSTART', 'VALUE') === 'DATE' && end > s) end = addDays(end, -1);
      for (let k = s; k <= end && k < addDays(s, 62); k = addDays(k, 1)) byDay.set(k, [...(byDay.get(k) || []), e]);
    }
    const todayKey = dateToKey(new Date());
    for (let i = 0; i < 42; i++) {
      const key = addDays(startKey, i);
      const d = keyToDate(key);
      const cell = h('div', `cal-cell${d.getMonth() !== this.month.getMonth() ? ' other' : ''}${key === todayKey ? ' today' : ''}`);
      cell.append(h('span', 'cal-date', String(d.getDate())));
      for (const sd of this.shoot.get(key) || []) {
        const b = h('div', `cal-shoot${sd.off ? ' off' : ''}`, sd.off ? 'Day off' : `${sd.label} · ${sd.scenes} sc`);
        b.title = sd.doc;
        cell.append(b);
      }
      for (const e of (byDay.get(key) || []).sort((a, b) => (a.value('DTSTART') || '').localeCompare(b.value('DTSTART') || ''))) {
        const allDay = e.param('DTSTART', 'VALUE') === 'DATE';
        const label = `${allDay ? '' : fmtTime(minutesOf(e.value('DTSTART'))) + ' '}${e.text('SUMMARY') || '(untitled)'}`;
        const ev = h('div', 'cal-event', label);
        ev.title = [e.text('SUMMARY'), e.text('LOCATION'), e.text('DESCRIPTION')].filter(Boolean).join('\n');
        ev.addEventListener('click', (x) => { x.stopPropagation(); this.editEvent(e, key); });
        cell.append(ev);
      }
      cell.addEventListener('dblclick', () => this.editEvent(null, key));
      grid.append(cell);
    }
    this.el.replaceChildren(head, grid);
  }

  async editEvent(e, key) {
    const allDay = e ? e.param('DTSTART', 'VALUE') === 'DATE' : true;
    const startKey = e ? dateKey(e.value('DTSTART')) : key;
    const fields = [
      ['summary', 'Title', e ? e.text('SUMMARY') : ''],
      ['date', 'Date (YYYY-MM-DD)', `${startKey.slice(0, 4)}-${startKey.slice(4, 6)}-${startKey.slice(6, 8)}`],
      ['time', 'Time (HH:MM, blank for all day)', allDay ? '' : fmtTime(minutesOf(e.value('DTSTART')), true)],
      ['duration', 'Duration (minutes)', e && !allDay ? String(Math.max(0, minutesOf(e.value('DTEND')) - minutesOf(e.value('DTSTART')))) || '60' : '60'],
      ['location', 'Location', e ? e.text('LOCATION') : ''],
      ['description', 'Notes', e ? e.text('DESCRIPTION') : '', null, 'textarea'],
    ];
    if (e) fields.push(['delete', 'Delete this event', 'no', ['no', 'yes']]);
    const v = await this.app.formDialog(e ? 'Edit Event' : 'New Event', fields);
    if (!v) return;
    if (v.delete === 'yes') {
      this.cal.children = this.cal.children.filter((c) => c !== e);
      this.changed();
      return this.render();
    }
    const k = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.date.trim());
    if (!k || !v.summary.trim()) return this.app.toast('An event needs a title and a date (YYYY-MM-DD).');
    const dk = k[1] + k[2] + k[3];
    let ev = e;
    if (!ev) {
      ev = new Component('VEVENT');
      ev.set('CREATED', stamp());
      ev.set('UID', uid());
      this.cal.children.push(ev);
    }
    ev.setText('SUMMARY', v.summary.trim());
    ev.setText('LOCATION', v.location.trim());
    ev.setText('DESCRIPTION', v.description.trim());
    const t = /^(\d{1,2}):(\d{2})$/.exec(v.time.trim());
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
    ev.set('LAST-MODIFIED', stamp());
    ev.set('DTSTAMP', stamp());
    this.changed();
    this.render();
  }

  stats() { return { text: `${this.events().length} events` }; }
}

function fmtTime(min, plain = false) {
  const hh = Math.floor(min / 60);
  const mm = String(min % 60).padStart(2, '0');
  return plain ? `${String(hh).padStart(2, '0')}:${mm}` : `${hh}:${mm}`;
}
