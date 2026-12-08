/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Shooting schedule model over an iCalendar file, compatible with Celtx:
 *  - all-day events flagged X-CELTX-SHOOT-START / X-CELTX-SHOOT-END bound
 *    the shoot;
 *  - each scheduled scene is a timed VEVENT on its shoot day with
 *    X-CELTX-SCENE (scene record URI), X-CELTX-ORDINAL, X-CELTX-SETTING,
 *    X-CELTX-INTEXT, X-CELTX-DAYNIGHT, X-CELTX-EIGHTHS, X-CELTX-COMPLETED;
 *  - X-CELTX-DAYOFF / X-CELTX-MOVING mark days off and moving days.
 * Order within a day follows DTSTART.
 */
import { Component, parseICS, serializeICS, dateKey, addDays, dateTime, minutesOf, uid, stamp, keyToDate, dateToKey } from './ical.js';

const DAY_START = 8 * 60;
const SLOT = 30;

export function stripColour(intext, daynight) {
  const ext = /EXT/i.test(intext || '') && !/^INT\.?$/i.test(intext || '');
  const night = /NIGHT|EVENING|DUSK/i.test(daynight || '');
  if (ext && night) return 'ext-night';
  if (ext) return 'ext-day';
  if (night) return 'int-night';
  return 'int-day';
}

export class Schedule {
  constructor(text) {
    this.cal = parseICS(text);
    if (!this.cal.value('VERSION')) this.cal.set('VERSION', '2.0');
    if (!this.cal.value('PRODID')) this.cal.set('PRODID', '-//Cymrx//Cymrx//EN');
  }

  serialize() { return serializeICS(this.cal); }

  events() { return this.cal.find('VEVENT'); }

  newEvent(summary) {
    const e = new Component('VEVENT');
    const now = stamp();
    e.set('CREATED', now);
    e.set('LAST-MODIFIED', now);
    e.set('DTSTAMP', now);
    e.set('UID', uid());
    e.setText('SUMMARY', summary);
    this.cal.children.push(e);
    return e;
  }

  touch(e) { e.set('LAST-MODIFIED', stamp()); e.set('DTSTAMP', stamp()); }

  /* ---------------- shoot range ---------------- */

  marker(flag) { return this.events().find((e) => e.value(flag)) || null; }

  get start() { return dateKey(this.marker('X-CELTX-SHOOT-START')?.value('DTSTART')); }
  get end() { return dateKey(this.marker('X-CELTX-SHOOT-END')?.value('DTSTART')); }

  setRange(startKey, endKey) {
    for (const [flag, key, label] of [['X-CELTX-SHOOT-START', startKey, 'Shoot start'], ['X-CELTX-SHOOT-END', endKey, 'Shoot end']]) {
      let e = this.marker(flag);
      if (!e) { e = this.newEvent(label); e.set(flag, 'TRUE'); }
      const tz = e.param('DTSTART', 'TZID');
      const params = [['VALUE', 'DATE'], ...(tz ? [['TZID', tz]] : [])];
      e.set('DTSTART', key, params);
      e.set('DTEND', addDays(key, 1), params);
      this.touch(e);
    }
  }

  /** Every date in the shoot (inclusive), extended to cover scheduled scenes. */
  days() {
    const keys = new Set(this.sceneEvents().map((e) => dateKey(e.value('DTSTART'))).filter(Boolean));
    let s = this.start;
    let e = this.end;
    for (const k of keys) { if (!s || k < s) s = k; if (!e || k > e) e = k; }
    if (!s) return [];
    if (!e || e < s) e = s;
    const out = [];
    for (let k = s; k <= e && out.length < 1000; k = addDays(k, 1)) out.push(k);
    return out;
  }

  flagged(flag) {
    return new Set(this.events().filter((e) => e.value(flag)).map((e) => dateKey(e.value('DTSTART'))));
  }

  daysOff() { return this.flagged('X-CELTX-DAYOFF'); }
  movingDays() { return this.flagged('X-CELTX-MOVING'); }

  toggleFlag(flag, key, label) {
    const existing = this.events().find((e) => e.value(flag) && dateKey(e.value('DTSTART')) === key);
    if (existing) { this.cal.children = this.cal.children.filter((c) => c !== existing); return false; }
    const e = this.newEvent(label);
    e.set(flag, 'TRUE');
    e.set('DTSTART', key, [['VALUE', 'DATE']]);
    e.set('DTEND', addDays(key, 1), [['VALUE', 'DATE']]);
    return true;
  }

  /** Shoot days numbered 1..n, skipping days off. */
  shootDays() {
    const off = this.daysOff();
    let n = 0;
    return this.days().map((key) => ({ key, off: off.has(key), moving: this.movingDays().has(key), number: off.has(key) ? null : ++n }));
  }

  /* ---------------- scenes ---------------- */

  sceneEvents() { return this.events().filter((e) => e.value('X-CELTX-SCENE')); }

