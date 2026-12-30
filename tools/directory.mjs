// Pen Pal: upkeep for public/directory.json. Node standard library only; nothing here touches the web.
//
//   node tools/directory.mjs due [--count 40] [--date 2027-02-02]
//       Which journals to look at next, most useful first, with what is on file and what is missing.
//   node tools/directory.mjs apply changes.json [--date 2027-02-02]
//       Puts approved changes in, bumps `rev`, and writes nothing if the app would drop or misread any of it.
//       Also takes what was dealt with off directory-watch.json.
//
// changes.json: { "update": { "<id>": { "fee": 3, "rules": { "maxPages": 10 } } }, "confirm": ["<id>"], "add": [ entry ], "remove": ["<id>"] }
// A null in `update` clears that field. `confirm` is for journals that were checked and had not changed.
// Every fact comes from the journal's own pages. Blank means not confirmed. Never guess.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const L = createRequire(import.meta.url)('../public/logic.js');
const here = path.dirname(fileURLToPath(import.meta.url));
const FILE = path.join(here, '..', 'public', 'directory.json');
const WATCH = path.join(here, 'directory-watch.json');
const FIELDS = ['id', 'name', 'url', 'only', 'theme', 'windows', 'yearRound', 'fee', 'feeNote', 'minPoems', 'maxPoems', 'simSubs', 'pays', 'paysNote', 'payPerPoem', 'reprints', 'replyDays', 'format', 'focus', 'tags', 'note', 'rules', 'checked'];
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

/** What is not known about an entry. */
export function gaps(e, today) {
  const stale = !e.yearRound && !e.windows.length && !e.dated.some((w) => w.closes >= today);
  return [stale && 'dates', e.fee === null && 'fee', !e.replyDays && 'reply time', e.simSubs === 'unknown' && 'simultaneous', !e.maxPoems && !e.rules.maxPages && 'how many poems'].filter(Boolean);
}

/** The journals most worth a look: dates that ran out, periods about to open, blanks, then whatever has gone longest unchecked. */
export function dueList(raw, watch, today, count) {
  const dir = L.loadDirectory(raw);
  const look = Object.fromEntries((watch.look || []).map((x) => [x.id, x.why]));
  const rows = [];
  for (const e of dir.journals) {
    const age = Math.max(0, days(e.checked, today)), miss = gaps(e, today), why = [];
    if (look[e.id]) why.push(look[e.id]);
    if (!look[e.id] && age < 25) continue;
    const s = L.dirState(e, today, 60);
    let score = Math.min(40, age / 5) + (look[e.id] ? 40 : 0);
    if (miss.includes('dates')) { score += 20; why.push(e.dated.length ? 'the dates it announced have passed' : 'no dates on file'); }
    if (s.kind === 'soon') { score += 25; why.push('opens within two months'); }
    if (s.kind === 'open' || s.kind === 'always') score += 8;
    score += (miss.includes('fee') ? 10 : 0) + (miss.includes('reply time') ? 5 : 0) + (miss.includes('simultaneous') ? 3 : 0) + (miss.includes('how many poems') ? 2 : 0);
    if (age >= 180) why.push('not checked for ' + Math.round(age / 30) + ' months');
    rows.push({ id: e.id, name: e.name, url: e.url, checked: e.checked, onFile: onFile(e, today), missing: miss, why, score });
  }
  rows.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return rows.slice(0, count);
}
function onFile(e, today) {
  return [L.periodText(e, today), e.fee === null ? 'fee unknown' : e.fee ? '$' + e.fee : 'free', e.maxPoems ? 'up to ' + e.maxPoems + ' poems' : '', e.simSubs === 'unknown' ? '' : 'simultaneous: ' + e.simSubs, e.replyDays ? 'answers in ' + e.replyDays + ' days' : '', e.pays === 'yes' ? 'pays ' + (e.paysNote || '(amount unknown)') : ''].filter(Boolean).join('; ');
}

