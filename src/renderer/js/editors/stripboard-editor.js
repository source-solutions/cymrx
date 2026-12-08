/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Shooting schedule (stripboard), call sheets and schedule reports.
 */
import { Schedule, stripColour, parseEighths, dayOutOfDays, keyToDate, dateToKey, addDays } from '../schedule.js';
import { Catalog } from '../catalog.js';
import { NS, lit } from '../rdf.js';
import { formatEighths } from './script-report.js';
import { History, editingText } from '../history.js';

const h = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const fmtDate = (key, opts = { weekday: 'short', month: 'short', day: 'numeric' }) => keyToDate(key).toLocaleDateString(undefined, opts);
const CALLSHEET_FIELDS = [
  ['calltime', 'General crew call', 'text'], ['prodocompany', 'Production company', 'text'], ['prodoteam', 'Key crew', 'area'],
  ['contactinfo', 'Contacts', 'area'], ['weather', 'Weather', 'text'], ['prodonotes', 'Notes', 'area'],
];

export class StripboardEditor {
  constructor({ app, project, res }) {
    this.app = app;
    this.project = project;
    this.res = res;
    this.dirty = false;
    this.schedule = new Schedule('');
    this.scenes = new Map(); // scene res -> info
    this.el = h('div', 'strip-desk');
    this.history = new History(() => this.schedule.serialize(), (s) => {
      this.schedule = new Schedule(s);
      this.markDirty();
      this.render();
    });
  }

  async load() {
    const file = this.project.localFile(this.res);
    const text = file ? await window.cymrx.project.readText(this.project.workdir, file) : null;
    this.schedule = new Schedule(text || '');
    await this.refreshScenes();
    if (!this.schedule.start) {
      const today = dateToKey(new Date());
      this.schedule.setRange(today, addDays(today, 4));
    }
    this.history.reset();
    this.render();
  }

  /** Collect scene info from every script (loading closed ones off-screen). */
  async refreshScenes() {
    this.scenes = await this.app.projectScenes();
    // Refresh cached facts on scheduled events.
    for (const e of this.schedule.sceneEvents()) {
      const info = this.scenes.get(e.value('X-CELTX-SCENE'));
      if (info) this.schedule.describe(e, info);
    }
  }

  serialize() { return this.schedule.serialize(); }

  async save() {
    let file = this.project.localFile(this.res);
    if (!file) { file = this.project.uniqueFileName('schedule', 'ics'); this.project.setLocalFile(this.res, file); }
    await window.cymrx.project.writeText(this.project.workdir, file, this.serialize());
    this.dirty = false;
  }

  markDirty() {
    if (!this.dirty) { this.dirty = true; this.app.onEditorDirty(this); }
    this.app.renderStats?.();
  }

  changed() {
    this.markDirty();
    this.history.commit();
  }

  undo() { if (editingText(this.el)) document.execCommand('undo'); else this.history.undo(); }
  redo() { if (editingText(this.el)) document.execCommand('redo'); else this.history.redo(); }


  /** Cast ID numbers: order of first appearance in the scripts. */
  castIds() {
    if (this._castIds) return this._castIds;
    const ids = new Map();
    for (const info of this.scenes.values()) for (const c of info.cast) if (!ids.has(c)) ids.set(c, ids.size + 1);
    this._castIds = ids;
    return ids;
  }

  /* ---------------- rendering ---------------- */

  render() {
    this._castIds = null;
    const s = this.schedule;
    const top = h('div', 'strip-top');
    const start = h('input'); start.type = 'date'; start.value = isoOf(s.start);
    const end = h('input'); end.type = 'date'; end.value = isoOf(s.end || s.start);
    const apply = () => {
      const a = keyOfIso(start.value); const b = keyOfIso(end.value);
      if (!a || !b || b < a) return this.app.toast('The shoot must end on or after its start date.');
      s.setRange(a, b);
      this.changed();
      this.render();
    };
    start.addEventListener('change', apply);
    end.addEventListener('change', apply);
    const lab = (t, input) => { const l = h('label', 'strip-range'); l.append(h('span', null, t), input); return l; };
    top.append(lab('Shoot starts', start), lab('ends', end));

    const board = h('div', 'strip-board');
    const scheduled = new Set(s.sceneEvents().map((e) => e.value('X-CELTX-SCENE')));
    // Unscheduled pool.
    const pool = this.dayColumn(null, [...this.scenes.keys()].filter((r) => !scheduled.has(r)));
    board.append(pool);
    for (const d of s.shootDays()) board.append(this.dayColumn(d, s.scenesOn(d.key).map((e) => e.value('X-CELTX-SCENE'))));
    this.el.replaceChildren(top, board);
  }

