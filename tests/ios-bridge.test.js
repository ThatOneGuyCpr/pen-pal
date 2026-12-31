// The iPhone app's bridge (ios/PenPal/bridge.js), loaded the way iOS's JavaScriptCore loads it:
// logic.js and bridge.js run in a bare global context with no module, window or DOM.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function bridge() {
  const ctx = vm.createContext({});
  for (const f of ['public/logic.js', 'ios/PenPal/bridge.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), ctx, { filename: f });
  }
  ctx.PP.loadDirectory(fs.readFileSync(path.join(__dirname, '..', 'public', 'directory.json'), 'utf8'));
  return ctx.PP;
}
const J = (s) => JSON.parse(s);
const TODAY = '2026-11-24';
// Shaped like a real Pen Pal file from the Windows app.
const DOC = {
  rev: 13, saveId: 'pc1', savedOn: 'DESKTOP', savedAt: '2026-11-24T09:02:00', lineage: ['pc0'],
  poems: [{ id: 'p1', title: 'Salt', status: 'ready' }, { id: 'p2', title: 'Tide Chart', status: 'ready' }, { id: 'p3', title: 'Ferry', status: 'draft' }],
  journals: [
    { id: 'pl', name: 'Poet Lore', opens: '2025-04-01', closes: '2025-05-31', repeat: 'yearly', extraWindows: [{ opens: '10-01', closes: '11-30' }], notify: true, replyDays: 210, pays: 'yes', fee: 0, maxPoems: 5, simSubs: 'yes' },
    { id: 'kw', name: 'Kweli Journal', opens: '2025-09-01', closes: '2026-05-30', repeat: 'yearly', pays: 'yes', fee: 0, maxPoems: 3 },
    { id: 'rm', name: 'Rust & Moth', opens: '2026-12-01', closes: '2026-12-20', repeat: 'yearly', extraWindows: [{ opens: '06-01', closes: '06-20' }, { opens: '09-01', closes: '09-20' }, { opens: '12-01', closes: '12-20' }], notify: true, replyDays: 60, pays: 'no', simSubs: 'yes' },
  ],
  submissions: [{ id: 's1', journalId: 'kw', poemIds: ['p3'], sentDate: '2026-07-01', status: 'pending' }],
  settings: { theme: 'dark', notifyDays: 3 },
};

test('loads a Windows file and keeps everything, save chain included', () => {
  const PP = bridge();
  const m = J(PP.load(JSON.stringify(DOC)));
  assert.deepEqual([m.rev, m.saveId, m.lineage], [13, 'pc1', ['pc0']]);
  const back = J(PP.json());
  assert.equal(back.journals.length, 3);
  assert.equal(back.settings.theme, 'dark');
});

test('Desk: closing soon, opening soon with its reminder date, open now, waiting', () => {
  const PP = bridge();
  PP.load(JSON.stringify(DOC));
  const d = J(PP.desk(TODAY));
  assert.equal(d.dateLabel, 'Tuesday, Nov 24');
  assert.deepEqual(d.closing.map((c) => [c.name, c.chip, c.tone]), [['Poet Lore', '6 days left', 'red']]);
  assert.equal(d.closing[0].detail, 'Closes Nov 30. Free, up to 5 poems, pays.');
  assert.deepEqual(d.opening.map((c) => [c.name, c.chip]), [['Rust & Moth', 'In 7 days']]);
  assert.match(d.opening[0].detail, /Opens Dec 1, closes Dec 20\. Reminder on Nov 28\./);
  assert.deepEqual(d.open.map((c) => c.name), ['Kweli Journal']);
  assert.equal(d.waiting[0].titles, 'Ferry');
  assert.deepEqual(d.needs.map((n) => n.kind), ['followup']); // 146 days at Kweli, past the 90-day default
  assert.equal(d.fees.label, 'Fees in November');
});

test('journals list, filters and a journal page with its year bar', () => {
  const PP = bridge();
  PP.load(JSON.stringify(DOC));
  const all = J(PP.journals(TODAY, 'all', ''));
  assert.deepEqual(all.items.map((i) => i.name), ['Poet Lore', 'Kweli Journal', 'Rust & Moth']);
  assert.deepEqual(J(PP.journals(TODAY, 'bells', '')).items.map((i) => i.name), ['Poet Lore', 'Rust & Moth']);
  assert.deepEqual(J(PP.journals(TODAY, 'open', 'kweli')).items.map((i) => i.name), ['Kweli Journal']);
  const rm = J(PP.journal('rm', TODAY));
  assert.equal(rm.periodsTitle, 'Reading periods, every year, 3 windows');
  assert.equal(rm.periodsText, 'Jun 1 to Jun 20; Sep 1 to Sep 20; Dec 1 to Dec 20.');
  assert.equal(rm.bars.length, 3);
  assert.ok(rm.todayPos > 0.89 && rm.todayPos < 0.9);
  assert.equal(rm.remindText, 'Nov 28 and Dec 17, 9 AM');
  assert.equal(rm.facts[0].value, 'About 60 days');
  assert.equal(rm.form.extra, 'Jun 1 to Jun 20; Sep 1 to Sep 20; Dec 1 to Dec 20');
});

