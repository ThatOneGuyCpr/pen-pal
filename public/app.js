/* Pen Pal: the page. All rules live in logic.js; this file draws things and saves. */
(function () {
  'use strict';
  const L = window.Logic;

  let data = null;
  let tab = 'desk';
  let dir = { checked: '', about: '', journals: [] };
  let info = { dataFolder: '', desktop: false, version: '', frameless: false, titleBar: 'custom', canInstall: false };
  // Update check and download state, shown on Settings and the Desk.
  const upd = { checking: false, result: null, error: '', dl: null, applying: false };
  const RELEASES = 'https://github.com/ThatOneGuyCpr/pen-pal/releases';
  let server = { folder: '', folderSet: false, lastCopyOk: null, lastCopyAt: '', lastError: '' };
  const hist = L.createHistory(50);
  let lastSnap = '';
  const ui = {
    subFilter: 'pending', poemFilter: 'all', poemQuery: '',
    findQuery: '', findSel: '', findPoem: '', findMore: false, find: L.normalizeFindOpts({ when: 'soon' }),
    budgetMonth: L.todayLocal().slice(0, 7),
    kitDraft: null, // what is typed on Submission kit and not saved yet
    planMonth: '', planPoems: null, planGroup: '', planSkip: [], planBudget: '',
  };

  const $ = (s, r) => (r || document).querySelector(s);
  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const today = () => L.todayLocal();

  function fmtDate(s) {
    if (!s) return '';
    return new Date(s + 'T00:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
  }
  function rel(n) {
    if (n === 0) return 'today';
    if (n === 1) return 'tomorrow';
    return 'in ' + n + ' days';
  }
  const money = (n) => (n === null || n === undefined ? '' : '$' + (Number.isInteger(n) ? n : n.toFixed(2)));
  function safeUrl(u) {
    return /^https?:\/\//i.test(u || '') ? u : '';
  }
  const q = (t) => '“' + t + '”'; // curly quotes around a title

  const POEM_LABEL = { draft: 'Draft', ready: 'Ready', out: 'Out', published: 'Published' };
  const SUB_LABEL = { pending: 'Pending', accepted: 'Accepted', rejected: 'Rejected', withdrawn: 'Withdrawn' };
  const chip = (cls, label) => '<span class="chip chip-' + cls + '">' + esc(label) + '</span>';

  // ---------------------------------------------------------------- saving
  let saving = false, dirty = false, conflict = false;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let saveText = '', saveBad = false;
  const savedLabel = () => (info.dataCloud ? 'Saved to ' + info.dataCloud : info.dataCustom ? 'Saved' : 'Saved on this PC');
  function setStatus(text, bad) {
    saveText = text;
    saveBad = !!bad;
    const el = $('#saveState');
    if (el) { el.textContent = text; el.className = bad ? 'bad' : ''; }
  }
  function markDirty() {
    dirty = true;
    setStatus('Saving…');
    pump();
    tellDesktop();
  }
  // The desktop window keeps its own copy of "is a save pending?", so closing never has to ask the page.
  let toldBusy = false;
  function tellDesktop() {
    const busy = dirty || saving;
    const api = window.pywebview && window.pywebview.api;
    if (busy === toldBusy || !api || !api.set_busy) return;
    toldBusy = busy;
    Promise.resolve(api.set_busy(busy)).catch(() => { toldBusy = !busy; });
  }
  async function pump() {
    if (saving || conflict) return;
    saving = true;
    while (dirty && !conflict) {
      dirty = false;
      try {
        const r = await fetch('/api/data', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'X-Pen-Pal': '1' },
          body: JSON.stringify(data),
        });
        if (r.status === 409) {
          conflict = true;
          $('#banner').innerHTML =
            'Pen Pal was changed in another window or on your other computer, so your last edit here was not saved. ' +
            '<button class="small" id="reloadBtn">Reload the latest version</button>';
          $('#reloadBtn').onclick = () => location.reload();
          setStatus('Not saved', true);
          break;
        }
        if (!r.ok) {
          let msg = r.status;
          try { msg = (await r.json()).error || msg; } catch (e) { /* ignore */ }
          throw new Error(msg);
        }
        Object.assign(data, await r.json()); // rev, saveId, savedOn, savedAt, lineage
        if (!dirty) setStatus(savedLabel());
        refreshServer();
      } catch (e) {
        dirty = true;
        setStatus('Not saved (' + e.message + '). Retrying…', true);
        await sleep(3000);
      }
    }
    saving = false;
    tellDesktop();
  }
  // For the test harness and the browser tab's own leave warning.
  window.PenPal = { busy: () => dirty || saving };
  window.addEventListener('beforeunload', (e) => {
    if (dirty || saving) { e.preventDefault(); e.returnValue = ''; }
  });
  // Call after changing `data`. The label is what Undo will say it undid.
  function commit(label) {
    const now = L.snapshot(data);
    if (now !== lastSnap) {
      L.historyRecord(hist, lastSnap, label || 'the last change');
      lastSnap = now;
    }
    render();
    markDirty();
  }
  // For settings-type changes (backup reminders) that should not be undoable.
  function commitQuiet() {
    lastSnap = L.snapshot(data);
    render();
    markDirty();
  }
  function syncUndoButtons() {
    const u = $('#undoBtn'), r = $('#redoBtn');
    if (!u) return;
    const past = hist.past[hist.past.length - 1], fut = hist.future[hist.future.length - 1];
    u.disabled = !past;
    r.disabled = !fut;
    u.title = past ? 'Undo: ' + past.label + ' (Ctrl+Z)' : 'Nothing to undo';
    r.title = fut ? 'Redo: ' + fut.label + ' (Ctrl+Y)' : 'Nothing to redo';
  }
  function stepHistory(redo) {
    const e = (redo ? L.historyRedo : L.historyUndo)(hist, L.snapshot(data));
    if (!e) return;
    data = L.restoreSnapshot(e.json, data);
    lastSnap = L.snapshot(data);
    render();
    markDirty();
    toast((redo ? 'Redid: ' : 'Undid: ') + e.label);
  }

  async function refreshServer() {
    try {
      const r = await fetch('/api/settings');
      if (!r.ok) return;
      const b = await r.json();
      const was = server.lastCopyOk;
      server = { folder: b.backupFolder || '', folderSet: !!b.backupFolder, lastCopyOk: b.mirror ? b.mirror.ok : null, lastCopyAt: b.mirror ? b.mirror.when : '', lastError: b.mirror ? b.mirror.error : '' };
      if (was !== server.lastCopyOk && !editing()) render();
    } catch (e) { /* the server answers /api/data too; settings are optional */ }
  }

  // ---------------------------------------------------------------- small UI helpers
  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
  }
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast('Copied');
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); toast('Copied'); } catch (e2) { toast('Copy failed. Select the text and copy it by hand.'); }
      ta.remove();
    }
  }
  // Returns true once the file is saved (or handed to the browser).
  async function download(name, text, type) {
    const api = window.pywebview && window.pywebview.api;
    if (api && api.save_file) {
      try {
        const where = await api.save_file(name, text);
        if (where) toast('Saved to ' + where);
        return !!where;
      } catch (e) {
        toast('Could not save the file: ' + e);
        return false;
      }
    }
    const blob = new Blob([text], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    return true;
  }
  function saveBytes(name, bytes) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function openDialog(html, onSubmit, onOpen) {
    const dlg = $('#dlg');
    if (dlg.open) dlg.close();
    dlg.classList.remove('wide');
    dlg.innerHTML = '<form id="dlgForm">' + html + '</form>';
    const form = $('#dlgForm');
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const res = onSubmit ? onSubmit(new FormData(form), ev.submitter ? ev.submitter.value : '', form) : true;
      if (res !== false) dlg.close();
    });
    form.addEventListener('click', (ev) => {
      if (ev.target.closest('[data-close]')) dlg.close();
    });
    dlg.showModal();
    if (onOpen) onOpen(form);
  }
  function infoDialog(title, bodyHtml, buttonLabel) {
    openDialog(
      '<h2>' + esc(title) + '</h2>' + bodyHtml +
      '<div class="actions"><span class="grow"></span><button class="primary" type="button" data-close>' + esc(buttonLabel || 'OK') + '</button></div>'
    );
  }
  const setErr = (form, msg) => { $('#dlgErr', form).textContent = msg; return false; };
  const actionsHtml = (opts) =>
    '<div class="err" id="dlgErr" role="alert"></div><div class="actions">' +
    (opts.del ? '<button class="danger" type="submit" value="delete" formnovalidate>Delete</button>' : '') +
    '<span class="grow"></span><button type="button" data-close>Cancel</button>' +
    '<button class="primary" type="submit" value="save">' + esc(opts.save || 'Save') + '</button></div>';

  // ---------------------------------------------------------------- views
  const ICON = {
    desk: '<path d="M3 13h5l2 3h4l2-3h5"/><path d="M5.5 5h13L21 13v6H3v-6z"/>',
    find: '<circle cx="11" cy="11" r="6"/><path d="M16 16l4.5 4.5"/>',
    journals: '<path d="M4 5.5C6.5 4.5 9 4.5 12 6c3-1.5 5.5-1.5 8-.5V19c-2.5-1-5-1-8 .5-3-1.5-5.5-1.5-8-.5z"/><path d="M12 6v13.5"/>',
    poems: '<path d="M4 20l4.2-1L19 8.2 15.8 5 5 15.8z"/><path d="M13.5 7.3l3.2 3.2"/>',
    subs: '<rect x="3" y="6" width="18" height="12" rx="1.5"/><path d="M3.5 7l8.5 6 8.5-6"/>',
    plan: '<path d="M4 6.5l1.5 1.5L8 5M4 12.5L5.5 14 8 11M4 18.5L5.5 20 8 17"/><path d="M12 7h8M12 13h8M12 19h8"/>',
    kit: '<path d="M4 8.5h16V19H4z"/><path d="M9 8.5V6a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 6v2.5"/><path d="M4 13h16M12 11.5v3"/>',
    books: '<path d="M6 3h9l3 3v15H6z"/><path d="M15 3v3h3"/><path d="M9 11h6M9 14.5h6"/>',
    budget: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v9"/><path d="M14.6 9.6c-.4-.8-1.4-1.3-2.6-1.3-1.5 0-2.6.8-2.6 1.9 0 2.6 5.3 1.3 5.3 3.9 0 1.1-1.2 1.9-2.7 1.9-1.3 0-2.3-.5-2.7-1.4"/>',
    insights: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    calendar: '<rect x="3.5" y="5" width="17" height="15" rx="1.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
    import: '<path d="M12 3v11M7.5 9.5L12 14l4.5-4.5"/><path d="M4 15v4.5h16V15"/>',
    export: '<path d="M12 14V3M7.5 7.5L12 3l4.5 4.5"/><path d="M4 15v4.5h16V15"/>',
    bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  };
  const icon = (k, size) => '<svg width="' + (size || 18) + '" height="' + (size || 18) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICON[k] + '</svg>';
  const APPMARK = '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><rect x="1.5" y="5" width="21" height="14" rx="2" fill="currentColor"/><path d="M2.5 6.5l9.5 6.8 9.5-6.8" fill="none" stroke="var(--side)" stroke-width="1.6" stroke-linejoin="round"/><path d="M15.5 16.5h4.5" stroke="var(--red)" stroke-width="1.8" stroke-linecap="round"/></svg>';
  const TABS = [
    ['desk', 'Desk'],
    ['find', 'Find journals'],
    ['plan', 'Plan the month'],
    ['journals', 'My journals'],
    ['poems', 'Poems'],
    ['subs', 'Submissions'],
    ['kit', 'Submission kit'],
    ['books', 'Manuscripts'],
    ['budget', 'Fee budget'],
    ['insights', 'Insights'],
    ['calendar', 'Calendar'],
    ['import', 'Import'],
    ['export', 'Export and backup'],
    ['settings', 'Settings'],
  ];
  function navCount(k) {
    if (k === 'journals') return data.journals.length || '';
    if (k === 'poems') return data.poems.length || '';
    if (k === 'subs') { const n = data.submissions.filter((s) => s.status === 'pending').length; return n ? n + ' out' : ''; }
    if (k === 'books') return data.manuscripts.length || '';
    if (k === 'settings') return upd.result && upd.result.newer ? 'update' : '';
    return '';
  }
  function backupLine() {
    if (server.folderSet && server.lastCopyOk === false) return ['Second copy failed. See Export.', true];
    if (server.folderSet && server.lastCopyOk) return ['Also copied to your second folder', false];
    if (server.folderSet) return ['Second folder set', false];
    return [data.settings.lastBackupDownload ? 'Backup file saved ' + fmtDate(data.settings.lastBackupDownload) : 'No second copy yet', false];
  }
  function applyTheme() {
    const t = data.settings.theme;
    if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
    else delete document.documentElement.dataset.theme;
  }
  function render() {
    applyTheme();
    renderNav();
    const v = { desk: viewDesk, find: viewFind, plan: viewPlan, kit: viewKit, subs: viewSubs, poems: viewPoems, journals: viewJournals, books: viewBooks, budget: viewBudget, insights: viewInsights, calendar: viewCalendar, import: viewImport, export: viewExport, settings: viewSettings }[tab];
    $('#view').innerHTML = v();
    syncUndoButtons();
  }
  function renderNav() {
    const [bl, bad] = backupLine();
    $('#nav').innerHTML = '<div class="brand">' + APPMARK + '<span>Pen Pal</span></div>' +
      TABS.map((t) => '<button class="navitem" data-tab="' + t[0] + '"' + (t[0] === tab ? ' aria-current="page"' : '') + '><span class="dot"></span>' +
        icon(t[0]) + '<span>' + t[1] + '</span>' + (navCount(t[0]) !== '' ? '<span class="count">' + navCount(t[0]) + '</span>' : '') + '</button>').join('') +
      '<div class="navfoot"><span id="saveState" role="status" aria-live="polite" class="' + (saveBad ? 'bad' : '') + '">' + esc(saveText) + '</span>' +
      '<span id="backupState" class="' + (bad ? 'bad' : '') + '">' + esc(bl) + '</span></div>';
  }
  function pageHead(kicker, title, buttons) {
    return '<header class="pagehead"><div><span class="kicker">' + esc(kicker) + '</span><h1>' + esc(title) + '</h1></div>' +
      (buttons ? '<div class="btnrow">' + buttons + '</div>' : '') + '</header>';
  }

  function titlesOf(ids) {
    return ids.map((id) => { const p = L.poemById(data, id); return p ? q(p.title) : '(deleted poem)'; }).join(', ');
  }
  function journalName(id) {
    const j = L.journalById(data, id);
    return j ? j.name : '(deleted journal)';
  }

  function deadlineChip(e) {
    return e.kind === 'closes' ? chip('red', 'Closes') : e.kind === 'deadline' ? chip('red', 'Entry deadline') : chip('open', 'Opens');
  }

  // ----- Desk
  const plainDates = (t) => t.replace(/\d{4}-\d{2}-\d{2}/g, fmtDate);
  const longDate = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' });
  const dueWords = (n) => (n === 0 ? 'today' : n > 0 ? 'in ' + n + ' day' + (n === 1 ? '' : 's') : -n + ' day' + (n === -1 ? '' : 's') + ' ago');
  function needRow(tag, kind, html, buttons) {
    return '<li><div class="tagcol">' + chip(kind, tag) + '</div><div class="what"><div>' + html + '</div><div class="btnrow">' + buttons + '</div></div></li>';
  }
  const sbtn = (label, act, attrs, primary) => '<button class="small' + (primary ? ' primary' : '') + '" data-act="' + act + '"' + (attrs || '') + '>' + esc(label) + '</button>';
  const attr = (k, v) => ' data-' + k + '="' + esc(v) + '"';
  function viewDesk() {
    const t = today();
    let html = pageHead(longDate(t), 'Your desk',
      '<button data-tab="find">' + icon('find', 16) + 'Find journals</button><button data-act="batch">Log several</button><button class="primary" data-act="new-sub">Log a submission</button>');
    if (!data.poems.length) {
      html += '<section class="card note"><h2>Start here</h2><ol style="margin:0 0 12px;padding-left:20px">' +
        '<li><b>Poems:</b> add your titles. Titles and notes only, never the poems themselves.</li>' +
        '<li><b>Find journals:</b> browse the directory and add places you like, or import a list.</li>' +
        '<li><b>Submissions:</b> log each time you send poems out. Pen Pal does the remembering.</li></ol>' +
        '<div class="btnrow"><button class="primary" data-act="bulk-poems">Add my poem titles</button><button data-tab="import">Import my history</button></div></section>';
    }

    // what needs doing
    const rows = [];
    for (const w of L.withdrawals(data, dir)) {
      const jn = w.journal ? w.journal.name : '(deleted journal)';
      const one = w.poems.length === 1;
      const where = w.placedAt.map((x) => (x === 'elsewhere' ? 'elsewhere' : 'by ' + x)).join(' and ');
      const rest = L.activePoemIds(w.sub).length - w.poems.length;
      rows.push(needRow('Withdraw', 'red',
        '<b>' + esc(w.poems.map((x) => q(x.title)).join(', ')) + '</b> ' + (one ? 'was' : 'were') + ' accepted ' + esc(where) + '. ' + esc(jn) + ' still has ' + (one ? 'it' : 'them') +
        (w.sub.sentDate ? ' <span class="sub">(sent ' + fmtDate(w.sub.sentDate) + ')</span>' : '') + '.' +
        (rest ? ' <span class="sub">Only ' + (one ? 'this poem comes' : 'these come') + ' out; the rest of that submission stays.</span>' : ''),
        sbtn('Get the note', 'withdraw-help', attr('id', w.sub.id), true) + sbtn('Already told them', 'withdraw-done', attr('id', w.sub.id))));
    }
    for (const a of L.entryAlerts(data)) {
      for (const e of a.entries) {
        rows.push(needRow('Withdraw', 'red', '<b>' + esc(q(a.manuscript.title)) + '</b> was accepted by ' + esc(a.acceptedAt) + '. ' + esc(e.name) + ' still has it.',
          sbtn('Copy note', 'copy-withdraw-entry', attr('id', e.id)) + sbtn('Mark withdrawn', 'withdraw-entry', attr('id', e.id), true)));
      }
    }
    for (const x of L.queryReminders(data, t)) {
      const jn = x.journal ? x.journal.name : '(deleted journal)';
      const why = x.queried ? 'You followed up on ' + fmtDate(x.queried) + ' and have not heard back.'
        : x.basis === 'history' ? 'Your past answers from them took about ' + x.expected + ' days.'
          : x.basis === 'journal' ? 'They say they usually answer in about ' + x.expected + ' days.'
            : 'That is past the ' + x.expected + ' days you set in Settings for following up.';
      rows.push(needRow('Follow up', 'blue', esc(jn) + ' has had <b>' + esc(titlesOf(L.activePoemIds(x.sub))) + '</b> for ' + x.waiting + ' days. ' + esc(why),
        sbtn('Copy query', 'copy-query', attr('id', x.sub.id)) + sbtn('I followed up', 'queried', attr('id', x.sub.id)) + sbtn('Snooze', 'snooze-query', attr('id', x.sub.id)) + sbtn('Update', 'status-sub', attr('id', x.sub.id))));
    }
    for (const x of L.encouragers(data, t).filter((y) => y.due)) {
      const url = safeUrl(x.journal.url);
      rows.push(needRow('Send again', 'blue', '<b>' + esc(x.journal.name) + '</b> ' + esc(L.warmText(x)) + '. ' + (x.unknown ? 'Pen Pal does not know when they read next, so look at their page.' : x.closes ? 'They are open until ' + fmtDate(x.closes) + '.' : 'They read all year.') +
        (x.sub.notes ? '<div class="sub">' + esc(x.sub.notes) + '</div>' : ''),
        sbtn('Send poems', 'new-sub', attr('journal', x.journal.id), true) + (url ? '<a class="btn small" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">Guidelines</a>' : '') + sbtn('Not now', 'snooze-warm', attr('id', x.sub.id))));
    }
    for (const x of L.rightsReminders(data, t)) {
      rows.push(needRow('Reprint', 'muted', '<b>' + esc(q(x.poem.title)) + '</b> comes out of its exclusive period' + (x.placedAt ? ' with ' + esc(x.placedAt) : '') +
        ' on ' + fmtDate(x.date) + ' (' + dueWords(x.daysAway) + '). After that you can offer it as a reprint where they take them.',
        sbtn('Open poem', 'poem-history', attr('id', x.poem.id))));
    }
    if (upd.result && upd.result.newer) {
      rows.push(needRow('Update', 'blue', 'Pen Pal ' + esc(upd.result.latest) + ' is out. You have ' + esc(upd.result.current) + '.', sbtn('See what changed', 'go-settings')));
    }
    const nudge = L.backupReminder(data, t, server);
    if (nudge) {
      const msg = nudge.kind === 'never' ? 'You have not saved a backup file yet, and there is no second copy of your data.'
        : nudge.kind === 'stale' ? 'Your last backup file was ' + nudge.days + ' days ago.'
          : 'The copy to your second folder failed' + (nudge.error ? ': ' + nudge.error : '.') + ' Your data is still saved on this PC.';
      rows.push(needRow('Backup', 'muted', esc(msg), sbtn('Back up', 'go-export') + sbtn('Remind me in 90 days', 'snooze-backup')));
    }
    let left = '<section class="card"><div class="cardhead"><h2>Needs you</h2><span class="sub">' + (rows.length ? rows.length + ' thing' + (rows.length === 1 ? '' : 's') : '') + '</span></div>' +
      (rows.length ? '<ul class="needs">' + rows.join('') + '</ul>' : '<p class="quiet-line">Nothing needs you right now.</p>') + '</section>';

    const days = data.settings.deskDays;
    const soon = L.upcomingDeadlines(data, t, days);
    left += '<section class="card"><div class="cardhead"><h2>Coming up</h2><span class="sub">next ' + days + ' days</span></div>' +
      (soon.length ? '<ul class="uplist">' + soon.map((e) => {
        const wd = new Date(e.date + 'T00:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short' });
        const md = new Date(e.date + 'T00:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
        const note = e.kind === 'deadline' ? (e.entry.fee ? money(e.entry.fee) + ' fee' : rel(e.daysAway)) : e.recurring && e.kind === 'opens' ? 'every year' : rel(e.daysAway);
        const btn = e.kind === 'closes' ? sbtn('Send poems', 'new-sub', attr('journal', e.journal.id)) : e.kind === 'deadline' ? sbtn('Open', 'edit-entry', attr('id', e.entry.id)) : '';
        return '<li><div class="d">' + md + '<span>' + wd + '</span></div><div>' + deadlineChip(e) + '</div><div class="n">' + esc(e.name) + ' <span class="sub" style="font-weight:400">' + esc(note) + '</span></div><div>' + btn + '</div></li>';
      }).join('') + '</ul>' : '<p class="quiet-line">Nothing opens, closes or is due in the next ' + days + ' days. Dates come from your journals and manuscript entries.</p>') + '</section>';

    // right column: budget and what is out
    const year = Number(t.slice(0, 4));
    const ym = t.slice(0, 7);
    const b = L.budgetSummary(data, ym);
    let right = '<section class="card"><div class="cardhead"><h2>Fee budget</h2><span class="sub">' + esc(L.monthName(ym).split(' ')[0]) + '</span></div>';
    if (b.budget !== null) {
      const pct = (n) => Math.min(100, (n / Math.max(b.budget, 0.01)) * 100).toFixed(1) + '%';
      right += '<div style="display:flex;align-items:baseline;gap:8px"><span class="big">' + (money(b.spent) || '$0') + '</span><span class="sub">of ' + money(b.budget) + '</span></div>' +
        '<div class="meter" role="img" aria-label="' + esc((money(b.spent) || '$0') + ' spent' + (b.planned ? ', ' + money(b.planned) + ' planned' : '') + ', of ' + money(b.budget)) + '">' +
        '<span class="spent" style="width:' + pct(b.spent) + '"></span>' + (b.countPlanned && b.planned ? '<span class="planned" style="left:' + pct(b.spent) + ';width:' + pct(b.planned) + '"></span>' : '') + '</div>' +
        '<p style="margin:0;font-size:13.5px">' + (b.left >= 0 ? money(b.left) + ' left' : money(-b.left) + ' over') + (b.planned && b.countPlanned ? ', counting ' + money(b.planned) + ' in planned entries.' : '.') + '</p>';
    } else {
      right += '<p style="margin:0 0 10px">' + (money(b.spent) || '$0') + ' spent on fees so far this month.</p><button class="small" data-tab="budget">Set a monthly budget</button>';
    }
    right += '</section>';
    const out = data.poems.map((p) => ({ p, subs: L.pendingSubsFor(data, p.id) })).filter((x) => x.subs.length);
    const journalsOut = new Set(data.submissions.filter((s) => s.status === 'pending').map((s) => s.journalId)).size;
    const acceptedThisYear = data.submissions.filter((s) => s.status === 'accepted' && (s.responseDate || '').slice(0, 4) === String(year)).length;
    const outRows = [];
    for (const x of out) for (const s of x.subs) outRows.push({ title: x.p.title, where: journalName(s.journalId), days: s.sentDate ? L.daysBetween(s.sentDate, t) : null });
    outRows.sort((a2, b2) => (b2.days || 0) - (a2.days || 0));
    right += '<section class="card"><div class="mailhead"><div class="stamp" aria-hidden="true"><div><b>' + out.length + '</b><span>OUT NOW</span></div></div>' +
      '<div><h2 style="margin:0">In the mail</h2><p class="sub" style="margin:4px 0 0">' + out.length + ' poem' + (out.length === 1 ? '' : 's') + ' at ' + journalsOut + ' journal' + (journalsOut === 1 ? '' : 's') + '. ' +
      acceptedThisYear + ' accepted this year.</p></div></div>' +
      (outRows.length ? '<ul class="outlist">' + outRows.slice(0, 6).map((r) => '<li><span><b style="font-weight:600">' + esc(r.title) + '</b><span class="sub"> at ' + esc(r.where) + '</span></span><span class="days">' + (r.days === null ? '' : r.days + ' d') + '</span></li>').join('') + '</ul>' +
        (outRows.length > 6 ? '<p class="sub" style="margin:8px 0 0"><button class="link" data-tab="subs">See all ' + outRows.length + '</button></p>' : '')
        : '<p class="quiet-line">Nothing out right now.</p>') + '</section>';
    return html + '<div class="desk"><div>' + left + '</div><div>' + right + '</div></div>';
  }

  // ----- Poems
  function poemWhere(p, state) {
    const rejected = Array.from(new Set(data.submissions.filter((s) => s.status === 'rejected' && s.poemIds.includes(p.id)).map((s) => journalName(s.journalId))));
    let main = '';
    if (state === 'published') {
      const pl = L.placement(data, p.id);
      main = pl.kind === 'submission' ? (pl.journal ? pl.journal.name : '') : [p.publishedWhere, p.publishedDate].filter(Boolean).join(', ');
      main = 'At ' + (main || 'elsewhere');
    } else if (state === 'out') {
      main = 'Out at ' + L.pendingSubsFor(data, p.id).map((s) => journalName(s.journalId)).join(', ');
    }
    return esc(main) + (rejected.length ? '<div class="sub">Declined by ' + esc(rejected.join(', ')) + '</div>' : '');
  }
  const poemSize = (p) => [p.lines ? plural(p.lines, 'line') : '', p.pages ? plural(p.pages, 'page') : '', p.seasons.join(', ')].filter(Boolean).join(', ').replace(/^./, (c) => c.toUpperCase());
  function groupsCard() {
    const t = today();
    if (data.poems.length < 2) return '';
    const list = data.groups.slice().sort((a, b) => a.name.localeCompare(b.name));
    return '<section class="card" id="groups"><div class="cardhead"><h3 style="margin:0">Groups</h3><span class="sub">poems you send out together</span><span class="grow"></span><button class="small" data-act="group-new">New group</button></div>' +
      (list.length ? list.map((g) => {
        const r = L.groupReport(data, g.id, t);
        const placed = r.poems.length - r.free.length;
        return '<div class="grouprow"><div><b>' + esc(g.name) + '</b> ' + (r.out.length ? chip('blue', 'Out at ' + r.out.length) : chip('plain', 'Not out')) + (placed ? ' ' + chip('muted', placed + ' placed') : '') +
          '<div class="sub">' + esc(r.poems.map((p) => p.title).join(', ') || 'Its poems were deleted') + '</div></div><div class="btnrow">' +
          (r.free.length ? '<button class="small" data-act="group-send" data-id="' + esc(g.id) + '">Send out</button>' : '') + '<button class="small" data-act="group-open" data-id="' + esc(g.id) + '">Where it is</button><button class="small" data-act="group-edit" data-id="' + esc(g.id) + '">Edit</button></div></div>';
      }).join('') : '<p class="sub" style="margin:0">Save three or four poems as a group, then send the whole set in one go and see everywhere it is out.</p>') + '</section>';
  }
  function groupEditDialog(id) {
    const g = id ? L.groupById(data, id) : { id: '', name: '', poemIds: [], notes: '' };
    if (!g) return;
    const poems = data.poems.filter((p) => g.poemIds.includes(p.id) || L.poemState(data, p) !== 'published').sort((a, b) => a.title.localeCompare(b.title));
    openDialog('<h2>' + (id ? 'Edit group' : 'New group') + '</h2><label>Name<input name="name" required maxlength="120" placeholder="Family poems" value="' + esc(g.name) + '"></label>' +
      '<fieldset><legend>Poems (three to five suits most journals)</legend>' + poems.map((p) => '<label class="check"><input type="checkbox" name="poem" value="' + esc(p.id) + '"' + (g.poemIds.includes(p.id) ? ' checked' : '') + '> ' + esc(p.title) + (poemSize(p) ? ' <span class="sub">' + esc(poemSize(p)) + '</span>' : '') + '</label>').join('') + '</fieldset>' +
      '<label>Notes<textarea name="notes" rows="2" maxlength="2000">' + esc(g.notes) + '</textarea></label>' + actionsHtml({ del: !!id }),
      (fd, action, form) => {
        if (action === 'delete') {
          if (!confirm('Delete the group ' + q(g.name) + '? Its poems and their history stay.')) return false;
          L.removeGroup(data, id);
          return commit('Deleted a group');
        }
        const r = L.saveGroup(data, { id: id || undefined, name: String(fd.get('name')), poemIds: fd.getAll('poem'), notes: String(fd.get('notes')) });
        if (r.error) return setErr(form, r.error);
        commit('Saved a group');
      }, (form) => $('[name=name]', form).focus());
  }
  function groupDialog(id) {
    const r = L.groupReport(data, id, today());
    if (!r) return;
    const row = (x) => '<tr><td><b>' + esc(x.journal ? x.journal.name : '(deleted journal)') + '</b><div class="sub">' + esc(x.whole ? 'The whole group' : titlesOf(x.ids)) + '</div></td><td>' + (x.sub.sentDate ? fmtDate(x.sub.sentDate) : '') + '</td><td>' +
      (x.waiting.length ? (x.days === 0 ? 'Sent today' : 'Waiting' + (x.days !== null ? ', ' + plural(x.days, 'day') : '')) : x.taken.length ? 'Took ' + esc(titlesOf(x.taken)) : esc({ rejected: 'Declined', withdrawn: 'Withdrawn', accepted: 'Took others' }[x.sub.status] || 'Withdrawn')) + '</td></tr>';
    const table = (rows) => '<table class="mini"><tbody>' + rows.map(row).join('') + '</tbody></table>';
    const placed = r.poems.filter((p) => !r.free.includes(p));
    openDialog('<h2>' + esc(r.group.name) + '</h2><p style="margin:0 0 6px">' + esc(r.poems.map((p) => q(p.title)).join(', ')) + '</p>' +
      '<p class="sub">' + (r.pages ? 'About ' + plural(r.pages, 'page') + (r.unsized ? ', not counting ' + r.unsized + ' with no length noted' : '') + '. ' : '') + (placed.length ? esc(placed.map((p) => q(p.title)).join(', ')) + (placed.length === 1 ? ' is' : ' are') + ' already placed and will be left out when you send the group.' : '') + '</p>' +
      (r.group.notes ? '<p>' + esc(r.group.notes) + '</p>' : '') +
      '<h3>Out now</h3>' + (r.out.length ? table(r.out) : '<p class="sub">Nowhere right now.</p>') + (r.past.length ? '<h3>Before</h3>' + table(r.past) : '') +
      '<div class="actions">' + (r.free.length ? '<button type="button" data-act="group-plan" data-id="' + esc(id) + '">Plan the month with it</button><button type="button" data-act="group-send" data-id="' + esc(id) + '">Send out</button>' : '') + '<span class="grow"></span><button class="primary" type="button" data-close>Close</button></div>', null);
  }
  // Pick a whole group where poems are chosen. Placed poems are left out.
  const usableGroups = () => data.groups.map((g) => ({ g, ids: L.groupReport(data, g.id, today()).free.map((p) => p.id) })).filter((x) => x.ids.length).sort((a, b) => a.g.name.localeCompare(b.g.name));
  const groupPicker = () => { const l = usableGroups(); return l.length ? '<div class="btnrow grouppick"><span class="sub">Use a group:</span>' + l.map((x) => '<button type="button" class="small" data-usegroup="' + esc(x.g.id) + '">' + esc(x.g.name) + '</button>').join('') + '</div>' : ''; };
  const groupIds = (id) => (usableGroups().find((x) => x.g.id === id) || { ids: [] }).ids;

  function viewPoems() {
    const rows = data.poems
      .map((p) => ({ p, state: L.poemState(data, p) }))
      .filter((x) => (ui.poemFilter === 'all' || x.state === ui.poemFilter) && (!ui.poemQuery || x.p.title.toLowerCase().includes(ui.poemQuery.toLowerCase())))
      .sort((a, b) => a.p.title.localeCompare(b.p.title));
    let html = '<div class="toolbar"><h2 style="margin:0">Poems</h2><span class="grow"></span>' +
      '<label class="sub" style="margin:0">Show <select id="poemFilter" style="width:auto">' +
      [['all', 'All'], ['draft', 'Draft'], ['ready', 'Ready'], ['out', 'Out'], ['published', 'Published']]
        .map((o) => '<option value="' + o[0] + '"' + (ui.poemFilter === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select></label>' +
      '<input id="poemQuery" type="search" placeholder="Search titles" aria-label="Search titles" value="' + esc(ui.poemQuery) + '" style="width:12rem">' +
      '<button data-act="obsidian">' + (data.poems.some((p) => p.obsidian) ? 'Obsidian' : 'Link to Obsidian') + '</button><button data-act="bulk-poems">Add several</button><button class="primary" data-act="add-poem">Add poem</button></div>' +
      '<p class="hint">Titles and notes only. Keep the poems themselves wherever you already store them.</p>' + vaultCard() + groupsCard();
    if (!rows.length) {
      return html + '<div class="empty">' + (data.poems.length ? 'No poems match that filter.' : 'No poems yet. Add your titles to get started.') + '</div>';
    }
    // Poems still being worked on get their own part of the list, under the ones that can go out.
    const parts = [['', rows.filter((x) => x.state !== 'draft')], ['Still working on', rows.filter((x) => x.state === 'draft')]].filter((x) => x[1].length);
    html += '<table><thead><tr><th>Title</th><th>Status</th><th>Where</th><th>Notes</th><th></th></tr></thead>' + parts.map(([name, some]) => '<tbody>' +
      (name ? '<tr class="partrow"><th colspan="5" scope="colgroup">' + name + ' <span class="count">' + some.length + '</span></th></tr>' : '') + some.map(({ p, state }) =>
        '<tr><td><b>' + esc(p.title) + '</b>' + (noteButton(p) ? '<div class="sub">' + noteButton(p) + '</div>' : '') + '</td><td>' + chip(state, POEM_LABEL[state]) + '</td><td>' + poemWhere(p, state) + '</td><td class="sub">' + (poemSize(p) ? '<div>' + esc(poemSize(p)) + '</div>' : '') + esc(p.notes) + '</td><td class="nowrap"><div class="btnrow">' +
        (state === 'published' ? '' : '<button class="small" data-act="new-sub" data-poem="' + esc(p.id) + '">Send out</button>') +
        (state === 'published' ? '' : '<button class="small" data-act="poem-history" data-id="' + esc(p.id) + '">Where can it go?</button>') +
        '<button class="small" data-act="poem-history" data-id="' + esc(p.id) + '">History</button>' +
        '<button class="small" data-act="edit-poem" data-id="' + esc(p.id) + '">Edit</button></div></td></tr>').join('') + '</tbody>').join('') + '</table>';
    return html;
  }

  // ----- Find journals (the directory that ships with the app)
  const KIND_CHIP = { open: ['open', 'Open'], soon: ['blue', 'Opens soon'], always: ['open', 'Open all year'], closed: ['muted', 'Closed now'], unknown: ['plain', 'Dates: check site'] };
  function stateChip(st) {
    if (st.kind === 'open') return chip('open', 'Open, closes ' + shortDate(st.closes));
    if (st.kind === 'soon' || st.kind === 'closed') return chip(st.kind === 'soon' ? 'blue' : 'muted', 'Opens ' + shortDate(st.opens));
    return chip(KIND_CHIP[st.kind][0], KIND_CHIP[st.kind][1]);
  }
  const shortDate = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
  const feeText = (fee) => (fee === null ? 'Not confirmed' : fee === 0 ? 'Free' : money(fee));
  const YN_TEXT = { yes: 'Yes', no: 'No', unknown: 'Not confirmed' };
  const FIND_TOGGLES = [['free', 'No fee'], ['sim', 'Takes simultaneous'], ['pays', 'Pays writers'], ['reprints', 'Takes reprints'], ['notSent', 'Not sent to yet']];
  const WHEN_LABEL = { any: 'Any time', open: 'Open now', soon: 'Open or opening soon', closing: 'Closing soon' };
  const SORT_LABEL = { smart: 'Best order', closing: 'Closing soonest', reply: 'Fastest reply', pay: 'Highest pay', fee: 'Lowest fee', name: 'A to Z' };
  const REPLY_CHOICES = [[30, 'a month'], [60, '2 months'], [90, '3 months'], [180, '6 months']];
  const toggleOn = (o, k) => (k === 'free' ? o.maxFee === 0 : !!o[k]);
  const dirStatus = { checking: false, source: 'app', lastCheck: '', error: '', updated: false };
  const payText = (e) => (e.pays === 'yes' ? (e.paysNote || (e.payPerPoem ? '$' + e.payPerPoem + ' per poem' : 'Yes')) : e.pays === 'no' ? (e.paysNote || 'No') : 'Not confirmed');
  function viewFind() {
    const t = today();
    const o = L.normalizeFindOpts(ui.find);
    const res = L.searchDirectory(dir, data, Object.assign({}, o, { q: ui.findQuery, poemId: ui.findPoem }), t);
    if (!res.some((r) => r.entry.id === ui.findSel)) ui.findSel = res.length ? res[0].entry.id : '';
    const links = L.searchLinks(ui.findQuery);
    const n = L.findFilterCount(o);
    const nMore = (o.maxFee !== null && o.maxFee !== 0) + (o.payMin > 0) + (o.maxReply !== null) + !!o.format + o.focus.length + !!ui.findPoem;
    const kicker = (dir.checked ? 'Directory checked ' + fmtDate(dir.checked) + ', ' + dir.journals.length + ' journals' : 'Directory') +
      (dirStatus.checking ? '. Checking for a newer list…' : dirStatus.updated ? '. Updated just now' : '');
    let html = pageHead(kicker, 'Find journals',
      '<button data-act="dir-check" title="Look for a newer directory now"' + (dirStatus.checking ? ' disabled' : '') + '>Check for new journals</button>' +
      '<button data-act="quick-add">Add from a link</button><button data-act="add-journal">Add one by hand</button>');
    if (dirStatus.error) html += '<div class="card alert" style="padding:10px 14px">' + esc(dirStatus.error) + ' The list you have still works.</div>';
    if (dir.journals.length && L.dirIsStale(dir, t)) html += '<div class="card alert">These directory details were checked more than six months ago. Reading periods and fees change, so confirm on each journal\'s site.</div>';
    const saved = data.settings.savedFinds;
    const ready = data.poems.filter((p) => ['ready', 'out'].includes(L.poemState(data, p))).sort((a, b) => a.title.localeCompare(b.title));
    html += '<label class="searchbox">' + icon('find', 19) + '<span class="sr" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">Search journals</span>' +
      '<input id="findQuery" type="search" placeholder="Search by name, place or kind of journal" value="' + esc(ui.findQuery) + '"><span class="sub" style="white-space:nowrap">' + res.length + ' match' + (res.length === 1 ? '' : 'es') + '</span></label>' +
      '<div class="findbar">' +
      '<div class="seg" role="group" aria-label="When">' + L.FIND_WHEN.map((w) => '<button class="toggle" data-act="find-when" data-when="' + w + '" aria-pressed="' + (o.when === w) + '">' + WHEN_LABEL[w] + '</button>').join('') + '</div>' +
      (o.when === 'soon' || o.when === 'closing' ? '<label class="inline">within <input id="findWithin" type="number" min="1" max="365" value="' + o.within + '"> days</label>' : '') +
      '<span class="grow"></span><label class="inline">Sort <select id="findSort">' + L.FIND_SORTS.map((s) => '<option value="' + s + '"' + (o.sort === s ? ' selected' : '') + '>' + SORT_LABEL[s] + '</option>').join('') + '</select></label></div>' +
      '<div class="btnrow">' + FIND_TOGGLES.map(([k, label]) => '<button class="toggle" data-act="find-toggle" data-key="' + k + '" aria-pressed="' + toggleOn(o, k) + '">' + label + '</button>').join('') + '</div>' +
      '<details class="morefilters"' + (ui.findMore ? ' open' : '') + '><summary>More filters' + (nMore ? ' <span class="count">' + nMore + ' on</span>' : '') + '</summary>' +
      '<div class="filtergrid">' +
      '<label>Fee at most ($)<input id="findMaxFee" type="number" min="0" step="0.5" placeholder="Any" value="' + (o.maxFee === null ? '' : o.maxFee) + '"></label>' +
      '<label>Pays at least ($ per poem)<input id="findPayMin" type="number" min="0" step="5" placeholder="Any" value="' + (o.payMin || '') + '"></label>' +
      '<label>Usually replies within<select id="findReply"><option value="">Any time</option>' + REPLY_CHOICES.map(([d, l]) => '<option value="' + d + '"' + (o.maxReply === d ? ' selected' : '') + '>' + l + '</option>').join('') + '</select></label>' +
      '<label>Print or online<select id="findFormat"><option value="">Either</option><option value="print"' + (o.format === 'print' ? ' selected' : '') + '>Print</option><option value="online"' + (o.format === 'online' ? ' selected' : '') + '>Online</option></select></label>' +
      '<label>For a poem<select id="findPoem"><option value="">Any poem</option>' + ready.map((p) => '<option value="' + esc(p.id) + '"' + (ui.findPoem === p.id ? ' selected' : '') + '>' + esc(p.title) + '</option>').join('') + '</select></label>' +
      '</div><div class="sub" style="margin:10px 0 6px">Especially for (every one you pick has to match)</div>' +
      '<div class="btnrow">' + L.FOCUS.map(([k, label]) => '<button class="toggle" data-act="find-focus" data-key="' + k + '" aria-pressed="' + o.focus.includes(k) + '">' + esc(label) + '</button>').join('') + '</div>' +
      '<p class="hint" style="margin:10px 0 0">Reply times, pay and focus only count where the journal states them, so turning these on hides journals that do not say.</p></details>' +
      '<div class="savedrow">' + (saved.length ? '<span class="sub">Saved:</span>' + saved.map((f) => '<span class="savedchip"><button type="button" class="link" data-act="find-load" data-id="' + esc(f.id) + '">' + esc(f.name) + '</button>' +
        '<button type="button" class="x" data-act="find-unsave" data-id="' + esc(f.id) + '" aria-label="Remove saved search ' + esc(f.name) + '">×</button></span>').join('') : '') +
      '<span class="grow"></span>' + (n || ui.findQuery || ui.findPoem ? '<button class="small quiet" data-act="find-clear">Clear</button>' : '') +
      '<button class="small" data-act="find-save">Save this search</button></div>';
    const fitsName = ui.findPoem && L.poemById(data, ui.findPoem) ? L.poemById(data, ui.findPoem).title : '';
    const list = res.length
      ? '<ul class="results">' + res.map((r) => {
        const e = r.entry;
        const chips = [stateChip(r.state), chip('plain', feeText(e.fee) === 'Not confirmed' ? 'Fee: check' : feeText(e.fee))];
        if (e.simSubs === 'yes') chips.push(chip('plain', 'Sim subs OK'));
        if (e.simSubs === 'no') chips.push(chip('red', 'No sim subs'));
        if (e.pays === 'yes') chips.push(chip('plain', e.payPerPoem ? 'Pays $' + e.payPerPoem + '+' : 'Pays'));
        if (e.replyDays) chips.push(chip('plain', '~' + e.replyDays + ' days'));
        e.focus.slice(0, 2).forEach((k) => chips.push(chip('blue', L.focusLabel(k))));
        return '<li><button class="result" data-act="find-pick" data-id="' + esc(e.id) + '" aria-pressed="' + (e.id === ui.findSel ? 'true' : 'false') + '">' +
          '<span class="t"><span>' + esc(e.name) + '</span>' + (r.mine ? '<span class="mine">In your journals</span>' : '') + '</span>' +
          '<span class="l">' + esc(e.note.split('. ')[0].replace(/\.$/, '')) + '.</span><span class="chips">' + chips.join('') + '</span></button></li>';
      }).join('') + '</ul>'
      : '<div class="empty">' + (fitsName ? 'No journals here fit ' + esc(q(fitsName)) + ' with these filters.' : 'No journals match. Try fewer filters or other words.') + '</div>';
    const undated = o.when === 'any' ? 0 : L.searchDirectory(dir, data, Object.assign({}, o, { q: ui.findQuery, poemId: ui.findPoem, when: 'any' }), t).filter((r) => r.state.kind === 'unknown').length;
    const undatedNote = undated ? '<p class="hint" style="margin:12px 2px 0">' + undated + ' more match' + (undated === 1 ? 'es' : '') + ' but ' + (undated === 1 ? 'its' : 'their') + ' reading dates are not confirmed. <button class="link" data-act="find-when" data-when="any">Show them too</button></p>' : '';
    const outside = undatedNote + '<section class="card" style="margin-top:14px"><h3>Not finding it here?</h3><p class="hint">The big databases have thousands more. These open a search on their sites' +
      (ui.findQuery ? ' for <b>' + esc(ui.findQuery) + '</b>' : '') + '. When you find one, copy its guidelines link and use "Add from a link".</p><div class="btnrow">' +
      '<a class="btn small" href="' + esc(links.chillSubs) + '" target="_blank" rel="noopener noreferrer">Search Chill Subs</a>' +
      '<a class="btn small" href="' + esc(links.pw) + '" target="_blank" rel="noopener noreferrer">Search Poets &amp; Writers</a>' +
      '<a class="btn small quiet" href="' + esc(links.pwOpen) + '" target="_blank" rel="noopener noreferrer">Open reading periods list</a></div></section>';
    return html + (fitsName ? '<p class="hint" style="margin:10px 0 0">Showing journals that have not seen ' + esc(q(fitsName)) + (L.pendingSubsFor(data, ui.findPoem).length ? ' and take simultaneous submissions or might' : '') + '.</p>' : '') +
      '<div class="find"><div>' + list + outside + '</div><div>' + findDetail(res.find((r) => r.entry.id === ui.findSel), t) + '</div></div>';
  }
  function findDetail(r, t) {
    if (!r) return '';
    const e = r.entry;
    const period = L.periodText(e, t);
    const ready = data.poems.filter((p) => L.poemState(data, p) === 'ready');
    const warmed = r.mine ? L.encouragement(data, r.mine.id) : null;
    const unseen = r.mine ? ready.filter((p) => !data.submissions.some((s) => s.journalId === r.mine.id && s.poemIds.includes(p.id))) : ready;
    const hist = r.mine
      ? (r.sent ? 'You have sent here ' + r.sent + ' time' + (r.sent === 1 ? '' : 's') + '. ' : 'Nothing sent here yet. ') + (warmed ? 'They ' + L.warmText(warmed) + (warmed.used ? ', and you have sent there again since. ' : '. ') : '') + unseen.length + ' of your ready poems have not been seen by this journal.'
      : 'Not in your journals yet. ' + unseen.length + ' ready poem' + (unseen.length === 1 ? '' : 's') + ' could go here.';
    const changes = r.mine ? L.dirChanges(r.mine, e, t) : [];
    const rules = L.rulesFor(r.mine, e);
    const limits = L.limitsInWords(e);
    const kicker = e.focus.map(L.focusLabel).concat(e.format.map((f) => (f === 'print' ? 'Print' : 'Online')), e.tags).join(' · ') || 'Poetry';
    return '<section class="card detail">' +
      '<span class="kicker" style="display:block;font:500 12px var(--mono);color:var(--muted);letter-spacing:.04em;text-transform:uppercase">' + esc(kicker) + '</span>' +
      '<h2 style="font-size:1.6rem;margin:6px 0 4px">' + esc(e.name) + '</h2>' +
      (safeUrl(e.url) ? '<a href="' + esc(e.url) + '" target="_blank" rel="noopener noreferrer" style="font-size:13.5px">' + esc(e.url.replace(/^https?:\/\//, '')) + '</a>' : '') +
      '<p style="margin:12px 0 6px;font-size:14px;color:var(--ink2)">' + esc(e.note) + '</p>' +
      (limits.length ? '<p style="margin:0 0 8px">' + limits.map((x) => chip('blue', x)).join(' ') + '</p>' : '') +
      '<div class="facts">' +
      [['Reading period', period], ['Fee', feeText(e.fee) + (e.feeNote ? '. ' + e.feeNote : '')], ['Poems per submission', e.maxPoems ? (e.minPoems > 1 ? e.minPoems + ' to ' : 'Up to ') + e.maxPoems : 'Not stated'],
        ['Simultaneous', YN_TEXT[e.simSubs]], ['Pays', payText(e)],
        ['Reprints', YN_TEXT[e.reprints]], ['Usual reply', e.replyDays ? 'About ' + e.replyDays + ' days' : 'Not stated'], ['Right now', stateChip(r.state)]]
        .map(([k, v]) => '<div class="fact"><b>' + k + '</b><span>' + (k === 'Right now' ? v : esc(v)) + '</span></div>').join('') + '</div>' +
      (changes.length ? '<div class="dirchanges"><b>Newer details in the directory</b> <span class="sub">(checked ' + fmtDate(e.checked) + '). Your copy stays as it is unless you take them.</span>' +
        '<table class="mini"><thead><tr><th></th><th>Yours</th><th>Directory</th></tr></thead><tbody>' + changes.map((c) => '<tr><th>' + esc(c.label) + '</th><td>' + esc(c.mine) + '</td><td>' + esc(c.theirs) + '</td></tr>').join('') + '</tbody></table>' +
        '<div class="btnrow"><button class="small primary" data-act="dir-take" data-id="' + esc(e.id) + '">Use these details</button><button class="small" data-act="dir-keep" data-id="' + esc(e.id) + '">Keep mine</button></div></div>' : '') +
      (L.hasRules(rules) ? '<details class="morefilters" style="margin-top:14px"><summary>How they want it sent</summary>' + ruleList(rules) + '</details>' : '') +
      '<div class="yourhist"><b>Your history here:</b> ' + esc(hist) + '</div>' +
      '<div class="btnrow" style="margin-top:16px">' +
      (r.mine ? '<button class="primary" data-act="new-sub" data-journal="' + esc(r.mine.id) + '"' + (ui.findPoem ? ' data-poem="' + esc(ui.findPoem) + '"' : '') + '>Send poems</button><button data-act="edit-journal" data-id="' + esc(r.mine.id) + '">Your notes on it</button>' + (r.mine.alwaysOpen ? '' : bellButton(r.mine, true))
        : '<button class="primary" data-act="find-add" data-id="' + esc(e.id) + '">Add to my journals</button>' +
          (ui.findPoem ? '<button data-act="find-add-send" data-id="' + esc(e.id) + '" data-poem="' + esc(ui.findPoem) + '">Add and send ' + esc(q(L.poemById(data, ui.findPoem).title)) + '</button>' : '')) +
      (safeUrl(e.url) ? '<a class="btn quiet" href="' + esc(e.url) + '" target="_blank" rel="noopener noreferrer">Guidelines</a>' : '') + '</div>' +
      '<p class="sub" style="margin:12px 0 0">Checked ' + (e.checked ? fmtDate(e.checked) : 'by hand') + ' against the journal\'s own guidelines. Details change; read them before you send.</p></section>';
  }
  // A journal's format rules in words.
  function ruleList(r) {
    return '<table class="mini"><tbody>' + L.rulesInWords(r).map(([k, v]) => '<tr><th style="white-space:nowrap">' + esc(k) + '</th><td>' + esc(v) + '</td></tr>').join('') + '</tbody></table>';
  }
  // Directory: the copy in the app, or a newer one Pen Pal downloaded (desktop: through the server).
  async function loadDir() {
    try {
      const r = await fetch('/api/directory');
      if (r.ok) {
        const v = await r.json();
        dir = L.loadDirectory(v.directory);
        Object.assign(dirStatus, { source: v.source, lastCheck: v.lastCheck, error: '' });
        return;
      }
    } catch (e) { /* older server: fall back to the file */ }
    try { const d = await fetch('directory.json'); if (d.ok) dir = L.loadDirectory(await d.json()); } catch (e) { /* the app works without it */ }
  }
  async function checkDir(force) {
    if (dirStatus.checking) return;
    dirStatus.checking = true;
    if (tab === 'find') render();
    try {
      const v = await putJSON('/api/directory/check', { force: !!force });
      const before = dir.journals.length;
      dir = L.loadDirectory(v.directory);
      Object.assign(dirStatus, { source: v.source, lastCheck: v.lastCheck, error: force ? v.error : '', updated: !!v.updated });
      if (v.updated) toast('The directory has been updated: ' + dir.journals.length + ' journals' + (dir.journals.length > before ? ', ' + (dir.journals.length - before) + ' new' : '') + '.');
      else if (force && !v.error) toast('You already have the newest directory.');
    } catch (e) {
      if (force) dirStatus.error = 'Could not check for a newer directory: ' + e.message + '.';
    }
    dirStatus.checking = false;
    if (tab === 'find') render();
  }
  // Quick add: read a journal's guidelines page (or pasted text) and open the journal form filled in.
  function quickAddDialog() {
    openDialog(
      '<h2>Add a journal from its guidelines</h2>' +
      '<p class="hint" style="margin-top:0">Paste the link to the journal\'s submission guidelines. Pen Pal reads the page and fills in what it can find: reading period, fee, poems per submission, simultaneous submissions, pay, reprints and reply time. You check everything before it is saved.</p>' +
      '<label>Guidelines link<input name="url" type="url" placeholder="https://" maxlength="600"></label>' +
      '<details><summary>Or paste the guidelines text</summary><label>Guidelines text<textarea name="text" rows="6" maxlength="200000" placeholder="Paste the submission guidelines here"></textarea></label></details>' +
      '<div class="err" id="dlgErr" role="alert"></div><div class="actions"><span class="grow"></span><button type="button" data-close>Cancel</button><button class="primary" type="submit" value="read">Read it</button></div>',
      (fd, action, form) => {
        const url = String(fd.get('url') || '').trim();
        const text = String(fd.get('text') || '').trim();
        if (!url && !text) return setErr(form, 'Paste a link or the guidelines text.');
        const btn = $('button[value=read]', form);
        btn.disabled = true;
        btn.textContent = 'Reading…';
        const done = (title, body, finalUrl) => {
          const g = L.parseGuidelines(body, title);
          const j = L.journalFromGuidelines(g, L.cleanUrl(finalUrl || url), today());
          $('#dlg').close();
          journalDialog('', j, g.found.length
            ? 'Found: ' + g.found.join(', ') + '. Check each one against the page before you save.'
            : 'Pen Pal could not find the details on that page, so fill them in from the guidelines.');
        };
        if (text) { done('', text, url); return false; }
        putJSON('/api/guidelines', { url }).then((res) => done(res.title, res.text, res.url), (err) => {
          btn.disabled = false;
          btn.textContent = 'Read it';
          setErr(form, err.message + ' You can paste the guidelines text instead.');
          const det = $('details', form);
          if (det) det.open = true;
        });
        return false;
      },
      (form) => $('[name=url]', form).focus()
    );
  }

  // ----- Plan the month
  const KIND_TAG = { long: ['muted', 'Long shot'], quick: ['blue', 'Quick reply'], steady: ['plain', 'Steady'] };
  function currentPlan() {
    const t = today();
    if (ui.planMonth < t.slice(0, 7)) ui.planMonth = L.planDefaultMonth(t);
    return L.planMonth(data, dir, { month: ui.planMonth, budget: ui.planBudget === '' ? undefined : ui.planBudget, poemIds: ui.planPoems || undefined, skip: ui.planSkip, ...(ui.planGroup && ui.planPoems ? { perPacket: ui.planPoems.length } : {}) }, t);
  }
  function viewPlan() {
    const t = today();
    const p = currentPlan();
    const name = L.monthName(p.month), mon = name.split(' ')[0];
    const pr = p.prefs;
    const months = [0, 1, 2, 3, 4, 5].map((i) => L.addMonths(t.slice(0, 7), i));
    const set = L.budgetFor(data.settings, p.month);
    const poems = data.poems.filter((x) => L.poemState(data, x) !== 'published').sort((a, b) => a.title.localeCompare(b.title));
    const using = new Set(ui.planPoems || poems.filter((x) => ['ready', 'out'].includes(L.poemState(data, x))).map((x) => x.id));
    let html = pageHead(name, 'Plan the month', p.picks.length ? '<button data-act="plan-add">Add all to my journals</button><button class="primary" data-act="plan-log">Log these as sent</button>' : '');
    const left = '<section class="card"><div class="planform">' +
      '<label>Month<select id="planMonth">' + months.map((m) => '<option value="' + m + '"' + (m === p.month ? ' selected' : '') + '>' + esc(L.monthName(m)) + '</option>').join('') + '</select></label>' +
      '<label>Submissions this month<input id="planCount" type="number" min="1" max="30" value="' + pr.count + '"></label>' +
      '<label>Poems in each<input id="planPacket" type="number" min="1" max="10" value="' + pr.perPacket + '"></label>' +
      '<label>Fee budget ($)<input id="planBudget" type="number" min="0" step="1" placeholder="' + (set === null ? 'No limit' : set + ' (your budget)') + '" value="' + esc(ui.planBudget) + '"></label></div>' +
      '<label class="check"><input id="planFree" type="checkbox"' + (pr.freeOnly ? ' checked' : '') + '> Only journals that are free to submit to</label>' +
      '<details class="morefilters"><summary>Poems to send <span class="count">' + poems.filter((x) => using.has(x.id)).length + '</span></summary>' + (usableGroups().length ? '<div class="btnrow grouppick" style="margin-top:10px"><span class="sub">Use a group:</span>' + usableGroups().map((x) => '<button class="small" data-act="group-plan" data-id="' + esc(x.g.id) + '" aria-pressed="' + (ui.planGroup === x.g.id) + '">' + esc(x.g.name) + '</button>').join('') + (ui.planPoems ? '<button class="link" data-act="plan-allpoems">All ready poems</button>' : '') + '</div>' : '') + '<div class="btnrow" style="margin-top:10px">' +
      (poems.length ? poems.map((x) => '<button class="toggle" data-act="plan-poem" data-id="' + esc(x.id) + '" aria-pressed="' + using.has(x.id) + '">' + esc(x.title) + '</button>').join('') : '<span class="sub">Add your poem titles on the Poems tab first.</span>') + '</div></details>' +
      '<details class="morefilters"' + (pr.focus.length ? '' : ' open') + '><summary>Favor journals looking for' + (pr.focus.length ? ' <span class="count">' + pr.focus.length + '</span>' : '') + '</summary><div class="btnrow" style="margin-top:10px">' +
      L.FOCUS.map(([k, label]) => '<button class="toggle" data-act="plan-focus" data-key="' + k + '" aria-pressed="' + pr.focus.includes(k) + '">' + esc(label) + '</button>').join('') + '</div>' +
      '<p class="hint" style="margin:10px 0 0">Journals that only take work from certain writers are left out unless you pick that group here. Your picks stay in your own data file.</p></details></section>';
    const total = p.sent + p.picks.length;
    let list = '<section class="card"><div class="cardhead"><h2>' + (p.picks.length ? 'Suggested for ' + esc(mon) : 'Nothing to suggest') + '</h2><span class="sub">' +
      (p.picks.length ? plural(p.picks.length, 'journal') + ', ' + (money(p.feeTotal) || '$0') + ' in known fees' + (p.left === null ? '' : ' of ' + money(p.left) + ' left') : '') + '</span></div>';
    if (p.sent) list += '<p class="hint" style="margin-top:-4px">You have sent ' + p.sent + ' in ' + esc(mon) + ' so far' + (p.picks.length ? '. These would bring you to ' + total + '.' : p.goal ? '.' : ', which meets the number you set. Raise it to see more.') + '</p>';
    if (!p.picks.length && !(p.sent && !p.goal)) list += '<p class="quiet-line">' + (!p.poems ? 'No poems are marked Ready. Mark some on the Poems tab, or pick them on the left.' : 'No journal with confirmed dates fits these settings. Try a higher budget, or turn off "free only".') + '</p>';
    list += '<ul class="planlist">' + p.picks.map((x) => {
      const [cls, word] = KIND_TAG[x.kind];
      return '<li><div class="d">' + shortDate(x.sendBy) + '<span>send by</span></div><div class="what"><div class="t"><b>' + esc(x.name) + '</b> ' + chip(cls, word) + ' ' + chip('plain', x.fee === null ? 'Fee: check' : feeText(x.fee)) + '</div>' +
        (x.reasons.length ? '<div class="sub">' + esc(x.reasons.join('; ').replace(/^./, (c) => c.toUpperCase())) + '.</div>' : '') +
        '<div style="font-size:13.5px;margin-top:3px">' + esc(titlesOf(x.poemIds)) + '</div>' + (x.notes.length ? '<div class="sub">' + esc(x.notes.join(' ')) + '</div>' : '') +
        '<div class="btnrow" style="margin-top:8px">' + (x.opens && x.opens > t ? '' : sbtn('Send', 'plan-send', attr('key', x.key), true)) + sbtn('Not this one', 'plan-skip', attr('key', x.key)) +
        (safeUrl(x.url) ? '<a class="btn small quiet" href="' + esc(x.url) + '" target="_blank" rel="noopener noreferrer">Guidelines</a>' : '') + '</div></div></li>';
    }).join('') + '</ul>' +
      '<p class="sub" style="margin:12px 0 0">' + (p.more ? p.more + ' more could work. ' : '') + (p.unknownDates ? p.unknownDates + ' were left out because their reading dates are not confirmed. ' : '') + (p.tooFew ? p.tooFew + (p.tooFew === 1 ? ' wants' : ' want') + ' more poems than you have free for them. ' : '') +
      (ui.planSkip.length ? '<button class="link" data-act="plan-unskip">Bring back the ' + ui.planSkip.length + ' you passed on</button>' : '') + '</p></section>';
    return html + '<p class="hint" style="margin-top:-8px">Pen Pal mixes a few long shots with places that answer fast, stays inside your budget and spreads your poems around. Nothing is sent or logged until you say so.</p>' +
      '<div class="plan"><div>' + left + '</div><div>' + list + '</div></div>';
  }
  function planPrefs(fields) { L.savePlanPrefs(data, fields); commitQuiet(); }
  const planDraft = (x) => ({ journalId: x.journalId, dirId: x.journalId ? '' : x.dirId, name: x.name, feePaid: x.fee === null ? '' : String(x.fee), poemIds: x.poemIds.slice(), notes: '' });
  function planJournal(x) {
    if (x.journalId) return x.journalId;
    const e = dir.journals.find((y) => y.id === x.dirId);
    const j = L.dirToJournal(e, today(), dir.checked);
    data.journals.push(j);
    return j.id;
  }

  // ----- Submission kit
  const KIT_BIOS = [['bioShort', 'Short bio', 'For journals with a tight limit. Aim for 50 words or fewer.', 3], ['bio', 'Standard bio', 'Used unless a journal sets a limit. 50 to 100 words, third person.', 4], ['bioLong', 'Long bio', 'For features and readings. Optional.', 5]];
  const kitNow = () => Object.assign({}, L.normalizeKit(data.settings.kit), ui.kitDraft || {});
  const kitSample = (k) => {
    const j = data.journals[0] || dir.journals[0] || { name: 'The Journal' };
    const tmp = Object.assign({}, data, { settings: Object.assign({}, data.settings, { kit: k }) });
    const ps = data.poems.filter((p) => L.poemState(data, p) !== 'published').slice(0, 3).map((p) => p.id);
    return { name: j.name, body: L.buildLetter(tmp, j, L.rulesFor(j, L.dirEntryFor(dir, j)), ps, { simultaneous: true }).body };
  };
  function viewKit() {
    const k = kitNow();
    const s = kitSample(k);
    const wc = (key) => { const n = L.wordCount(k[key]); return n + ' word' + (n === 1 ? '' : 's'); };
    return pageHead('Your bio and cover letter', 'Submission kit', '<span class="sub" id="kitState" style="align-self:center">' + (ui.kitDraft ? 'Not saved yet' : '') + '</span><button class="primary" data-act="kit-save">Save kit</button>') +
      '<div class="desk"><div><section class="card"><h2>About you</h2>' +
      '<div class="row2"><label>Name you publish under<input data-kit="name" maxlength="120" value="' + esc(k.name) + '"></label><label>Email<input data-kit="email" type="email" maxlength="200" value="' + esc(k.email) + '"></label></div>' +
      '<label>Social handles<input data-kit="handles" maxlength="400" placeholder="Instagram: @you" value="' + esc(k.handles) + '"></label>' +
      KIT_BIOS.map(([key, label, hint, rows]) => '<label>' + label + ' <span class="sub" data-wc="' + key + '" style="font-weight:400">' + wc(key) + '</span><textarea data-kit="' + key + '" rows="' + rows + '" maxlength="6000">' + esc(k[key]) + '</textarea></label><p class="hint" style="margin-top:-8px">' + hint + '</p>').join('') + '</section>' +
      '<section class="card"><div class="cardhead"><h2>Cover letter</h2><span class="grow"></span>' + (k.letter && k.letter !== L.DEFAULT_LETTER ? '<button class="small" data-act="kit-letter-reset">Use Pen Pal\'s letter</button>' : '') + '</div>' +
      '<label>Letter<textarea data-kit="letter" class="letter" rows="14" maxlength="8000">' + esc(k.letter || L.DEFAULT_LETTER) + '</textarea></label>' +
      '<p class="hint" style="margin:-4px 0 6px">Words in braces are filled in for each journal. Click one to add it.</p><div class="btnrow">' +
      L.LETTER_FIELDS.map(([f, what]) => '<button class="small mono" data-act="kit-insert" data-field="' + f + '" title="' + esc(what) + '">' + f + '</button>').join('') + '</div></section></div>' +
      '<div><section class="card"><div class="cardhead"><h2>How it reads</h2><span class="sub">for ' + esc(s.name) + '</span></div><div class="letterview" id="kitPreview">' + esc(s.body) + '</div></section>' +
      '<section class="card note"><h3>Where this is used</h3><p style="margin:0;font-size:14px">When you send poems, Pen Pal picks the bio that fits the journal\'s limit and writes the letter for you to copy. Your bio and letter are saved with your data, so they are on your iPhone too. Poems themselves are never stored.</p></section></div></div>';
  }

  // ----- Fee budget
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function viewBudget() {
    const ym = ui.budgetMonth;
    const name = L.monthName(ym);
    const thisMonth = L.todayLocal().slice(0, 7);
    const b = L.budgetSummary(data, ym);
    const yr = L.budgetYear(data, ym.slice(0, 4));
    const pct = (n) => (b.budget ? Math.min(100, (n / Math.max(b.budget, 0.01)) * 100) : 0).toFixed(1) + '%';
    const nav = (delta) => { const m = L.addMonths(ym, delta); return '<button data-act="budget-month" data-month="' + m + '">' + esc(L.monthName(m).replace(/ \d{4}$/, m.slice(0, 4) === ym.slice(0, 4) ? '' : ' ' + m.slice(0, 4))) + '</button>'; };
    let html = pageHead(name, 'Fee budget', nav(-1) + (ym !== thisMonth ? '<button data-act="budget-month" data-month="' + thisMonth + '">This month</button>' : '') + nav(1));
    let left = '<section class="card"><div style="display:flex;flex-wrap:wrap;align-items:flex-end;gap:12px 28px;margin-bottom:6px">' +
      '<div><div class="sub">Spent in ' + esc(name) + '</div><div class="big" style="font-size:2.8rem">' + (money(b.spent) || '$0') + '</div></div>';
    if (b.budget !== null) {
      left += '<div style="flex:1;min-width:220px"><div style="display:flex;justify-content:space-between;font-size:12.5px;color:var(--muted)"><span>$0</span><span>Heads-up at ' + money(b.warnAt) + '</span><span>' + money(b.budget) + '</span></div>' +
        '<div class="meter" role="img" aria-label="' + esc((money(b.spent) || '$0') + ' spent, ' + (money(b.planned) || '$0') + ' planned, of a ' + money(b.budget) + ' budget') + '">' +
        '<span class="spent" style="width:' + pct(b.spent) + '"></span>' + (b.countPlanned && b.planned ? '<span class="planned" style="left:' + pct(b.spent) + ';width:' + pct(b.planned) + '"></span>' : '') +
        '<span class="mark" style="left:' + b.warnPct + '%"></span></div>' +
        '<div style="font-size:13.5px">' + (b.left >= 0 ? money(b.left) + ' left' : money(-b.left) + ' over budget') + (b.planned ? '. Planned entries: ' + money(b.planned) + (b.countPlanned ? ', counted.' : ', not counted.') : '.') + '</div></div>';
    } else {
      left += '<p class="hint" style="flex:1">No budget for ' + esc(name) + '. Set one on the right and Pen Pal will warn you before a fee goes over.</p>';
    }
    // The year at a glance: each month's fees, with that month's budget as a line.
    const max = Math.max(1, ...yr.months.map((m) => Math.max(m.spent + m.planned, m.budget || 0)));
    left += '</div><div class="cardhead" style="margin-top:18px"><h3 style="margin:0">' + yr.year + ' by month</h3><span class="sub">' + (money(yr.spent) || '$0') + ' paid' + (yr.planned ? ', ' + money(yr.planned) + ' planned' : '') + ' this year</span></div>' +
      '<div class="mchart" role="img" aria-label="' + esc('Fees by month in ' + yr.year + ': ' + yr.months.map((m, i) => MONTHS[i] + ' ' + (money(m.spent) || '$0') + (m.planned ? ' plus ' + money(m.planned) + ' planned' : '') + (m.budget !== null ? ' of ' + money(m.budget) : '')).join(', ')) + '">' +
      yr.months.map((m, i) => {
        const tot = m.spent + m.planned;
        const over = m.budget !== null && tot > m.budget;
        return '<button type="button" class="mcol' + (m.month === ym ? ' on' : '') + (over ? ' over' : '') + '" data-act="budget-month" data-month="' + m.month + '" title="' + esc(MONTHS[i] + ': ' + (money(m.spent) || '$0') + ' paid' + (m.planned ? ', ' + money(m.planned) + ' planned' : '') + (m.budget !== null ? ', budget ' + money(m.budget) : '')) + '">' +
          (tot ? '<span class="v">' + money(tot) + '</span>' : '') +
          '<div class="bar" style="height:' + ((tot / max) * 150).toFixed(0) + 'px">' + (m.planned ? '<div class="p" style="flex:' + m.planned + '"></div>' : '') + (m.spent ? '<div class="s" style="flex:' + m.spent + '"></div>' : '') + '</div>' +
          (m.budget !== null ? '<i class="cap" style="bottom:' + ((m.budget / max) * 150).toFixed(0) + 'px"></i>' : '') + '</button>';
      }).join('') + '</div><div class="mlabels" aria-hidden="true">' + MONTHS.map((m, i) => '<span' + (yr.months[i].month === ym ? ' class="on"' : '') + '>' + m + '</span>').join('') + '</div>' +
      '<div class="legend"><span><i style="background:var(--blue)"></i>Paid</span><span><i style="background:repeating-linear-gradient(135deg,var(--blue-mid) 0 3px,var(--blue-soft) 3px 5px)"></i>Planned entry</span><span><i class="capkey"></i>Monthly budget</span></div></section>';
    const later = Object.keys(L.normalizeSettings(data.settings).monthlyBudget).filter((k) => k > ym).sort()[0];
    let right = '<section class="card"><h2>Monthly budget</h2>' +
      '<label>Budget for fees each month ($)<input id="budgetAmount" type="number" min="0" step="1" inputmode="decimal" value="' + (b.budget === null ? '' : b.budget) + '"></label>' +
      '<p class="hint" style="margin:-4px 0 10px">Applies from ' + esc(name) + ' on' + (later ? ', until the change you made for ' + esc(L.monthName(later)) : '') + '. Earlier months keep the budget they had.</p>' +
      '<label>Give me a heads-up at (% of the budget)<input id="budgetWarn" type="number" min="1" max="100" step="1" value="' + b.warnPct + '"></label>' +
      '<label class="check"><input id="countPlanned" type="checkbox"' + (b.countPlanned ? ' checked' : '') + '> Count planned contest entries</label>' +
      '<div class="btnrow" style="margin-top:12px"><button class="primary" data-act="budget-save">Save budget</button>' + (b.budget !== null ? '<button data-act="budget-clear">Remove from ' + esc(name.split(' ')[0]) + ' on</button>' : '') + '</div>' +
      '<p class="hint" style="margin-top:12px">Fees come from what you enter as "Fee paid" on submissions and manuscript entries. Unsent entries count as planned in the month of their deadline.</p></section>';
    right += '<section class="card"><h2>Fees in ' + esc(name) + '</h2>' + (b.items.length
      ? '<table><tbody>' + b.items.map((i) => '<tr><td class="datecell">' + shortDate(i.date) + '</td><td><b>' + esc(i.name) + '</b><div class="sub">' + esc(i.what) + '</div></td><td class="num mono" style="' + (i.planned ? 'color:var(--blue)' : '') + '">' + money(i.amount) + '</td></tr>').join('') + '</tbody></table>'
      : '<p class="hint">No fees recorded for ' + esc(name) + '.</p>') + '</section>';
    return html + '<div class="budget"><div>' + left + '</div><div>' + right + '</div></div>';
  }

  // ----- Import
  function viewImport() {
    return pageHead('Bring things in', 'Import') +
      '<div class="desk"><div>' +
      '<section class="card"><h2>Your submission history</h2><p>A spreadsheet of where you have sent poems, saved as CSV: one row per submission, with the journal, the poem titles, the date sent, and what happened. ' +
      'An export from another tracker works if it has those columns.</p><p class="hint">Journals and poem titles you do not have yet are added for you. Rows you already have are skipped. You see everything before it is added.</p>' +
      '<label class="btn primary" style="margin:0;font-weight:600">Choose a CSV of submissions<input id="importSubsFile" type="file" accept=".csv,.tsv,.txt,text/csv" hidden></label></section>' +
      '<section class="card"><h2>A list of journals</h2><p>One journal per row: name, website, reading dates, fee, how many poems, simultaneous submissions. Any spreadsheet saved as CSV.</p>' +
      '<label class="btn" style="margin:0;font-weight:600">Choose a CSV of journals<input id="importFile" type="file" accept=".csv,.tsv,.txt,text/csv" hidden></label></section>' +
      '</div><div><section class="card note"><h3>From Excel or Google Sheets</h3><p style="margin:0;font-size:14px">Excel: File, Save As, "CSV UTF-8". Google Sheets: File, Download, "Comma-separated values". ' +
      'Dates like 3/4/2026 are read month first. Titles in one cell can be split with a semicolon: Salt Line; Low Tide.</p></section></div></div>';
  }

  // ----- Settings
  function updateCard() {
    const r = upd.result, d = upd.dl;
    let body = '<p style="margin:0 0 4px">You have Pen Pal <b>' + esc(info.version || '') + '</b>.</p>';
    if (upd.checking) body += '<p class="hint">Checking GitHub…</p>';
    else if (upd.error) body += '<p class="hint" style="color:var(--red)">' + esc(upd.error) + '</p>';
    else if (r && r.error) body += '<p class="hint" style="color:var(--red)">' + esc(r.error) + '</p>';
    else if (r && !r.newer) body += '<p class="hint">You have the latest version.</p>';
    else if (r && r.newer) {
      body += '<p style="margin:10px 0 0"><b>Pen Pal ' + esc(r.latest) + ' is available</b>' + (r.size ? ' <span class="sub">(' + (r.size / 1048576).toFixed(1) + ' MB)</span>' : '') + '.</p>' +
        (r.notes ? '<div class="notes">' + esc(r.notes) + '</div>' : '');
      if (!r.canInstall) {
        body += '<p class="hint" style="margin-top:10px">' + (info.desktop ? 'Pen Pal cannot write to the folder it is in, so it cannot replace itself. ' : 'Updates install themselves in the PenPal.exe app. ') +
          'Download the new version from the releases page.</p><a class="btn small" href="' + esc(r.page || RELEASES) + '" target="_blank" rel="noopener noreferrer">Open the releases page</a>';
      } else if (d && d.state === 'downloading') {
        const pct = d.total ? Math.round((d.got / d.total) * 100) : 0;
        body += '<div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '" aria-label="Download progress"><span style="width:' + pct + '%"></span></div><p class="sub" style="margin:0">Downloading… ' + pct + '%</p>';
      } else if (d && d.state === 'ready') {
        body += '<p style="margin:10px 0 8px">Downloaded and checked. Pen Pal will close and open again on the new version. Your data stays where it is.</p>' +
          '<button class="primary" data-act="update-apply"' + (upd.applying ? ' disabled' : '') + '>' + (upd.applying ? 'Restarting…' : 'Restart and update') + '</button>';
      } else {
        if (d && d.state === 'error') body += '<p class="hint" style="color:var(--red)">' + esc(d.error) + '</p>';
        body += '<div class="btnrow" style="margin-top:10px"><button class="primary" data-act="update-download">Download and install</button></div>';
      }
    }
    body += '<div class="btnrow" style="margin-top:12px"><button data-act="update-check"' + (upd.checking ? ' disabled' : '') + '>Check for updates</button>' +
      '<a class="btn quiet" href="' + RELEASES + '" target="_blank" rel="noopener noreferrer">All releases</a></div>' +
      '<label class="check" style="margin-top:12px"><input id="checkUpdates" type="checkbox"' + (data.settings.checkUpdates ? ' checked' : '') + '> Check for updates when Pen Pal opens</label>' +
      '<p class="hint" style="margin:0">This asks GitHub for the newest release. Nothing about you or your poems is sent. Each download is checked against the fingerprint GitHub publishes before it is installed.</p>';
    return '<section class="card" id="updateCard"><h2>Updates</h2>' + body + '</section>';
  }
  function viewSettings() {
    const st = data.settings;
    const radio = (name, value, label, checked) => '<label><input type="radio" name="' + name + '" value="' + value + '"' + (checked ? ' checked' : '') + '>' + label + '</label>';
    const left = '<section class="card"><h2>Appearance</h2><h3>Theme</h3><div class="choice" role="radiogroup" aria-label="Theme">' +
      radio('theme', 'system', 'Match Windows', st.theme === 'system') + radio('theme', 'light', 'Light', st.theme === 'light') + radio('theme', 'dark', 'Dark', st.theme === 'dark') + '</div>' +
      '<h3 style="margin-top:16px">Title bar</h3><div class="choice" role="radiogroup" aria-label="Title bar">' +
      radio('titleBar', 'custom', 'Pen Pal title bar', info.titleBar !== 'windows') + radio('titleBar', 'windows', 'Standard Windows title bar', info.titleBar === 'windows') + '</div>' +
      '<p class="hint">' + (info.desktop ? 'Takes effect the next time you open Pen Pal. ' : 'This applies to the PenPal.exe app. ') +
      'Both work with Snap layouts and Win+arrow keys.</p></section>' +
      '<section class="card"><h2>Reminders</h2>' +
      '<label>Suggest a follow-up after this many days<input id="followUpDays" type="number" min="14" max="365" step="1" value="' + st.followUpDays + '"></label>' +
      '<p class="hint" style="margin-top:-6px">Used when Pen Pal does not know a journal\'s usual reply time from your history or your notes on it.</p>' +
      '<label>Show deadlines on the Desk for the next (days)<input id="deskDays" type="number" min="7" max="180" step="1" value="' + st.deskDays + '"></label>' +
      '<button class="primary" data-act="save-reminders">Save</button></section>' + remindCard();
    const right = updateCard() +
      dataCard() + obsidianCard() +
      '<section class="card"><h2>About</h2><p style="margin:0;font-size:14px">Pen Pal ' + esc(info.version || '') + '. Your poems stay in your own files; Pen Pal keeps titles and notes.<br>' +
      'Journal directory: ' + dir.journals.length + ' journals, checked ' + (dir.checked ? fmtDate(dir.checked) : 'by hand') + '.</p>' +
      '<p style="margin:10px 0 0"><a href="https://github.com/ThatOneGuyCpr/pen-pal" target="_blank" rel="noopener noreferrer">Pen Pal on GitHub</a></p></section>';
    return pageHead('Pen Pal ' + (info.version || ''), 'Settings') + '<div class="desk"><div>' + left + '</div><div>' + right + '</div></div>';
  }
  // Redraw only what shows update state, so a page you are typing in is left alone.
  function redrawUpdates() {
    if (tab === 'settings') { const el = $('#updateCard'); if (el) el.outerHTML = updateCard(); renderNav(); }
    else if (tab === 'desk') render();
    else renderNav();
  }
  async function checkForUpdates(force, quiet) {
    upd.checking = true;
    upd.error = '';
    if (!quiet) redrawUpdates();
    try {
      const r = await fetch('/api/update' + (force ? '?force=1' : ''));
      upd.result = await r.json();
      upd.dl = upd.result.download || null;
      if (upd.dl && upd.dl.state === 'downloading') pollDownload();
    } catch (e) {
      if (!quiet) upd.error = 'Could not check for updates. Is Pen Pal still running?';
    }
    upd.checking = false;
    if (!quiet || (upd.result && upd.result.newer)) redrawUpdates();
  }
  async function pollDownload() {
    for (;;) {
      await new Promise((res) => setTimeout(res, 600));
      try { upd.dl = await (await fetch('/api/update/status')).json(); } catch (e) { break; }
      if (tab === 'settings') redrawUpdates();
      if (upd.dl.state !== 'downloading') break;
    }
  }
  async function putJSON(url, body) {
    const r = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Pen-Pal': '1' }, body: JSON.stringify(body || {}) });
    const b = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(b.error || 'HTTP ' + r.status);
    return b;
  }

  // ----- the desktop window's own title bar
  const desktopApi = () => (window.pywebview && window.pywebview.api) || null;

  // ----- a data folder shared between computers (iCloud Drive and the like)
  const sync = { conflicts: [], lost: null, busy: false };
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
  const countsText = (c) => c ? plural(c.journals, 'journal') + ', ' + plural(c.poems, 'poem') + ', ' + plural(c.submissions, 'submission') : '';
  const savedText = (c) => {
    if (!c || !c.savedAt) return '';
    const t = new Date(c.savedAt);
    return 'saved ' + (isNaN(t) ? c.savedAt : t.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })) + (c.savedOn ? ' on ' + c.savedOn : '');
  };
  const currentCounts = () => ({ journals: data.journals.length, poems: data.poems.length, submissions: data.submissions.length, savedOn: data.savedOn, savedAt: data.savedAt });

  async function reloadData(msg) {
    const r = await fetch('/api/data');
    const body = await r.json();
    if (!r.ok) throw new Error(body.error || r.status);
    data = L.normalize(body);
    lastSnap = L.snapshot(data);
    hist.past.length = 0; // undo would bring back what the other computer changed
    hist.future.length = 0;
    render();
    if (msg) toast(msg);
    checkReminders();
  }
  // Every few seconds (and when the window comes back into focus): has the file changed underneath us?
  const editing = () => {
    const el = document.activeElement;
    return $('#dlg').open || !!(el && el.closest && el.closest('#view') && /^(input|textarea|select)$/i.test(el.tagName) && !/^(checkbox|radio|file)$/.test(el.type || ''));
  };
  async function watchFile() {
    if (!data || sync.busy || conflict || document.visibilityState === 'hidden') return;
    let st;
    try {
      const r = await fetch('/api/data/stat');
      if (!r.ok) return;
      st = await r.json();
    } catch (e) { return; }
    const before = JSON.stringify([sync.conflicts, sync.lost]);
    sync.conflicts = st.conflicts || [];
    sync.lost = st.lost || null;
    if (JSON.stringify([sync.conflicts, sync.lost]) !== before) renderSyncNote();
    if (st.saveId === data.saveId || st.lost || dirty || saving || editing()) return; // mid-edit: the next save is refused and offers a reload
    try { await reloadData('Updated with changes ' + (savedText(st) || 'saved elsewhere') + '.'); } catch (e) { /* try again next time */ }
  }
  function renderSyncNote() {
    const el = $('#syncNote');
    if (!el) return;
    let h = '';
    if (sync.lost) {
      h += '<div class="syncrow"><div><b>Changes made on this PC were replaced.</b> Your other computer saved a version (' + esc(savedText(sync.lost.theirs) + ', ' + countsText(sync.lost.theirs)) +
        ') that does not include this PC\'s last save (' + esc(savedText(sync.lost.mine) + ', ' + countsText(sync.lost.mine)) + '). Whichever you do not keep goes to this PC\'s backups folder.</div>' +
        '<div class="btnrow"><button class="small primary" data-act="sync-restore">Put this PC\'s version back</button><button class="small" data-act="sync-keep">Keep the other version</button></div></div>';
    }
    for (const c of sync.conflicts) {
      h += '<div class="syncrow"><div><b>Your cloud folder has a second copy of your data:</b> ' + esc(c.name) + ' (' + esc(c.summary ? countsText(c.summary) + (savedText(c.summary) ? ', ' + savedText(c.summary) : '') : 'Pen Pal cannot read it') +
        '). Pen Pal is using tracker.json (' + esc(countsText(currentCounts())) + '). The one you do not keep goes to this PC\'s backups folder.</div>' +
        '<div class="btnrow"><button class="small primary" data-act="conflict-keep" data-name="' + esc(c.name) + '">Keep the one in use</button>' +
        (c.summary ? '<button class="small" data-act="conflict-use" data-name="' + esc(c.name) + '">Use the copy instead</button>' : '') + '</div></div>';
    }
    el.innerHTML = h;
  }
  async function resolveSync(body, after) {
    sync.busy = true;
    try {
      await putJSON('/api/sync', body);
      sync.lost = null;
      sync.conflicts = sync.conflicts.filter((c) => c.name !== body.name);
      renderSyncNote();
      if (after) await reloadData(after);
    } catch (e) {
      toast('Could not do that: ' + e.message);
    } finally {
      sync.busy = false;
    }
  }
  function dataCard() {
    const canOpen = desktopApi() && desktopApi().open_data_folder;
    const where = info.dataCloud ? ', in ' + info.dataCloud + '. Point Pen Pal on your other computer at the same folder to share it.' : info.dataCustom ? '.' : ', on this PC.';
    return '<section class="card" id="dataCard"><h2>Your data</h2><p class="hint">Saved in <code>' + esc(info.dataFolder || 'the data folder') + '</code>' + esc(where) +
      ' Daily copies go in this PC\'s own backups folder.</p>' +
      '<div class="btnrow">' + (canOpen ? '<button class="small" data-act="open-data-folder">Open the data folder</button>' : '') +
      '<button class="small" data-act="data-folder">' + (info.dataCustom ? 'Change folder' : 'Keep it in iCloud Drive or another synced folder') + '</button>' +
      (info.dataCustom ? '<button class="small" data-act="data-folder-local">Move back to this PC</button>' : '') +
      '<button class="small" data-tab="export">Backups and second folder</button></div></section>';
  }
  async function dataFolderDialog(backHome) {
    if (dirty || saving) { toast('One moment: your last change is still saving.'); return; }
    let loc;
    try { loc = await (await fetch('/api/location')).json(); } catch (e) { toast('Could not look up the data folder.'); return; }
    const a = desktopApi();
    let checked = null;
    openDialog(
      '<h2>' + (backHome ? 'Move your data back to this PC' : 'Where to keep your data') + '</h2>' +
      (backHome
        ? '<p class="hint" style="margin-top:0">Pen Pal goes back to keeping your data in this PC\'s own folder. Your other computer will stop seeing changes made here.</p>'
        : '<p class="hint" style="margin-top:0">Pick a folder that iCloud Drive (or OneDrive, Dropbox, Google Drive) keeps in sync. On your other computer, choose the same folder and use the data that is already there.</p>' +
          (loc.suggestions.length ? '<div class="btnrow" style="margin:0 0 12px">' + loc.suggestions.map((g) => '<button type="button" class="small" data-pick="' + esc(g.path) + '">' + esc(g.label) + '</button>').join('') + '</div>' : '')) +
      '<label>Folder<div class="folderrow"><input name="folder" autocomplete="off" spellcheck="false" placeholder="C:\\Users\\you\\iCloudDrive\\Pen Pal" value="' + esc(backHome ? loc.local : '') + '">' +
      (a && a.pick_folder ? '<button type="button" class="small" id="browseFolder">Browse</button>' : '') + '</div></label>' +
      '<p id="folderInfo" class="hint" aria-live="polite"></p>' +
      '<div class="err" id="dlgErr" role="alert"></div><div class="actions"><span class="grow"></span><button type="button" data-close>Cancel</button><span id="folderBtns" class="btnrow"></span></div>',
      (fd, action, form) => {
        if (!checked || !['move', 'use', 'replace'].includes(action)) return false;
        if (action === 'replace' && !confirm('Replace the Pen Pal data in that folder with this PC\'s? What is there now goes to this PC\'s backups folder first.')) return false;
        sync.busy = true;
        putJSON('/api/location', { folder: checked, mode: action }).then(() => {
          $('#dlg').close();
          toast(action === 'use' ? 'Switched to the data in that folder.' : 'Moved. Pen Pal now saves there.');
          setTimeout(() => location.reload(), 700);
        }, (e) => { sync.busy = false; setErr(form, e.message); });
        return false;
      },
      (form) => {
        const input = $('[name=folder]', form);
        const check = async () => {
          checked = null;
          $('#folderBtns', form).innerHTML = '';
          $('#folderInfo', form).textContent = '';
          setErr(form, '');
          const v = input.value.trim();
          if (!v) return;
          let res;
          try { res = await (await fetch('/api/location/check?folder=' + encodeURIComponent(v))).json(); } catch (e) { setErr(form, 'Could not check that folder.'); return; }
          if (input.value.trim() !== v) return; // typed on since
          if (!res.ok) { setErr(form, res.error); return; }
          checked = res.folder;
          const label = res.cloud ? ' (' + res.cloud + ')' : '';
          if (res.hasData) {
            $('#folderInfo', form).textContent = 'This folder' + label + ' already has Pen Pal data: ' + countsText(res.summary) + (savedText(res.summary) ? ', ' + savedText(res.summary) : '') +
              '. This PC has ' + countsText(currentCounts()) + '. Whichever you do not keep is set aside, not deleted.';
            $('#folderBtns', form).innerHTML = '<button type="submit" value="replace">Replace it with this PC\'s data</button><button class="primary" type="submit" value="use">Use that data</button>';
          } else {
            $('#folderInfo', form).textContent = (res.create ? 'Pen Pal will create this folder' + label + '. ' : 'This folder' + label + ' has no Pen Pal data yet. ') +
              'Your data (' + countsText(currentCounts()) + ') moves there, and the old copy is kept on this PC under a new name.';
            $('#folderBtns', form).innerHTML = '<button class="primary" type="submit" value="move">Move my data here</button>';
          }
        };
        let t;
        input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(check, 350); });
        form.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => { input.value = b.dataset.pick; check(); }));
        const br = $('#browseFolder', form);
        if (br) br.addEventListener('click', async () => { const f = await a.pick_folder(input.value || ''); if (f) { input.value = f; check(); } });
        if (input.value) check(); else input.focus();
      }
    );
  }

  // ----- poems kept in Obsidian. Which note is which, and what counts as a line, is decided in logic.js.
  let vaultNow = { vault: '', name: '', error: '', known: [] }; // where the vault is on this PC
  async function loadVault() {
    try { const r = await fetch('/api/obsidian'); if (r.ok) vaultNow = await r.json(); } catch (e) { /* optional */ }
  }
  async function listNotes() {
    const r = await fetch('/api/obsidian/notes');
    const b = await r.json();
    if (!r.ok) throw new Error(b.error || 'HTTP ' + r.status);
    return b;
  }
  // Opens each note just long enough to count its lines. The text is not kept, here or in the data file.
  async function countNotes(items, onPart) {
    const out = new Map();
    for (let i = 0; i < items.length; i += 20) {
      const part = items.slice(i, i + 20);
      const res = await putJSON('/api/obsidian/read', { paths: part.map((x) => x.path) });
      for (const x of part) {
        const n = res.notes[x.path] || { error: 'Could not open the note.' };
        out.set(x.path, n.error ? { error: n.error } : L.countLines(n.text, x.title));
      }
      if (onPart) onPart(out);
    }
    return out;
  }
  function openNote(poem) {
    const link = L.noteLink(data, poem);
    if (!link) { toast('Link this poem to its note first.'); return; }
    const a = desktopApi();
    if (a && a.open_note) { a.open_note(link).then((err) => { if (err) toast(err); }, () => toast('Could not open Obsidian.')); return; }
    const el = document.createElement('a');
    el.href = link;
    document.body.appendChild(el);
    el.click();
    el.remove();
  }
  const noteButton = (p, cls) => (L.noteLink(data, p) ? '<button type="button" class="' + (cls || 'link') + '" data-act="open-note" data-id="' + esc(p.id) + '">Open in Obsidian</button>' : '');
  function obsidianCard() {
    const saved = data.settings.obsidian.vault;
    const n = data.poems.filter((p) => p.obsidian).length;
    const linked = n ? n + ' of your ' + data.poems.length + ' poems ' + (n === 1 ? 'is' : 'are') + ' linked to a note.' : 'No poems are linked yet.';
    return '<section class="card" id="obsidianCard"><h2>Obsidian</h2>' +
      (vaultNow.vault
        ? '<p style="margin:0 0 6px">Your vault: <b>' + esc(vaultNow.name) + '</b>. ' + esc(linked) + '</p><p class="hint"><code>' + esc(vaultNow.vault) + '</code></p>' + (vaultNow.error ? '<p class="hint" style="color:var(--red)">' + esc(vaultNow.error) + '</p>' : '')
        : saved ? '<p style="margin:0 0 6px">Your poems are linked to the vault <b>' + esc(saved) + '</b>. ' + esc(linked) + '</p><p class="hint">Opening a note works as it is. To match notes and count lines here, show Pen Pal where the vault is on this PC.</p>'
          : '<p class="hint" style="margin-top:0">If your poems live in Obsidian, link the vault: open a poem\'s note from here, and have its lines counted for you. Pen Pal opens a note only to count it. The poems are never saved here.</p>') +
      '<div class="btnrow">' + (vaultNow.vault ? '<button class="small primary" data-act="obsidian">Match my poems</button><button class="small" data-act="obsidian-vault">Change vault</button><button class="small" data-act="obsidian-off">Disconnect this PC</button>'
        : '<button class="small primary" data-act="obsidian-vault">' + (saved ? 'Find the vault on this PC' : 'Link my vault') + '</button>') + '</div></section>';
  }
  function vaultDialog() {
    const a = desktopApi();
    const known = vaultNow.known || [];
    openDialog(
      '<h2>Your Obsidian vault</h2><p class="hint" style="margin-top:0">Pen Pal lists your notes by name and opens a poem\'s note only to count its lines. It never changes your vault, and never saves a poem.</p>' +
      (known.length ? '<div class="sub" style="margin:0 0 6px">Vaults Obsidian has on this PC:</div><div class="btnrow" style="margin:0 0 12px">' + known.map((v) => '<button type="button" class="small" data-pick="' + esc(v.path) + '" title="' + esc(v.path) + '">' + esc(v.name) + '</button>').join('') + '</div>' : '') +
      '<label>Vault folder<div class="folderrow"><input name="vault" autocomplete="off" spellcheck="false" placeholder="C:\\Users\\you\\iCloudDrive\\iCloud~md~obsidian\\Notes" value="' + esc(vaultNow.vault || (known.length === 1 ? known[0].path : '')) + '">' +
      (a && a.pick_folder ? '<button type="button" class="small" id="browseVault">Browse</button>' : '') + '</div></label>' + actionsHtml({ save: 'Use this vault' }),
      (fd, action, form) => {
        const v = String(fd.get('vault') || '').trim();
        if (!v) return setErr(form, 'Pick your vault, or paste the path to it.');
        putJSON('/api/obsidian', { vault: v }).then((res) => {
          vaultNow = res;
          L.saveVault(data, Object.assign({ vault: res.name }, res.inside ? { folder: res.inside } : res.name === data.settings.obsidian.vault ? {} : { folder: '' }));
          commitQuiet();
          notesDialog();
        }, (e) => setErr(form, e.message));
        return false;
      },
      (form) => {
        const input = $('[name=vault]', form);
        form.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => { input.value = b.dataset.pick; }));
        const br = $('#browseVault', form);
        if (br) br.addEventListener('click', async () => { const f = await a.pick_folder(input.value || ''); if (f) input.value = f; });
        input.focus();
      }
    );
  }
  // Every poem next to its note, with the line count, plus notes that are not poems here yet.
  async function notesDialog() {
    let found;
    try { found = await listNotes(); } catch (e) { toast(e.message); return; }
    if (!found.notes.length) { infoDialog('No notes there', '<p>Pen Pal found no notes in ' + esc(vaultNow.name) + '. Check that it is the vault Obsidian opens.</p>'); return; }
    let folder = L.guessNoteFolder(found.folders, data.settings.obsidian.folder), m, counts = new Map(), run = 0;
    // Folder choices are tried on a copy, so Cancel leaves everything as it was.
    const trial = Object.assign({}, data, { settings: Object.assign({}, data.settings) });
    const STAGE_WORD = { ready: 'Finished', draft: 'Still working on' };
    const lineText = (poem, path) => {
      const c = counts.get(path);
      if (!path) return '';
      if (!c) return 'Reading…';
      if (c.error) return c.error;
      return c.lines ? c.lines + (poem.lines && poem.lines !== c.lines ? ' (you had ' + poem.lines + ')' : '') : 'No lines found';
    };
    openDialog(
      '<h2>Poems in Obsidian</h2><p class="hint" style="margin-top:0">Pen Pal matched these by title. Fix any that are wrong, or clear one to leave it unlinked. Line counts go on the poem, so its length is checked against each journal\'s limits.</p>' +
      '<label>Your poems are in<select name="folder"><option value="">The whole vault (' + plural(found.notes.length, 'note') + ')</option>' + found.folders.map((f) => '<option value="' + esc(f.path) + '"' + (f.path === folder ? ' selected' : '') + '>' + esc(f.path) + ' (' + f.count + ')</option>').join('') + '</select></label>' +
      '<div id="noteFolders"></div><datalist id="noteList"></datalist><div id="noteRows"></div>' + actionsHtml({ save: 'Save' }),
      (fd, action, form) => {
        const links = m.rows.map((r) => ({ poemId: r.poem.id, path: r.path, lines: (counts.get(r.path) || {}).lines }));
        const known = new Set(found.notes.map((n) => n.path));
        const bad = m.rows.find((r) => r.path && !known.has(r.path));
        if (bad) return setErr(form, 'There is no note at ' + bad.path + '. Pick one from the list for ' + q(bad.poem.title) + '.');
        const add = fd.getAll('add').map((path) => ({ path, title: L.noteTitle(path) }));
        const status = String(fd.get('addAs') || 'ready');
        const btn = $('button[value=save]', form);
        btn.disabled = true;
        btn.textContent = 'Reading…';
        countNotes(add.filter((x) => !counts.has(x.path))).then((more) => {
          more.forEach((v, k) => counts.set(k, v));
          data.settings.poemFolders = trial.settings.poemFolders;
          const res = L.applyNotes(data, links, add.map((x) => ({ path: x.path, status, lines: (counts.get(x.path) || {}).lines })));
          L.saveVault(data, { vault: vaultNow.name, folder });
          L.markNotesSeen(data, m.loose.map((n) => n.path)); // you have seen these, added or not
          vaultNote = null;
          $('#dlg').close();
          commit('Linked poems to Obsidian');
          const said = [res.linked ? res.linked + ' linked' : '', res.counted ? plural(res.counted, 'line count') + ' updated' : '', res.added ? plural(res.added, 'poem') + ' added' : '', res.moved ? res.moved + ' changed between draft and ready' : ''].filter(Boolean);
          toast(said.length ? said.join(', ') + '.' : 'Nothing to change.');
        }, (e) => { btn.disabled = false; btn.textContent = 'Save'; setErr(form, e.message); });
        return false;
      },
      (form) => {
        $('#dlg').classList.add('wide');
        const box = $('#noteRows', form);
        const fill = () => m.rows.forEach((r, i) => {
          const ch = $('[data-change="' + i + '"]', box), to = L.stageChange(trial, r.poem, r.path);
          if (ch) ch.textContent = to === 'ready' ? 'In a finished folder. Will be marked ready.' : to === 'draft' ? 'Still being worked on. Will be marked draft.' : '';
          const el = $('[data-lines="' + i + '"]', box); if (el) el.textContent = lineText(r.poem, r.path);
        });
        const count = async () => {
          const mine = ++run;
          const known = new Set(found.notes.map((n) => n.path));
          const todo = m.rows.filter((r) => r.path && known.has(r.path) && !counts.has(r.path)).map((r) => ({ path: r.path, title: r.poem.title }));
          fill();
          try { await countNotes(todo, (part) => { part.forEach((v, k) => counts.set(k, v)); if (mine === run) fill(); }); } catch (e) { setErr(form, e.message); }
        };
        const draw = () => {
          m = L.matchNotes(trial, found.notes, folder);
          const subs = L.stageFolders(trial, found.folders, folder);
          $('#noteFolders', form).innerHTML = subs.length ? '<div class="sub" style="margin:0 0 6px">What each folder inside it holds. Pen Pal marks those poems ready to send or draft to match.</div><div class="stagefolders">' + subs.map((f) =>
            '<label>' + esc(f.name) + ' (' + f.count + ')<select data-stage="' + esc(f.path) + '">' + [['ready', 'Finished poems'], ['draft', 'Poems I am still working on'], ['none', 'Neither, leave them as they are']].map((o) => '<option value="' + o[0] + '"' + (o[0] === f.stage ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select></label>').join('') + '</div>' : '';
          $('#noteList').innerHTML = m.notes.slice(0, 2000).map((n) => '<option value="' + esc(n.path) + '">').join('');
          const loose = folder ? m.loose.slice(0, 200) : [];
          box.innerHTML = (m.rows.length ? '<table><thead><tr><th>Poem</th><th>Note</th><th>Lines</th></tr></thead><tbody>' + m.rows.map((r, i) =>
            '<tr><td><b>' + esc(r.poem.title) + '</b>' + (r.missing ? '<div class="sub">' + (r.path ? 'Its note moved. Found it here.' : 'Its note is not where it was.') + '</div>' : r.choices.length ? '<div class="sub">' + r.choices.length + ' notes have this title. Pick one.</div>' : '') + '<div class="sub" data-change="' + i + '"></div></td>' +
            '<td><input data-note="' + i + '" list="noteList" autocomplete="off" spellcheck="false" aria-label="Note for ' + esc(r.poem.title) + '" placeholder="' + (r.choices.length ? esc(r.choices[0]) : 'No match. Type to find it') + '" value="' + esc(r.path) + '"></td>' +
            '<td class="sub nowrap" data-lines="' + i + '"></td></tr>').join('') + '</tbody></table>' : '<p class="hint">You have no poems in Pen Pal yet. Pick the folder yours are in and tick the ones to add.</p>') +
            (loose.length ? '<details class="morefilters"' + (m.rows.length ? '' : ' open') + '><summary>Notes that are not in Pen Pal yet <span class="count">' + m.loose.length + '</span></summary><div class="btnrow" style="margin:10px 0"><label class="inline"' + (loose.some((n) => !n.stage) ? '' : ' hidden') + '>' + (loose.some((n) => n.stage) ? 'Add the others as' : 'Add the ticked ones as') + ' <select name="addAs"><option value="ready">Ready to send</option><option value="draft">Drafts</option></select></label><button type="button" class="small quiet" id="tickAll">Tick all</button></div>' +
              ['ready', 'draft', ''].map((st) => { const some = loose.filter((n) => n.stage === st); return !some.length ? '' : (loose.some((n) => n.stage) ? '<div class="sub" style="margin:10px 0 4px"><b>' + (STAGE_WORD[st] || 'Other folders') + '</b></div>' : '') +
                some.map((n) => '<label class="check"><input type="checkbox" name="add" value="' + esc(n.path) + '"> ' + esc(n.title) + '</label>').join(''); }).join('') + '</details>'
              : !folder && found.folders.length ? '<p class="hint">Pick the folder your poems are in to see ones Pen Pal does not have yet.</p>' : '');
          const all = $('#tickAll', box);
          if (all) all.addEventListener('click', () => { const b = box.querySelectorAll('[name=add]'); const on = Array.from(b).some((x) => !x.checked); b.forEach((x) => { x.checked = on; }); all.textContent = on ? 'Untick all' : 'Tick all'; });
          count();
        };
        $('[name=folder]', form).addEventListener('change', (ev) => { folder = ev.target.value; draw(); });
        $('#noteFolders', form).addEventListener('change', (ev) => {
          if (!ev.target.dataset.stage) return;
          trial.settings.poemFolders = Object.assign({}, trial.settings.poemFolders, { [ev.target.dataset.stage]: ev.target.value });
          draw();
        });
        box.addEventListener('change', (ev) => {
          if (ev.target.dataset.note === undefined) return;
          m.rows[Number(ev.target.dataset.note)].path = ev.target.value.trim();
          setErr(form, '');
          count();
        });
        draw();
      }
    );
  }

  // Looks at the vault when Pen Pal opens and when you come back to it. Names only; no note is opened.
  let vaultNote = null, vaultLook = 0;
  async function watchVault(now) {
    if (!data || !vaultNow.vault || conflict || !data.poems.some((p) => p.obsidian) || (!now && Date.now() - vaultLook < 60000)) return;
    vaultLook = Date.now();
    let found;
    try { found = await listNotes(); } catch (e) { return; } // the vault is away for now; Settings says so
    if (editing() || conflict) { vaultLook = 0; return; }
    const paths = found.notes.map((n) => n.path);
    let news = L.vaultNews(data, paths);
    if (news.moved.length) {
      const said = L.followNotes(data, news.moved);
      commit('Followed notes that moved');
      if (said) toast(said);
      news = L.vaultNews(data, paths);
    }
    const next = news.fresh.length || news.lost.length ? news : null;
    if (JSON.stringify(next) !== JSON.stringify(vaultNote)) { vaultNote = next; if (tab === 'poems') render(); }
  }
  function vaultCard() {
    if (!vaultNote || !vaultNow.vault) return '';
    const f = vaultNote.fresh, l = vaultNote.lost;
    const some = (list) => list.slice(0, 3).map((x) => q(x.title)).join(', ') + (list.length > 3 ? ' and ' + (list.length - 3) + ' more' : '');
    return '<section class="card note" id="vaultNews"><div class="cardhead" style="margin:0"><div>' +
      (f.length ? '<div>' + plural(f.length, 'new note') + ' in your poems folder: ' + esc(some(f)) + '.</div>' : '') +
      (l.length ? '<div>' + 'Pen Pal cannot find the note for ' + esc(some(l)) + '. It may have been renamed.</div>' : '') +
      '</div><span class="grow"></span><div class="btnrow"><button class="small primary" data-act="obsidian">' + (f.length ? 'Look' : 'Find it') + '</button><button class="small quiet" data-act="vault-seen">Not now</button></div></div></section>';
  }

  // ----- reading-period reminders (Windows notifications; which ones is decided in logic.js)
  let remindTask = null; // what the program said about the daily check while Pen Pal is closed
  function bellButton(j, withLabel) {
    const label = j.notify ? 'Reminders on for ' + j.name : 'Remind me about ' + j.name + '\'s reading period';
    return '<button class="small bell' + (j.notify ? ' on' : '') + '" data-act="toggle-notify" data-id="' + esc(j.id) + '" aria-pressed="' + (j.notify ? 'true' : 'false') + '" title="' + esc(label) + '"' +
      (withLabel ? '' : ' aria-label="' + esc(label) + '"') + '>' + icon('bell', 15) + (withLabel ? (j.notify ? 'Reminders on' : 'Remind me') : '') + '</button>';
  }
  async function checkReminders() {
    const a = desktopApi();
    if (!a || !a.notify || !data) return;
    const due = L.windowAlerts(data, today());
    if (!due.length) return;
    try { await a.notify(due); } catch (e) { /* the Desk still lists them */ }
  }
  async function syncReminders() {
    const a = desktopApi();
    if (!a || !a.sync_reminders || !data) return;
    try { remindTask = await a.sync_reminders(data.journals.some((j) => j.notify)); } catch (e) { remindTask = { supported: true, on: false, error: String(e) }; }
    if (tab === 'settings') { const el = $('#remindCard'); if (el) el.outerHTML = remindCard(); }
  }
  function startReminders() {
    const go = () => { checkReminders(); syncReminders(); setInterval(checkReminders, 30 * 60 * 1000); };
    if (desktopApi() && desktopApi().notify) go(); else window.addEventListener('pywebviewready', go, { once: true });
  }
  function remindCard() {
    const st = data.settings;
    const a = desktopApi();
    const any = data.journals.filter((j) => j.notify).length;
    let status = '';
    if (info.canRemindClosed && info.remindClosed && remindTask) {
      status = remindTask.error ? 'Windows would not set up the daily check: ' + remindTask.error
        : remindTask.on ? 'Windows checks every day at 9 AM and when you sign in.' : '';
    }
    return '<section class="card" id="remindCard"><h2>Reading period reminders</h2>' +
      '<p class="hint" style="margin-top:0">Turn them on per journal with the bell in My journals. ' + (any ? any + ' journal' + (any === 1 ? ' has' : 's have') + ' them on.' : 'None are on yet.') + '</p>' +
      '<label>Remind me this many days before<input id="notifyDays" type="number" min="0" max="30" step="1" value="' + st.notifyDays + '"></label>' +
      (info.canRemindClosed
        ? '<label class="check"><input id="remindClosed" type="checkbox"' + (info.remindClosed ? ' checked' : '') + '> Also remind me when Pen Pal is closed</label>' + (status ? '<p class="hint" style="margin-top:-4px">' + esc(status) + '</p>' : '')
        : '<p class="hint">' + (info.desktop ? 'While Pen Pal is open, reminders show as Windows notifications. The installed PenPal.exe can also remind you while it is closed.' : 'Reminders show as Windows notifications in the PenPal.exe app.') + '</p>') +
      '<div class="btnrow"><button class="primary" data-act="save-notify-days">Save</button>' + (a && a.test_notification ? '<button data-act="test-notification">Send a test notification</button>' : '') + '</div></section>';
  }
  async function setupTitleBar() {
    if (!info.frameless || document.body.classList.contains('framed')) return;
    const a = desktopApi();
    // The api object is there a moment before its functions are; asking too early got the older title bar.
    if (!a || (!a.win_mode && !setupTitleBar.waited)) {
      const go = () => { setupTitleBar.waited = true; setupTitleBar(); };
      window.addEventListener('pywebviewready', go, { once: true });
      if (a) setTimeout(() => { if (!setupTitleBar.waited) go(); }, 3000); // never leave the window without a title bar
      return;
    }
    let mode = { mode: 'frameless', appRegion: false, snap: false };
    try { if (a.win_mode) mode = await a.win_mode(); } catch (e) { /* older program: frameless */ }
    if (mode.mode === 'standard' || document.body.classList.contains('framed')) return; // Windows' own title bar is showing
    const native = mode.mode === 'native';
    document.body.classList.add('framed');
    document.body.classList.toggle('nativeframe', native);
    $('#titlebar').hidden = false;
    $('#resizers').hidden = false;
    const drag = $('#tbDrag');
    const setMax = (isMax) => {
      document.body.classList.toggle('maxed', !!isMax);
      drag.classList.toggle('pywebview-drag-region', !native && !isMax);
      $('#tbMax').setAttribute('aria-label', isMax ? 'Restore' : 'Maximize');
      $('#tbMax').innerHTML = isMax
        ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="5.5" y="8.5" width="10" height="10" rx="1"/><path d="M8.5 8.5V5.5h10v10h-3"/></svg>'
        : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="5.5" y="5.5" width="13" height="13" rx="1"/></svg>';
    };
    const sync = async () => { try { setMax(await a.win_is_max()); } catch (e) { /* closing */ } };
    const toggleMax = async () => setMax(await a.win_toggle_max());
    $('#tbMin').addEventListener('click', () => a.win_minimize());
    $('#tbMax').addEventListener('click', () => { clearTimeout(snapTimer); toggleMax(); });
    $('#tbClose').addEventListener('click', () => a.win_close());
    let snapTimer = null;
    if (native) {
      // Windows moves, snaps and maximizes from the title strip itself (CSS app-region: drag). If this
      // WebView2 is too old for that, hand the drag to Windows' own move loop instead.
      if (!mode.appRegion) {
        drag.addEventListener('mousedown', (e) => { if (e.button === 0 && e.detail === 1) a.win_begin_move(); });
        drag.addEventListener('dblclick', toggleMax);
      }
      // Hovering maximize shows Windows 11's Snap layouts, as on any other window.
      if (mode.snap) {
        $('#tbMax').addEventListener('mouseenter', () => { clearTimeout(snapTimer); snapTimer = setTimeout(() => a.win_snap_layouts(), 600); });
        $('#tbMax').addEventListener('mouseleave', () => clearTimeout(snapTimer));
      }
      // The sides and bottom are Windows' own frame. The top edge is the page, so it starts Windows' sizing loop.
      $('#resizers').addEventListener('pointerdown', (e) => {
        const edge = { n: 'top', nw: 'topleft', ne: 'topright' }[e.target.dataset && e.target.dataset.edge];
        if (edge && e.button === 0) { e.preventDefault(); a.win_begin_resize(edge); }
      });
      let t = null;
      window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(sync, 120); });
      sync();
      return;
    }
    drag.addEventListener('dblclick', toggleMax);
    // Edges: drag to resize. A frameless window has no resize border of its own.
    let rs = null;
    const send = async () => {
      if (!rs || rs.busy || !rs.next) return;
      rs.busy = true;
      const b = rs.next;
      rs.next = null;
      try { await a.win_set_bounds(b[0], b[1], b[2], b[3]); } catch (e) { /* ignore */ }
      if (rs) { rs.busy = false; send(); }
    };
    $('#resizers').addEventListener('pointerdown', async (e) => {
      const edge = e.target.dataset && e.target.dataset.edge;
      if (!edge) return;
      e.preventDefault();
      e.target.setPointerCapture(e.pointerId);
      rs = { edge, sx: e.screenX, sy: e.screenY, start: null, next: null, busy: false };
      rs.start = await a.win_bounds();
    });
    $('#resizers').addEventListener('pointermove', (e) => {
      if (!rs || !rs.start) return;
      let [x, y, w, h] = rs.start;
      const dx = e.screenX - rs.sx, dy = e.screenY - rs.sy;
      if (rs.edge.includes('e')) w += dx;
      if (rs.edge.includes('s')) h += dy;
      if (rs.edge.includes('w')) { const nw = Math.max(900, w - dx); x += w - nw; w = nw; }
      if (rs.edge.includes('n')) { const nh = Math.max(620, h - dy); y += h - nh; h = nh; }
      rs.next = [x, y, Math.max(900, w), Math.max(620, h)];
      send();
    });
    const end = () => { rs = null; };
    $('#resizers').addEventListener('pointerup', end);
    $('#resizers').addEventListener('pointercancel', end);
    sync();
  }

  // ----- Journals
  function windowChip(j, t) {
    const w = L.currentWindow(j, t);
    if (w.always) return chip('open', 'Open all year');
    if (!w.opens && !w.closes) return '<span class="sub">No dates</span>';
    if (w.closes && w.closes < t) return chip('closed', 'Closed');
    if (w.opens && w.opens > t) return chip('muted', 'Opens ' + rel(L.daysBetween(t, w.opens)));
    return chip('open', 'Open' + (w.closes ? ', ' + L.daysBetween(t, w.closes) + ' days left' : ''));
  }
  // "Asked to see more" next to a journal's name, until you send there again.
  function warmChip(journalId) {
    const w = L.encouragement(data, journalId);
    return w && !w.used ? '<div style="margin:4px 0">' + chip(w.kind === 'invited' ? 'blue' : 'plain', L.warmText(w).replace(/^./, (c) => c.toUpperCase())) + '</div>' : '';
  }
  function viewJournals() {
    const t = today();
    const closeOf = (j) => L.currentWindow(j, t).closes || '9999';
    const rows = data.journals.slice().sort((a, b) => closeOf(a).localeCompare(closeOf(b)) || a.name.localeCompare(b.name));
    let html = '<div class="toolbar"><h2 style="margin:0">My journals</h2><span class="grow"></span>' +
      '<button data-tab="find">' + icon('find', 16) + 'Find journals</button><button data-act="import-journals">Import from CSV</button><button class="primary" data-act="add-journal">Add journal</button>' +
      '<input id="importFile" type="file" accept=".csv,.tsv,.txt,text/csv" hidden></div>' +
      '<p class="hint">Reading dates drive the Calendar and the deadline list. A journal marked as repeating yearly rolls its dates forward on its own. Ring the bell to get a Windows notification before a journal opens and closes.</p>';
    if (!rows.length) return html + '<div class="empty">No journals yet.</div>';
    html += '<table><thead><tr><th>Journal</th><th>Reading period</th><th>Fee</th><th>Limits</th><th>Sent</th><th></th></tr></thead><tbody>' +
      rows.map((j) => {
        const n = data.submissions.filter((s) => s.journalId === j.id).length;
        const url = safeUrl(j.url);
        const w = L.currentWindow(j, t);
        return '<tr><td><b>' + (url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(j.name) + '</a>' : esc(j.name)) + '</b>' +
          warmChip(j.id) + (j.notes ? '<div class="sub">' + esc(j.notes) + '</div>' : '') + '</td>' +
          '<td>' + windowChip(j, t) + '<div class="sub">' + (w.opens ? fmtDate(w.opens) : '') + (w.opens && w.closes ? ' to ' : '') + (w.closes ? fmtDate(w.closes) : '') +
          (L.isRecurring(j) ? '<br>Repeats every year' + (j.extraWindows.length ? '. Also ' + esc(L.windowsText(j.extraWindows)) : '') : '') +
          (j.dirId ? '<br>From the directory' + (j.checked ? ', checked ' + fmtDate(j.checked) : '') : '') + '</div></td>' +
          '<td>' + (j.fee === null ? '' : j.fee === 0 ? 'Free' : money(j.fee)) + '</td>' +
          '<td class="sub">' + (j.maxPoems ? (L.minPoemsFor(j, L.dirEntryFor(dir, j)) ? L.minPoemsFor(j, L.dirEntryFor(dir, j)) + ' to ' : 'Up to ') + j.maxPoems + ' poems<br>' : '') + 'Simultaneous: ' + ({ yes: 'yes', no: 'no', unknown: 'not sure' }[j.simSubs]) + '</td>' +
          '<td class="num">' + n + '</td><td class="nowrap"><div class="btnrow">' + (j.alwaysOpen ? '' : bellButton(j)) + '<button class="small" data-act="new-sub" data-journal="' + esc(j.id) + '">Send poems</button>' +
          '<button class="small" data-act="edit-journal" data-id="' + esc(j.id) + '">Edit</button></div></td></tr>';
      }).join('') + '</tbody></table>';
    return html;
  }

  // ----- Submissions
  function viewSubs() {
    const t = today();
    const rows = data.submissions
      .filter((s) => ui.subFilter === 'all' || (ui.subFilter === 'warm' ? warm(s.replyKind) : s.status === ui.subFilter))
      .sort((a, b) => (b.sentDate || '').localeCompare(a.sentDate || ''));
    let html = '<div class="toolbar"><h2 style="margin:0">Submissions</h2><span class="grow"></span>' +
      '<label class="sub" style="margin:0">Show <select id="subFilter" style="width:auto">' +
      [['all', 'All'], ['pending', 'Pending'], ['accepted', 'Accepted'], ['rejected', 'Rejected'], ['warm', 'Encouraging'], ['withdrawn', 'Withdrawn']]
        .map((o) => '<option value="' + o[0] + '"' + (ui.subFilter === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select></label>' +
      '<button data-act="batch">Log several</button><button class="primary" data-act="new-sub">Log a submission</button></div>';
    if (!rows.length) {
      return html + '<div class="empty">' + (data.submissions.length ? (ui.subFilter === 'warm' ? 'No encouraging replies yet. When a journal writes you a real note or asks for more, say so when you mark it rejected.' : 'Nothing with that status.') : 'No submissions yet. Log one when you send poems out.') + '</div>';
    }
    html += '<table><thead><tr><th>Sent</th><th>Journal</th><th>Poems</th><th>Status</th><th></th></tr></thead><tbody>' +
      rows.map((s) => {
        let note = '';
        if (s.status === 'pending' && s.sentDate) note = L.daysBetween(s.sentDate, t) + ' days waiting' + (s.queriedDate ? '. Followed up ' + fmtDate(s.queriedDate) : '');
        else if (s.responseDate) {
          note = fmtDate(s.responseDate) + (s.sentDate ? ' (' + L.daysBetween(s.sentDate, s.responseDate) + ' days)' : '');
        }
        const acc = L.acceptedPoemIdsOf(s);
        const poems = s.status === 'accepted' && acc.length < L.activePoemIds(s).length
          ? 'Accepted: ' + esc(titlesOf(acc)) + '<div class="sub">Also sent: ' + esc(titlesOf(s.poemIds.filter((id) => !acc.includes(id)))) + '</div>'
          : esc(titlesOf(s.status === 'accepted' ? acc : s.poemIds));
        const withdrawn = s.withdrawnPoemIds.length && s.status === 'pending' ? '<div class="sub">Withdrawn: ' + esc(titlesOf(s.withdrawnPoemIds)) + '</div>' : '';
        return '<tr><td class="nowrap">' + (s.sentDate ? fmtDate(s.sentDate) : '') + '</td><td><b>' + esc(journalName(s.journalId)) + '</b>' +
          (s.notes ? '<div class="sub">' + esc(s.notes) + '</div>' : '') + '</td><td>' + poems + withdrawn + '</td>' +
          '<td>' + chip(s.status, SUB_LABEL[s.status]) + (s.replyKind ? '<div style="font-size:13px;margin-top:3px' + (warm(s.replyKind) ? ';font-weight:600' : '') + '">' + esc(L.replyLabel(s.replyKind)) + '</div>' : '') + '<div class="sub">' + esc(note) + '</div></td><td class="nowrap"><div class="btnrow">' +
          (s.status === 'pending'
            ? '<button class="small" data-act="status-sub" data-id="' + esc(s.id) + '" data-status="accepted">Accepted</button>' +
              '<button class="small" data-act="status-sub" data-id="' + esc(s.id) + '" data-status="rejected">Rejected</button>'
            : '<button class="small" data-act="status-sub" data-id="' + esc(s.id) + '">Change status</button>') +
          '<button class="small" data-act="edit-sub" data-id="' + esc(s.id) + '">Edit</button></div></td></tr>';
      }).join('') + '</tbody></table>';
    return html;
  }

  // ----- Calendar
  function viewCalendar() {
    const t = today();
    const open = L.openNow(data, t);
    const events = L.upcomingDeadlines(data, t, 365);
    const undated = data.journals.filter((j) => !j.opens && !j.closes && !j.alwaysOpen).length;
    let html = '<div class="toolbar"><h2 style="margin:0">Calendar</h2><span class="grow"></span>' +
      '<button class="primary" data-act="dl-ics">Download calendar file (.ics)</button></div>' +
      '<p class="hint">The .ics file holds every future opening and closing date (the next two cycles for journals that repeat yearly) and the deadline for each manuscript entry not yet sent, with reminders a week and a day before each close. ' +
      'Open it to add the dates to Outlook, Google Calendar or Apple Calendar. Each event has a fixed ID, so most apps update them if you import again; ' +
      'if yours shows duplicates, delete the old ones first.</p>';
    html += '<section class="card"><h2>Open right now</h2>';
    html += open.length
      ? '<table><thead><tr><th>Journal</th><th>Closes</th><th>Fee</th><th></th></tr></thead><tbody>' + open.map((o) =>
        '<tr><td><b>' + esc(o.journal.name) + '</b></td><td>' + (o.closes ? fmtDate(o.closes) + '<div class="sub">' + o.daysLeft + ' days left</div>' : '<span class="sub">' + (o.journal.alwaysOpen ? 'Open all year' : 'No close date') + '</span>') +
        '</td><td>' + (o.journal.fee === null ? '' : o.journal.fee === 0 ? 'Free' : money(o.journal.fee)) + '</td><td><button class="small" data-act="new-sub" data-journal="' + esc(o.journal.id) + '">Send poems</button></td></tr>').join('') + '</tbody></table>'
      : '<p class="hint">No journal with dates is open today.</p>';
    html += '</section><section class="card"><h2>Coming up (next 12 months)</h2>';
    html += events.length
      ? '<table><thead><tr><th>Date</th><th>What</th><th>Journal</th></tr></thead><tbody>' + events.map((e) =>
        '<tr><td class="nowrap">' + fmtDate(e.date) + '<div class="sub">' + rel(e.daysAway) + '</div></td><td>' + deadlineChip(e) + '</td><td>' + esc(e.name) + '</td></tr>').join('') + '</tbody></table>'
      : '<p class="hint">No upcoming dates.</p>';
    html += '</section>';
    if (undated) html += '<p class="hint">' + undated + ' journal' + (undated === 1 ? ' has' : 's have') + ' no reading dates, so they do not appear here.</p>';
    return html;
  }

  // ----- Export
  function viewExport() {
    const pub = L.publishedList(data);
    const folder = info.dataFolder || 'the data folder';
    const canOpen = window.pywebview && window.pywebview.api && window.pywebview.api.open_data_folder;
    return pageHead('Your files', 'Export and backup') +
      '<section class="card"><h3>Submissions spreadsheet</h3><p class="hint">A CSV of every submission. Opens in Excel or Google Sheets.</p>' +
      '<div class="btnrow"><button data-act="dl-csv">Download submissions.csv</button>' +
      (data.entries.length ? '<button data-act="dl-entries-csv">Download manuscript entries.csv</button>' : '') + '</div></section>' +
      '<section class="card"><h3>Acknowledgments list</h3><p class="hint">Accepted and published poems, ready to adapt for a book’s acknowledgments page or a cover letter.</p>' +
      (pub.items.length
        ? '<textarea class="mono" readonly aria-label="Acknowledgments list">' + esc(pub.text) + '</textarea><div class="btnrow" style="margin-top:8px"><button data-act="copy-pub">Copy</button></div>'
        : '<p class="hint">Nothing accepted yet. It fills in as you record acceptances.</p>') + '</section>' +
      '<section class="card"><h3>Backup and restore</h3><p class="hint">Your data lives in <code>' + esc(folder) + '</code> as <code>tracker.json</code>, with a daily copy in its <code>backups</code> folder (the last 14 days). ' +
      'For a copy off this computer, set a second folder below or save a backup file now and then.</p>' +
      (canOpen ? '<div class="btnrow" style="margin-bottom:10px"><button class="small" data-act="open-data-folder">Open the data folder</button></div>' : '') +
      '<p class="hint">' + (data.settings.lastBackupDownload ? 'Last backup file saved: ' + fmtDate(data.settings.lastBackupDownload) + '.' : 'You have not saved a backup file yet.') + '</p>' +
      '<div class="btnrow"><button data-act="dl-backup">Save a backup file</button>' +
      '<label class="btn" style="margin:0">Restore from a backup file… <input id="restoreFile" type="file" accept=".json,application/json" hidden></label></div>' +
      '<p class="hint" style="margin-top:10px">Coming from the old Poetry Tracker folder? Restore from its <code>data\\tracker.json</code> and everything comes across.</p></section>' +
      '<section class="card"><h3>Second backup folder (optional)</h3><p class="hint">Give a folder on another drive, a USB stick, or inside OneDrive or Dropbox. After every save Pen Pal copies your data there ' +
      '(a latest file plus one per day, the last 14 days). If that folder is ever missing, saving here still works and this page tells you.</p>' +
      '<label>Folder path<input id="folderInput" placeholder="D:\\Backups\\Pen Pal" value="' + esc(server.folder) + '"></label>' +
      '<div class="btnrow"><button data-act="save-folder">' + (server.folderSet ? 'Change folder' : 'Start copying here') + '</button>' +
      (server.folderSet ? '<button data-act="clear-folder">Switch off</button>' : '') + '</div><div class="err" id="folderErr" role="alert"></div>' +
      '<p class="hint">' + esc(!server.folderSet ? 'Not set.' : server.lastCopyOk ? 'Working. Last copy: ' + new Date(server.lastCopyAt).toLocaleString() + '.'
        : server.lastCopyOk === false ? 'The last copy failed: ' + server.lastError : 'Set. The first copy happens at your next save.') + '</p></section>';
  }

  // ---------------------------------------------------------------- dialogs
  function poemDialog(id) {
    const p = id ? L.poemById(data, id) : { title: '', status: 'draft', publishedWhere: '', publishedDate: '', notes: '', lines: null, pages: null, seasons: [] };
    if (!p) return;
    const pl = id ? L.placement(data, id) : null;
    openDialog(
      '<h2>' + (id ? 'Edit poem' : 'Add poem') + '</h2>' +
      '<label>Title<input name="title" required maxlength="300" value="' + esc(p.title) + '"></label>' +
      (pl && pl.kind === 'submission'
        ? '<p class="hint">Accepted by ' + esc(pl.journal ? pl.journal.name : 'a journal') + ' through the Submissions tab. Change that submission to undo it.</p>'
        : '<label>Status<select name="status"><option value="draft">Draft</option><option value="ready">Ready to send</option><option value="published">Already published (before you started tracking)</option></select></label>' +
          '<div id="pubFields"><div class="row2"><label>Published in<input name="publishedWhere" maxlength="300" value="' + esc(p.publishedWhere) + '"></label>' +
          '<label>When<input name="publishedDate" maxlength="60" placeholder="2024" value="' + esc(p.publishedDate) + '"></label></div></div>') +
      '<div class="row2"><label>Lines<input type="number" name="lines" min="1" max="9999" step="1" value="' + (p.lines || '') + '"></label><label>Pages<input type="number" name="pages" min="1" max="999" step="1" value="' + (p.pages || '') + '"></label></div>' +
      (vaultNow.vault || p.obsidian ? '<label>Obsidian note<div class="folderrow"><input name="obsidian" list="poemNotes" autocomplete="off" spellcheck="false" maxlength="600" placeholder="Poems/Title.md" value="' + esc(p.obsidian || '') + '">' + (id && L.noteLink(data, p) ? '<button type="button" class="small" data-act="open-note" data-id="' + esc(id) + '">Open</button>' : '') + '</div></label><datalist id="poemNotes"></datalist><p class="hint" id="noteInfo" aria-live="polite" style="margin-top:-6px"></p>' : '') +
      '<fieldset><legend>Season, if it has one</legend><div class="btnrow" style="gap:14px">' + L.SEASONS.map((x) => '<label class="check" style="margin:0"><input type="checkbox" name="season" value="' + x + '"' + (p.seasons.includes(x) ? ' checked' : '') + '> ' + x[0].toUpperCase() + x.slice(1) + '</label>').join('') + '</div></fieldset>' +
      '<p class="hint" style="margin-top:-6px">Optional. Used to check journals\' limits and match poems to the right issue.</p>' +
      '<label>Notes<textarea name="notes" rows="3" maxlength="5000">' + esc(p.notes) + '</textarea></label>' +
      actionsHtml({ del: !!id }),
      (fd, action, form) => {
        if (action === 'delete') {
          const n = data.submissions.filter((s) => s.poemIds.includes(id)).length;
          if (!confirm('Delete ' + q(p.title) + '?' + (n ? ' It will also be removed from ' + n + ' submission' + (n === 1 ? '' : 's') + '.' : ''))) return false;
          L.removePoem(data, id);
          return commit('Deleted a poem');
        }
        const title = String(fd.get('title')).trim();
        if (!title) return setErr(form, 'Please enter a title.');
        const dup = data.poems.find((x) => x.id !== id && x.title.toLowerCase() === title.toLowerCase());
        if (dup && !confirm('You already have a poem called ' + q(dup.title) + '. Save anyway?')) return false;
        const fields = { title, notes: String(fd.get('notes')), lines: fd.get('lines'), pages: fd.get('pages'), seasons: fd.getAll('season') };
        if (fd.has('obsidian')) {
          const typed = String(fd.get('obsidian')).trim();
          fields.obsidian = L.vaultPath(typed && !/\.md$/i.test(typed) ? typed + '.md' : typed);
          if (typed && !fields.obsidian) return setErr(form, 'Pick the note from the list, or write its place in the vault, like Poems/Title.md.');
          if (typed && !data.settings.obsidian.vault) L.saveVault(data, { vault: vaultNow.name });
        }
        if (!(pl && pl.kind === 'submission')) {
          fields.status = fd.get('status');
          fields.publishedWhere = String(fd.get('publishedWhere') || '');
          fields.publishedDate = String(fd.get('publishedDate') || '');
        }
        if (id) Object.assign(p, L.normalizePoem(Object.assign({}, p, fields)));
        else data.poems.push(L.normalizePoem(Object.assign({ id: L.uid() }, fields)));
        commit('Saved a poem');
      },
      (form) => {
        noteField(form, p);
        const sel = $('[name=status]', form);
        if (!sel) return;
        sel.value = p.status;
        const sync = () => { $('#pubFields', form).hidden = sel.value !== 'published'; };
        sel.addEventListener('change', sync);
        sync();
        $('[name=title]', form).focus();
      }
    );
  }

  // The note field on the poem form: finds the note by title, counts its lines, offers the count.
  async function noteField(form, p) {
    const input = $('[name=obsidian]', form), infoEl = $('#noteInfo', form), lines = $('[name=lines]', form), title = $('[name=title]', form);
    if (!input || !vaultNow.vault) return;
    let found;
    try { found = await listNotes(); } catch (e) { infoEl.textContent = e.message; return; }
    const inFolder = L.matchNotes(data, found.notes, data.settings.obsidian.folder).notes;
    $('#poemNotes', form).innerHTML = inFolder.slice(0, 2000).map((n) => '<option value="' + esc(n.path) + '">').join('');
    const offer = (html, act) => { infoEl.innerHTML = html; const b = $('button', infoEl); if (b) b.addEventListener('click', act); };
    const look = async () => {
      const path = input.value.trim();
      infoEl.textContent = '';
      if (!path) {
        const hit = L.matchNotes({ poems: [L.normalizePoem({ title: title.value })] }, found.notes, data.settings.obsidian.folder).rows[0];
        if (title.value.trim() && hit.path) offer('Found ' + esc(hit.path) + '. <button type="button" class="link">Link it</button>', () => { input.value = hit.path; look(); });
        return;
      }
      if (!found.notes.some((n) => n.path === path)) { infoEl.textContent = 'No note at that place. It may have moved.'; return; }
      infoEl.textContent = 'Reading…';
      try {
        const c = (await countNotes([{ path, title: title.value || p.title }])).get(path);
        if (input.value.trim() !== path) return;
        if (c.error) infoEl.textContent = c.error;
        else if (!c.lines) infoEl.textContent = 'Pen Pal found no lines of a poem in that note.';
        else if (!lines.value) { lines.value = c.lines; infoEl.textContent = 'Counted ' + plural(c.lines, 'line') + '.'; }
        else if (Number(lines.value) === c.lines) infoEl.textContent = 'The note has ' + plural(c.lines, 'line') + ', the same as here.';
        else offer('The note has ' + plural(c.lines, 'line') + ' now. <button type="button" class="link">Use ' + c.lines + '</button>', () => { lines.value = c.lines; infoEl.textContent = 'Changed to ' + c.lines + '.'; });
      } catch (e) { infoEl.textContent = e.message; }
    };
    input.addEventListener('change', look);
    title.addEventListener('change', look);
    look();
  }

  function bulkPoemsDialog() {
    openDialog(
      '<h2>Add several poems</h2><p class="hint">One title per line. Titles only, not the poems.</p>' +
      '<label>Titles<textarea name="titles" rows="8" required></textarea></label>' +
      '<label>Mark them as<select name="status"><option value="ready">Ready to send</option><option value="draft">Draft</option></select></label>' + actionsHtml({ save: 'Add' }),
      (fd, action, form) => {
        const have = new Set(data.poems.map((p) => p.title.toLowerCase()));
        let added = 0;
        for (const line of String(fd.get('titles')).split(/\r?\n/)) {
          const title = line.trim().replace(/^[-*\d.)\s]+(?=\S)/, '').trim();
          if (!title || have.has(title.toLowerCase())) continue;
          have.add(title.toLowerCase());
          data.poems.push(L.normalizePoem({ id: L.uid(), title, status: fd.get('status') }));
          added++;
        }
        if (!added) return setErr(form, 'No new titles found.');
        tab = 'poems';
        commit('Added poems');
        toast(added + ' poem' + (added === 1 ? '' : 's') + ' added');
      },
      (form) => $('[name=titles]', form).focus()
    );
  }

  function journalDialog(id, preset, note) {
    const j = id ? L.journalById(data, id) : preset || L.normalizeJournal({ id: 'new', name: '' });
    if (!j) return;
    openDialog(
      '<h2>' + (id ? 'Edit journal' : 'Add journal') + '</h2>' +
      (note ? '<p class="hint" style="margin-top:0">' + esc(note) + '</p>' : '') +
      '<label>Name<input name="name" required maxlength="300" value="' + esc(j.name) + '"></label>' +
      '<label>Website or submission page<input name="url" maxlength="600" placeholder="https://" value="' + esc(j.url) + '"></label>' +
      '<div class="row2"><label>Reading period opens<input type="date" name="opens" value="' + esc(j.opens) + '"></label>' +
      '<label>Reading period closes<input type="date" name="closes" value="' + esc(j.closes) + '"></label></div>' +
      '<label class="check"><input type="checkbox" name="alwaysOpen"' + (j.alwaysOpen ? ' checked' : '') + '> Open all year (no reading period)</label>' +
      '<label class="check"><input type="checkbox" name="repeat"' + (j.repeat === 'yearly' ? ' checked' : '') + '> Repeats every year. Enter this year\'s dates and Pen Pal moves them forward on its own.</label>' +
      '<label class="check"><input type="checkbox" name="notify"' + (j.notify ? ' checked' : '') + '> Remind me before the reading period opens and closes</label>' +
      '<label id="extraField">Other yearly windows (optional)<input name="extra" placeholder="Jan 15 to Mar 1; Jul 1 to Jul 31" value="' + esc(L.windowsText(j.extraWindows)) + '"></label>' +
      '<div class="row2"><label>Fee in dollars (0 if free)<input type="number" name="fee" min="0" step="0.01" value="' + (j.fee === null ? '' : j.fee) + '"></label>' +
      '<label>Poems per submission<div class="folderrow"><input type="number" name="minPoems" min="1" step="1" aria-label="Fewest poems per submission" placeholder="' + (L.minPoemsFor(null, L.dirEntryFor(dir, j)) || 'Fewest') + '" value="' + (j.minPoems || '') + '"><span class="sub">to</span><input type="number" name="maxPoems" min="1" step="1" aria-label="Most poems per submission" placeholder="Most" value="' + (j.maxPoems === null ? '' : j.maxPoems) + '"></div></label></div>' +
      '<div class="row2"><label>Simultaneous submissions allowed?<select name="simSubs"><option value="unknown">Not sure</option><option value="yes">Yes</option><option value="no">No</option></select></label>' +
      '<label>Usual reply time (days)<input type="number" name="replyDays" min="1" step="1" placeholder="Used for follow-up reminders" value="' + (j.replyDays === null ? '' : j.replyDays) + '"></label></div>' +
      '<div class="row2"><label>Pays writers?<select name="pays"><option value="unknown">Not sure</option><option value="yes">Yes</option><option value="no">No</option></select></label>' +
      '<label>Takes reprints?<select name="reprints"><option value="unknown">Not sure</option><option value="yes">Yes</option><option value="no">No</option></select></label></div>' +
      '<label>Editor to address<input name="editor" maxlength="200" placeholder="From their masthead. Used in your letter" value="' + esc(j.editor) + '"></label>' +
      '<label>Why this journal<textarea name="why" rows="2" maxlength="1000" placeholder="A poet you found there, or a piece you liked">' + esc(j.why) + '</textarea></label><p class="hint" style="margin-top:-8px">For you. You can add it to a cover letter when you send, so write it the way you would say it to them.</p>' +
      '<label>Notes<textarea name="notes" rows="3" maxlength="5000" placeholder="Rights, typical response time">' + esc(j.notes) + '</textarea></label>' +
      rulesFields(j, L.dirEntryFor(dir, j)) +
      actionsHtml({ del: !!id }),
      (fd, action, form) => {
        if (action === 'delete') {
          const n = data.submissions.filter((s) => s.journalId === id).length;
          if (!confirm('Delete ' + j.name + '?' + (n ? ' Its ' + n + ' logged submission' + (n === 1 ? '' : 's') + ' will be deleted too.' : ''))) return false;
          L.removeJournal(data, id);
          return commit('Deleted a journal');
        }
        const name = String(fd.get('name')).trim();
        if (!name) return setErr(form, 'Please enter a name.');
        const opens = String(fd.get('opens')), closes = String(fd.get('closes'));
        if (opens && closes && closes < opens) return setErr(form, 'The close date is before the open date.');
        if (fd.get('minPoems') && fd.get('maxPoems') && Number(fd.get('minPoems')) > Number(fd.get('maxPoems'))) return setErr(form, 'The fewest poems is more than the most.');
        const alwaysOpen = !!fd.get('alwaysOpen');
        const repeat = fd.get('repeat') && !alwaysOpen ? 'yearly' : 'none';
        if (repeat === 'yearly' && !(opens && closes)) return setErr(form, 'To repeat every year, fill in both the open and close dates.');
        const ex = L.parseWindowsText(String(fd.get('extra') || ''));
        if (repeat === 'yearly' && ex.bad.length) return setErr(form, 'Could not read "' + ex.bad[0] + '". Write windows like: Jan 15 to Mar 1; Jul 1 to Jul 31');
        let url = String(fd.get('url')).trim();
        if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url;
        const fields = { name, url, opens: alwaysOpen ? '' : opens, closes: alwaysOpen ? '' : closes, repeat, alwaysOpen, notify: !!fd.get('notify'), extraWindows: repeat === 'yearly' ? ex.windows : [],
          replyDays: fd.get('replyDays'), pays: fd.get('pays'), reprints: fd.get('reprints'), fee: fd.get('fee'), maxPoems: fd.get('maxPoems'), minPoems: fd.get('minPoems'), editor: String(fd.get('editor')), why: String(fd.get('why')), simSubs: fd.get('simSubs'), notes: String(fd.get('notes')), rules: readRules(fd) };
        if (id) Object.assign(j, L.normalizeJournal(Object.assign({}, j, fields)));
        else data.journals.push(L.normalizeJournal(Object.assign({ id: L.uid(), checked: preset ? preset.checked : '' }, fields)));
        commit('Saved a journal');
        checkReminders();
        syncReminders();
      },
      (form) => {
        $('[name=simSubs]', form).value = j.simSubs;
        $('[name=pays]', form).value = j.pays;
        $('[name=reprints]', form).value = j.reprints;
        const rep = $('[name=repeat]', form), always = $('[name=alwaysOpen]', form);
        const sync = () => {
          $('#extraField', form).hidden = !rep.checked || always.checked;
          rep.disabled = always.checked;
          form.querySelectorAll('[name=opens],[name=closes]').forEach((el) => { el.disabled = always.checked; });
        };
        rep.addEventListener('change', sync);
        always.addEventListener('change', sync);
        sync();
        $('[name=name]', form).focus();
      }
    );
  }

  // Format rules on the journal form. Blank fields fall back to the directory, shown in grey.
  function rulesFields(j, entry) {
    const m = L.normalizeRules(j.rules), e = L.normalizeRules(entry && entry.rules);
    const sel = (name, label, list) => '<label>' + label + '<select name="r_' + name + '"><option value="">' + esc(e[name] ? 'Directory says: ' + (list.find((x) => x[0] === e[name]) || ['', ''])[1] : 'Not stated') + '</option>' +
      list.map((x) => '<option value="' + x[0] + '"' + (m[name] === x[0] ? ' selected' : '') + '>' + esc(x[1]) + '</option>').join('') + '</select></label>';
    const yn = (name, label) => '<label>' + label + '<select name="r_' + name + '"><option value="unknown">' + (e[name] !== 'unknown' ? 'Directory says: ' + e[name] : 'Not stated') + '</option><option value="yes"' + (m[name] === 'yes' ? ' selected' : '') + '>Yes</option><option value="no"' + (m[name] === 'no' ? ' selected' : '') + '>No</option></select></label>';
    const inp = (name, label, ph, type) => '<label>' + label + '<input name="r_' + name + '"' + (type ? ' type="number" min="1" step="1"' : ' maxlength="300"') + ' placeholder="' + esc(e[name] || ph || '') + '" value="' + esc(m[name] === null ? '' : m[name]) + '"></label>';
    return '<details class="morefilters" style="margin:0 0 12px"' + (L.hasRules(m) ? ' open' : '') + '><summary>How they want it sent</summary>' +
      '<p class="hint">Copy these from their guidelines. Pen Pal turns them into a checklist when you send.' + (L.hasRules(e) ? ' Anything you leave blank uses what the directory says.' : '') + '</p>' +
      '<div class="row2">' + sel('via', 'Send by', L.VIA) + inp('sendTo', 'Email address') + '</div>' +
      '<div class="row2">' + inp('subject', 'Subject line they ask for') + sel('letterIn', 'Cover letter goes', L.LETTER_PLACES) + '</div>' +
      '<div class="row2">' + inp('font', 'Font', 'Times New Roman') + inp('size', 'Size', '12') + '</div>' +
      '<div class="row2">' + sel('spacing', 'Line spacing', L.SPACINGS) + sel('files', 'Files', L.FILE_RULES) + '</div>' +
      '<fieldset><legend>File types they take</legend><div class="btnrow" style="gap:14px">' + L.FILE_TYPES.map((x) => '<label class="check" style="margin:0"><input type="checkbox" name="r_types" value="' + x + '"' + (m.types.includes(x) ? ' checked' : '') + '> .' + x + '</label>').join('') + '</div>' +
      (e.types.length && !m.types.length ? '<p class="sub" style="margin:8px 0 0">Directory says: ' + e.types.map((x) => '.' + x).join(', ') + '</p>' : '') + '</fieldset>' +
      '<div class="row2">' + yn('blind', 'Reads blind (no names)?') + yn('nameOnPages', 'Name on every page?') + '</div>' +
      '<div class="row2">' + inp('bioWords', 'Bio limit (words)', '', 1) + inp('maxPages', 'Most pages in all', '', 1) + '</div>' +
      '<div class="row2">' + inp('pagesPerPoem', 'Most pages per poem', '', 1) + inp('maxLines', 'Most lines per poem', '', 1) + '</div>' +
      '<div class="row2">' + yn('short', 'Prefers short poems?') + inp('issues', 'Which issues each period is for', 'Jun: fall, winter; Dec: spring, summer') + '</div>' +
      inp('withdraw', 'How to withdraw a poem') + inp('other', 'Anything else they ask for') + '</details>';
  }
  function readRules(fd) {
    const r = { types: fd.getAll('r_types') };
    for (const k of ['via', 'sendTo', 'subject', 'letterIn', 'font', 'size', 'spacing', 'files', 'blind', 'nameOnPages', 'bioWords', 'maxPages', 'pagesPerPoem', 'maxLines', 'short', 'issues', 'withdraw', 'other']) r[k] = String(fd.get('r_' + k) || '');
    return L.normalizeRules(r);
  }

  function subDialog(id, preset) {
    preset = preset || {};
    if (!data.poems.length || !data.journals.length) {
      infoDialog('Add poems and journals first', '<p>A submission links poems to a journal, so add at least one of each (Poems and Journals tabs).</p>');
      return;
    }
    const existing = id ? data.submissions.find((s) => s.id === id) : null;
    const s = existing || { poemIds: preset.poemIds || (preset.poemId ? [preset.poemId] : []), journalId: preset.journalId || '', sentDate: today(), feePaid: null, notes: '' };
    const order = { ready: 0, draft: 1, out: 2, published: 3 };
    const poems = data.poems.map((p) => ({ p, state: L.poemState(data, p) })).sort((a, b) => order[a.state] - order[b.state] || a.p.title.localeCompare(b.p.title));
    openDialog(
      '<h2>' + (existing ? 'Edit submission' : 'Send poems') + '</h2>' + (existing ? '' : '<div class="sendgrid"><div>') +
      '<label>Journal<select name="journalId" required><option value="">Choose a journal…</option>' +
      data.journals.slice().sort((a, b) => a.name.localeCompare(b.name)).map((j) => '<option value="' + esc(j.id) + '">' + esc(j.name) + '</option>').join('') + '</select></label>' +
      '<fieldset><legend>Poems sent</legend>' + groupPicker() +
      poems.map(({ p, state }) => '<label class="check"><input type="checkbox" name="poem" value="' + esc(p.id) + '"' + (s.poemIds.includes(p.id) ? ' checked' : '') + '> ' + esc(p.title) + ' ' + chip(state, POEM_LABEL[state]) + '</label>').join('') + '</fieldset>' +
      '<div class="row2"><label>Date sent<input type="date" name="sentDate" required value="' + esc(s.sentDate) + '"></label>' +
      '<label>Fee paid ($)<input type="number" name="feePaid" min="0" step="0.01" value="' + (s.feePaid === null || s.feePaid === undefined ? '' : s.feePaid) + '"></label></div>' +
      '<label>Notes<textarea name="notes" rows="2" maxlength="5000">' + esc(s.notes) + '</textarea></label>' +
      '<ul class="warns" id="warns" aria-live="polite"></ul>' + (existing ? '' : '</div><div id="helper"></div></div>') +
      actionsHtml({ del: !!existing, save: existing ? 'Save' : 'I sent it. Log it' }),
      (fd, action, form) => {
        if (action === 'delete') {
          if (!confirm('Delete this submission record?')) return false;
          data.submissions = data.submissions.filter((x) => x.id !== id);
          return commit('Deleted a submission');
        }
        const poemIds = fd.getAll('poem');
        if (!poemIds.length) return setErr(form, 'Pick at least one poem.');
        const fields = { poemIds, journalId: fd.get('journalId'), sentDate: fd.get('sentDate'), feePaid: fd.get('feePaid'), notes: String(fd.get('notes')) };
        if (existing) {
          Object.assign(existing, L.normalizeSubmission(Object.assign({}, existing, fields, {
            acceptedPoemIds: existing.acceptedPoemIds.filter((x) => poemIds.includes(x)),
            withdrawnPoemIds: existing.withdrawnPoemIds.filter((x) => poemIds.includes(x)),
          })));
        } else {
          data.submissions.push(L.normalizeSubmission(Object.assign({ id: L.uid(), status: 'pending' }, fields)));
        }
        tab = 'subs';
        if (!existing && ui.subFilter !== 'all' && ui.subFilter !== 'pending') ui.subFilter = 'pending';
        commit('Saved a submission');
      },
      (form) => {
        const jSel = $('[name=journalId]', form), fee = $('[name=feePaid]', form);
        jSel.value = s.journalId;
        const warns = () => {
          const draft = { id: id || undefined, poemIds: Array.from(form.querySelectorAll('[name=poem]:checked')).map((c) => c.value), journalId: jSel.value, sentDate: $('[name=sentDate]', form).value, feePaid: fee.value };
          $('#warns', form).innerHTML = L.checkSubmission(data, draft, today(), L.dirEntryFor(dir, L.journalById(data, draft.journalId))).map((m) => '<li>' + esc(plainDates(m)) + '</li>').join('');
          if (!existing) helper.update(draft.journalId, draft.poemIds, draft.sentDate);
        };
        const helper = existing ? null : sendHelper($('#helper', form));
        if (helper) $('#dlg').classList.add('wide');
        fee.addEventListener('input', () => { fee.dataset.touched = '1'; warns(); });
        jSel.addEventListener('change', () => {
          const j = L.journalById(data, jSel.value);
          if (j && !fee.dataset.touched && !existing) fee.value = j.fee === null ? '' : j.fee;
          warns();
        });
        form.addEventListener('change', warns);
        form.addEventListener('click', (ev) => {
          const b = ev.target.closest('[data-usegroup]');
          if (!b) return;
          const ids = groupIds(b.dataset.usegroup);
          form.querySelectorAll('[name=poem]').forEach((c) => { c.checked = ids.includes(c.value); });
          warns();
        });
        if (!existing && s.journalId) { const j = L.journalById(data, s.journalId); if (j && j.fee !== null) fee.value = j.fee; }
        warns();
      }
    );
  }

  // The right side of the send dialog: what this journal asks for, and the letter ready to copy.
  function sendHelper(el) {
    const ticked = new Set();
    let jid = null, ids = [], sim = null, why = false, again = null, date = '', own = ''; // own: a letter you changed by hand
    let pk = null, pkRun = 0; // the packet on screen: { texts, opts, busy, error, saved }. The poems' text lives here until this closes.
    const packetCard = (j, c) => {
      const btn = '<button type="button" class="small primary" data-h="packet">' + (pk ? 'Read the notes again' : 'Make the Word file') + '</button>';
      const head = '<section class="card" id="packetCard"><div class="cardhead"><h3 style="margin:0">Word file</h3><span class="grow"></span>' + (ids.length && vaultNow.vault ? btn : '') + '</div>';
      if (!vaultNow.vault) return head + '<p class="hint" style="margin:0">Link your Obsidian vault in Settings and Pen Pal can put these poems into a Word file in this journal\'s format.</p></section>';
      if (!ids.length) return head + '<p class="hint" style="margin:0">Pick the poems, and Pen Pal can put them into a Word file in this journal\'s format.</p></section>';
      if (!pk) return head + '<p class="hint" style="margin:0">Pen Pal reads the poems from Obsidian and lays them out the way this journal asks. You save the file where you like; the poems are never kept here.</p></section>';
      if (pk.busy) return head + '<p class="hint" style="margin:0">Reading your notes…</p></section>';
      const k = pk.packet = L.buildPacket(data, j, c.rules, ids, pk.texts, Object.assign({ letter: own || (el._letter ? el._letter.body : '') }, pk.opts));
      const st = k.style;
      return head + (pk.error ? '<p class="hint" style="margin-top:0">' + esc(pk.error) + '</p>' : '') +
        k.missing.map((m) => '<p class="packetwarn">' + esc('\u201c' + m.title + '\u201d ' + m.why + ', so it is not in the file.') + '</p>').join('') +
        k.warn.map((w) => '<p class="packetwarn">' + esc(w) + '</p>').join('') +
        (!k.files.length ? '' :
          '<p class="sub" style="margin:0 0 8px">' + esc([st.font, st.size + ' pt', st.spacing === '1.5' ? '1.5 spacing' : st.spacing + ' spaced', 'about ' + plural(k.pages, 'page')].join(', ')) + '. ' + esc(k.files.map((f) => f.name).join(', ')) + '</p>' +
          (st.blind ? '<p class="sub" style="margin:0 0 8px">They read blind, so your name is not in the file, its name or its properties. If you edit it in Word, clear Author again before you send.</p>'
            : '<label class="check"><input type="checkbox" data-p="header"' + (st.header ? ' checked' : '') + '> Name and email at the top of every page</label>') +
          '<label class="check"><input type="checkbox" data-p="numbers"' + (st.numbers ? ' checked' : '') + '> Page numbers at the bottom</label>' +
          '<div class="packetview" tabindex="0" aria-label="The poems as they will appear">' + k.poems.map((p) => '<h4>' + esc(p.title) + '</h4>' + p.body.rows.map((r) => (r.kind === 'gap' ? '<br>' : '<div' + (r.kind === 'head' ? ' class="b"' : '') + '>' + r.runs.map((x) => (x.b ? '<b>' : '') + (x.i ? '<i>' : '') + esc(x.text) + (x.i ? '</i>' : '') + (x.b ? '</b>' : '')).join('') + '</div>')).join('')).join('') + '</div>' +
          '<p class="sub" style="margin:8px 0">Read it through against your note before you send it.</p>' +
          '<div class="btnrow"><button type="button" class="small primary" data-h="packet-save">Save ' + (k.files.length > 1 ? k.files.length + ' files' : 'the file') + '</button>' +
          (k.paste ? '<button type="button" class="small" data-h="packet-copy">Copy the poems</button>' : '') + (pk.saved ? '<button type="button" class="small" data-h="packet-open">Open ' + (k.files.length > 1 ? 'the folder' : 'it') + '</button>' : '') + '</div>') + '</section>';
    };
    const readPacket = async () => {
      const mine = ++pkRun;
      pk = { texts: {}, opts: pk ? pk.opts : {}, busy: true, error: '' };
      draw();
      const linked = ids.map((x) => L.poemById(data, x)).filter((p) => p && p.obsidian), texts = {};
      let error = '';
      try {
        const res = linked.length ? await putJSON('/api/obsidian/read', { paths: linked.map((p) => p.obsidian) }) : { notes: {} };
        for (const p of linked) { const n = res.notes[p.obsidian]; if (n && !n.error) texts[p.id] = n.text; }
      } catch (e) { error = e.message; }
      if (mine !== pkRun || !pk) return;
      Object.assign(pk, { texts, error, busy: false });
      draw();
    };
    const savePacket = async () => {
      const k = pk && pk.packet, a = desktopApi();
      if (!k || !k.files.length) return;
      const mine = pk;
      const files = k.files.map((f) => ({ name: f.name, data: L.docxBase64(k, f) }));
      try {
        if (a && a.save_packet) {
          const where = await a.save_packet(files);
          if (!where.length) return;
          mine.saved = true;
          toast(where.length > 1 ? 'Saved ' + where.length + ' files' : 'Saved to ' + where[0]);
        } else for (const f of k.files) saveBytes(f.name, L.docxBytes(k, f));
      } catch (e) { toast('Could not save the file: ' + e); }
      if (pk === mine) draw();
    };
    // Nothing of a poem stays behind once the dialog closes.
    const dlg = $('#dlg');
    const forget = () => {
      if (dlg.open && el.isConnected) return; // the close of the dialog before this one
      dlg.removeEventListener('close', forget);
      pkRun++;
      pk = null;
      el.innerHTML = '';
    };
    dlg.addEventListener('close', forget);
    const draw = () => {
      const j = L.journalById(data, jid);
      if (!j) { el.innerHTML = '<section class="card note" style="margin:0"><h3>Pick a journal</h3><p style="margin:0;font-size:14px">Its format checklist and your cover letter show up here.</p></section>'; return; }
      const entry = L.dirEntryFor(dir, j);
      const c = L.sendChecklist(data, j, entry, ids, date || today());
      const letter = L.buildLetter(data, j, c.rules, ids, Object.assign({ why }, sim === null ? {} : { simultaneous: sim }, again === null ? {} : { again }));
      const url = safeUrl(j.url);
      const item = (i) => '<label class="check todo ' + i.level + '"><input type="checkbox" data-tick="' + i.id + '"' + (ticked.has(i.id) ? ' checked' : '') + '><span>' + esc(i.text) + '</span></label>';
      const asked = c.items.filter((i) => i.level !== 'usual'), usual = c.items.filter((i) => i.level === 'usual');
      const noted = ids.map((x) => L.poemById(data, x)).filter((x) => x && L.noteLink(data, x));
      el.innerHTML = '<section class="card"><div class="cardhead"><h3 style="margin:0">Before you send</h3><span class="grow"></span>' + (url ? '<a class="btn small quiet" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">Guidelines</a>' : '') + '</div>' +
        asked.map(item).join('') +
        (usual.length ? '<p class="sub" style="margin:10px 0 6px">' + (c.known ? 'They do not mention these, so here is the usual practice:' : 'Pen Pal does not have their format rules yet. This is the usual practice; their guidelines come first.') + '</p>' + usual.map(item).join('') : '') +
        (noted.length ? '<p class="sub" style="margin:10px 0 0">Open in Obsidian: ' + noted.map((x) => '<button type="button" class="link" data-act="open-note" data-id="' + esc(x.id) + '">' + esc(x.title) + '</button>').join(', ') + '</p>' : '') + '</section>' + '<div data-packet></div>' +
        '<section class="card" style="margin:0"><div class="cardhead"><h3 style="margin:0">Cover letter</h3><span class="grow"></span>' + (own ? '<button type="button" class="small quiet" data-h="redo">Start over</button>' : '') + '</div>' +
        (letter.missing.length ? '<p class="hint" style="margin-top:0">Add ' + esc(letter.missing.join(', ').replace(/, ([^,]*)$/, ' and $1')) + ' once in <button type="button" class="link" data-h="kit">Submission kit</button> and this fills itself in.</p>' : '') +
        '<label class="check"><input type="checkbox" data-h-sim' + (letter.simultaneous ? ' checked' : '') + '> Say it is a simultaneous submission</label>' +
        (j.simSubs === 'no' ? '<p class="hint" style="margin-top:-4px">They do not take simultaneous submissions.</p>' : '') +
        (letter.againText ? '<label class="check"><input type="checkbox" data-h-again' + (letter.again ? ' checked' : '') + '><span>Mention their last reply: <span class="sub">' + esc(letter.againText) + '</span></span></label>' : '') +
        (j.why ? '<label class="check"><input type="checkbox" data-h-why' + (why ? ' checked' : '') + '><span>Add why this journal: <span class="sub">' + esc(j.why) + '</span></span></label>' : '') +
        '<textarea class="letter" rows="11" aria-label="Cover letter">' + esc(own || letter.body) + '</textarea>' +
        '<div class="btnrow"><button type="button" class="small primary" data-h="letter">Copy letter</button>' + (letter.bio.text ? '<button type="button" class="small" data-h="bio">Copy bio only</button>' : '') +
        '<button type="button" class="small" data-h="titles">Copy titles</button>' + (letter.subject ? '<button type="button" class="small" data-h="subject">Copy subject line</button>' : '') + '</div>' +
        (letter.titleField ? '<p class="sub" style="margin:10px 0 0">If the form asks for a title: ' + esc(letter.titleField) + '</p>' : '') + '</section>';
      el._letter = letter;
      $('[data-packet]', el).innerHTML = packetCard(j, c);
    };
    el.addEventListener('change', (ev) => {
      if (ev.target.dataset.p) { ev.stopPropagation(); pk.opts = Object.assign({}, pk.opts, { [ev.target.dataset.p]: ev.target.checked }); draw(); }
      else if (ev.target.dataset.tick) { ev.stopPropagation(); if (ev.target.checked) ticked.add(ev.target.dataset.tick); else ticked.delete(ev.target.dataset.tick); }
      else if (ev.target.hasAttribute('data-h-sim')) { ev.stopPropagation(); sim = ev.target.checked; own = ''; draw(); }
      else if (ev.target.hasAttribute('data-h-again')) { ev.stopPropagation(); again = ev.target.checked; own = ''; draw(); }
      else if (ev.target.hasAttribute('data-h-why')) { ev.stopPropagation(); why = ev.target.checked; own = ''; draw(); }
      else if (ev.target.classList.contains('letter')) ev.stopPropagation();
    });
    el.addEventListener('input', (ev) => { if (ev.target.classList.contains('letter')) own = ev.target.value; });
    el.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-h]');
      if (!b) return;
      const h = b.dataset.h, l = el._letter;
      if (h === 'letter') copyText($('.letter', el).value);
      else if (h === 'packet') readPacket();
      else if (h === 'packet-save') savePacket();
      else if (h === 'packet-copy') copyText(L.packetText(pk.packet));
      else if (h === 'packet-open') desktopApi().open_packet().then((m) => { if (m) toast(m); });
      else if (h === 'bio') copyText(l.bio.text);
      else if (h === 'titles') copyText(l.titleField);
      else if (h === 'subject') copyText(l.subject);
      else if (h === 'redo') { own = ''; draw(); }
      else if (h === 'kit') { $('#dlg').close(); tab = 'kit'; render(); $('#view').focus(); }
    });
    return { update(j, p, d) {
      if (j === jid && p.join() === ids.join() && d === date && el.innerHTML) return;
      date = d;
      if (j !== jid) { ticked.clear(); own = ''; sim = null; why = false; again = null; } else if (p.join() !== ids.join()) own = '';
      if (j !== jid || p.join() !== ids.join()) { pkRun++; pk = null; }
      jid = j; ids = p; draw();
    } };
  }

  // ----- log a whole night at once
  function batchDialog(rows) {
    if (!data.poems.length) { infoDialog('Add your poems first', '<p>Add your poem titles on the Poems tab, then log where you sent them here.</p>'); return; }
    const poems = data.poems.map((p) => ({ p, state: L.poemState(data, p) })).filter((x) => x.state !== 'published').sort((a, b) => a.p.title.localeCompare(b.p.title));
    const drafts = (rows || []).map((r) => Object.assign({ feePaid: '', notes: '' }, r));
    let common = [];
    const known = new Map(); // name shown -> { journalId } or { dirId }
    for (const j of data.journals) known.set(j.name.toLowerCase(), { journalId: j.id, name: j.name, fee: j.fee });
    for (const e of dir.journals) if (!known.has(e.name.toLowerCase())) known.set(e.name.toLowerCase(), { dirId: e.id, name: e.name, fee: e.fee });
    const names = Array.from(known.values()).map((x) => x.name).sort((a, b) => a.localeCompare(b));
    const pick = (attrs, on, title) => '<button type="button" class="toggle pick" ' + attrs + ' aria-pressed="' + on + '">' + esc(title) + '</button>';
    openDialog(
      '<h2>Log several submissions</h2><p class="hint" style="margin-top:0">For a night when you sent to a few places. Add each journal, tick what went to it, and save them together.</p>' +
      '<div class="row2"><label>Date sent<input type="date" name="sentDate" required value="' + today() + '"></label>' +
      '<label>Add a journal<div class="folderrow"><input id="batchName" list="batchNames" autocomplete="off" placeholder="Start typing a name"><button type="button" class="small" id="batchAdd" style="height:38px">Add</button></div></label></div>' +
      '<datalist id="batchNames">' + names.map((n) => '<option value="' + esc(n) + '">').join('') + '</datalist>' +
      '<fieldset><legend>Same poems to all of them? Pick them here first</legend>' + groupPicker() + '<div class="btnrow" id="batchCommon">' + poems.map(({ p }) => pick('data-common="' + esc(p.id) + '"', false, p.title)).join('') + '</div></fieldset>' +
      '<div id="batchRows"></div><p id="batchTotal" class="hint" aria-live="polite"></p>' + actionsHtml({ save: 'Log them all' }),
      (fd, action, form) => {
        const when = String(fd.get('sentDate'));
        const c = L.checkBatch(data, dir, drafts, when, today());
        if (!drafts.length) return setErr(form, 'Add at least one journal.');
        const bad = c.rows.findIndex((r) => !r.ok);
        if (bad >= 0) return setErr(form, drafts[bad].name + ' has no poems picked. Pick some or remove it.');
        const res = L.logBatch(data, dir, drafts, when, today());
        tab = 'subs';
        ui.subFilter = 'pending';
        commit('Logged ' + plural(res.logged, 'submission'));
        toast(plural(res.logged, 'submission') + ' logged' + (res.fees ? ', ' + money(res.fees) + ' in fees' : '') + '.');
      },
      (form) => {
        $('#dlg').classList.add('wide');
        const box = $('#batchRows', form);
        const checks = () => {
          const c = L.checkBatch(data, dir, drafts, $('[name=sentDate]', form).value, today());
          c.rows.forEach((r, i) => { const w = $('[data-warn="' + i + '"]', box); if (w) w.innerHTML = r.warnings.map((x) => '<li>' + esc(plainDates(x)) + '</li>').join(''); });
          $('#batchTotal', form).textContent = drafts.length ? plural(drafts.length, 'journal') + ', ' + (money(c.fees) || '$0') + ' in fees' + (c.budget === null ? '' : '. ' + (c.left >= 0 ? money(c.left) + ' of your ' + L.monthName(c.month).split(' ')[0] + ' budget would be left' : money(-c.left) + ' over your ' + L.monthName(c.month).split(' ')[0] + ' budget')) + '.' : '';
          setErr(form, '');
        };
        const draw = () => {
          box.innerHTML = drafts.map((d, i) => '<section class="card batchrow"><div class="cardhead"><h3 style="margin:0">' + esc(d.name) + '</h3>' + (d.dirId ? '<span class="sub">will be added to your journals</span>' : '') + '<span class="grow"></span>' +
            '<label class="inline">Fee paid $ <input type="number" min="0" step="0.01" data-fee="' + i + '" value="' + esc(d.feePaid) + '" style="width:84px" aria-label="Fee paid to ' + esc(d.name) + '"></label>' +
            '<button type="button" class="small" data-drop="' + i + '" aria-label="Remove ' + esc(d.name) + '">Remove</button></div>' +
            '<div class="btnrow">' + poems.map(({ p }) => pick('data-row="' + i + '" data-poem="' + esc(p.id) + '"', d.poemIds.includes(p.id), p.title)).join('') + '</div><ul class="warns" data-warn="' + i + '"></ul></section>').join('');
          checks();
        };
        const add = () => {
          const input = $('#batchName', form);
          const k = known.get(input.value.trim().toLowerCase());
          if (!input.value.trim()) return;
          if (!k) { setErr(form, 'No journal by that name in yours or the directory. Add it under My journals first.'); return; }
          if (drafts.some((d) => d.name === k.name)) { setErr(form, k.name + ' is already on the list.'); return; }
          drafts.push({ journalId: k.journalId || '', dirId: k.dirId || '', name: k.name, feePaid: k.fee === null || k.fee === undefined ? '' : String(k.fee), poemIds: common.slice(), notes: '' });
          input.value = '';
          draw();
          input.focus();
        };
        $('#batchAdd', form).addEventListener('click', add);
        $('#batchName', form).addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); add(); } });
        $('[name=sentDate]', form).addEventListener('change', checks);
        form.addEventListener('input', (ev) => { if (ev.target.dataset.fee !== undefined) { drafts[Number(ev.target.dataset.fee)].feePaid = ev.target.value; checks(); } });
        form.addEventListener('click', (ev) => {
          const g = ev.target.closest('[data-usegroup]');
          if (g) {
            const was = common;
            common = groupIds(g.dataset.usegroup);
            form.querySelectorAll('[data-common]').forEach((b) => b.setAttribute('aria-pressed', common.includes(b.dataset.common)));
            for (const d of drafts) d.poemIds = Array.from(new Set(d.poemIds.filter((y) => !was.includes(y)).concat(common)));
            draw();
            return;
          }
          const c = ev.target.closest('[data-common]'), p = ev.target.closest('[data-poem]'), x = ev.target.closest('[data-drop]');
          const flip = (list, pid) => (list.includes(pid) ? list.filter((y) => y !== pid) : list.concat(pid));
          if (c) {
            const pid = c.dataset.common, on = !common.includes(pid);
            common = flip(common, pid);
            c.setAttribute('aria-pressed', on);
            for (const d of drafts) d.poemIds = d.poemIds.filter((y) => y !== pid).concat(on ? pid : []);
            draw();
          } else if (p) {
            const d = drafts[Number(p.dataset.row)];
            d.poemIds = flip(d.poemIds, p.dataset.poem);
            p.setAttribute('aria-pressed', d.poemIds.includes(p.dataset.poem));
            checks();
          } else if (x) { drafts.splice(Number(x.dataset.drop), 1); draw(); }
        });
        draw();
        $('#batchName', form).focus();
      }
    );
  }

  // ----- telling the other journals: the note to send each one, and a box to tick once it is sent
  function withdrawDialog(onlyId, congrats) {
    const list = L.withdrawals(data, dir).filter((w) => !onlyId || w.sub.id === onlyId);
    if (!list.length) return;
    openDialog(
      '<h2>' + (congrats ? 'Congratulations. Now tell the others' : list.length === 1 ? 'Withdraw from ' + esc(list[0].journal ? list[0].journal.name : 'a deleted journal') : 'Withdrawals to send') + '</h2>' +
      (congrats ? '<p class="hint" style="margin-top:0">' + plural(list.length, 'other journal') + ' still ' + (list.length === 1 ? 'has' : 'have') + ' work that is now taken. It is good manners to tell them today. Your Desk keeps the list if you would rather do it later.</p>' : '') +
      list.map((w, i) => '<section class="card"><div class="cardhead"><h3 style="margin:0">' + esc(w.journal ? w.journal.name : '(deleted journal)') + '</h3><span class="sub">' + esc(w.poems.map((x) => q(x.title)).join(', ')) + '</span></div>' +
        '<p style="margin:0 0 10px;font-size:14px">' + esc(w.how) + '</p>' +
        '<label>Subject<input data-subj="' + i + '" value="' + esc(w.note.subject) + '"></label><label>Note<textarea class="letter" data-body="' + i + '" rows="8">' + esc(w.note.body) + '</textarea></label>' +
        '<div class="btnrow"><button type="button" class="small primary" data-copy="body" data-i="' + i + '">Copy note</button><button type="button" class="small" data-copy="subj" data-i="' + i + '">Copy subject</button>' +
        (w.journal && safeUrl(w.journal.url) ? '<a class="btn small quiet" href="' + esc(w.journal.url) + '" target="_blank" rel="noopener noreferrer">Their page</a>' : '') + '</div>' +
        '<label class="check" style="margin:14px 0 0"><input type="checkbox" name="told" value="' + i + '"> I sent it. Mark ' + (w.poems.length === 1 ? 'it' : 'them') + ' withdrawn</label></section>').join('') +
      actionsHtml({ save: 'Done' }).replace('>Cancel<', '>Later<'),
      (fd) => {
        const told = fd.getAll('told').map((i) => list[Number(i)]);
        if (!told.length) return true;
        for (const w of told) L.markWithdrawn(data, w.sub.id, w.poems.map((x) => x.id), today());
        commit('Marked ' + plural(told.length, 'withdrawal') + ' sent');
        toast(plural(told.length, 'withdrawal') + ' marked sent');
      },
      (form) => form.addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-copy]');
        if (b) copyText($('[data-' + b.dataset.copy + '="' + b.dataset.i + '"]', form).value);
      })
    );
  }

  const warm = (kind) => kind === 'personal' || kind === 'invited';
  const canBell = (j) => L.bellHelps(j, today());
  function statusDialog(id, preset) {
    const s = data.submissions.find((x) => x.id === id);
    if (!s) return;
    const active = L.activePoemIds(s);
    const accepted = L.acceptedPoemIdsOf(s);
    openDialog(
      '<h2>' + esc(journalName(s.journalId)) + '</h2><p class="hint">' + esc(titlesOf(active)) + '</p>' +
      '<label>Status<select name="status">' + L.SUB_STATUSES.map((k) => '<option value="' + k + '">' + SUB_LABEL[k] + '</option>').join('') + '</select></label>' +
      '<fieldset id="accFields"><legend>Which poems were accepted?</legend>' +
      active.map((pid) => '<label class="check"><input type="checkbox" name="acc" value="' + esc(pid) + '"' + (!accepted.length || accepted.includes(pid) ? ' checked' : '') + '> ' + esc((L.poemById(data, pid) || { title: '(deleted)' }).title) + '</label>').join('') + '</fieldset>' +
      '<label id="dateField">Date they replied<input type="date" name="date" value="' + esc(s.responseDate || today()) + '"></label>' +
      '<div id="kindFields"><div class="sub" id="kindLabel" style="margin:0 0 6px;font-weight:600">What kind of no was it?</div><div class="choice" role="radiogroup" aria-labelledby="kindLabel">' +
      [['', 'Not sure']].concat(L.REPLY_KINDS).map(([k, label]) => '<label><input type="radio" name="kind" value="' + k + '"' + (s.replyKind === k ? ' checked' : '') + '>' + label + '</label>').join('') + '</div>' +
      '<p class="hint" id="kindHint"></p>' +
      '<label class="check" id="kindBell"><input type="checkbox" name="notify" checked> Remind me when they open again</label>' +
      '<label id="kindSaid">Worth remembering<textarea name="notes" rows="2" maxlength="5000" placeholder="A poem they named, or when to send again">' + esc(s.notes) + '</textarea></label></div>' + actionsHtml({}),
      (fd, action, form) => {
        const status = fd.get('status');
        const date = fd.get('date') || today();
        if (status === 'rejected') {
          const kind = String(fd.get('kind') || '');
          const j = L.journalById(data, s.journalId);
          const bell = warm(kind) && canBell(j) && !!fd.get('notify');
          L.setSubmissionStatus(data, id, status, date, kind);
          if (warm(kind)) s.notes = String(fd.get('notes') || '').trim();
          if (bell) j.notify = true;
          commit('Recorded a rejection');
          if (warm(kind)) toast(bell ? 'Noted. Pen Pal will remind you when ' + j.name + ' opens again.' : 'Noted. Pen Pal will bring them up on your Desk when it is time to send again.');
          if (bell) { checkReminders(); syncReminders(); }
          return;
        }
        if (status === 'accepted') {
          const picked = fd.getAll('acc');
          if (!picked.length) return setErr(form, 'Pick at least one accepted poem.');
          const alerts = L.acceptSubmission(data, id, picked, date);
          commit('Marked accepted');
          if (alerts.length) {
            tab = 'desk';
            commit();
            setTimeout(() => withdrawDialog('', true), 0);
          } else {
            toast('Marked accepted');
          }
          return;
        }
        L.setSubmissionStatus(data, id, status, date);
        commit('Changed a submission status');
      },
      (form) => {
        const sel = $('[name=status]', form);
        sel.value = preset || s.status;
        const j = L.journalById(data, s.journalId);
        const sync = () => {
          const kind = ($('[name=kind]:checked', form) || { value: '' }).value;
          $('#accFields', form).hidden = sel.value !== 'accepted';
          $('#dateField', form).hidden = sel.value === 'pending';
          $('#kindFields', form).hidden = sel.value !== 'rejected';
          $('#kindBell', form).hidden = !(warm(kind) && canBell(j));
          $('#kindSaid', form).hidden = !warm(kind);
          $('#kindHint', form).textContent = !warm(kind) ? 'Most form letters say they hope to see more of your work. Only count it as asked to see more when they name a poem, say it came close, or tell you to send again.'
            : L.warmPlan(j, kind, today());
        };
        form.addEventListener('change', sync);
        sync();
      }
    );
  }

  // ---------------------------------------------------------------- poem history
  const OUTCOME_LABEL = { pending: 'Waiting', accepted: 'Accepted', rejected: 'Rejected', withdrawn: 'Withdrawn', 'not-taken': 'Not taken' };
  const OUTCOME_CHIP = { pending: 'pending', accepted: 'accepted', rejected: 'rejected', withdrawn: 'withdrawn', 'not-taken': 'withdrawn' };
  function poemHistoryDialog(id) {
    const t = today();
    const h = L.poemHistory(data, id, t);
    if (!h) return;
    const state = L.poemState(data, h.poem);
    const pl = h.placement;
    const where = pl ? (pl.kind === 'submission' ? (pl.journal ? pl.journal.name : 'a journal') : h.poem.publishedWhere || 'elsewhere') : '';
    const r = h.poem.rights;
    // where it has been, oldest first, as a timeline of sends and answers
    const events = [];
    for (const row of h.rows) {
      const jn = row.journal ? row.journal.name : '(deleted journal)';
      if (row.sentDate) events.push({ date: row.sentDate, kind: 'sent', title: 'Sent to ' + jn, note: row.withOthers ? 'With ' + (row.sub.poemIds.length - 1) + ' other poem' + (row.sub.poemIds.length === 2 ? '' : 's') : '' });
      if (row.outcome !== 'pending' && row.responseDate) {
        const verb = { accepted: 'Accepted by ', rejected: 'Declined by ', withdrawn: 'Withdrawn from ', 'not-taken': 'Not taken by ' }[row.outcome];
        events.push({ date: row.responseDate, kind: row.outcome, title: verb + jn, note: [row.days !== null ? row.days + ' days' : '', row.outcome === 'not-taken' ? 'They took others from that batch' : '', row.outcome === 'rejected' && row.sub.replyKind ? L.replyLabel(row.sub.replyKind) : ''].filter(Boolean).join('. ') });
      } else if (row.outcome === 'pending') {
        events.push({ date: '', kind: 'pending', title: 'Waiting on ' + jn, note: row.days !== null ? row.days + ' days so far' : '' });
      } else if (row.outcome !== 'pending') {
        events.push({ date: '', kind: row.outcome, title: OUTCOME_LABEL[row.outcome] + ' at ' + jn, note: '' });
      }
    }
    events.sort((x, y) => (x.date || '9999').localeCompare(y.date || '9999'));
    const travels = events.length
      ? '<ol class="travels">' + events.map((e) => '<li><span class="d">' + (e.date ? fmtDate(e.date) : 'now') + '</span><span class="dot ' + e.kind + '" aria-hidden="true"></span>' +
        '<div><div style="font-weight:600">' + esc(e.title) + '</div>' + (e.note ? '<div class="sub">' + esc(e.note) + '</div>' : '') + '</div></li>').join('') + '</ol>'
      : '<p class="hint">It has not been sent anywhere yet.</p>';
    const credit = r.credit || L.suggestedCredit(data, h.poem);
    const rrow = (k, v) => '<div class="rrow"><b>' + k + '</b><span>' + v + '</span></div>';
    const untilTxt = r.exclusiveUntil ? fmtDate(r.exclusiveUntil) + ' <span class="sub">(' + (L.daysBetween(t, r.exclusiveUntil) >= 0 ? 'in ' + L.daysBetween(t, r.exclusiveUntil) + ' days' : 'passed') + ')</span>' : '<span class="sub">Not set</span>';
    const rights = '<section class="card" style="margin:0"><div class="cardhead"><h2 style="margin:0">Rights and reprints</h2><span class="grow"></span><button class="small" type="button" data-act="edit-rights" data-id="' + esc(id) + '">Edit</button></div>' +
      (pl || r.bought || r.exclusiveUntil
        ? rrow('Rights they took', r.bought ? esc(r.bought) : '<span class="sub">Not set</span>') +
          rrow('Published', esc([r.issue, r.pubDate ? fmtDate(r.pubDate) : ''].filter(Boolean).join(', ')) || '<span class="sub">Not set</span>') +
          rrow('Exclusive until', untilTxt) +
          rrow('Reprints', { yes: 'Allowed', no: 'Not allowed', unknown: '<span class="sub">Not set</span>' }[r.reprints]) +
          (r.revert ? rrow('Rights come back', esc(r.revert)) : '') +
          (credit ? '<div class="credit"><div class="sub" style="font-family:var(--sans);font-weight:600;margin-bottom:4px">CREDIT LINE</div><div style="display:flex;gap:12px;align-items:center"><span class="grow">' + esc(credit) + '</span>' +
            '<button class="small" type="button" data-act="copy-credit" data-id="' + esc(id) + '">Copy</button></div></div>' : '')
        : '<p class="hint">When a journal takes this poem, note the rights from the acceptance email here: what they bought, when it comes out, and when you can send it elsewhere as a reprint.</p>') +
      '</section>';
    const m = L.poemMatches(data, dir, id, t);
    const showAll = ui.matchAll;
    ui.matchAll = false;
    const shown = showAll ? m.items : m.items.slice(0, 8);
    const hid = [m.hidden.seen ? plural(m.hidden.seen, 'journal') + ' already saw it' : '', m.hidden.noSim ? m.hidden.noSim + ' take no simultaneous submissions while it is out' : '', m.hidden.long ? 'it is too long for ' + m.hidden.long : ''].filter(Boolean);
    const whenTxt = (st) => (st.kind === 'always' ? 'open all year' : st.kind === 'open' ? (st.daysLeft === 0 ? 'closes today' : 'closes ' + rel(st.daysLeft)) : 'opens ' + rel(st.daysUntil));
    const matches = state === 'published' || m.placed ? '' :
      '<section class="card" style="margin:14px 0 0"><h2 style="margin:0">Where can it go?</h2><p class="sub" style="margin:4px 0 0">' + plural(m.items.length, 'journal') + ' open now or opening within 30 days, that have not seen it.</p>' +
      (shown.length ? '<ul class="matches">' + shown.map((c) =>
        '<li><div><span style="font-weight:600">' + esc(c.name) + '</span> <span class="sub">' + whenTxt(c.state) + ' · ' + esc(feeText(c.fee)) + (c.mine ? ' · in your journals' : '') + '</span>' +
        (c.notes.length ? '<div class="sub">' + esc(c.notes.join(' ')) + '</div>' : '') + '</div>' +
        (c.state.kind === 'soon' ? '' : c.mine ? '<button class="small" type="button" data-act="new-sub" data-poem="' + esc(id) + '" data-journal="' + esc(c.mine.id) + '">Send out</button>'
          : '<button class="small" type="button" data-act="match-add-send" data-poem="' + esc(id) + '" data-id="' + esc(c.entry.id) + '">Add and send</button>') + '</li>').join('') + '</ul>'
        : '<p class="hint">Nothing in your journals or the directory is open for it right now.</p>') +
      (m.items.length > shown.length ? '<button class="small quiet" type="button" data-act="match-more" data-id="' + esc(id) + '">Show all ' + m.items.length + '</button>' : '') +
      (hid.length ? '<p class="sub" style="margin:8px 0 0">Left out: ' + esc(hid.join('; ')) + '.</p>' : '') +
      '<div class="btnrow" style="margin-top:10px"><button class="small" type="button" data-act="match-find" data-id="' + esc(id) + '">Filter these in Find journals</button></div></section>';
    let body = '<h2 style="margin-bottom:6px">' + esc(q(h.poem.title)) + '</h2><div class="btnrow" style="margin-bottom:14px">' + chip(state, POEM_LABEL[state]) + (where ? chip('plain', where) : '') +
      (r.exclusiveUntil && L.daysBetween(t, r.exclusiveUntil) >= 0 ? chip('blue', 'Exclusive for ' + L.daysBetween(t, r.exclusiveUntil) + ' more days') : '') + '</div>' +
      '<div class="poemgrid"><section class="card" style="margin:0"><div class="cardhead"><h2 style="margin:0">Where it has been</h2><span class="sub">' + h.seenBy.length + ' journal' + (h.seenBy.length === 1 ? '' : 's') + '</span></div>' + travels + '</section>' +
      '<div>' + rights +
      (h.manuscripts.length ? '<p style="margin:14px 0 0;font-size:14px"><b>In manuscripts:</b> ' + esc(h.manuscripts.map((m) => m.title).join(', ')) + '.</p>' : '') +
      matches +
      '<p class="sub" style="margin-top:14px">Pen Pal keeps the title and your notes. The poem itself stays in your own files.</p></div></div>';
    const noteBtn = noteButton(h.poem, 'small');
    openDialog(body + '<div class="actions">' + noteBtn + '<span class="grow"></span><button class="primary" type="button" data-close>Close</button></div>', null, () => $('#dlg').classList.add('wide'));
  }

  function rightsDialog(id) {
    const p = L.poemById(data, id);
    if (!p) return;
    const r = p.rights;
    const suggestion = L.suggestedCredit(data, Object.assign({}, p, { rights: Object.assign({}, r, { credit: '' }) }));
    openDialog(
      '<h2>Rights for ' + esc(q(p.title)) + '</h2><p class="hint">Copy these from the acceptance email or contract.</p>' +
      '<label>Rights they took<input name="bought" list="rightsKinds" maxlength="200" value="' + esc(r.bought) + '" placeholder="First North American serial"></label>' +
      '<datalist id="rightsKinds">' + L.RIGHTS_KINDS.map((k) => '<option value="' + esc(k) + '">').join('') + '</datalist>' +
      '<div class="row2"><label>Issue<input name="issue" maxlength="200" value="' + esc(r.issue) + '" placeholder="Fall 2026"></label>' +
      '<label>Publication date<input type="date" name="pubDate" value="' + esc(r.pubDate) + '"></label></div>' +
      '<div class="row2"><label>Exclusive until<input type="date" name="exclusiveUntil" value="' + esc(r.exclusiveUntil) + '"></label>' +
      '<label>Reprints allowed after that?<select name="reprints"><option value="unknown">Not sure</option><option value="yes">Yes, with credit</option><option value="no">No</option></select></label></div>' +
      '<label>When rights come back to you<input name="revert" maxlength="200" value="' + esc(r.revert) + '" placeholder="On publication"></label>' +
      '<label>Credit line for reprints and your book<textarea name="credit" rows="2" maxlength="600" placeholder="' + esc(suggestion) + '">' + esc(r.credit) + '</textarea></label>' +
      '<p class="hint">Leave the credit line empty to use the suggestion. Pen Pal reminds you on the Desk when the exclusive period is about to end, and the calendar file includes that date.</p>' +
      actionsHtml({}),
      (fd) => {
        p.rights = L.normalizeRights({ bought: fd.get('bought'), issue: fd.get('issue'), pubDate: fd.get('pubDate'), exclusiveUntil: fd.get('exclusiveUntil'), reprints: fd.get('reprints'), revert: fd.get('revert'), credit: fd.get('credit') });
        commit('Saved rights for a poem');
        setTimeout(() => poemHistoryDialog(id), 0);
      },
      (form) => { $('[name=reprints]', form).value = r.reprints; $('[name=bought]', form).focus(); }
    );
  }

  // ---------------------------------------------------------------- import journals from CSV
  const IMPORT_LABEL = { '': 'Ignore this column', name: 'Journal name', url: 'Website', opens: 'Opens', closes: 'Closes', fee: 'Fee', maxPoems: 'Most poems', simSubs: 'Simultaneous submissions', notes: 'Notes' };
  function importDialog(text) {
    const parsed = L.parseCSV(text);
    if (!parsed.headers.length || !parsed.rows.length) { toast('That file has no rows to import.'); return; }
    if (L.guessImportKind(parsed.headers) === 'submissions' && confirm('This file looks like a history of submissions. Import it as submissions instead?')) { subImportDialog(text); return; }
    const mapping = L.guessMapping(parsed.headers);
    let rows = [];
    const sample = (i) => { const r = parsed.rows.find((x) => x[i]); return r ? r[i] : ''; };
    const cols = '<table><thead><tr><th>Column in your file</th><th>Example</th><th>Use it as</th></tr></thead><tbody>' + parsed.headers.map((h, i) =>
      '<tr><td>' + esc(h || '(no heading)') + '</td><td class="sub">' + esc(sample(i).slice(0, 60)) + '</td><td><select data-col="' + i + '" aria-label="Use column ' + esc(h) + ' as">' +
      Object.keys(IMPORT_LABEL).map((k) => '<option value="' + k + '"' + (mapping[i] === k ? ' selected' : '') + '>' + IMPORT_LABEL[k] + '</option>').join('') + '</select></td></tr>').join('') + '</tbody></table>';
    const statusChip = (r) => r.status === 'new' ? chip('ready', 'New') : r.status === 'duplicate' ? chip('withdrawn', 'Already have it') : chip('closed', 'No name');
    const preview = () => {
      rows = L.buildImport(parsed, mapping, data.journals, today());
      const n = rows.filter((r) => r.include).length;
      return '<p class="hint" id="impCount">' + n + ' of ' + rows.length + ' rows will be added. Untick any you do not want.</p>' +
        '<table><thead><tr><th></th><th>Journal</th><th>Reading period</th><th>Fee</th><th>Status</th></tr></thead><tbody>' + rows.map((r, i) => {
          const j = r.journal;
          return '<tr><td><input type="checkbox" data-inc="' + i + '"' + (r.include ? ' checked' : '') + (r.status === 'skip' ? ' disabled' : '') + ' aria-label="Import row ' + r.line + '"></td>' +
            '<td><b>' + esc(j.name || '(blank)') + '</b>' + (j.url ? '<div class="sub">' + esc(j.url) + '</div>' : '') + '</td>' +
            '<td>' + (j.opens ? fmtDate(j.opens) : '') + (j.opens && j.closes ? ' to ' : '') + (j.closes ? fmtDate(j.closes) : '') + (j.repeat === 'yearly' ? '<div class="sub">Repeats every year</div>' : '') + '</td>' +
            '<td>' + (j.fee === null ? '' : j.fee === 0 ? 'Free' : money(j.fee)) + '</td>' +
            '<td>' + statusChip(r) + r.problems.map((x) => '<div class="sub">' + esc(x) + '</div>').join('') + '</td></tr>';
        }).join('') + '</tbody></table>';
    };
    openDialog(
      '<h2>Import journals</h2><p class="hint">Check that each column is matched to the right field, then look over the rows below. ' +
      'Dates are read month first (3/4/2026 is March 4). Dates with no year, like Sep 1 to Nov 30, become a window that repeats every year.</p>' +
      '<div id="impCols">' + cols + '</div><div id="impPreview" style="margin-top:12px">' + preview() + '</div>' +
      '<div class="err" id="dlgErr" role="alert"></div><div class="actions"><span class="grow"></span><button type="button" data-close>Cancel</button><button class="primary" type="submit" value="import">Import</button></div>',
      (fd, action, form) => {
        if (!mapping.includes('name')) return setErr(form, 'Choose which column holds the journal name.');
        const added = L.applyImport(data, rows);
        if (!added) return setErr(form, 'No rows are ticked.');
        tab = 'journals';
        commit('Imported ' + added + ' journal' + (added === 1 ? '' : 's'));
        toast(added + ' journal' + (added === 1 ? '' : 's') + ' added');
      },
      (form) => {
        $('#dlg').classList.add('wide');
        form.addEventListener('change', (ev) => {
          const sel = ev.target.closest('[data-col]');
          const inc = ev.target.closest('[data-inc]');
          if (sel) {
            const i = Number(sel.dataset.col);
            if (sel.value) form.querySelectorAll('[data-col]').forEach((o) => { if (o !== sel && o.value === sel.value) { o.value = ''; mapping[Number(o.dataset.col)] = ''; } });
            mapping[i] = sel.value;
            $('#impPreview', form).innerHTML = preview();
          } else if (inc) {
            rows[Number(inc.dataset.inc)].include = inc.checked;
            $('#impCount', form).textContent = rows.filter((r) => r.include).length + ' of ' + rows.length + ' rows will be added. Untick any you do not want.';
          }
        });
      }
    );
  }

  // ---------------------------------------------------------------- import past submissions from CSV
  const SUB_LABEL_IMPORT = { '': 'Ignore this column', journal: 'Journal', poems: 'Poem titles', sentDate: 'Date sent', status: 'Status', replyKind: 'Kind of reply', responseDate: 'Reply date', fee: 'Fee paid', notes: 'Notes' };
  function subImportDialog(text) {
    const parsed = L.parseCSV(text);
    if (!parsed.headers.length || !parsed.rows.length) { toast('That file has no rows to import.'); return; }
    if (L.guessImportKind(parsed.headers) === 'journals' && !confirm('This file looks like a list of journals, not submissions. Import it as submissions anyway?')) { importDialog(text); return; }
    const mapping = L.guessSubMapping(parsed.headers);
    let rows = [];
    const sample = (i) => { const r = parsed.rows.find((x) => x[i]); return r ? r[i] : ''; };
    const cols = '<table><thead><tr><th>Column in your file</th><th>Example</th><th>Use it as</th></tr></thead><tbody>' + parsed.headers.map((h, i) =>
      '<tr><td>' + esc(h || '(no heading)') + '</td><td class="sub">' + esc(sample(i).slice(0, 60)) + '</td><td><select data-col="' + i + '" aria-label="Use column ' + esc(h) + ' as">' +
      Object.keys(SUB_LABEL_IMPORT).map((k) => '<option value="' + k + '"' + (mapping[i] === k ? ' selected' : '') + '>' + SUB_LABEL_IMPORT[k] + '</option>').join('') + '</select></td></tr>').join('') + '</tbody></table>';
    const statusChip = (r) => r.status === 'new' ? chip(r.sub.status, SUB_LABEL[r.sub.status]) : r.status === 'duplicate' ? chip('muted', 'Already have it') : chip('closed', 'Skipped');
    const count = () => {
      const inc = rows.filter((r) => r.include);
      const nj = new Set(inc.filter((r) => r.newJournal).map((r) => r.journalName.toLowerCase())).size;
      const np = new Set([].concat(...inc.map((r) => r.newPoems.map((t) => t.toLowerCase())))).size;
      return inc.length + ' submission' + (inc.length === 1 ? '' : 's') + ' will be added, with ' + nj + ' new journal' + (nj === 1 ? '' : 's') + ' and ' + np + ' new poem title' + (np === 1 ? '' : 's') + '.';
    };
    const preview = () => {
      rows = L.buildSubImport(parsed, mapping, data, today());
      return '<p class="hint" id="impCount">' + count() + ' Untick any you do not want.</p>' +
        '<table><thead><tr><th></th><th>Journal</th><th>Poems</th><th>Sent</th><th>Result</th></tr></thead><tbody>' + rows.map((r, i) =>
          '<tr><td><input type="checkbox" data-inc="' + i + '"' + (r.include ? ' checked' : '') + (r.status === 'skip' ? ' disabled' : '') + ' aria-label="Import row ' + r.line + '"></td>' +
          '<td><b>' + esc(r.journalName || '(none)') + '</b>' + (r.newJournal ? '<div class="sub">New journal</div>' : '') + '</td>' +
          '<td>' + esc(r.titles.join('; ') || '(none)') + (r.newPoems.length ? '<div class="sub">New: ' + esc(r.newPoems.join('; ')) + '</div>' : '') + '</td>' +
          '<td class="nowrap">' + (r.sub.sentDate ? fmtDate(r.sub.sentDate) : '') + '</td>' +
          '<td>' + statusChip(r) + (r.reason ? '<div class="sub">' + esc(r.reason) + '</div>' : '') + r.problems.map((x) => '<div class="sub">' + esc(x) + '</div>').join('') + '</td></tr>').join('') + '</tbody></table>';
    };
    openDialog(
      '<h2>Import your submission history</h2><p class="hint">Check that each column is matched to the right field, then look over the rows. Dates are read month first (3/4/2026 is March 4). ' +
      'Several titles in one cell can be split with a semicolon. A row marked as never answered comes in as withdrawn, with a note.</p>' +
      '<div>' + cols + '</div><div id="impPreview" style="margin-top:12px">' + preview() + '</div>' +
      '<div class="err" id="dlgErr" role="alert"></div><div class="actions"><span class="grow"></span><button type="button" data-close>Cancel</button><button class="primary" type="submit" value="import">Import</button></div>',
      (fd, action, form) => {
        if (!mapping.includes('journal') || !mapping.includes('poems')) return setErr(form, 'Choose which columns hold the journal and the poem titles.');
        const res = L.applySubImport(data, rows);
        if (!res.submissions) return setErr(form, 'No rows are ticked.');
        tab = 'subs';
        ui.subFilter = 'all';
        commit('Imported ' + res.submissions + ' submission' + (res.submissions === 1 ? '' : 's'));
        toast(res.submissions + ' submissions, ' + res.journals + ' journals and ' + res.poems + ' poem titles added');
      },
      (form) => {
        $('#dlg').classList.add('wide');
        form.addEventListener('change', (ev) => {
          const sel = ev.target.closest('[data-col]');
          const inc = ev.target.closest('[data-inc]');
          if (sel) {
            if (sel.value) form.querySelectorAll('[data-col]').forEach((o) => { if (o !== sel && o.value === sel.value) { o.value = ''; mapping[Number(o.dataset.col)] = ''; } });
            mapping[Number(sel.dataset.col)] = sel.value;
            $('#impPreview', form).innerHTML = preview();
          } else if (inc) {
            rows[Number(inc.dataset.inc)].include = inc.checked;
            $('#impCount', form).textContent = count() + ' Untick any you do not want.';
          }
        });
      }
    );
  }

  // ---------------------------------------------------------------- manuscripts and entries
  const ENTRY_LABEL = { planned: 'Not sent yet', pending: 'Sent', finalist: 'Finalist', accepted: 'Accepted', rejected: 'Rejected', withdrawn: 'Withdrawn' };
  const ENTRY_CHIP = { planned: 'ready', pending: 'pending', finalist: 'pending', accepted: 'accepted', rejected: 'rejected', withdrawn: 'withdrawn' };
  const KIND_LABEL = { chapbook: 'Chapbook', 'full-length': 'Full-length book', other: 'Other' };
  const MS_STATE = { planning: ['draft', 'Planning'], out: ['out', 'Out'], placed: ['published', 'Accepted'] };

  function viewBooks() {
    const t = today();
    let html = '<div class="toolbar"><h2 style="margin:0">Manuscripts</h2><span class="grow"></span>' +
      '<button class="primary" data-act="add-manuscript">Add manuscript</button></div>' +
      '<p class="hint">A chapbook or book is tracked here, apart from single-poem submissions. List the poems in it (titles only), then log each press or contest you enter it in.</p>';
    if (!data.manuscripts.length) return html + '<div class="empty">No manuscripts yet.</div>';
    for (const m of data.manuscripts.slice().sort((a, b) => a.title.localeCompare(b.title))) {
      const sum = L.manuscriptSummary(data, m);
      const st = MS_STATE[L.manuscriptState(data, m)];
      const warns = L.manuscriptWarnings(data, m);
      const es = L.entriesFor(data, m.id).sort((a, b) => (a.deadline || a.sentDate || '9999').localeCompare(b.deadline || b.sentDate || '9999'));
      html += '<section class="card"><div class="toolbar" style="margin-bottom:6px"><h2 style="margin:0">' + esc(m.title) + '</h2>' + chip(st[0], st[1]) +
        '<span class="sub">' + esc(KIND_LABEL[m.kind]) + (m.pageCount ? ', ' + m.pageCount + ' pages' : '') + '</span><span class="grow"></span>' +
        '<button class="small" data-act="add-entry" data-manuscript="' + esc(m.id) + '">Add entry</button>' +
        '<button class="small" data-act="edit-manuscript" data-id="' + esc(m.id) + '">Edit</button></div>' +
        '<p class="sub" style="margin:0 0 8px">' + sum.poemCount + ' poem' + (sum.poemCount === 1 ? '' : 's') +
        (sum.poemCount ? ': ' + sum.placed + ' accepted or published (' + sum.placedPct + '%), ' + sum.out + ' out, ' + sum.ready + ' ready, ' + sum.draft + ' draft' : '') + '.' +
        (m.poemIds.length ? ' ' + esc(titlesOf(m.poemIds)) : '') + '</p>' +
        (m.notes ? '<p class="sub" style="margin:0 0 8px">' + esc(m.notes) + '</p>' : '') +
        (warns.length ? '<ul class="warns">' + warns.map((w) => '<li>' + esc(w) + '</li>').join('') + '</ul>' : '');
      if (es.length) {
        html += '<table><thead><tr><th>Press or contest</th><th>Deadline</th><th>Fee</th><th>Status</th><th></th></tr></thead><tbody>' + es.map((e) => {
          const url = safeUrl(e.url);
          let note = '';
          if (e.sentDate) note = 'Sent ' + fmtDate(e.sentDate);
          if (e.responseDate) note += (note ? ', ' : '') + 'answered ' + fmtDate(e.responseDate) + (e.sentDate ? ' (' + L.daysBetween(e.sentDate, e.responseDate) + ' days)' : '');
          const dl = e.deadline ? fmtDate(e.deadline) + (e.status === 'planned' && e.deadline >= t ? '<div class="sub">' + rel(L.daysBetween(t, e.deadline)) + '</div>' : '') : '';
          const live = L.isActiveEntry(e);
          return '<tr><td><b>' + (url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(e.name) + '</a>' : esc(e.name)) + '</b>' +
            (e.notes ? '<div class="sub">' + esc(e.notes) + '</div>' : '') + '</td><td class="nowrap">' + dl + '</td>' +
            '<td>' + (e.fee === null ? '' : e.fee === 0 ? 'Free' : money(e.fee)) + '</td>' +
            '<td>' + chip(ENTRY_CHIP[e.status], ENTRY_LABEL[e.status]) + '<div class="sub">' + esc(note) + '</div></td><td class="nowrap"><div class="btnrow">' +
            (e.status === 'planned' ? '<button class="small" data-act="status-entry" data-id="' + esc(e.id) + '" data-status="pending">Mark sent</button>'
              : live ? '<button class="small" data-act="status-entry" data-id="' + esc(e.id) + '" data-status="accepted">Accepted</button><button class="small" data-act="status-entry" data-id="' + esc(e.id) + '" data-status="rejected">Rejected</button>'
                : '<button class="small" data-act="status-entry" data-id="' + esc(e.id) + '">Change status</button>') +
            '<button class="small" data-act="edit-entry" data-id="' + esc(e.id) + '">Edit</button></div></td></tr>';
        }).join('') + '</tbody></table>';
      } else {
        html += '<p class="hint">No presses or contests logged for this manuscript yet.</p>';
      }
      html += '</section>';
    }
    return html;
  }

  function manuscriptDialog(id) {
    const m = id ? L.manuscriptById(data, id) : { title: '', kind: 'chapbook', pageCount: null, poemIds: [], notes: '' };
    if (!m) return;
    const poems = data.poems.slice().sort((a, b) => a.title.localeCompare(b.title));
    openDialog(
      '<h2>' + (id ? 'Edit manuscript' : 'Add manuscript') + '</h2>' +
      '<label>Title<input name="title" required maxlength="300" value="' + esc(m.title) + '"></label>' +
      '<div class="row2"><label>Kind<select name="kind">' + L.MS_KINDS.map((k) => '<option value="' + k + '">' + KIND_LABEL[k] + '</option>').join('') + '</select></label>' +
      '<label>Page count<input type="number" name="pageCount" min="1" step="1" value="' + (m.pageCount === null ? '' : m.pageCount) + '"></label></div>' +
      '<fieldset><legend>Poems in it</legend>' + (poems.length
        ? poems.map((p) => '<label class="check"><input type="checkbox" name="poem" value="' + esc(p.id) + '"' + (m.poemIds.includes(p.id) ? ' checked' : '') + '> ' + esc(p.title) + '</label>').join('')
        : '<p class="hint">No poems yet. Add them on the Poems tab, then come back and edit this.</p>') + '</fieldset>' +
      '<label>Notes<textarea name="notes" rows="2" maxlength="5000">' + esc(m.notes) + '</textarea></label>' +
      '<ul class="warns" id="warns" aria-live="polite"></ul>' + actionsHtml({ del: !!id }),
      (fd, action, form) => {
        if (action === 'delete') {
          const n = L.entriesFor(data, id).length;
          if (!confirm('Delete ' + q(m.title) + '?' + (n ? ' Its ' + n + ' logged entr' + (n === 1 ? 'y' : 'ies') + ' will be deleted too.' : ''))) return false;
          L.removeManuscript(data, id);
          return commit('Deleted a manuscript');
        }
        const title = String(fd.get('title')).trim();
        if (!title) return setErr(form, 'Please enter a title.');
        const fields = { title, kind: fd.get('kind'), pageCount: fd.get('pageCount'), poemIds: fd.getAll('poem'), notes: String(fd.get('notes')) };
        if (id) Object.assign(m, L.normalizeManuscript(Object.assign({}, m, fields)));
        else data.manuscripts.push(L.normalizeManuscript(Object.assign({ id: L.uid() }, fields)));
        tab = 'books';
        commit('Saved a manuscript');
      },
      (form) => {
        $('[name=kind]', form).value = m.kind;
        const warns = () => {
          const draft = L.normalizeManuscript({ id, title: 'x', kind: $('[name=kind]', form).value, pageCount: $('[name=pageCount]', form).value, poemIds: Array.from(form.querySelectorAll('[name=poem]:checked')).map((c) => c.value) });
          $('#warns', form).innerHTML = L.manuscriptWarnings(data, draft).map((w) => '<li>' + esc(w) + '</li>').join('');
        };
        form.addEventListener('change', warns);
        form.addEventListener('input', warns);
        warns();
        $('[name=title]', form).focus();
      }
    );
  }

  function acceptedBookDialog(manuscriptId) {
    const alerts = L.entryAlerts(data).filter((a) => a.manuscript.id === manuscriptId);
    if (!alerts.length) return;
    tab = 'desk';
    render();
    setTimeout(() => infoDialog('Congratulations. Now withdraw elsewhere',
      '<p>' + esc(q(alerts[0].manuscript.title)) + ' is still out at ' + esc(alerts[0].entries.map((e) => e.name).join(', ')) +
      '.</p><p class="hint">Your Desk lists each one with a note ready to copy.</p>', 'Got it'), 0);
  }

  function entryDialog(id, preset) {
    preset = preset || {};
    if (!data.manuscripts.length) { infoDialog('Add a manuscript first', '<p>An entry links a manuscript to a press or contest. Add a manuscript on the Manuscripts tab first.</p>'); return; }
    const existing = id ? L.entryById(data, id) : null;
    if (id && !existing) return;
    const e = existing || { manuscriptId: preset.manuscriptId || (data.manuscripts.length === 1 ? data.manuscripts[0].id : ''), name: '', url: '', deadline: '', fee: null, feePaid: null, sentDate: '', status: 'planned', responseDate: '', notes: '' };
    openDialog(
      '<h2>' + (existing ? 'Edit entry' : 'Add an entry') + '</h2>' +
      '<label>Manuscript<select name="manuscriptId" required><option value="">Choose a manuscript…</option>' +
      data.manuscripts.slice().sort((a, b) => a.title.localeCompare(b.title)).map((m) => '<option value="' + esc(m.id) + '">' + esc(m.title) + '</option>').join('') + '</select></label>' +
      '<label>Press or contest<input name="name" required maxlength="300" value="' + esc(e.name) + '"></label>' +
      '<label>Website or guidelines page<input name="url" maxlength="600" placeholder="https://" value="' + esc(e.url) + '"></label>' +
      '<div class="row2"><label>Deadline<input type="date" name="deadline" value="' + esc(e.deadline) + '"></label>' +
      '<label>Entry fee ($)<input type="number" name="fee" min="0" step="0.01" value="' + (e.fee === null ? '' : e.fee) + '"></label></div>' +
      '<label>Status<select name="status">' + L.ENTRY_STATUSES.map((k) => '<option value="' + k + '">' + ENTRY_LABEL[k] + '</option>').join('') + '</select></label>' +
      '<div class="row2"><label id="sentField">Date sent<input type="date" name="sentDate" value="' + esc(e.sentDate) + '"></label>' +
      '<label id="paidField">Fee paid ($)<input type="number" name="feePaid" min="0" step="0.01" value="' + (e.feePaid === null ? '' : e.feePaid) + '"></label></div>' +
      '<label id="respField">Date they replied<input type="date" name="responseDate" value="' + esc(e.responseDate) + '"></label>' +
      '<label>Notes<textarea name="notes" rows="2" maxlength="5000">' + esc(e.notes) + '</textarea></label>' +
      '<ul class="warns" id="warns" aria-live="polite"></ul>' + actionsHtml({ del: !!existing }),
      (fd, action, form) => {
        if (action === 'delete') {
          if (!confirm('Delete this entry?')) return false;
          data.entries = data.entries.filter((x) => x.id !== id);
          return commit('Deleted an entry');
        }
        const status = fd.get('status');
        const name = String(fd.get('name')).trim();
        if (!fd.get('manuscriptId')) return setErr(form, 'Choose a manuscript.');
        if (!name) return setErr(form, 'Please enter the press or contest name.');
        const sent = status === 'planned' ? '' : String(fd.get('sentDate')) || today();
        const replied = ['accepted', 'rejected', 'withdrawn'].includes(status) ? String(fd.get('responseDate')) || today() : '';
        if (sent && replied && replied < sent) return setErr(form, 'The reply date is before the date sent.');
        let url = String(fd.get('url')).trim();
        if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url;
        const fields = { manuscriptId: fd.get('manuscriptId'), name, url, deadline: fd.get('deadline'), fee: fd.get('fee'), feePaid: fd.get('feePaid'), status, sentDate: sent, responseDate: replied, notes: String(fd.get('notes')) };
        if (existing) Object.assign(existing, L.normalizeEntry(Object.assign({}, existing, fields)));
        else data.entries.push(L.normalizeEntry(Object.assign({ id: L.uid() }, fields)));
        tab = 'books';
        commit('Saved an entry');
        if (status === 'accepted') acceptedBookDialog(fields.manuscriptId);
      },
      (form) => {
        const ms = $('[name=manuscriptId]', form), st = $('[name=status]', form), fee = $('[name=fee]', form), paid = $('[name=feePaid]', form);
        ms.value = e.manuscriptId;
        st.value = e.status;
        const sync = () => {
          $('#sentField', form).hidden = st.value === 'planned';
          $('#paidField', form).hidden = st.value === 'planned';
          $('#respField', form).hidden = !['accepted', 'rejected', 'withdrawn'].includes(st.value);
        };
        const warns = () => {
          const sent = st.value === 'planned' ? '' : $('[name=sentDate]', form).value;
          const draft = { id: id || undefined, manuscriptId: ms.value, name: $('[name=name]', form).value, deadline: $('[name=deadline]', form).value, sentDate: sent, fee: fee.value, feePaid: st.value === 'planned' ? '' : paid.value };
          $('#warns', form).innerHTML = L.checkEntry(data, draft, today()).map((m) => '<li>' + esc(plainDates(m)) + '</li>').join('');
        };
        st.addEventListener('change', () => {
          if (st.value !== 'planned' && !$('[name=sentDate]', form).value) $('[name=sentDate]', form).value = today();
          if (['accepted', 'rejected', 'withdrawn'].includes(st.value) && !$('[name=responseDate]', form).value) $('[name=responseDate]', form).value = today();
          if (st.value !== 'planned' && !paid.value && !paid.dataset.touched && fee.value) paid.value = fee.value;
          sync();
        });
        paid.addEventListener('input', () => { paid.dataset.touched = '1'; });
        form.addEventListener('change', warns);
        form.addEventListener('input', (ev) => { if (ev.target.name === 'name') warns(); });
        sync();
        warns();
        $('[name=name]', form).focus();
      }
    );
  }

  function entryStatusDialog(id, preset) {
    const e = L.entryById(data, id);
    if (!e) return;
    openDialog(
      '<h2>' + esc(e.name) + '</h2><p class="hint">' + esc((L.manuscriptById(data, e.manuscriptId) || { title: '' }).title) + '</p>' +
      '<label>Status<select name="status">' + L.ENTRY_STATUSES.map((k) => '<option value="' + k + '">' + ENTRY_LABEL[k] + '</option>').join('') + '</select></label>' +
      '<label id="dateField"><span id="dateLabel">Date</span><input type="date" name="date" value="' + esc(today()) + '"></label>' + actionsHtml({}),
      (fd) => {
        const status = fd.get('status');
        const alerts = L.setEntryStatus(data, id, status, fd.get('date') || today());
        commit('Changed an entry status');
        if (alerts.length) acceptedBookDialog(e.manuscriptId);
      },
      (form) => {
        const sel = $('[name=status]', form);
        sel.value = preset || e.status;
        const sync = () => {
          $('#dateField', form).hidden = sel.value === 'planned' || sel.value === 'finalist';
          $('#dateLabel', form).textContent = sel.value === 'pending' ? 'Date you sent it' : 'Date they replied';
        };
        sel.addEventListener('change', sync);
        sync();
      }
    );
  }

  const signOff = () => L.normalizeKit(data.settings.kit).name || '[Your name]';
  function queryText(subId) {
    const s = data.submissions.find((x) => x.id === subId);
    if (!s) return '';
    const titles = titlesOf(L.activePoemIds(s));
    return 'Subject: Status query: ' + titles + '\n\nHello,\n\nI sent ' + titles + (s.sentDate ? ' on ' + fmtDate(s.sentDate) : '') +
      ' and wanted to check whether ' + (L.activePoemIds(s).length > 1 ? 'they are' : 'it is') + ' still under consideration. Thank you for your time and for reading my work.\n\nBest,\n' + signOff();
  }
  function withdrawEntryText(entryId) {
    const e = L.entryById(data, entryId);
    const m = e && L.manuscriptById(data, e.manuscriptId);
    if (!e || !m) return '';
    return 'Subject: Withdrawal: ' + q(m.title) + '\n\nHello,\n\nI am writing to withdraw my manuscript ' + q(m.title) + ' from consideration, as it has been accepted elsewhere. ' +
      'Thank you very much for reading it.\n\nBest,\n' + signOff();
  }

  // ---------------------------------------------------------------- insights
  function barRows(items) {
    return '<div class="bars">' + items.map((i) =>
      '<div class="barrow" title="' + esc(i.title || '') + '"><span class="barlabel">' + esc(i.label) + (i.sub ? ' <span class="sub">' + esc(i.sub) + '</span>' : '') + '</span>' +
      '<span class="bartrack"><span class="barfill" style="width:' + (i.max ? Math.max((i.value / i.max) * 100, i.value > 0 ? 1.5 : 0) : 0).toFixed(1) + '%"></span></span>' +
      '<span class="barval">' + esc(i.text) + '</span></div>').join('') + '</div>';
  }
  function viewInsights() {
    const st = L.stats(data);
    const js = L.journalStats(data);
    const buckets = L.responseBuckets(data);
    const sp = L.spend(data);
    const decided = st.accepted + st.rejected;
    let html = pageHead('How it is going', 'Insights');
    if (!decided && !js.length) {
      return html + '<div class="empty">Charts fill in as you log submissions and record replies.</div>';
    }
    html += '<div class="stats" style="margin-bottom:18px">' + [
      [decided ? st.accepted + ' of ' + decided : '–', 'Accepted, of those answered'],
      [st.acceptRate === null ? '–' : Math.round(st.acceptRate * 100) + '%', 'Acceptance rate'],
      [st.medianDays === null ? '–' : Math.round(st.medianDays) + 'd', 'Median reply'],
      [money(sp.total) || '$0', 'Fees paid in total'],
    ].map((x) => '<div class="stat"><b>' + esc(x[0]) + '</b><span>' + x[1] + '</span></div>').join('') + '</div>';

    const timed = js.filter((r) => r.medianDays !== null).sort((a, b) => a.medianDays - b.medianDays);
    html += '<section class="card"><h3>How long each journal takes to answer</h3><p class="hint">Median days from sending to a reply (accepted or rejected). With only a few replies, treat it as a rough guide.</p>' +
      (timed.length
        ? barRows(timed.map((r) => ({ label: r.name, sub: r.waits + ' repl' + (r.waits === 1 ? 'y' : 'ies'), value: r.medianDays, max: timed[timed.length - 1].medianDays || 1, text: Math.round(r.medianDays) + ' days', title: r.name + ': median ' + Math.round(r.medianDays) + ' days over ' + r.waits + ' replies' })))
        : '<p class="hint">No replies with both a sent date and a reply date yet.</p>') + '</section>';

    const answered = js.filter((r) => r.decided > 0).sort((a, b) => b.acceptRate - a.acceptRate || b.decided - a.decided);
    html += '<section class="card"><h3>Acceptance by journal</h3><p class="hint">Accepted out of the submissions that got a yes or a no. Withdrawn and still-waiting ones are left out.</p>' +
      (answered.length
        ? barRows(answered.map((r) => ({ label: r.name, value: r.acceptRate * 100, max: 100, text: r.accepted + ' of ' + r.decided, title: r.name + ': ' + r.accepted + ' accepted out of ' + r.decided + ' answered' })))
        : '<p class="hint">Nothing answered yet.</p>') + '</section>';

    const most = Math.max.apply(null, buckets.map((b) => b.count));
    html += '<section class="card"><h3>How long replies take overall</h3><p class="hint">Number of answered submissions in each range.</p>' +
      (most ? barRows(buckets.map((b) => ({ label: b.label, value: b.count, max: most, text: String(b.count), title: b.label + ': ' + b.count }))) : '<p class="hint">No replies with dates yet.</p>') + '</section>';

    if (st.rejected) {
      const k = st.replyKinds, noted = k.form + k.personal + k.invited;
      const top = Math.max(k.form, k.personal, k.invited, 1);
      const again = L.encouragers(data, today());
      html += '<section class="card"><h3>What the rejections said</h3><p class="hint">' + (noted ? 'A personal note or an invitation to send again means the poems were in the running.' + (k.unknown ? ' ' + plural(k.unknown, 'rejection') + ' with no kind noted ' + (k.unknown === 1 ? 'is' : 'are') + ' left out.' : '') : 'When you mark something rejected, say whether it was a form letter, a personal note, or an invitation to send more. It adds up here.') + '</p>' +
        (noted ? barRows(L.REPLY_KINDS.map(([key, label]) => ({ label, value: k[key], max: top, text: String(k[key]), title: label + ': ' + k[key] }))) : '') +
        (again.length ? '<h4 style="margin:16px 0 4px">Worth sending to again</h4><table class="mini"><tbody>' + again.map((x) => '<tr><td><b>' + esc(x.journal.name) + '</b></td><td>' + esc(L.warmText(x).replace(/^./, (c) => c.toUpperCase())) + '</td><td>' +
          (x.waiting ? 'Something is waiting there' : x.unknown ? 'Dates not known' : x.open ? 'Open' + (x.closes ? ' until ' + fmtDate(x.closes) : ' all year') : x.opens ? 'Opens ' + fmtDate(x.opens) : '') + '</td></tr>').join('') + '</tbody></table>' : '') + '</section>';
    }

    if (data.entries.length) {
      const n = (k) => data.entries.filter((e) => e.status === k).length;
      html += '<section class="card"><h3>Manuscript entries</h3><p>' + data.entries.length + ' logged: ' + n('planned') + ' not sent yet, ' + (n('pending') + n('finalist')) + ' waiting, ' + n('accepted') + ' accepted, ' + n('rejected') + ' rejected, ' + n('withdrawn') + ' withdrawn.</p>' +
        '<p class="sub">Fees paid: ' + (money(sp.submissions) || '$0') + ' on journal submissions and ' + (money(sp.entries) || '$0') + ' on manuscript entries.</p></section>';
    }
    return html;
  }

  // ---------------------------------------------------------------- events
  const actions = {
    'bulk-poems': () => bulkPoemsDialog(),
    'add-poem': () => poemDialog(),
    'edit-poem': (d) => poemDialog(d.id),
    'open-note': (d) => { const p = L.poemById(data, d.id); if (p) openNote(p); },
    'obsidian': async () => { await loadVault(); if (vaultNow.vault && !vaultNow.error) notesDialog(); else vaultDialog(); },
    'vault-seen': () => { L.markNotesSeen(data, vaultNote.fresh.concat(vaultNote.lost).map((n) => n.path)); vaultNote = null; commit('Put off new notes'); },
    'obsidian-vault': async () => { await loadVault(); vaultDialog(); },
    'obsidian-off': async () => {
      try { vaultNow = await putJSON('/api/obsidian', { vault: '' }); render(); toast('Disconnected on this PC. Your links and line counts stay.'); } catch (e) { toast(e.message); }
    },
    'group-new': () => groupEditDialog(''),
    'group-edit': (d) => groupEditDialog(d.id),
    'group-open': (d) => groupDialog(d.id),
    'group-send': (d) => { $('#dlg').close(); subDialog(null, { poemIds: groupIds(d.id) }); },
    'group-plan': (d) => {
      if ($('#dlg').open) $('#dlg').close();
      ui.planPoems = groupIds(d.id);
      ui.planGroup = d.id;
      tab = 'plan';
      render();
    },
    'plan-allpoems': () => { ui.planPoems = null; ui.planGroup = ''; render(); },
    'add-journal': () => journalDialog(),
    'edit-journal': (d) => journalDialog(d.id),
    'new-sub': (d) => subDialog(null, { poemId: d.poem, journalId: d.journal }),
    'edit-sub': (d) => subDialog(d.id),
    'status-sub': (d) => statusDialog(d.id, d.status),
    'withdraw-help': (d) => withdrawDialog(d.id),
    'withdraw-done': (d) => {
      const w = L.withdrawals(data, dir).find((x) => x.sub.id === d.id);
      if (!w) return;
      L.markWithdrawn(data, d.id, w.poems.map((x) => x.id), today());
      commit('Marked withdrawn');
      toast('Marked withdrawn');
    },
    'batch': () => batchDialog(),
    'kit-save': () => {
      if (!ui.kitDraft) { toast('Nothing new to save.'); return; }
      L.saveKit(data, ui.kitDraft);
      ui.kitDraft = null;
      commit('Changed the submission kit');
      toast('Kit saved');
    },
    'kit-letter-reset': () => { if (!confirm('Replace your letter with the one Pen Pal comes with?')) return; ui.kitDraft = Object.assign({}, ui.kitDraft, { letter: '' }); render(); },
    'kit-insert': (d) => {
      const el = $('[data-kit=letter]');
      el.setRangeText(d.field, el.selectionStart, el.selectionEnd, 'end');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.focus();
    },
    'plan-focus': (d) => { const f = L.normalizePlanPrefs(data.settings.plan).focus; planPrefs({ focus: f.includes(d.key) ? f.filter((k) => k !== d.key) : f.concat(d.key) }); },
    'plan-poem': (d) => {
      const cur = ui.planPoems || data.poems.filter((p) => ['ready', 'out'].includes(L.poemState(data, p))).map((p) => p.id);
      ui.planGroup = '';
      ui.planPoems = cur.includes(d.id) ? cur.filter((x) => x !== d.id) : cur.concat(d.id);
      render();
    },
    'plan-skip': (d) => { ui.planSkip.push(d.key); render(); },
    'plan-unskip': () => { ui.planSkip = []; render(); },
    'plan-send': (d) => {
      const x = currentPlan().picks.find((y) => y.key === d.key);
      if (!x) return;
      const isNew = !x.journalId;
      const jid = planJournal(x);
      if (isNew) commit('Added ' + x.name);
      subDialog(null, { journalId: jid, poemIds: x.poemIds });
    },
    'plan-add': () => {
      const fresh = currentPlan().picks.filter((x) => !x.journalId);
      if (!fresh.length) { toast('They are all in your journals already.'); return; }
      fresh.forEach(planJournal);
      commit('Added ' + plural(fresh.length, 'journal'));
      toast(plural(fresh.length, 'journal') + ' added. Their dates now show on your Desk and Calendar.');
    },
    'plan-log': () => {
      const open = currentPlan().picks.filter((x) => !x.opens || x.opens <= today());
      if (!open.length) { toast('None of these are open yet.'); return; }
      batchDialog(open.map(planDraft));
    },
    'poem-history': (d) => poemHistoryDialog(d.id),
    'go-settings': () => { tab = 'settings'; render(); $('#view').focus(); },
    'update-check': () => checkForUpdates(true, false),
    'update-download': async () => {
      try { upd.dl = await putJSON('/api/update/download'); redrawUpdates(); pollDownload(); } catch (e) { upd.error = e.message; redrawUpdates(); }
    },
    'update-apply': async () => {
      upd.applying = true;
      redrawUpdates();
      try { await putJSON('/api/update/apply'); toast('Restarting on the new version…'); } catch (e) { upd.applying = false; upd.error = e.message; redrawUpdates(); }
    },
    'data-folder': () => dataFolderDialog(false),
    'data-folder-local': () => dataFolderDialog(true),
    'sync-restore': () => resolveSync({ action: 'restore-mine' }, 'This PC\'s version is back. The other one is in this PC\'s backups folder.'),
    'sync-keep': () => resolveSync({ action: 'keep-theirs' }),
    'conflict-keep': (d) => resolveSync({ action: 'keep-current', name: d.name }),
    'conflict-use': (d) => resolveSync({ action: 'use-copy', name: d.name }, 'Now using the copy. The other version is in this PC\'s backups folder.'),
    'toggle-notify': (d) => {
      const j = L.journalById(data, d.id);
      if (!j) return;
      j.notify = !j.notify;
      commit(j.notify ? 'Turned on reminders' : 'Turned off reminders');
      const w = L.currentWindow(j, today());
      const nd = data.settings.notifyDays;
      toast(j.notify ? (w.opens || w.closes ? 'You will get a notification ' + (nd === 0 ? 'on the day ' : nd + ' day' + (nd === 1 ? '' : 's') + ' before ') + j.name + ' opens and closes.' : 'Reminders on. Add reading dates for ' + j.name + ' so Pen Pal knows when.') : 'Reminders off for ' + j.name + '.');
      checkReminders();
      syncReminders();
    },
    'save-notify-days': () => {
      data.settings = L.normalizeSettings(Object.assign({}, data.settings, { notifyDays: $('#notifyDays').value }));
      commitQuiet();
      toast('Saved');
      checkReminders();
    },
    'test-notification': async () => {
      const a = desktopApi();
      if (!a || !a.test_notification) return;
      const err = await a.test_notification();
      toast(err ? 'Windows did not show it: ' + err : 'Sent. If nothing appeared, check that notifications are on for Pen Pal in Windows Settings, System, Notifications.');
    },
    'save-reminders': () => {
      data.settings = L.normalizeSettings(Object.assign({}, data.settings, { followUpDays: $('#followUpDays').value, deskDays: $('#deskDays').value }));
      commitQuiet();
      toast('Saved');
    },
    'edit-rights': (d) => rightsDialog(d.id),
    'copy-credit': (d) => { const p = L.poemById(data, d.id); if (p) copyText(p.rights.credit || L.suggestedCredit(data, p)); },
    'find-toggle': (d) => {
      if (d.key === 'free') ui.find.maxFee = ui.find.maxFee === 0 ? null : 0;
      else ui.find[d.key] = !ui.find[d.key];
      render();
    },
    'find-when': (d) => { ui.find.when = d.when; render(); },
    'find-focus': (d) => {
      const f = ui.find.focus;
      ui.find.focus = f.includes(d.key) ? f.filter((k) => k !== d.key) : f.concat(d.key);
      render();
    },
    'find-clear': () => { ui.find = L.normalizeFindOpts({ sort: ui.find.sort }); ui.findQuery = ''; ui.findPoem = ''; render(); },
    'find-save': () => {
      const name = prompt('Name this search', ui.findQuery || '');
      if (name === null) return;
      if (!L.saveFind(data, name, Object.assign({}, ui.find, { q: ui.findQuery }))) { toast('Give the search a name.'); return; }
      commit('Saved a search');
      toast('Saved. It is on the iPhone too once your data syncs.');
    },
    'find-load': (d) => {
      const f = data.settings.savedFinds.find((x) => x.id === d.id);
      if (!f) return;
      ui.find = L.normalizeFindOpts(f.opts);
      ui.findQuery = f.opts.q || '';
      ui.findMore = L.findFilterCount(f.opts) > 0 && (f.opts.focus.length > 0 || f.opts.maxReply !== null || !!f.opts.format || !!f.opts.payMin);
      render();
    },
    'find-unsave': (d) => {
      const f = data.settings.savedFinds.find((x) => x.id === d.id);
      if (!f || !confirm('Remove the saved search "' + f.name + '"?')) return;
      L.removeFind(data, d.id);
      commit('Removed a saved search');
    },
    'find-add-send': (d) => {
      const e = dir.journals.find((x) => x.id === d.id);
      if (!e) return;
      const j = L.dirToJournal(e, today(), dir.checked);
      data.journals.push(j);
      commit('Added ' + e.name);
      subDialog(null, { poemId: d.poem, journalId: j.id });
    },
    'dir-check': () => checkDir(true),
    'dir-take': (d) => {
      const e = dir.journals.find((x) => x.id === d.id);
      const mine = e && L.searchDirectory({ journals: [e] }, data, { when: 'any' }, today())[0];
      if (!mine || !mine.mine) return;
      L.applyDirChanges(data, mine.mine.id, e, today());
      commit('Took the directory\'s details for ' + e.name);
      checkReminders();
      syncReminders();
      toast('Updated your copy of ' + e.name);
    },
    'dir-keep': (d) => {
      const e = dir.journals.find((x) => x.id === d.id);
      const mine = e && L.searchDirectory({ journals: [e] }, data, { when: 'any' }, today())[0];
      if (!mine || !mine.mine) return;
      L.dismissDirChanges(data, mine.mine.id, e);
      commit('Kept your details for ' + e.name);
    },
    'quick-add': () => quickAddDialog(),
    'match-add-send': (d) => {
      const e = dir.journals.find((x) => x.id === d.id);
      if (!e) return;
      const j = L.dirToJournal(e, today(), dir.checked);
      data.journals.push(j);
      commit('Added ' + e.name);
      subDialog(null, { poemId: d.poem, journalId: j.id });
    },
    'match-more': (d) => { ui.matchAll = true; poemHistoryDialog(d.id); },
    'match-find': (d) => { $('#dlg').close(); ui.findPoem = d.id; ui.findMore = true; tab = 'find'; render(); $('#view').focus(); },
    'find-pick': (d) => { ui.findSel = d.id; render(); const el = document.querySelector('.detail'); if (el && window.innerWidth <= 900) el.scrollIntoView({ block: 'start' }); },
    'find-add': (d) => {
      const e = dir.journals.find((x) => x.id === d.id);
      if (!e) return;
      data.journals.push(L.dirToJournal(e, today(), dir.checked));
      commit('Added ' + e.name);
      toast(e.name + ' added to your journals');
    },
    'go-export': () => { tab = 'export'; render(); $('#view').focus(); },
    'copy-query': (d) => copyText(queryText(d.id)),
    'queried': (d) => { L.markQueried(data, d.id, today()); commit('Marked a follow-up sent'); toast('Noted. Pen Pal will remind you again in 60 days.'); },
    'snooze-warm': (d) => { L.snoozeEncouragement(data, d.id, today(), 60); commit('Put off sending again'); toast('OK. Pen Pal will bring it up again in 60 days.'); },
    'snooze-query': (d) => { L.snoozeQuery(data, d.id, today(), 30); commit('Snoozed a follow-up'); toast('Snoozed for 30 days'); },
    'budget-month': (d) => { ui.budgetMonth = d.month; render(); },
    'budget-save': () => {
      const amt = $('#budgetAmount').value, warn = $('#budgetWarn').value;
      if (amt !== '' && !(Number(amt) >= 0)) { toast('Enter the budget as a number of dollars.'); return; }
      L.setBudget(data, ui.budgetMonth, amt);
      data.settings = L.normalizeSettings(Object.assign({}, data.settings, { budgetWarnPct: warn, countPlanned: $('#countPlanned').checked }));
      commit('Changed the fee budget');
      toast(amt === '' ? 'Budget removed' : 'Budget saved');
    },
    'budget-clear': () => { L.setBudget(data, ui.budgetMonth, ''); commit('Removed the fee budget'); },
    'open-data-folder': async () => {
      const api = window.pywebview && window.pywebview.api;
      if (api && api.open_data_folder) { try { await api.open_data_folder(); } catch (e) { toast('Could not open the folder.'); } }
    },
    'import-journals': () => $('#importFile').click(),
    'add-manuscript': () => manuscriptDialog(),
    'edit-manuscript': (d) => manuscriptDialog(d.id),
    'add-entry': (d) => entryDialog(null, { manuscriptId: d.manuscript }),
    'edit-entry': (d) => entryDialog(d.id),
    'status-entry': (d) => entryStatusDialog(d.id, d.status),
    'withdraw-entry': (d) => { L.setEntryStatus(data, d.id, 'withdrawn', today()); commit('Marked an entry withdrawn'); toast('Marked withdrawn'); },
    'copy-withdraw-entry': (d) => copyText(withdrawEntryText(d.id)),
    'snooze-backup': () => { L.snoozeBackupReminder(data, today(), 90); commitQuiet(); toast('OK. The reminder is off for 90 days.'); },
    'save-folder': () => saveFolder($('#folderInput').value),
    'clear-folder': () => saveFolder(''),
    'dl-entries-csv': () => download('pen-pal-manuscript-entries-' + today() + '.csv', '\ufeff' + L.toEntriesCSV(data), 'text/csv;charset=utf-8'),
    'dl-csv': () => download('pen-pal-submissions-' + today() + '.csv', '﻿' + L.toCSV(data), 'text/csv;charset=utf-8'),
    'dl-ics': () => download('pen-pal-deadlines.ics', L.toICS(data, today()), 'text/calendar;charset=utf-8'),
    'dl-backup': async () => {
      const ok = await download('pen-pal-backup-' + today() + '.json', JSON.stringify(data, null, 2), 'application/json');
      if (!ok) return;
      L.markBackupDownloaded(data, today());
      commitQuiet();
    },
    'copy-pub': () => copyText(L.publishedList(data).text),
  };
  async function saveFolder(value) {
    const err = $('#folderErr');
    try {
      const r = await fetch('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Poetry-Tracker': '1' }, body: JSON.stringify({ backupFolder: value }) });
      const b = await r.json();
      if (!r.ok) { if (err) err.textContent = b.error || 'Could not save that folder.'; return; }
      await refreshServer();
      render();
      toast(value.trim() ? (server.lastCopyOk === false ? 'Saved, but the copy failed. See below.' : 'Second folder set') : 'Second copy switched off');
    } catch (e) {
      if (err) err.textContent = 'Could not reach Pen Pal in the background. Try closing and opening it again.';
    }
  }
  $('#undoBtn').addEventListener('click', () => stepHistory(false));
  $('#redoBtn').addEventListener('click', () => stepHistory(true));
  document.addEventListener('keydown', (e) => {
    if (!data || !(e.ctrlKey || e.metaKey) || $('#dlg').open) return;
    if (/^(input|textarea|select)$/i.test(e.target.tagName) || e.target.isContentEditable) return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); stepHistory(false); }
    else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); stepHistory(true); }
  });
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-tab]');
    if (t) { tab = t.dataset.tab; render(); $('#view').focus(); return; }
    const b = e.target.closest('[data-act]');
    if (b && actions[b.dataset.act]) actions[b.dataset.act](b.dataset);
  });
  document.addEventListener('change', (e) => {
    const findNum = { findWithin: 'within', findMaxFee: 'maxFee', findPayMin: 'payMin', findReply: 'maxReply' }[e.target.id];
    if (findNum) {
      const v = e.target.value === '' ? null : Number(e.target.value);
      ui.find = L.normalizeFindOpts(Object.assign({}, ui.find, { [findNum]: v }));
      render();
      return;
    }
    if (e.target.id === 'findSort') { ui.find.sort = e.target.value; render(); return; }
    if (e.target.id === 'findFormat') { ui.find.format = e.target.value; render(); return; }
    if (e.target.id === 'planMonth') { ui.planMonth = e.target.value; ui.planBudget = ''; render(); return; }
    if (e.target.id === 'planCount') { planPrefs({ count: e.target.value }); return; }
    if (e.target.id === 'planPacket') { ui.planGroup = ''; planPrefs({ perPacket: e.target.value }); return; }
    if (e.target.id === 'planFree') { planPrefs({ freeOnly: e.target.checked }); return; }
    if (e.target.id === 'planBudget') { ui.planBudget = e.target.value; render(); return; }
    if (e.target.id === 'findPoem') { ui.findPoem = e.target.value; render(); return; }
    if (e.target.id === 'subFilter') { ui.subFilter = e.target.value; render(); }
    else if (e.target.id === 'poemFilter') { ui.poemFilter = e.target.value; render(); }
    else if (e.target.name === 'theme') {
      data.settings = L.normalizeSettings(Object.assign({}, data.settings, { theme: e.target.value }));
      commitQuiet();
    } else if (e.target.name === 'titleBar') {
      putJSON('/api/settings', { titleBar: e.target.value }).then((b) => {
        info.titleBar = b.titleBar;
        toast(info.desktop ? 'Saved. You will see it the next time you open Pen Pal.' : 'Saved for the Pen Pal app.');
      }, (err) => toast('Could not save: ' + err.message));
    } else if (e.target.id === 'remindClosed') {
      putJSON('/api/settings', { remindClosed: e.target.checked }).then((b) => {
        info.remindClosed = b.remindClosed;
        syncReminders();
        toast(b.remindClosed ? 'Saved. Windows will check once a day.' : 'Saved. Reminders only while Pen Pal is open.');
      }, (err) => toast('Could not save: ' + err.message));
    } else if (e.target.id === 'checkUpdates') {
      data.settings = L.normalizeSettings(Object.assign({}, data.settings, { checkUpdates: e.target.checked }));
      commitQuiet();
    } else if (e.target.id === 'importSubsFile') {
      const f = e.target.files[0];
      e.target.value = '';
      if (f) f.text().then(subImportDialog, () => toast('Could not read that file.'));
    } else if (e.target.id === 'importFile') {
      const f = e.target.files[0];
      e.target.value = '';
      if (f) f.text().then(importDialog, () => toast('Could not read that file.'));
    } else if (e.target.id === 'restoreFile') {
      const f = e.target.files[0];
      if (!f) return;
      f.text().then((txt) => {
        let obj;
        try { obj = JSON.parse(txt); } catch (err) { toast('That file is not valid JSON.'); return; }
        if (!obj || !Array.isArray(obj.poems) || !Array.isArray(obj.journals) || !Array.isArray(obj.submissions)) { toast('That does not look like a Pen Pal or Poetry Tracker backup.'); return; }
        const d = L.normalize(obj);
        if (!confirm('Replace everything here with the backup? It has ' + d.poems.length + ' poems, ' + d.journals.length + ' journals and ' + d.submissions.length + ' submissions.')) return;
        data = L.restoreBackup(obj, data);
        ui.kitDraft = null;
        commit('Restored a backup');
        toast('Backup restored');
      });
    }
  });
  document.addEventListener('toggle', (e) => {
    if (e.target.classList && e.target.classList.contains('morefilters')) ui.findMore = e.target.open;
  }, true);
  document.addEventListener('input', (e) => {
    if (e.target.dataset && e.target.dataset.kit) {
      const key = e.target.dataset.kit;
      ui.kitDraft = Object.assign({}, ui.kitDraft, { [key]: e.target.value });
      const n = $('[data-wc="' + key + '"]');
      if (n) n.textContent = plural(L.wordCount(e.target.value), 'word');
      $('#kitState').textContent = 'Not saved yet';
      $('#kitPreview').textContent = kitSample(kitNow()).body;
      return;
    }
    if (e.target.id === 'findQuery') {
      ui.findQuery = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const el = $('#findQuery');
      el.focus();
      el.setSelectionRange(pos, pos);
    } else if (e.target.id === 'poemQuery') {
      ui.poemQuery = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const el = $('#poemQuery');
      el.focus();
      el.setSelectionRange(pos, pos);
    }
  });

  // ---------------------------------------------------------------- start
  async function boot() {
    try {
      const r = await fetch('/api/data');
      const body = await r.json();
      if (!r.ok) throw new Error(body.error || r.status);
      data = L.normalize(body);
      lastSnap = L.snapshot(data);
      await loadDir();
      try { const i = await fetch('/api/info'); if (i.ok) info = await i.json(); } catch (e) { /* optional */ }
      await loadVault();
      setStatus(savedLabel());
      render();
      setupTitleBar();
      startReminders();
      refreshServer();
      watchFile();
      setInterval(watchFile, 8000);
      window.addEventListener('focus', watchFile);
      document.addEventListener('visibilitychange', watchFile);
      watchVault(true);
      window.addEventListener('focus', () => watchVault());
      let day = today();
      setInterval(() => { // left open past midnight: move the dates on
        if (today() === day || editing()) return;
        day = today();
        render();
        checkReminders();
      }, 60000);
      if (data.settings.checkUpdates) checkForUpdates(false, true);
      setTimeout(() => checkDir(false), 4000); // at most once a day; the server keeps track
    } catch (e) {
      $('#view').innerHTML = '<div class="card alert"><h2>Could not load your data</h2><p>' + esc(e.message) +
        '</p><p>Nothing has been changed. If Pen Pal was closed in the background, start it again.</p></div>';
    }
  }
  boot();
})();