  eventFor(sceneRes) { return this.sceneEvents().find((e) => e.value('X-CELTX-SCENE') === sceneRes) || null; }

  scenesOn(key) {
    return this.sceneEvents().filter((e) => dateKey(e.value('DTSTART')) === key)
      .sort((a, b) => (a.value('DTSTART') || '').localeCompare(b.value('DTSTART') || ''));
  }

  /** Fill/refresh an event's cached scene facts. info: {ordinal, heading, setting, intext, daynight, eighths, location} */
  describe(e, info) {
    e.setText('SUMMARY', `${info.ordinal ? info.ordinal + '. ' : ''}${info.heading || ''}`.trim());
    e.set('X-CELTX-ORDINAL', info.ordinal || null);
    e.setText('X-CELTX-SETTING', info.setting || null);
    e.set('X-CELTX-INTEXT', info.intext || null);
    e.set('X-CELTX-DAYNIGHT', info.daynight || null);
    e.set('X-CELTX-EIGHTHS', info.eighths != null ? String(info.eighths) : null);
    if (info.location) e.setText('LOCATION', info.location);
  }

  /** Schedule (or move) a scene onto day `key` at position `index`. */
  place(sceneRes, key, index, info) {
    let e = this.eventFor(sceneRes);
    if (!e) {
      e = this.newEvent('');
      e.set('X-CELTX-SCENE', sceneRes);
    }
    const oldKey = dateKey(e.value('DTSTART'));
    if (info) this.describe(e, info);
    const list = this.scenesOn(key).filter((x) => x !== e);
    list.splice(Math.max(0, Math.min(index ?? list.length, list.length)), 0, e);
    this.renumber(key, list);
    // Close the gap on the day the scene came from.
    if (oldKey && oldKey !== key) this.renumber(oldKey, this.scenesOn(oldKey));
    return e;
  }

  renumber(key, list) {
    list.forEach((ev, i) => {
      const tz = ev.param('DTSTART', 'TZID');
      const params = tz ? [['TZID', tz]] : [];
      ev.set('DTSTART', dateTime(key, DAY_START + i * SLOT), params);
      ev.set('DTEND', dateTime(key, DAY_START + (i + 1) * SLOT), params);
      this.touch(ev);
    });
  }

  unschedule(sceneRes) {
    const e = this.eventFor(sceneRes);
    if (!e) return;
    const key = dateKey(e.value('DTSTART'));
    this.cal.children = this.cal.children.filter((c) => c !== e);
    if (key) this.renumber(key, this.scenesOn(key));
  }

  setCompleted(sceneRes, done) {
    const e = this.eventFor(sceneRes);
    if (e) { e.set('X-CELTX-COMPLETED', done ? 'YES' : null); this.touch(e); }
  }

  /** Total eighths per day. */
  dayEighths(key) {
    return this.scenesOn(key).reduce((n, e) => n + parseEighths(e.value('X-CELTX-EIGHTHS')), 0);
  }

  /** Remove events for scenes that no longer exist. */
  prune(validScenes) {
    const before = this.cal.children.length;
    this.cal.children = this.cal.children.filter((c) => c.name !== 'VEVENT' || !c.value('X-CELTX-SCENE') || validScenes.has(c.value('X-CELTX-SCENE')));
    return before - this.cal.children.length;
  }
}

/** "1 3/8" | "3/8" | "11" (eighths) → eighths. */
export function parseEighths(v) {
  if (v == null || v === '') return 0;
  const s = String(v).trim();
  const m = /^(?:(\d+)\s+)?(\d+)\/8$/.exec(s);
  if (m) return Number(m[1] || 0) * 8 + Number(m[2]);
  if (/^\d+$/.test(s)) return Number(s) * 8;
  return 0;
}

/**
 * Day-out-of-days for cast: for each cast member, a code per shoot day:
 * SW (start work), W (work), WF (work finish), SWF (single day), H (hold).
 * scheduleDays: [{key, number}], castByDay: Map(key -> Set(name))
 */
export function dayOutOfDays(scheduleDays, castByDay) {
  const work = scheduleDays.filter((d) => d.number != null);
  const names = new Set();
  for (const s of castByDay.values()) for (const n of s) names.add(n);
  const rows = [];
  for (const name of [...names].sort()) {
    const worked = work.map((d) => castByDay.get(d.key)?.has(name) || false);
    const first = worked.indexOf(true);
    const last = worked.lastIndexOf(true);
    const codes = worked.map((w, i) => {
      if (i < first || i > last) return '';
      if (!w) return 'H';
      if (first === last) return 'SWF';
      if (i === first) return 'SW';
      if (i === last) return 'WF';
      return 'W';
    });
    rows.push({ name, codes, workDays: worked.filter(Boolean).length, holdDays: codes.filter((c) => c === 'H').length });
  }
  return { days: work, rows };
}

export { dateKey, keyToDate, dateToKey, addDays };