test('adding and editing journals goes through logic.js rules', () => {
  const PP = bridge();
  PP.load(JSON.stringify(DOC));
  const blank = J(PP.blankJournal());
  assert.equal(J(PP.saveJournal(JSON.stringify(blank))).error, 'Give the journal a name.');
  const r = J(PP.saveJournal(JSON.stringify(Object.assign(blank, { name: 'New Review', opens: '2026-12-10', closes: '2027-01-31', yearly: true, extra: 'Jun 1 to Jun 30', fee: '3', notify: true }))));
  assert.equal(r.error, '');
  const j = J(PP.journal(r.id, TODAY));
  assert.equal(j.form.extra, 'Jun 1 to Jun 30');
  assert.equal(j.facts[3].value, '$3');
  assert.match(J(PP.saveJournal(JSON.stringify(Object.assign(j.form, { extra: 'whenever' })))).error, /could not read/);
  PP.setNotify(r.id, false);
  assert.equal(J(PP.journal(r.id, TODAY)).notify, false);
  const dir = J(PP.directory('rust', TODAY));
  assert.equal(dir.items.length, 1);
  assert.equal(dir.items[0].mineId, 'rm'); // already in your list (matched by name)
});

test('directory: add a journal from it', () => {
  const PP = bridge();
  PP.fresh();
  const all = J(PP.directory('', TODAY));
  assert.equal(all.total, all.items.length);
  const pick = all.items[0];
  const id = PP.addFromDirectory(pick.dirId, TODAY);
  assert.ok(id);
  assert.equal(J(PP.directory('', TODAY)).items.find((i) => i.dirId === pick.dirId).mineId, id);
});

test('sending poems: the same pre-send checks as Windows, plus what happens next', () => {
  const PP = bridge();
  PP.load(JSON.stringify(DOC));
  const f = J(PP.sendForm('pl', TODAY));
  assert.equal(f.journal.line, 'Open, closes Nov 30. Up to 5 poems.');
  assert.deepEqual(f.poems.map((p) => [p.title, p.label]), [['Salt', 'Ready to send'], ['Tide Chart', 'Ready to send'], ['Ferry', 'Out at 1 journal']]);
  const c = J(PP.sendCheck(JSON.stringify({ journalId: 'pl', poemIds: ['p1', 'p2'], sentDate: TODAY }), TODAY));
  assert.deepEqual(c.warn, []);
  assert.deepEqual(c.ok, ["2 poems is within Poet Lore's limit of 5.", 'They usually answer in about 210 days. Pen Pal will suggest a follow-up around Jun 22, 2027.']);
  const late = J(PP.sendCheck(JSON.stringify({ journalId: 'rm', poemIds: ['p1'], sentDate: TODAY }), TODAY));
  assert.deepEqual(late.warn, ['The reading period does not open until Dec 1.']);
  assert.equal(J(PP.logSubmission(JSON.stringify({ journalId: 'pl', poemIds: [], sentDate: TODAY }))).error, 'Pick at least one poem.');
  const r = J(PP.logSubmission(JSON.stringify({ journalId: 'pl', poemIds: ['p1', 'p2'], sentDate: TODAY, feePaid: '' })));
  assert.equal(r.error, '');
  assert.equal(J(PP.subs(TODAY)).pending.length, 2);
  // Poet Lore's closing reminder is dropped now that something went there this period
  assert.ok(!J(PP.reminderPlan(TODAY, 60, '[]')).some((a) => a.key === 'pl:closes:2026-11-30'));
});

test('accepting a poem asks you to withdraw it elsewhere', () => {
  const PP = bridge();
  PP.load(JSON.stringify(DOC));
  PP.logSubmission(JSON.stringify({ journalId: 'pl', poemIds: ['p3'], sentDate: TODAY }));
  const plSub = J(PP.subs(TODAY)).pending.find((s) => s.journal === 'Poet Lore');
  const alerts = J(PP.setSubStatus(plSub.id, 'accepted', TODAY));
  assert.deepEqual(alerts, ['"Ferry" is still out at Kweli Journal. Withdraw it there.']);
  assert.deepEqual(J(PP.desk(TODAY)).needs.map((n) => n.kind), ['withdraw', 'followup']);
  PP.withdraw('s1', 'p3', TODAY);
  assert.deepEqual(J(PP.desk(TODAY)).needs, []);
  assert.equal(J(PP.poem('p3', TODAY)).label, 'Published in Poet Lore');
});

test('reminders: each on the first day it is due, skipping ones a PC already showed', () => {
  const PP = bridge();
  PP.load(JSON.stringify(DOC));
  const plan = J(PP.reminderPlan(TODAY, 60, '[]'));
  assert.deepEqual(plan.map((a) => [a.key, a.fire, a.title]), [
    ['pl:closes:2026-11-30', '2026-11-27', 'Poet Lore closes in 3 days'],
    ['rm:opens:2026-12-01', '2026-11-28', 'Rust & Moth opens in 3 days'],
    ['rm:closes:2026-12-20', '2026-12-17', 'Rust & Moth closes in 3 days'],
  ]);
  assert.equal(J(PP.reminderPlan(TODAY, 60, JSON.stringify(['rm:opens:2026-12-01']))).length, 2);
});

