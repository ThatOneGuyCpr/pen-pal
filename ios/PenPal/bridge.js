/*
 * Pen Pal for iPhone: the bridge between the Swift screens and public/logic.js.
 * The rules all live in logic.js (shared with the Windows app). This file only calls them,
 * keeps the open document, and shapes results for each screen. Every function that the
 * Swift side reads returns a JSON string. Dates are "YYYY-MM-DD". Poem text is never stored.
 */
(function (g) {
  'use strict';
  const L = g.Logic;
  let DOC = L.emptyData();
  let DIR = { checked: '', journals: [] };
  let HIST = L.createHistory(50);
  const PP = {};
  const out = (v) => JSON.stringify(v);
  const META = ['rev', 'saveId', 'savedOn', 'savedAt', 'lineage'];

  // ---------- words ----------
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const DAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  function fmt(d, today) {
    if (!d) return '';
    const s = MON[Number(d.slice(5, 7)) - 1] + ' ' + Number(d.slice(8, 10));
    return today && d.slice(0, 4) !== today.slice(0, 4) ? s + ', ' + d.slice(0, 4) : s;
  }
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
  const money = (n) => '$' + (Number.isInteger(n) ? n : n.toFixed(2));
  function until(n) { return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : 'In ' + n + ' days'; }
  function left(n) { return n === 0 ? 'Last day' : n === 1 ? '1 day left' : n + ' days left'; }
  function titlesOf(ids) {
    const t = ids.map((id) => L.poemById(DOC, id)).filter(Boolean).map((p) => p.title);
    return t.length ? t.join(', ') : 'No poems';
  }
  const jname = (id) => { const j = L.journalById(DOC, id); return j ? j.name : '(deleted journal)'; };
  function savedLabel(m) {
    if (!m || !m.savedAt) return '';
    const t = new Date(m.savedAt);
    if (isNaN(t)) return '';
    const h = t.getHours(), mm = String(t.getMinutes()).padStart(2, '0');
    const time = ((h + 11) % 12 + 1) + ':' + mm + (h < 12 ? ' AM' : ' PM');
    return (m.savedOn ? 'on ' + m.savedOn + ', ' : '') + MON[t.getMonth()] + ' ' + t.getDate() + ' at ' + time;
  }

  // Where a journal stands today, for lists and cards.
  function status(j, today) {
    if (j.alwaysOpen) return { kind: 'always', line: 'Open all year', chip: '', tone: 'gray', open: true };
    const w = L.currentWindow(j, today);
    if (!w.opens && !w.closes) return { kind: 'unknown', line: 'No reading dates yet', chip: '', tone: 'gray', open: false };
    const opened = !w.opens || w.opens <= today;
    if (opened && w.closes && w.closes >= today) {
      const n = L.daysBetween(today, w.closes);
      return { kind: 'open', line: 'Open, closes ' + fmt(w.closes, today), chip: left(n), tone: n <= 14 ? 'red' : 'gray', open: true, daysLeft: n, closes: w.closes, opens: w.opens };
    }
    if (opened && !w.closes) return { kind: 'open', line: 'Open', chip: '', tone: 'gray', open: true, daysLeft: null };
    if (w.opens > today) {
      const n = L.daysBetween(today, w.opens);
      const len = w.closes ? L.daysBetween(w.opens, w.closes) + 1 : 0;
      return { kind: 'soon', line: 'Opens ' + fmt(w.opens, today) + (len ? ' for ' + plural(len, 'day') : ''), chip: until(n), tone: n <= 30 ? 'blue' : 'gray', open: false, daysUntil: n, opens: w.opens, closes: w.closes };
    }
    return { kind: 'closed', line: 'Closed since ' + fmt(w.closes, today), chip: '', tone: 'gray', open: false };
  }
  const reminderDates = (journalId, today) =>
    PP._plan(today, 120, []).filter((a) => a.journalId === journalId).map((a) => fmt(a.fire, today));

  // ---------- the document ----------
  // Loading a file (at start, or another device's save) starts undo over: undoing must never bring back
  // what the other device changed.
  PP.load = (json) => { DOC = L.normalize(JSON.parse(json)); HIST = L.createHistory(50); return out(PP._meta(DOC)); };
  PP.fresh = () => { DOC = L.emptyData(); HIST = L.createHistory(50); return out(PP._meta(DOC)); };

  // ---------- undo (logic.js's history; snapshots leave the save chain alone) ----------
  PP.checkpoint = (label) => { L.historyRecord(HIST, L.snapshot(DOC), label || ''); return true; };
  PP.undo = () => {
    const e = L.historyUndo(HIST, L.snapshot(DOC));
    if (!e) return out(null);
    DOC = L.restoreSnapshot(e.json, DOC);
    return out({ label: e.label });
  };
  PP.redo = () => {
    const e = L.historyRedo(HIST, L.snapshot(DOC));
    if (!e) return out(null);
    DOC = L.restoreSnapshot(e.json, DOC);
    return out({ label: e.label });
  };
  PP.dropCheckpoint = () => { HIST.past.pop(); return true; };  // the change did nothing after all
  PP.history = () => out({ undo: HIST.past.length ? HIST.past[HIST.past.length - 1].label : '', redo: HIST.future.length ? HIST.future[HIST.future.length - 1].label : '' });
  PP.json = () => JSON.stringify(DOC);
  PP._meta = (d) => ({ rev: Number(d.rev) || 0, saveId: String(d.saveId || ''), savedOn: String(d.savedOn || ''), savedAt: String(d.savedAt || ''), lineage: Array.isArray(d.lineage) ? d.lineage : [] });
  PP.meta = () => out(PP._meta(DOC));
  PP.metaOf = (json) => out(PP._meta(JSON.parse(json)));
  // A save on top of `base` (the file as it is now): the same chain the Windows app keeps.
  PP.stamp = (baseJSON, machine, nowISO, newId) => {
    const b = PP._meta(JSON.parse(baseJSON));
    DOC.lineage = b.lineage.filter((x) => typeof x === 'string').concat(b.saveId ? [b.saveId] : []).slice(-50);
    DOC.saveId = newId;
    DOC.savedOn = machine;
    DOC.savedAt = nowISO;
    DOC.rev = b.rev + 1;
    return JSON.stringify(DOC);
  };
  // Take the content of another version (this iPhone's last save, or a second copy) and save it on top of `base`.
  PP.adopt = (json, baseJSON, machine, nowISO, newId) => {
    const raw = JSON.parse(json);
    for (const k of META) delete raw[k];
    DOC = L.normalize(raw);
    return PP.stamp(baseJSON, machine, nowISO, newId);
  };
  PP.buildsOn = (json, saveId) => {
    const m = PP._meta(JSON.parse(json));
    return !saveId || m.saveId === saveId || m.lineage.indexOf(saveId) >= 0;
  };
  PP.summary = (json) => {
    const d = JSON.parse(json);
    const n = (k) => (Array.isArray(d[k]) ? d[k].length : 0);
    const m = PP._meta(d);
    return out({ journals: n('journals'), poems: n('poems'), submissions: n('submissions'), saved: savedLabel(m),
      counts: plural(n('journals'), 'journal') + ', ' + plural(n('poems'), 'poem') + ', ' + plural(n('submissions'), 'submission') });
  };
  PP.loadDirectory = (json) => { DIR = L.loadDirectory(JSON.parse(json)); return DIR.journals.length; };

  // ---------- settings ----------
  PP.settings = (today) => {
    const s = L.normalizeSettings(DOC.settings);
    return out({ theme: s.theme, notifyDays: s.notifyDays, deskDays: s.deskDays, followUpDays: s.followUpDays, budget: L.budgetFor(s, today.slice(0, 7)) });
  };
  PP.setSetting = (key, valueJSON) => {
    const patch = {};
    patch[key] = JSON.parse(valueJSON);
    DOC.settings = L.normalizeSettings(Object.assign({}, DOC.settings, patch));
    return true;
  };

  // ---------- Desk ----------
  PP.desk = (today) => {
    const t = new Date(today + 'T12:00:00');
    const needs = [];
    // One card per journal still holding taken work; subId carries the key the note and "I sent it" use.
    for (const w of L.withdrawals(DOC, DIR)) {
      const one = w.poems.length === 1;
      needs.push({ id: 'w-' + w.sub.id, kind: 'withdraw', label: 'Withdraw', subId: 's:' + w.sub.id, poemId: '',
        text: w.poems.map((p) => '"' + p.title + '"').join(', ') + (one ? ' was' : ' were') + ' accepted ' + w.placedAt.map((x) => (x === 'elsewhere' ? x : 'by ' + x)).join(' and ') + '. ' +
          (w.journal ? w.journal.name : 'A deleted journal') + ' still has ' + (one ? 'it' : 'them') + '.' });
    }
    for (const a of L.entryAlerts(DOC)) {
      for (const e of a.entries) {
        needs.push({ id: 'e-' + e.id, kind: 'withdraw', label: 'Withdraw', subId: 'e:' + e.id, poemId: '',
          text: '"' + a.manuscript.title + '" was accepted by ' + a.acceptedAt + '. ' + e.name + ' still has it.' });
      }
    }
    for (const x of L.queryReminders(DOC, today)) {
      const why = x.queried ? 'You followed up on ' + fmt(x.queried, today) + ' and have not heard back.'
        : x.basis === 'history' ? 'Your past answers from them took about ' + x.expected + ' days.'
          : x.basis === 'journal' ? 'They usually answer in about ' + x.expected + ' days.'
            : 'That is past the ' + x.expected + ' days you set for following up.';
      needs.push({ id: 'q-' + x.sub.id, kind: 'followup', label: 'Follow up', subId: x.sub.id, poemId: '',
        text: (x.journal ? x.journal.name : 'A deleted journal') + ' has had ' + titlesOf(L.activePoemIds(x.sub)) + ' for ' + x.waiting + ' days. ' + why });
    }
    for (const x of L.rightsReminders(DOC, today)) {
      needs.push({ id: 'r-' + x.poem.id, kind: 'reprint', label: 'Reprint', subId: '', poemId: x.poem.id,
        text: '"' + x.poem.title + '" comes out of its exclusive period on ' + fmt(x.date, today) + '. After that you can offer it as a reprint.' });
    }
    for (const x of L.encouragers(DOC, today).filter((y) => y.due)) {
      needs.push({ id: 'a-' + x.sub.id, kind: 'again', label: 'Send again', subId: x.sub.id, poemId: '', journalId: x.journal.id,
        text: x.journal.name + ' ' + L.warmText(x) + '. ' + (x.unknown ? 'Pen Pal does not know when they read next, so look at their page.' : x.closes ? 'They are open until ' + fmt(x.closes, today) + '.' : 'They read all year.') +
          (x.sub.notes ? ' You noted: ' + x.sub.notes : '') });
    }
    const card = (j, st, detail) => ({ id: j.id, name: j.name, detail, chip: st.chip, tone: st.tone, notify: j.notify });
    const closing = [], open = [], opening = [];
    for (const o of L.openNow(DOC, today)) {
      const st = status(o.journal, today);
      const j = o.journal;
      const bits = [];
      if (j.fee === 0) bits.push('Free'); else if (j.fee) bits.push(money(j.fee) + ' fee');
      if (j.maxPoems) bits.push('up to ' + plural(j.maxPoems, 'poem'));
      if (j.pays === 'yes') bits.push('pays');
      if (st.daysLeft !== null && st.daysLeft !== undefined && st.daysLeft <= 14) {
        closing.push(card(j, st, 'Closes ' + fmt(o.closes, today) + '.' + (bits.length ? ' ' + bits.join(', ').replace(/^./, (c) => c.toUpperCase()) + '.' : '')));
      } else {
        open.push(card(j, st, (o.closes ? 'Until ' + fmt(o.closes, today) + '.' : 'Open all year.') + (j.maxPoems ? ' Up to ' + plural(j.maxPoems, 'poem') + '.' : '')));
      }
    }
    const seen = new Set();
    const s = L.normalizeSettings(DOC.settings);
    for (const e of L.upcomingDeadlines(DOC, today, s.deskDays)) {
      if (e.kind !== 'opens' || seen.has(e.journal.id)) continue;
      seen.add(e.journal.id);
      const st = status(e.journal, today);
      const w = L.currentWindow(e.journal, today);
      const rem = e.journal.notify ? reminderDates(e.journal.id, today)[0] : '';
      opening.push(card(e.journal, st, 'Opens ' + fmt(e.date, today) + (w.closes ? ', closes ' + fmt(w.closes, today) : '') + '.' + (rem ? ' Reminder on ' + rem + '.' : '')));
    }
    const waiting = DOC.submissions.filter((x) => x.status === 'pending')
      .sort((a, b) => (a.sentDate || '').localeCompare(b.sentDate || ''))
      .map((x) => ({ subId: x.id, journal: jname(x.journalId), titles: titlesOf(L.activePoemIds(x)),
        line: x.sentDate ? 'Sent ' + fmt(x.sentDate, today) + ', ' + plural(L.daysBetween(x.sentDate, today), 'day') + ' ago' : 'Sent' }));
    const ym = today.slice(0, 7);
    const b = L.budgetSummary(DOC, ym);
    const fees = { label: 'Fees in ' + MONTH[Number(ym.slice(5, 7)) - 1], spent: money(b.spent),
      budget: b.budget === null ? '' : money(b.budget), left: b.left === null ? '' : b.left >= 0 ? money(b.left) + ' left' : money(-b.left) + ' over', over: b.left !== null && b.left < 0 };
    return out({ dateLabel: DAY[t.getDay()] + ', ' + fmt(today), needs, closing, opening, open, waiting, fees,
      empty: !DOC.journals.length, noPoems: !DOC.poems.length });
  };

  // ---------- journals ----------
  // An encouraging no you have not followed up on: "Asked to see more".
  const warmNow = (id) => { const w = L.encouragement(DOC, id); return w && !w.used ? w : null; };
  const warmChip = (id) => { const w = warmNow(id); return w ? L.replyLabel(w.kind) : ''; };
  PP.journals = (today, filter, q) => {
    const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
    const rank = { open: 0, soon: 1, always: 2, closed: 3, unknown: 4 };
    const items = DOC.journals.map((j) => ({ j, st: status(j, today) }))
      .filter(({ j, st }) => {
        const hay = (j.name + ' ' + j.notes).toLowerCase();
        if (words.some((w) => !hay.includes(w))) return false;
        if (filter === 'open' && !st.open) return false;
        if (filter === 'bells' && !j.notify) return false;
        if (filter === 'pays' && j.pays !== 'yes') return false;
        return true;
      })
      .sort((a, b) => rank[a.st.kind] - rank[b.st.kind] || (a.st.daysLeft ?? a.st.daysUntil ?? 0) - (b.st.daysLeft ?? b.st.daysUntil ?? 0) || a.j.name.localeCompare(b.j.name))
      .map(({ j, st }) => ({ id: j.id, name: j.name, line: st.line, chip: st.chip, tone: st.tone, pays: j.pays === 'yes', notify: j.notify, always: j.alwaysOpen, warm: warmChip(j.id) }));
    return out({ items, count: DOC.journals.length });
  };
  const YNW = { yes: 'Yes', no: 'No', unknown: 'Not noted' };
  PP.journal = (id, today) => {
    const j = L.journalById(DOC, id);
    if (!j) return out(null);
    const st = status(j, today);
    // Reading periods drawn on this year's calendar.
    const y = today.slice(0, 4);
    const yearLen = L.daysBetween(y + '-01-01', (Number(y) + 1) + '-01-01');
    const pos = (d) => Math.max(0, Math.min(1, L.daysBetween(y + '-01-01', d) / yearLen));
    let bars = [], periodsText = '', title = 'Reading period';
    if (L.isRecurring(j)) {
      title = 'Reading periods, every year';
      const temps = [{ opens: j.opens.slice(5), closes: j.closes.slice(5) }].concat(j.extraWindows);
      const seen = new Set();
      const uniq = temps.filter((w) => (seen.has(w.opens + w.closes) ? false : seen.add(w.opens + w.closes))).sort((a, b) => a.opens.localeCompare(b.opens));
      for (const w of uniq) {
        const o = y + '-' + w.opens, c = y + '-' + w.closes;
        if (c >= o) bars.push({ start: pos(o), width: Math.max(0.01, pos(c) - pos(o) + 1 / yearLen) });
        else { bars.push({ start: pos(o), width: 1 - pos(o) }); bars.push({ start: 0, width: pos(c) + 1 / yearLen }); }
      }
      periodsText = L.windowsText(uniq) + '.';
      if (uniq.length > 1) title += ', ' + uniq.length + ' windows';
    } else if (j.opens || j.closes) {
      const o = j.opens || y + '-01-01', c = j.closes || y + '-12-31';
      if (c >= y + '-01-01' && o <= y + '-12-31') bars.push({ start: pos(o < y + '-01-01' ? y + '-01-01' : o), width: Math.max(0.01, pos(c) - pos(o < y + '-01-01' ? y + '-01-01' : o)) });
      periodsText = (j.opens ? fmt(j.opens, today) : 'Open') + ' to ' + (j.closes ? fmt(j.closes, today) : 'no end date') + '.';
    }
    const exp = L.expectedReply(DOC, j);
    const facts = [
      { label: 'Usual reply', value: exp.basis === 'default' ? 'Not noted' : 'About ' + exp.days + ' days' },
      { label: 'Pays', value: YNW[j.pays] },
      { label: 'Sent elsewhere too', value: { yes: 'Allowed', no: 'Not allowed', unknown: 'Not noted' }[j.simSubs] },
      { label: 'Fee', value: j.fee === 0 ? 'Free' : j.fee ? money(j.fee) : 'Not noted' },
      { label: 'Poems at a time', value: j.maxPoems ? cap(minText(j, L.dirEntryFor(DIR, j))) + j.maxPoems : 'Not noted' },
      { label: 'Reprints', value: YNW[j.reprints] },
    ];
    const rem = j.notify ? reminderDates(j.id, today) : [];
    const subs = DOC.submissions.filter((s) => s.journalId === j.id).sort((a, b) => (b.sentDate || '').localeCompare(a.sentDate || ''))
      .map((s) => ({ id: s.id, titles: titlesOf(s.poemIds), line: (s.sentDate ? 'Sent ' + fmt(s.sentDate, today) : 'Sent') + ', ' + STATUS_WORD[s.status].toLowerCase() + (s.replyKind ? '. ' + L.replyLabel(s.replyKind) : '') }));
    const w = warmNow(j.id);
    const form = { id: j.id, name: j.name, url: j.url, opens: j.opens, closes: j.closes, yearly: j.repeat === 'yearly', always: j.alwaysOpen, notify: j.notify,
      replyDays: j.replyDays ? String(j.replyDays) : '', pays: j.pays, reprints: j.reprints, fee: j.fee === null ? '' : String(j.fee),
      maxPoems: j.maxPoems ? String(j.maxPoems) : '', minPoems: j.minPoems ? String(j.minPoems) : '', editor: j.editor, why: j.why, simSubs: j.simSubs, notes: j.notes, extra: L.windowsText(j.extraWindows), rules: rulesForm(j.rules) };
    const entry = L.dirEntryFor(DIR, j);
    return out({ id: j.id, name: j.name, url: j.url, notes: j.notes, notify: j.notify, always: j.alwaysOpen, line: st.line, chip: st.chip || st.line, tone: st.tone,
      hasDates: bars.length > 0, bars, todayPos: pos(today), periodsTitle: title, periodsText,
      facts, rules: ruleRows(L.rulesFor(j, entry)), dirRules: L.rulesInWords(entry && entry.rules).map((x) => x[1]).join('; '), warm: w ? L.warmText(w).replace(/^./, (c) => c.toUpperCase()) + '.' : '', remindText: rem.length ? rem.slice(0, 3).join(' and ') + ', 9 AM' : '', subs, form, open: st.open });
  };
  // Format rules as the form's text fields, and as label and value rows to read.
  const cap = (t) => t.replace(/^./, (c) => c.toUpperCase());
  const minText = (j, e) => { const n = L.minPoemsFor(j, e); return n && j.maxPoems !== n ? n + ' to ' : 'up to '; };
  const RULE_KEYS = ['via', 'sendTo', 'subject', 'font', 'size', 'spacing', 'files', 'blind', 'nameOnPages', 'letterIn', 'bioWords', 'maxPages', 'pagesPerPoem', 'maxLines', 'short', 'issues', 'withdraw', 'other'];
  function rulesForm(rules) {
    const r = L.normalizeRules(rules), f = { types: r.types };
    for (const k of RULE_KEYS) f[k] = r[k] === null ? '' : String(r[k]);
    return f;
  }
  const ruleRows = (r) => L.rulesInWords(r).map(([label, value]) => ({ label, value }));
  PP.ruleChoices = () => {
    const list = (l) => l.map(([key, label]) => ({ key, label }));
    return out({ via: list(L.VIA), spacing: list(L.SPACINGS), files: list(L.FILE_RULES), letterIn: list(L.LETTER_PLACES), types: L.FILE_TYPES });
  };
  PP.blankJournal = () => out({ id: '', name: '', url: '', opens: '', closes: '', yearly: false, always: false, notify: false, replyDays: '', pays: 'unknown',
    reprints: 'unknown', fee: '', maxPoems: '', minPoems: '', editor: '', why: '', simSubs: 'unknown', notes: '', extra: '', rules: rulesForm(null) });
  PP.saveJournal = (formJSON) => {
    const f = JSON.parse(formJSON);
    if (!String(f.name || '').trim()) return out({ id: '', error: 'Give the journal a name.' });
    const ex = L.parseWindowsText(f.extra || '');
    if (ex.bad.length) return out({ id: '', error: 'Pen Pal could not read these windows: ' + ex.bad.join('; ') + '. Write them like "Jan 15 to Mar 1".' });
    if (f.opens && f.closes && f.closes < f.opens) return out({ id: '', error: 'The closing date is before the opening date.' });
    const fields = { name: f.name, url: L.cleanUrl(f.url || ''), opens: f.always ? '' : f.opens, closes: f.always ? '' : f.closes, repeat: f.yearly ? 'yearly' : 'none',
      alwaysOpen: !!f.always, notify: !!f.notify, extraWindows: f.yearly ? ex.windows : [], replyDays: f.replyDays, pays: f.pays, reprints: f.reprints,
      fee: f.fee === '' ? null : L.parseFee(f.fee), maxPoems: f.maxPoems === '' ? null : f.maxPoems, simSubs: f.simSubs, notes: f.notes };
    for (const k of ['minPoems', 'editor', 'why']) if (f[k] !== undefined) fields[k] = f[k];
    if (Number(f.minPoems) > Number(f.maxPoems) && Number(f.maxPoems) > 0) return out({ id: '', error: 'The fewest poems is more than the most.' });
    if (f.rules) fields.rules = L.normalizeRules(f.rules);
    const existing = f.id ? L.journalById(DOC, f.id) : null;
    if (existing) { Object.assign(existing, L.normalizeJournal(Object.assign({}, existing, fields, { id: existing.id }))); return out({ id: existing.id, error: '' }); }
    const j = L.normalizeJournal(Object.assign({ id: L.uid() }, fields));
    DOC.journals.push(j);
    return out({ id: j.id, error: '' });
  };
  PP.setNotify = (id, on) => { const j = L.journalById(DOC, id); if (j) j.notify = !!on; return !!j; };
  PP.removeJournal = (id) => out(L.removeJournal(DOC, id));

  // ---------- the journal directory (ships with the app, and updates itself from GitHub) ----------
  // The newer of the copy inside the app and one downloaded before.
  PP.pickDirectory = (bundledJSON, downloadedJSON) => {
    let dl = null;
    try { dl = downloadedJSON ? JSON.parse(downloadedJSON) : null; } catch (e) { dl = null; }
    const r = L.pickDirectory(JSON.parse(bundledJSON), dl);
    DIR = r.dir;
    return out({ source: r.source, total: DIR.journals.length, checked: fmt(DIR.checked), rev: DIR.rev });
  };
  // Is a downloaded directory newer than the one in use (and good enough to keep)?
  PP.isNewerDirectory = (json) => {
    let raw;
    try { raw = JSON.parse(json); } catch (e) { return false; }
    const b = L.loadDirectory(raw);
    return b.journals.length > 0 && (b.rev > DIR.rev || (b.rev === DIR.rev && b.checked > DIR.checked));
  };
  const stateLine = (st, today) => st.kind === 'open' ? 'Open, closes ' + fmt(st.closes, today) : st.kind === 'soon' || st.kind === 'closed' ? (st.opens ? 'Opens ' + fmt(st.opens, today) : 'Closed')
    : st.kind === 'always' ? 'Open all year' : 'Reading dates not known';
  const stateChip = (st) => st.kind === 'open' ? left(st.daysLeft) : st.kind === 'soon' ? until(st.daysUntil) : '';
  const stateTone = (st) => st.kind === 'open' && st.daysLeft <= 14 ? 'red' : st.kind === 'soon' ? 'blue' : 'gray';
  const payLine = (e) => e.pays === 'yes' ? (e.paysNote ? (/^pay/i.test(e.paysNote) ? '' : /^[$\u00a3\u20ac\d]/.test(e.paysNote) ? 'Pays ' : 'Pays: ') + e.paysNote : e.payPerPoem ? 'Pays $' + e.payPerPoem + ' a poem' : 'Pays') : '';
  PP.directory = (q, today, optsJSON, poemId) => {
    const o = optsJSON ? JSON.parse(optsJSON) : {};
    const rows = L.searchDirectory(DIR, DOC, Object.assign({}, o, { q, poemId: poemId || '' }), today);
    return out({ checked: fmt(DIR.checked), total: DIR.journals.length, filters: L.findFilterCount(o), items: rows.map((r) => {
      const e = r.entry;
      const facts = [e.fee === 0 ? 'Free' : e.fee ? money(e.fee) + ' fee' : '', payLine(e), e.simSubs === 'yes' ? 'Simultaneous OK' : e.simSubs === 'no' ? 'No simultaneous' : '',
        e.replyDays ? 'Replies in about ' + e.replyDays + ' days' : ''].filter(Boolean).join(' · ');
      return { dirId: e.id, name: e.name, line: stateLine(r.state, today), chip: stateChip(r.state), tone: stateTone(r.state),
        facts, note: e.note, mineId: r.mine ? r.mine.id : '', url: e.url, focus: e.focus.map(L.focusLabel),
        changed: r.mine ? L.dirChanges(r.mine, e, today).length > 0 : false };
    }), undated: (o.when || 'any') === 'any' ? 0 : L.searchDirectory(DIR, DOC, Object.assign({}, o, { q, poemId: poemId || '', when: 'any' }), today).filter((r) => r.state.kind === 'unknown').length });
  };
  PP.dirEntry = (dirId, today) => {
    const e = DIR.journals.find((x) => x.id === dirId);
    if (!e) return out(null);
    const r = L.searchDirectory({ journals: [e] }, DOC, { when: 'any' }, today)[0];
    const yn = { yes: 'Yes', no: 'No', unknown: 'Not confirmed' };
    const facts = [
      ['Reading period', L.periodText(e, today)],
      ['Fee', (e.fee === null ? 'Not confirmed' : e.fee === 0 ? 'Free' : money(e.fee)) + (e.feeNote ? '. ' + e.feeNote : '')],
      ['Poems at a time', e.maxPoems ? cap(minText(e, null)) + e.maxPoems : 'Not stated'],
      ['Simultaneous', yn[e.simSubs]],
      ['Pays', e.pays === 'yes' ? (e.paysNote || (e.payPerPoem ? '$' + e.payPerPoem + ' a poem' : 'Yes')) : e.pays === 'no' ? (e.paysNote || 'No') : 'Not confirmed'],
      ['Reprints', yn[e.reprints]],
      ['Usual reply', e.replyDays ? 'About ' + e.replyDays + ' days' : 'Not stated'],
      ['Print or online', e.format.map((f) => (f === 'print' ? 'Print' : 'Online')).join(' and ') || 'Not stated'],
    ].map(([label, value]) => ({ label, value }));
    const sent = r.mine ? DOC.submissions.filter((s) => s.journalId === r.mine.id).length : 0;
    return out({ dirId: e.id, name: e.name, url: e.url, note: e.note, line: stateLine(r.state, today), chip: stateChip(r.state), tone: stateTone(r.state),
      focus: e.focus.map(L.focusLabel), tags: e.tags, facts, mineId: r.mine ? r.mine.id : '', checked: fmt(e.checked),
      history: r.mine ? (sent ? 'Sent here ' + plural(sent, 'time') + '.' : 'Nothing sent here yet.') : '',
      limits: L.limitsInWords(e), rules: ruleRows(L.rulesFor(r.mine, e)),
      changes: r.mine ? L.dirChanges(r.mine, e, today).map((c) => ({ label: c.label, mine: c.mine, theirs: c.theirs })) : [] });
  };
  PP.addFromDirectory = (dirId, today) => {
    const e = DIR.journals.find((x) => x.id === dirId);
    if (!e) return '';
    const j = L.dirToJournal(e, today, DIR.checked);
    DOC.journals.push(j);
    return j.id;
  };
  const mineFor = (dirId, today) => {
    const e = DIR.journals.find((x) => x.id === dirId);
    const r = e && L.searchDirectory({ journals: [e] }, DOC, { when: 'any' }, today)[0];
    return r && r.mine ? { e, j: r.mine } : null;
  };
  PP.takeDirChanges = (dirId, today) => { const m = mineFor(dirId, today); return !!m && L.applyDirChanges(DOC, m.j.id, m.e, today); };
  PP.keepDirChanges = (dirId, today) => { const m = mineFor(dirId, today); if (m) L.dismissDirChanges(DOC, m.j.id, m.e); return !!m; };

  // Search choices, saved searches and the poems you can search for.
  PP.findMeta = () => out({
    when: L.FIND_WHEN.map((k) => ({ key: k, label: { any: 'Any time', open: 'Open now', soon: 'Open or opening soon', closing: 'Closing soon' }[k] })),
    sorts: L.FIND_SORTS.map((k) => ({ key: k, label: { smart: 'Best order', closing: 'Closing soonest', reply: 'Fastest reply', pay: 'Highest pay', fee: 'Lowest fee', name: 'A to Z' }[k] })),
    focus: L.FOCUS.map(([k, label]) => ({ key: k, label })),
    saved: L.normalizeSettings(DOC.settings).savedFinds.map((f) => ({ id: f.id, name: f.name, opts: f.opts })),
    poems: DOC.poems.filter((p) => ['ready', 'out'].includes(L.poemState(DOC, p))).sort((a, b) => a.title.localeCompare(b.title)).map((p) => ({ id: p.id, title: p.title })),
  });
  PP.findOpts = (json) => out(L.normalizeFindOpts(json ? JSON.parse(json) : { when: 'soon' }));
  PP.saveFind = (name, optsJSON) => { const f = L.saveFind(DOC, name, JSON.parse(optsJSON)); return f ? f.id : ''; };
  PP.removeFind = (id) => { L.removeFind(DOC, id); return true; };

  // Where can this poem go? Your journals and the directory, open now or within 30 days, not seen it.
  PP.poemMatches = (poemId, today) => {
    const m = L.poemMatches(DOC, DIR, poemId, today);
    const when = (st) => st.kind === 'always' ? 'Open all year' : st.kind === 'open' ? (st.daysLeft === 0 ? 'Closes today' : 'Closes in ' + plural(st.daysLeft, 'day')) : 'Opens in ' + plural(st.daysUntil, 'day');
    const hid = [m.hidden.seen ? plural(m.hidden.seen, 'journal') + ' already saw it' : '', m.hidden.noSim ? m.hidden.noSim + ' take no simultaneous submissions while it is out' : ''].filter(Boolean);
    return out({ placed: m.placed, left: hid.length ? 'Left out: ' + hid.join('; ') + '.' : '', items: m.items.map((c) => ({
      key: c.key, name: c.name, line: when(c.state) + ' · ' + (c.fee === null ? 'Fee not confirmed' : c.fee === 0 ? 'Free' : money(c.fee) + ' fee'),
      notes: c.notes.filter((n) => n !== 'Fee not confirmed.').join(' '), mineId: c.mine ? c.mine.id : '', dirId: c.mine ? '' : c.entry.id, canSend: c.state.kind !== 'soon',
    })) });
  };

  // Quick add: a journal form filled in from a guidelines page (html) or pasted text.
  PP.guidelinesForm = (body, isHTML, url, today) => {
    const page = isHTML ? L.htmlToText(body) : { title: '', text: String(body || '') };
    const g = L.parseGuidelines(page.text, page.title);
    const j = L.journalFromGuidelines(g, L.cleanUrl(url), today);
    return out({ found: g.found.length ? 'Found: ' + g.found.join(', ') + '. Check each one against the page before you save.' : 'Pen Pal could not find the details on that page, so fill them in from the guidelines.',
      form: { id: '', name: j.name === 'New journal' ? '' : j.name, url: j.url, opens: j.opens, closes: j.closes, yearly: j.repeat === 'yearly', always: j.alwaysOpen, notify: false,
        replyDays: j.replyDays === null ? '' : String(j.replyDays), pays: j.pays, reprints: j.reprints, fee: j.fee === null ? '' : String(j.fee),
        maxPoems: j.maxPoems === null ? '' : String(j.maxPoems), minPoems: j.minPoems ? String(j.minPoems) : '', editor: j.editor, why: j.why, simSubs: j.simSubs, notes: j.notes, extra: L.windowsText(j.extraWindows), rules: rulesForm(j.rules) } });
  };

  // ---------- poems ----------
  const STATE_ORDER = { ready: 0, draft: 1, out: 2, published: 3 };
  function poemLine(p, today) {
    const st = L.poemState(DOC, p);
    if (st === 'published') {
      const pl = L.placement(DOC, p.id);
      return { state: st, label: 'Published' + (pl && pl.kind === 'submission' && pl.journal ? ' in ' + pl.journal.name : p.publishedWhere ? ' in ' + p.publishedWhere : '') };
    }
    if (st === 'out') {
      const n = L.pendingSubsFor(DOC, p.id).length;
      return { state: st, label: 'Out at ' + plural(n, 'journal') };
    }
    return { state: st, label: st === 'ready' ? 'Ready to send' : 'Draft' };
  }
  PP.poems = (q, today) => {
    const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
    return out(DOC.poems.filter((p) => !words.some((w) => !(p.title + ' ' + p.notes).toLowerCase().includes(w)))
      .map((p) => Object.assign({ id: p.id, title: p.title, notes: p.notes }, poemLine(p, today)))
      .sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || a.title.localeCompare(b.title)));
  };
  PP.poem = (id, today) => {
    const p = L.poemById(DOC, id);
    if (!p) return out(null);
    const history = DOC.submissions.filter((s) => s.poemIds.includes(id)).sort((a, b) => (b.sentDate || '').localeCompare(a.sentDate || ''))
      .map((s) => ({ id: s.id, journal: jname(s.journalId),
        line: (s.sentDate ? fmt(s.sentDate, today) : 'Undated') + ', ' + (s.withdrawnPoemIds.includes(id) ? 'withdrawn' : L.acceptedPoemIdsOf(s).includes(id) ? 'accepted' : STATUS_WORD[s.status].toLowerCase()) + (s.replyKind ? '. ' + L.replyLabel(s.replyKind) : '') }));
    return out(Object.assign({ id: p.id, title: p.title, status: p.status, notes: p.notes, lines: p.lines ? String(p.lines) : '', pages: p.pages ? String(p.pages) : '', seasons: p.seasons, obsidian: p.obsidian, noteLink: L.noteLink(DOC, p), history }, poemLine(p, today)));
  };
  PP.savePoem = (json) => {
    const f = JSON.parse(json);
    const title = String(f.title || '').trim();
    if (!title) return out({ id: '', error: 'Give the poem a title.' });
    const existing = f.id ? L.poemById(DOC, f.id) : null;
    if (existing) { Object.assign(existing, L.normalizePoem(Object.assign({}, existing, { title, status: f.status, notes: f.notes }, f.seasons ? { lines: f.lines, pages: f.pages, seasons: f.seasons } : {}, f.obsidian !== undefined ? { obsidian: f.obsidian } : {}))); return out({ id: existing.id, error: '' }); }
    if (DOC.poems.some((p) => p.title.toLowerCase() === title.toLowerCase())) return out({ id: '', error: 'You already have a poem called "' + title + '".' });
    const p = L.normalizePoem({ id: L.uid(), title, status: f.status, notes: f.notes });
    DOC.poems.push(p);
    return out({ id: p.id, error: '' });
  };
  PP.addTitles = (text, status) => {
    const have = new Set(DOC.poems.map((p) => p.title.toLowerCase()));
    let n = 0;
    for (const raw of String(text || '').split('\n')) {
      const title = raw.trim().replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim();
      if (!title || have.has(title.toLowerCase())) continue;
      have.add(title.toLowerCase());
      DOC.poems.push(L.normalizePoem({ id: L.uid(), title, status: status || 'draft' }));
      n++;
    }
    return n;
  };
  PP.removePoem = (id) => out(L.removePoem(DOC, id));

  // ---------- poems kept in Obsidian ----------
  // Swift lists the notes and reads one at a time to be counted here. The text is not kept anywhere.
  PP.vault = () => {
    const v = L.normalizeVault(DOC.settings.obsidian);
    return out({ vault: v.vault, folder: v.folder, linked: DOC.poems.filter((p) => p.obsidian).length, total: DOC.poems.length });
  };
  // stages: what each folder holds, as chosen on screen and not saved yet. { path: 'ready' | 'draft' | 'none' }
  PP.noteModel = (pathsJSON, folder, stagesJSON) => {
    const T = stagesJSON ? Object.assign({}, DOC, { settings: Object.assign({}, DOC.settings, { poemFolders: Object.assign({}, DOC.settings.poemFolders, JSON.parse(stagesJSON)) }) }) : DOC;
    const notes = JSON.parse(pathsJSON).map((path) => ({ path }));
    const counts = new Map();
    for (const n of notes) for (let up = n.path.split('/').slice(0, -1); up.length; up = up.slice(0, -1)) counts.set(up.join('/'), (counts.get(up.join('/')) || 0) + 1);
    const folders = Array.from(counts).map(([path, count]) => ({ path, count })).sort((a, b) => a.path.localeCompare(b.path));
    const f = folder === null || folder === undefined ? L.guessNoteFolder(folders, L.normalizeVault(DOC.settings.obsidian).folder) : folder;
    const m = L.matchNotes(T, notes, f);
    return out({ folder: f, folders, total: notes.length, stages: L.stageFolders(T, folders, f),
      rows: m.rows.map((r) => ({ id: r.poem.id, title: r.poem.title, path: r.path, had: r.poem.lines || 0,
        note: r.missing ? (r.path ? 'Its note moved. Found it here.' : 'Its note is not where it was.') : r.choices.length ? r.choices.length + ' notes have this title. Pick one.' : '',
        change: ({ ready: 'Will be marked ready.', draft: 'Will be marked draft.' })[L.stageChange(T, r.poem, r.path)] || '' })),
      loose: f ? m.loose.map((n) => ({ path: n.path, title: n.title, stage: n.stage })) : [], notes: m.notes.map((n) => ({ path: n.path, title: n.title, stage: '' })) });
  };
  PP.countNote = (text, title) => L.countLines(text, title).lines;
  // One poem's note, found by title: '' when there is none or more than one.
  PP.findNote = (pathsJSON, title) => {
    const m = L.matchNotes({ poems: [L.normalizePoem({ title })] }, JSON.parse(pathsJSON).map((path) => ({ path })), L.normalizeVault(DOC.settings.obsidian).folder);
    return m.rows[0].path;
  };
  PP.applyNotes = (json) => {
    const f = JSON.parse(json);
    if (f.stages) DOC.settings.poemFolders = L.normalizePoemFolders(Object.assign({}, DOC.settings.poemFolders, f.stages));
    const r = L.applyNotes(DOC, f.links, f.add);
    L.saveVault(DOC, { vault: f.vault, folder: f.folder });
    if (f.seen) L.markNotesSeen(DOC, f.seen);
    return [r.linked ? r.linked + ' linked' : '', r.counted ? plural(r.counted, 'line count') + ' updated' : '', r.added ? plural(r.added, 'poem') + ' added' : '', r.moved ? r.moved + ' changed between draft and ready' : ''].filter(Boolean).join(', ');
  };

  // The Word files for a submission. texts: { poemId: note text }, read by Swift for this and then dropped.
  PP.packet = (json, textsJSON) => {
    const f = JSON.parse(json);
    const j = L.journalById(DOC, f.journalId);
    if (!j) return out(null);
    const k = L.buildPacket(DOC, j, L.rulesFor(j, L.dirEntryFor(DIR, j)), f.poemIds, JSON.parse(textsJSON), { header: f.header, numbers: f.numbers, letter: f.letter });
    const st = k.style;
    return out({ files: k.files.map((x) => ({ name: x.name, data: L.docxBase64(k, x) })), pages: k.pages, blind: st.blind, header: st.header, numbers: st.numbers, text: k.paste ? L.packetText(k) : '',
      line: [st.font, st.size + ' pt', st.spacing === '1.5' ? '1.5 spacing' : st.spacing + ' spaced', 'about ' + plural(k.pages, 'page')].join(', '),
      warn: k.missing.map((m) => '\u201c' + m.title + '\u201d ' + m.why + ', so it is not in the file.').concat(k.warn) });
  };
  PP.packetNotes = (idsJSON) => out(JSON.parse(idsJSON).map((id) => L.poemById(DOC, id)).filter((p) => p && p.obsidian).map((p) => ({ id: p.id, path: p.obsidian })));
  // Names only: which linked notes moved, and which are new or lost.
  PP.vaultNews = (pathsJSON) => out(L.vaultNews(DOC, JSON.parse(pathsJSON)));
  PP.followNotes = (pathsJSON) => L.followNotes(DOC, L.vaultNews(DOC, JSON.parse(pathsJSON)).moved);
  PP.notesSeen = (pathsJSON) => { L.markNotesSeen(DOC, JSON.parse(pathsJSON)); return true; };

  // ---------- groups: a few poems sent out together ----------
  PP.groups = (today) => out(DOC.groups.map((g) => {
    const r = L.groupReport(DOC, g.id, today);
    const placed = r.poems.length - r.free.length;
    return { id: g.id, name: g.name, titles: r.poems.map((p) => p.title).join(', '), line: (r.out.length ? 'Out at ' + plural(r.out.length, 'journal') : 'Not out') + (placed ? ', ' + placed + ' placed' : ''), poemIds: r.free.map((p) => p.id) };
  }).sort((a, b) => a.name.localeCompare(b.name)));
  PP.group = (id, today) => {
    const r = L.groupReport(DOC, id, today);
    if (!r) return out(null);
    const placed = r.poems.filter((p) => !r.free.includes(p));
    const row = (x) => ({ id: x.sub.id, name: x.journal ? x.journal.name : '(deleted journal)', titles: x.whole ? 'The whole group' : titlesOf(x.ids),
      line: (x.sub.sentDate ? 'Sent ' + fmt(x.sub.sentDate, today) + '. ' : '') + (x.waiting.length ? 'Waiting' + (x.days ? ' ' + plural(x.days, 'day') : '') + '.' : x.taken.length ? 'Took ' + titlesOf(x.taken) + '.' : ({ rejected: 'Declined.', accepted: 'Took others.' }[x.sub.status] || 'Withdrawn.')) });
    return out({ id: r.group.id, name: r.group.name, notes: r.group.notes, allIds: r.group.poemIds, poemIds: r.free.map((p) => p.id), titles: r.poems.map((p) => p.title).join(', '),
      note: (r.pages ? 'About ' + plural(r.pages, 'page') + (r.unsized ? ', not counting ' + r.unsized + ' with no length noted' : '') + '. ' : '') + (placed.length ? placed.map((p) => p.title).join(', ') + (placed.length === 1 ? ' is' : ' are') + ' already placed and left out when you send.' : ''),
      out: r.out.map(row), past: r.past.map(row) });
  };
  PP.groupPoems = () => out(DOC.poems.slice().sort((a, b) => a.title.localeCompare(b.title)).map((p) => ({ id: p.id, title: p.title })));
  PP.saveGroup = (json) => { const f = JSON.parse(json); return out(L.saveGroup(DOC, { id: f.id || undefined, name: f.name, poemIds: f.poemIds, notes: f.notes })); };
  PP.removeGroup = (id) => { L.removeGroup(DOC, id); return true; };

  // ---------- sending poems ----------
  PP.journalPicker = (today) => out(DOC.journals.map((j) => ({ j, st: status(j, today) }))
    .sort((a, b) => (b.st.open - a.st.open) || a.j.name.localeCompare(b.j.name))
    .map(({ j, st }) => ({ id: j.id, name: j.name, line: st.line })));
  PP.sendForm = (journalId, today, subId) => {
    const j = L.journalById(DOC, journalId);
    if (!j) return out(null);
    const st = status(j, today);
    const bits = [st.line + '.'];
    if (j.maxPoems) bits.push(cap(minText(j, L.dirEntryFor(DIR, j))) + plural(j.maxPoems, 'poem') + '.');
    const poems = DOC.poems.map((p) => Object.assign({ id: p.id, title: p.title }, poemLine(p, today)))
      .sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || a.title.localeCompare(b.title))
      .map((p) => {
        const mine = subId ? (DOC.submissions.find((x) => x.id === subId) || { poemIds: [] }).poemIds.includes(p.id) : false;
        return Object.assign(p, { blocked: p.state === 'published' && !mine });
      });
    return out({ journal: { id: j.id, name: j.name, line: bits.join(' ') }, poems, max: j.maxPoems || null, fee: j.fee === null ? '' : String(j.fee) });
  };
  PP.sendCheck = (json, today) => {
    const d = JSON.parse(json);
    const draft = { id: d.id || undefined, poemIds: d.poemIds || [], journalId: d.journalId, sentDate: d.sentDate || today, feePaid: d.feePaid };
    const warn = L.checkSubmission(DOC, draft, today, L.dirEntryFor(DIR, L.journalById(DOC, d.journalId))).map((w) => w.replace(/closed on (\d{4}-\d{2}-\d{2})/, (m, x) => 'closed on ' + fmt(x, today)).replace(/until (\d{4}-\d{2}-\d{2})/, (m, x) => 'until ' + fmt(x, today)));
    const ok = [];
    const j = L.journalById(DOC, d.journalId);
    if (j && draft.poemIds.length && !d.id) {
      if (j.maxPoems && draft.poemIds.length <= j.maxPoems && draft.poemIds.length >= (L.minPoemsFor(j, L.dirEntryFor(DIR, j)) || 0)) ok.push(plural(draft.poemIds.length, 'poem') + ' is within ' + j.name + "'s limit of " + j.maxPoems + '.');
      const exp = L.expectedReply(DOC, j);
      const when = fmt(L.addDays(draft.sentDate, exp.days), today);
      ok.push(exp.basis === 'default' ? 'Pen Pal will suggest a follow-up after ' + exp.days + ' days, around ' + when + '.'
        : 'They usually answer in about ' + exp.days + ' days. Pen Pal will suggest a follow-up around ' + when + '.');
    }
    return out({ ok, warn });
  };
  PP.logSubmission = (json) => {
    const d = JSON.parse(json);
    if (!L.journalById(DOC, d.journalId)) return out({ id: '', error: 'Pick a journal.' });
    if (!(d.poemIds || []).length) return out({ id: '', error: 'Pick at least one poem.' });
    const s = L.normalizeSubmission({ id: L.uid(), status: 'pending', journalId: d.journalId, poemIds: d.poemIds, sentDate: d.sentDate, feePaid: d.feePaid === '' ? null : L.parseFee(String(d.feePaid)), notes: d.notes || '' });
    DOC.submissions.push(s);
    return out({ id: s.id, error: '' });
  };

  // What this journal asks for, and the cover letter ready to copy. simultaneous: true, false or null (decide for me).
  PP.sendHelp = (json) => {
    const d = JSON.parse(json);
    const j = L.journalById(DOC, d.journalId);
    if (!j) return out(null);
    const c = L.sendChecklist(DOC, j, L.dirEntryFor(DIR, j), d.poemIds || [], d.date);
    const letter = L.buildLetter(DOC, j, c.rules, d.poemIds || [], Object.assign({ why: !!d.why }, typeof d.simultaneous === 'boolean' ? { simultaneous: d.simultaneous } : {}, typeof d.again === 'boolean' ? { again: d.again } : {}));
    const noted = (d.poemIds || []).map((id) => L.poemById(DOC, id)).filter((p) => p && L.noteLink(DOC, p));
    return out({ asked: c.items.filter((i) => i.level !== 'usual'), usual: c.items.filter((i) => i.level === 'usual'),
      usualLine: c.known ? 'They do not mention these, so this is the usual practice.' : 'Pen Pal does not have their format rules yet. This is the usual practice; their guidelines come first.',
      letter: letter.body, bio: letter.bio.text, subject: letter.subject, titles: letter.titleField, simultaneous: letter.simultaneous, noSim: j.simSubs === 'no', whyText: j.why, again: letter.again, againText: letter.againText, noteLinks: noted.map((p) => ({ id: p.id, title: p.title, link: L.noteLink(DOC, p) })),
      missing: letter.missing.length ? 'Add ' + letter.missing.join(', ').replace(/, ([^,]*)$/, ' and $1') + ' in Settings, Submission kit, and this fills itself in.' : '' });
  };

  // ---------- submission kit ----------
  PP.kit = () => {
    const kit = L.normalizeKit(DOC.settings.kit);
    return out({ kit: Object.assign({}, kit, { letter: kit.letter || L.DEFAULT_LETTER }), stock: L.DEFAULT_LETTER, ready: L.kitReady(DOC.settings), fields: L.LETTER_FIELDS.map(([key, label]) => ({ key, label })) });
  };
  PP.kitPreview = (json) => {
    const j = DOC.journals[0] || DIR.journals[0] || { name: 'The Journal' };
    const tmp = Object.assign({}, DOC, { settings: Object.assign({}, DOC.settings, { kit: JSON.parse(json) }) });
    const ids = DOC.poems.filter((p) => L.poemState(DOC, p) !== 'published').slice(0, 3).map((p) => p.id);
    return L.buildLetter(tmp, j, L.rulesFor(j, L.dirEntryFor(DIR, j)), ids, { simultaneous: true }).body;
  };
  PP.saveKit = (json) => { L.saveKit(DOC, JSON.parse(json)); return true; };

  // ---------- telling other journals a poem is taken ----------
  PP.withdrawals = (onlyKey) => {
    const items = L.withdrawals(DOC, DIR).map((w) => ({ key: 's:' + w.sub.id, name: w.journal ? w.journal.name : '(deleted journal)', titles: w.poems.map((p) => p.title).join(', '),
      how: w.how, email: w.via === 'email' ? w.sendTo : '', url: w.journal ? w.journal.url : '', subject: w.note.subject, body: w.note.body }));
    const sign = L.normalizeKit(DOC.settings.kit).name || '[Your name]';
    for (const a of L.entryAlerts(DOC)) {
      for (const e of a.entries) {
        items.push({ key: 'e:' + e.id, name: e.name, titles: a.manuscript.title, how: 'Check their guidelines for how they want to hear.', email: '', url: e.url || '', subject: 'Withdrawal: \u201c' + a.manuscript.title + '\u201d',
          body: 'Hello,\n\nI am writing to withdraw my manuscript \u201c' + a.manuscript.title + '\u201d from consideration, as it has been accepted elsewhere. Thank you for reading it.\n\nBest,\n' + sign });
      }
    }
    return out(onlyKey ? items.filter((i) => i.key === onlyKey) : items);
  };
  PP.markWithdrawn = (key, today) => {
    if (key.slice(0, 2) === 'e:') { L.setEntryStatus(DOC, key.slice(2), 'withdrawn', today); return true; }
    const w = L.withdrawals(DOC, DIR).find((x) => 's:' + x.sub.id === key);
    if (w) L.markWithdrawn(DOC, w.sub.id, w.poems.map((p) => p.id), today);
    return !!w;
  };
  // Accept only some of the poems in a submission. Returns how many journals still need telling.
  PP.acceptPoems = (subId, idsJSON, today) => { L.acceptSubmission(DOC, subId, JSON.parse(idsJSON), today); return String(L.withdrawals(DOC, DIR).length); };

  // ---------- logging several at once ----------
  const draftsOf = (rows) => (rows || []).map((r) => ({ journalId: r.key.slice(0, 2) === 'j:' ? r.key.slice(2) : '', dirId: r.key.slice(0, 2) === 'd:' ? r.key.slice(2) : '', poemIds: r.poemIds || [], feePaid: r.fee === '' ? null : L.parseFee(String(r.fee)) }));
  PP.batchForm = () => {
    const have = new Set(DOC.journals.map((j) => j.name.toLowerCase()));
    const fee = (f) => (f ? String(f) : '');
    const mine = DOC.journals.map((j) => ({ key: 'j:' + j.id, name: j.name, fee: fee(j.fee), mine: true }));
    const rest = DIR.journals.filter((e) => !have.has(e.name.toLowerCase())).map((e) => ({ key: 'd:' + e.id, name: e.name, fee: fee(e.fee), mine: false }));
    const az = (a, b) => a.name.localeCompare(b.name);
    return out({ journals: mine.sort(az).concat(rest.sort(az)), poems: DOC.poems.filter((p) => L.poemState(DOC, p) !== 'published').sort((a, b) => a.title.localeCompare(b.title)).map((p) => ({ id: p.id, title: p.title })) });
  };
  PP.batchCheck = (json, today) => {
    const d = JSON.parse(json);
    const c = L.checkBatch(DOC, DIR, draftsOf(d.rows), d.sentDate, today);
    const mon = MONTH[Number(c.month.slice(5, 7)) - 1];
    return out({ warnings: c.rows.map((r) => r.warnings.map((w) => w.replace(/\d{4}-\d{2}-\d{2}/g, (x) => fmt(x, today)))), ready: c.rows.length > 0 && c.rows.every((r) => r.ok),
      total: d.rows.length ? plural(d.rows.length, 'journal') + ', ' + money(c.fees) + ' in fees' + (c.budget === null ? '' : c.left >= 0 ? '. ' + money(c.left) + ' of your ' + mon + ' budget would be left' : '. ' + money(-c.left) + ' over your ' + mon + ' budget') + '.' : '' });
  };
  PP.logBatch = (json, today) => { const d = JSON.parse(json); return String(L.logBatch(DOC, DIR, draftsOf(d.rows), d.sentDate, today).logged); };

  // ---------- planning a month ----------
  PP.planModel = (json, today) => {
    const d = json ? JSON.parse(json) : {};
    const now = today.slice(0, 7);
    const p = L.planMonth(DOC, DIR, { month: d.month || L.planDefaultMonth(today), budget: d.budget === '' || d.budget === undefined ? undefined : d.budget, poemIds: d.poemIds || undefined, skip: d.skip || [], ...(d.group && d.poemIds ? { perPacket: d.poemIds.length } : {}) }, today);
    const mon = MONTH[Number(p.month.slice(5, 7)) - 1];
    const usable = DOC.poems.filter((x) => L.poemState(DOC, x) !== 'published').sort((a, b) => a.title.localeCompare(b.title));
    const set = L.budgetFor(DOC.settings, p.month);
    return out({
      month: p.month, monthName: mon, months: [0, 1, 2, 3, 4, 5].map((i) => { const m = L.addMonths(now, i); return { key: m, label: L.monthName(m) }; }),
      count: p.prefs.count, perPacket: p.prefs.perPacket, freeOnly: p.prefs.freeOnly, focus: p.prefs.focus, allFocus: L.FOCUS.map(([key, label]) => ({ key, label })),
      budgetHint: set === null ? 'No limit' : money(set),
      poems: usable.map((x) => ({ id: x.id, title: x.title })), using: d.poemIds || usable.filter((x) => ['ready', 'out'].includes(L.poemState(DOC, x))).map((x) => x.id),
      summary: p.picks.length ? plural(p.picks.length, 'journal') + ', ' + money(p.feeTotal) + ' in known fees' + (p.left === null ? '' : ' of ' + money(p.left) + ' left') : '',
      sentLine: p.sent ? 'You have sent ' + p.sent + ' in ' + mon + ' so far' + (p.picks.length ? '. These would bring you to ' + (p.sent + p.picks.length) + '.' : p.goal ? '.' : ', which meets the number you set. Raise it to see more.') : '',
      emptyLine: p.picks.length || (p.sent && !p.goal) ? '' : !p.poems ? 'No poems are marked Ready. Mark some in Poems, or pick them above.' : 'No journal with confirmed dates fits these settings. Try a higher budget, or turn off "free only".',
      footer: (p.more ? p.more + ' more could work. ' : '') + (p.unknownDates ? p.unknownDates + ' were left out because their reading dates are not confirmed. ' : '') + (p.tooFew ? p.tooFew + (p.tooFew === 1 ? ' wants' : ' want') + ' more poems than you have free for them.' : ''),
      picks: p.picks.map((x) => ({ key: x.key, name: x.name, journalId: x.journalId, dirId: x.dirId, fee: x.fee ? String(x.fee) : '', feeLine: x.fee === null ? 'Fee: check' : x.fee === 0 ? 'Free' : money(x.fee),
        kind: { long: 'Long shot', quick: 'Quick reply', steady: 'Steady' }[x.kind], quick: x.kind === 'quick', sendBy: 'Send by ' + fmt(x.sendBy, today), reasons: x.reasons.length ? x.reasons.join('; ').replace(/^./, (c) => c.toUpperCase()) + '.' : '',
        titles: titlesOf(x.poemIds), notes: x.notes.join(' '), url: x.url, poemIds: x.poemIds, openNow: !x.opens || x.opens <= today })),
    });
  };
  PP.savePlan = (json) => { L.savePlanPrefs(DOC, JSON.parse(json)); return true; };
  PP.addPlanned = (idsJSON, today) => {
    let n = 0;
    for (const id of JSON.parse(idsJSON)) if (!mineFor(id, today) && PP.addFromDirectory(id, today)) n++;
    return String(n);
  };

  // ---------- what's out ----------
  const STATUS_WORD = { pending: 'Waiting', accepted: 'Accepted', rejected: 'Declined', withdrawn: 'Withdrawn' };
  PP.subs = (today) => {
    const row = (s) => ({ id: s.id, replyKind: s.replyKind, kindLabel: L.replyLabel(s.replyKind), notes: s.notes, canBell: L.bellHelps(L.journalById(DOC, s.journalId), today), journal: jname(s.journalId), journalId: s.journalId, titles: titlesOf(L.activePoemIds(s)), status: s.status, statusLabel: STATUS_WORD[s.status],
      line: s.status === 'pending' ? (s.sentDate ? 'Sent ' + fmt(s.sentDate, today) + ', ' + plural(L.daysBetween(s.sentDate, today), 'day') + ' waiting' : 'Waiting')
        : STATUS_WORD[s.status] + (s.responseDate ? ' ' + fmt(s.responseDate, today) : ''),
      poems: s.poemIds.map((id) => ({ id, title: (L.poemById(DOC, id) || { title: '(deleted poem)' }).title, withdrawn: s.withdrawnPoemIds.includes(id) })) });
    const pending = DOC.submissions.filter((s) => s.status === 'pending').sort((a, b) => (a.sentDate || '').localeCompare(b.sentDate || '')).map(row);
    const done = DOC.submissions.filter((s) => s.status !== 'pending').sort((a, b) => (b.responseDate || b.sentDate || '').localeCompare(a.responseDate || a.sentDate || '')).map(row);
    return out({ pending, done });
  };
  PP.setSubStatus = (id, st, today) => {
    const alerts = L.setSubmissionStatus(DOC, id, st, today);
    const lines = [];
    for (const a of alerts) for (const s of a.submissions) lines.push('"' + a.poem.title + '" is still out at ' + (s.journal ? s.journal.name : 'a deleted journal') + '. Withdraw it there.');
    return out(lines);
  };
  // Declined, and what kind of no it was. For an encouraging one: what is worth remembering, and the bell.
  PP.setReply = (json, today) => {
    const f = JSON.parse(json);
    const s = DOC.submissions.find((x) => x.id === f.id);
    if (!s) return false;
    const date = s.status === 'rejected' && s.responseDate ? s.responseDate : today;
    L.setSubmissionStatus(DOC, s.id, 'rejected', date, f.kind);
    if (['personal', 'invited'].includes(f.kind)) {
      if (f.notes !== undefined) s.notes = String(f.notes).trim();
      const j = L.journalById(DOC, s.journalId);
      if (f.remind && L.bellHelps(j, today)) j.notify = true;
    }
    return true;
  };
  PP.replyKinds = (subId, today) => {
    const s = DOC.submissions.find((x) => x.id === subId);
    const j = s && L.journalById(DOC, s.journalId);
    return out(L.REPLY_KINDS.map(([key, label]) => ({ key, label, warm: key !== 'form', plan: key === 'form' ? '' : L.warmPlan(j, key, today) })));
  };
  PP.snoozeWarm = (subId, today) => { L.snoozeEncouragement(DOC, subId, today, 60); return true; };
  PP.withdraw = (subId, poemId, today) => { L.withdrawPoem(DOC, subId, poemId, today); return true; };
  PP.markQueried = (id, today) => { L.markQueried(DOC, id, today); return true; };
  PP.snooze = (id, today) => { L.snoozeQuery(DOC, id, today, 30); return true; };
  PP.removeSub = (id) => { DOC.submissions = DOC.submissions.filter((s) => s.id !== id); return true; };
  // Editing a logged submission, as the Windows app's Edit submission dialog does.
  PP.subForm = (id) => {
    const s = DOC.submissions.find((x) => x.id === id);
    if (!s) return out(null);
    return out({ id: s.id, journalId: s.journalId, poemIds: s.poemIds, sentDate: s.sentDate, feePaid: s.feePaid === null ? '' : String(s.feePaid),
      notes: s.notes, status: s.status, responseDate: s.responseDate || '' });
  };
  PP.saveSub = (json) => {
    const f = JSON.parse(json);
    const s = DOC.submissions.find((x) => x.id === f.id);
    if (!s) return out({ id: '', error: 'That submission is gone.' });
    if (!L.journalById(DOC, f.journalId)) return out({ id: '', error: 'Pick a journal.' });
    const poemIds = f.poemIds || [];
    if (!poemIds.length) return out({ id: '', error: 'Pick at least one poem.' });
    if (f.responseDate && f.sentDate && f.responseDate < f.sentDate) return out({ id: '', error: 'The answer is dated before the poems were sent.' });
    const fields = { poemIds, journalId: f.journalId, sentDate: f.sentDate, feePaid: f.feePaid === '' ? null : L.parseFee(String(f.feePaid)), notes: String(f.notes || '') };
    if (s.status !== 'pending' && f.responseDate) fields.responseDate = f.responseDate;
    Object.assign(s, L.normalizeSubmission(Object.assign({}, s, fields, {
      acceptedPoemIds: s.acceptedPoemIds.filter((x) => poemIds.includes(x)),
      withdrawnPoemIds: s.withdrawnPoemIds.filter((x) => poemIds.includes(x)),
    })));
    return out({ id: s.id, error: '' });
  };

  // ---------- fee budget (monthly; logic.js keeps each change from its month on) ----------
  PP.budget = (ym, today) => {
    const b = L.budgetSummary(DOC, ym);
    const yr = L.budgetYear(DOC, ym.slice(0, 4));
    const st = L.normalizeSettings(DOC.settings);
    const name = MONTH[Number(ym.slice(5, 7)) - 1] + ' ' + ym.slice(0, 4);
    const frac = (n) => (b.budget ? Math.min(1, n / Math.max(b.budget, 0.01)) : 0);
    const later = Object.keys(st.monthlyBudget).filter((k) => k > ym).sort()[0];
    const max = Math.max(1, ...yr.months.map((m) => Math.max(m.spent + m.planned, m.budget || 0)));
    return out({
      month: ym, name, prev: L.addMonths(ym, -1), next: L.addMonths(ym, 1), thisMonth: today.slice(0, 7),
      spent: money(b.spent), planned: b.planned ? money(b.planned) : '', countPlanned: b.countPlanned, warnPct: b.warnPct,
      budget: b.budget === null ? '' : money(b.budget), budgetValue: b.budget === null ? '' : String(b.budget),
      left: b.budget === null ? '' : b.left >= 0 ? money(b.left) + ' left' : money(-b.left) + ' over budget', over: b.left !== null && b.left < 0,
      warnAt: b.warnAt === null ? '' : money(b.warnAt),
      spentFrac: frac(b.spent), plannedFrac: b.countPlanned ? frac(b.planned) : 0, warnFrac: b.warnPct / 100,
      applies: 'Applies from ' + name + ' on' + (later ? ', until the change you made for ' + MONTH[Number(later.slice(5, 7)) - 1] + ' ' + later.slice(0, 4) : '') + '. Earlier months keep the budget they had.',
      items: b.items.map((i) => ({ date: fmt(i.date, today), name: i.name, what: i.what, amount: money(i.amount), planned: i.planned })),
      year: yr.year, yearLine: money(yr.spent) + ' paid' + (yr.planned ? ', ' + money(yr.planned) + ' planned' : '') + ' in ' + yr.year,
      months: yr.months.map((m, i) => ({ month: m.month, label: MON[i], total: m.spent + m.planned, spent: m.spent, planned: m.planned,
        budget: m.budget, height: (m.spent + m.planned) / max, cap: m.budget === null ? null : m.budget / max,
        over: m.budget !== null && m.spent + m.planned > m.budget, text: money(m.spent + m.planned) })),
    });
  };
  PP.setBudget = (ym, amount) => { L.setBudget(DOC, ym, String(amount)); return true; };
  PP.saveBudget = (ym, amount, warnPct) => {
    L.setBudget(DOC, ym, String(amount));
    DOC.settings = L.normalizeSettings(Object.assign({}, DOC.settings, { budgetWarnPct: Number(warnPct) }));
    return true;
  };

  // ---------- insights (logic.js's stats) ----------
  PP.insights = (today) => {
    const st = L.stats(DOC);
    const js = L.journalStats(DOC);
    const buckets = L.responseBuckets(DOC);
    const sp = L.spend(DOC);
    const decided = st.accepted + st.rejected;
    const timed = js.filter((r) => r.medianDays !== null).sort((a, b) => a.medianDays - b.medianDays);
    const tmax = timed.length ? timed[timed.length - 1].medianDays || 1 : 1;
    const answered = js.filter((r) => r.decided > 0).sort((a, b) => b.acceptRate - a.acceptRate || b.decided - a.decided);
    const most = Math.max(0, ...buckets.map((b) => b.count));
    const k = st.replyKinds, noted = k.form + k.personal + k.invited, kmax = Math.max(1, k.form, k.personal, k.invited);
    const now = today || L.todayLocal();
    return out({
      kinds: noted ? L.REPLY_KINDS.map(([key, label]) => ({ label, sub: '', frac: k[key] / kmax, text: String(k[key]) })) : [],
      kindsHint: noted ? 'A personal note or an invitation to send again means the poems were in the running.' + (k.unknown ? ' ' + plural(k.unknown, 'answer') + ' with no kind noted ' + (k.unknown === 1 ? 'is' : 'are') + ' left out.' : '') : 'When you mark something declined, say whether it was a form letter, a personal note, or an invitation to send more.',
      again: L.encouragers(DOC, now).map((x) => ({ id: x.journal.id, name: x.journal.name, line: L.warmText(x).replace(/^./, (c) => c.toUpperCase()) + '. ' +
        (x.waiting ? 'Something is waiting there.' : x.unknown ? 'Dates not known.' : x.open ? 'Open' + (x.closes ? ' until ' + fmt(x.closes, now) : ' all year') + '.' : x.opens ? 'Opens ' + fmt(x.opens, now) + '.' : '') })),
      empty: !decided && !js.length,
      tiles: [
        { value: decided ? st.accepted + ' of ' + decided : '–', label: 'Accepted, of those answered' },
        { value: st.acceptRate === null ? '–' : Math.round(st.acceptRate * 100) + '%', label: 'Acceptance rate' },
        { value: st.medianDays === null ? '–' : Math.round(st.medianDays) + ' days', label: 'Median reply' },
        { value: money(sp.total), label: 'Fees paid in total' },
      ],
      timed: timed.map((r) => ({ label: r.name, sub: plural(r.waits, 'reply').replace('replys', 'replies'), frac: r.medianDays / tmax, text: Math.round(r.medianDays) + ' days' })),
      answered: answered.map((r) => ({ label: r.name, sub: '', frac: r.acceptRate, text: r.accepted + ' of ' + r.decided })),
      buckets: most ? buckets.map((b) => ({ label: b.label, sub: '', frac: b.count / most, text: String(b.count) })) : [],
      counts: plural(st.sent, 'submission') + ': ' + st.pending + ' waiting, ' + st.accepted + ' accepted, ' + st.rejected + ' declined, ' + st.withdrawn + ' withdrawn.',
    });
  };

  // ---------- reminders on this iPhone ----------
  // Each reminder from logic.js's windowAlerts, on the first day it is due: that is when the notification fires.
  // `skip` holds keys already shown somewhere (reminders-sent.json, shared with the PCs).
  PP._plan = (today, horizon, skip) => {
    const first = {};
    for (let i = 0; i <= horizon; i++) {
      const day = L.addDays(today, i);
      for (const a of L.windowAlerts(DOC, day)) if (!(a.key in first)) first[a.key] = Object.assign({}, a, { fire: day });
    }
    const s = new Set(skip || []);
    return Object.keys(first).map((k) => first[k]).filter((a) => !s.has(a.key)).sort((a, b) => a.fire.localeCompare(b.fire) || a.key.localeCompare(b.key));
  };
  PP.reminderPlan = (today, horizon, skipJSON) =>
    out(PP._plan(today, horizon, JSON.parse(skipJSON || '[]')).map((a) => ({ key: a.key, title: a.title, body: a.body, fire: a.fire, date: a.date, journalId: a.journalId })));

  g.PP = PP;
})(this);
