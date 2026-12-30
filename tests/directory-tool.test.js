'use strict';
// tools/directory.mjs: which journals to check next, and putting approved changes in safely.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const L = require('../public/logic.js');
const load = () => import('../tools/directory.mjs');
const file = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8').replace(/\r\n/g, '\n'); // Git on Windows may check out CRLF
const T = '2027-02-02';
const e = (id, over) => Object.assign({ id, name: id.toUpperCase(), url: 'https://' + id + '.example', windows: [['02-01', '03-01']], fee: 0, maxPoems: 5, simSubs: 'yes', pays: 'no', reprints: 'no', replyDays: 60, format: ['online'], focus: [], tags: [], note: 'A journal.', checked: '2026-12-15' }, over);
const small = () => ({ version: 1, rev: 4, checked: '2026-12-15', about: 'x', journals: [
  e('full', { windows: [['09-01', '10-01']] }), e('soon', { windows: [['03-10', '04-01']] }), e('blank', { fee: null, replyDays: null, windows: undefined }),
  e('fresh', { checked: '2027-01-30', fee: null }), e('past', { windows: [['10-15', '12-01', 2026]] }), e('dead', { checked: '2027-01-30' }),
] });

test('the shipped directory has nothing the app would drop, and is written the way the tool writes it', async () => {
  const { problems, format, formatWatch } = await load();
  const raw = JSON.parse(file('public', 'directory.json'));
  assert.deepEqual(problems(raw), []);
  assert.equal(format(raw), file('public', 'directory.json'));
  const watch = JSON.parse(file('tools', 'directory-watch.json'));
  assert.equal(formatWatch(watch), file('tools', 'directory-watch.json'));
  const names = new Set(raw.journals.map((j) => j.name.toLowerCase()));
  for (const x of watch.look) assert.ok(raw.journals.some((j) => j.id === x.id), x.id + ' is not in the directory');
  for (const c of watch.candidates) assert.ok(!names.has(c.name.toLowerCase()), c.name + ' is already in the directory');
});

test('due: dates that ran out, periods about to open and blanks come first; what was just checked waits', async () => {
  const { dueList, gaps } = await load();
  const rows = dueList(small(), { look: [{ id: 'dead', why: 'the link broke' }] }, T, 10);
  assert.deepEqual(rows.map((r) => r.id), ['dead', 'blank', 'soon', 'past', 'full']);
  assert.deepEqual(rows[1].missing, ['dates', 'fee', 'reply time']);
  assert.match(rows[2].why.join(), /opens within two months/);
  assert.match(rows[3].why.join(), /dates it announced have passed/);
  assert.match(rows[4].onFile, /September 1 to October 1|Sep 1 to Oct 1/);
  assert.equal(dueList(small(), {}, T, 2).length, 2);
  assert.deepEqual(gaps(L.loadDirectory(small()).journals[0], T), []);
});

test('apply: approved changes go in with the date, and the revision goes up', async () => {
  const { applyChanges, format, problems } = await load();
  const raw = small();
  const next = applyChanges(raw, { update: { blank: { fee: 3, windows: [['01-01', '02-01']], rules: { types: ['pdf', 'docx'], maxPages: 10 } }, past: { windows: null } }, confirm: ['soon'], remove: ['dead'],
    add: [e('newer', { focus: ['faith'], checked: undefined })] }, T);
  assert.equal(raw.journals.length, 6, 'the old one is left alone');
  assert.equal(next.rev, 5);
  assert.equal(next.checked, T);
  const by = Object.fromEntries(L.loadDirectory(next).journals.map((x) => [x.id, x]));
  assert.equal(by.blank.fee, 3);
  assert.deepEqual(by.blank.rules.types, ['docx', 'pdf']);
  assert.equal(by.past.windowsUnknown, true);
  assert.deepEqual([by.blank.checked, by.soon.checked, by.newer.checked, by.full.checked], [T, T, T, '2026-12-15']);
  assert.ok(!by.dead);
  assert.deepEqual(problems(JSON.parse(format(next))), []);
});

test('apply: what was dealt with comes off the watch list', async () => {
  const { tidyWatch, formatWatch } = await load();
  const watch = { look: [{ id: 'a', why: 'link' }, { id: 'b', why: 'link' }, { id: 'c', why: 'quiet' }], candidates: [{ name: 'New One' }, { name: 'Later: On', why: 'no "2026" issue, yet' }] };
  const t = tidyWatch(watch, { update: { a: { url: 'https://a.example' }, b: { fee: 3 } }, confirm: ['c'], add: [{ name: 'new one' }] });
  assert.deepEqual(t, { look: [{ id: 'b', why: 'link' }], candidates: [watch.candidates[1]] });
  assert.deepEqual(JSON.parse(formatWatch(t)), t);
  assert.deepEqual(JSON.parse(formatWatch(tidyWatch(watch, { remove: ['a', 'b', 'c'], add: watch.candidates }))), { look: [], candidates: [] });
});

test('apply: refuses what the app would drop or misread, and says what', async () => {
  const { applyChanges } = await load();
  const no = (changes, re) => assert.throws(() => applyChanges(small(), changes, T), re);
  no({ update: { nope: { fee: 1 } } }, /No journal called nope/);
  no({ update: { full: { windows: [['13-01', '14-01']] } } }, /reading period would be dropped/);
  no({ update: { full: { focus: ['cats'] } } }, /unknown focus cats/);
  no({ update: { full: { fee: 'three' } } }, /fee is not a number/);
  no({ update: { full: { note: 'One \u2014 two' } } }, /has a dash/);
  no({ update: { full: { url: 'http://full.example' } } }, /https/);
  no({ update: { full: { payPerPoem: 20 } } }, /does not say it pays/);
  no({ update: { full: { rules: { via: 'pigeon' } } } }, /rule via/);
  no({ update: { full: { id: 'other' } } }, /an id never changes/);
  no({ add: [e('full')] }, /used twice/);
  no({ add: [e('x', { colour: 'red' })] }, /unknown field colour/);
});