test('save chain: stamping, building on, and putting a version back', () => {
  const PP = bridge();
  PP.load(JSON.stringify(DOC));
  PP.setSetting('notifyDays', '5');
  const saved = J(PP.stamp(JSON.stringify(DOC), 'iPhone', '2026-11-24T09:10:00', 'ip1'));
  assert.deepEqual([saved.rev, saved.saveId, saved.savedOn, saved.lineage], [14, 'ip1', 'iPhone', ['pc0', 'pc1']]);
  assert.equal(saved.settings.notifyDays, 5);
  assert.equal(PP.buildsOn(JSON.stringify(saved), 'pc1'), true);
  assert.equal(PP.buildsOn(JSON.stringify(DOC), 'ip1'), false);
  // the PC's version replaced ours; put ours back on top of theirs
  const theirs = Object.assign({}, DOC, { rev: 14, saveId: 'pc2', lineage: ['pc0', 'pc1'] });
  const back = J(PP.adopt(JSON.stringify(saved), JSON.stringify(theirs), 'iPhone', '2026-11-24T09:20:00', 'ip2'));
  assert.deepEqual([back.rev, back.saveId, back.lineage.slice(-1)[0], back.settings.notifyDays], [15, 'ip2', 'pc2', 5]);
  const s = J(PP.summary(JSON.stringify(DOC)));
  assert.equal(s.counts, '3 journals, 3 poems, 1 submission');
  assert.equal(s.saved, 'on DESKTOP, Nov 24 at 9:02 AM');
});

test('poems: add titles in bulk, no duplicates, edit and remove', () => {
  const PP = bridge();
  PP.load(JSON.stringify(DOC));
  assert.equal(PP.addTitles('Salt\nNew One\n  "Quoted"  \n\nNew One', 'ready'), 2);
  assert.deepEqual(J(PP.poems('', TODAY)).map((p) => p.title), ['New One', 'Quoted', 'Salt', 'Tide Chart', 'Ferry']);
  assert.match(J(PP.savePoem(JSON.stringify({ title: 'salt' }))).error, /already have/);
  const id = J(PP.poems('quoted', TODAY))[0].id;
  PP.savePoem(JSON.stringify({ id, title: 'Quoted, revised', status: 'draft', notes: 'n' }));
  assert.equal(J(PP.poem(id, TODAY)).title, 'Quoted, revised');
  PP.removePoem(id);
  assert.equal(J(PP.poem(id, TODAY)), null);
});

test('undo and redo through logic.js history, never touching the save chain', () => {
  const PP = bridge();
  PP.load(JSON.stringify(DOC));
  assert.deepEqual(J(PP.history()), { undo: '', redo: '' });
  PP.checkpoint('Turned off a bell');
  PP.setNotify('pl', false);
  PP.stamp(JSON.stringify(DOC), 'iPhone', '2026-11-24T10:00:00', 'ip1'); // saved in between
  assert.deepEqual(J(PP.history()), { undo: 'Turned off a bell', redo: '' });
  assert.deepEqual(J(PP.undo()), { label: 'Turned off a bell' });
  const after = J(PP.json());
  assert.equal(after.journals.find((j) => j.id === 'pl').notify, true);
  assert.deepEqual([after.saveId, after.rev], ['ip1', 14]); // undo changed the data, not which save it is on
  assert.deepEqual(J(PP.history()), { undo: '', redo: 'Turned off a bell' });
  PP.redo();
  assert.equal(J(PP.json()).journals.find((j) => j.id === 'pl').notify, false);
  assert.equal(J(PP.undo()).label, 'Turned off a bell');
  assert.equal(J(PP.undo()), null);
  PP.checkpoint('x');
  PP.load(JSON.stringify(DOC)); // another device's save arrives: history starts over
  assert.deepEqual(J(PP.history()), { undo: '', redo: '' });
});

test('editing a submission: its own poems and fee are not counted against it', () => {
  const PP = bridge();
  PP.load(JSON.stringify(Object.assign({}, DOC, { settings: { monthlyBudget: { '2026-11': 10 } } })));
  const r = J(PP.logSubmission(JSON.stringify({ journalId: 'pl', poemIds: ['p1'], sentDate: TODAY, feePaid: '8' })));
  const f = J(PP.subForm(r.id));
  assert.deepEqual([f.poemIds, f.feePaid, f.status], [['p1'], '8', 'pending']);
  // the same fee again, as an edit: counted once ($8, the heads-up line), not twice ($16, over); no "already sent there"
  assert.deepEqual(J(PP.sendCheck(JSON.stringify({ id: r.id, journalId: 'pl', poemIds: ['p1'], sentDate: TODAY, feePaid: '8' }), TODAY)).warn,
    ['This fee would bring you to $8 of your $10 fee budget for November 2026.']);
  assert.equal(J(PP.saveSub(JSON.stringify(Object.assign(f, { poemIds: [] })))).error, 'Pick at least one poem.');
  assert.equal(J(PP.saveSub(JSON.stringify(Object.assign(f, { poemIds: ['p1', 'p2'], feePaid: '5', notes: 'via Submittable' })))).error, '');
  const s = J(PP.json()).submissions.find((x) => x.id === r.id);
  assert.deepEqual([s.poemIds, s.feePaid, s.notes], [['p1', 'p2'], 5, 'via Submittable']);
  // an accepted poem stays selectable when editing the submission that took it
  PP.setSubStatus(r.id, 'accepted', TODAY);
  const form = J(PP.sendForm('pl', TODAY, r.id));
  assert.equal(form.poems.find((p) => p.id === 'p1').blocked, false);
  assert.equal(J(PP.sendForm('pl', TODAY)).poems.find((p) => p.id === 'p1').blocked, true);
  const f2 = J(PP.subForm(r.id));
  assert.equal(J(PP.saveSub(JSON.stringify(Object.assign(f2, { responseDate: '2026-01-01' })))).error, 'The answer is dated before the poems were sent.');
  assert.equal(J(PP.saveSub(JSON.stringify(Object.assign(f2, { responseDate: '2026-11-30' })))).error, '');
  assert.equal(J(PP.json()).submissions.find((x) => x.id === r.id).responseDate, '2026-11-30');
});

