import { escapeHtml } from './text.js';
import { SAMPLE } from './sample.js';
import { ingestFile, guessNames, formatBytes, kindOf, canonText, MAX_BYTES } from './ingest.js';
import { mountViewer } from './viewer.js';
import { checkSubmission, summarize } from './pipeline.js';
import { insightsHtml, simPill, aiPill, flagPill, serious, FLAG_LABELS } from './insights.js';
import { storageEstimate } from './db.js';
import * as store from './store.js';

const $ = id => document.getElementById(id);
const content = $('content');
const pct = x => `${Math.round(x * 100)}%`;

/* ---------------- icons ---------------- */
const ICONS = {
  home: '<path d="M4 11l8-7 8 7"/><path d="M6 9.5V20h12V9.5"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  download: '<path d="M12 4v11m0 0l-4-4m4 4l4-4M5 20h14"/>',
  upload: '<path d="M12 16V5m0 0L8 9m4-4l4 4M5 20h14"/>',
  more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  chevron: '<path d="M6 9l6 6 6-6"/>',
};
const icon = name => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ''}</svg>`;
function hydrateIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach(el => {
    if (el.dataset.iconDone) return;
    el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon));
    el.dataset.iconDone = '1';
  });
}

/* ---------------- settings ---------------- */
const local = {
  get(key, fallback) { try { const v = localStorage.getItem('veracite.' + key); return v ? JSON.parse(v) : fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem('veracite.' + key, JSON.stringify(value)); } catch { /* ignore */ } },
};
let settings = Object.assign({ gKey: '', gCx: '', depth: 14, reportBy: '' }, local.get('settings', {}));

/* ---------------- toast ---------------- */
let toastTimer;
function toast(msg, error = false) {
  const t = $('toast');
  t.textContent = msg;
  t.className = `toast show${error ? ' error' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast'; }, error ? 6000 : 3200);
}

/* ---------------- routing ---------------- */
let route = { name: 'overview' };
function parseHash() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  if (parts[0] === 'a' && parts[1]) return { name: 'assignment', id: parts[1], tab: parts[2] === 'insights' ? 'insights' : 'submissions' };
  if (parts[0] === 'r' && parts[1]) return { name: 'report', id: parts[1], mode: ['ai', 'flags'].includes(parts[2]) ? parts[2] : 'similarity' };
  if (parts[0] === 'settings') return { name: 'settings' };
  return { name: 'overview' };
}
const reportLink = (s, mode = 'similarity') => `#/r/${encodeURIComponent(s.id)}/${mode}`;
let lastPage = '#/';