  dayColumn(day, sceneList) {
    const s = this.schedule;
    const col = h('section', `strip-day${day?.off ? ' off' : ''}${day ? '' : ' pool'}`);
    const head = h('header', 'strip-day-head');
    if (day) {
      const eighths = s.dayEighths(day.key);
      head.append(h('strong', null, day.off ? 'Day off' : `Day ${day.number}`), h('span', null, fmtDate(day.key)),
        h('span', 'muted', `${sceneList.length} sc · ${formatEighths(eighths)} pg`));
      if (day.moving) head.append(h('span', 'badge', 'Moving'));
      const menu = h('div', 'strip-day-tools');
      const off = h('button', 'icon', day.off ? '↺' : '⏸'); off.title = day.off ? 'Make a shoot day' : 'Mark as day off';
      off.addEventListener('click', () => { s.toggleFlag('X-CELTX-DAYOFF', day.key, 'Day off'); this.changed(); this.render(); });
      const mv = h('button', 'icon', '🚚'); mv.title = 'Toggle moving day';
      mv.addEventListener('click', () => { s.toggleFlag('X-CELTX-MOVING', day.key, 'Company move'); this.changed(); this.render(); });
      const cs = h('button', 'icon', '📋'); cs.title = 'Call sheet'; cs.disabled = day.off;
      cs.addEventListener('click', () => this.callSheet(day));
      menu.append(off, mv, cs);
      head.append(menu);
    } else {
      head.append(h('strong', null, 'Unscheduled'), h('span', 'muted', `${sceneList.length} scene${sceneList.length === 1 ? '' : 's'}`));
    }
    const list = h('div', 'strip-list');
    sceneList.forEach((r, i) => { const strip = this.strip(r, day, i); if (strip) list.append(strip); });
    if (!sceneList.length) list.append(h('div', 'strip-empty', day ? (day.off ? '' : 'Drop scenes here') : 'All scenes are scheduled'));
    const dropAt = (e, index) => {
      e.preventDefault(); e.stopPropagation();
      col.classList.remove('drop');
      const r = e.dataTransfer.getData('text/x-cymrx-strip');
      if (!r) return;
      if (!day) s.unschedule(r);
      else if (!day.off) s.place(r, day.key, index, this.scenes.get(r));
      this.changed();
      this.render();
    };
    col.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/x-cymrx-strip') && !day?.off) { e.preventDefault(); col.classList.add('drop'); } });
    col.addEventListener('dragleave', (e) => { if (!col.contains(e.relatedTarget)) col.classList.remove('drop'); });
    col.addEventListener('drop', (e) => dropAt(e, sceneList.length));
    list.addEventListener('drop', (e) => {
      const strip = e.target.closest('.strip');
      dropAt(e, strip ? Number(strip.dataset.index) : sceneList.length);
    });
    col.append(head, list);
    return col;
  }

  strip(r, day, i) {
    const info = this.scenes.get(r);
    const ev = this.schedule.eventFor(r);
    const facts = info || (ev && {
      ordinal: ev.value('X-CELTX-ORDINAL'), heading: ev.text('SUMMARY'), intext: ev.value('X-CELTX-INTEXT'),
      daynight: ev.value('X-CELTX-DAYNIGHT'), setting: ev.text('X-CELTX-SETTING'), eighths: ev.value('X-CELTX-EIGHTHS'), cast: [], missing: true,
    });
    if (!facts) return null;
    const el = h('div', `strip ${stripColour(facts.intext, facts.daynight)}${facts.missing ? ' missing' : ''}`);
    el.draggable = true;
    el.dataset.index = i;
    if (ev?.value('X-CELTX-COMPLETED')) el.classList.add('done');
    const ids = this.castIds();
    el.append(h('span', 'strip-num', facts.ordinal || '—'), h('span', 'strip-ie', (facts.intext || '').replace(/\.$/, '')),
      h('span', 'strip-set', facts.setting || facts.heading || ''), h('span', 'strip-dn', facts.daynight || ''),
      h('span', 'strip-pg', facts.eighths != null ? formatEighths(parseEighths(facts.eighths)) : ''),
      h('span', 'strip-cast', (facts.cast || []).map((c) => ids.get(c)).filter(Boolean).sort((a, b) => a - b).join(', ')));
    el.title = `${facts.heading || ''}${facts.script ? `\n${facts.script}` : ''}${facts.missing ? '\n(scene no longer in the script)' : ''}`;
    el.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-cymrx-strip', r); el.classList.add('dragging'); });
    el.addEventListener('dragend', () => el.classList.remove('dragging'));
    if (day) {
      el.addEventListener('dblclick', () => {
        this.schedule.setCompleted(r, !ev?.value('X-CELTX-COMPLETED'));
        this.changed();
        this.render();
      });
    }
    return el;
  }