test('budget page: one month, its meter, the year chart, and setting it from a month on', () => {
  const PP = bridge();
  PP.load(JSON.stringify(DOC));
  PP.logSubmission(JSON.stringify({ journalId: 'kw', poemIds: ['p1'], sentDate: '2026-11-10', feePaid: '6' }));
  let b = J(PP.budget('2026-11', TODAY));
  assert.deepEqual([b.name, b.spent, b.budget, b.left], ['November 2026', '$6', '', '']);
  PP.setBudget('2026-11', '20');
  b = J(PP.budget('2026-11', TODAY));
  assert.deepEqual([b.budget, b.left, b.warnAt, b.over], ['$20', '$14 left', '$16', false]);
  assert.equal(b.spentFrac, 0.3);
  assert.match(b.applies, /^Applies from November 2026 on\./);
  assert.equal(b.months.length, 12);
  assert.deepEqual([b.months[10].text, b.months[10].cap, b.months[9].cap], ['$6', 1, null]);
  assert.deepEqual(b.items.map((i) => [i.date, i.name, i.amount]), [['Nov 10', 'Kweli Journal', '$6']]);
  assert.deepEqual([b.prev, b.next], ['2026-10', '2026-12']);
  assert.match(J(PP.budget('2026-10', TODAY)).applies, /until the change you made for November 2026/);
  PP.setBudget('2026-11', '');
  assert.equal(J(PP.budget('2026-11', TODAY)).budget, '');
  PP.saveBudget('2026-11', '25', 70);
  b = J(PP.budget('2026-11', TODAY));
  assert.deepEqual([b.budget, b.warnPct, b.warnAt], ['$25', 70, '$17.50']);
});

test('insights: the same figures as the Windows Insights page', () => {
  const PP = bridge();
  PP.load(JSON.stringify(DOC));
  assert.equal(J(PP.insights()).tiles[0].value, '–');
  PP.logSubmission(JSON.stringify({ journalId: 'rm', poemIds: ['p1'], sentDate: '2026-06-02' }));
  PP.logSubmission(JSON.stringify({ journalId: 'rm', poemIds: ['p2'], sentDate: '2026-09-02', feePaid: '3' }));
  const subs = J(PP.subs(TODAY)).pending.filter((s) => s.journal === 'Rust & Moth');
  PP.setSubStatus(subs[0].id, 'rejected', '2026-07-12');
  PP.setSubStatus(subs[1].id, 'accepted', '2026-10-02');
  const i = J(PP.insights());
  assert.equal(i.empty, false);
  assert.deepEqual(i.tiles.map((t) => t.value), ['1 of 2', '50%', '35 days', '$3']);
  assert.deepEqual(i.timed.map((r) => [r.label, r.text, r.sub]), [['Rust & Moth', '35 days', '2 replies']]);
  assert.deepEqual(i.answered.map((r) => [r.label, r.text, r.frac]), [['Rust & Moth', '1 of 2', 0.5]]);
  assert.deepEqual(i.buckets.filter((b) => b.text !== '0').map((b) => b.label), ['2 to 4 weeks', '1 to 2 months']); // 30 and 40 days
  assert.match(i.counts, /^3 submissions: 1 waiting, 1 accepted, 1 declined, 0 withdrawn\.$/);
});

// ---------- 2.5 ----------
const TINY = { rev: 1, checked: '2026-11-01', journals: [
  { id: 'a', name: 'Alpha', url: 'https://a.example', windows: [['11-01', '12-31']], fee: 0, simSubs: 'yes', pays: 'yes', payPerPoem: 40, replyDays: 45, format: ['online'], focus: ['black', 'florida'], note: 'A.' },
  { id: 'b', name: 'Bravo', url: 'https://b.example', yearRound: true, fee: 3, simSubs: 'no', pays: 'no', note: 'B.' },
] };

test('directory: the newer copy wins, and a bad download never replaces it', () => {
  const PP = bridge();
  const bundled = JSON.stringify(TINY);
  assert.equal(J(PP.pickDirectory(bundled, '')).source, 'app');
  assert.equal(J(PP.pickDirectory(bundled, 'not json')).source, 'app');
  const newer = JSON.stringify(Object.assign({}, TINY, { rev: 2, journals: TINY.journals.concat({ id: 'c', name: 'Charlie', note: 'C.' }) }));
  const r = J(PP.pickDirectory(bundled, newer));
  assert.equal(r.source, 'update');
  assert.equal(r.total, 3);
  assert.equal(PP.isNewerDirectory(newer), false, 'already using it');
  assert.equal(PP.isNewerDirectory(JSON.stringify(Object.assign({}, TINY, { rev: 3 }))), true);
  assert.equal(PP.isNewerDirectory('{"rev": 9, "journals": []}'), false);
});

