/*
 * The monthly directory check. Runs on GitHub (see .github/workflows/directory.yml), not in the app.
 *
 * It opens each journal's own guidelines page once, notes the facts Pen Pal tracks (dates, fees, reply
 * times, poem counts, whether it is open, closed or gone) and compares them with last month's. Only those
 * facts are kept, never the page. What changed goes into a report; nothing changes the directory by itself.
 *
 *   node tools/directory-check.mjs --out DIR [--state DIR/state.json] [--only id,id] [--extra FILE] [--gather]
 *
 * Node's standard library and the app's own logic.js, nothing else.
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const L = require(path.join(ROOT, 'public', 'logic.js'));

export const AGENT = 'PenPalDirectoryCheck';
const USER_AGENT = AGENT + '/1.0 (+https://github.com/ThatOneGuyCpr/pen-pal; checks public submission guidelines once a month)';
// Claude reads the report, so a site that turns Claude away is left alone too.
const READERS = [AGENT, 'Claude-User'];
const MAX_BYTES = 3000000, TIMEOUT = 30000, PAUSE = 1200, MORE_PAGES = 3;

// ---------- robots.txt ----------
// The longest matching rule wins, and Allow wins a tie (RFC 9309). A group naming the agent replaces the * group.
export function robotsAllows(txt, agent, urlPath) {
  const groups = [];
  let cur = null, fresh = false;
  for (const line of String(txt || '').split(/\r?\n/)) {
    const m = line.replace(/#.*/, '').match(/^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i);
    if (!m) continue;
    const key = m[1].toLowerCase(), val = m[2];
    if (key === 'user-agent') {
      if (!fresh) { cur = { agents: [], rules: [] }; groups.push(cur); fresh = true; }
      cur.agents.push(val.toLowerCase());
    } else if (key === 'allow' || key === 'disallow') {
      fresh = false;
      if (cur && val) cur.rules.push({ allow: key === 'allow', path: val });
    } else if (key !== 'sitemap') fresh = false;
  }
  const a = agent.toLowerCase();
  const named = groups.filter((g) => g.agents.some((x) => x !== '*' && a.startsWith(x)));
  const rules = (named.length ? named : groups.filter((g) => g.agents.includes('*'))).flatMap((g) => g.rules);
  let best = null;
  for (const r of rules) {
    const end = r.path.endsWith('$');
    const re = new RegExp('^' + (end ? r.path.slice(0, -1) : r.path).split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + (end ? '$' : ''));
    if (re.test(urlPath) && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))) best = r;
  }
  return !best || best.allow;
}

// ---------- fetching, one request at a time to each site ----------
const siteOf = (host) => (/(^|\.)submittable\.com$/.test(host) ? 'submittable.com' : host.replace(/^www\./, ''));
export function createFetcher(opts = {}) {
  const pause = opts.pause === undefined ? PAUSE : opts.pause;
  const robots = new Map(), queues = new Map();
  const inTurn = (site, job) => {
    const p = (queues.get(site) || Promise.resolve()).then(job, job);
    queues.set(site, p.catch(() => {}).then(() => new Promise((r) => setTimeout(r, pause))));
    return p;
  };
  const raw = async (url) => {
    const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(opts.timeout || TIMEOUT), headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml,text/plain;q=0.8', 'Accept-Language': 'en' } });
    const chunks = [];
    let n = 0;
    for await (const c of r.body || []) { chunks.push(c); n += c.length; if (n > MAX_BYTES) break; }
    return { status: r.status, url: r.url || url, type: r.headers.get('content-type') || '', body: Buffer.concat(chunks).toString('utf8') };
  };
  const allowed = async (u) => {
    if (!robots.has(u.origin)) {
      robots.set(u.origin, inTurn(siteOf(u.host), async () => {
        try { const r = await raw(u.origin + '/robots.txt'); return r.status === 200 && !/text\/html/i.test(r.type) ? r.body : ''; } catch (e) { return ''; }
      }));
    }
    const txt = await robots.get(u.origin);
    return READERS.every((a) => robotsAllows(txt, a, u.pathname + u.search));
  };
  return async function get(url) {
    let u;
    try { u = new URL(url); } catch (e) { return { ok: false, why: 'not a web address' }; }
    if (!(await allowed(u))) return { ok: false, why: 'asks not to be read by programs' };
    try {
      const r = await inTurn(siteOf(u.host), () => raw(url));
      const end = new URL(r.url);
      if (end.host !== u.host && !(await allowed(end))) return { ok: false, why: 'asks not to be read by programs' };
      if (r.status !== 200) return { ok: false, status: r.status, url: r.url, why: 'HTTP ' + r.status };
      if (r.type && !/html|text\/plain/i.test(r.type)) return { ok: false, status: 200, url: r.url, why: 'not a web page' };
      return { ok: true, status: 200, url: r.url, html: r.body };
    } catch (e) {
      const code = (e.cause && (e.cause.code || e.cause.message)) || e.name || String(e);
      return { ok: false, why: /timeout/i.test(String(code) + e.name) ? 'took too long to answer' : String(code).slice(0, 80) };
    }
  };
}

