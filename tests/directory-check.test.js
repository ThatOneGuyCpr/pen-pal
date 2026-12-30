'use strict';
// The monthly directory check (tools/directory-check.mjs), run against a pretend set of journal sites.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const load = () => import('../tools/directory-check.mjs');

const PAGES = {
  '/robots.txt': ['text/plain', 'User-agent: *\nDisallow: /private\n\nUser-agent: Claude-User\nDisallow: /noclaude\n'],
  '/submit': ['text/html', '<html><head><title>Submit | Moon Review</title></head><body><nav><a href="/about">About</a><a href="/submission-guidelines">Guidelines</a><a href="/store/cart">Cart</a></nav>' +
    '<h1>Submissions</h1><p>We read poetry from February 1 to March 31 and again August 1 to September 30.</p><p>There is a $3 submission fee.</p><p>Copyright 2026 Moon Review. Posted January 9, 2019.</p>' + '<p>Please read an issue before you send us your work, which we look forward to.</p>'.repeat(3) + '</body></html>'],
  '/submission-guidelines': ['text/html', '<p>Send up to 5 poems in one file. Simultaneous submissions are welcome.</p><p>We respond within 3 to 4 months. Contributors are paid $25 per poem.</p>'],
  '/noclaude': ['text/html', '<p>hello</p>'],
  '/private': ['text/html', '<p>hello</p>'],
  '/thin': ['text/html', '<div id="app"></div>'],
};
function site(t) {
  const hits = [];
  const srv = http.createServer((req, res) => {
    hits.push(req.url + ' ' + (req.headers['user-agent'] || ''));
    const p = PAGES[req.url];
    if (!p) { res.writeHead(404); return res.end('no'); }
    res.writeHead(200, { 'Content-Type': p[0] });
    res.end(p[1]);
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => { t.after(() => srv.close()); ok({ url: 'http://127.0.0.1:' + srv.address().port, hits }); }));
}

test('robots.txt: longest rule wins, a named group replaces the general one', async () => {
  const { robotsAllows } = await load();
  const txt = 'User-agent: *\nDisallow: /wp-admin/\nAllow: /wp-admin/ajax\n\nUser-agent: GPTBot\nUser-agent: Claude-User\nDisallow: /\n';
  assert.equal(robotsAllows(txt, 'PenPalDirectoryCheck', '/submit'), true);
  assert.equal(robotsAllows(txt, 'PenPalDirectoryCheck', '/wp-admin/x'), false);
  assert.equal(robotsAllows(txt, 'PenPalDirectoryCheck', '/wp-admin/ajax?x=1'), true);
  assert.equal(robotsAllows(txt, 'Claude-User', '/submit'), false);
  assert.equal(robotsAllows('', 'x', '/'), true);
  assert.equal(robotsAllows('User-agent: *\nDisallow:\n', 'x', '/a'), true);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /*.pdf$\n', 'x', '/a/b.pdf'), false);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /*.pdf$\n', 'x', '/a/b.pdf?x'), true);
  assert.equal(robotsAllows('User-agent: *\nCrawl-delay: 5\nDisallow: /a\n', 'x', '/a'), false);
});

test('it reads the guidelines and the page they link to, says who it is, and keeps out where asked', async (t) => {
  const { createFetcher, visit, factsFrom, AGENT } = await load();
  const s = await site(t);
  const get = createFetcher({ pause: 0 });
  const r = await visit({ id: 'moon', url: s.url + '/submit' }, get);
  assert.equal(r.ok, true);
  assert.deepEqual(r.pages.map((p) => new URL(p.url).pathname), ['/submit', '/submission-guidelines']);
  assert.ok(s.hits.every((h) => h.includes(AGENT) && h.includes('github.com/ThatOneGuyCpr/pen-pal')));
  assert.ok(!s.hits.some((h) => h.startsWith('/store')));
  const f = factsFrom(r.text);
  assert.deepEqual(f.dates, ['Aug 1', 'Feb 1', 'Mar 31', 'Sep 30'], 'a news date is not a reading date');
  assert.deepEqual([f.fees, f.pay, f.free, f.sim], [['$3'], ['$25'], false, 'yes']);
  assert.deepEqual(f.reply, ['3 to 4 months']);
  assert.deepEqual(f.count, ['5 poems']);
  assert.equal((await get(s.url + '/noclaude')).why, 'asks not to be read by programs');
  assert.equal((await get(s.url + '/private')).why, 'asks not to be read by programs');
  assert.equal((await get(s.url + '/gone')).status, 404);
  assert.equal((await visit({ id: 'x', url: s.url + '/thin' }, get)).why, 'the page has no readable text');
  assert.equal((await get('not a link')).ok, false);
});

test('what changed: new dates, fees, a hiatus, a page that is gone', async () => {
  const { factsFrom, compare, buildReport, reportText } = await load();
  const a = factsFrom('We read from February 1 to March 31. There is a $3 submission fee. We respond in 90 days.');
  const b = factsFrom('We read from January 15 to March 1. There is a $4 submission fee. We respond in 90 days.');
  assert.deepEqual(compare(a, a), []);
  assert.deepEqual(compare(a, b).map((c) => c.kind), ['dates', 'details']);
  assert.match(compare(a, b)[1].what, /Fees: \$4 \(was \$3\)/);
  assert.match(compare(a, factsFrom('Moon Review is on hiatus.'))[0].what, /hiatus/);
  assert.equal(factsFrom('Moon Review has ceased publication.').ended, true);
  assert.equal(factsFrom('Our final issues of the year are lovely. We are open for submissions.').ended, false);

  const dir = [{ id: 'm', name: 'Moon', url: 'u', windows: [['02-01', '03-31']] }, { id: 'n', name: 'Noon', url: 'v', windows: [] }, { id: 'g', name: 'Gone', url: 'w', windows: [] }];
  const page = (facts) => ({ ok: true, pages: [{ url: 'u' }], facts });
  const one = buildReport(dir, {}, { m: page(a), n: page(factsFrom('We are currently closed.')), g: page(a) }, '2027-01-02');
  assert.equal(one.report.first, true);
  assert.equal(one.report.items.length, 0);
  const two = buildReport(dir, one.next, { m: page(Object.assign({}, a, { open: true })), n: page(factsFrom('We are now open for submissions.')), g: { ok: false, status: 404, why: 'HTTP 404' } }, '2027-02-02');
  assert.deepEqual(two.report.items.map((x) => x.id), ['g', 'n'], 'opening is only news when the directory has no dates');
  assert.match(two.report.items[1].changes[0].what, /open now/);
  assert.equal(two.next.journals.g.misses, 1);
  assert.deepEqual(two.next.journals.g.facts, a, 'what it said before is kept while it cannot be read');
  const three = buildReport(dir, two.next, { m: page(a), n: page(a), g: { ok: false, status: 404, why: 'HTTP 404' } }, '2027-03-02');
  assert.ok(!three.report.items.some((x) => x.id === 'g'), 'reported once');
  const txt = reportText(two.report);
  assert.match(txt, /Read 2 of 3 journals/);
  assert.match(txt, /Closing, paused or gone[\s\S]*Gone[\s\S]*Dates[\s\S]*Noon/);
  assert.ok(!/\u2014/.test(txt));
});