test('directory: filters, saved searches, detail and newer details', () => {
  const PP = bridge();
  PP.pickDirectory(JSON.stringify(TINY), '');
  PP.fresh();
  assert.deepEqual(J(PP.directory('', TODAY, JSON.stringify({ focus: ['florida'] }))).items.map((i) => i.name), ['Alpha']);
  const d = J(PP.directory('', TODAY, JSON.stringify({ maxFee: 0, when: 'open' })));
  assert.deepEqual(d.items.map((i) => i.name), ['Alpha']);
  assert.equal(d.filters, 2);
  assert.ok(d.items[0].facts.includes('Pays $40 a poem'));
  assert.deepEqual(d.items[0].focus, ['Black writers', 'Florida']);
  const meta = J(PP.findMeta());
  assert.equal(meta.focus.length, 19);
  assert.equal(meta.saved.length, 0);
  assert.ok(PP.saveFind('Free and open', JSON.stringify({ maxFee: 0, when: 'open' })));
  assert.equal(J(PP.findMeta()).saved[0].opts.maxFee, 0);
  assert.equal(J(PP.json()).settings.savedFinds.length, 1, 'saved with the data, so the PCs see it');
  PP.removeFind(J(PP.findMeta()).saved[0].id);
  assert.equal(J(PP.findMeta()).saved.length, 0);
  assert.equal(J(PP.findOpts('')).when, 'soon');
  // detail and newer details
  const id = PP.addFromDirectory('a', TODAY);
  let e = J(PP.dirEntry('a', TODAY));
  assert.equal(e.mineId, id);
  assert.equal(e.changes.length, 0);
  assert.equal(e.facts.find((f) => f.label === 'Print or online').value, 'Online');
  PP.pickDirectory(JSON.stringify(TINY), JSON.stringify(Object.assign({}, TINY, { rev: 2, journals: [Object.assign({}, TINY.journals[0], { fee: 2, checked: '2026-11-20' })] })));
  e = J(PP.dirEntry('a', TODAY));
  assert.deepEqual(e.changes, [{ label: 'Fee', mine: 'Free', theirs: '$2' }]);
  assert.equal(J(PP.directory('alpha', TODAY)).items[0].changed, true);
  PP.keepDirChanges('a', TODAY);
  assert.equal(J(PP.dirEntry('a', TODAY)).changes.length, 0);
});

test('where can this poem go, and quick add', () => {
  const PP = bridge();
  PP.pickDirectory(JSON.stringify(TINY), '');
  PP.load(JSON.stringify(DOC));
  const m = J(PP.poemMatches('p1', TODAY));
  assert.equal(m.placed, false);
  assert.ok(m.items.some((i) => i.name === 'Alpha' && i.dirId === 'a' && i.canSend));
  assert.ok(m.items.some((i) => i.name === 'Poet Lore' && i.mineId === 'pl'));
  const q = J(PP.guidelinesForm('<title>Guidelines | Moon Review</title><p>We read from March 1 to May 31.</p><p>Send up to three poems. No fee.</p>', true, 'moon.example/submit', TODAY));
  assert.equal(q.form.name, 'Moon Review');
  assert.equal(q.form.url, 'https://moon.example/submit');
  assert.equal(q.form.maxPoems, '3');
  assert.equal(q.form.fee, '0');
  assert.equal(q.form.yearly, true);
  assert.ok(q.found.startsWith('Found: reading period'));
  const saved = J(PP.saveJournal(JSON.stringify(q.form)));
  assert.equal(saved.error, '');
  const nothing = J(PP.guidelinesForm('hello', false, '', TODAY));
  assert.equal(nothing.form.name, '');
  assert.ok(nothing.found.includes('could not find'));
});

// ---------- 1.3 ----------
const KIT = { name: 'Ada Poet', email: 'ada@example.com', handles: '', bioShort: 'Ada Poet lives in Miami.', bio: 'Ada Poet lives in Miami and writes about ferries, salt and her grandmother.', bioLong: '', letter: '' };

test('1.3 kit: saved with the data, previewed as typed', () => {
  const PP = bridge();
  PP.load(JSON.stringify(DOC));
  const m = J(PP.kit());
  assert.equal(m.kit.letter, m.stock);
  assert.equal(m.ready, false);
  assert.match(PP.kitPreview(JSON.stringify(KIT)), /Dear Editors of Poet Lore[\s\S]*Ada Poet lives in Miami and writes/);
  PP.saveKit(JSON.stringify(Object.assign({}, KIT, { letter: m.stock })));
  assert.equal(J(PP.json()).settings.kit.letter, ''); // the stock letter is not stored
  assert.equal(J(PP.kit()).ready, true);
});

test('1.3 sending: the directory\'s rules become a checklist, and the letter is ready', () => {
  const PP = bridge();
  PP.load(JSON.stringify(DOC));
  PP.saveKit(JSON.stringify(KIT));
  const id = PP.addFromDirectory('whale-road-review', TODAY);
  const h = J(PP.sendHelp(JSON.stringify({ journalId: id, poemIds: ['p1', 'p2'] })));
  const text = h.asked.map((i) => i.text).join(' ');
  assert.match(text, /whaleroadreview@gmail\.com/);
  assert.match(text, /POETRY/);
  assert.equal(h.subject, 'POETRY');
  assert.match(h.letter, /my two poems for publication: “Salt” and “Tide Chart\.”/);
  assert.equal(h.titles, 'Salt, Tide Chart');
  assert.equal(h.simultaneous, false);
  assert.equal(J(PP.sendHelp(JSON.stringify({ journalId: id, poemIds: ['p1'], simultaneous: true }))).simultaneous, true);
  assert.ok(J(PP.journal(id, TODAY)).rules.some((r) => r.label === 'Send by'));
  assert.match(J(PP.journal(id, TODAY)).dirRules, /Email/);
});

test('1.3 format rules can be typed on a journal, and survive another edit', () => {
  const PP = bridge();
  PP.load(JSON.stringify(DOC));
  const f = J(PP.journal('kw', TODAY)).form;
  f.rules.blind = 'yes'; f.rules.bioWords = '50'; f.rules.types = ['docx'];
  assert.equal(J(PP.saveJournal(JSON.stringify(f))).error, '');
  const g = J(PP.journal('kw', TODAY)).form;
  assert.deepEqual([g.rules.blind, g.rules.bioWords, g.rules.types], ['yes', '50', ['docx']]);
  assert.equal(J(PP.json()).journals.find((j) => j.id === 'kw').rules.bioWords, 50);
  assert.deepEqual(Object.keys(J(PP.blankJournal()).rules).sort(), Object.keys(g.rules).sort());
});