// ---------- the other pages worth reading: their submission manager, and a guidelines page of their own ----------
export function relatedLinks(html, base) {
  const out = new Map();
  const from = new URL(base);
  const re = /<a\b[^>]*?href\s*=\s*["']([^"'#]+)[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) {
    let u;
    try { u = new URL(m[1].replace(/&amp;/g, '&'), base); } catch (e) { continue; }
    if (!/^https?:$/.test(u.protocol)) continue;
    const text = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
    const where = (u.pathname + ' ' + text).toLowerCase();
    let rank = 0;
    if (/^[a-z0-9-]+\.submittable\.com$/.test(u.host) && !/^(www|manager|discover|support|help|status)\./.test(u.host)) { rank = 3; u.pathname = '/submit'; u.search = ''; } else if (siteOf(u.host) === siteOf(from.host) && !/\.(pdf|docx?|jpe?g|png|gif|zip)$/i.test(u.pathname)) {
      if (/guideline/.test(where)) rank = 2.5;
      else if (/\bsubmi(t|ssions?)\b/.test(where)) rank = 2;
      else if (/\b(faq|masthead)\b/.test(where)) rank = 1;
      if (/\b(book|chapbook|manuscript|contest|prize|fiction|art|login|sign[- ]?in|cart|shop|subscribe|donate)\b/.test(where)) rank -= 1.5;
    }
    u.hash = '';
    const key = u.href.replace(/\/$/, '');
    if (rank > 0 && key !== from.href.replace(/\/$/, '') && !(out.get(key) >= rank)) out.set(key, rank);
  }
  return Array.from(out).sort((a, b) => b[1] - a[1]).slice(0, MORE_PAGES).map((x) => x[0]);
}

