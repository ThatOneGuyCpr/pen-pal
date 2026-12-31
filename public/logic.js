/*
 * Pen Pal: pure logic (no DOM, no network).
 * Works in the browser (window.Logic) and in Node (require) so it can be tested.
 * Dates are plain "YYYY-MM-DD" strings. Poem text is never stored, only titles and notes.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Logic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const POEM_STATUSES = ['draft', 'ready', 'published'];
  const SUB_STATUSES = ['pending', 'accepted', 'rejected', 'withdrawn'];
  const SIM_VALUES = ['yes', 'no', 'unknown'];
  // What kind of no it was. '' means not noted. The last two are the encouraging ones.
  const REPLY_KINDS = [['form', 'Form letter'], ['personal', 'Personal note'], ['invited', 'Asked to see more']];
  const REPLY_KEYS = REPLY_KINDS.map((k) => k[0]);
  const WARM = ['personal', 'invited'];
  const replyLabel = (k) => (REPLY_KINDS.find((x) => x[0] === k) || ['', ''])[1];
  const REPEATS = ['none', 'yearly'];
  const MS_KINDS = ['chapbook', 'full-length', 'other'];
  const ENTRY_STATUSES = ['planned', 'pending', 'finalist', 'accepted', 'rejected', 'withdrawn'];
  const YN = ['yes', 'no', 'unknown'];
  const THEMES = ['system', 'light', 'dark'];
  const RIGHTS_KINDS = ['First North American serial', 'First serial', 'First electronic', 'One-time', 'Other'];

  // ---------- small helpers ----------
  function uid() {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
    return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  }
  const arr = (v) => (Array.isArray(v) ? v : []);
  const str = (v, max) => (typeof v === 'string' ? v.slice(0, max || 2000) : '');
  function isDate(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const t = Date.parse(s + 'T00:00:00Z');
    return !isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
  }
  const dateOr = (s) => (isDate(s) ? s : '');
  function numOrNull(v) {
    if (v === '' || v === null || v === undefined) return null;
    const n = Number(v);
    return isFinite(n) && n >= 0 ? n : null;
  }
  function intOrNull(v) {
    const n = numOrNull(v);
    return n === null ? null : Math.floor(n);
  }
  function daysBetween(a, b) {
    return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
  }
  function addDays(date, n) {
    return new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  }
  // Fields this version does not know (written by a newer Pen Pal on another device) are kept as they
  // are, so saving from an older copy never erases them. Old names we have converted are dropped.
  const CONVERTED = ['budgets'];
  function carry(out, raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const k of Object.keys(raw)) {
      if (k in out || CONVERTED.includes(k) || k === '__proto__' || k.length > 60 || raw[k] === undefined) continue;
      if (JSON.stringify(raw[k]).length <= 20000) out[k] = raw[k];
    }
    return out;
  }
  const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  // Same month and day, n years later. Feb 29 becomes Feb 28 in a non-leap year.
  function addYears(date, n) {
    const y = Number(date.slice(0, 4)) + n;
    const m = date.slice(5, 7);
    let d = date.slice(8, 10);
    if (m === '02' && d === '29' && !isLeap(y)) d = '28';
    return String(y).padStart(4, '0') + '-' + m + '-' + d;
  }
  function todayLocal(now) {
    const d = now || new Date();
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  // ---------- data model ----------
  function emptyData() {
    return { rev: 0, poems: [], journals: [], submissions: [], manuscripts: [], entries: [], groups: [], settings: normalizeSettings(), saveId: '', savedOn: '', savedAt: '', lineage: [] };
  }

  // Rights a journal took when it accepted a poem, and when the poem is free to go again.
  function normalizeRights(r) {
    r = r && typeof r === 'object' ? r : {};
    return {
      bought: str(r.bought, 200).trim(),
      issue: str(r.issue, 200).trim(),
      pubDate: dateOr(r.pubDate),
      exclusiveUntil: dateOr(r.exclusiveUntil),
      reprints: YN.includes(r.reprints) ? r.reprints : 'unknown',
      revert: str(r.revert, 200).trim(),
      credit: str(r.credit, 600).trim(),
    };
  }
  // A note's place inside the vault: folders and a name, never a way out of it.
  function vaultPath(v) {
    const parts = str(v, 600).replace(/\\/g, '/').split('/').map((x) => x.trim()).filter(Boolean);
    return parts.length && !parts.some((x) => x === '..' || x === '.') && /\.md$/i.test(parts[parts.length - 1]) ? parts.join('/') : '';
  }
  const SEASONS = ['spring', 'summer', 'fall', 'winter'];
  const small = (v) => { const n = intOrNull(v); return n && n > 0 && n < 10000 ? n : null; };
  // A few poems you send out together. Only their ids: the titles live on the poems.
  function normalizeGroup(g) {
    g = g || {};
    return carry({ id: str(g.id, 80) || uid(), name: str(g.name, 120).trim(), poemIds: Array.from(new Set(arr(g.poemIds).map((x) => str(x, 80)).filter(Boolean))), notes: str(g.notes, 2000) }, g);
  }
  function normalizePoem(p) {
    p = p || {};
    return carry({
      id: str(p.id, 80) || uid(),
      title: str(p.title, 300).trim(),
      status: POEM_STATUSES.includes(p.status) ? p.status : 'draft',
      publishedWhere: str(p.publishedWhere, 300),
      publishedDate: str(p.publishedDate, 60),
      notes: str(p.notes, 5000),
      rights: normalizeRights(p.rights),
      obsidian: vaultPath(p.obsidian), // where its note is in your Obsidian vault, like Poems/Salt.md
      lines: small(p.lines), pages: small(p.pages), // how long it is; the poem itself is never here
      seasons: SEASONS.filter((x) => arr(p.seasons).includes(x)),
    }, p);
  }
  const MMDD = (v) => (typeof v === 'string' && /^\d{2}-\d{2}$/.test(v) && isDate('2028-' + v) ? v : '');
  function normalizeJournal(j) {
    j = j || {};
    const opens = dateOr(j.opens), closes = dateOr(j.closes);
    return carry({
      id: str(j.id, 80) || uid(),
      name: str(j.name, 300).trim(),
      url: str(j.url, 600).trim(),
      opens,
      closes,
      // 'yearly' only makes sense when both dates are known and in order
      repeat: j.repeat === 'yearly' && opens && closes && closes >= opens ? 'yearly' : 'none',
      // More yearly windows beyond the main one, as month-day pairs ({ opens: '01-15', closes: '03-01' }).
      extraWindows: arr(j.extraWindows).map((w) => ({ opens: MMDD(w && w.opens), closes: MMDD(w && w.closes) })).filter((w) => w.opens && w.closes).slice(0, 6),
      alwaysOpen: j.alwaysOpen === true,
      notify: j.notify === true, // remind me before the reading period opens and closes
      replyDays: (() => { const n = intOrNull(j.replyDays); return n && n > 0 && n < 2000 ? n : null; })(),
      pays: YN.includes(j.pays) ? j.pays : 'unknown',
      reprints: YN.includes(j.reprints) ? j.reprints : 'unknown',
      dirId: str(j.dirId, 80),
      checked: dateOr(j.checked),
      fee: numOrNull(j.fee),
      maxPoems: intOrNull(j.maxPoems),
      minPoems: small(j.minPoems),
      editor: str(j.editor, 200).trim(), // who the cover letter is addressed to
      why: str(j.why, 1000).trim(), // why this journal: a poet you found there, a piece you liked
      simSubs: SIM_VALUES.includes(j.simSubs) ? j.simSubs : 'unknown',
      notes: str(j.notes, 5000),
      rules: normalizeRules(j.rules), // how they want a submission laid out and sent
    }, j);
  }
  function normalizeSubmission(s) {
    s = s || {};
    const poemIds = arr(s.poemIds).map((x) => str(x, 80)).filter(Boolean);
    return carry({
      id: str(s.id, 80) || uid(),
      poemIds: Array.from(new Set(poemIds)),
      journalId: str(s.journalId, 80),
      sentDate: dateOr(s.sentDate),
      status: SUB_STATUSES.includes(s.status) ? s.status : 'pending',
      replyKind: s.status === 'rejected' && REPLY_KEYS.includes(s.replyKind) ? s.replyKind : '',
      acceptedPoemIds: arr(s.acceptedPoemIds).map((x) => str(x, 80)).filter(Boolean),
      withdrawnPoemIds: arr(s.withdrawnPoemIds).map((x) => str(x, 80)).filter(Boolean),
      responseDate: dateOr(s.responseDate),
      feePaid: numOrNull(s.feePaid),
      notes: str(s.notes, 5000),
      queriedDate: dateOr(s.queriedDate),
      snoozedUntil: dateOr(s.snoozedUntil),
    }, s);
  }

  function normalizeManuscript(m) {
    m = m || {};
    const pages = intOrNull(m.pageCount);
    return {
      id: str(m.id, 80) || uid(),
      title: str(m.title, 300).trim(),
      kind: MS_KINDS.includes(m.kind) ? m.kind : 'chapbook',
      pageCount: pages && pages > 0 ? pages : null,
      poemIds: Array.from(new Set(arr(m.poemIds).map((x) => str(x, 80)).filter(Boolean))),
      notes: str(m.notes, 5000),
    };
  }
  // A manuscript sent to a press or contest. Separate from single-poem submissions.
  function normalizeEntry(e) {
    e = e || {};
    return {
      id: str(e.id, 80) || uid(),
      manuscriptId: str(e.manuscriptId, 80),
      name: str(e.name, 300).trim(),
      url: str(e.url, 600).trim(),
      deadline: dateOr(e.deadline),
      fee: numOrNull(e.fee),
      feePaid: numOrNull(e.feePaid),
      sentDate: dateOr(e.sentDate),
      status: ENTRY_STATUSES.includes(e.status) ? e.status : 'planned',
      responseDate: dateOr(e.responseDate),
      notes: str(e.notes, 5000),
    };
  }
  // Monthly fee budget, stored as changes: { 'YYYY-MM': amount } means "this amount from that month on",
  // and null means "no budget from that month on". Changing it later leaves earlier months as they were.
  function normalizeMonthlyBudget(s) {
    const out = {};
    if (s.monthlyBudget && typeof s.monthlyBudget === 'object') {
      for (const k of Object.keys(s.monthlyBudget)) {
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(k)) continue;
        const v = s.monthlyBudget[k];
        const n = numOrNull(v);
        if (v === null) out[k] = null;
        else if (n !== null) out[k] = n;
      }
    } else if (s.budgets && typeof s.budgets === 'object') {
      // Pen Pal 2.0 to 2.1 kept a yearly budget: carry it over as a twelfth a month from that January.
      for (const k of Object.keys(s.budgets)) {
        const n = numOrNull(s.budgets[k]);
        if (/^\d{4}$/.test(k) && n !== null) out[k + '-01'] = Math.round((n / 12) * 100) / 100;
      }
    }
    // Drop changes that change nothing (same as the month before, or "none" when there was none).
    const tidy = {};
    let last = null;
    for (const k of Object.keys(out).sort()) {
      if (out[k] === last) continue;
      tidy[k] = out[k];
      last = out[k];
    }
    return tidy;
  }
  function normalizeSettings(s) {
    s = s || {};
    const pct = intOrNull(s.budgetWarnPct);
    const inRange = (v, lo, hi, dflt) => { const n = intOrNull(v); return n !== null && n >= lo && n <= hi ? n : dflt; };
    return carry({
      lastBackupDownload: dateOr(s.lastBackupDownload),
      backupSnoozedUntil: dateOr(s.backupSnoozedUntil),
      monthlyBudget: normalizeMonthlyBudget(s),
      budgetWarnPct: pct && pct >= 1 && pct <= 100 ? pct : 80,
      countPlanned: s.countPlanned !== false,
      theme: THEMES.includes(s.theme) ? s.theme : 'system',
      followUpDays: inRange(s.followUpDays, 14, 365, 90),
      deskDays: inRange(s.deskDays, 7, 180, 60),
      notifyDays: inRange(s.notifyDays, 0, 30, 3),
      checkUpdates: s.checkUpdates !== false,
      savedFinds: normalizeSavedFinds(s.savedFinds),
      kit: normalizeKit(s.kit),
      plan: normalizePlanPrefs(s.plan),
      obsidian: normalizeVault(s.obsidian),
      poemFolders: normalizePoemFolders(s.poemFolders),
      seenNotes: normalizeSeen(s.seenNotes),
    }, s);
  }

  function normalize(raw) {
    const d = emptyData();
    if (!raw || typeof raw !== 'object') return d;
    d.rev = Number.isInteger(raw.rev) && raw.rev >= 0 ? raw.rev : 0;
    d.poems = arr(raw.poems).map(normalizePoem).filter((p) => p.title);
    d.journals = arr(raw.journals).map(normalizeJournal).filter((j) => j.name);
    d.submissions = arr(raw.submissions).map(normalizeSubmission);
    d.manuscripts = arr(raw.manuscripts).map(normalizeManuscript).filter((m) => m.title);
    d.entries = arr(raw.entries).map(normalizeEntry).filter((e) => e.name);
    d.groups = arr(raw.groups).map(normalizeGroup).filter((g) => g.name);
    d.settings = normalizeSettings(raw.settings);
    // Which save this is, and the saves it builds on: lets two computers sharing a synced folder
    // notice when one replaced the other's work. Written by the server; the page only carries them.
    d.saveId = str(raw.saveId, 40);
    d.savedOn = str(raw.savedOn, 60);
    d.savedAt = str(raw.savedAt, 40);
    d.lineage = arr(raw.lineage).filter((x) => typeof x === 'string').slice(-50);
    return carry(d, raw);
  }

  // ---------- lookups ----------
  const poemById = (data, id) => data.poems.find((p) => p.id === id) || null;
  const journalById = (data, id) => data.journals.find((j) => j.id === id) || null;
  const manuscriptById = (data, id) => arr(data.manuscripts).find((m) => m.id === id) || null;
  const entryById = (data, id) => arr(data.entries).find((e) => e.id === id) || null;
  const activePoemIds = (sub) => sub.poemIds.filter((id) => !sub.withdrawnPoemIds.includes(id));

  function acceptedPoemIdsOf(sub) {
    if (sub.status !== 'accepted') return [];
    const active = activePoemIds(sub);
    const picked = sub.acceptedPoemIds.filter((id) => active.includes(id));
    return picked.length ? picked : active;
  }

  // Where (if anywhere) a poem has been placed. Returns null if not placed.
  function placement(data, poemId) {
    for (const s of data.submissions) {
      if (acceptedPoemIdsOf(s).includes(poemId)) {
        return { kind: 'submission', sub: s, journal: journalById(data, s.journalId) };
      }
    }
    const p = poemById(data, poemId);
    if (p && p.status === 'published') return { kind: 'manual', poem: p };
    return null;
  }

  function pendingSubsFor(data, poemId) {
    return data.submissions.filter(
      (s) => s.status === 'pending' && activePoemIds(s).includes(poemId)
    );
  }

  // 'published' | 'out' | 'ready' | 'draft'
  function poemState(data, poem) {
    if (placement(data, poem.id)) return 'published';
    if (pendingSubsFor(data, poem.id).length) return 'out';
    return poem.status === 'ready' ? 'ready' : 'draft';
  }

  // ---------- the important bit: withdraw alerts ----------
  // For every poem that has been placed, list the pending submissions that still hold it.
  function withdrawAlerts(data) {
    const alerts = [];
    for (const poem of data.poems) {
      const pl = placement(data, poem.id);
      if (!pl) continue;
      const pending = pendingSubsFor(data, poem.id).filter((s) => !(pl.sub && s.id === pl.sub.id));
      if (!pending.length) continue;
      alerts.push({
        poem,
        placedAt: pl.kind === 'submission' ? (pl.journal ? pl.journal.name : 'a journal') : poem.publishedWhere || 'elsewhere',
        submissions: pending.map((s) => ({
          sub: s,
          journal: journalById(data, s.journalId),
          multiPoem: activePoemIds(s).length > 1,
        })),
      });
    }
    return alerts;
  }

  // Mutating helpers (they edit `data` in place and return useful info).
  function acceptSubmission(data, subId, acceptedIds, date) {
    const sub = data.submissions.find((s) => s.id === subId);
    if (!sub) throw new Error('Submission not found');
    const active = activePoemIds(sub);
    const picked = arr(acceptedIds).filter((id) => active.includes(id));
    sub.status = 'accepted';
    sub.replyKind = '';
    sub.acceptedPoemIds = picked.length ? picked : active;
    sub.responseDate = dateOr(date) || sub.responseDate;
    const ids = new Set(sub.acceptedPoemIds);
    return withdrawAlerts(data).filter((a) => ids.has(a.poem.id));
  }

  // kind: what sort of rejection it was (REPLY_KINDS), when you say.
  function setSubmissionStatus(data, subId, status, date, kind) {
    const sub = data.submissions.find((s) => s.id === subId);
    if (!sub || !SUB_STATUSES.includes(status)) throw new Error('Bad submission or status');
    if (status === 'accepted') return acceptSubmission(data, subId, [], date);
    sub.status = status;
    if (status === 'pending') sub.responseDate = '';
    else sub.responseDate = dateOr(date) || sub.responseDate;
    if (status !== 'accepted') sub.acceptedPoemIds = [];
    sub.replyKind = status === 'rejected' && REPLY_KEYS.includes(kind) ? kind : '';
    sub.snoozedUntil = '';
    return [];
  }

  // ---------- encouraging rejections ----------
  // The last warm no from a journal, and whether you have sent there again since.
  // Returns { kind, date, sub, used } or null. A form letter after you sent again does not bring it back.
  function encouragement(data, journalId) {
    const when = (s) => s.responseDate || s.sentDate || '';
    const subs = data.submissions.filter((s) => s.journalId === journalId);
    const warm = subs.filter((s) => s.status === 'rejected' && WARM.includes(s.replyKind)).sort((a, b) => when(b).localeCompare(when(a)))[0];
    if (!warm) return null;
    const used = subs.some((s) => s !== warm && s.sentDate && s.sentDate >= when(warm));
    return { kind: warm.replyKind, date: when(warm), sub: warm, used };
  }
  // In words, for a list or a reason: "asked to see more in March 2027".
  const warmText = (w) => (w.kind === 'invited' ? 'asked to see more' : 'sent a personal note') + (w.date ? ' in ' + monthName(w.date.slice(0, 7)) : '');
  // Journals that were encouraging, are open now, and have not had anything from you since.
  // With reading periods: from the next one after their reply. Without: once a decent interval has passed.
  const WARM_WAIT = { invited: 30, personal: 90 };
  function encouragers(data, today) {
    const out = [];
    for (const j of data.journals) {
      const w = encouragement(data, j.id);
      if (!w || w.used || !w.date) continue;
      const win = currentWindow(j, today);
      // Dates that have passed and do not repeat say nothing about when they read next.
      const dated = !win.always && !!(win.opens || win.closes) && !(win.closes && win.closes < today);
      const open = win.always || (dated && (!win.opens || win.opens <= today) && (!win.closes || win.closes >= today));
      const waited = daysBetween(w.date, today) >= WARM_WAIT[w.kind];
      const next = dated && win.opens && win.opens > w.date; // a reading period that started after they wrote
      const due = dated ? open && (next || (!win.opens && waited)) : waited;
      const waiting = data.submissions.some((s) => s.journalId === j.id && s.status === 'pending');
      const snoozed = !!(w.sub.snoozedUntil && today < w.sub.snoozedUntil);
      out.push({ journal: j, kind: w.kind, date: w.date, sub: w.sub, open, unknown: !win.always && !dated, opens: dated ? win.opens : '', closes: dated ? win.closes : '',
        waiting, snoozed, due: due && !waiting && !snoozed });
    }
    const rank = (x) => (x.kind === 'invited' ? 0 : 1);
    return out.sort((a, b) => b.due - a.due || rank(a) - rank(b) || (a.closes || '9999').localeCompare(b.closes || '9999') || a.journal.name.localeCompare(b.journal.name));
  }
  // Would the reminder bell do anything for this journal: a reading period still to come, and not on already.
  function bellHelps(journal, today) {
    if (!journal || journal.alwaysOpen || journal.notify) return false;
    const w = currentWindow(journal, today);
    return isRecurring(journal) || !!(w.opens && w.opens > today);
  }
  // What happens after you note an encouraging no, in a sentence.
  function warmPlan(journal, kind, today) {
    const wait = kind === 'invited' ? 'a month' : 'three months';
    if (journal && journal.alwaysOpen) return 'They read all year, so Pen Pal will bring them up on your Desk in ' + wait + '.';
    if (journal && (journal.notify || bellHelps(journal, today)) && (currentWindow(journal, today).closes || '9999') >= today) return 'Pen Pal will bring them up on your Desk when their next reading period opens.';
    return 'Pen Pal does not have their next reading dates, so it will bring them up on your Desk in ' + wait + '.';
  }
  function snoozeEncouragement(data, subId, today, days) {
    const s = data.submissions.find((x) => x.id === subId);
    if (s) s.snoozedUntil = addDays(today, days || 60);
  }

  // Withdraw one poem from a (possibly multi-poem) pending submission.
  function withdrawPoem(data, subId, poemId, date) {
    const sub = data.submissions.find((s) => s.id === subId);
    if (!sub) throw new Error('Submission not found');
    if (!sub.poemIds.includes(poemId)) return;
    if (!sub.withdrawnPoemIds.includes(poemId)) sub.withdrawnPoemIds.push(poemId);
    if (!activePoemIds(sub).length) {
      sub.status = 'withdrawn';
      sub.responseDate = dateOr(date) || sub.responseDate;
    }
  }

  function removePoem(data, poemId) {
    data.poems = data.poems.filter((p) => p.id !== poemId);
    for (const g of arr(data.groups)) g.poemIds = g.poemIds.filter((id) => id !== poemId);
    for (const m of arr(data.manuscripts)) m.poemIds = m.poemIds.filter((id) => id !== poemId);
    let touched = 0;
    for (const s of data.submissions) {
      if (s.poemIds.includes(poemId)) {
        touched++;
        s.poemIds = s.poemIds.filter((id) => id !== poemId);
        s.acceptedPoemIds = s.acceptedPoemIds.filter((id) => id !== poemId);
        s.withdrawnPoemIds = s.withdrawnPoemIds.filter((id) => id !== poemId);
      }
    }
    const before = data.submissions.length;
    data.submissions = data.submissions.filter((s) => s.poemIds.length > 0);
    return { touched, removedSubmissions: before - data.submissions.length };
  }

  function removeJournal(data, journalId) {
    data.journals = data.journals.filter((j) => j.id !== journalId);
    const before = data.submissions.length;
    data.submissions = data.submissions.filter((s) => s.journalId !== journalId);
    return { removedSubmissions: before - data.submissions.length };
  }

  // ---------- manuscripts (chapbooks, full-length books) and press or contest entries ----------
  const ACTIVE_ENTRY = ['pending', 'finalist'];
  const isActiveEntry = (e) => ACTIVE_ENTRY.includes(e.status);
  const entriesFor = (data, msId) => arr(data.entries).filter((e) => e.manuscriptId === msId);

  // 'placed' if any entry was accepted, 'out' if any is waiting, otherwise 'planning'.
  function manuscriptState(data, m) {
    const es = entriesFor(data, m.id);
    if (es.some((e) => e.status === 'accepted')) return 'placed';
    if (es.some(isActiveEntry)) return 'out';
    return 'planning';
  }

  function manuscriptSummary(data, m) {
    const poems = m.poemIds.map((id) => poemById(data, id)).filter(Boolean);
    const c = { poemCount: poems.length, placed: 0, out: 0, ready: 0, draft: 0 };
    for (const p of poems) c[poemState(data, p) === 'published' ? 'placed' : poemState(data, p)]++;
    c.placedPct = poems.length ? Math.round((c.placed / poems.length) * 100) : null;
    c.pageCount = m.pageCount;
    return c;
  }

  // Plain-language notes about a manuscript. They inform and never block.
  function manuscriptWarnings(data, m) {
    const w = [];
    const sum = manuscriptSummary(data, m);
    if (!sum.poemCount) { w.push('No poems are listed in this manuscript yet.'); return w; }
    if (sum.draft) w.push(sum.draft + ' poem' + (sum.draft === 1 ? ' is' : 's are') + ' still marked as a draft.');
    if (m.pageCount === null) w.push('No page count is set. Most presses and contests state a range.');
    else if (m.kind === 'chapbook' && (m.pageCount < 20 || m.pageCount > 40)) w.push('Chapbooks usually run about 20 to 40 pages, and this one is ' + m.pageCount + '.');
    else if (m.kind === 'full-length' && (m.pageCount < 48 || m.pageCount > 100)) w.push('Full-length collections usually run about 48 to 100 pages, and this one is ' + m.pageCount + '.');
    if (sum.poemCount >= 5 && sum.placedPct < 25) w.push('Only ' + sum.placed + ' of ' + sum.poemCount + ' poems have been accepted or published. Some presses like 25 to 50 percent to have appeared in journals.');
    return w;
  }

  // draft: { id?, manuscriptId, name, deadline, sentDate }
  function checkEntry(data, draft, today) {
    const w = [];
    const m = manuscriptById(data, draft.manuscriptId);
    if (!m) return w;
    const others = arr(data.entries).filter((e) => e.id !== draft.id && e.manuscriptId === m.id);
    const sent = dateOr(draft.sentDate) || today;
    if (draft.deadline && dateOr(draft.deadline) && sent > draft.deadline) w.push('The deadline was ' + draft.deadline + '.');
    const name = String(draft.name || '').trim().toLowerCase();
    if (name && others.some((e) => e.name.toLowerCase() === name)) w.push('This manuscript already has an entry for ' + draft.name.trim() + '.');
    const live = others.filter((e) => isActiveEntry(e) && e.name.toLowerCase() !== name);
    if (live.length) w.push('This manuscript is also out at ' + live.map((e) => e.name).join(', ') + '. Check that each one allows simultaneous submissions.');
    if (others.some((e) => e.status === 'accepted')) w.push('This manuscript has already been accepted somewhere.');
    const sum = manuscriptSummary(data, m);
    if (sum.draft) w.push(sum.draft + ' poem' + (sum.draft === 1 ? ' in the manuscript is' : 's in the manuscript are') + ' still marked as a draft.');
    const fee = numOrNull(draft.feePaid) || numOrNull(draft.fee);
    if (fee) {
      const b = budgetCheck(data, fee, dateOr(draft.sentDate) || dateOr(draft.deadline) || today, { entryId: draft.id });
      if (b) w.push(b);
    }
    return w;
  }

  // Same idea as withdrawAlerts, for books: once one entry is accepted, list the others still waiting.
  function entryAlerts(data) {
    const out = [];
    for (const m of arr(data.manuscripts)) {
      const es = entriesFor(data, m.id);
      const won = es.find((e) => e.status === 'accepted');
      if (!won) continue;
      const pending = es.filter(isActiveEntry);
      if (pending.length) out.push({ manuscript: m, acceptedAt: won.name, entries: pending });
    }
    return out;
  }

  // `date` is the day it was sent (for 'pending') or the day they replied (for the other outcomes).
  function setEntryStatus(data, entryId, status, date) {
    const e = entryById(data, entryId);
    if (!e || !ENTRY_STATUSES.includes(status)) throw new Error('Bad entry or status');
    const d = dateOr(date);
    e.status = status;
    if (status === 'planned') { e.sentDate = ''; e.responseDate = ''; }
    else if (status === 'pending') { e.responseDate = ''; if (!e.sentDate && d) e.sentDate = d; }
    else if (status === 'finalist') e.responseDate = '';
    else e.responseDate = d || e.responseDate;
    return status === 'accepted' ? entryAlerts(data).filter((a) => a.manuscript.id === e.manuscriptId) : [];
  }

  function removeManuscript(data, msId) {
    data.manuscripts = arr(data.manuscripts).filter((m) => m.id !== msId);
    const before = arr(data.entries).length;
    data.entries = arr(data.entries).filter((e) => e.manuscriptId !== msId);
    return { removedEntries: before - data.entries.length };
  }

  // ---------- one poem's history ----------
  // Every submission that has held the poem, newest first, with what happened to this poem in it.
  function poemOutcome(sub, poemId) {
    if (sub.withdrawnPoemIds.includes(poemId)) return 'withdrawn';
    if (sub.status === 'pending') return 'pending';
    if (sub.status === 'accepted') return acceptedPoemIdsOf(sub).includes(poemId) ? 'accepted' : 'not-taken';
    return sub.status; // rejected | withdrawn
  }
  function poemHistory(data, poemId, today) {
    const poem = poemById(data, poemId);
    if (!poem) return null;
    const rows = data.submissions
      .filter((s) => s.poemIds.includes(poemId))
      .map((s) => {
        const outcome = poemOutcome(s, poemId);
        let days = null;
        if (s.sentDate) {
          if (outcome === 'pending') days = today ? daysBetween(s.sentDate, today) : null;
          else if (s.responseDate) days = daysBetween(s.sentDate, s.responseDate);
        }
        return { sub: s, journal: journalById(data, s.journalId), outcome, sentDate: s.sentDate, responseDate: s.responseDate, days, withOthers: s.poemIds.length > 1 };
      })
      .sort((a, b) => (b.sentDate || '').localeCompare(a.sentDate || ''));
    const seen = [];
    for (const r of rows) {
      const name = r.journal ? r.journal.name : '(deleted journal)';
      if (!seen.includes(name)) seen.push(name);
    }
    return {
      poem,
      rows,
      seenBy: seen,
      placement: placement(data, poemId),
      manuscripts: arr(data.manuscripts).filter((m) => m.poemIds.includes(poemId)),
    };
  }
  // Journals that are open today and have never seen this poem. Empty if the poem is already placed.
  function nextTargets(data, poemId, today) {
    if (!poemById(data, poemId) || placement(data, poemId)) return [];
    const seenIds = new Set(data.submissions.filter((s) => s.poemIds.includes(poemId)).map((s) => s.journalId));
    const isOut = pendingSubsFor(data, poemId).length > 0;
    return openNow(data, today)
      .filter((o) => !seenIds.has(o.journal.id))
      .map((o) => Object.assign({}, o, { blockedBySim: isOut && o.journal.simSubs === 'no' }));
  }

  // ---------- reading windows (including ones that repeat every year) ----------
  const isRecurring = (j) => j.repeat === 'yearly' && isDate(j.opens) && isDate(j.closes) && j.closes >= j.opens;

  // Every yearly window as real dates near the main template's year.
  function templatesOf(j) {
    const out = [{ opens: j.opens, closes: j.closes }];
    const y = Number(j.opens.slice(0, 4));
    for (const w of arr(j.extraWindows)) {
      const o = addYears('2028-' + w.opens, y - 2028);
      let c = addYears('2028-' + w.closes, y - 2028);
      if (c < o) c = addYears(c, 1);
      out.push({ opens: o, closes: c });
    }
    return out;
  }
  function rollFrom(t, today, n, back) {
    let k = Math.max(back ? -1 : 0, Number(today.slice(0, 4)) - Number(t.closes.slice(0, 4)) - 1);
    while (addYears(t.closes, k) < today) k++;
    const out = [];
    for (let i = 0; i < n; i++) out.push({ opens: addYears(t.opens, k + i), closes: addYears(t.closes, k + i), k: k + i });
    return out;
  }
  // The reading windows for a journal, starting with the first one that has not closed before `today`.
  // A yearly journal keeps its stored dates as the template and rolls them forward by whole years;
  // extra windows (a journal that reads in fall and again in spring) roll the same way.
  function windowsFrom(j, today, count) {
    const n = count || 1;
    if (j.alwaysOpen) return [];
    if (!isRecurring(j)) return j.opens || j.closes ? [{ opens: j.opens, closes: j.closes, k: 0 }] : [];
    const all = [];
    // An extra window has no year of its own, so one that crosses New Year may have started the year before.
    templatesOf(j).forEach((t, i) => all.push(...rollFrom(t, today, n, i > 0 && t.closes.slice(0, 4) > t.opens.slice(0, 4))));
    all.sort((x, y) => x.closes.localeCompare(y.closes) || x.opens.localeCompare(y.opens));
    const seen = new Set();
    return all.filter((w) => (seen.has(w.opens + w.closes) ? false : seen.add(w.opens + w.closes))).slice(0, n);
  }
  function currentWindow(j, today) {
    if (j.alwaysOpen) return { opens: '', closes: '', k: 0, always: true };
    return windowsFrom(j, today, 1)[0] || { opens: '', closes: '', k: 0 };
  }

  const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const mdLabel = (md) => MONTH_NAMES[Number(md.slice(0, 2)) - 1] + ' ' + Number(md.slice(3, 5));
  // "Jan 15 to Mar 1; Jul 1 to Jul 31"  <->  [{ opens: '01-15', closes: '03-01' }, ...]
  function windowsText(list) {
    return arr(list).map((w) => mdLabel(w.opens) + ' to ' + mdLabel(w.closes)).join('; ');
  }
  function parseWindowsText(text) {
    const out = [], bad = [];
    for (const part of String(text || '').split(/[;\n]+/)) {
      const t = part.trim();
      if (!t) continue;
      const m = t.split(/\s+(?:to|through|thru|until)\s+|\s*[-–]\s*(?=[A-Za-z]|\d{1,2}\/)/i);
      const o = m.length === 2 ? parseFlexibleDate(m[0], '2028-01-01') : '';
      const c = m.length === 2 ? parseFlexibleDate(m[1], '2028-01-01') : '';
      if (o && c) out.push({ opens: o.slice(5), closes: c.slice(5) });
      else bad.push(t);
    }
    return { windows: out, bad };
  }

  // ---------- pre-send checks ----------
  // draft: { id?, poemIds, journalId, sentDate }. Returns an array of plain-language warnings.
  // The fewest poems a journal takes: yours, or what the directory says.
  const minPoemsFor = (journal, entry) => { const n = (journal && journal.minPoems) || (entry && entry.minPoems) || null; return n && n > 1 ? n : null; };
  function checkSubmission(data, draft, today, entry) {
    const w = [];
    const journal = journalById(data, draft.journalId);
    const ids = arr(draft.poemIds);
    if (!journal) return w;
    const others = data.submissions.filter((s) => s.id !== draft.id);

    if (journal.maxPoems && ids.length > journal.maxPoems) {
      w.push(journal.name + ' takes at most ' + journal.maxPoems + ' poem' + (journal.maxPoems === 1 ? '' : 's') + ' per submission, and this one has ' + ids.length + '.');
    }
    const least = minPoemsFor(journal, entry);
    if (least && ids.length && ids.length < least) w.push(journal.name + ' asks for at least ' + least + ' poems, and this one has ' + ids.length + '.');
    const sent = dateOr(draft.sentDate) || today;
    if (sent) {
      const win = currentWindow(journal, sent);
      if (win.closes && sent > win.closes) w.push('The reading period closed on ' + win.closes + '.');
      if (win.opens && sent < win.opens) w.push('The reading period does not open until ' + win.opens + '.');
    }
    const samePending = others.filter((s) => s.journalId === journal.id && s.status === 'pending');
    if (samePending.length) w.push('You already have a pending submission to ' + journal.name + '. Many journals want one at a time.');

    for (const id of ids) {
      const poem = poemById(data, id);
      if (!poem) continue;
      const t = '"' + poem.title + '"';
      const pl = placement(data, id);
      if (pl && !(pl.sub && pl.sub.id === draft.id)) {
        w.push(t + ' is already accepted or published. Most journals want unpublished work.');
        continue;
      }
      if (others.some((s) => s.journalId === journal.id && s.poemIds.includes(id))) {
        w.push(t + ' was already sent to ' + journal.name + ' before.');
      }
      const elsewhere = others.filter((s) => s.id !== draft.id && s.status === 'pending' && activePoemIds(s).includes(id) && s.journalId !== journal.id);
      if (elsewhere.length && journal.simSubs === 'no') {
        w.push(journal.name + ' does not take simultaneous submissions, but ' + t + ' is still out elsewhere.');
      } else if (elsewhere.length && journal.simSubs === 'unknown') {
        w.push(t + ' is out elsewhere, and you have not noted whether ' + journal.name + ' allows simultaneous submissions.');
      }
    }
    const fee = numOrNull(draft.feePaid);
    if (fee) {
      const b = budgetCheck(data, fee, sent || today, { subId: draft.id });
      if (b) w.push(b);
    }
    return w;
  }

  // ---------- deadlines ----------
  // Journal opens/closes plus deadlines for manuscript entries that have not been sent yet.
  function upcomingDeadlines(data, today, windowDays) {
    const win = windowDays == null ? 60 : windowDays;
    const out = [];
    for (const j of data.journals) {
      const rec = isRecurring(j);
      for (const w of windowsFrom(j, today, rec ? 4 : 1)) {
        for (const kind of ['opens', 'closes']) {
          const date = w[kind];
          if (!date) continue;
          const n = daysBetween(today, date);
          if (n >= 0 && n <= win) out.push({ kind, date, daysAway: n, journal: j, name: j.name, recurring: rec });
        }
      }
    }
    for (const e of arr(data.entries)) {
      if (e.status !== 'planned' || !e.deadline) continue;
      const n = daysBetween(today, e.deadline);
      if (n >= 0 && n <= win) out.push({ kind: 'deadline', date: e.deadline, daysAway: n, entry: e, name: e.name });
    }
    const rank = (x) => (x.kind === 'opens' ? 1 : 0);
    out.sort((a, b) => a.date.localeCompare(b.date) || rank(a) - rank(b));
    return out;
  }

  // ---------- reading-period reminders (Windows notifications) ----------
  // For journals with reminders on: a reading period opening or closing within notifyDays.
  // The closing reminder is skipped when you already sent something there during that period.
  // Each has a key that stays the same for that journal, kind and date, so it is shown once.
  const dayLabel = (d) => MONTH_NAMES[Number(d.slice(5, 7)) - 1] + ' ' + Number(d.slice(8, 10));
  function windowAlerts(data, today) {
    const days = normalizeSettings(data.settings).notifyDays;
    const out = [];
    const when = (n) => (n === 0 ? 'today' : n === 1 ? 'tomorrow' : 'in ' + n + ' days');
    for (const j of data.journals) {
      if (!j.notify || j.alwaysOpen) continue;
      for (const w of windowsFrom(j, today, isRecurring(j) ? 4 : 1)) {
        const period = w.opens && w.closes ? 'Reading period ' + dayLabel(w.opens) + ' to ' + dayLabel(w.closes) + '.' : '';
        if (w.opens) {
          const n = daysBetween(today, w.opens);
          if (n >= 0 && n <= days) {
            const warm = encouragement(data, j.id);
            out.push({ key: j.id + ':opens:' + w.opens, journalId: j.id, name: j.name, kind: 'opens', date: w.opens, daysAway: n,
              title: j.name + ' opens ' + when(n), body: (warm && !warm.used ? 'They ' + warmText(warm) + '. ' : '') + (period || 'Opens ' + dayLabel(w.opens) + '.') });
          }
        }
        if (w.closes) {
          const n = daysBetween(today, w.closes);
          const from = w.opens || addDays(w.closes, -366);
          const sent = data.submissions.some((s) => s.journalId === j.id && s.sentDate && s.sentDate >= from && s.sentDate <= w.closes);
          if (n >= 0 && n <= days && !sent) {
            out.push({ key: j.id + ':closes:' + w.closes, journalId: j.id, name: j.name, kind: 'closes', date: w.closes, daysAway: n,
              title: j.name + ' closes ' + when(n), body: 'Last day: ' + dayLabel(w.closes) + '. You have not sent anything there this reading period.' });
          }
        }
      }
    }
    out.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
    const seen = new Set();
    return out.filter((a) => (seen.has(a.key) ? false : seen.add(a.key)));
  }

  function openNow(data, today) {
    return data.journals
      .map((j) => ({ journal: j, win: currentWindow(j, today) }))
      .filter(({ win }) => win.always || ((win.opens || win.closes) && (!win.opens || win.opens <= today) && (!win.closes || win.closes >= today)))
      .map(({ journal, win }) => ({ journal, opens: win.opens, closes: win.closes, daysLeft: win.closes ? daysBetween(today, win.closes) : null }))
      .sort((a, b) => (a.daysLeft === null) - (b.daysLeft === null) || a.daysLeft - b.daysLeft);
  }

  function staleSubmissions(data, today, days) {
    const limit = days == null ? 90 : days;
    return data.submissions
      .filter((s) => s.status === 'pending' && s.sentDate)
      .map((s) => ({ sub: s, journal: journalById(data, s.journalId), waiting: daysBetween(s.sentDate, today) }))
      .filter((x) => x.waiting >= limit)
      .sort((a, b) => b.waiting - a.waiting);
  }

  // ---------- stats ----------
  function median(nums) {
    if (!nums.length) return null;
    const a = nums.slice().sort((x, y) => x - y);
    const m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }
  function stats(data) {
    const c = { sent: data.submissions.length, pending: 0, accepted: 0, rejected: 0, withdrawn: 0 };
    const kinds = { form: 0, personal: 0, invited: 0, unknown: 0 };
    const waits = [];
    let fees = 0;
    for (const s of data.submissions) {
      c[s.status]++;
      if (s.status === 'rejected') kinds[s.replyKind || 'unknown']++;
      if (s.feePaid) fees += s.feePaid;
      if (s.status !== 'pending' && s.sentDate && s.responseDate) {
        const n = daysBetween(s.sentDate, s.responseDate);
        if (n >= 0) waits.push(n);
      }
    }
    for (const e of arr(data.entries)) if (e.feePaid) fees += e.feePaid;
    const decided = c.accepted + c.rejected;
    return Object.assign(c, {
      medianDays: median(waits),
      replyKinds: kinds,
      feesTotal: fees,
      acceptRate: decided ? c.accepted / decided : null,
      poemsTotal: data.poems.length,
      poemsPublished: data.poems.filter((p) => poemState(data, p) === 'published').length,
    });
  }

  // ---------- exports ----------
  function icsEscape(s) {
    return String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  }
  function icsFold(line) {
    const out = [];
    let rest = line;
    while (rest.length > 70) {
      out.push(rest.slice(0, 70));
      rest = ' ' + rest.slice(70);
    }
    out.push(rest);
    return out.join('\r\n');
  }
  function icsStamp(now) {
    return now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  }
  function toICS(data, today, now) {
    now = now || new Date();
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Pen Pal//EN',
      'CALSCALE:GREGORIAN',
      'X-WR-CALNAME:Pen Pal deadlines',
    ];
    const eventLines = (uid, date, summary, desc, alarms) => {
      const d = date.replace(/-/g, '');
      const next = addDays(date, 1).replace(/-/g, '');
      lines.push('BEGIN:VEVENT');
      lines.push('UID:' + uid);
      lines.push('DTSTAMP:' + icsStamp(now));
      lines.push('DTSTART;VALUE=DATE:' + d);
      lines.push('DTEND;VALUE=DATE:' + next);
      lines.push('SUMMARY:' + icsEscape(summary));
      if (desc) lines.push('DESCRIPTION:' + icsEscape(desc));
      for (const [trig, text] of alarms) {
        lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsEscape(text), 'TRIGGER:' + trig, 'END:VALARM');
      }
      lines.push('END:VEVENT');
    };
    const closeAlarms = (name) => [['-P7D', 'One week left: ' + name], ['-P1D', 'Closes tomorrow: ' + name]];
    for (const j of data.journals) {
      const rec = isRecurring(j);
      // A yearly journal exports its next two windows, each with its own year in the ID.
      for (const w of windowsFrom(j, today, rec ? 2 : 1)) {
        for (const kind of ['opens', 'closes']) {
          const date = w[kind];
          if (!date || date < today) continue;
          const desc = [j.url, j.fee ? 'Fee: $' + j.fee : ''].filter(Boolean).join('\n');
          const uid = j.id + '-' + kind + (rec ? '-' + date.slice(0, 4) : '') + '@poetry-tracker';
          eventLines(uid, date, (kind === 'closes' ? 'Closes: ' : 'Opens: ') + j.name, desc,
            kind === 'closes' ? closeAlarms(j.name) : [['PT9H', 'Reading period opens today: ' + j.name]]);
        }
      }
    }
    for (const p of data.poems) {
      const d = normalizeRights(p.rights).exclusiveUntil;
      if (!d || d < today) continue;
      eventLines(p.id + '-reprint@pen-pal', d, 'Free for reprint: ' + p.title, 'Its exclusive period ends today.', [['PT9H', 'Free for reprint: ' + p.title]]);
    }
    for (const e of arr(data.entries)) {
      if (e.status !== 'planned' || !e.deadline || e.deadline < today) continue;
      const m = manuscriptById(data, e.manuscriptId);
      const desc = [m ? 'Manuscript: ' + m.title : '', e.url, e.fee ? 'Fee: $' + e.fee : ''].filter(Boolean).join('\n');
      eventLines(e.id + '-deadline@poetry-tracker', e.deadline, 'Entry deadline: ' + e.name, desc, closeAlarms(e.name));
    }
    lines.push('END:VCALENDAR');
    return lines.map(icsFold).join('\r\n') + '\r\n';
  }

  function csvCell(v) {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // stop spreadsheet formula injection
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCSV(data) {
    const header = ['Date sent', 'Journal', 'Poems', 'Status', 'Kind of reply', 'Accepted poems', 'Response date', 'Days to response', 'Fee paid', 'Notes'];
    const rows = data.submissions
      .slice()
      .sort((a, b) => (b.sentDate || '').localeCompare(a.sentDate || ''))
      .map((s) => {
        const j = journalById(data, s.journalId);
        const title = (id) => (poemById(data, id) || { title: '(deleted poem)' }).title;
        const wait = s.status !== 'pending' && s.sentDate && s.responseDate ? daysBetween(s.sentDate, s.responseDate) : '';
        return [
          s.sentDate,
          j ? j.name : '(deleted journal)',
          s.poemIds.map(title).join('; '),
          s.status,
          replyLabel(s.replyKind),
          acceptedPoemIdsOf(s).map(title).join('; '),
          s.responseDate,
          wait,
          s.feePaid === null ? '' : s.feePaid,
          s.notes,
        ];
      });
    return [header].concat(rows).map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }

  // ---------- insights (response times and acceptance rates) ----------
  const isDecided = (s) => s.status === 'accepted' || s.status === 'rejected';
  function waitDays(s) {
    if (!s.sentDate || !s.responseDate) return null;
    const n = daysBetween(s.sentDate, s.responseDate);
    return n >= 0 ? n : null;
  }
  // One row per journal that has had at least one submission.
  function journalStats(data) {
    const groups = new Map();
    for (const s of data.submissions) {
      if (!groups.has(s.journalId)) groups.set(s.journalId, []);
      groups.get(s.journalId).push(s);
    }
    const rows = [];
    for (const [id, subs] of groups) {
      const j = journalById(data, id);
      const count = (st) => subs.filter((s) => s.status === st).length;
      const accepted = count('accepted'), rejected = count('rejected');
      const waits = subs.filter(isDecided).map(waitDays).filter((n) => n !== null);
      rows.push({
        journal: j, name: j ? j.name : '(deleted journal)', sent: subs.length,
        pending: count('pending'), accepted, rejected, withdrawn: count('withdrawn'),
        decided: accepted + rejected,
        warm: subs.filter((s) => WARM.includes(s.replyKind)).length,
        acceptRate: accepted + rejected ? accepted / (accepted + rejected) : null,
        medianDays: median(waits), waits: waits.length,
      });
    }
    rows.sort((a, b) => b.sent - a.sent || a.name.localeCompare(b.name));
    return rows;
  }
  const BUCKETS = [
    [0, 14, 'Within 2 weeks'], [15, 30, '2 to 4 weeks'], [31, 60, '1 to 2 months'],
    [61, 90, '2 to 3 months'], [91, 180, '3 to 6 months'], [181, Infinity, 'Over 6 months'],
  ];
  // How long accepted and rejected submissions took to get an answer.
  function responseBuckets(data) {
    const waits = data.submissions.filter(isDecided).map(waitDays).filter((n) => n !== null);
    return BUCKETS.map(([from, to, label]) => ({ label, from, to, count: waits.filter((n) => n >= from && n <= to).length }));
  }
  function spend(data) {
    const subs = data.submissions.reduce((t, s) => t + (s.feePaid || 0), 0);
    const ents = arr(data.entries).reduce((t, e) => t + (e.feePaid || 0), 0);
    return { submissions: subs, entries: ents, total: subs + ents };
  }

  // ---------- undo and redo ----------
  // The page keeps a snapshot (JSON text, without the save bookkeeping) before each change.
  // Undo changes your data, never which save the file is on.
  const SAVE_META = ['rev', 'saveId', 'savedOn', 'savedAt', 'lineage'];
  const snapshot = (data) => JSON.stringify(Object.assign({}, data, { rev: 0, saveId: '', savedOn: '', savedAt: '', lineage: [] }));
  function restoreSnapshot(json, current) {
    const d = normalize(JSON.parse(json));
    if (typeof current === 'number') d.rev = current;
    else for (const k of SAVE_META) d[k] = current[k];
    return d;
  }
  // A backup file becomes your data, saved on top of the file as it is now. The backup's own save number
  // and id belong to an old save, and keeping them would make the server refuse it.
  function restoreBackup(obj, current) {
    const d = normalize(obj);
    for (const k of SAVE_META) d[k] = current[k];
    return d;
  }
  function createHistory(limit) {
    return { limit: limit || 50, past: [], future: [] };
  }
  function historyRecord(h, beforeJSON, label) {
    h.past.push({ json: beforeJSON, label: label || '' });
    if (h.past.length > h.limit) h.past.shift();
    h.future.length = 0;
  }
  // Both return the entry to restore (or null), and keep the opposite stack ready.
  function historyUndo(h, currentJSON) {
    const e = h.past.pop();
    if (!e) return null;
    h.future.push({ json: currentJSON, label: e.label });
    return e;
  }
  function historyRedo(h, currentJSON) {
    const e = h.future.pop();
    if (!e) return null;
    h.past.push({ json: currentJSON, label: e.label });
    return e;
  }

  // ---------- backup reminder ----------
  // server: { folderSet, lastCopyOk, lastError } from the tracker's own server (optional).
  function backupReminder(data, today, server) {
    server = server || {};
    const st = normalizeSettings(data.settings);
    const worthSaving = data.submissions.length || data.poems.length >= 3 || arr(data.manuscripts).length;
    if (!worthSaving) return null;
    if (st.backupSnoozedUntil && today < st.backupSnoozedUntil) return null;
    if (server.folderSet && server.lastCopyOk === false) return { kind: 'copy-failing', days: null, error: server.lastError || '' };
    if (server.folderSet && server.lastCopyOk) return null; // the automatic second copy is working
    if (!st.lastBackupDownload) return { kind: 'never', days: null };
    const days = daysBetween(st.lastBackupDownload, today);
    return days >= 30 ? { kind: 'stale', days } : null;
  }
  function markBackupDownloaded(data, today) {
    data.settings = normalizeSettings(Object.assign({}, data.settings, { lastBackupDownload: today }));
  }
  function snoozeBackupReminder(data, today, days) {
    data.settings = normalizeSettings(Object.assign({}, data.settings, { backupSnoozedUntil: addDays(today, days || 90) }));
  }

  // ---------- fee budget ----------
  const FULL_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function monthName(ym) { return FULL_MONTHS[Number(ym.slice(5, 7)) - 1] + ' ' + ym.slice(0, 4); }
  function addMonths(ym, n) {
    const t = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n;
    return Math.floor(t / 12) + '-' + String((t % 12) + 1).padStart(2, '0');
  }
  // The budget in force for a month: the latest change made in or before it. Null for none.
  function budgetFor(settings, ym) {
    const mb = normalizeSettings(settings).monthlyBudget;
    let v = null;
    for (const k of Object.keys(mb).sort()) {
      if (k > ym) break;
      v = mb[k];
    }
    return v;
  }
  // Every fee in a period ('YYYY' or 'YYYY-MM'): paid submission and entry fees, plus planned entries (not sent yet) on their deadline.
  function feeItems(data, period, skip) {
    skip = skip || {};
    const p = String(period);
    const inP = (date) => !!date && date.slice(0, p.length) === p;
    const items = [];
    for (const s of data.submissions) {
      if (s.id === skip.subId || !s.feePaid || !inP(s.sentDate)) continue;
      const j = journalById(data, s.journalId);
      items.push({ date: s.sentDate, name: j ? j.name : '(deleted journal)', what: s.poemIds.length + ' poem' + (s.poemIds.length === 1 ? '' : 's'), amount: s.feePaid, planned: false, kind: 'submission', id: s.id });
    }
    for (const e of arr(data.entries)) {
      if (e.id === skip.entryId) continue;
      const m = manuscriptById(data, e.manuscriptId);
      const what = 'Manuscript' + (m ? ': ' + m.title : '');
      if (e.status === 'planned') {
        if (e.fee && inP(e.deadline)) items.push({ date: e.deadline, name: e.name, what: 'Planned entry', amount: e.fee, planned: true, kind: 'entry', id: e.id });
      } else if (e.feePaid && inP(e.sentDate)) {
        items.push({ date: e.sentDate, name: e.name, what, amount: e.feePaid, planned: false, kind: 'entry', id: e.id });
      }
    }
    items.sort((a, b) => b.date.localeCompare(a.date));
    return items;
  }
  const round2 = (n) => Math.round(n * 100) / 100;
  // One month against that month's budget.
  function budgetSummary(data, ym, skip) {
    const st = normalizeSettings(data.settings);
    const items = feeItems(data, ym, skip);
    let spent = 0, planned = 0;
    for (const i of items) { if (i.planned) planned += i.amount; else spent += i.amount; }
    const budget = budgetFor(st, ym);
    const counted = round2(spent + (st.countPlanned ? planned : 0));
    return {
      month: ym, budget, spent: round2(spent), planned: round2(planned), counted,
      left: budget === null ? null : round2(budget - counted),
      warnAt: budget === null ? null : round2((budget * st.budgetWarnPct) / 100),
      warnPct: st.budgetWarnPct, countPlanned: st.countPlanned, items,
    };
  }
  // The twelve months of a year, each with its own budget, for the chart.
  function budgetYear(data, year) {
    const st = normalizeSettings(data.settings);
    const months = Array.from({ length: 12 }, (_, i) => {
      const ym = year + '-' + String(i + 1).padStart(2, '0');
      return { month: ym, spent: 0, planned: 0, budget: budgetFor(st, ym) };
    });
    for (const i of feeItems(data, year)) {
      const m = months[Number(i.date.slice(5, 7)) - 1];
      if (i.planned) m.planned += i.amount; else m.spent += i.amount;
    }
    let spent = 0, planned = 0;
    for (const m of months) { m.spent = round2(m.spent); m.planned = round2(m.planned); spent += m.spent; planned += m.planned; }
    return { year: Number(year), months, spent: round2(spent), planned: round2(planned) };
  }
  // A plain-language note when a new fee goes over (or near) its month's budget. Null when fine or no budget.
  function budgetCheck(data, amount, date, skip) {
    const fee = numOrNull(amount);
    if (!fee || !isDate(date)) return null;
    const ym = date.slice(0, 7);
    const sum = budgetSummary(data, ym, skip);
    if (sum.budget === null) return null;
    const after = round2(sum.counted + fee);
    const $ = (n) => '$' + (Number.isInteger(n) ? n : n.toFixed(2));
    if (after > sum.budget) return 'This fee would take you to ' + $(after) + ', over your ' + $(sum.budget) + ' fee budget for ' + monthName(ym) + '.';
    if (after >= sum.warnAt) return 'This fee would bring you to ' + $(after) + ' of your ' + $(sum.budget) + ' fee budget for ' + monthName(ym) + '.';
    return null;
  }
  // Set (or, with '', remove) the monthly budget from this month on. Later changes you already made stay.
  function setBudget(data, ym, amount) {
    const st = normalizeSettings(data.settings);
    const n = numOrNull(amount);
    const mb = Object.assign({}, st.monthlyBudget);
    mb[ym] = n;
    data.settings = normalizeSettings(Object.assign({}, data.settings, { monthlyBudget: mb }));
  }

  // ---------- follow-up (query) reminders ----------
  // How long a journal usually takes: your own history first (2+ answers), then what it says, then 90 days.
  function expectedReply(data, journal) {
    if (journal) {
      const row = journalStats(data).find((r) => r.journal && r.journal.id === journal.id);
      if (row && row.waits >= 2 && row.medianDays) return { days: Math.round(row.medianDays), basis: 'history' };
      if (journal.replyDays) return { days: journal.replyDays, basis: 'journal' };
    }
    return { days: normalizeSettings(data.settings).followUpDays, basis: 'default' };
  }
  function queryReminders(data, today) {
    const out = [];
    for (const s of data.submissions) {
      if (s.status !== 'pending' || !s.sentDate) continue;
      if (s.snoozedUntil && today < s.snoozedUntil) continue;
      const journal = journalById(data, s.journalId);
      const exp = expectedReply(data, journal);
      const due = s.queriedDate ? addDays(s.queriedDate, 60) : addDays(s.sentDate, exp.days);
      if (today < due) continue;
      out.push({ sub: s, journal, waiting: daysBetween(s.sentDate, today), expected: exp.days, basis: exp.basis, queried: s.queriedDate });
    }
    return out.sort((a, b) => b.waiting - a.waiting);
  }
  function markQueried(data, subId, today) {
    const s = data.submissions.find((x) => x.id === subId);
    if (s) { s.queriedDate = today; s.snoozedUntil = ''; }
  }
  function snoozeQuery(data, subId, today, days) {
    const s = data.submissions.find((x) => x.id === subId);
    if (s) s.snoozedUntil = addDays(today, days || 30);
  }

  // ---------- rights and reprints ----------
  function suggestedCredit(data, poem) {
    const pl = placement(data, poem.id);
    if (!pl) return '';
    const where = pl.kind === 'submission' ? (pl.journal ? pl.journal.name : '') : poem.publishedWhere;
    if (!where) return '';
    const r = normalizeRights(poem.rights);
    const when = r.issue || (r.pubDate ? r.pubDate.slice(0, 4) : pl.kind === 'submission' ? (pl.sub.responseDate || '').slice(0, 4) : poem.publishedDate);
    return '"' + poem.title + '" first appeared in ' + where + (when ? ', ' + when : '') + '.';
  }
  // Poems whose exclusive period ends soon (or just ended), so they can go out as reprints.
  function rightsReminders(data, today, windowDays) {
    const win = windowDays == null ? 30 : windowDays;
    const out = [];
    for (const p of data.poems) {
      const d = normalizeRights(p.rights).exclusiveUntil;
      if (!d) continue;
      const n = daysBetween(today, d);
      if (n <= win && n >= -7) {
        const pl = placement(data, p.id);
        out.push({ poem: p, date: d, daysAway: n, placedAt: pl ? (pl.kind === 'submission' ? (pl.journal ? pl.journal.name : '') : p.publishedWhere) : '' });
      }
    }
    return out.sort((a, b) => a.date.localeCompare(b.date));
  }

  // ---------- the journal directory that ships with the app (and updates itself) ----------
  // What a journal says it is especially for, or how it describes its taste. Only tagged when the
  // journal says so itself.
  const FOCUS = [
    ['black', 'Black writers'], ['bipoc', 'Writers of color'], ['latinx', 'Latinx writers'], ['asian', 'Asian American writers'],
    ['indigenous', 'Indigenous writers'], ['lgbtq', 'LGBTQ+ writers'], ['women', 'Women writers'], ['emerging', 'Emerging writers'],
    ['south', 'The South'], ['florida', 'Florida'], ['narrative', 'Narrative'], ['experimental', 'Experimental'],
    ['formal', 'Formal verse'], ['translation', 'Translation'], ['nature', 'Nature'], ['speculative', 'Speculative'],
    ['faith', 'Faith'], ['grief', 'Grief and loss'], ['health', 'Illness and recovery'],
  ];
  // The ones about what the poem is, not who wrote it.
  const SUBJECTS = ['narrative', 'experimental', 'formal', 'translation', 'nature', 'speculative', 'faith', 'grief', 'health'];
  const FOCUS_KEYS = FOCUS.map((f) => f[0]);
  const focusLabel = (k) => (FOCUS.find((f) => f[0] === k) || [k, k])[1];
  const FORMATS = ['print', 'online'];
  function normalizeDirEntry(e, checked) {
    e = e || {};
    // A window is [opens, closes] when the journal keeps the same dates every year, or [opens, closes, year]
    // when it only announced them for that year (the year it opens). ['', closes, year] is a deadline alone.
    const all = arr(e.windows).map((w) => ({ opens: MMDD(w && w[0]), closes: MMDD(w && w[1]), year: w && Number.isInteger(w[2]) && w[2] > 2000 && w[2] < 2100 ? w[2] : 0 })).filter((w) => w.closes && (w.opens || w.year));
    const windows = all.filter((w) => !w.year).map((w) => ({ opens: w.opens, closes: w.closes }));
    const dated = all.filter((w) => w.year).map((w) => ({ opens: w.opens ? w.year + '-' + w.opens : '', closes: (w.closes < w.opens ? w.year + 1 : w.year) + '-' + w.closes }))
      .filter((w) => (!w.opens || isDate(w.opens)) && isDate(w.closes)).sort((a, b) => a.closes.localeCompare(b.closes));
    const tags = arr(e.tags).map((t) => str(t, 60)).filter(Boolean);
    // Older entries said print / online in their tags.
    const format = (Array.isArray(e.format) ? e.format : tags.map((t) => t.toLowerCase())).filter((f) => FORMATS.includes(f));
    const pay = numOrNull(e.payPerPoem);
    return {
      id: str(e.id, 80), name: str(e.name, 300).trim(), url: cleanUrl(e.url),
      windows, dated, yearRound: e.yearRound === true, windowsUnknown: !windows.length && !dated.length && e.yearRound !== true,
      fee: numOrNull(e.fee), feeNote: str(e.feeNote, 200), maxPoems: intOrNull(e.maxPoems), minPoems: small(e.minPoems),
      simSubs: YN.includes(e.simSubs) ? e.simSubs : 'unknown', pays: YN.includes(e.pays) ? e.pays : 'unknown',
      paysNote: str(e.paysNote, 200), payPerPoem: pay !== null && pay > 0 ? pay : null,
      reprints: YN.includes(e.reprints) ? e.reprints : 'unknown',
      replyDays: intOrNull(e.replyDays),
      format: FORMATS.filter((f) => format.includes(f)),
      focus: FOCUS_KEYS.filter((k) => arr(e.focus).includes(k)),
      only: FOCUS_KEYS.filter((k) => arr(e.only).includes(k)), // takes work from these writers only
      theme: str(e.theme, 120).trim(), // the one kind of poem they want, when there is one
      rules: normalizeRules(e.rules),
      tags: tags.filter((t) => !FORMATS.includes(t.toLowerCase())),
      note: str(e.note, 1000),
      checked: dateOr(e.checked) || dateOr(checked),
    };
  }
  function loadDirectory(raw) {
    raw = raw && typeof raw === 'object' ? raw : {};
    const checked = dateOr(raw.checked);
    const seen = new Set();
    const journals = arr(raw.journals).map((e) => normalizeDirEntry(e, checked)).filter((e) => e.id && e.name && !seen.has(e.id) && seen.add(e.id));
    return { rev: Number.isInteger(raw.rev) && raw.rev > 0 ? raw.rev : 0, checked, about: str(raw.about, 1000), journals };
  }
  // The newer of two directories (the one inside the app, and one downloaded later). Bad downloads lose.
  function pickDirectory(bundled, downloaded) {
    const a = loadDirectory(bundled), b = loadDirectory(downloaded);
    if (!b.journals.length) return { dir: a, source: 'app' };
    const newer = b.rev > a.rev || (b.rev === a.rev && b.checked > a.checked);
    return newer ? { dir: b, source: 'update' } : { dir: a, source: 'app' };
  }
  // Turn a directory entry into one of your journals. Windows become yearly; the first is the main one.
  function dirToJournal(e, today, checked) {
    const y = Number(today.slice(0, 4)) - 1;
    let opens = '', closes = '', repeat = 'none', extra = [];
    if (e.windows.length) {
      const w = e.windows[0];
      opens = addYears('2028-' + w.opens, y - 2028);
      closes = addYears('2028-' + w.closes, y - 2028);
      if (closes < opens) closes = addYears(closes, 1);
      repeat = 'yearly';
      extra = e.windows.slice(1);
    } else if (e.dated.length) {
      const w = datedWindow(e, today);
      opens = w.opens; closes = w.closes;
    }
    const notes = [e.note, e.feeNote, e.pays === 'yes' && e.paysNote ? 'Pays ' + e.paysNote : e.paysNote].filter(Boolean).join('\n');
    return normalizeJournal({
      id: uid(), name: e.name, url: e.url, opens, closes, repeat, extraWindows: extra, alwaysOpen: e.yearRound,
      fee: e.fee, maxPoems: e.maxPoems, simSubs: e.simSubs, pays: e.pays, reprints: e.reprints, replyDays: e.replyDays,
      notes, dirId: e.id, checked: e.checked || checked,
    });
  }
  // Of the dates a journal announced for one year: the first that has not closed, else the last one.
  const datedWindow = (e, today) => e.dated.find((w) => w.closes >= today) || e.dated[e.dated.length - 1];
  const longDay = (d) => MONTH_NAMES[Number(d.slice(5, 7)) - 1] + ' ' + Number(d.slice(8, 10)) + ', ' + d.slice(0, 4);
  const datedText = (w) => (!w.opens ? 'Until ' + longDay(w.closes) : longDay(w.opens) + ' to ' + (w.closes ? longDay(w.closes) : 'no end date'));
  // The reading period in words, saying which dates are only known for one year.
  function periodText(e, today) {
    if (e.yearRound) return 'Open all year';
    if (e.windows.length) return windowsText(e.windows) + ', every year';
    if (!e.dated.length) return 'Changes; check their site';
    const w = datedWindow(e, today);
    return w.closes < today ? 'Last read ' + datedText(w).replace('Until', 'until') + '. New dates not announced when checked' : datedText(w);
  }
  const findMine = (data, e) => data.journals.find((j) => j.dirId === e.id) || data.journals.find((j) => j.name.trim().toLowerCase() === e.name.toLowerCase()) || null;
  // Where a reading period stands today, from a window { opens, closes } in real dates.
  function stateFromWindow(w, today, within) {
    if (w.always) return { kind: 'always', opens: '', closes: '', daysLeft: null, daysUntil: null };
    if (!w.opens && w.closes) w = { opens: addDays(w.closes < today ? w.closes : today, -1), closes: w.closes }; // only a deadline is known
    if (!w.opens || !w.closes) return { kind: 'unknown', opens: '', closes: '', daysLeft: null, daysUntil: null };
    if (w.opens <= today && today <= w.closes) return { kind: 'open', opens: w.opens, closes: w.closes, daysLeft: daysBetween(today, w.closes), daysUntil: 0 };
    if (w.closes < today) return { kind: 'closed', opens: w.opens, closes: w.closes, daysLeft: null, daysUntil: null };
    const until = daysBetween(today, w.opens);
    return { kind: until <= (within == null ? 30 : within) ? 'soon' : 'closed', opens: w.opens, closes: w.closes, daysLeft: null, daysUntil: until };
  }
  // Where a directory journal stands today: open, opening soon, closed, open all year, or not known.
  function dirState(e, today, within) {
    if (e.yearRound) return stateFromWindow({ always: true }, today);
    if (!e.windows.length) {
      const w = e.dated.length ? datedWindow(e, today) : {};
      // Last year's dates say nothing certain about this year.
      return w.closes && w.closes >= today ? stateFromWindow(w, today, within) : Object.assign(stateFromWindow({}, today), { last: w.closes ? datedText(w) : '' });
    }
    return stateFromWindow(currentWindow(dirToJournal(e, today, ''), today), today, within);
  }
  // The same for one of your own journals.
  const journalState = (j, today, within) => stateFromWindow(currentWindow(j, today), today, within);

  // Search options. Old saved options (openSoon, free, sim, pays, reprints, notSent) still work.
  const FIND_WHEN = ['any', 'open', 'soon', 'closing'];
  const FIND_SORTS = ['smart', 'closing', 'reply', 'pay', 'fee', 'name'];
  function normalizeFindOpts(o) {
    o = o && typeof o === 'object' ? o : {};
    const n = (v, lo, hi) => { const x = numOrNull(v); return x !== null && x >= lo && x <= hi ? x : null; };
    const when = FIND_WHEN.includes(o.when) ? o.when : o.openSoon ? 'soon' : 'any';
    return {
      q: str(o.q, 200),
      when,
      within: n(o.within, 1, 365) === null ? 30 : Math.round(n(o.within, 1, 365)),
      maxFee: o.free ? 0 : n(o.maxFee, 0, 1000),
      sim: o.sim === true, pays: o.pays === true, reprints: o.reprints === true, notSent: o.notSent === true,
      payMin: n(o.payMin, 0, 100000),
      maxReply: n(o.maxReply, 1, 2000),
      format: FORMATS.includes(o.format) ? o.format : '',
      focus: FOCUS_KEYS.filter((k) => arr(o.focus).includes(k)),
      sort: FIND_SORTS.includes(o.sort) ? o.sort : 'smart',
    };
  }
  // How many filters are on, for a "Filters (3)" label. The search words and sort do not count.
  function findFilterCount(o) {
    o = normalizeFindOpts(o);
    return (o.when !== 'any') + (o.maxFee !== null) + o.sim + o.pays + o.reprints + o.notSent + (o.payMin !== null && o.payMin > 0) +
      (o.maxReply !== null) + !!o.format + o.focus.length;
  }
  function matchesFind(e, state, sent, o) {
    if (o.when === 'open' && !['open', 'always'].includes(state.kind)) return false;
    if (o.when === 'soon' && !['open', 'always', 'soon'].includes(state.kind)) return false;
    if (o.when === 'closing' && !(state.kind === 'open' && state.daysLeft <= o.within)) return false;
    if (o.maxFee !== null && (e.fee === null || e.fee > o.maxFee)) return false;
    if (o.sim && e.simSubs !== 'yes') return false;
    if (o.pays && e.pays !== 'yes') return false;
    if (o.payMin && !(e.pays === 'yes' && e.payPerPoem !== null && e.payPerPoem >= o.payMin)) return false;
    if (o.reprints && e.reprints !== 'yes') return false;
    if (o.maxReply !== null && !(e.replyDays && e.replyDays <= o.maxReply)) return false;
    if (o.format && !e.format.includes(o.format)) return false;
    if (o.focus.some((k) => !e.focus.includes(k))) return false;
    if (o.notSent && sent) return false;
    return true;
  }
  const RANK = { open: 0, soon: 1, always: 2, closed: 3, unknown: 4 };
  const byName = (a, b) => a.entry.name.localeCompare(b.entry.name);
  const SORTERS = {
    smart: (a, b) => RANK[a.state.kind] - RANK[b.state.kind] || (a.state.daysLeft ?? a.state.daysUntil ?? 0) - (b.state.daysLeft ?? b.state.daysUntil ?? 0) || byName(a, b),
    // Open ones by closing date first, then the ones opening soonest. All-year journals after those.
    closing: (a, b) => {
      const k = (r) => (r.state.kind === 'open' ? r.state.daysLeft : r.state.kind === 'soon' || r.state.kind === 'closed' ? 1000 + r.state.daysUntil : r.state.kind === 'always' ? 5000 : 9000);
      return k(a) - k(b) || byName(a, b);
    },
    reply: (a, b) => (a.entry.replyDays || 1e6) - (b.entry.replyDays || 1e6) || byName(a, b),
    pay: (a, b) => (b.entry.payPerPoem || (b.entry.pays === 'yes' ? 0.5 : 0)) - (a.entry.payPerPoem || (a.entry.pays === 'yes' ? 0.5 : 0)) || byName(a, b),
    fee: (a, b) => (a.entry.fee ?? 1e6) - (b.entry.fee ?? 1e6) || byName(a, b),
    name: byName,
  };
  // Could this poem go to this directory journal? No if it is placed, the journal already saw it, or
  // the journal takes no simultaneous submissions while the poem is out.
  function fitsPoem(data, e, mine, poemId) {
    if (!poemById(data, poemId) || placement(data, poemId)) return false;
    if (mine && data.submissions.some((s) => s.journalId === mine.id && s.poemIds.includes(poemId))) return false;
    return !(e.simSubs === 'no' && pendingSubsFor(data, poemId).length);
  }
  // opts.poemId (not saved with a search): only journals that could take that poem.
  function searchDirectory(dir, data, opts, today) {
    const o = normalizeFindOpts(opts);
    const poemId = opts && typeof opts.poemId === 'string' ? opts.poemId : '';
    const words = o.q.toLowerCase().split(/\s+/).filter(Boolean);
    return dir.journals
      .map((e) => {
        const mine = findMine(data, e);
        const sent = mine ? data.submissions.filter((s) => s.journalId === mine.id).length : 0;
        return { entry: e, state: dirState(e, today, o.within), mine, sent };
      })
      .filter(({ entry: e, state, sent }) => {
        const hay = (e.name + ' ' + e.theme + ' ' + e.note + ' ' + e.tags.join(' ') + ' ' + e.paysNote + ' ' + e.focus.map(focusLabel).join(' ')).toLowerCase();
        if (words.some((w) => !hay.includes(w))) return false;
        if (poemId && !fitsPoem(data, e, findMine(data, e), poemId)) return false;
        return matchesFind(e, state, sent, o);
      })
      .sort(SORTERS[o.sort]);
  }
  // Saved searches live in settings, so they follow your data to every computer and the iPhone.
  function saveFind(data, name, opts) {
    const nm = str(name, 60).trim();
    if (!nm) return null;
    const o = normalizeFindOpts(opts);
    const list = data.settings.savedFinds;
    const same = list.find((f) => f.name.toLowerCase() === nm.toLowerCase());
    if (same) { same.opts = o; return same; }
    const f = { id: uid(), name: nm, opts: o };
    list.push(f);
    if (list.length > 20) list.shift();
    return f;
  }
  function removeFind(data, id) {
    data.settings.savedFinds = data.settings.savedFinds.filter((f) => f.id !== id);
  }
  function normalizeSavedFinds(list) {
    return arr(list).filter((f) => f && typeof f.name === 'string' && f.name.trim())
      .map((f) => ({ id: str(f.id, 80) || uid(), name: str(f.name, 60).trim(), opts: normalizeFindOpts(f.opts) })).slice(-20);
  }

  // ---------- poem groups ----------
  const groupById = (data, id) => arr(data.groups).find((g) => g.id === id) || null;
  // Returns { id, error }. A new group has no id yet.
  function saveGroup(data, fields) {
    const g = normalizeGroup(fields);
    g.poemIds = g.poemIds.filter((id) => poemById(data, id));
    if (!g.name) return { id: '', error: 'Give the group a name.' };
    if (g.poemIds.length < 2) return { id: '', error: 'Pick at least two poems.' };
    if (data.groups.some((x) => x.id !== g.id && x.name.toLowerCase() === g.name.toLowerCase())) return { id: '', error: 'You already have a group called "' + g.name + '".' };
    const at = data.groups.findIndex((x) => x.id === g.id);
    if (at >= 0) data.groups[at] = Object.assign(data.groups[at], g);
    else data.groups.push(g);
    return { id: g.id, error: '' };
  }
  function removeGroup(data, id) { data.groups = data.groups.filter((g) => g.id !== id); }
  // Where a group is: every submission holding any of it, which poems, and what came back.
  function groupReport(data, id, today) {
    const g = groupById(data, id);
    if (!g) return null;
    const poems = g.poemIds.map((x) => poemById(data, x)).filter(Boolean);
    const free = poems.filter((p) => !placement(data, p.id));
    const rows = data.submissions.map((sub) => {
      const ids = g.poemIds.filter((x) => sub.poemIds.includes(x));
      const waiting = sub.status === 'pending' ? ids.filter((x) => activePoemIds(sub).includes(x)) : [];
      return { sub, journal: journalById(data, sub.journalId), ids, whole: ids.length === poems.length, waiting, taken: ids.filter((x) => acceptedPoemIdsOf(sub).includes(x)),
        days: sub.sentDate ? daysBetween(sub.sentDate, sub.status === 'pending' ? today : sub.responseDate || today) : null };
    }).filter((r) => r.ids.length).sort((a, b) => (b.sub.sentDate || '').localeCompare(a.sub.sentDate || ''));
    return { group: g, poems, free, out: rows.filter((r) => r.waiting.length), past: rows.filter((r) => !r.waiting.length),
      pages: poems.reduce((t, p) => t + (p.pages || 0), 0), unsized: poems.filter((p) => !p.pages).length };
  }

  // ---------- poems kept in Obsidian ----------
  // Pen Pal remembers which note a poem is in and how many lines it has. The text is read to count them and
  // then dropped; it is never saved here. The vault's name and the notes' places are the same on every
  // device, so they are saved with your data. Where the vault is on this PC is not (that is in settings.json).
  function normalizeVault(v) {
    v = v && typeof v === 'object' ? v : {};
    return { vault: str(v.vault, 200).trim(), folder: str(v.folder, 500).replace(/\\/g, '/').split('/').filter((x) => x && x !== '..' && x !== '.').join('/') };
  }
  function saveVault(data, fields) {
    data.settings = normalizeSettings(Object.assign({}, data.settings, { obsidian: normalizeVault(Object.assign({}, data.settings.obsidian, fields)) }));
  }
  const noteTitle = (path) => String(path || '').split('/').pop().replace(/\.md$/i, '');
  // The link that opens a note in Obsidian. '' until the vault's name is known.
  function noteLink(data, poem) {
    const v = normalizeVault(data.settings.obsidian).vault;
    return v && poem && poem.obsidian ? 'obsidian://open?vault=' + encodeURIComponent(v) + '&file=' + encodeURIComponent(poem.obsidian.replace(/\.md$/i, '')) : '';
  }
  // Titles match whatever the quotes, accents, capitals and punctuation. Windows cannot have ? or : in a file name.
  const titleKey = (t) => String(t || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

  // How many lines a poem has, from the text of its note. Counts what a reader would call the poem's lines:
  // not blank lines, the title, tags, links, comments, or anything under a heading like Notes or Drafts.
  const ASIDE = '(?:notes?|drafts?|old drafts?|earlier drafts?|versions?|ideas?|revisions?|feedback|comments?|submissions?|submitted(?: to)?|sent to|status|sources?|tags?|links?|to ?do|metadata|publication|published(?: in)?)';
  const ASIDE_HEADING = new RegExp('^' + ASIDE + '\\b', 'i');
  const ASIDE_LABEL = new RegExp('^' + ASIDE + '\\s*:', 'i');
  // Walks a note and hands back only the poem: { kind: 'line' | 'gap' | 'head' | 'rule', text }.
  // Lines keep the spaces they start with; those are part of the poem.
  function poemParts(text, title) {
    const body = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
      .replace(/^\s*---\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\n|$)/, '') // properties
      .replace(/^[ \t]*(?:%%[\s\S]*?%%|<!--[\s\S]*?-->)[ \t]*\n/gm, '') // a comment on lines of its own leaves no gap
      .replace(/%%[\s\S]*?%%/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<br\s*\/?>\n?/gi, '\n');
    const plain = (t) => t.replace(/^[*_~=`]+|[*_~=`]+$/g, '').trim();
    const key = titleKey(title);
    const out = [];
    let lines = 0, callout = false;
    for (const raw of body.split('\n')) {
      let t = raw.trim();
      if (/^>\s*\[![\w-]+\]/.test(t)) { callout = true; continue; } // a callout box is a note about the poem
      if (callout) { if (t.startsWith('>')) continue; callout = false; }
      const keep = /^\s*>/.test(raw) ? raw.replace(/^\s*(?:>[ ]?)+/, '') : raw;
      t = t.replace(/^(?:>\s*)+/, '').trim();
      if (!t || /^```/.test(t)) { out.push({ kind: 'gap', text: '' }); continue; }
      if (/^(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/.test(t)) { out.push({ kind: 'rule', text: '* * *' }); continue; }
      const h = t.match(/^#{1,6}\s+(.*)$/);
      if (h) {
        if (lines && ASIDE_HEADING.test(plain(h[1]))) break;
        out.push(titleKey(plain(h[1])) === key || ASIDE_HEADING.test(plain(h[1])) ? { kind: 'gap', text: '' } : { kind: 'head', text: h[1] });
        continue;
      }
      if (/^(?:#[\p{L}\p{N}_/-]+[\s,]*)+$/u.test(t) || /^(?:!?\[\[[^\]]*\]\][\s,.|\u00b7]*)+$/.test(t)) continue; // tags, links
      if (!lines && ((key && titleKey(plain(t)) === key) || /^by\s+\p{Lu}/u.test(plain(t)))) continue; // the title again, or a byline
      if (ASIDE_LABEL.test(plain(t).replace(/[*_]+/g, ''))) { if (lines) break; continue; }
      lines++;
      out.push({ kind: 'line', text: keep.replace(/\s+$/, '').replace(/\\$/, '') });
    }
    return out;
  }
  function countLines(text, title) {
    let lines = 0, stanzas = 0, gap = true;
    for (const x of poemParts(text, title)) {
      if (x.kind !== 'line') { gap = true; continue; }
      lines++;
      if (gap) { stanzas++; gap = false; }
    }
    return { lines, stanzas };
  }

  // Which folder the poems are probably in: the one you used last, or one called Poems or Poetry.
  function guessNoteFolder(folders, saved) {
    const paths = arr(folders).map((f) => f.path);
    return saved ? (paths.includes(saved) ? saved : '') : paths.find((p) => /(^|\/)(my )?(poems?|poetry)$/i.test(p)) || '';
  }
  // Finished poems in one subfolder, poems still being worked on in another: the folder says which a poem is.
  // settings.poemFolders holds what you chose, { "Poetry/In progress": "draft" }; 'none' means the folder says nothing.
  // Folders you have not set are read by name. It sits beside settings.obsidian because 2.9.0 would drop it from inside.
  const FOLDER_STAGES = ['ready', 'draft', 'none'];
  function normalizePoemFolders(v) {
    const out = {};
    if (v && typeof v === 'object' && !Array.isArray(v)) for (const k of Object.keys(v).slice(0, 200)) {
      const f = normalizeVault({ folder: k }).folder;
      if (f && f !== '__proto__' && FOLDER_STAGES.includes(v[k])) out[f] = v[k];
    }
    return out;
  }
  const WORKING_NAME = /\b(in ?progress|in the works|working( on)?|wips?|drafts?|drafting|unfinished|incomplete|not (done|finished|ready)|revis\w*|editing|rough|started|ideas?|seeds?|fragments?)\b/;
  const FINISHED_NAME = /\b(completed?|finished|done|ready|final|finals|polished)\b/;
  function folderStage(data, folder) {
    const set = normalizePoemFolders(data.settings && data.settings.poemFolders);
    for (let up = String(folder || '').split('/').filter(Boolean); up.length; up = up.slice(0, -1)) {
      const at = up.join('/');
      if (set[at]) return set[at] === 'none' ? '' : set[at];
      const name = titleKey(up[up.length - 1]);
      if (WORKING_NAME.test(name)) return 'draft';
      if (FINISHED_NAME.test(name)) return 'ready';
    }
    return '';
  }
  const noteStage = (data, path) => folderStage(data, String(path || '').split('/').slice(0, -1).join('/'));
  // The folders right inside your poems folder, for choosing what each one means.
  function stageFolders(data, folders, folder) {
    if (!folder) return [];
    const at = folder.toLowerCase() + '/';
    return arr(folders).filter((f) => f.path.toLowerCase().startsWith(at) && !f.path.slice(at.length).includes('/'))
      .map((f) => ({ path: f.path, name: f.path.slice(at.length), count: f.count, stage: folderStage(data, f.path) || 'none' }));
  }
  const normalizeSeen = (v) => Array.from(new Set(arr(v).map(vaultPath).filter(Boolean))).slice(-1000);
  // What a poem's note says its status should become, or ''. A poem that is out or published is left alone.
  function stageChange(data, poem, path) {
    const stage = path ? noteStage(data, path) : '', now = poemState(data, poem);
    return stage && (now === 'ready' || now === 'draft') && stage !== now ? stage : '';
  }

  // Which note belongs to which poem, by title. notes: [{ path, title }] from the vault.
  // One match is a link; several are left for you to choose. `loose` are notes in your poems folder with no poem here.
  function matchNotes(data, notes, folder) {
    const all = arr(notes).map((n) => ({ path: vaultPath(n && n.path), title: noteTitle(n && n.path) })).filter((n) => n.path);
    const here = folder ? all.filter((n) => n.path.toLowerCase().startsWith(folder.toLowerCase() + '/')) : all;
    const byKey = new Map(), paths = new Set(all.map((n) => n.path));
    for (const n of here) { const k = titleKey(n.title); if (k) byKey.set(k, (byKey.get(k) || []).concat(n.path)); }
    const used = new Set(data.poems.map((p) => p.obsidian).filter((x) => paths.has(x)));
    const rows = data.poems.map((poem) => {
      const linked = !!poem.obsidian && paths.has(poem.obsidian);
      let found = linked ? [] : (byKey.get(titleKey(poem.title)) || []).filter((x) => !used.has(x));
      const done = found.length > 1 && data.settings ? found.filter((x) => noteStage(data, x) === 'ready') : [];
      if (done.length === 1) found = done; // a finished copy beats the working one
      if (found.length === 1) used.add(found[0]);
      return { poem, linked, missing: !!poem.obsidian && !linked, path: linked ? poem.obsidian : found.length === 1 ? found[0] : '', choices: found.length > 1 ? found : [] };
    }).sort((a, b) => a.poem.title.localeCompare(b.poem.title));
    const titles = new Set(data.poems.map((p) => titleKey(p.title)));
    const loose = here.filter((n) => !used.has(n.path) && !titles.has(titleKey(n.title))).sort((a, b) => a.title.localeCompare(b.title));
    for (const n of loose) n.stage = data.settings ? noteStage(data, n.path) : '';
    return { rows, loose, notes: here };
  }
  // What changed in the vault since you last matched. paths: every note there now.
  // moved: a linked note that is somewhere else now. Its poem follows it, and turns ready or draft only when the note
  // crossed between a finished and a working folder, so a status you set by hand is not fought over.
  // fresh: notes in the poems folder with no poem here. lost: a linked note that cannot be found. Both only until you have seen them.
  function vaultNews(data, paths) {
    const v = normalizeVault(data.settings.obsidian), seen = new Set(data.settings.seenNotes);
    const none = { moved: [], fresh: [], lost: [] };
    if (!arr(paths).length || !data.poems.some((p) => p.obsidian)) return none;
    const m = matchNotes(data, paths.map((path) => ({ path })), v.folder);
    const news = { moved: [], fresh: v.folder ? m.loose.filter((n) => !seen.has(n.path)).map((n) => ({ path: n.path, title: n.title, stage: n.stage })) : [], lost: [] };
    for (const r of m.rows) {
      if (!r.missing) continue;
      if (!r.path) { if (!seen.has(r.poem.obsidian)) news.lost.push({ id: r.poem.id, title: r.poem.title, path: r.poem.obsidian }); continue; }
      const crossed = noteStage(data, r.poem.obsidian) !== noteStage(data, r.path);
      news.moved.push({ id: r.poem.id, title: r.poem.title, path: r.path, status: crossed ? stageChange(data, r.poem, r.path) : '' });
    }
    return news;
  }
  // Follows the moved notes. Returns a sentence to show, or ''.
  function followNotes(data, moved) {
    const by = { ready: [], draft: [], '': [] };
    for (const x of arr(moved)) {
      const p = poemById(data, x.id);
      if (!p) continue;
      p.obsidian = vaultPath(x.path);
      if (x.status) p.status = x.status;
      by[x.status || ''].push(p.title);
    }
    const list = (t) => (t.length > 3 ? t.length + ' poems' : titleList(t));
    return [by.ready.length ? list(by.ready) + ' moved to your finished folder, now ready to send.' : '', by.draft.length ? list(by.draft) + ' moved back to your working folder, now draft.' : '',
      by[''].length && !by.ready.length && !by.draft.length ? 'Found ' + list(by['']) + ' in a new place and kept the link.' : ''].filter(Boolean).join(' ');
  }
  // "Not now" on new or lost notes: do not bring these ones up again.
  function markNotesSeen(data, paths) {
    data.settings.seenNotes = normalizeSeen(arr(data.settings.seenNotes).concat(arr(paths)));
  }
  // links: [{ poemId, path, lines }]; add: [{ path, lines, status }]. A blank path unlinks. Lines are only filled in when counted.
  function applyNotes(data, links, add) {
    let linked = 0, counted = 0, added = 0, moved = 0;
    for (const x of arr(links)) {
      const p = poemById(data, x.poemId);
      if (!p) continue;
      const path = vaultPath(x.path);
      if (p.obsidian !== path) { p.obsidian = path; if (path) linked++; }
      const n = small(x.lines);
      if (path && n && n !== p.lines) { p.lines = n; counted++; }
      const stage = stageChange(data, p, path);
      if (stage) { p.status = stage; moved++; }
    }
    const have = new Set(data.poems.map((p) => titleKey(p.title)));
    for (const x of arr(add)) {
      const path = vaultPath(x.path), title = noteTitle(path);
      if (!path || have.has(titleKey(title))) continue;
      have.add(titleKey(title));
      data.poems.push(normalizePoem({ id: uid(), title, status: noteStage(data, path) || (x.status === 'draft' ? 'draft' : 'ready'), obsidian: path, lines: x.lines }));
      added++;
    }
    return { linked, counted, added, moved };
  }

  // ---------- where can this poem go? ----------
  // Journals (yours and the directory's) that are open now or opening within `within` days and have not
  // seen this poem. Leaves out ones that do not take simultaneous submissions while the poem is out.
  function poemMatches(data, dir, poemId, today, opts) {
    opts = opts || {};
    const within = opts.within == null ? 30 : opts.within;
    const poem = poemById(data, poemId);
    const out = { poem, placed: false, out: 0, items: [], hidden: { seen: 0, noSim: 0, closed: 0, fee: 0, long: 0 } };
    if (!poem) return out;
    if (placement(data, poemId)) { out.placed = true; return out; }
    const pending = pendingSubsFor(data, poemId);
    out.out = pending.length;
    const seenIds = new Set(data.submissions.filter((s) => s.poemIds.includes(poemId)).map((s) => s.journalId));
    const cands = [];
    const usedDir = new Set();
    for (const j of data.journals) {
      if (j.dirId) usedDir.add(j.dirId);
      cands.push({ key: 'j:' + j.id, name: j.name, mine: j, entry: dir ? dir.journals.find((e) => e.id === j.dirId) || null : null, state: journalState(j, today, within),
        fee: j.fee, simSubs: j.simSubs, maxPoems: j.maxPoems, url: j.url });
    }
    for (const e of dir ? dir.journals : []) {
      if (usedDir.has(e.id) || data.journals.some((j) => j.name.trim().toLowerCase() === e.name.toLowerCase())) continue;
      cands.push({ key: 'd:' + e.id, name: e.name, mine: null, entry: e, state: dirState(e, today, within), fee: e.fee, simSubs: e.simSubs, maxPoems: e.maxPoems, url: e.url });
    }
    const left = budgetSummary(data, today.slice(0, 7));
    for (const c of cands) {
      if (c.mine && seenIds.has(c.mine.id)) { out.hidden.seen++; continue; }
      if (!['open', 'always', 'soon'].includes(c.state.kind)) { out.hidden.closed++; continue; }
      if (pending.length && c.simSubs === 'no') { out.hidden.noSim++; continue; }
      if (opts.free && c.fee !== 0) { out.hidden.fee++; continue; }
      const fit = poemFit(poem, rulesFor(c.mine, c.entry), today);
      if (fit.over.length) { out.hidden.long++; continue; }
      const notes = [];
      const warm = c.mine ? encouragement(data, c.mine.id) : null;
      if (warm && !warm.used) notes.push('They ' + warmText(warm) + '.');
      if (fit.inSeason) notes.push('Reading for ' + fit.issues.join(' and ') + ' issues, which suits it.');
      else if (fit.inSeason === false) notes.push('Reading for ' + fit.issues.join(' and ') + ' issues, so it may feel out of season.');
      if (fit.brief) notes.push('They like short poems.');
      const least = minPoemsFor(c.mine, c.entry);
      if (least) notes.push('Send at least ' + least + ' poems.');
      if (pending.length && c.simSubs === 'unknown') notes.push('Out elsewhere; check whether they take simultaneous submissions.');
      if (c.mine && data.submissions.some((s) => s.journalId === c.mine.id && s.status === 'pending')) notes.push('You already have a submission waiting there.');
      if (c.fee && left.budget !== null && round2(left.counted + c.fee) > left.budget) notes.push('The fee would put you over this month\'s budget.');
      if (c.fee === null) notes.push('Fee not confirmed.');
      out.items.push(Object.assign(c, { notes }));
    }
    const k = (c) => (c.state.kind === 'open' ? c.state.daysLeft : c.state.kind === 'always' ? 500 : 1000 + c.state.daysUntil);
    out.items.sort((a, b) => k(a) - k(b) || !!b.mine - !!a.mine || a.name.localeCompare(b.name));
    return out;
  }

  // ---------- newer directory details for a journal you saved ----------
  // Your copy always wins: Pen Pal only offers the changes, and only when the directory checked the
  // journal after you added it (or last took its details).
  const DIR_FIELDS = [
    ['windows', 'Reading period'], ['fee', 'Fee'], ['maxPoems', 'Poems per submission'], ['simSubs', 'Simultaneous'],
    ['pays', 'Pays'], ['reprints', 'Reprints'], ['replyDays', 'Usual reply'], ['url', 'Guidelines link'],
  ];
  function mineFields(j) {
    const win = j.alwaysOpen ? 'Open all year' : isRecurring(j) ? windowsText([{ opens: j.opens.slice(5), closes: j.closes.slice(5) }].concat(j.extraWindows)) : j.closes ? datedText(j) : '';
    return { windows: win, fee: j.fee, maxPoems: j.maxPoems, simSubs: j.simSubs, pays: j.pays, reprints: j.reprints, replyDays: j.replyDays, url: j.url };
  }
  function dirFields(e, today) {
    return { windows: e.yearRound ? 'Open all year' : e.windows.length ? windowsText(e.windows) : e.dated.length ? datedText(datedWindow(e, today || e.checked)) : '', fee: e.fee, maxPoems: e.maxPoems, simSubs: e.simSubs, pays: e.pays, reprints: e.reprints, replyDays: e.replyDays, url: e.url };
  }
  const showField = (k, v) => (v === null || v === '' || v === 'unknown' ? 'Not known' : k === 'fee' ? (v === 0 ? 'Free' : '$' + v) : k === 'replyDays' ? 'About ' + v + ' days' : String(v));
  function dirChanges(journal, entry, today) {
    if (!journal || !entry || !entry.checked || (journal.checked && journal.checked >= entry.checked)) return [];
    const a = mineFields(journal), b = dirFields(entry, today);
    return DIR_FIELDS.filter(([k]) => {
      const nb = b[k];
      if (nb === null || nb === '' || nb === 'unknown') return false; // the directory does not know: keep yours
      return String(a[k]) !== String(nb);
    }).map(([k, label]) => ({ field: k, label, mine: showField(k, a[k]), theirs: showField(k, b[k]) }));
  }
  // Take the directory's details for the changed fields. Your notes, bell and history stay.
  function applyDirChanges(data, journalId, entry, today) {
    const j = journalById(data, journalId);
    if (!j || !entry) return false;
    const changes = dirChanges(j, entry, today);
    const fresh = dirToJournal(entry, today, entry.checked);
    for (const c of changes) {
      if (c.field === 'windows') {
        Object.assign(j, { opens: fresh.opens, closes: fresh.closes, repeat: fresh.repeat, extraWindows: fresh.extraWindows, alwaysOpen: fresh.alwaysOpen });
      } else j[c.field] = fresh[c.field];
    }
    j.checked = entry.checked;
    j.dirId = entry.id;
    return changes.length > 0;
  }
  // "Keep mine": stop offering these changes until the directory checks the journal again.
  function dismissDirChanges(data, journalId, entry) {
    const j = journalById(data, journalId);
    if (j && entry && entry.checked) j.checked = entry.checked;
  }

  const dirIsStale = (dir, today, days) => !dir.checked || daysBetween(dir.checked, today) > (days || 180);
  // Search the big databases on their own sites. Neither documents a search link, so this is a site search.
  function searchLinks(q) {
    const t = String(q || '').trim();
    const ddg = (site) => 'https://duckduckgo.com/?q=' + encodeURIComponent('site:' + site + ' ' + (t || 'poetry'));
    return {
      chillSubs: ddg('chillsubs.com/magazine'),
      pw: ddg('pw.org/literary_magazines'),
      chillSubsBrowse: 'https://www.chillsubs.com/browse/magazines',
      pwOpen: 'https://www.pw.org/open-reading-periods',
    };
  }

  // ---------- how a journal wants a submission laid out and sent ----------
  // Blank or 'unknown' means the guidelines did not say. Your own entries win over the directory's.
  const VIA = [['submittable', 'Submittable'], ['email', 'Email'], ['form', 'Online form'], ['site', 'Their own website'], ['mail', 'Postal mail']];
  const SPACINGS = [['single', 'Single spaced'], ['1.5', '1.5 spacing'], ['double', 'Double spaced']];
  const FILE_RULES = [['one', 'All poems in one file'], ['each', 'One file per poem'], ['separate', 'One submission per poem'], ['body', 'Pasted into the email']];
  const LETTER_PLACES = [['field', 'In the cover letter box'], ['document', 'On page one of the file'], ['email', 'In the email itself'], ['none', 'No cover letter']];
  const FILE_TYPES = ['docx', 'doc', 'pdf', 'rtf', 'txt'];
  const keysOf = (list) => list.map((x) => x[0]);
  const labelIn = (list, k) => (list.find((x) => x[0] === k) || ['', ''])[1];
  function normalizeRules(r) {
    r = r && typeof r === 'object' ? r : {};
    const pick = (list, v) => (keysOf(list).includes(v) ? v : '');
    const count = (v) => { const n = intOrNull(v); return n && n < 10000 ? n : null; };
    return {
      via: pick(VIA, r.via), sendTo: str(r.sendTo, 300).trim(), subject: str(r.subject, 200).trim(),
      font: str(r.font, 80).trim(), size: str(r.size, 20).trim(), spacing: pick(SPACINGS, r.spacing),
      files: pick(FILE_RULES, r.files), types: FILE_TYPES.filter((t) => arr(r.types).includes(t)),
      blind: YN.includes(r.blind) ? r.blind : 'unknown', nameOnPages: YN.includes(r.nameOnPages) ? r.nameOnPages : 'unknown',
      letterIn: pick(LETTER_PLACES, r.letterIn), bioWords: count(r.bioWords),
      maxPages: count(r.maxPages), pagesPerPoem: count(r.pagesPerPoem), maxLines: count(r.maxLines),
      short: YN.includes(r.short) ? r.short : 'unknown', issues: str(r.issues, 200).trim(),
      withdraw: str(r.withdraw, 300).trim(), other: str(r.other, 600).trim(),
    };
  }
  const ruleSet = (v) => !(v === '' || v === null || v === 'unknown' || (Array.isArray(v) && !v.length));
  const hasRules = (r) => Object.values(normalizeRules(r)).some(ruleSet);
  const dirEntryFor = (dir, j) => (dir && j ? dir.journals.find((e) => e.id === j.dirId) || dir.journals.find((e) => e.name.toLowerCase() === j.name.trim().toLowerCase()) || null : null);
  // Your rules for a journal, with the gaps filled from the directory.
  function rulesFor(journal, entry) {
    const mine = normalizeRules(journal && journal.rules), theirs = normalizeRules(entry && entry.rules);
    const out = {};
    for (const k of Object.keys(mine)) out[k] = ruleSet(mine[k]) ? mine[k] : theirs[k];
    return out;
  }

  // Which seasons a submission sent on this date is read for. Rules say it like "Jun: fall, winter; Dec: spring, summer",
  // each part starting with the month that reading period opens.
  function issueSeasons(rules, date) {
    const parts = str(rules && rules.issues, 200).split(';').map((part) => {
      const m = part.match(/^\s*([a-z]{3})[a-z]*\s*:\s*(.+)$/i);
      const month = m ? MONTH_NAMES.findIndex((x) => x.toLowerCase().startsWith(m[1].toLowerCase())) + 1 : 0;
      return { month, seasons: m ? SEASONS.filter((x) => new RegExp('\\b' + (x === 'fall' ? '(fall|autumn)' : x) + '\\b', 'i').test(m[2])) : [] };
    }).filter((x) => x.month && x.seasons.length).sort((a, b) => a.month - b.month);
    if (!parts.length || !dateOr(date)) return [];
    const now = Number(date.slice(5, 7));
    const before = parts.filter((x) => x.month <= now);
    return (before.length ? before[before.length - 1] : parts[parts.length - 1]).seasons; // before the first one, it is last year's
  }
  // How a poem suits a journal: what is over its limits, and what it would and would not like.
  const SHORT_LINES = 24, LONG_LINES = 40;
  function poemFit(poem, rules, date) {
    const r = normalizeRules(rules);
    const over = [];
    if (r.maxLines && poem.lines > r.maxLines) over.push(poem.lines + ' lines, and their limit is ' + r.maxLines);
    if (r.pagesPerPoem && poem.pages > r.pagesPerPoem) over.push(poem.pages + ' pages, and their limit is ' + r.pagesPerPoem);
    if (r.maxPages && poem.pages > r.maxPages) over.push(poem.pages + ' pages, and they take ' + r.maxPages + ' in all');
    const issues = issueSeasons(r, date);
    const inSeason = issues.length && poem.seasons.length ? poem.seasons.some((x) => issues.includes(x)) : null;
    const long = r.short === 'yes' && (poem.lines > LONG_LINES || (!poem.lines && poem.pages > 1));
    const brief = r.short === 'yes' && !!poem.lines && poem.lines <= SHORT_LINES;
    return { over, issues, inSeason, long, brief, score: (inSeason ? 2 : inSeason === false ? -2 : 0) + (brief ? 1 : long ? -1.5 : 0) };
  }

  // The rules in words, one [label, text] pair each, leaving out what is not known.
  function rulesInWords(rules) {
    const r = normalizeRules(rules);
    const pl = (k, w) => k + ' ' + w + (k === 1 ? '' : 's');
    return [
      ['Send by', [labelIn(VIA, r.via), r.sendTo, r.subject ? 'subject ' + r.subject : ''].filter(Boolean).join(', ')],
      ['Files', [labelIn(FILE_RULES, r.files), r.types.map((x) => '.' + x).join(', ')].filter(Boolean).join('; ')],
      ['Type', [r.font, r.size ? r.size + ' pt' : '', labelIn(SPACINGS, r.spacing).toLowerCase()].filter(Boolean).join(', ')],
      ['Length', [r.maxPages ? pl(r.maxPages, 'page') + ' in all' : '', r.pagesPerPoem ? pl(r.pagesPerPoem, 'page') + ' a poem' : '', r.maxLines ? pl(r.maxLines, 'line') + ' a poem' : ''].filter(Boolean).join(', ')],
      ['Likes', r.short === 'yes' ? 'Short poems' : r.short === 'no' ? 'Long poems are welcome' : ''],
      ['Issues', r.issues],
      ['Your name', r.blind === 'yes' ? 'Leave it off; they read blind' : r.nameOnPages === 'yes' ? 'On every page' : ''],
      ['Cover letter', labelIn(LETTER_PLACES, r.letterIn)],
      ['Bio', r.bioWords ? 'Up to ' + r.bioWords + ' words' : ''],
      ['Withdrawing', r.withdraw], ['Also', r.other],
    ].filter((x) => x[1]);
  }
  // Who or what a directory journal is limited to: "For women writers only", "Wants prose poems only".
  const limitsInWords = (e) => [e.only.length ? 'For ' + e.only.map((k) => focusLabel(k).replace(/^(Women|Writers|Emerging)/, (x) => x.toLowerCase())).join(' and ') + ' only' : '', e.theme ? 'Wants ' + e.theme : ''].filter(Boolean);

  // ---------- submission kit: your bio, handles and cover letter ----------
  const DEFAULT_LETTER = 'Dear {editors},\n\n{again}\n\nPlease consider {poems} for publication: {titles}.\n\n{why}\n\n{simultaneous}\n\n{bio}\n\nThank you for your time and for reading my work.\n\n{name}\n{email}\n{handles}';
  // The letters earlier versions came with: 2.8's, then 2.7's. Saved as they were, they count as untouched.
  const OLD_LETTERS = [DEFAULT_LETTER.replace('{again}\n\n', '')];
  OLD_LETTERS.push(OLD_LETTERS[0].replace('{editors}', 'Editors of {journal}').replace('{why}\n\n', ''));
  const LETTER_FIELDS = [['{editors}', 'the editor you saved for that journal, or "Editors of" and its name'], ['{again}', 'a line about their last reply, when they asked to see more'], ['{why}', 'why this journal, when you turn it on for that submission'], ['{journal}', 'the journal\'s name'], ['{poems}', '"my poem" or "my three poems"'], ['{titles}', 'the poem titles'], ['{count}', 'how many poems'],
    ['{simultaneous}', 'a line saying it is a simultaneous submission, when it is'], ['{bio}', 'the longest bio that fits their limit'], ['{name}', 'your name'], ['{email}', 'your email'], ['{handles}', 'your social handles']];
  const wordCount = (t) => (String(t || '').trim().match(/\S+/g) || []).length;
  function normalizeKit(k) {
    k = k && typeof k === 'object' ? k : {};
    return {
      name: str(k.name, 120).trim(), email: str(k.email, 200).trim(), handles: str(k.handles, 400).trim(),
      bioShort: str(k.bioShort, 2000).trim(), bio: str(k.bio, 4000).trim(), bioLong: str(k.bioLong, 6000).trim(),
      letter: OLD_LETTERS.includes(str(k.letter, 8000).trim()) ? '' : str(k.letter, 8000).trim(),
    };
  }
  const kitReady = (settings) => { const k = normalizeKit(settings && settings.kit); return !!(k.name && (k.bio || k.bioShort || k.bioLong)); };
  function saveKit(data, fields) {
    const k = normalizeKit(Object.assign({}, data.settings.kit, fields));
    if (k.letter === DEFAULT_LETTER) k.letter = '';
    data.settings = normalizeSettings(Object.assign({}, data.settings, { kit: k }));
    return data.settings.kit;
  }
  // With a word limit: the longest bio that fits. Without one: the standard bio.
  function pickBio(kit, limit) {
    const k = normalizeKit(kit);
    const all = [['bioShort', 'Short'], ['bio', 'Standard'], ['bioLong', 'Long']].map(([key, label]) => ({ key, label, text: k[key], words: wordCount(k[key]) })).filter((b) => b.text);
    if (!all.length) return { key: '', label: '', text: '', words: 0, fits: true };
    if (!limit) return Object.assign({ fits: true }, all.find((b) => b.key === 'bio') || all[0]);
    const fit = all.filter((b) => b.words <= limit).sort((a, b) => b.words - a.words)[0];
    return fit ? Object.assign({ fits: true }, fit) : Object.assign({ fits: false }, all.sort((a, b) => a.words - b.words)[0]);
  }
  const COUNT_WORDS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
  // American style: a comma goes inside the closing quotation mark, unless the title ends in its own ? or !
  function titleList(titles) {
    const n = titles.length;
    return titles.map((t, i) => '\u201c' + t + (n > 2 && i < n - 1 && !/[?!]$/.test(t) ? ',' : '') + '\u201d' + (n > 2 && i < n - 1 && /[?!]$/.test(t) ? ',' : ''))
      .reduce((a, t, i) => a + (i === 0 ? '' : i === n - 1 ? ' and ' : ' ') + t, '');
  }
  const poemTitles = (data, ids) => arr(ids).map((id) => poemById(data, id)).filter(Boolean).map((p) => p.title);
  // Is any of these poems waiting at another journal?
  const outElsewhere = (data, ids, journalId, skipSubId) => arr(ids).some((id) => pendingSubsFor(data, id).some((s) => s.id !== skipSubId && s.journalId !== journalId));
  // A line for the cover letter about an encouraging reply. Editors like the reminder, and it is true.
  function againLine(warm) {
    if (!warm) return '';
    const sent = warm.sub.sentDate ? ' ' + monthName(warm.sub.sentDate.slice(0, 7)) : ' last';
    return warm.kind === 'invited' ? 'Thank you for inviting me to send more work after my' + sent + ' submission.' : 'Thank you for your kind note about my' + sent + ' submission.';
  }
  // opts: { simultaneous (default: true when a poem is out elsewhere), why, again (default: true when they asked to see more), subId }
  function buildLetter(data, journal, rules, poemIds, opts) {
    opts = opts || {};
    const r = normalizeRules(rules);
    const kit = normalizeKit(data.settings.kit);
    const titles = poemTitles(data, poemIds);
    const n = titles.length;
    const sim = opts.simultaneous === undefined ? outElsewhere(data, poemIds, journal && journal.id, opts.subId) : !!opts.simultaneous;
    const bio = pickBio(kit, r.bioWords);
    const jn = journal ? journal.name : '';
    const why = opts.why && journal ? journal.why || '' : '';
    const warm = journal ? encouragement(data, journal.id) : null;
    const canAgain = !!(warm && !warm.used && warm.sub.id !== opts.subId);
    const useAgain = canAgain && (opts.again === undefined ? warm.kind === 'invited' : !!opts.again);
    const again = useAgain ? againLine(warm) : '';
    const vals = {
      '{again}': again,
      '{editors}': (journal && journal.editor) || 'Editors of ' + (jn || 'your journal'), '{why}': why,
      '{journal}': jn || 'your journal',
      '{poems}': n === 1 ? 'my poem' : n ? 'my ' + (COUNT_WORDS[n] || n) + ' poems' : 'my poems',
      '{count}': n ? COUNT_WORDS[n] || String(n) : '',
      '{titles}': titleList(titles) || '[poem titles]',
      '{simultaneous}': sim ? 'This is a simultaneous submission. I will let you know right away if ' + (n === 1 ? 'the poem is' : 'any of these poems are') + ' accepted elsewhere.' : '',
      '{bio}': bio.text, '{name}': kit.name, '{email}': kit.email, '{handles}': kit.handles,
    };
    let template = kit.letter || DEFAULT_LETTER;
    // A letter of your own from before these blanks: the reason goes in after the titles.
    if (why && !template.includes('{why}')) template = template.includes('{titles}') ? template.replace(/^(.*\{titles\}.*)$/m, '$1\n\n{why}') : template + '\n\n{why}';
    if (again && !template.includes('{again}')) template = /\n\s*\n/.test(template) ? template.replace(/\n\s*\n/, '\n\n{again}\n\n') : '{again}\n\n' + template; // after the greeting
    const body = template.split('\n').map((line) => {
      const used = LETTER_FIELDS.map((f) => f[0]).filter((f) => line.includes(f));
      let text = line.replace(/\{[a-z]+\}/g, (f) => (f in vals ? vals[f] : f));
      // "First," "Second." reads better with the period inside the quotation mark.
      if (line.includes('{titles}')) text = text.replace(/([^?!])\u201d\./g, '$1.\u201d').replace(/([?!]\u201d)\./g, '$1');
      // A line that held only blanks disappears instead of leaving a gap.
      return used.length && !used.some((f) => vals[f]) && !text.replace(/[^A-Za-z0-9]/g, '') ? null : text;
    }).filter((l) => l !== null).join('\n').replace(/\n{3,}/g, '\n\n').trim();
    const missing = [];
    if (!kit.name) missing.push('your name');
    if (template.includes('{bio}') && !bio.text) missing.push('a bio');
    if (template.includes('{email}') && !kit.email) missing.push('your email');
    const joined = titles.join(', ');
    return {
      body, bio, simultaneous: sim, missing, again: useAgain, againText: canAgain ? againLine(warm) : '',
      subject: r.subject || (r.via === 'email' ? 'Poetry submission: ' + (kit.name || titles[0] || '') : ''),
      titleField: joined.length <= 300 ? joined : n + ' poems', // the Title box on Submittable
      words: wordCount(body),
    };
  }
  // File names without the characters Windows refuses.
  const cleanName = (t) => String(t || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '').slice(0, 60);
  function fileNames(data, rules, poemIds) {
    const r = normalizeRules(rules);
    const last = r.blind === 'yes' ? '' : cleanName(normalizeKit(data.settings.kit).name.split(/\s+/).pop());
    const ext = !r.types.length || r.types.includes('docx') ? '.docx' : '.' + r.types[0];
    const pre = last ? last + '_' : '';
    if (r.files === 'body') return [];
    if (r.files === 'each' || r.files === 'separate') return poemTitles(data, poemIds).map((t) => pre + (cleanName(t) || 'Poem') + ext);
    return [pre + 'Poems' + ext];
  }

  // The checklist for one submission. level: 'fix' (something to change), 'do' (their rule),
  // 'usual' (they did not say, so this is the common practice).
  function sendChecklist(data, journal, entry, poemIds, date) {
    if (!journal) return { items: [], known: false, rules: normalizeRules() };
    const r = rulesFor(journal, entry);
    const ids = arr(poemIds);
    const n = ids.length;
    const known = hasRules(r);
    const items = [];
    const add = (id, level, text) => items.push({ id, level, text });
    const names = fileNames(data, r, ids);
    const pl = (k, w) => k + ' ' + w + (k === 1 ? '' : 's');
    const least = minPoemsFor(journal, entry), most = journal.maxPoems;
    if (least && n < least && !(most && n > most)) {
      add('count', n ? 'fix' : 'do', (most && most > least ? 'Send ' + least + ' to ' + most + ' poems.' : most === least ? 'Send ' + pl(least, 'poem') + '.' : 'Send at least ' + pl(least, 'poem') + '.') + (n ? ' Add ' + (least - n) + ' more.' : ''));
    } else if (journal.maxPoems) {
      if (n > journal.maxPoems) add('count', 'fix', 'They take up to ' + pl(journal.maxPoems, 'poem') + '. Take out ' + (n - journal.maxPoems) + '.');
      else add('count', 'do', (least && most > least ? least + ' to ' + pl(most, 'poem') : 'Up to ' + pl(journal.maxPoems, 'poem')) + '. You have picked ' + n + '.');
    } else if (n > 5) add('count', 'usual', 'No limit noted. Three to five poems is typical, and you have picked ' + n + '.');
    const picked = ids.map((id) => poemById(data, id)).filter(Boolean);
    const fits = picked.map((p) => ({ p, f: poemFit(p, r, date) }));
    const quoted = (list) => titleList(list.map((x) => x.p.title));
    for (const x of fits) if (x.f.over.length) add('over-' + x.p.id, 'fix', '\u201c' + x.p.title + '\u201d is ' + x.f.over[0] + '.');
    const pages = picked.reduce((t, p) => t + (p.pages || 0), 0);
    if (r.maxPages && pages > r.maxPages && !fits.some((x) => x.p.pages > r.maxPages)) add('pages', 'fix', 'These come to ' + pages + ' pages, and they take ' + r.maxPages + ' in all.');
    const off = fits.filter((x) => x.f.inSeason === false), longer = fits.filter((x) => x.f.long);
    const reading = issueSeasons(r, date);
    if (reading.length) add('season', 'do', 'They are reading for ' + reading.join(' and ') + ' issues.' + (off.length ? ' You marked ' + quoted(off) + ' for ' + Array.from(new Set(off.flatMap((x) => x.p.seasons))).join(' or ') + '.' : ''));
    if (r.short === 'yes') add('short', 'do', 'They lean toward short poems.' + (longer.length ? ' ' + quoted(longer) + ' may be long for them.' : ''));
    if (r.files === 'separate') add('files', 'do', 'Send each poem as its own submission' + (n > 1 ? ' (' + n + ' in all)' : '') + '. File names: ' + (names.join(', ') || 'one per poem') + '.');
    else if (r.files === 'each') add('files', 'do', 'Save each poem in its own file' + (names.length ? ': ' + names.join(', ') : '') + '.');
    else if (r.files === 'body') add('files', 'do', 'Paste the poems into the email. No attachment.');
    else add('files', r.files === 'one' ? 'do' : 'usual', 'All poems in one file, each starting on a new page: ' + names[0] + '.');
    const type = [r.font, r.size ? r.size + ' pt' : '', labelIn(SPACINGS, r.spacing).toLowerCase()].filter(Boolean);
    if (type.length) {
      const gaps = [r.font ? '' : 'Times New Roman', r.size ? '' : '12 pt', r.spacing ? '' : 'single spaced'].filter(Boolean);
      add('type', 'do', type.join(', ').replace(/^./, (c) => c.toUpperCase()) + '.' + (gaps.length ? ' They do not say otherwise, so also ' + gaps.join(', ') + '.' : ''));
    } else add('type', 'usual', 'Times New Roman, 12 pt, single spaced.');
    if (r.types.length) add('types', 'do', 'File type: ' + r.types.map((t) => '.' + t).join(', ') + '.');
    const len = [r.maxPages ? pl(r.maxPages, 'page') + ' in all' : '', r.pagesPerPoem ? pl(r.pagesPerPoem, 'page') + ' a poem' : '', r.maxLines ? pl(r.maxLines, 'line') + ' a poem' : ''].filter(Boolean);
    if (len.length) add('length', 'do', 'No longer than ' + len.join(', ') + '.');
    if (r.blind === 'yes') add('name', 'do', 'They read blind. Take your name out of the pages, the header and the file name, and clear Author in the file\'s properties.');
    else if (r.nameOnPages === 'yes') add('name', 'do', 'Put your name on every page. The header is the easy way.');
    else add('name', 'usual', r.blind === 'no' ? 'Your name and email in the header.' : 'Your name and email in the header, unless their page says they read blind.');
    if (r.letterIn) add('letter', 'do', { field: 'Cover letter goes in the cover letter box.', document: 'Cover letter goes on page one of the file, before the poems.', email: 'Cover letter and bio go in the email itself.', none: 'They do not want a cover letter.' }[r.letterIn]);
    if (r.letterIn !== 'none') {
      if (journal.editor) add('editor', 'usual', 'Your letter is addressed to ' + journal.editor + '. Check they are still on the masthead.');
      else add('editor', 'usual', 'If the masthead names a poetry editor, save the name on this journal and the letter will use it. Otherwise "Dear Editors" is fine.');
    }
    if (r.bioWords) {
      const b = pickBio(data.settings.kit, r.bioWords);
      if (b.text && !b.fits) add('bio', 'fix', 'Bio limit is ' + r.bioWords + ' words, and your shortest is ' + b.words + '. Trim one in your submission kit.');
      else add('bio', 'do', 'Bio of ' + r.bioWords + ' words or fewer.' + (b.text ? ' Your ' + b.label.toLowerCase() + ' bio fits (' + b.words + ').' : ''));
    }
    if (r.via === 'email') add('via', 'do', 'Send by email' + (r.sendTo ? ' to ' + r.sendTo : '') + (r.subject ? ', with the subject line ' + r.subject : '') + '.');
    else if (r.via) add('via', 'do', { submittable: 'Send through Submittable.', form: 'Send with their online form.', site: 'Send through their own website.', mail: 'Send by postal mail.' }[r.via]);
    if (journal.fee) add('fee', 'do', 'Fee: $' + (Number.isInteger(journal.fee) ? journal.fee : journal.fee.toFixed(2)) + '.');
    else if (journal.fee === null) add('fee', 'usual', 'Fee not confirmed. Look before you pay.');
    if (r.other) add('other', 'do', r.other);
    return { items, known, rules: r };
  }

  // ---------- the packet: a Word file of the picked poems, in the journal's format ----------
  // The poems come from their Obsidian notes, pass through here into the file, and are not kept.

  // Obsidian's marks become real bold and italics. Anything that is not a pair of marks stays as typed.
  function inlineRuns(text) {
    const t = String(text).replace(/&nbsp;/g, '\u00a0').replace(/&emsp;/g, '\u2003').replace(/&ensp;/g, '\u2002').replace(/\t/g, '        ')
      .replace(/!?\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/\[([^\]]+)\]\((?:https?:|obsidian:)[^)]*\)/g, '$1')
      .replace(/==(?=\S)(.+?)==/g, '$1').replace(/~~(?=\S)(.+?)~~/g, '$1').replace(/\[\^[^\]]+\]/g, '');
    const out = [];
    const put = (text, b, i) => {
      if (!text) return;
      const last = out[out.length - 1];
      if (last && last.b === b && last.i === i) last.text += text; else out.push({ text, b, i });
    };
    const walk = (part, b, i) => {
      const m = /\\([*_~`=#>\\[\]-])|(\*\*\*|\*\*|__|\*|_)(?=\S)((?:\\.|(?!\2).)*?[^\s\\])\2/.exec(part);
      if (!m) return put(part, b, i);
      const at = m.index, mark = m[2];
      if (m[1]) { put(part.slice(0, at) + m[1], b, i); return walk(part.slice(at + 2), b, i); }
      const end = at + m[0].length;
      // An underscore inside a word is just an underscore.
      if (mark[0] === '_' && (/[\p{L}\p{N}]$/u.test(part.slice(0, at)) || /^[\p{L}\p{N}]/u.test(part.slice(end)))) { put(part.slice(0, at + mark.length), b, i); return walk(part.slice(at + mark.length), b, i); }
      put(part.slice(0, at), b, i);
      walk(m[3], b || mark.length >= 2, i || mark.length !== 2);
      walk(part.slice(end), b, i);
    };
    walk(t, false, false);
    return out;
  }
  // A note's poem as rows ready to lay out. Blank rows are stanza breaks; none at either end.
  function poemBody(text, title) {
    const rows = [];
    for (const x of poemParts(text, title)) {
      if (x.kind === 'gap') { if (rows.length && rows[rows.length - 1].kind !== 'gap') rows.push({ kind: 'gap', runs: [] }); continue; }
      rows.push({ kind: x.kind, runs: x.kind === 'rule' ? [{ text: x.text, b: false, i: false }] : inlineRuns(x.text) });
    }
    const trim = (at) => { while (rows.length && ['gap', 'rule'].includes(rows[at()].kind)) rows.splice(at(), 1); };
    trim(() => 0); trim(() => rows.length - 1);
    return { rows, lines: rows.filter((r) => r.kind === 'line').length };
  }
  const rowText = (r) => r.runs.map((x) => x.text).join('');

  // How the file should look for this journal, with the usual practice where they do not say.
  function packetStyle(rules, opts) {
    const r = normalizeRules(rules), o = opts || {};
    const sizes = (r.size.match(/\d+(?:\.\d+)?/g) || []).map(Number).filter((n) => n >= 8 && n <= 24);
    const blind = r.blind === 'yes';
    return {
      font: r.font || 'Times New Roman', size: !sizes.length || sizes.includes(12) ? 12 : sizes[0], spacing: r.spacing || 'single', blind,
      header: blind ? false : typeof o.header === 'boolean' ? o.header : true,
      numbers: typeof o.numbers === 'boolean' ? o.numbers : true,
      letter: r.letterIn === 'document' && !blind,
    };
  }
  // Roughly how many pages a poem fills. Word decides in the end; this is for spotting trouble early.
  function pagesOf(body, style) {
    const perPage = Math.floor(648 / (style.size * 1.15 * ({ single: 1, 1.5: 1.5, double: 2 })[style.spacing]));
    const wide = Math.floor(468 / (style.size * 0.42));
    const rows = 2 + body.rows.reduce((t, r) => t + Math.max(1, Math.ceil(rowText(r).length / wide)), 0);
    return Math.max(1, Math.ceil(rows / perPage));
  }

  // texts: { poemId: the note's text } for the notes that opened. Returns the files to make, and anything to fix first.
  // files: [{ name, poems: [{ id, title, body }] }]. letter: the cover letter, for the few who want it on page one.
  function buildPacket(data, journal, rules, poemIds, texts, opts) {
    const r = normalizeRules(rules), style = packetStyle(r, opts), kit = normalizeKit(data.settings.kit);
    const poems = [], missing = [], warn = [];
    for (const id of arr(poemIds)) {
      const p = poemById(data, id);
      if (!p) continue;
      const t = texts && typeof texts[id] === 'string' ? texts[id] : null;
      const body = t === null ? null : poemBody(t, p.title);
      if (!body || !body.lines) { missing.push({ id, title: p.title, why: !p.obsidian ? 'has no note linked yet' : t === null ? 'has a note that would not open' : 'has a note with no lines of a poem in it' }); continue; }
      const pages = pagesOf(body, style);
      poems.push({ id, title: p.title, body, pages });
      const named = '\u201c' + p.title + '\u201d';
      if (r.maxLines && body.lines > r.maxLines) warn.push(named + ' is ' + body.lines + ' lines, and they take ' + r.maxLines + '.');
      if (r.pagesPerPoem && pages > r.pagesPerPoem) warn.push(named + ' comes to about ' + pages + ' pages, and they take ' + r.pagesPerPoem + ' a poem.');
      if (body.rows.some((x) => x.kind === 'head')) warn.push(named + ' has a heading inside it. It is in the file as a section title.');
      if (style.blind && kit.name && titleKey(body.rows.map(rowText).join(' ')).includes(titleKey(kit.name))) warn.push(named + ' has your name in it, and they read blind.');
    }
    const pages = poems.reduce((t, p) => t + p.pages, 0);
    if (r.maxPages && pages > r.maxPages) warn.push('This comes to about ' + pages + ' pages, and they take ' + r.maxPages + '.');
    if (r.types.length && !r.types.includes('docx')) warn.push('They take ' + r.types.map((t) => '.' + t).join(' or ') + ', not .docx. Open the file in Word and use Save As to change it.');
    if (style.header && !kit.name) warn.push('Your name is not in the submission kit yet, so the header is empty.');
    const usual = fileNames(data, r, poems.map((p) => p.id)).map((n) => n.replace(/\.\w+$/, '.docx'));
    const one = r.files !== 'each' && r.files !== 'separate';
    const used = new Set();
    const unique = (n) => { let x = n, k = 2; while (used.has(x.toLowerCase())) x = n.replace(/\.docx$/, ' ' + k++ + '.docx'); used.add(x.toLowerCase()); return x; };
    const files = !poems.length ? [] : one ? [{ name: usual[0] || 'Poems.docx', poems }] : poems.map((p, i) => ({ name: unique(usual[i]), poems: [p] }));
    return { style, files, poems, missing, warn, pages, paste: r.files === 'body', name: kit.name, email: kit.email, letter: style.letter ? String((opts && opts.letter) || '') : '' };
  }
  // The poems as plain text, for journals that want them in the email itself.
  const packetText = (packet) => packet.poems.map((p) => p.title + '\n\n' + p.body.rows.map(rowText).join('\n')).join('\n\n\n');

  // --- the .docx itself: a zip of a few XML files, written here so both apps make the same one
  const xml = (t) => String(t).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  function utf8(t) {
    const s = unescape(encodeURIComponent(String(t).replace(/[\ud800-\udbff](?![\udc00-\udfff])|(^|[^\ud800-\udbff])[\udc00-\udfff]/g, '$1\ufffd')));
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  let crcTable = null;
  function crc32(bytes) {
    if (!crcTable) crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  function zipStore(entries) {
    const parts = [], central = [];
    let at = 0;
    const num = (v, n) => Array.from({ length: n }, (_, i) => (v >>> (8 * i)) & 255);
    for (const [name, text] of entries) {
      const n = utf8(name), body = utf8(text), crc = crc32(body);
      const meta = [].concat(num(20, 2), num(0x0800, 2), num(0, 2), num(0, 2), num(0x21, 2), num(crc, 4), num(body.length, 4), num(body.length, 4), num(n.length, 2), num(0, 2));
      parts.push(Uint8Array.from([0x50, 0x4b, 3, 4].concat(meta)), n, body);
      central.push(Uint8Array.from([0x50, 0x4b, 1, 2].concat(num(20, 2), meta, num(0, 2), num(0, 2), num(0, 2), num(0, 4), num(at, 4))), n);
      at += 30 + n.length + body.length;
    }
    const size = central.reduce((t, x) => t + x.length, 0);
    const all = parts.concat(central, [Uint8Array.from([0x50, 0x4b, 5, 6, 0, 0, 0, 0].concat(num(entries.length, 2), num(entries.length, 2), num(size, 4), num(at, 4), num(0, 2)))]);
    const out = new Uint8Array(at + size + 22);
    let o = 0;
    for (const x of all) { out.set(x, o); o += x.length; }
    return out;
  }
  function base64(bytes) {
    const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const out = [];
    for (let i = 0; i < bytes.length; i += 3) {
      const a = bytes[i], b = bytes[i + 1], c = bytes[i + 2];
      out.push(A[a >> 2] + A[((a & 3) << 4) | ((b || 0) >> 4)] + (b === undefined ? '=' : A[((b & 15) << 2) | ((c || 0) >> 6)]) + (c === undefined ? '=' : A[c & 63]));
    }
    return out.join('');
  }
  function docxBytes(packet, file) {
    const st = packet.style, W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', R = 'http://schemas.openxmlformats.org/officeDocument/2006';
    const run = (x) => '<w:r>' + (x.b || x.i ? '<w:rPr>' + (x.b ? '<w:b/>' : '') + (x.i ? '<w:i/>' : '') + '</w:rPr>' : '') + '<w:t xml:space="preserve">' + xml(x.text) + '</w:t></w:r>';
    const para = (runs, props) => '<w:p>' + (props ? '<w:pPr>' + props + '</w:pPr>' : '') + runs.map(run).join('') + '</w:p>';
    const out = [];
    if (packet.letter) packet.letter.split('\n').forEach((l) => out.push(para(l ? [{ text: l }] : [])));
    file.poems.forEach((p, k) => {
      const fresh = k > 0 || packet.letter; // every poem starts its own page
      out.push(para([{ text: p.title, b: true }], '<w:pStyle w:val="PoemTitle"/>' + (fresh ? '<w:pageBreakBefore/>' : '')), para([], '<w:keepNext/>'));
      p.body.rows.forEach((r, i) => {
        // A short stanza stays on one page. A line too long for the page wraps with an indent, so it reads as one line.
        let a = i, b = i;
        while (a > 0 && p.body.rows[a - 1].kind === 'line') a--;
        while (b < p.body.rows.length - 1 && p.body.rows[b + 1].kind === 'line') b++;
        const hold = r.kind === 'head' || (r.kind === 'line' && b - a < 10 && i < b);
        out.push(para(r.kind === 'head' ? r.runs.map((x) => Object.assign({}, x, { b: true })) : r.runs, r.kind === 'gap' ? '' : (hold ? '<w:keepNext/>' : '') + (r.kind === 'line' ? '<w:ind w:left="360" w:hanging="360"/>' : '')));
      });
    });
    const half = Math.round(st.size * 2), line = { single: 240, 1.5: 360, double: 480 }[st.spacing];
    const who = st.header ? [packet.name, packet.email].filter(Boolean) : [];
    const refs = (who.length ? '<w:headerReference w:type="default" r:id="rId2"/>' : '') + (st.numbers ? '<w:footerReference w:type="default" r:id="rId3"/>' : '');
    const top = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
    const type = 'application/vnd.openxmlformats-officedocument.wordprocessingml.';
    const files = [
      ['[Content_Types].xml', top + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
        [['document', 'document.main'], ['styles', 'styles']].concat(who.length ? [['header1', 'header']] : [], st.numbers ? [['footer1', 'footer']] : []).map((x) => '<Override PartName="/word/' + x[0] + '.xml" ContentType="' + type + x[1] + '+xml"/>').join('') +
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>'],
      ['_rels/.rels', top + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + R + '/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>'],
      // Author is what Word shows as the writer, so for a journal that reads blind it stays empty.
      ['docProps/core.xml', top + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>' + xml(st.blind ? '' : packet.name) + '</dc:creator></cp:coreProperties>'],
      ['word/_rels/document.xml.rels', top + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + R + '/relationships/styles" Target="styles.xml"/>' + (who.length ? '<Relationship Id="rId2" Type="' + R + '/relationships/header" Target="header1.xml"/>' : '') + (st.numbers ? '<Relationship Id="rId3" Type="' + R + '/relationships/footer" Target="footer1.xml"/>' : '') + '</Relationships>'],
      ['word/styles.xml', top + '<w:styles ' + W + '><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="' + xml(st.font) + '" w:hAnsi="' + xml(st.font) + '" w:cs="' + xml(st.font) + '" w:eastAsia="' + xml(st.font) + '"/><w:sz w:val="' + half + '"/><w:szCs w:val="' + half + '"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:before="0" w:after="0" w:line="' + line + '" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
        '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:customStyle="1" w:styleId="PoemTitle"><w:name w:val="Poem Title"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/></w:pPr></w:style></w:styles>'],
      ['word/document.xml', top + '<w:document ' + W + ' xmlns:r="' + R + '/relationships"><w:body>' + out.join('') + '<w:sectPr>' + refs + '<w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>'],
    ];
    if (who.length) files.push(['word/header1.xml', top + '<w:hdr ' + W + '>' + who.map((t) => para([{ text: t }], '<w:spacing w:line="240" w:lineRule="auto"/><w:jc w:val="right"/>')).join('') + '</w:hdr>']);
    if (st.numbers) files.push(['word/footer1.xml', top + '<w:ftr ' + W + '><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>']);
    return zipStore(files);
  }
  const docxBase64 = (packet, file) => base64(docxBytes(packet, file));

  // ---------- withdrawing a poem that was taken elsewhere ----------
  // One entry per journal still holding placed poems, with the note to send.
  function withdrawals(data, dir) {
    const bySub = new Map();
    for (const a of withdrawAlerts(data)) {
      for (const s of a.submissions) {
        if (!bySub.has(s.sub.id)) bySub.set(s.sub.id, { sub: s.sub, journal: s.journal, poems: [], placedAt: [] });
        const g = bySub.get(s.sub.id);
        g.poems.push(a.poem);
        if (!g.placedAt.includes(a.placedAt)) g.placedAt.push(a.placedAt);
      }
    }
    return Array.from(bySub.values()).map((g) => {
      const r = rulesFor(g.journal, dirEntryFor(dir, g.journal));
      const whole = g.poems.length === activePoemIds(g.sub).length;
      const how = r.withdraw || (r.via === 'submittable' ? (whole ? 'On Submittable, open the submission and choose Withdraw.' : 'On Submittable, open the submission and send this as a message. Do not use the Withdraw button; it pulls every poem.')
        : r.via === 'email' && r.sendTo ? 'Email ' + r.sendTo + '.' : 'Check their guidelines for how they want to hear. A reply to their confirmation email usually works.');
      return Object.assign(g, { whole, how, sendTo: r.sendTo, via: r.via, note: withdrawNote(data, g.sub.id, g.poems.map((p) => p.id), r) });
    }).sort((a, b) => (a.journal ? a.journal.name : '').localeCompare(b.journal ? b.journal.name : ''));
  }
  function withdrawNote(data, subId, poemIds, rules) {
    const s = data.submissions.find((x) => x.id === subId);
    const titles = poemTitles(data, poemIds);
    if (!s || !titles.length) return { subject: '', body: '' };
    const rest = activePoemIds(s).length - titles.length;
    const one = titles.length === 1;
    const kit = normalizeKit(data.settings.kit);
    const m = /\b([A-Z]{5,})\b[^.]*subject|subject[^.]*?\b([A-Z]{5,})\b/.exec(normalizeRules(rules).withdraw);
    const list = titleList(titles);
    return {
      subject: m ? m[1] || m[2] : 'Withdrawal: ' + list,
      body: 'Dear Editors,\n\nI am writing to withdraw ' + list + ' from consideration, as ' + (one ? 'it has' : 'they have') + ' been accepted elsewhere. ' +
        (rest === 1 ? 'The other poem in my submission is still available. ' : rest > 1 ? 'The other ' + (COUNT_WORDS[rest] || rest) + ' poems in my submission are still available. ' : '') +
        'Thank you for reading my work.\n\nBest,\n' + (kit.name || '[Your name]'),
    };
  }
  function markWithdrawn(data, subId, poemIds, date) {
    for (const id of arr(poemIds)) withdrawPoem(data, subId, id, date);
  }

  // ---------- logging several submissions at once ----------
  // draft: { journalId or dirId, poemIds, feePaid }. Checks run as if the ones before it were already sent,
  // so the budget and simultaneous-submission notes add up across the whole batch.
  function batchJournal(data, dir, d, today) {
    if (d.journalId) return journalById(data, d.journalId);
    const e = d.dirId && dir ? dir.journals.find((x) => x.id === d.dirId) : null;
    if (!e) return null;
    const mine = findMine(data, e);
    if (mine) return mine;
    const j = dirToJournal(e, today, e.checked);
    data.journals.push(j);
    return j;
  }
  function applyBatch(data, dir, drafts, sentDate, today, onEach) {
    let logged = 0, fees = 0, added = 0;
    for (const d of arr(drafts)) {
      const before = data.journals.length;
      const j = batchJournal(data, dir, d, today);
      const ids = Array.from(new Set(arr(d.poemIds))).filter((id) => poemById(data, id));
      if (onEach) onEach(d, j, ids);
      if (!j || !ids.length) continue;
      added += data.journals.length - before;
      const s = normalizeSubmission({ id: uid(), status: 'pending', poemIds: ids, journalId: j.id, sentDate, feePaid: d.feePaid, notes: d.notes });
      data.submissions.push(s);
      fees += s.feePaid || 0;
      logged++;
    }
    return { logged, added, fees: round2(fees) };
  }
  function checkBatch(data, dir, drafts, sentDate, today) {
    const copy = normalize(JSON.parse(JSON.stringify(data)));
    const when = dateOr(sentDate) || today;
    const rows = [];
    const sim = {};
    applyBatch(copy, dir, drafts, when, today, (d, j, ids) => {
      const warnings = !j ? ['Choose a journal.'] : !ids.length ? ['Pick at least one poem.']
        : checkSubmission(copy, { poemIds: ids, journalId: j.id, sentDate: when, feePaid: d.feePaid }, today, dirEntryFor(dir, j));
      if (j && j.simSubs === 'no') for (const id of ids) (sim[id] = sim[id] || []).push(j.name);
      rows.push({ ok: !!(j && ids.length), warnings, ids, journalId: j ? j.id : '' });
    });
    // A journal that wants a poem to itself, listed before another one in the same batch.
    rows.forEach((row) => {
      for (const id of row.ids) {
        const j = journalById(copy, row.journalId);
        const excl = (sim[id] || []).filter((n) => !j || n !== j.name);
        if (excl.length) row.warnings.push('"' + poemById(copy, id).title + '" is also going to ' + excl.join(', ') + ', which does not take simultaneous submissions.');
      }
    });
    const b = budgetSummary(copy, when.slice(0, 7));
    const fees = round2(arr(drafts).reduce((t, d, i) => t + (rows[i] && rows[i].ok ? numOrNull(d.feePaid) || 0 : 0), 0));
    return { rows: rows.map((r) => ({ ok: r.ok, warnings: r.warnings })), fees, ready: rows.filter((r) => r.ok).length, budget: b.budget, left: b.left, month: when.slice(0, 7) };
  }
  const logBatch = (data, dir, drafts, sentDate, today) => applyBatch(data, dir, drafts, dateOr(sentDate) || today, today);

  // ---------- planning a month of submissions ----------
  // What fits you, and how many to aim for. Saved with your data so both apps suggest the same things.
  function normalizePlanPrefs(p) {
    p = p && typeof p === 'object' ? p : {};
    const n = intOrNull(p.count), k = intOrNull(p.perPacket);
    return { count: n && n <= 30 ? n : 8, perPacket: k && k <= 10 ? k : 3, focus: FOCUS_KEYS.filter((f) => arr(p.focus).includes(f)), freeOnly: p.freeOnly === true };
  }
  const monthEnd = (ym) => addDays(addMonths(ym, 1) + '-01', -1);
  // This month while there is a week or more of it left, otherwise the next one.
  function planDefaultMonth(today) {
    const ym = today.slice(0, 7);
    return daysBetween(today, monthEnd(ym)) >= 7 ? ym : addMonths(ym, 1);
  }
  // opts: { month, count, perPacket, focus, freeOnly, budget (used when no monthly budget is set), poemIds, skip: [keys] }
  // It suggests; nothing is logged or sent. Every reason it gives comes from your data or the journal's own details.
  function planMonth(data, dir, opts, today) {
    opts = opts || {};
    const prefs = normalizePlanPrefs(Object.assign({}, data.settings.plan, opts));
    const ym = /^\d{4}-(0[1-9]|1[0-2])$/.test(opts.month || '') ? opts.month : planDefaultMonth(today);
    const start = ym + '-01' > today ? ym + '-01' : today;
    const end = monthEnd(ym);
    const b = budgetSummary(data, ym);
    const typed = numOrNull(opts.budget);
    const budget = typed !== null ? typed : b.budget;
    const left = budget === null ? null : Math.max(0, round2(budget - b.counted));
    const pool = data.poems.filter((p) => (Array.isArray(opts.poemIds) ? opts.poemIds.includes(p.id) : ['ready', 'out'].includes(poemState(data, p))) && !placement(data, p.id));
    const out = { month: ym, start, end, budget, spent: b.counted, left, prefs, picks: [], feeTotal: 0, sent: data.submissions.filter((s) => (s.sentDate || '').slice(0, 7) === ym).length, goal: 0, poems: pool.length, unknownDates: 0, tooFew: 0, more: 0 };
    // The number you set is for the whole month, so what you have sent already counts toward it.
    const goal = out.goal = Math.max(0, prefs.count - out.sent);
    if (end < today || !pool.length || !goal) return out;

    const cands = [];
    // A call for writers of color includes each of these.
    const fits = prefs.focus.some((k) => ['black', 'latinx', 'asian', 'indigenous'].includes(k)) ? prefs.focus.concat('bipoc') : prefs.focus;
    const skip = new Set(arr(opts.skip));
    const usedDir = new Set();
    const consider = (key, name, mine, entry, src) => {
      if (skip.has(key)) return;
      const only = entry ? entry.only : [];
      if (only.length && !only.some((k) => fits.includes(k))) return; // for writers you have not said you are
      let win = null;
      const always = mine ? mine.alwaysOpen : entry.yearRound;
      if (!always) {
        const j = mine || dirToJournal(entry, start, '');
        win = windowsFrom(j, start, 3).find((w) => (!w.opens || w.opens <= end) && (!w.closes || w.closes >= start) && (w.opens || w.closes)) || null;
        if (!win) { if (!(mine ? mine.repeat === 'yearly' || (mine.closes && mine.closes >= today) : entry.windows.length || entry.dated.some((w) => w.closes >= today))) out.unknownDates++; return; }
      }
      if (mine && data.submissions.some((s) => s.journalId === mine.id && (s.status === 'pending' || (win && win.opens && s.sentDate >= win.opens) || (!win && s.sentDate && daysBetween(s.sentDate, start) < 90)))) return;
      const seen = new Set(mine ? data.submissions.filter((s) => s.journalId === mine.id).flatMap((s) => s.poemIds) : []);
      const free = pool.filter((p) => !seen.has(p.id) && !(src.simSubs === 'no' && pendingSubsFor(data, p.id).length));
      const rules = rulesFor(mine, entry), least = minPoemsFor(mine, entry) || 1;
      const day = win && win.opens > start ? win.opens : start;
      const fit = {};
      for (const p of free) fit[p.id] = poemFit(p, rules, day);
      const able = free.filter((p) => !fit[p.id].over.length);
      if (!able.length) return;
      if (able.length < least) { out.tooFew++; return; }
      if (src.fee && left !== null && src.fee > left) return;
      if (prefs.freeOnly && src.fee !== 0) return;
      const exp = mine ? expectedReply(data, mine) : { days: entry.replyDays, basis: 'journal' };
      const reply = exp.basis === 'default' ? null : exp.days || null;
      const pay = entry && entry.payPerPoem ? entry.payPerPoem : null;
      const focus = entry ? entry.focus.filter((k) => fits.includes(k)) : [];
      const sendBy = win && win.closes && win.closes < end ? win.closes : end;
      const closesInMonth = !!(win && win.closes && win.closes <= end);
      const kind = (pay && pay >= 100) || (reply && reply >= 180) ? 'long' : reply && reply <= 45 ? 'quick' : 'steady';
      let score = focus.length * 3 + (mine ? 2 : 0) + (mine && mine.notify ? 2 : 0) + (closesInMonth ? 2 : 0);
      score += src.fee === 0 ? 2 : src.fee === null ? -1 : -Math.min(3, src.fee / 2);
      score += pay ? Math.min(3, pay / 25) : src.pays === 'yes' ? 1 : 0;
      score += reply ? (reply <= 45 ? 2 : reply <= 100 ? 1 : reply >= 240 ? -1 : 0) : 0;
      if (entry && entry.theme && !focus.some((k) => SUBJECTS.includes(k))) score -= 3; // only some poems will suit it
      score += src.simSubs === 'yes' ? 1 : src.simSubs === 'no' ? -2 : 0;
      const warm = mine ? encouragement(data, mine.id) : null;
      const asked = warm && !warm.used ? warm : null;
      if (asked) score += asked.kind === 'invited' ? 6 : 3;
      if (able.some((p) => fit[p.id].inSeason)) score += 1.5;
      if (able.some((p) => fit[p.id].brief)) score += 0.5;
      const reasons = [];
      if (asked) reasons.push(warmText(asked));
      if (focus.length) reasons.push('Looks for ' + focus.map((k) => focusLabel(k).toLowerCase().replace(/^lgbtq\+/, 'LGBTQ+').replace('florida', 'Florida').replace('the south', 'the South').replace('asian american', 'Asian American').replace('indigenous', 'Indigenous').replace('black', 'Black').replace('latinx', 'Latinx')).join(', '));
      if (pay) reasons.push('pays ' + (pay < 1 ? '' : '$' + pay + ' or more a poem'));
      if (kind === 'quick') reasons.push('answers in about ' + reply + ' days');
      else if (reply && reply >= 180) reasons.push('slow: about ' + reply + ' days');
      if (mine) reasons.push('in your journals');
      const notes = [];
      if (entry && entry.theme) notes.push('They want ' + entry.theme + '.');
      if (src.fee === null) notes.push('Fee not confirmed.');
      if (src.simSubs === 'unknown') notes.push('Check whether they take simultaneous submissions.');
      if (src.simSubs === 'no') notes.push('No simultaneous submissions, so these poems go nowhere else in this plan.');
      if (win && win.opens > today) notes.push('Opens ' + dayLabel(win.opens) + '.');
      cands.push({ key, name, mine, entry, fee: src.fee, simSubs: src.simSubs, max: src.maxPoems, url: src.url, sendBy, opens: win && win.opens > start ? win.opens : '', closes: win ? win.closes : '', kind, score, reasons, notes, free: able, fit, least, maxPages: rules.maxPages, issues: issueSeasons(rules, day) });
    };
    for (const j of data.journals) {
      const e = dirEntryFor(dir, j);
      if (e) usedDir.add(e.id);
      consider('j:' + j.id, j.name, j, e, j);
    }
    for (const e of dir ? dir.journals : []) if (!usedDir.has(e.id)) consider('d:' + e.id, e.name, null, e, e);
    cands.sort((a, c) => c.score - a.score || a.sendBy.localeCompare(c.sendBy) || a.name.localeCompare(c.name));

    // About a quarter long shots and a quarter quick answers when there are enough of each; best fit fills the rest.
    const want = { long: Math.round(goal / 4), quick: Math.ceil(goal / 4) };
    const load = {}, locked = new Set(), taken = new Set();
    for (const p of pool) load[p.id] = 0;
    const take = (c) => {
      if (taken.has(c.key) || out.picks.length >= goal) return false;
      if (c.fee && left !== null && round2(out.feeTotal + c.fee) > left) return false;
      let ps = c.free.filter((p) => !locked.has(p.id));
      if (c.simSubs === 'no') ps = ps.filter((p) => load[p.id] === 0);
      const size = Math.min(Math.max(prefs.perPacket, c.least), c.max || 99);
      const poor = (p) => (c.fit[p.id].inSeason === false || c.fit[p.id].long ? 1 : 0); // only when there is nothing better
      ps = ps.slice().sort((x, y) => poor(x) - poor(y) || (load[x.id] - c.fit[x.id].score) - (load[y.id] - c.fit[y.id].score) || pendingSubsFor(data, x.id).length - pendingSubsFor(data, y.id).length || x.title.localeCompare(y.title));
      let room = c.maxPages || Infinity;
      ps = ps.filter((p) => { if ((p.pages || 0) > room) return false; room -= p.pages || 0; return true; }).slice(0, size);
      if (!ps.length || ps.length < c.least) return false;
      const good = ps.filter((p) => c.fit[p.id].inSeason);
      if (good.length) c.reasons.push('reading for ' + c.issues.join(' and ') + ' issues, which suits ' + titleList(good.map((p) => p.title)));
      for (const p of ps) { load[p.id]++; if (c.simSubs === 'no') locked.add(p.id); }
      taken.add(c.key);
      out.feeTotal = round2(out.feeTotal + (c.fee || 0));
      out.picks.push({ key: c.key, name: c.name, journalId: c.mine ? c.mine.id : '', dirId: c.entry ? c.entry.id : '', fee: c.fee, sendBy: c.sendBy, opens: c.opens, closes: c.closes, kind: c.kind, reasons: c.reasons, notes: c.notes, url: c.url, poemIds: ps.map((p) => p.id) });
      return true;
    };
    for (const kind of ['quick', 'long']) {
      let n = 0;
      for (const c of cands) { if (n >= want[kind]) break; if (c.kind === kind && take(c)) n++; }
    }
    for (const c of cands) { if (out.picks.length >= goal) break; if (c.kind !== 'long') take(c); }
    for (const c of cands) { if (out.picks.length >= goal) break; take(c); }
    out.more = Math.max(0, cands.length - out.picks.length);
    out.picks.sort((a, c) => a.sendBy.localeCompare(c.sendBy) || a.name.localeCompare(c.name));
    return out;
  }
  function savePlanPrefs(data, prefs) {
    data.settings = normalizeSettings(Object.assign({}, data.settings, { plan: normalizePlanPrefs(Object.assign({}, data.settings.plan, prefs)) }));
  }

  // ---------- quick add: read a journal's guidelines ----------
  // Pulls the details Pen Pal tracks out of a guidelines page (or pasted text). Everything it finds is
  // shown in the journal form to check before saving; anything it cannot find stays blank.
  const NUM_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12 };
  const numWord = (w) => (/^\d+$/.test(w) ? Number(w) : NUM_WORDS[String(w).toLowerCase()] || null);
  const MON_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
  const p2 = (n) => String(n).padStart(2, '0');
  function mdOf(mon, day) {
    const m = MONTHS[mon.toLowerCase().slice(0, 3)];
    const md = m && day ? p2(m) + '-' + p2(Number(day)) : '';
    return MMDD(md);
  }
  function parseGuidelines(text, title) {
    const raw = String(text || '').replace(/\s+/g, ' ').slice(0, 200000);
    const t = raw.toLowerCase();
    const found = [];
    const out = { name: '', windows: [], yearRound: false, fee: null, maxPoems: null, minPoems: null, simSubs: 'unknown', pays: 'unknown', paysNote: '', reprints: 'unknown', replyDays: null, found };
    // Name: the page title before " | " or " - ", without words like "Submissions".
    const nm = String(title || '').split(/\s[|\u2013\u2014-]\s|:\s/).map((s) => s.replace(/\b(submissions?|submission guidelines|guidelines|submit|home)\b/gi, '').trim()).filter((s) => s.length > 1);
    if (nm.length) out.name = nm.sort((a, b) => a.length - b.length)[0].slice(0, 120);

    // Reading periods: "September 1 to November 30", "Jan 15 - Mar 1", "from 1 March through 31 May".
    const dayRe = '(\\d{1,2})(?:st|nd|rd|th)?';
    const sep = '\\s*(?:-|\u2013|\u2014|to|through|thru|until|till)\\s*';
    const yr = '(?:,?\\s*\\d{4})?';
    const re1 = new RegExp('\\b' + MON_RE + '\\s+' + dayRe + yr + sep + MON_RE + '\\s+' + dayRe, 'gi');
    const re2 = new RegExp('\\b' + dayRe + '\\s+' + MON_RE + yr + sep + dayRe + '\\s+' + MON_RE, 'gi');
    const seen = new Set();
    const add = (o, c) => { if (o && c && !seen.has(o + c)) { seen.add(o + c); out.windows.push({ opens: o, closes: c }); } };
    let m;
    while ((m = re1.exec(raw)) && out.windows.length < 4) add(mdOf(m[1], m[2]), mdOf(m[3], m[4]));
    while ((m = re2.exec(raw)) && out.windows.length < 4) add(mdOf(m[2], m[1]), mdOf(m[4], m[3]));
    // "the month of September" / "throughout October": a whole month.
    const whole = t.match(new RegExp('(?:during|throughout|the month of|open (?:in|for))\\s+(?:the month of\\s+)?' + MON_RE + '(?![a-z\\s]*\\d)'));
    if (!out.windows.length && whole) {
      const mo = MONTHS[whole[1].slice(0, 3)];
      const last = new Date(Date.UTC(2028, mo, 0)).getUTCDate();
      add(p2(mo) + '-01', p2(mo) + '-' + p2(last));
    }
    if (/\b(year[- ]round|all year|throughout the year|any time of (the )?year|open (at )?all times|rolling basis)\b/.test(t) && !out.windows.length) out.yearRound = true;
    if (out.windows.length) found.push('reading period');
    if (out.yearRound) found.push('open all year');

    // Fee. Only dollar amounts next to the word fee count, so payment amounts are not mistaken for fees.
    if (/\b(no (submission |reading )?fees?|free to submit|never charge|do not charge|don't charge|no charge|fee[- ]free|without a fee|submissions are free)\b/.test(t)) out.fee = 0;
    else {
      const f = t.match(/(?:fee|charge)[^.$]{0,40}\$\s?(\d+(?:\.\d{1,2})?)/) || t.match(/\$\s?(\d+(?:\.\d{1,2})?)\s*(?:submission|reading|processing|administrative|admin|tip jar)?\s*fee/);
      if (f) out.fee = Number(f[1]);
    }
    if (out.fee !== null) found.push('fee');

    // Poems per submission.
    const w = '(\\d+|one|two|three|four|five|six|seven|eight|nine|ten|twelve)';
    const pm = t.match(new RegExp('(?:up to|no more than|maximum of|max(?:imum)?|at most|not exceed)\\s+' + w + '\\s+(?:\\w+\\s+){0,2}poems?')) ||
      t.match(new RegExp(w + '\\s*(?:-|\u2013|to)\\s*' + w + '\\s+(?:\\w+\\s+){0,2}poems?')) ||
      t.match(new RegExp('(?:submit|send)\\s+' + w + '\\s+(?:\\w+\\s+){0,2}poems?'));
    if (pm) {
      const nums = pm.slice(1).filter(Boolean).map(numWord).filter((n) => n && n <= 30);
      if (nums.length) { out.maxPoems = Math.max.apply(null, nums); if (nums.length > 1 && Math.min.apply(null, nums) > 1) out.minPoems = Math.min.apply(null, nums); found.push('poems per submission'); }
    }

    // Simultaneous submissions.
    if (/\b(no|not accept(ing)?|do not (accept|consider|allow)|don't (accept|consider|allow)|cannot (accept|consider)|unable to (accept|consider))\s+(any\s+)?simultaneous/.test(t) ||
      /simultaneous submissions? (are|is) not\b/.test(t)) out.simSubs = 'no';
    else if (/simultaneous submissions? (are|is)?\s*(welcome|accepted|encouraged|fine|ok|okay|allowed|considered)|(accept|welcome|consider|allow)s?\s+simultaneous|simultaneous submissions?\s*:\s*yes/.test(t)) out.simSubs = 'yes';
    if (out.simSubs !== 'unknown') found.push('simultaneous submissions');

    // Payment.
    const pay = raw.match(/(?:pay|pays|payment of|honorarium of|honorarium|receive|compensat\w*)[^.$]{0,40}(\$\s?\d+(?:\.\d{1,2})?(?:\s*(?:per|a|\/)\s*(?:poem|page|line|piece|contributor|submission|author))?)/i);
    if (/\b(unable to (offer |provide )?pay|cannot (currently )?pay|can't (currently )?pay|do not (currently )?pay|don't (currently )?pay|no payment|not able to pay|unpaid|we are not a paying)\b/.test(t)) out.pays = 'no';
    else if (pay) { out.pays = 'yes'; out.paysNote = pay[1].replace(/\s+/g, ' '); }
    if (out.pays !== 'unknown') found.push('payment');

    // Reprints.
    if (/\b(no reprints|do not (accept|consider|publish) (reprints|previously published)|don't (accept|consider) (reprints|previously published)|not (accept|consider) (any )?(reprints|previously published)|must be (previously )?unpublished|only (accept|consider) (original,? )?unpublished|previously published (work|poems|pieces)? (is|are|will) not)\b/.test(t)) out.reprints = 'no';
    else if (/\b(reprints (are )?(welcome|accepted|considered)|(accept|consider|welcome)s? reprints|previously published (work|poems)? (is|are) (welcome|fine|ok|accepted))\b/.test(t)) out.reprints = 'yes';
    if (out.reprints !== 'unknown') found.push('reprints');

    // Reply time: "respond within three months", "response time is 6-8 weeks".
    const rm = t.match(new RegExp('(?:respon[ds]e?\\w*|reply|replies|hear back|decision)[^.]{0,50}?' + w + '(?:\\s*(?:-|\u2013|to)\\s*' + w + ')?\\s+(day|week|month)s?'));
    if (rm) {
      const n = numWord(rm[2] || rm[1]);
      const per = { day: 1, week: 7, month: 30 }[rm[3]];
      if (n && per) { out.replyDays = n * per; found.push('reply time'); }
    }
    out.rules = guidelineRules(raw, t, w);
    if (hasRules(out.rules)) found.push('format rules');
    return out;
  }
  // How they want it laid out. Only plain statements count; anything unclear is left for you to fill in.
  function guidelineRules(raw, t, w) {
    const r = {};
    const font = raw.match(/\b(Times New Roman|Garamond|EB Garamond|Georgia|Cambria|Calibri|Arial|Courier New|Courier|Helvetica|Baskerville)\b/i);
    if (font && !new RegExp('\\b(no|not|never|avoid|except|besides)\\s+(?:in\\s+|use\\s+)?' + font[1], 'i').test(raw)) r.font = /^eb /i.test(font[1]) || /EB Garamond/i.test(raw) ? 'EB Garamond' : font[1];
    const size = t.match(/\b(1[0-4])\s*(?:-|\s)?\s*(?:pt|point)\b/) || (font ? raw.slice(font.index, font.index + 60).match(/\b(1[0-4])\b/) : null);
    if (size) r.size = size[1];
    // Prose rules are often double spacing; only take a spacing that is said about poems, or the only one given.
    const near = (word) => new RegExp('poe(?:ms?|try)[^.]{0,60}' + word + '|' + word + '[^.]{0,60}poe(?:ms?|try)').test(t);
    const single = /single[- ]spac/.test(t), dbl = /double[- ]spac/.test(t);
    if (near('single[- ]spac') || (single && !dbl)) r.spacing = 'single';
    else if (near('double[- ]spac') || (dbl && !single && !/\b(prose|fiction|stories|essays?)\b/.test(t))) r.spacing = 'double';
    if (/\b(each poem|poems?) (?:must be |should be |uploaded )?(?:in|as) (?:a |its )?(?:separate|own) (?:file|document)|separate (?:file|document) for each poem/.test(t)) r.files = 'each';
    else if (/\b(?:in|as|into) (?:one|a single|1) (?:\w+ )?(?:file|document|attachment)\b|\bone (?:file|document)\b/.test(t)) r.files = 'one';
    if (/\b(read|reads|reading|reviewed|judged) (?:\w+ )?(?:blind|anonymously)\b|\bblind (?:submission|reading|review)|remove (?:your name|all identifying|any identifying)|no identifying information|name (?:should|must) not appear/.test(t)) r.blind = 'yes';
    else if (/\bname (?:and [\w ]+ )?on (?:each|every) page/.test(t)) r.nameOnPages = 'yes';
    const bio = t.match(/\bbio[a-z]*\b[^.]{0,40}?\b(\d{2,3})[- ]words?\b/) || t.match(/\b(\d{2,3})[- ]words?(?: or (?:less|fewer))?[^.]{0,20}\bbio/);
    if (bio) r.bioWords = Number(bio[1]);
    const pages = t.match(new RegExp('(?:up to|no more than|maximum of|not exceed(?:ing)?|totaling)\\s+(?:no more than\\s+)?' + w + '\\s+(?:total )?pages'));
    if (pages && /poe/.test(t.slice(Math.max(0, pages.index - 90), pages.index + 40))) r.maxPages = numWord(pages[1]);
    if (/submittable/.test(t)) r.via = 'submittable';
    else {
      const em = raw.match(/(?:email|send|submit)[^.]{0,80}?\b([\w.+-]+@[\w-]+(?:\.[\w-]+)+)/i);
      if (em) { r.via = 'email'; r.sendTo = em[1]; }
    }
    return normalizeRules(r);
  }
  // A web page as plain text (the iPhone reads guidelines pages itself; the desktop's server does this in Python).
  const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '\u2013', mdash: '\u2014', rsquo: '\u2019', lsquo: '\u2018', rdquo: '\u201d', ldquo: '\u201c', hellip: '\u2026' };
  function htmlToText(html) {
    const raw = String(html || '').slice(0, 3000000);
    const title = ((raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
    const decode = (t) => t.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
      return ENTITIES[e.toLowerCase()] !== undefined ? ENTITIES[e.toLowerCase()] : m;
    });
    const text = raw
      .replace(/<head[\s\S]*?<\/head>/i, ' ')
      .replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<\/?(p|div|li|br|tr|h[1-6]|section|article|td|dd|dt)\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' ');
    return {
      title: decode(title).replace(/\s+/g, ' ').trim(),
      text: decode(text).replace(/[ \t\r\f\v]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim().slice(0, 200000),
    };
  }
  // Fill a journal from what parseGuidelines found (for the journal form, before you save).
  function journalFromGuidelines(g, url, today) {
    const e = normalizeDirEntry({ id: 'x', name: g.name || 'New journal', url, windows: g.windows.map((w) => [w.opens, w.closes]), yearRound: g.yearRound,
      fee: g.fee, maxPoems: g.maxPoems, minPoems: g.minPoems, simSubs: g.simSubs, pays: g.pays, paysNote: g.paysNote, reprints: g.reprints, replyDays: g.replyDays });
    const j = dirToJournal(e, today, '');
    j.dirId = '';
    j.checked = today;
    j.rules = normalizeRules(g.rules);
    j.notes = g.pays === 'yes' && g.paysNote ? 'Pays ' + g.paysNote : '';
    return j;
  }

  // ---------- importing journals from a CSV ----------
  // Parses CSV text (quotes, BOM, comma / semicolon / tab) into { headers, rows, delimiter }.
  function parseCSV(text) {
    text = String(text || '').replace(/^﻿/, '');
    const firstLine = text.split(/\r?\n/).find((l) => l.trim()) || '';
    const counts = { ',': 0, ';': 0, '\t': 0 };
    let q = false;
    for (const ch of firstLine) {
      if (ch === '"') q = !q;
      else if (!q && ch in counts) counts[ch]++;
    }
    const delimiter = counts[';'] > counts[','] && counts[';'] >= counts['\t'] ? ';' : counts['\t'] > counts[','] ? '\t' : ',';
    const rows = [];
    let row = [], cell = '', inQ = false;
    const endCell = () => { row.push(cell); cell = ''; };
    const endRow = () => { endCell(); if (row.some((c) => c.trim() !== '')) rows.push(row); row = []; };
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQ) {
        if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else inQ = false; }
        else cell += ch;
      } else if (ch === '"' && cell === '') inQ = true;
      else if (ch === delimiter) endCell();
      else if (ch === '\n') endRow();
      else if (ch === '\r') { if (text[i + 1] === '\n') i++; endRow(); }
      else cell += ch;
    }
    if (cell !== '' || row.length) endRow();
    if (!rows.length) return { headers: [], rows: [], delimiter };
    const headers = rows[0].map((h) => h.trim());
    const body = rows.slice(1, 5001).map((r) => {
      const out = r.slice(0, headers.length).map((c) => c.trim());
      while (out.length < headers.length) out.push('');
      return out;
    });
    return { headers, rows: body, delimiter };
  }

  const IMPORT_FIELDS = ['name', 'url', 'opens', 'closes', 'fee', 'maxPoems', 'simSubs', 'notes'];
  // Best guess at which column holds which journal field, by header text. Returns an array
  // aligned with headers: a field name or ''. Each field is used at most once.
  function guessMapping(headers) {
    const rules = [
      ['simSubs', /simul|\bsim\b|sim[\s_-]?sub/],
      ['maxPoems', /^max|max.*(poem|piece|work|submission)|poem.*limit|limit|how many/],
      ['opens', /open|start|begin/],
      ['closes', /clos|deadline|\bend\b|due/],
      ['fee', /fee|cost|price/],
      ['url', /url|website|web site|link|site|guidelines|submission page/],
      ['notes', /note|comment|description|about/],
      ['name', /^name$|journal|magazine|market|publication|press|venue|title|publisher|submitted to/],
    ];
    const mapping = headers.map(() => '');
    const used = new Set();
    headers.forEach((h, i) => {
      const t = String(h).toLowerCase().trim();
      for (const [field, re] of rules) {
        if (!used.has(field) && re.test(t)) { mapping[i] = field; used.add(field); break; }
      }
    });
    return mapping;
  }

  const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  // Reads the date formats people actually type. Numbers are read the US way (month first),
  // unless the first number can only be a day. A date with no year means the next time it comes around.
  function parseFlexibleDate(raw, today) {
    const t = String(raw == null ? '' : raw).trim().replace(/\s+/g, ' ');
    if (!t) return '';
    today = today || todayLocal();
    const p2 = (n) => String(n).padStart(2, '0');
    const mk = (y, mo, d) => { const x = y + '-' + p2(mo) + '-' + p2(d); return isDate(x) ? x : ''; };
    const yearless = (mo, d) => {
      const y = Number(today.slice(0, 4));
      const thisYear = mk(y, mo, d);
      if (thisYear && thisYear >= today) return thisYear;
      return mk(y + 1, mo, d) || thisYear;
    };
    let m;
    if ((m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ].*)?$/))) return mk(+m[1], +m[2], +m[3]);
    if ((m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/))) {
      const y = +m[3] < 100 ? 2000 + +m[3] : +m[3];
      return mk(y, +m[1], +m[2]) || mk(y, +m[2], +m[1]);
    }
    const mon = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
    if ((m = t.match(new RegExp('^' + mon + ' (\\d{1,2})(?:st|nd|rd|th)?(?:,? (\\d{4}))?$', 'i')))) {
      return m[3] ? mk(+m[3], MONTHS[m[1].toLowerCase()], +m[2]) : yearless(MONTHS[m[1].toLowerCase()], +m[2]);
    }
    if ((m = t.match(new RegExp('^(\\d{1,2})(?:st|nd|rd|th)? ' + mon + '(?:,? (\\d{4}))?$', 'i')))) {
      return m[3] ? mk(+m[3], MONTHS[m[2].toLowerCase()], +m[1]) : yearless(MONTHS[m[2].toLowerCase()], +m[1]);
    }
    return '';
  }
  function parseFee(raw) {
    const t = String(raw == null ? '' : raw).trim();
    if (!t) return null;
    if (/^(free|no fee|none|n\/a|nil)$/i.test(t) || /\bfree\b/i.test(t)) return 0;
    const m = t.replace(/,/g, '').match(/\d+(?:\.\d+)?/);
    return m ? Number(m[0]) : null;
  }
  function parseMaxPoems(raw) {
    const t = String(raw == null ? '' : raw).trim();
    const range = t.match(/(\d+)\s*(?:-|to|–)\s*(\d+)/i);
    if (range) return Math.max(Number(range[1]), Number(range[2]));
    const one = t.match(/\d+/);
    return one && Number(one[0]) > 0 ? Number(one[0]) : null;
  }
  function parseSim(raw) {
    const t = String(raw == null ? '' : raw).trim().toLowerCase();
    if (!t) return 'unknown';
    if (/\b(no|not|n|false|never|disallowed|prohibited|don't|do not)\b/.test(t)) return 'no';
    if (/\b(yes|y|true|ok|okay|allowed|accepted|accept|welcome|fine)\b/.test(t)) return 'yes';
    return 'unknown';
  }
  function cleanUrl(raw) {
    const t = String(raw == null ? '' : raw).trim();
    if (!t || /\s/.test(t)) return '';
    if (/^https?:\/\//i.test(t)) return t;
    return /^[\w-]+(\.[\w-]+)+(\/.*)?$/.test(t) ? 'https://' + t : '';
  }
  const urlKey = (u) => String(u || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');

  // Turns parsed rows into journals ready to add, with a status per row:
  // 'new', 'duplicate' (already tracked, or repeated in the file) or 'skip' (no name).
  function buildImport(parsed, mapping, existing, today) {
    today = today || todayLocal();
    const names = new Set(existing.map((j) => j.name.trim().toLowerCase()));
    const urls = new Set(existing.map((j) => urlKey(j.url)).filter(Boolean));
    return parsed.rows.map((r, i) => {
      const get = (f) => { const c = mapping.indexOf(f); return c < 0 ? '' : String(r[c] || '').trim(); };
      const problems = [], extra = [];
      const name = get('name');
      const rawUrl = get('url'), url = cleanUrl(rawUrl);
      if (rawUrl && !url) { problems.push('Could not use the web address "' + rawUrl + '".'); extra.push('Website: ' + rawUrl); }
      const rawO = get('opens'), rawC = get('closes');
      let opens = parseFlexibleDate(rawO, today), closes = parseFlexibleDate(rawC, today);
      if (rawO && !opens) { problems.push('Could not read the open date "' + rawO + '".'); extra.push('Opens: ' + rawO); }
      if (rawC && !closes) { problems.push('Could not read the close date "' + rawC + '".'); extra.push('Closes: ' + rawC); }
      let repeat = 'none';
      const noYear = (t) => t && !/\b\d{4}\b/.test(t) && !/^\d{1,2}[-/.]\d{1,2}[-/.]\d{2}$/.test(t);
      if (opens && closes && noYear(rawO) && noYear(rawC)) {
        // "Sep 1 to Nov 30" with no years: a yearly window. The close date is the next one coming,
        // and the open date is the most recent one on or before it.
        let o = addYears(opens, Number(closes.slice(0, 4)) - Number(opens.slice(0, 4)));
        if (o > closes) o = addYears(o, -1);
        opens = o;
        repeat = 'yearly';
      } else if (opens && closes && closes < opens) {
        const bumped = addYears(closes, 1);
        if (daysBetween(opens, bumped) <= 400) closes = bumped;
        else { problems.push('The close date is before the open date, so it was left blank.'); extra.push('Closes: ' + rawC); closes = ''; }
      }
      const notes = [get('notes')].concat(extra).filter(Boolean).join('\n');
      const journal = normalizeJournal({
        id: uid(), name, url, opens, closes, repeat, fee: parseFee(get('fee')), maxPoems: parseMaxPoems(get('maxPoems')),
        simSubs: parseSim(get('simSubs')), notes,
      });
      let status = 'new', reason = '';
      if (!name) { status = 'skip'; reason = 'No name.'; }
      else if (names.has(name.toLowerCase()) || (url && urls.has(urlKey(url)))) { status = 'duplicate'; reason = 'Already in your journals.'; }
      if (status === 'new') { names.add(name.toLowerCase()); if (url) urls.add(urlKey(url)); }
      return { line: i + 2, include: status === 'new', status, reason, problems, journal };
    });
  }
  function applyImport(data, rows) {
    let added = 0;
    for (const r of rows) {
      if (r.include && r.status !== 'skip' && r.journal.name) { data.journals.push(r.journal); added++; }
    }
    return added;
  }

  // ---------- importing past submissions from a CSV ----------
  const SUB_FIELDS = ['journal', 'poems', 'sentDate', 'status', 'replyKind', 'responseDate', 'fee', 'notes'];
  function guessSubMapping(headers) {
    const rules = [
      ['replyKind', /(kind|type|tier) of (reply|rejection|response|decline)|(reply|rejection|response|decline) (kind|type|tier)/],
      ['status', /status|result|outcome|^response$|^decision$/],
      ['responseDate', /(response|reply|replied|decision|returned|heard).*(date|on)|date.*(response|reply|decision|heard)|responded/],
      ['sentDate', /sent|submitted|submission date|^date$|date sub/],
      ['fee', /fee|cost|paid/],
      ['notes', /note|comment/],
      ['poems', /title|piece|poem|work/],
      ['journal', /journal|magazine|market|publication|venue|press|publisher|outlet|where|^name$/],
    ];
    const mapping = headers.map(() => '');
    const used = new Set();
    headers.forEach((h, i) => {
      const t = String(h).toLowerCase().trim();
      for (const [field, re] of rules) {
        if (!used.has(field) && re.test(t)) { mapping[i] = field; used.add(field); break; }
      }
    });
    return mapping;
  }
  // Which kind of file it looks like, from its headings: 'submissions' or 'journals'.
  function guessImportKind(headers) {
    const m = guessSubMapping(headers);
    return m.includes('poems') && (m.includes('status') || m.includes('sentDate')) ? 'submissions' : 'journals';
  }
  function parseSubStatus(raw) {
    const t = String(raw == null ? '' : raw).trim().toLowerCase();
    if (!t || /pend|sent|submitted|waiting|in progress|received|open|out|under review|in review/.test(t)) return { status: 'pending', silent: false, known: true };
    if (/never|lost|no response|no reply|ghost|unanswered|expired|presumed/.test(t)) return { status: 'withdrawn', silent: true, known: true };
    if (/withdr|pulled/.test(t)) return { status: 'withdrawn', silent: false, known: true };
    if (/accept|publish|taken|yes/.test(t)) return { status: 'accepted', silent: false, known: true };
    if (/reject|declin|pass|no thank|not for us|form/.test(t)) return { status: 'rejected', silent: false, known: true, kind: parseReplyKind(t) };
    return { status: 'pending', silent: false, known: false };
  }
  // "Rejection (personal)", "form rejection", "encouraging", "invited to resubmit": what trackers call them.
  function parseReplyKind(raw) {
    const t = String(raw == null ? '' : raw).trim().toLowerCase();
    if (/invit|resubmit|re-submit|see more|send (more|again)|asked for more|revise/.test(t)) return 'invited';
    if (/personal|encourag|higher|tiered|champagne|near miss|close call|shortlist|kind note/.test(t)) return 'personal';
    return /\bform\b|standard|boilerplate/.test(t) ? 'form' : '';
  }
  function splitTitles(raw) {
    return String(raw == null ? '' : raw)
      .split(/\s*(?:;|\||\n|\s\/\s)\s*/)
      .map((t) => t.trim().replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim())
      .filter(Boolean)
      .slice(0, 30);
  }
  const subKey = (journalName, sentDate, titles) => journalName.trim().toLowerCase() + '|' + sentDate + '|' + titles.map((t) => t.toLowerCase()).sort().join('/');
  function buildSubImport(parsed, mapping, data, today) {
    today = today || todayLocal();
    const seen = new Set();
    for (const s of data.submissions) {
      const j = journalById(data, s.journalId);
      if (!j) continue;
      seen.add(subKey(j.name, s.sentDate, s.poemIds.map((id) => (poemById(data, id) || { title: '' }).title)));
    }
    const haveJ = new Set(data.journals.map((j) => j.name.trim().toLowerCase()));
    const haveP = new Set(data.poems.map((p) => p.title.trim().toLowerCase()));
    return parsed.rows.map((r, i) => {
      const get = (f) => { const c = mapping.indexOf(f); return c < 0 ? '' : String(r[c] || '').trim(); };
      const problems = [], extra = [];
      const journalName = get('journal');
      const titles = splitTitles(get('poems'));
      const rawSent = get('sentDate'), rawResp = get('responseDate');
      const sentDate = parseFlexibleDate(rawSent, today);
      let responseDate = parseFlexibleDate(rawResp, today);
      if (rawSent && !sentDate) { problems.push('Could not read the date sent "' + rawSent + '".'); extra.push('Sent: ' + rawSent); }
      if (rawResp && !responseDate) { problems.push('Could not read the reply date "' + rawResp + '".'); extra.push('Reply: ' + rawResp); }
      const st = parseSubStatus(get('status'));
      if (!st.known) { problems.push('Could not tell the status "' + get('status') + '", so it comes in as waiting.'); extra.push('Status: ' + get('status')); }
      if (st.silent) extra.push('Marked as never answered in the import.');
      if (st.status === 'pending') responseDate = '';
      const notes = [get('notes')].concat(extra).filter(Boolean).join('\n');
      const sub = { sentDate, status: st.status, replyKind: st.status === 'rejected' ? parseReplyKind(get('replyKind')) || st.kind || '' : '', responseDate, feePaid: parseFee(get('fee')), notes };
      let status = 'new', reason = '';
      if (!journalName || !titles.length) { status = 'skip'; reason = !journalName ? 'No journal.' : 'No poem titles.'; }
      else {
        const key = subKey(journalName, sentDate, titles);
        if (seen.has(key)) { status = 'duplicate'; reason = 'Already in your submissions.'; }
        else seen.add(key);
      }
      return {
        line: i + 2, include: status === 'new', status, reason, problems, journalName, titles, sub,
        newJournal: !!journalName && !haveJ.has(journalName.toLowerCase()),
        newPoems: titles.filter((t) => !haveP.has(t.toLowerCase())),
      };
    });
  }
  function applySubImport(data, rows) {
    const res = { submissions: 0, journals: 0, poems: 0 };
    const jByName = new Map(data.journals.map((j) => [j.name.trim().toLowerCase(), j]));
    const pByTitle = new Map(data.poems.map((p) => [p.title.trim().toLowerCase(), p]));
    for (const r of rows) {
      if (!r.include || r.status === 'skip') continue;
      let j = jByName.get(r.journalName.toLowerCase());
      if (!j) { j = normalizeJournal({ id: uid(), name: r.journalName }); data.journals.push(j); jByName.set(r.journalName.toLowerCase(), j); res.journals++; }
      const ids = r.titles.map((t) => {
        let p = pByTitle.get(t.toLowerCase());
        if (!p) { p = normalizePoem({ id: uid(), title: t, status: 'ready' }); data.poems.push(p); pByTitle.set(t.toLowerCase(), p); res.poems++; }
        return p.id;
      });
      data.submissions.push(normalizeSubmission(Object.assign({ id: uid(), poemIds: ids, journalId: j.id }, r.sub)));
      res.submissions++;
    }
    return res;
  }

  function toEntriesCSV(data) {
    const header = ['Date sent', 'Press or contest', 'Manuscript', 'Status', 'Deadline', 'Response date', 'Days to response', 'Entry fee', 'Fee paid', 'Notes'];
    const rows = arr(data.entries)
      .slice()
      .sort((a, b) => (b.sentDate || b.deadline || '').localeCompare(a.sentDate || a.deadline || ''))
      .map((e) => {
        const m = manuscriptById(data, e.manuscriptId);
        const wait = !isActiveEntry(e) && e.status !== 'planned' && e.sentDate && e.responseDate ? daysBetween(e.sentDate, e.responseDate) : '';
        return [e.sentDate, e.name, m ? m.title : '(deleted manuscript)', e.status, e.deadline, e.responseDate, wait, e.fee === null ? '' : e.fee, e.feePaid === null ? '' : e.feePaid, e.notes];
      });
    return [header].concat(rows).map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }

  // Acknowledgments-style list: one line per accepted or published poem.
  function publishedList(data) {
    const items = [];
    for (const poem of data.poems) {
      const pl = placement(data, poem.id);
      if (!pl) continue;
      if (pl.kind === 'submission') {
        const r = normalizeRights(poem.rights);
        const when = r.issue || (r.pubDate || pl.sub.responseDate || '').slice(0, 4);
        items.push({ title: poem.title, where: pl.journal ? pl.journal.name : '', when });
      } else {
        items.push({ title: poem.title, where: poem.publishedWhere, when: poem.publishedDate });
      }
    }
    items.sort((a, b) => a.title.localeCompare(b.title));
    const text = items
      .map((i) => '"' + i.title + '"' + (i.where ? ', ' + i.where : '') + (i.when ? ' (' + i.when + ')' : '') + '.')
      .join('\n');
    return { items, text };
  }

  return {
    POEM_STATUSES, SUB_STATUSES, SIM_VALUES, REPEATS, MS_KINDS, ENTRY_STATUSES, IMPORT_FIELDS, SUB_FIELDS, YN, RIGHTS_KINDS, THEMES,
    uid, isDate, daysBetween, addDays, addYears, todayLocal,
    emptyData, normalize, normalizePoem, normalizeJournal, normalizeSubmission, normalizeManuscript, normalizeEntry, normalizeSettings, normalizeRights,
    poemById, journalById, manuscriptById, entryById, activePoemIds, acceptedPoemIdsOf, placement, pendingSubsFor, poemState,
    REPLY_KINDS, replyLabel, encouragement, encouragers, snoozeEncouragement, warmText, warmPlan, bellHelps, parseReplyKind,
    withdrawAlerts, acceptSubmission, setSubmissionStatus, withdrawPoem, removePoem, removeJournal,
    isRecurring, windowsFrom, currentWindow, windowsText, parseWindowsText,
    feeItems, budgetFor, budgetSummary, budgetYear, budgetCheck, setBudget, monthName, addMonths,
    expectedReply, queryReminders, markQueried, snoozeQuery,
    suggestedCredit, rightsReminders,
    normalizeDirEntry, loadDirectory, pickDirectory, dirToJournal, dirState, journalState, searchDirectory, dirIsStale, searchLinks,
    FOCUS, FIND_WHEN, FIND_SORTS, fitsPoem, focusLabel, normalizeFindOpts, findFilterCount, saveFind, removeFind,
    poemMatches, dirChanges, applyDirChanges, dismissDirChanges, parseGuidelines, journalFromGuidelines, htmlToText,
    guessSubMapping, guessImportKind, parseSubStatus, splitTitles, buildSubImport, applySubImport,
    entriesFor, isActiveEntry, manuscriptState, manuscriptSummary, manuscriptWarnings, checkEntry, entryAlerts, setEntryStatus, removeManuscript,
    poemOutcome, poemHistory, nextTargets,
    VIA, SPACINGS, FILE_RULES, LETTER_PLACES, FILE_TYPES, normalizeRules, hasRules, rulesFor, rulesInWords, limitsInWords, dirEntryFor, periodText,
    DEFAULT_LETTER, LETTER_FIELDS, normalizeKit, kitReady, saveKit, pickBio, wordCount, titleList, buildLetter, fileNames, outElsewhere, sendChecklist,
    withdrawals, withdrawNote, markWithdrawn, checkBatch, logBatch, planMonth, planDefaultMonth, normalizePlanPrefs, savePlanPrefs,
    vaultPath, normalizeVault, saveVault, noteTitle, noteLink, countLines, poemBody, inlineRuns, packetStyle, buildPacket, packetText, docxBytes, docxBase64, vaultNews, followNotes, markNotesSeen, folderStage, noteStage, stageFolders, stageChange, normalizePoemFolders, guessNoteFolder, matchNotes, applyNotes,
    SEASONS, minPoemsFor, issueSeasons, poemFit, groupById, saveGroup, removeGroup, groupReport,
    checkSubmission, upcomingDeadlines, windowAlerts, openNow, staleSubmissions, stats,
    journalStats, responseBuckets, spend,
    snapshot, restoreSnapshot, restoreBackup, createHistory, historyRecord, historyUndo, historyRedo,
    backupReminder, markBackupDownloaded, snoozeBackupReminder,
    parseCSV, guessMapping, parseFlexibleDate, parseFee, parseMaxPoems, parseSim, cleanUrl, buildImport, applyImport,
    toICS, toCSV, toEntriesCSV, publishedList,
  };
});