  stats() {
    const s = this.schedule;
    const days = s.shootDays().filter((d) => d.number).length;
    const total = this.scenes.size;
    const done = s.sceneEvents().length;
    return { text: `${days} shoot days · ${done}/${total} scenes scheduled · double-click a strip to mark it shot` };
  }

  /* ---------------- call sheets ---------------- */

  csField(name, key) {
    const g = this.project.g;
    return g.str(this.res, `${NS.CX}callsheet_${name}_${key}`) || g.str(this.res, `${NS.CX}callsheet_${name}`);
  }

  async callSheet(day) {
    const v = await this.app.formDialog(`Call Sheet — Day ${day.number}, ${fmtDate(day.key, { weekday: 'long', month: 'long', day: 'numeric' })}`,
      CALLSHEET_FIELDS.map(([n, label, kind]) => [n, label, this.csField(n, day.key), null, kind === 'area' ? 'textarea' : null]));
    if (!v) return;
    const g = this.project.g;
    for (const [n] of CALLSHEET_FIELDS) {
      // Shared fields (company, team, contacts) are stored once, as in Celtx;
      // day-specific ones (call time, weather, notes) per day.
      const perDay = ['calltime', 'weather', 'prodonotes'].includes(n);
      const p = perDay ? `${NS.CX}callsheet_${n}_${day.key}` : `${NS.CX}callsheet_${n}`;
      if (v[n]) g.set(this.res, p, lit(v[n])); else g.remove(this.res, p);
    }
    this.project.touch('props');
    await this.app.exportHTMLToPDF(this.callSheetDOM(day), `Call Sheet Day ${day.number}.pdf`, { landscape: false });
  }