// ---------- the facts on a page ----------
const MON = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const NUM = '(?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten|twelve)';
export const sentencesOf = (text) => String(text || '').split('\n').flatMap((l) => l.split(/(?<=[.!?])\s+(?=[A-Z0-9\u201c"'(])/)).map((s) => s.replace(/\s+/g, ' ').trim()).filter((s) => s.length > 2);
const uniq = (list) => Array.from(new Set(list)).sort();
const TOPIC = {
  dates: /\b(read|reads|reading|open|opens|opened|close|closes|closed|submi\w*|deadline|period|window|until|ends? on|accept\w*|consider\w*|through)\b/i,
  fees: /\b(fees?|charge\w*|cost\w*|free|tip jar|submittable|\$\s?\d)\b|\$\s?\d/i,
  pay: /\b(pa(y|ys|id|yment)|honorari\w*|compensat\w*|contributors?|receive)\b/i,
  reply: /\b(respon\w*|repl(y|ies)|hear (back|from)|decision\w*|turnaround|notif\w*|query|quer(y|ies)|inquir\w*|status)\b/i,
  sim: /\bsimultaneous/i,
  count: /\bpoems?\b/i,
  reprints: /\b(previously published|reprint\w*|unpublished)\b/i,
  recent: /\b(2026|2027)\b/,
  state: /\b(currently|now|hiatus|paus\w*|ceas\w*|final issue|no longer|clos(ed|ing) (its|our) doors|defunct|archiv\w*)\b/i,
};
export function factsFrom(text) {
  const s = sentencesOf(text);
  const pick = (topic, re, clean) => uniq(s.filter((x) => x.length < 700 && TOPIC[topic].test(x)).flatMap((x) => Array.from(x.matchAll(re), (m) => clean(m))));
  const low = (m) => m[0].toLowerCase().replace(/\s+/g, ' ');
  const all = s.join(' ');
  const g = L.parseGuidelines(text, '');
  const month = (m) => m.slice(0, 3).replace(/^./, (c) => c.toUpperCase());
  return {
    dates: pick('dates', new RegExp('\\b(' + MON + ')\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(20\\d\\d))?|\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(' + MON + ')\\b(?:,?\\s+(20\\d\\d))?', 'gi'),
      (m) => month((m[1] || m[5]).toLowerCase()) + ' ' + Number(m[2] || m[4]) + (m[3] || m[6] ? ' ' + (m[3] || m[6]) : '')),
    fees: uniq(s.filter((x) => /\bfees?\b|\bcharge\w*|tip jar/i.test(x) || /^\$\s?\d+(\.\d\d)?$/.test(x)).flatMap((x) => Array.from(x.matchAll(/\$\s?(\d+(?:\.\d{1,2})?)/g), (m) => '$' + Number(m[1])))),
    free: /\b(no (submission |reading |entry )?fees?|free to submit|never charge|do(es)? not charge|don.t charge|no charge|fee[- ]free|without a fee|submissions are free|free submissions?)\b/i.test(all),
    pay: uniq(s.filter((x) => TOPIC.pay.test(x) && !/\bfees?\b/i.test(x)).flatMap((x) => Array.from(x.matchAll(/[$\u00a3\u20ac]\s?(\d[\d,]*(?:\.\d{1,2})?)/g), (m) => m[0].replace(/\s/g, '')))),
    reply: pick('reply', new RegExp('\\b' + NUM + '(?:\\s*(?:-|\u2013|to|or)\\s*' + NUM + ')?\\s+(?:business\\s+)?(?:days?|weeks?|months?)\\b', 'gi'), low),
    count: pick('count', new RegExp('(?<![$\\d.])\\b' + NUM + '(?:\\s*(?:-|\u2013|to)\\s*' + NUM + ')?\\s+(?:(?!per\\b)\\w+\\s+){0,2}?poems?\\b', 'gi'), low),
    sim: g.simSubs,
    // Said about the magazine itself, not about one contest or genre.
    ended: /\b(ceased (publication|publishing)|(is|are) (now )?(defunct|no longer (publishing|accepting|in operation))|has closed (its|our) doors|(our|the) final issue|has ended publication)\b/i.test(all),
    hiatus: /\b(on (an? )?(\w+ )?hiatus|taking a (break|hiatus)|paus(ed|ing) (submissions|publication|operations))\b/i.test(all),
    closed: /\b(currently closed|closed (to|for) (\w+ )?submissions?|submissions? (is|are) (currently |now )?closed|not (currently )?(accepting|open|reading)|no open calls|there are presently no open calls)\b/i.test(all),
    open: /\b(currently open|now open|submissions? (is|are) (currently |now )?open|open for submissions?|now (accepting|reading))\b/i.test(all),
  };
}
// The sentences a person would look at to fill a gap or settle a change. Only used while someone is checking; never stored.
export function evidence(text, topics) {
  return sentencesOf(text).filter((x) => x.length < 700 && topics.some((t) => TOPIC[t].test(x))).map((x) => (x.length > 330 ? x.slice(0, 327) + '...' : x));
}

// ---------- what changed since last time ----------
const LABEL = { dates: 'Dates', fees: 'Fees', pay: 'Pay', reply: 'Reply time', count: 'Poems' };
const shown = (v) => (v.length ? v.join(', ') : 'none');
export function compare(before, now) {
  const out = [];
  if (!before || !now) return out;
  for (const k of ['ended', 'hiatus']) if (now[k] && !before[k]) out.push({ kind: 'closing', what: k === 'ended' ? 'The page now says it has ended or stopped taking work.' : 'The page now mentions a hiatus or pause.' });
  for (const k of Object.keys(LABEL)) {
    const a = before[k] || [], b = now[k] || [];
    if (a.join('|') !== b.join('|')) out.push({ kind: k === 'dates' ? 'dates' : 'details', what: LABEL[k] + ': ' + shown(b) + ' (was ' + shown(a) + ')' });
  }
  if (before.free !== now.free) out.push({ kind: 'details', what: now.free ? 'It now says there is no fee.' : 'It no longer says there is no fee.' });
  if (before.sim !== now.sim && now.sim !== 'unknown') out.push({ kind: 'details', what: 'Simultaneous submissions: ' + now.sim + ' (was ' + before.sim + ')' });
  if (now.open !== before.open || now.closed !== before.closed) out.push({ kind: 'state', what: now.open && !now.closed ? 'It says it is open now.' : now.closed && !now.open ? 'It says it is closed now.' : 'What it says about being open changed.' });
  return out;
}

// ---------- the run ----------
async function pool(items, size, job) {
  let i = 0;
  await Promise.all(Array.from({ length: size }, async () => { while (i < items.length) { const k = i++; await job(items[k], k); } }));
}
export async function visit(entry, get) {
  const first = await get(entry.url);
  const pages = [];
  if (first.ok) {
    pages.push({ url: first.url, text: L.htmlToText(first.html).text });
    for (const u of relatedLinks(first.html, first.url)) {
      const r = await get(u);
      if (r.ok && !pages.some((p) => p.url === r.url)) pages.push({ url: r.url, text: L.htmlToText(r.html).text });
    }
  }
  const text = pages.map((p) => p.text).join('\n');
  return { ok: first.ok && text.length > 200, why: first.ok ? (text.length > 200 ? '' : 'the page has no readable text') : first.why, status: first.status || 0, pages, text };
}
export function buildReport(dir, state, results, today) {
  const next = { checked: today, journals: {} };
  const items = [], unread = [];
  for (const e of dir) {
    const r = results[e.id], old = (state.journals || {})[e.id];
    if (!r || !r.ok) {
      const misses = ((old && old.misses) || 0) + 1;
      next.journals[e.id] = Object.assign({}, old, { misses });
      const gone = r && [404, 410].includes(r.status);
      unread.push({ id: e.id, name: e.name, url: e.url, why: r ? r.why : 'not visited', misses, gone });
      if (gone && misses === 1) items.push({ id: e.id, name: e.name, url: e.url, changes: [{ kind: 'closing', what: 'Its guidelines page is gone (' + r.why + ').' }] });
      continue;
    }
    next.journals[e.id] = { seen: today, facts: r.facts };
    let changes = compare(old && old.facts, r.facts);
    // Opening and closing is only news when the directory has no dates for it.
    const undated = !(e.windows || []).length && !e.yearRound;
    changes = changes.filter((c) => c.kind !== 'state' || undated);
    if (changes.length) items.push({ id: e.id, name: e.name, url: r.pages[0].url, changes });
  }
  const rank = { closing: 0, dates: 1, details: 2, state: 3 };
  items.sort((a, b) => Math.min(...a.changes.map((c) => rank[c.kind])) - Math.min(...b.changes.map((c) => rank[c.kind])) || a.name.localeCompare(b.name));
  const read = dir.length - unread.length;
  return { next, report: { checked: today, since: state.checked || '', first: !state.checked, journals: dir.length, read, items, unread } };
}
export function reportText(r) {
  const out = ['# Directory check, ' + r.checked, '', 'Read ' + r.read + ' of ' + r.journals + ' journals.' + (r.first ? ' This is the first run, so there is nothing to compare with yet.' : ' Compared with ' + r.since + '.'), ''];
  for (const [title, kinds] of [['Closing, paused or gone', ['closing']], ['Dates', ['dates', 'state']], ['Fees, pay, reply times and limits', ['details']]]) {
    const list = r.items.filter((x) => kinds.includes(x.changes[0].kind) || (title === 'Dates' && !x.changes.some((c) => c.kind === 'closing') && x.changes.some((c) => c.kind === 'dates') && x.changes[0].kind !== 'details'));
    if (!list.length) continue;
    out.push('## ' + title, '');
    for (const x of list) out.push('- **' + x.name + '** (' + x.url + ')', ...x.changes.map((c) => '  - ' + c.what));
    out.push('');
  }
  if (!r.items.length && !r.first) out.push('Nothing changed.', '');
  if (r.unread.length) out.push('## Could not read', '', ...r.unread.map((x) => '- ' + x.name + ': ' + x.why + (x.misses > 1 ? ' (' + x.misses + ' months running)' : '')), '');
  return out.join('\n');
}

async function main(argv) {
  const arg = (k, d) => { const i = argv.indexOf('--' + k); return i < 0 ? d : argv[i + 1]; };
  const out = arg('out', 'directory-check');
  fs.mkdirSync(out, { recursive: true });
  const json = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return d; } };
  let dir = json(path.join(ROOT, 'public', 'directory.json')).journals;
  const only = arg('only', '');
  if (only) dir = dir.filter((e) => only.split(',').includes(e.id));
  const extra = arg('extra', '') ? json(arg('extra'), []) : [];
  const state = json(arg('state', path.join(out, 'state.json')), {});
  const today = new Date().toISOString().slice(0, 10);
  const get = createFetcher();
  const results = {};
  let done = 0;
  const all = dir.concat(extra);
  await pool(all, 16, async (e) => {
    const r = await visit(e, get).catch((err) => ({ ok: false, why: String(err).slice(0, 100), pages: [], text: '' }));
    if (r.ok) r.facts = factsFrom(r.text);
    results[e.id] = r;
    if (++done % 25 === 0) console.log(done + ' of ' + all.length);
  });
  if (argv.includes('--gather')) {
    // For filling gaps by hand: the sentences that matter from each page. Kept for a day, then gone.
    const topics = ['dates', 'fees', 'pay', 'reply', 'sim', 'count', 'reprints', 'state', 'recent'];
    const g = {};
    for (const e of all) {
      const r = results[e.id];
      g[e.id] = { name: e.name, url: e.url, ok: r.ok, why: r.why, facts: r.facts || null, pages: r.pages.map((p) => ({ url: p.url, chars: p.text.length, lines: Object.fromEntries(topics.map((t) => [t, evidence(p.text, [t]).slice(0, 25)])), start: p.text.slice(0, e.start || 0) })) };
    }
    fs.writeFileSync(path.join(out, 'gather.json'), JSON.stringify(g));
  }
  const { next, report } = buildReport(dir, state, results, today);
  if (!only) fs.writeFileSync(path.join(out, 'state.json'), JSON.stringify(next, null, 1));
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 1));
  fs.writeFileSync(path.join(out, 'report.md'), reportText(report));
  console.log('Read ' + report.read + ' of ' + report.journals + '. ' + report.items.length + ' with changes, ' + report.unread.length + ' not read.');
  if (extra.length) console.log('Extra: ' + extra.filter((e) => results[e.id].ok).length + ' of ' + extra.length + ' read.');
  for (const e of all) if (!results[e.id].ok) console.log('  not read: ' + e.id + ': ' + results[e.id].why);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2)).then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
