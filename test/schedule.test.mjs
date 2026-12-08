// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { parseICS, serializeICS, escapeText, unescapeText } from '../src/renderer/js/ical.js';
import { Schedule, parseEighths, dayOutOfDays, stripColour } from '../src/renderer/js/schedule.js';

test('iCalendar text escaping and folding', () => {
  assert.equal(unescapeText(escapeText('a, b; c\\d\nline')), 'a, b; c\\d\nline');
  const cal = parseICS('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nSUMMARY:' + 'x'.repeat(200) + '\r\nDESCRIPTION;LANGUAGE=en:a\\, b\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n');
  const out = serializeICS(cal);
  assert.ok(out.split('\r\n').every((l) => l.length <= 76));
  const again = parseICS(out);
  assert.equal(again.find('VEVENT')[0].text('SUMMARY'), 'x'.repeat(200));
  assert.equal(again.find('VEVENT')[0].text('DESCRIPTION'), 'a, b');
  assert.equal(again.find('VEVENT')[0].param('DESCRIPTION', 'LANGUAGE'), 'en');
});

test('schedule: range, placing, ordering, moving, days off', () => {
  const s = new Schedule('');
  s.setRange('20270301', '20270305');
  assert.deepEqual(s.days(), ['20270301', '20270302', '20270303', '20270304', '20270305']);
  s.place('urn:s1', '20270301', 0, { ordinal: '1', heading: 'INT. A', intext: 'INT', daynight: 'DAY', eighths: '1 2/8' });
  s.place('urn:s2', '20270301', 0, { ordinal: '2', heading: 'EXT. B', intext: 'EXT', daynight: 'NIGHT', eighths: '3/8' });
  assert.deepEqual(s.scenesOn('20270301').map((e) => e.value('X-CELTX-SCENE')), ['urn:s2', 'urn:s1']);
  assert.equal(s.dayEighths('20270301'), 13);
  s.place('urn:s2', '20270302', 0);
  assert.deepEqual(s.scenesOn('20270301').map((e) => e.value('X-CELTX-SCENE')), ['urn:s1']);
  assert.equal(s.scenesOn('20270301')[0].value('DTSTART'), '20270301T080000');
  s.toggleFlag('X-CELTX-DAYOFF', '20270303', 'Day off');
  assert.deepEqual(s.shootDays().map((d) => d.number), [1, 2, null, 3, 4]);
  s.unschedule('urn:s1');
  assert.equal(s.sceneEvents().length, 1);
  // Survives serialization.
  const s2 = new Schedule(s.serialize());
  assert.equal(s2.start, '20270301');
  assert.equal(s2.eventFor('urn:s2').text('SUMMARY'), '2. EXT. B');
  assert.ok(s2.daysOff().has('20270303'));
});

test('eighths, strip colours, day out of days', () => {
  assert.equal(parseEighths('1 3/8'), 11);
  assert.equal(parseEighths('5/8'), 5);
  assert.equal(parseEighths('2'), 16);
  assert.equal(stripColour('EXT.', 'NIGHT'), 'ext-night');
  assert.equal(stripColour('INT.', 'DAY'), 'int-day');
  const days = [{ key: 'a', number: 1 }, { key: 'b', number: 2 }, { key: 'c', number: 3 }];
  const dood = dayOutOfDays(days, new Map([['a', new Set(['ANN', 'BO'])], ['c', new Set(['ANN'])]]));
  assert.deepEqual(dood.rows.find((r) => r.name === 'ANN').codes, ['SW', 'H', 'WF']);
  assert.deepEqual(dood.rows.find((r) => r.name === 'BO').codes, ['SWF', '', '']);
});

const SAMPLES = 'upstream/celtx/celtx/app/profile/CeltxSamples';
if (fs.existsSync(SAMPLES)) {
  test('sample schedules round-trip and are understood', async () => {
    let scenes = 0;
    for (const f of fs.readdirSync(SAMPLES).filter((x) => x.endsWith('.celtx'))) {
      const zip = await JSZip.loadAsync(fs.readFileSync(path.join(SAMPLES, f)));
      for (const n of Object.keys(zip.files).filter((x) => x.endsWith('.ics'))) {
        const text = await zip.file(n).async('string');
        const s = new Schedule(text);
        const again = new Schedule(s.serialize());
        assert.equal(again.serialize(), s.serialize(), `${f}/${n} not stable`);
        assert.equal(again.cal.find('VTIMEZONE').length, s.cal.find('VTIMEZONE').length);
        scenes += s.sceneEvents().length;
        assert.ok(s.days().length >= 1);
      }
    }
    assert.ok(scenes >= 2, 'expected scheduled scenes in samples');
  });
}