  callSheetDOM(day) {
    const s = this.schedule;
    const catalog = new Catalog(this.project);
    const days = s.shootDays().filter((d) => d.number);
    const root = h('div', 'cs-print');
    const head = h('header', 'cs-head');
    head.append(h('div', 'cs-title', this.project.title), h('div', 'cs-company', this.csField('prodocompany', day.key)));
    const meta = h('div', 'cs-meta');
    meta.append(h('div', 'cs-big', `Day ${day.number} of ${days.length}`), h('div', null, fmtDate(day.key, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })),
      h('div', 'cs-call', `General call: ${this.csField('calltime', day.key) || '—'}`), h('div', null, `Weather: ${this.csField('weather', day.key) || '—'}`));
    head.append(meta);
    root.append(head);
    const table = (cols, rows) => {
      const t = h('table', 'cs-table');
      const tr = t.createTHead().insertRow();
      for (const c of cols) tr.append(h('th', null, c));
      const tb = t.createTBody();
      for (const r of rows) { const x = tb.insertRow(); for (const c of r) x.insertCell().textContent = c; }
      return t;
    };
    const events = s.scenesOn(day.key);
    const ids = this.castIds();
    const castToday = new Map();
    const rows = events.map((e) => {
      const r = e.value('X-CELTX-SCENE');
      const info = this.scenes.get(r) || {};
      for (const c of info.cast || []) castToday.set(c, (castToday.get(c) || []).concat(info.ordinal || ''));
      return [info.ordinal || e.value('X-CELTX-ORDINAL') || '', `${info.intext || ''} ${info.setting || e.text('X-CELTX-SETTING')}`.trim(),
        info.daynight || e.value('X-CELTX-DAYNIGHT') || '', formatEighths(parseEighths(info.eighths ?? e.value('X-CELTX-EIGHTHS'))),
        (info.cast || []).map((c) => ids.get(c)).sort((a, b) => a - b).join(', '), info.location || e.text('LOCATION') || ''];
    });
    root.append(h('h3', null, 'Scenes'), table(['Sc.', 'Set', 'D/N', 'Pages', 'Cast', 'Location'], rows));
    const g = this.project.g;
    const castRows = [...castToday.keys()].sort((a, b) => ids.get(a) - ids.get(b)).map((name) => {
      const item = catalog.find('Cast', name);
      const actor = item && g.get(item, NS.CX + 'actor')?.v;
      return [String(ids.get(name)), name, actor ? catalog.title(actor) : '', castToday.get(name).join(', '), ''];
    });
    root.append(h('h3', null, 'Cast'), table(['ID', 'Character', 'Actor', 'Scenes', 'Call'], castRows));
    for (const [n, label] of [['prodoteam', 'Key crew'], ['contactinfo', 'Contacts'], ['prodonotes', 'Notes']]) {
      const v = this.csField(n, day.key);
      if (v) root.append(h('h3', null, label), h('div', 'cs-block', v));
    }
    const nextDay = days.find((d) => d.key > day.key);
    if (nextDay) {
      const adv = s.scenesOn(nextDay.key).map((e) => e.text('SUMMARY')).join(' · ');
      root.append(h('h3', null, `Advance schedule — Day ${nextDay.number}, ${fmtDate(nextDay.key)}`), h('div', 'cs-block', adv || 'No scenes scheduled.'));
    }
    return root;
  }

  /* ---------------- reports ---------------- */

  reportDOM() {
    const s = this.schedule;
    const root = h('div', 'sched-print');
    root.append(h('h1', null, `${this.project.title} — Shooting Schedule`));
    const ids = this.castIds();
    const castByDay = new Map();
    for (const d of s.shootDays()) {
      const sec = h('section', 'sched-day');
      if (d.off) { sec.append(h('h2', 'off', `${fmtDate(d.key, { weekday: 'long', month: 'long', day: 'numeric' })} — Day off`)); root.append(sec); continue; }
      const events = s.scenesOn(d.key);
      sec.append(h('h2', null, `Day ${d.number} — ${fmtDate(d.key, { weekday: 'long', month: 'long', day: 'numeric' })}${d.moving ? ' — company move' : ''} — ${formatEighths(s.dayEighths(d.key))} pages`));
      const t = h('table', 'cs-table');
      const tr = t.createTHead().insertRow();
      for (const c of ['Sc.', 'I/E', 'Set', 'D/N', 'Pages', 'Cast']) tr.append(h('th', null, c));
      const tb = t.createTBody();
      const names = new Set();
      for (const e of events) {
        const info = this.scenes.get(e.value('X-CELTX-SCENE')) || {};
        (info.cast || []).forEach((c) => names.add(c));
        const row = tb.insertRow();
        row.className = stripColour(info.intext || e.value('X-CELTX-INTEXT'), info.daynight || e.value('X-CELTX-DAYNIGHT'));
        for (const v of [info.ordinal || e.value('X-CELTX-ORDINAL'), info.intext || e.value('X-CELTX-INTEXT'), info.setting || e.text('X-CELTX-SETTING'),
          info.daynight || e.value('X-CELTX-DAYNIGHT'), formatEighths(parseEighths(info.eighths ?? e.value('X-CELTX-EIGHTHS'))),
          (info.cast || []).map((c) => ids.get(c)).sort((a, b) => a - b).join(', ')]) row.insertCell().textContent = v || '';
      }
      castByDay.set(d.key, names);
      if (!events.length) sec.append(h('p', 'muted', 'No scenes scheduled.')); else sec.append(t);
      root.append(sec);
    }
    // Day out of days.
    const dood = dayOutOfDays(s.shootDays(), castByDay);
    if (dood.rows.length) {
      const sec = h('section', 'sched-dood');
      sec.append(h('h2', null, 'Cast Day Out of Days'));
      const t = h('table', 'cs-table dood');
      const tr = t.createTHead().insertRow();
      tr.append(h('th', null, 'ID'), h('th', null, 'Character'));
      for (const d of dood.days) tr.append(h('th', null, String(d.number)));
      tr.append(h('th', null, 'Work'), h('th', null, 'Hold'));
      const tb = t.createTBody();
      for (const r of dood.rows) {
        const row = tb.insertRow();
        row.insertCell().textContent = String(ids.get(r.name) || '');
        row.insertCell().textContent = r.name;
        for (const c of r.codes) row.insertCell().textContent = c;
        row.insertCell().textContent = String(r.workDays);
        row.insertCell().textContent = String(r.holdDays);
      }
      sec.append(t, h('p', 'muted', 'SW start work · W work · WF work finish · SWF start/work/finish · H hold'));
      root.append(sec);
    }
    return root;
  }
}

function isoOf(key) { return key ? `${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6, 8)}` : ''; }
function keyOfIso(v) { return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v.replace(/-/g, '') : null; }

export { CALLSHEET_FIELDS, keyToDate };