test('1.3 accepting one poem of several, then the note for the other journals', () => {
  const PP = bridge();
  PP.load(JSON.stringify(DOC));
  PP.saveKit(JSON.stringify(KIT));
  PP.logSubmission(JSON.stringify({ journalId: 'pl', poemIds: ['p3', 'p1'], sentDate: TODAY }));
  const sub = J(PP.subs(TODAY)).pending.find((s) => s.journal === 'Poet Lore');
  assert.equal(PP.acceptPoems(sub.id, JSON.stringify(['p3']), TODAY), '1');
  assert.equal(J(PP.poem('p1', TODAY)).state, 'ready'); // the one they did not take is free again
  const need = J(PP.desk(TODAY)).needs.find((n) => n.kind === 'withdraw');
  const w = J(PP.withdrawals(need.subId));
  assert.equal(w.length, 1);
  assert.equal(w[0].name, 'Kweli Journal');
  assert.match(w[0].body, /withdraw “Ferry” from consideration[\s\S]*Ada Poet$/);
  assert.equal(PP.markWithdrawn(need.subId, TODAY), true);
  assert.deepEqual(J(PP.withdrawals('')), []);
});

test('1.3 several at once: checks add up, directory journals join yours', () => {
  const PP = bridge();
  PP.load(JSON.stringify(DOC));
  PP.setBudget('2026-11', '5');
  const f = J(PP.batchForm());
  const rattle = f.journals.find((x) => x.name === 'Rattle');
  assert.equal(rattle.mine, false);
  const rows = [{ key: 'j:rm', name: 'Rust & Moth', fee: '6', poemIds: ['p1'] }, Object.assign({}, rattle, { poemIds: [] })];
  let c = J(PP.batchCheck(JSON.stringify({ sentDate: TODAY, rows }), TODAY));
  assert.equal(c.ready, false);
  assert.match(c.total, /2 journals, \$6 in fees\. \$1 over your November budget/);
  rows[1].poemIds = ['p1', 'p2'];
  c = J(PP.batchCheck(JSON.stringify({ sentDate: TODAY, rows }), TODAY));
  assert.equal(c.ready, true);
  assert.equal(PP.logBatch(JSON.stringify({ sentDate: TODAY, rows }), TODAY), '2');
  const d = J(PP.json());
  assert.equal(d.submissions.length, 3);
  assert.ok(d.journals.some((j) => j.dirId === 'rattle'));
});

test('1.3 the plan: within budget, adjustable, and journals can be added from it', () => {
  const PP = bridge();
  PP.load(JSON.stringify(DOC));
  PP.savePlan('{"count":5,"focus":["black"]}');
  const m = J(PP.planModel(JSON.stringify({ month: '2027-01', budget: '10', skip: [] }), TODAY));
  assert.equal(m.count, 5);
  assert.deepEqual(m.focus, ['black']);
  assert.ok(m.picks.length > 0 && m.picks.length <= 5);
  assert.ok(m.picks.reduce((t, x) => t + (Number(x.fee) || 0), 0) <= 10);
  const skipped = J(PP.planModel(JSON.stringify({ month: '2027-01', budget: '10', skip: [m.picks[0].key] }), TODAY));
  assert.ok(!skipped.picks.some((x) => x.key === m.picks[0].key));
  const fresh = m.picks.filter((x) => !x.journalId).map((x) => x.dirId);
  assert.equal(PP.addPlanned(JSON.stringify(fresh), TODAY), String(fresh.length));
  assert.equal(PP.addPlanned(JSON.stringify(fresh), TODAY), '0');
});