async function onRoute() {
  const r = parseHash();
  document.body.classList.remove('nav-open');
  $('scrim').hidden = true;
  if (r.name === 'report') {
    await openReport(r.id, r.mode);
    return;
  }
  closeReport();
  lastPage = location.hash || '#/';
  route = r;
  renderSidebar();
  if (r.name === 'assignment') {
    if (!store.getAssignment(r.id)) { location.hash = '#/'; return; }
    renderAssignment();
  } else if (r.name === 'settings') renderSettings();
  else renderOverview();
  content.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

/* ---------------- sidebar ---------------- */
function renderSidebar() {
  const list = $('assignmentList');
  if (!store.data.assignments.length) {
    list.innerHTML = '<li class="side-empty">No assignments yet</li>';
  } else {
    list.innerHTML = store.data.assignments.map(a => `<li><a href="#/a/${encodeURIComponent(a.id)}"${route.name === 'assignment' && route.id === a.id ? ' aria-current="page"' : ''}>
      <span>${escapeHtml(a.name)}</span><span class="n">${store.subsOf(a.id).length}</span></a></li>`).join('');
  }
  document.querySelectorAll('[data-nav]').forEach(a => {
    if (a.dataset.nav === route.name) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}
$('menuBtn').addEventListener('click', () => { document.body.classList.add('nav-open'); $('scrim').hidden = false; });
$('sideClose').addEventListener('click', () => { document.body.classList.remove('nav-open'); $('scrim').hidden = true; });
$('scrim').addEventListener('click', () => { document.body.classList.remove('nav-open'); $('scrim').hidden = true; });
$('newAssignmentBtn').addEventListener('click', () => askName().then(name => {
  if (!name) return;
  const a = store.createAssignment(name);
  location.hash = `#/a/${encodeURIComponent(a.id)}`;
}));

function askName(current = '') {
  return new Promise(resolve => {
    const m = $('nameModal');
    $('nameInput').value = current;
    $('nameTitle').textContent = current ? 'Rename assignment' : 'New assignment';
    $('nameOk').textContent = current ? 'Save' : 'Create';
    m.showModal();
    $('nameInput').select();
    m.addEventListener('close', () => resolve(m.returnValue === 'ok' ? $('nameInput').value.trim() : null), { once: true });
  });
}

/* ---------------- home ---------------- */
function renderOverview() {
  const has = store.data.assignments.length > 0;
  const firstA = store.data.assignments[0];
  content.innerHTML = `
  <div class="home">
    <section class="hero">
      <div class="hero-copy">
        <h1>See where a paper came from.</h1>
        <p>Veracite checks student work for copied and reworded passages, signs of AI writing, tricks used to fool checkers and references that don’t exist. Reports show the Word or PDF file exactly as it was handed in, with every finding marked on the page.</p>
        <div class="hero-actions">
          ${has ? `<a class="btn primary" href="#/a/${encodeURIComponent(firstA.id)}">Open ${escapeHtml(firstA.name)}</a><button class="btn" type="button" id="homeNew">${icon('plus')}New assignment</button>`
            : `<button class="btn primary" type="button" id="homeNew">${icon('plus')}New assignment</button><button class="btn" type="button" id="homeSample">Try a sample paper</button>`}
        </div>
        <p class="hero-note">Runs in your browser. Files are never uploaded.</p>
      </div>
      <div class="hero-demo" aria-hidden="true">
        <div class="demo-bar"><span>Similarity <b class="pill s2">31%</b></span><span>AI writing <b class="pill ai">58%</b></span><span>Flags <b class="pill f2">3</b></span></div>
        <div class="demo-page">
          <p><mark style="--c:var(--m1)">Photosynthesis is a system of biological processes by which organisms convert light energy</mark> into chemical energy that later fuels their activities.</p>
          <p>When I first grew basil on my windowsill, I didn’t think about any of this.</p>
          <p><span class="demo-ai">Moreover, it plays a crucial role in maintaining the delicate balance of our planet’s ecosystems, providing energy, nutrients, and oxygen.</span></p>
          <p>Th<mark class="demo-fl">е</mark>s<mark class="demo-fl">е</mark> results show how much is still <mark style="--c:var(--m2)">unknown about light use in cities</mark>.</p>
        </div>
      </div>
    </section>

    <section class="feat">
      <h2>Four checks in every report</h2>
      <div class="feat-grid">
        <article>
          <div class="spec"><mark style="--c:var(--m1)">convert light energy into chemical energy</mark><span class="src-line"><span class="chip" style="--c:var(--m1)">1</span>Wikipedia: Photosynthesis</span></div>
          <h3>Similarity</h3>
          <p>Matches word-for-word and reworded passages against Wikipedia, academic papers from OpenAlex, the web (with a Google key) and the other submissions in your classes. Each source gets its own colour.</p>
        </article>
        <article>
          <div class="spec"><span class="demo-ai">Moreover, it serves as the foundation of virtually every food chain.</span></div>
          <h3>AI writing</h3>
          <p>Reads sentence rhythm, stock phrasing and formulaic transitions, and can run a small language model in the browser for a deeper scan. Shades the paragraphs that read most like AI and explains why.</p>
        </article>
        <article>
          <div class="spec">Th<mark class="demo-fl">е</mark>s<mark class="demo-fl">е</mark> r<mark class="demo-fl">е</mark>sults <span class="chip-t">Cyrillic “е”</span></div>
          <h3>Integrity flags</h3>
          <p>Catches look-alike letters from other alphabets, invisible characters, hidden white or tiny text in Word files, image-only PDF pages, paraphrasing-tool phrases and leftovers from AI chats.</p>
        </article>
        <article>
          <div class="spec">Miller, J. (2021). Journal of Urban Botany… <span class="st bad">DOI doesn’t exist</span></div>
          <h3>References</h3>
          <p>Looks up every reference in CrossRef and flags invented DOIs, works that can’t be found and details that don’t match. Also spots in-text citations missing from the list.</p>
        </article>
      </div>
    </section>

    <section class="more">
      <div><h3>The original file, not extracted text</h3><p>Word and PDF submissions keep their pages, tables and headings. Highlights are drawn on the real layout.</p></div>
      <div><h3>Whole classes at once</h3><p>Drop in a folder of files. Student names come from file names, and each paper is compared with its classmates.</p></div>
      <div><h3>Insights per assignment</h3><p>Score trends, a scores-by-student chart and the papers that need a closer look.</p></div>
      <div><h3>Reports to share</h3><p>PDF reports with a summary cover, the original file, CSV scores for a class and JSON data.</p></div>
    </section>

    <section class="steps">
      <h2>How a check works</h2>
      <ol>
        <li><b>Add files</b><span>Word, PDF, OpenDocument, RTF, HTML or text, up to 250 MB each.</span></li>
        <li><b>Veracite searches and compares</b><span>Only short search phrases and reference details leave the browser.</span></li>
        <li><b>Read the reports</b><span>Open Similarity, AI writing or Flags from any row and judge for yourself.</span></li>
      </ol>
      <p class="steps-note">Scores point you to what deserves a look. They aren’t proof on their own, especially AI writing scores.</p>
    </section>
  </div>`;
  $('homeNew').onclick = () => $('newAssignmentBtn').click();
  if ($('homeSample')) $('homeSample').onclick = addSample;
}

/* ---------------- assignment page ---------------- */
let tableState = { q: '', sort: 'submitted', dir: -1 };
function renderAssignment() {
  const a = store.getAssignment(route.id);
  const subs = store.subsOf(a.id);
  content.innerHTML = `
    <div class="page-head">
      <div style="min-width:0">
        <h1 class="page-title"><input id="aName" value="${escapeHtml(a.name)}" aria-label="Assignment name" maxlength="120"></h1>
        <p class="page-sub">${subs.length} submission${subs.length === 1 ? '' : 's'} · created ${new Date(a.created).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</p>
      </div>
      <div class="page-actions">
        <div class="menu-wrap">
          <button class="btn" type="button" id="aMoreBtn" aria-haspopup="true" aria-expanded="false">More${icon('chevron')}</button>
          <div class="menu" id="aMenu" hidden role="menu">
            <button type="button" role="menuitem" data-a="csv">Download scores (CSV)</button>
            <button type="button" role="menuitem" data-a="recheck">Check all again</button>
            <button type="button" role="menuitem" data-a="rename">Rename</button>
            <hr>
            <button type="button" role="menuitem" data-a="delete" class="danger">Delete assignment</button>
          </div>
        </div>
        <button class="btn primary" type="button" id="addSubsBtn">${icon('upload')}Add submissions</button>
      </div>
    </div>
    <div class="card">
      <nav class="tabs" aria-label="Assignment views">
        <a href="#/a/${encodeURIComponent(a.id)}"${route.tab === 'submissions' ? ' aria-current="page"' : ''}>Submissions</a>
        <a href="#/a/${encodeURIComponent(a.id)}/insights"${route.tab === 'insights' ? ' aria-current="page"' : ''}>Insights</a>
      </nav>
      <div id="aBody"></div>
    </div>`;
  const nameEl = $('aName');
  nameEl.addEventListener('change', () => {
    a.name = nameEl.value.trim() || 'Untitled assignment';
    nameEl.value = a.name;
    store.saveLists();
    renderSidebar();
  });
  nameEl.addEventListener('keydown', e => { if (e.key === 'Enter') nameEl.blur(); });
  $('addSubsBtn').onclick = () => openUpload(a);
  menuToggle($('aMoreBtn'), $('aMenu'));
  $('aMenu').addEventListener('click', async e => {
    const act = e.target.closest('[data-a]')?.dataset.a;
    if (!act) return;
    $('aMenu').hidden = true;
    if (act === 'csv') downloadCsv(a);
    if (act === 'recheck') {
      const list = store.subsOf(a.id).filter(s => !['queued', 'reading', 'checking'].includes(s.status));
      list.forEach(s => enqueue(s.id));
      toast(`Checking ${list.length} submission${list.length === 1 ? '' : 's'} again`);
    }
    if (act === 'rename') {
      const n = await askName(a.name);
      if (n) { a.name = n; store.saveLists(); renderSidebar(); renderAssignment(); }
    }
    if (act === 'delete') {
      if (!confirm(`Delete “${a.name}” and its ${store.subsOf(a.id).length} submissions? This can’t be undone.`)) return;
      await store.deleteAssignment(a.id);
      location.hash = '#/';
    }
  });

  const body = $('aBody');
  if (route.tab === 'insights') {
    body.innerHTML = `<div style="padding:22px;background:var(--bg)">${insightsHtml(subs, { scope: 'one', link: reportLink })}</div>`;
    return;
  }
  if (!subs.length) {
    body.innerHTML = `<div class="empty-state"><h2>No submissions yet</h2><p>Add the students’ files. Word and PDF files are shown in their original layout in each report, with matches highlighted on the page.</p>
      <div class="actions"><button class="btn primary" type="button" id="emptyAdd">${icon('upload')}Add submissions</button></div></div>`;
    $('emptyAdd').onclick = () => openUpload(a);
    return;
  }
  body.innerHTML = `
    <div class="card-tools">
      <label class="search">${icon('search')}<span class="sr">Search submissions</span><input type="search" id="subSearch" placeholder="Search students or titles" value="${escapeHtml(tableState.q)}"></label>
      <span class="muted" id="subCount"></span>
    </div>
    <div class="table-wrap"><table class="subs">
      <thead><tr>
        ${th('student', 'Student')}${th('submitted', 'Submitted', 'hide-sm')}${th('sim', 'Similarity', 'c')}${th('ai', 'AI writing', 'c')}${th('flags', 'Flags', 'c')}<th><span class="sr">Actions</span></th>
      </tr></thead>
      <tbody id="subRows"></tbody>
    </table></div>`;
  $('subSearch').addEventListener('input', e => { tableState.q = e.target.value; fillRows(); });
  body.querySelectorAll('th button').forEach(b => b.addEventListener('click', () => {
    const k = b.dataset.sort;
    tableState.dir = tableState.sort === k ? -tableState.dir : (k === 'student' ? 1 : -1);
    tableState.sort = k;
    renderAssignment();
  }));
  fillRows();
}
function th(key, label, cls = '') {
  const on = tableState.sort === key;
  return `<th class="${cls}"><button type="button" data-sort="${key}"${on ? ` aria-sort="${tableState.dir > 0 ? 'ascending' : 'descending'}"` : ''}>${label}</button></th>`;
}
function fillRows() {
  const q = tableState.q.trim().toLowerCase();
  const val = {
    student: s => (s.student || s.title || '').toLowerCase(), submitted: s => s.submitted,
    sim: s => s.summary?.sim ?? -1, ai: s => s.summary?.ai ?? -1, flags: s => (s.summary ? serious(s).length : -1),
  }[tableState.sort];
  const rows = store.subsOf(route.id)
    .filter(s => !q || `${s.student} ${s.title} ${s.fileName}`.toLowerCase().includes(q))
    .sort((a, b) => (val(a) > val(b) ? 1 : val(a) < val(b) ? -1 : 0) * tableState.dir);
  $('subRows').innerHTML = rows.length ? rows.map(s => rowHtml(s)).join('') : '<tr class="empty-row"><td colspan="6">No submissions match your search.</td></tr>';
  $('subCount').textContent = `${rows.length} of ${store.subsOf(route.id).length}`;
  bindTable();
}

function rowHtml(s, assignmentName) {
  const d = new Date(s.submitted);
  const when = `<td class="when hide-sm">${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}<small>${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</small></td>`;
  const who = `<td class="who"><b>${escapeHtml(s.student || 'Unknown student')}</b>${s.summary ? `<a href="${reportLink(s)}">${escapeHtml(s.title || s.fileName)}</a>` : `<span style="color:var(--ink-3)">${escapeHtml(s.title || s.fileName)}</span>`}</td>`;
  const asg = assignmentName !== undefined ? `<td class="hide-sm num">${escapeHtml(assignmentName)}</td>` : '';
  let cells;
  if (s.status === 'done' && s.summary) {
    cells = `<td class="c">${simPill(s.summary.sim, reportLink(s, 'similarity'))}</td><td class="c">${aiPill(s.summary.ai, reportLink(s, 'ai'))}</td><td class="c">${flagPill(s.summary.flags, reportLink(s, 'flags'))}</td>`;
  } else {
    cells = `<td colspan="3" class="c">${statusHtml(s)}</td>`;
  }
  return `<tr data-sid="${s.id}">${who}${asg}${when}${cells}<td class="c" style="width:44px"><button class="icon-btn row-more" type="button" aria-label="More actions for ${escapeHtml(s.student || s.title)}" data-sid="${s.id}">${icon('more')}</button></td></tr>`;
}
function statusHtml(s) {
  if (s.status === 'error') return `<span class="status err">Couldn’t check: ${escapeHtml(s.error || 'unknown error')}</span>`;
  if (s.status === 'stopped') return `<span class="status">Not finished. <button class="link" data-recheck="${s.id}">Check now</button></span>`;
  if (s.status === 'queued') return '<span class="status"><span class="ring"></span>Waiting</span>';
  const p = s.progress || 0;
  return `<span class="status"><span class="ring"></span>${escapeHtml(s.progressText || 'Reading')}<span class="mini-bar"><span style="width:${Math.round(p * 100)}%"></span></span></span>`;
}
function bindTable() {
  content.querySelectorAll('.row-more').forEach(b => b.onclick = e => { e.stopPropagation(); openRowMenu(b, store.getSub(b.dataset.sid)); });
  content.querySelectorAll('[data-recheck]').forEach(b => b.onclick = () => enqueue(b.dataset.recheck));
}
function refreshRow(s) {
  const tr = content.querySelector(`tr[data-sid="${s.id}"]`);
  if (!tr) return;
  const names = route.name === 'overview' ? new Map(store.data.assignments.map(a => [a.id, a.name])) : null;
  tr.outerHTML = rowHtml(s, names ? names.get(s.aid) : undefined);
  bindTable();
}

/* ---------------- row menu ---------------- */
function openRowMenu(btn, s) {
  const m = $('rowMenu');
  const ok = s.status === 'done' && s.summary;
  m.innerHTML = `
    ${ok ? `<a href="${reportLink(s, 'similarity')}" role="menuitem">Similarity report</a><a href="${reportLink(s, 'ai')}" role="menuitem">AI writing report</a><a href="${reportLink(s, 'flags')}" role="menuitem">Flags and references</a><hr>` : ''}
    <button type="button" role="menuitem" data-r="original">Download original file</button>
    ${ok ? '<button type="button" role="menuitem" data-r="pdf">Download PDF report</button>' : ''}
    <button type="button" role="menuitem" data-r="recheck">Check again</button>
    <button type="button" role="menuitem" data-r="edit">Edit student name</button>
    <hr><button type="button" role="menuitem" data-r="delete" class="danger">Delete submission</button>`;
  m.hidden = false;
  const r = btn.getBoundingClientRect();
  const mh = m.offsetHeight, mw = m.offsetWidth;
  m.style.left = `${Math.max(8, r.right - mw)}px`;
  m.style.top = `${r.bottom + 6 + mh > innerHeight ? Math.max(8, r.top - mh - 6) : r.bottom + 6}px`;
  m.onclick = async e => {
    const act = e.target.closest('[data-r]')?.dataset.r;
    if (!e.target.closest('a, button')) return;
    m.hidden = true;
    if (act === 'original') downloadOriginal(s);
    if (act === 'pdf') location.hash = reportLink(s) + '?print';
    if (act === 'recheck') enqueue(s.id);
    if (act === 'edit') {
      const n = prompt('Student name', s.student || '');
      if (n !== null) { s.student = n.trim(); store.saveLists(); refreshRow(s); }
    }
    if (act === 'delete') {
      if (!confirm(`Delete ${s.student || s.title}’s submission and its report? This can’t be undone.`)) return;
      await store.deleteSubmission(s.id);
      renderSidebar();
      if (route.name === 'assignment') renderAssignment();
    }
  };
  m.querySelector('a, button')?.focus();
}
document.addEventListener('click', e => {
  if (!e.target.closest('#rowMenu')) $('rowMenu').hidden = true;
  document.querySelectorAll('.menu-wrap .menu').forEach(menu => {
    if (!menu.parentElement.contains(e.target)) { menu.hidden = true; menu.previousElementSibling?.setAttribute('aria-expanded', 'false'); }
  });
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  $('rowMenu').hidden = true;
  document.querySelectorAll('.menu-wrap .menu').forEach(m => { m.hidden = true; });
  if (!$('report').hidden && !document.querySelector('dialog[open]')) closeToList();
});
window.addEventListener('scroll', () => { $('rowMenu').hidden = true; }, true);
function menuToggle(btn, menu) {
  btn.addEventListener('click', e => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
    btn.setAttribute('aria-expanded', String(!menu.hidden));
  });
}

/* ---------------- upload ---------------- */
let upTarget = null, upFiles = [], upMode = 'files';
const OPT_DEFS = [
  ['Similarity', 'wiki', 'Wikipedia', 'Encyclopedia articles'],
  ['Similarity', 'academic', 'Academic papers', 'OpenAlex abstracts'],
  ['Similarity', 'web', 'The web', 'Needs a Google key in Settings'],
  ['Similarity', 'peers', 'Other submissions', 'Classmates and earlier work'],
  ['AI writing', 'aiStyle', 'Writing-style signals', 'Fast, runs on every check'],
  ['AI writing', 'aiDeep', 'Language-model scan', 'More accurate; downloads 85 MB once'],
  ['Integrity', 'flags', 'Integrity flags', 'Hidden text, look-alike letters and more'],
  ['Integrity', 'refs', 'Verify references', 'Looks each one up in CrossRef'],
  ['Exclusions', 'exQuotes', 'Leave out quotations', 'Quoted text isn’t counted'],
  ['Exclusions', 'exBib', 'Leave out the reference list', ''],
];
function openUpload(a) {
  upTarget = a;
  upFiles = [];
  $('upList').innerHTML = '';
  $('pasteText').value = $('pasteStudent').value = $('pasteTitle').value = '';
  setUpMode('files');
  const c = a.check;
  const hasKey = !!(settings.gKey && settings.gCx);
  let html = '', group = '';
  for (const [g, key, label, hint] of OPT_DEFS) {
    if (g !== group) { html += `<div class="opts-head">${g}</div>`; group = g; }
    const off = key === 'web' && !hasKey;
    html += `<label class="opt${off ? ' off' : ''}"><input type="checkbox" data-opt="${key}"${c[key] && !off ? ' checked' : ''}${off ? ' disabled' : ''}><span><b>${label}</b>${hint ? `<em>${hint}</em>` : ''}</span></label>`;
  }
  $('optsGrid').innerHTML = html;
  updateUpSummary();
  $('uploadModal').showModal();
}
function setUpMode(m) {
  upMode = m;
  document.querySelectorAll('[data-up]').forEach(b => b.classList.toggle('on', b.dataset.up === m));
  $('upFiles').hidden = m !== 'files';
  $('upPaste').hidden = m !== 'paste';
  updateUpSummary();
}
document.querySelectorAll('[data-up]').forEach(b => b.addEventListener('click', () => setUpMode(b.dataset.up)));
function addFiles(list) {
  for (const f of list) {
    const ext = (f.name.split('.').pop() || '').toLowerCase();
    let error = '';
    if (f.size > MAX_BYTES) error = `Too large (${formatBytes(f.size)}). The limit is ${formatBytes(MAX_BYTES)}.`;
    else if (ext === 'doc') error = 'Old .doc files can’t be read. Save as .docx or PDF.';
    else if (ext === 'pages') error = 'Export Pages files as .docx or PDF first.';
    else if (!['docx', 'pdf', 'odt', 'rtf', 'html', 'htm', 'txt', 'md'].includes(ext)) error = 'This file type isn’t supported.';
    const g = guessNames(f.name);
    upFiles.push({ file: f, student: g.student, title: g.title, error });
  }
  renderUpList();
}
function renderUpList() {
  $('upList').innerHTML = upFiles.map((u, i) => `<li class="up-item">
    <label class="field">Student<input type="text" data-i="${i}" data-k="student" value="${escapeHtml(u.student)}" placeholder="Student name"></label>
    <label class="field">Title<input type="text" data-i="${i}" data-k="title" value="${escapeHtml(u.title)}"></label>
    <button class="icon-btn" type="button" data-rm="${i}" aria-label="Remove ${escapeHtml(u.file.name)}">${icon('close')}</button>
    <div class="meta${u.error ? ' err' : ''}"><span>${escapeHtml(u.file.name)}</span><span>${u.error ? escapeHtml(u.error) : formatBytes(u.file.size)}</span></div></li>`).join('');
  $('upList').querySelectorAll('input').forEach(inp => inp.addEventListener('input', () => { upFiles[inp.dataset.i][inp.dataset.k] = inp.value; }));
  $('upList').querySelectorAll('[data-rm]').forEach(b => b.addEventListener('click', () => { upFiles.splice(Number(b.dataset.rm), 1); renderUpList(); }));
  updateUpSummary();
}
function updateUpSummary() {
  let n = 0;
  if (upMode === 'files') n = upFiles.filter(u => !u.error).length;
  else n = $('pasteText').value.trim().split(/\s+/).length >= 20 ? 1 : 0;
  $('upSubmit').disabled = !n;
  $('upSubmit').textContent = n > 1 ? `Add and check ${n} files` : 'Add and check';
  $('upSummary').textContent = upMode === 'files'
    ? (upFiles.length ? `${upFiles.length} file${upFiles.length === 1 ? '' : 's'}, ${formatBytes(upFiles.reduce((s, u) => s + u.file.size, 0))}` : '')
    : (n ? '' : 'Paste at least 20 words');
}
$('pasteText').addEventListener('input', updateUpSummary);
$('upInput').addEventListener('change', e => { addFiles([...e.target.files]); e.target.value = ''; });
const dz = $('dropzone');
['dragenter', 'dragover'].forEach(t => dz.addEventListener(t, e => { e.preventDefault(); dz.classList.add('over'); }));
['dragleave', 'drop'].forEach(t => dz.addEventListener(t, e => { e.preventDefault(); dz.classList.remove('over'); }));
dz.addEventListener('drop', e => addFiles([...e.dataTransfer.files]));
$('upSubmit').addEventListener('click', async () => {
  const a = upTarget;
  const c = { ...a.check };
  $('optsGrid').querySelectorAll('[data-opt]').forEach(i => { if (!i.disabled) c[i.dataset.opt] = i.checked; });
  a.check = c;
  store.saveLists();
  const items = upMode === 'files'
    ? upFiles.filter(u => !u.error)
    : [{ text: canonText($('pasteText').value), student: $('pasteStudent').value.trim(), title: $('pasteTitle').value.trim() || 'Pasted text' }];
  $('uploadModal').close();
  for (const u of items) {
    const s = await store.addSubmission({
      aid: a.id, student: u.student, title: u.title, fileName: u.file ? u.file.name : 'Pasted text.txt', size: u.file ? u.file.size : u.text.length,
      kind: u.file ? kindOf(u.file.name) : 'text', text: u.text || '', blob: u.file || null,
    });
    if (u.file) { s.status = 'reading'; s.needsIngest = true; }
    enqueue(s.id);
  }
  renderSidebar();
  if (route.name === 'assignment' && route.id === a.id && route.tab === 'submissions') renderAssignment();
  else location.hash = `#/a/${encodeURIComponent(a.id)}`;
});
// Dropping files anywhere on an assignment page opens the upload window.
document.addEventListener('dragover', e => { if (route.name === 'assignment' && $('report').hidden) e.preventDefault(); });
document.addEventListener('drop', e => {
  if (route.name !== 'assignment' || !$('report').hidden || e.target.closest('#dropzone')) return;
  e.preventDefault();
  if (!$('uploadModal').open) openUpload(store.getAssignment(route.id));
  addFiles([...e.dataTransfer.files]);
});

/* ---------------- checking queue ---------------- */
const queue = [];
let running = null;
function enqueue(id) {
  const s = store.getSub(id);
  if (!s || queue.includes(id) || running === id) return;
  if (!s.needsIngest) s.status = 'queued';
  s.progress = 0;
  queue.push(id);
  store.saveLists();
  refreshRow(s);
  pump();
}
async function pump() {
  if (running) return;
  const id = queue.shift();
  if (!id) return;
  running = id;
  const s = store.getSub(id);
  try { if (s) await runOne(s); } finally { running = null; pump(); }
}
async function runOne(s) {
  const a = store.getAssignment(s.aid);
  const tick = (p, label) => {
    s.progress = p; s.progressText = label;
    const bar = content.querySelector(`tr[data-sid="${s.id}"] .mini-bar span`);
    const lab = content.querySelector(`tr[data-sid="${s.id}"] .status`);
    if (bar && lab) { bar.style.width = `${Math.round(p * 100)}%`; lab.childNodes[1].nodeValue = label; } else refreshRow(s);
  };
  try {
    let text, xflags;
    if (s.needsIngest) {
      s.status = 'reading';
      tick(0.02, 'Reading file');
      const blob = await store.getFile(s.id);
      const file = blob instanceof File ? blob : new File([blob], s.fileName);
      const res = await ingestFile(file, (p, label) => tick(0.02 + p * 0.08, label || 'Reading file'));
      text = res.text; xflags = res.flags;
      s.kind = res.kind;
      await Promise.all([store.saveText(s.id, text), store.saveExtractFlags(s.id, xflags)]);
      delete s.needsIngest;
    } else {
      [text, xflags] = await Promise.all([store.getText(s.id), store.getExtractFlags(s.id)]);
    }
    s.status = 'checking';
    const opts = { ...a.check };
    let peers = [];
    if (opts.peers) {
      const others = store.data.subs.filter(o => o.id !== s.id && o.status === 'done' && (opts.allAssignments || o.aid === s.aid)).slice(0, 150);
      peers = await Promise.all(others.map(async o => ({ id: o.id, student: o.student, title: o.title, sameAssignment: o.aid === s.aid, text: await store.getText(o.id) })));
    }
    const report = await checkSubmission({ text, extractFlags: xflags, peers, opts, settings, onProgress: (p, l) => tick(0.1 + p * 0.9, l) });
    await store.saveReport(s.id, report);
    s.summary = summarize(report);
    s.words = report.words;
    s.status = 'done';
    s.checked = Date.now();
    delete s.error;
  } catch (e) {
    console.error(e);
    s.status = 'error';
    s.error = e.message || String(e);
  }
  store.saveLists();
  refreshRow(s);
  if (report.sid === s.id && !$('report').hidden) openReport(s.id, report.mode, true);
}

/* ---------------- report viewer ---------------- */
const report = { sid: null, mode: 'similarity', data: null, sub: null, viewer: null, src: null, token: 0 };
const MCOL = ['--m1', '--m2', '--m3', '--m4', '--m5', '--m6', '--m7', '--m8'];
const srcColor = i => `var(${MCOL[i % MCOL.length]})`;

function closeReport() {
  if ($('report').hidden) return;
  $('report').hidden = true;
  document.body.style.overflow = '';
  report.viewer?.destroy();
  report.viewer = null;
  report.sid = null;
}
function closeToList() {
  location.hash = lastPage && !lastPage.startsWith('#/r/') ? lastPage : '#/';
}
$('reportBack').addEventListener('click', closeToList);

async function openReport(sid, mode, force = false) {
  const wantPrint = location.hash.endsWith('?print');
  const s = store.getSub(sid);
  if (!s) { location.hash = '#/'; return; }
  if (s.status !== 'done') { toast('This submission hasn’t been checked yet.'); location.hash = lastPage; return; }
  const box = $('report');
  const same = report.sid === sid && !force;
  report.mode = mode;
  report.sub = s;
  box.hidden = false;
  document.body.style.overflow = 'hidden';
  $('reportStudent').textContent = s.student || 'Unknown student';
  const a = store.getAssignment(s.aid);
  $('reportFile').textContent = `${s.title || s.fileName}${a ? ` · ${a.name}` : ''} · ${s.words.toLocaleString()} words`;
  $('tabSimV').textContent = pct(s.summary.sim);
  $('tabAiV').textContent = s.summary.ai === null ? '–' : pct(s.summary.ai);
  $('tabFlagsV').textContent = String(serious(s).length);
  document.querySelectorAll('.report-tabs [role=tab]').forEach(t => t.setAttribute('aria-selected', String(t.dataset.mode === mode)));
  if (!same) {
    const token = ++report.token;
    report.sid = sid;
    report.src = null;
    report.viewer?.destroy();
    report.viewer = null;
    $('viewerHost').innerHTML = '';
    $('docLoading').hidden = false;
    $('docLoading').textContent = 'Opening document…';
    $('sidePanel').innerHTML = '';
    const [data, blob, text] = await Promise.all([store.getReport(sid), store.getFile(sid), store.getText(sid)]);
    if (token !== report.token) return;
    report.data = data;
    try {
      report.viewer = await mountViewer($('viewerHost'), { kind: blob ? s.kind : 'text', blob, text });
    } catch (e) {
      console.error(e);
      toast('Couldn’t show the original layout, so the text is shown instead.', true);
      report.viewer = await mountViewer($('viewerHost'), { kind: 'text', text });
    }
    if (token !== report.token) return;
    $('docLoading').hidden = true;
    $('docPane').scrollTop = 0;
  }
  renderMode();
  if (wantPrint) {
    history.replaceState(null, '', location.hash.replace(/\?print$/, ''));
    printReport();
  }
}
document.querySelectorAll('.report-tabs [role=tab]').forEach(t => t.addEventListener('click', () => {
  location.hash = reportLink(report.sub, t.dataset.mode);
}));

function renderMode() {
  const d = report.data;
  if (!d || !report.viewer) return;
  const panel = $('sidePanel');
  if (report.mode === 'similarity') {
    report.viewer.setHighlights(simHighlights());
    panel.innerHTML = simPanel(d);
  } else if (report.mode === 'ai') {
    report.viewer.setHighlights(aiHighlights());
    panel.innerHTML = aiPanel(d);
  } else {
    report.viewer.setHighlights(flagHighlights());
    panel.innerHTML = flagsPanel(d);
  }
  panel.scrollTop = 0;
}

function simHighlights() {
  const d = report.data.similarity;
  const out = d.spans.map((sp, i) => ({
    s: sp.s, e: sp.e, id: `s${i}`,
    cls: `${sp.kind === 'paraphrase' ? 'para' : ''}${report.src !== null && sp.src !== report.src ? ' dim' : ''}`,
    style: `--c:${srcColor(sp.src)}`,
    title: `${sp.src + 1}. ${d.sources[sp.src]?.title || ''}${sp.kind === 'paraphrase' ? ' (reworded)' : ''}`,
  }));
  if (report.data.opts.exQuotes || report.data.opts.exBib) d.excluded.forEach((x, i) => out.push({ s: x.s, e: x.e, id: `x${i}`, cls: 'ex', title: 'Left out of the score' }));
  return out;
}
function simPanel(d) {
  const sim = d.similarity;
  const para = sim.spans.filter(s => s.kind === 'paraphrase').length;
  let h = `<div class="sp-score"><b>${pct(sim.score)}</b><span>similarity</span></div>
    <p class="sp-sub">${sim.spans.length ? `${sim.spans.length} matching passage${sim.spans.length === 1 ? '' : 's'} from ${sim.sources.length} source${sim.sources.length === 1 ? '' : 's'}${para ? `, ${para} reworded` : ''}.` : 'No matching text found in the sources searched.'}</p>`;
  if (sim.sources.length) {
    h += `<div class="sp-h"><span>Sources</span>${report.src !== null ? '<button class="link" data-allsrc>Show all</button>' : ''}</div><ul class="srcs">${sim.sources.map((src, i) => `<li><button class="src${report.src === i ? ' on' : ''}" type="button" data-src="${i}" style="--c:${srcColor(i)}">
      <span class="no">${i + 1}</span><span><span class="t">${escapeHtml(src.title)}</span><span class="k">${escapeHtml(src.kind || '')}</span></span><span class="p">${src.pct < 0.01 ? '<1%' : pct(src.pct)}</span></button></li>`).join('')}</ul>`;
  }
  h += '<div id="matchCard"></div>';
  h += `<p class="sp-note">Searched ${escapeHtml(d.searched.kinds.join(', ') || 'no sources')}.${(d.searched.notes || []).length ? ` ${escapeHtml(d.searched.notes.join(' '))}` : ''} Underlined text was reworded from a source. Struck-through text (quotations and the reference list) isn’t counted. A match isn’t proof of copying: check that quotes and sources are credited.</p>`;
  return h;
}
function showMatch(i) {
  const sp = report.data.similarity.spans[i];
  const src = report.data.similarity.sources[sp.src];
  const card = $('matchCard');
  if (!card || !src) return;
  const ex = sp.excerpt || {};
  card.innerHTML = `<div class="match-card" style="--c:${srcColor(sp.src)}">
    <h3>${sp.src + 1}. ${escapeHtml(src.title)}</h3>
    ${src.url ? `<a href="${escapeHtml(src.url)}" target="_blank" rel="noopener">${escapeHtml(src.url)}</a>` : `<div class="k">${escapeHtml(src.kind || '')}</div>`}
    ${ex.match ? `<blockquote>${ex.before ? '…' + escapeHtml(ex.before) + ' ' : ''}<b>${escapeHtml(ex.match)}</b>${ex.after ? ' ' + escapeHtml(ex.after) + '…' : ''}</blockquote>` : ''}
    <div class="k">${sp.words} words${sp.kind === 'paraphrase' ? ', reworded' : ', word for word'}</div></div>`;
  card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function aiHighlights() {
  const ai = report.data.ai;
  if (!ai || ai.tooShort) return [];
  const out = [];
  ai.paragraphs.forEach((p, i) => { if (p.score >= 0.4) out.push({ s: p.s, e: p.e, id: `p${i}`, cls: 'aip', style: `--a:${(0.12 + (p.score - 0.4) * 0.6).toFixed(2)}`, title: `AI-like paragraph (${pct(p.score)})` }); });
  (ai.hot || []).forEach((h, i) => out.push({ s: h.s, e: h.e, id: `h${i}`, cls: 'aih', title: 'Very predictable wording' }));
  return splitOverlaps(out);
}
function aiPanel(d) {
  const ai = d.ai;
  if (!ai) return '<p class="sp-sub">AI writing checks were turned off for this assignment.</p>';
  if (ai.tooShort) return `<div class="sp-score"><b>–</b><span>AI writing</span></div><p class="sp-sub">This submission is too short to score. At least 120 words are needed.</p>`;
  const flagged = ai.paragraphs.map((p, i) => ({ ...p, i })).filter(p => p.score >= 0.4).sort((a, b) => b.score - a.score);
  const text = report.viewer.text;
  let h = `<div class="sp-score"><b>${pct(ai.score)}</b><span>AI writing</span></div>
    <p class="sp-sub">${escapeHtml(ai.level.text)} of AI writing${ai.deep ? ', using the language-model scan' : ai.modelFailed ? '. The language model couldn’t load, so only style signals were used' : ', from style signals'}.</p>
    <p class="caveat">This score is an estimate, not proof. Clear, formal or non-native writing can score high. Use it to start a conversation, never as the only evidence.</p>`;
  if (flagged.length) {
    h += `<div class="sp-h"><span>Most AI-like paragraphs</span><span>${flagged.length}</span></div><ul class="passages">${flagged.slice(0, 12).map(p => `<li><button type="button" data-goto="p${p.i}"><span class="q">${escapeHtml(text.slice(p.s, Math.min(p.e, p.s + 160)))}</span><span class="pill ai${p.score >= 0.7 ? ' hi' : ''}" style="cursor:pointer">${pct(p.score)}</span></button></li>`).join('')}</ul>`;
  }
  h += `<div class="sp-h"><span>What raised the score</span></div><div>${ai.signals.map(sg => `<div class="sig"><div class="row"><span>${escapeHtml(sg.name)}</span><span class="lv${sg.value >= 0.6 ? ' hi' : ''}">${sg.value >= 0.6 ? 'Strong' : sg.value >= 0.35 ? 'Some' : 'Weak'}</span></div><div class="meter"><span style="width:${Math.round(sg.value * 100)}%"></span></div><p>${escapeHtml(sg.detail || '')}</p></div>`).join('')}</div>`;
  h += `<p class="sp-note">Shaded paragraphs read most like AI writing; darker shading means a higher score.${ai.deep ? ' Deeper marks show sentences the language model found very predictable.' : ''}</p>`;
  return h;
}

function flagHighlights() {
  const out = [];
  report.data.flags.forEach((f, fi) => (f.ranges || []).slice(0, 200).forEach((r, ri) => out.push({ s: r.s, e: r.e, id: `f${fi}_${ri}`, cls: 'fl', title: f.title })));
  (report.data.citations?.entries || []).forEach((e, i) => {
    if (['fake-doi', 'notfound', 'mismatch'].includes(e.status)) out.push({ s: e.s, e: e.e, id: `r${i}`, cls: 'fl', title: e.note });
  });
  return splitOverlaps(out);
}
function flagsPanel(d) {
  const flags = d.flags;
  const ser = flags.filter(f => f.severity !== 'info');
  const SEV = { high: 'Serious', medium: 'Check', info: 'Note' };
  let h = `<div class="sp-score"><b>${ser.length}</b><span>flag${ser.length === 1 ? '' : 's'} to review</span></div>
    <p class="sp-sub">${ser.length ? 'Tricks used to fool checkers and other things worth a look.' : 'Nothing suspicious found.'}${flags.length > ser.length ? ` ${flags.length - ser.length} note${flags.length - ser.length === 1 ? '' : 's'} below.` : ''}</p>`;
  if (flags.length) h += `<div>${flags.map((f, fi) => `<div class="flag-i ${f.severity}"><div class="row"><span>${escapeHtml(f.title)}</span><span class="sev">${SEV[f.severity]}</span></div><p>${escapeHtml(f.detail)}</p>${(f.ranges || []).length ? `<button class="link" data-goto="f${fi}_0">Show in document${f.ranges.length > 1 ? ` (${f.ranges.length})` : ''}</button>` : ''}</div>`).join('')}</div>`;
  const c = d.citations;
  if (c) {
    const ST = { verified: ['ok', 'Found'], partial: ['warn', 'Close match'], mismatch: ['bad', 'Details don’t match'], 'fake-doi': ['bad', 'DOI doesn’t exist'], notfound: ['bad', 'Not found'], unindexed: ['none', 'Check by hand'], web: ['none', 'Web page'], error: ['none', 'Not checked'] };
    h += `<div class="sp-h"><span>References</span><span>${c.entries.length ? `${c.entries.filter(e => e.status === 'verified').length} of ${c.entries.length} found` : ''}</span></div>`;
    h += c.entries.length ? `<ul class="refs">${c.entries.map((e, i) => {
      const [cls, label] = ST[e.status] || ['none', e.status];
      return `<li class="ref"><div class="rt">${escapeHtml(e.text)}</div><div class="rs"><span class="st ${cls}">${label}</span><span>${escapeHtml(e.note || '')}</span>${e.url ? `<a href="${escapeHtml(e.url)}" target="_blank" rel="noopener">Open</a>` : ''}${cls === 'bad' ? `<button class="link" data-goto="r${i}">Show</button>` : ''}</div></li>`;
    }).join('')}</ul>` : '<p class="empty-sm">No reference list found.</p>';
  }
  return h;
}

// Overlapping highlights can't nest cleanly, so cut them into non-overlapping pieces (later ones win).
function splitOverlaps(hs) {
  const pts = new Set();
  hs.forEach(h => { pts.add(h.s); pts.add(h.e); });
  const xs = [...pts].sort((a, b) => a - b);
  const out = [];
  for (let k = 0; k < xs.length - 1; k++) {
    const a = xs[k], b = xs[k + 1];
    let top = null;
    for (const h of hs) if (h.s <= a && h.e >= b) top = h;
    if (!top) continue;
    const prev = out[out.length - 1];
    if (prev && prev.src === top && prev.e === a) prev.e = b;
    else out.push({ ...top, s: a, e: b, src: top, id: top.id });
  }
  return out.map(({ src, ...h }) => h);
}

$('sidePanel').addEventListener('click', e => {
  const srcBtn = e.target.closest('[data-src]');
  if (srcBtn) {
    const i = Number(srcBtn.dataset.src);
    report.src = report.src === i ? null : i;
    const keepScroll = $('sidePanel').scrollTop;
    renderMode();
    $('sidePanel').scrollTop = keepScroll;
    if (report.src !== null) {
      const first = report.data.similarity.spans.findIndex(sp => sp.src === i);
      if (first >= 0) { report.viewer.scrollToHighlight(`s${first}`); showMatch(first); }
    }
    return;
  }
  if (e.target.closest('[data-allsrc]')) { report.src = null; renderMode(); return; }
  const go = e.target.closest('[data-goto]');
  if (go) report.viewer.scrollToHighlight(go.dataset.goto);
});
$('viewerHost').addEventListener('click', e => {
  const m = e.target.closest('mark[data-hid]');
  if (!m || report.mode !== 'similarity') return;
  const id = m.dataset.hid;
  if (id.startsWith('s')) showMatch(Number(id.slice(1)));
});

/* ---------------- downloads ---------------- */
function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
async function downloadOriginal(s) {
  const blob = await store.getFile(s.id);
  if (blob) saveBlob(blob, s.fileName);
  else saveBlob(new Blob([await store.getText(s.id)], { type: 'text/plain' }), (s.title || 'submission') + '.txt');
}
const safeName = s => (s || 'report').replace(/[\\/:*?"<>|]+/g, '').slice(0, 80);
menuToggle($('reportDownload'), $('reportMenu'));
$('reportMenu').addEventListener('click', e => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (!act) return;
  $('reportMenu').hidden = true;
  if (act === 'pdf') printReport();
  if (act === 'original') downloadOriginal(report.sub);
  if (act === 'json') saveBlob(new Blob([JSON.stringify({ submission: { ...report.sub, progress: undefined }, report: report.data }, null, 2)], { type: 'application/json' }), `${safeName(report.sub.student || report.sub.title)} – Veracite report.json`);
});

async function printReport() {
  const s = report.sub, d = report.data;
  if (!s || !d) return;
  const a = store.getAssignment(s.aid);
  const ser = d.flags.filter(f => f.severity !== 'info');
  $('printCover').innerHTML = `
    <div class="pc-head"><span>Veracite report</span><span style="font-weight:500">${new Date(d.date).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}</span></div>
    <h1 class="pc-title">${escapeHtml(s.student || 'Unknown student')}</h1>
    <p class="pc-meta">${escapeHtml(s.title || s.fileName)}${a ? ` · ${escapeHtml(a.name)}` : ''} · ${d.words.toLocaleString()} words · ${escapeHtml(s.fileName)}${settings.reportBy ? ` · checked by ${escapeHtml(settings.reportBy)}` : ''}</p>
    <div class="pc-scores">
      <div><b>${pct(d.similarity.score)}</b><span>Similarity</span></div>
      <div><b>${d.ai && !d.ai.tooShort ? pct(d.ai.score) : '–'}</b><span>AI writing${d.ai?.level ? ` (${escapeHtml(d.ai.level.text.toLowerCase())})` : ''}</span></div>
      <div><b>${ser.length}</b><span>Integrity flags</span></div>
    </div>
    ${d.similarity.sources.length ? `<div class="pc-h">Matching sources</div><ol class="pc-list">${d.similarity.sources.map((x, i) => `<li><span class="pc-sw" style="background:${srcColor(i)}"></span>${escapeHtml(x.title)} (${x.pct < 0.01 ? '<1%' : pct(x.pct)})${x.url ? ` – ${escapeHtml(x.url)}` : ''}</li>`).join('')}</ol>` : ''}
    ${ser.length ? `<div class="pc-h">Flags</div><ul class="pc-list">${ser.map(f => `<li><b>${escapeHtml(f.title)}.</b> ${escapeHtml(f.detail)}</li>`).join('')}</ul>` : ''}
    ${d.citations?.entries.length ? `<div class="pc-h">References</div><ul class="pc-list">${d.citations.entries.map(e => `<li>${escapeHtml(e.text.slice(0, 160))} – <i>${escapeHtml(e.note || e.status)}</i></li>`).join('')}</ul>` : ''}
    <p class="pc-note">The pages that follow show the submission with similarity matches highlighted in the colour of each source. AI writing scores are estimates, not proof. Generated by Veracite in the browser; the file was not uploaded anywhere.</p>`;
  if (report.mode !== 'similarity') { report.mode = 'similarity'; report.src = null; renderMode(); }
  toast('Preparing pages for the PDF…');
  await report.viewer.prepareForPrint();
  setTimeout(() => window.print(), 100);
}
window.addEventListener('afterprint', () => {
  if (report.sub && parseHash().mode !== report.mode) { report.mode = parseHash().mode; renderMode(); }
});

function downloadCsv(a) {
  const rows = [['Student', 'Title', 'File', 'Submitted', 'Words', 'Similarity %', 'AI writing %', 'Flags', 'Flag details', 'Top source']];
  for (const s of store.subsOf(a.id)) {
    rows.push([s.student, s.title, s.fileName, new Date(s.submitted).toISOString(), s.words || '',
      s.summary ? Math.round(s.summary.sim * 100) : '', s.summary?.ai !== null && s.summary ? Math.round(s.summary.ai * 100) : '',
      s.summary ? serious(s).length : '', s.summary ? serious(s).map(f => f.title).join('; ') : '', s.summary?.sources[0]?.title || '']);
  }
  const csv = rows.map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  saveBlob(new Blob(['﻿' + csv], { type: 'text/csv' }), `${safeName(a.name)} – scores.csv`);
}

/* ---------------- sample ---------------- */
async function addSample() {
  let a = store.data.assignments.find(x => x.name === 'Sample class');
  if (!a) a = store.createAssignment('Sample class');
  const s = await store.addSubmission({ aid: a.id, student: 'Sample student', title: SAMPLE.title, fileName: 'Sample paper.txt', size: SAMPLE.text.length, kind: 'text', text: canonText(SAMPLE.text), blob: null });
  renderSidebar();
  location.hash = `#/a/${encodeURIComponent(a.id)}`;
  enqueue(s.id);
}

/* ---------------- settings ---------------- */
async function renderSettings() {
  const est = await storageEstimate();
  content.innerHTML = `
    <div class="page-head"><div><h1 class="page-title">Settings</h1><p class="page-sub">Saved in this browser only.</p></div></div>
    <form class="settings" id="settingsForm">
      <div class="card">
        <h2>Your name on reports</h2>
        <p>Shown on PDF reports as the person who ran the check.</p>
        <label class="field">Name <input id="sReportBy" value="${escapeHtml(settings.reportBy)}" autocomplete="name"></label>
      </div>
      <div class="card">
        <h2>Web search</h2>
        <p>Wikipedia and academic papers are always searched. To search the whole web as well, add a Google Programmable Search key. Google gives 100 free searches a day.</p>
        <ol><li>Create a search engine at programmablesearchengine.google.com and turn on “Search the entire web”.</li><li>Copy its Search engine ID.</li><li>Create an API key for the Custom Search API in Google Cloud.</li></ol>
        <label class="field">API key <input id="sKey" value="${escapeHtml(settings.gKey)}" autocomplete="off" spellcheck="false"></label>
        <label class="field">Search engine ID <input id="sCx" value="${escapeHtml(settings.gCx)}" autocomplete="off" spellcheck="false"></label>
      </div>
      <div class="card">
        <h2>Search depth</h2>
        <p>How many searches to run for each paper. More searches find more sources but take longer.</p>
        <label class="field">Searches per paper <select id="sDepth">${[[8, 'Quick (8)'], [14, 'Standard (14)'], [24, 'Thorough (24)'], [36, 'Very thorough (36)']].map(([v, l]) => `<option value="${v}"${Number(settings.depth) === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
        <div class="actions"><button class="btn primary" type="submit">Save settings</button></div>
      </div>
      <div class="card">
        <h2>Storage</h2>
        <p>Files, texts and reports are kept in this browser${est ? `, using ${formatBytes(est.usage)} of ${formatBytes(est.quota)} available` : ''}. Nothing is uploaded. Clearing your browser data removes them.</p>
        <div class="actions"><button class="btn danger" type="button" id="sClear">Delete all assignments</button></div>
      </div>
    </form>`;
  $('settingsForm').addEventListener('submit', e => {
    e.preventDefault();
    settings = { reportBy: $('sReportBy').value.trim(), gKey: $('sKey').value.trim(), gCx: $('sCx').value.trim(), depth: Number($('sDepth').value) };
    local.set('settings', settings);
    if (settings.gKey && settings.gCx) store.data.assignments.forEach(a => { a.check.web = true; });
    store.saveLists();
    toast('Settings saved');
  });
  $('sClear').addEventListener('click', async () => {
    if (!confirm('Delete every assignment, submission and report in this browser? This can’t be undone.')) return;
    for (const a of [...store.data.assignments]) await store.deleteAssignment(a.id);
    toast('Everything was deleted');
    location.hash = '#/';
  });
}

/* ---------------- start ---------------- */
async function init() {
  hydrateIcons();
  await store.loadAll();
  window.addEventListener('hashchange', onRoute);
  await onRoute();
  // Files that were added but not read before the page closed.
  store.data.subs.filter(s => s.needsIngest).forEach(s => enqueue(s.id));
}
init();