/** Everything the app would drop or misread in a directory file. An empty list means it is fine to publish. */
export function problems(raw) {
  const out = [], ids = new Set(), dir = L.loadDirectory(raw);
  const known = L.FOCUS.map((f) => f[0]);
  for (const r of raw.journals) {
    const at = (r.id || r.name || '?') + ': ', e = dir.journals.find((x) => x.id === r.id);
    const bad = (t) => out.push(at + t);
    if (!e || ids.has(r.id)) { bad(e ? 'the id is used twice' : 'needs an id and a name'); continue; }
    ids.add(r.id);
    for (const k of Object.keys(r)) if (!FIELDS.includes(k)) bad('unknown field ' + k);
    if (!/^https:\/\//.test(e.url)) bad('needs an https link');
    if (!e.note) bad('needs a note');
    if (/[\u2013\u2014]/.test(JSON.stringify(r))) bad('has a dash; use a comma or a period');
    if (e.windows.length + e.dated.length !== (r.windows || []).length) bad('a reading period would be dropped');
    if (e.yearRound && (r.windows || []).length) bad('is open all year and also has dates');
    for (const k of ['focus', 'only']) for (const f of r[k] || []) if (!known.includes(f)) bad('unknown ' + k + ' ' + f);
    for (const k of ['simSubs', 'pays', 'reprints']) if (r[k] !== undefined && r[k] !== e[k]) bad(k + ' must be yes, no or unknown');
    for (const k of ['fee', 'maxPoems', 'minPoems', 'replyDays', 'payPerPoem']) if (r[k] !== undefined && r[k] !== null && r[k] !== e[k]) bad(k + ' is not a number the app can use');
    if (e.payPerPoem && e.pays !== 'yes') bad('has a pay amount but does not say it pays');
    const rules = L.normalizeRules(r.rules);
    for (const [k, v] of Object.entries(r.rules || {})) if (JSON.stringify(rules[k]) !== JSON.stringify(v)) bad('rule ' + k + ' would be changed or dropped');
    if (e.rules.via === 'email' && !e.rules.sendTo && !/email/i.test(e.note)) bad('takes email, so give the address, or say in the note where to find it');
    if (!L.isDate(e.checked) || e.checked > dir.checked) bad('needs the date it was checked');
  }
  return out;
}

/** A new directory with the changes in. Throws, changing nothing, if anything is wrong with them. */
export function applyChanges(raw, changes, today) {
  const next = JSON.parse(JSON.stringify(raw));
  const at = (id) => { const e = next.journals.find((x) => x.id === id); if (!e) throw new Error('No journal called ' + id + ' in the directory.'); return e; };
  for (const [id, fields] of Object.entries(changes.update || {})) {
    const e = at(id);
    if (fields.id && fields.id !== id) throw new Error(id + ': an id never changes, because saved journals point to it.');
    for (const [k, v] of Object.entries(fields)) {
      if (k === 'rules' && v) { e.rules = Object.assign({}, e.rules, v); for (const r of Object.keys(e.rules)) if (e.rules[r] === null) delete e.rules[r]; }
      else if (v === null && !['fee', 'maxPoems', 'replyDays'].includes(k)) delete e[k];
      else e[k] = v;
    }
    e.checked = today;
  }
  for (const id of changes.confirm || []) at(id).checked = today;
  for (const id of changes.remove || []) next.journals.splice(next.journals.indexOf(at(id)), 1);
  for (const e of changes.add || []) next.journals.push(Object.assign({}, e, { checked: today }));
  next.rev = raw.rev + 1;
  next.checked = today;
  for (const e of next.journals) if (e.rules && e.rules.types) e.rules.types = L.normalizeRules(e.rules).types.concat(e.rules.types.filter((t) => !L.normalizeRules(e.rules).types.includes(t)));
  const wrong = problems(next);
  if (wrong.length) throw new Error(wrong.join('\n'));
  return next;
}

/** The watch list without what these changes settle: journals now added, links now fixed or confirmed, journals removed. */
export function tidyWatch(watch, changes) {
  const added = new Set((changes.add || []).map((e) => String(e.name).toLowerCase()));
  const settled = new Set([].concat(changes.confirm || [], changes.remove || [], Object.entries(changes.update || {}).filter(([, f]) => f.url).map(([id]) => id)));
  return { look: watch.look.filter((x) => !settled.has(x.id)), candidates: watch.candidates.filter((c) => !added.has(c.name.toLowerCase())) };
}
const line = (v) => JSON.stringify(v).replace(/("(?:[^"\\]|\\.)*")|([:,])/g, (m, s, p) => s || p + ' ');
export function formatWatch(watch) {
  const rows = (list) => (list.length ? '[\n' + list.map((x) => '    { ' + line(x).slice(1, -1) + ' }').join(',\n') + '\n  ]' : '[]');
  return '{\n  "look": ' + rows(watch.look) + ',\n  "candidates": ' + rows(watch.candidates) + '\n}\n';
}

/** One journal per line, fields in a set order, so a change reads as a change. */
export function format(raw) {
  const head = Object.keys(raw).filter((k) => k !== 'journals').map((k) => '  ' + JSON.stringify(k) + ': ' + line(raw[k]) + ',\n').join('');
  const rows = raw.journals.map((e) => '    ' + line(Object.fromEntries(FIELDS.filter((k) => k in e).map((k) => [k, e[k]]))));
  return '{\n' + head + '  "journals": [\n' + rows.join(',\n') + '\n  ]\n}\n';
}

function main(args) {
  const opt = (name, fallback) => (args.includes('--' + name) ? args[args.indexOf('--' + name) + 1] : fallback);
  const today = opt('date', new Date().toISOString().slice(0, 10));
  if (!L.isDate(today)) throw new Error('--date needs a date like 2027-02-02.');
  const raw = JSON.parse(fs.readFileSync(FILE, 'utf8')), watch = JSON.parse(fs.readFileSync(WATCH, 'utf8'));
  if (args[0] === 'due') {
    const rows = dueList(raw, watch, today, Number(opt('count', 40)));
    console.log(raw.journals.length + ' journals, revision ' + raw.rev + ', last updated ' + raw.checked + '. ' + rows.length + ' to look at:\n');
    rows.forEach((r, i) => console.log((i + 1) + '. ' + r.name + ' (' + r.id + ') ' + r.url + '\n   on file ' + r.checked + ': ' + r.onFile + (r.missing.length ? '\n   missing: ' + r.missing.join(', ') : '') + (r.why.length ? '\n   why now: ' + r.why.join('; ') : '')));
    console.log('\nNot in the directory yet; add one only if its own site shows it is still publishing:');
    for (const c of watch.candidates) console.log('- ' + c.name + (c.url ? ' ' + c.url : '') + (c.why ? ' (' + c.why + ')' : ''));
  } else if (args[0] === 'apply' && args[1]) {
    const changes = JSON.parse(fs.readFileSync(args[1], 'utf8'));
    const next = applyChanges(raw, changes, today);
    fs.writeFileSync(FILE, format(next));
    fs.writeFileSync(WATCH, formatWatch(tidyWatch(watch, changes)));
    console.log('Revision ' + next.rev + ', ' + next.journals.length + ' journals. Run the tests, then publish.');
  } else {
    console.log('Usage: node tools/directory.mjs due [--count 40] | apply changes.json');
    process.exitCode = 1;
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exitCode = 1; }
}