test('2.8 on the phone: poem length and season, editor and why, minimums and groups', () => {
  const PP = bridge();
  PP.load(JSON.stringify(DOC));
  const f = J(PP.poem('p1', TODAY));
  assert.deepEqual([f.lines, f.pages, f.seasons], ['', '', []]);
  PP.savePoem(JSON.stringify({ id: 'p1', title: 'Salt', status: 'ready', notes: '', lines: '14', pages: '1', seasons: ['winter'] }));
  PP.savePoem(JSON.stringify({ id: 'p1', title: 'Salt', status: 'ready', notes: 'n' })); // a form without them leaves them alone
  assert.deepEqual([J(PP.poem('p1', TODAY)).lines, J(PP.poem('p1', TODAY)).seasons], ['14', ['winter']]);

  const form = J(PP.journal('pl', TODAY)).form;
  assert.deepEqual([form.minPoems, form.editor, form.why], ['', '', '']);
  assert.match(J(PP.saveJournal(JSON.stringify(Object.assign({}, form, { minPoems: '9' })))).error, /fewest/);
  PP.saveJournal(JSON.stringify(Object.assign({}, form, { minPoems: '3', editor: 'Ada Lane', why: 'I loved issue 9.' })));
  assert.ok(J(PP.sendForm('pl', TODAY)).journal.line.includes('3 to 5 poems'));
  const draft = { journalId: 'pl', poemIds: ['p1'], sentDate: TODAY, feePaid: '' };
  assert.ok(J(PP.sendCheck(JSON.stringify(draft), TODAY)).warn.some((w) => /at least 3/.test(w)));
  const help = J(PP.sendHelp(JSON.stringify({ journalId: 'pl', poemIds: ['p1'], why: true, date: TODAY })));
  assert.equal(help.whyText, 'I loved issue 9.');
  assert.match(help.letter, /^Dear Ada Lane,[\s\S]*I loved issue 9\./);

  assert.match(J(PP.saveGroup(JSON.stringify({ id: '', name: 'Sea', poemIds: ['p1'], notes: '' }))).error, /at least two/);
  const { id } = J(PP.saveGroup(JSON.stringify({ id: '', name: 'Sea', poemIds: ['p1', 'p2'], notes: '' })));
  PP.logSubmission(JSON.stringify({ journalId: 'pl', poemIds: ['p1', 'p2'], sentDate: TODAY }));
  const [g] = J(PP.groups(TODAY));
  assert.deepEqual([g.titles, g.line, g.poemIds.length], ['Salt, Tide Chart', 'Out at 1 journal', 2]);
  const d = J(PP.group(id, TODAY));
  assert.deepEqual([d.out.length, d.out[0].name, d.out[0].titles], [1, 'Poet Lore', 'The whole group']);
  const plan = J(PP.planModel(JSON.stringify({ month: '2027-01', budget: '', skip: [], poemIds: ['p1', 'p2'], group: 'on' }), TODAY));
  assert.ok(plan.picks.length);
  assert.ok(J(PP.planModel(JSON.stringify({ month: '2027-01', budget: '', skip: [], poemIds: ['p1', 'p2'], group: '' }), TODAY)));
  assert.equal(PP.removeGroup(id), true);
  assert.deepEqual(J(PP.groups(TODAY)), []);
  assert.equal(PP.group(id, TODAY), 'null');
});

test('2.9 on the phone: what kind of no, the Desk nudge, the letter and Insights', () => {
  const PP = bridge();
  PP.load(JSON.stringify(DOC));
  PP.logSubmission(JSON.stringify({ journalId: 'pl', poemIds: ['p1'], sentDate: '2026-01-05' }));
  const sub = J(PP.subs(TODAY)).pending.find((s) => s.journalId === 'pl');
  const kinds = J(PP.replyKinds(sub.id, TODAY));
  assert.deepEqual(kinds.map((k) => [k.key, k.warm]), [['form', false], ['personal', true], ['invited', true]]);
  assert.match(kinds[2].plan, /on your Desk/);
  assert.equal(PP.setReply(JSON.stringify({ id: sub.id, kind: 'invited', notes: ' Loved "Salt". ', remind: true }), '2026-02-01'), true);
  const row = J(PP.subs(TODAY)).done.find((s) => s.id === sub.id);
  assert.deepEqual([row.status, row.replyKind, row.kindLabel, row.notes], ['rejected', 'invited', 'Asked to see more', 'Loved "Salt".']);
  assert.equal(J(PP.journals(TODAY, 'all', '')).items.find((j) => j.id === 'pl').warm, 'Asked to see more');
  assert.match(J(PP.journal('pl', TODAY)).warm, /^Asked to see more in February 2026\.$/);
  // changing the kind later keeps the day they answered
  PP.setReply(JSON.stringify({ id: sub.id, kind: 'personal' }), TODAY);
  const again = JSON.parse(PP.json()).submissions.find((s) => s.id === sub.id);
  assert.deepEqual([again.replyKind, again.responseDate, again.notes], ['personal', '2026-02-01', 'Loved "Salt".']);
  PP.setReply(JSON.stringify({ id: sub.id, kind: 'invited' }), TODAY);
  const day = TODAY; // inside its fall reading period, which opened after they answered
  const need = J(PP.desk(day)).needs.find((n) => n.kind === 'again');
  assert.ok(need && need.journalId === 'pl' && /asked to see more in February 2026/.test(need.text) && /You noted: Loved/.test(need.text), JSON.stringify(need));
  PP.snoozeWarm(need.subId, day);
  assert.ok(!J(PP.desk(day)).needs.some((n) => n.kind === 'again'));
  const h = J(PP.sendHelp(JSON.stringify({ journalId: 'pl', poemIds: ['p2'], date: day })));
  assert.equal(h.again, true);
  assert.match(h.letter, /Thank you for inviting me to send more work after my January 2026 submission\./);
  assert.doesNotMatch(J(PP.sendHelp(JSON.stringify({ journalId: 'pl', poemIds: ['p2'], date: day, again: false }))).letter, /inviting/);
  const i = J(PP.insights(TODAY));
  assert.deepEqual(i.kinds.map((k) => k.text), ['0', '0', '1']);
  assert.match(i.again[0].line, /^Asked to see more in February 2026\./);
  assert.equal(PP.setReply(JSON.stringify({ id: 'nope', kind: 'form' }), TODAY), false);
});

test('2.9 on the phone: Obsidian notes matched, counted and linked, with none of the text saved', () => {
  const PP = bridge();
  PP.load(JSON.stringify(DOC));
  const titles = JSON.parse(PP.json()).poems.map((p) => p.title);
  const paths = ['Poems/' + titles[0] + '.md', 'Poems/Fresh.md', 'Work/Plan.md'];
  assert.deepEqual(J(PP.vault()), { vault: '', folder: '', linked: 0, total: titles.length });
  const m = J(PP.noteModel(JSON.stringify(paths), null));
  assert.equal(m.folder, 'Poems', 'the folder is guessed');
  assert.deepEqual(m.folders, [{ path: 'Poems', count: 2 }, { path: 'Work', count: 1 }]);
  const row = m.rows.find((r) => r.title === titles[0]);
  assert.equal(row.path, paths[0]);
  assert.deepEqual(m.loose.map((n) => n.title), ['Fresh']);
  assert.equal(J(PP.noteModel(JSON.stringify(paths), '')).loose.length, 0, 'the whole vault: nothing offered to add');
  assert.equal(PP.findNote(JSON.stringify(paths), titles[0].toUpperCase()), paths[0]);
  assert.equal(PP.findNote(JSON.stringify(paths), 'Nope'), '');
  const n = PP.countNote('# ' + titles[0] + '\n\nfirst secret line\nsecond\n', titles[0]);
  assert.equal(n, 2);
  assert.equal(PP.applyNotes(JSON.stringify({ vault: 'My Vault', folder: 'Poems', links: [{ poemId: row.id, path: row.path, lines: n }], add: [{ path: 'Poems/Fresh.md', lines: 9, status: 'draft' }] })), '1 linked, 1 line count updated, 1 poem added');
  const p = J(PP.poem(row.id, TODAY));
  assert.deepEqual([p.obsidian, p.lines], [paths[0], '2']);
  assert.match(p.noteLink, /^obsidian:\/\/open\?vault=My%20Vault&file=Poems%2F/);
  assert.ok(!PP.json().includes('secret'));
  const links = J(PP.sendHelp(JSON.stringify({ journalId: 'pl', poemIds: [row.id], date: TODAY }))).noteLinks;
  assert.deepEqual(links.map((x) => x.title), [titles[0]]);
  // a form that knows nothing of notes leaves the link alone; an empty one unlinks
  PP.savePoem(JSON.stringify({ id: row.id, title: titles[0], status: 'ready', notes: '' }));
  assert.equal(J(PP.poem(row.id, TODAY)).obsidian, paths[0]);
  PP.savePoem(JSON.stringify({ id: row.id, title: titles[0], status: 'ready', notes: '', obsidian: '' }));
  assert.equal(J(PP.poem(row.id, TODAY)).obsidian, '');
});

test('2.10 on the phone: finished and in-progress folders, tried before they are saved', () => {
  const PP = bridge();
  PP.load(JSON.stringify(DOC));
  const p0 = JSON.parse(PP.json()).poems.find((p) => J(PP.poem(p.id, TODAY)).state === 'ready');
  const paths = JSON.stringify(['Poetry/Sunday/' + p0.title + '.md', 'Poetry/In Progress/Brand New.md']);
  let m = J(PP.noteModel(paths, null));
  assert.deepEqual(m.stages.map((f) => [f.name, f.count, f.stage]), [['In Progress', 1, 'draft'], ['Sunday', 1, 'none']]);
  assert.deepEqual(m.loose.map((n) => n.stage), ['draft']);
  assert.equal(m.rows.find((r) => r.id === p0.id).change, '');
  m = J(PP.noteModel(paths, 'Poetry', JSON.stringify({ 'Poetry/Sunday': 'draft' })));
  assert.equal(m.rows.find((r) => r.id === p0.id).change, 'Will be marked draft.');
  assert.deepEqual(JSON.parse(PP.json()).settings.poemFolders, {}, 'nothing saved yet');
  assert.match(PP.applyNotes(JSON.stringify({ vault: 'V', folder: 'Poetry', stages: { 'Poetry/Sunday': 'draft' }, links: [{ poemId: p0.id, path: 'Poetry/Sunday/' + p0.title + '.md' }], add: [{ path: 'Poetry/In Progress/Brand New.md', status: 'ready' }] })), /1 linked, 1 poem added, 1 changed between draft and ready/);
  const d = JSON.parse(PP.json());
  assert.deepEqual(d.settings.poemFolders, { 'Poetry/Sunday': 'draft' });
  assert.deepEqual([d.poems.find((p) => p.id === p0.id).status, d.poems.find((p) => p.title === 'Brand New').status], ['draft', 'draft']);
});

test('2.11 on the phone: the Word file and the vault check', () => {
  const PP = bridge();
  PP.load(JSON.stringify(DOC));
  const p0 = JSON.parse(PP.json()).poems[0];
  PP.applyNotes(JSON.stringify({ vault: 'V', folder: 'Poems', links: [{ poemId: p0.id, path: 'Poems/A.md' }], add: [], seen: ['Poems/Skip.md'] }));
  assert.deepEqual(J(PP.packetNotes(JSON.stringify([p0.id, 'nope']))), [{ id: p0.id, path: 'Poems/A.md' }]);
  const k = J(PP.packet(JSON.stringify({ journalId: 'pl', poemIds: [p0.id], numbers: false }), JSON.stringify({ [p0.id]: 'secret line\n' })));
  assert.equal(k.files.length, 1);
  assert.equal(Buffer.from(k.files[0].data, 'base64').subarray(0, 2).toString(), 'PK');
  assert.deepEqual([k.numbers, k.warn.filter((w) => /not in the file/.test(w))], [false, []]);
  assert.equal(J(PP.packet(JSON.stringify({ journalId: 'pl', poemIds: [p0.id] }), '{}')).files.length, 0);
  assert.ok(!PP.json().includes('secret'));
  assert.equal(J(PP.packet(JSON.stringify({ journalId: 'gone', poemIds: [] }), '{}')), null);
  const paths = JSON.stringify(['Poems/A.md', 'Poems/Skip.md', 'Poems/New.md']);
  assert.deepEqual(J(PP.vaultNews(paths)).fresh.map((n) => n.title), ['New']);
});
