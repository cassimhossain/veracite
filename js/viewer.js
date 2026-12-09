// Shows a submission in its original format (PDF pages, Word layout, or plain
// text pages) and draws highlights over it by character offset.
import { pdfLib, pdfPagesText, buildPdfText, buildDomText, renderDocxInto } from './ingest.js';
import { escapeHtml } from './text.js';

/**
 * highlight: { s, e, cls, style?, title?, id }
 */
export async function mountViewer(container, { kind, blob, text }) {
  container.innerHTML = '';
  container.className = `viewer viewer-${kind}`;
  if (kind === 'pdf' && blob) return pdfViewer(container, blob, text);
  if (kind === 'docx' && blob) return domViewer(container, async root => { await renderDocxInto(blob, root); }, text);
  return domViewer(container, async root => {
    const page = document.createElement('div');
    page.className = 'text-page';
    page.innerHTML = text.split('\n').map(line => line.trim() ? `<p>${escapeHtml(line)}</p>` : '').join('');
    root.appendChild(page);
  }, text);
}

/* ---------- shared: split highlights into pieces per text unit ---------- */
function piecesFor(unitStart, unitEnd, sorted) {
  const out = [];
  for (const h of sorted) {
    if (h.e <= unitStart) continue;
    if (h.s >= unitEnd) break;
    out.push({ a: Math.max(h.s, unitStart) - unitStart, b: Math.min(h.e, unitEnd) - unitStart, h });
  }
  return out;
}
function markEl(h, txt, first) {
  const m = document.createElement('mark');
  m.className = h.cls || '';
  if (h.style) m.setAttribute('style', h.style);
  if (h.title) m.title = h.title;
  m.dataset.hid = h.id;
  if (first) m.dataset.first = '1';
  m.textContent = txt;
  return m;
}
function markHtml(h, txt, first) {
  return `<mark class="${h.cls || ''}"${h.style ? ` style="${h.style}"` : ''}${h.title ? ` title="${escapeHtml(h.title)}"` : ''} data-hid="${h.id}"${first ? ' data-first="1"' : ''}>${escapeHtml(txt)}</mark>`;
}

/* ---------- Word documents and plain text ---------- */
async function domViewer(container, render, expectedText) {
  const root = document.createElement('div');
  root.className = 'doc-root';
  container.appendChild(root);
  await render(root);
  const { text, map } = buildDomText(root);
  if (expectedText && text !== expectedText) console.warn('Viewer text differs from analysed text; highlights may be offset.');
  let applied = [];
  const sortedFor = hs => [...hs].sort((a, b) => a.s - b.s);

  function clear() {
    for (const rec of applied) {
      rec.parts[0].parentNode?.insertBefore(rec.node, rec.parts[0]);
      for (const p of rec.parts) p.remove();
    }
    applied = [];
  }
  function setHighlights(hs) {
    clear();
    const sorted = sortedFor(hs);
    const seen = new Set();
    let k = 0;
    for (const entry of map) {
      while (k < sorted.length && sorted[k].e <= entry.start) k++;
      const pieces = piecesFor(entry.start, entry.end, sorted.slice(k, k + 64));
      if (!pieces.length) continue;
      const v = entry.node.nodeValue;
      const parts = [];
      let pos = 0;
      for (const p of pieces) {
        if (p.a > pos) parts.push(document.createTextNode(v.slice(pos, p.a)));
        const first = !seen.has(p.h.id);
        seen.add(p.h.id);
        parts.push(markEl(p.h, v.slice(p.a, p.b), first));
        pos = p.b;
      }
      if (pos < v.length) parts.push(document.createTextNode(v.slice(pos)));
      const parent = entry.node.parentNode;
      for (const p of parts) parent.insertBefore(p, entry.node);
      parent.removeChild(entry.node);
      applied.push({ node: entry.node, parts });
    }
  }
  async function scrollToHighlight(id) {
    const el = root.querySelector(`mark[data-hid="${id}"]`);
    if (el) { el.scrollIntoView({ block: 'center', behavior: smooth() }); flash(el); }
  }
  return { text, setHighlights, scrollToHighlight, prepareForPrint: async () => {}, destroy() { container.innerHTML = ''; } };
}

/* ---------- PDF ---------- */
async function pdfViewer(container, blob, expectedText) {
  const lib = await pdfLib();
  const pdf = await lib.getDocument({ data: await blob.arrayBuffer() }).promise;
  const contents = await pdfPagesText(pdf);
  const { text, map } = buildPdfText(contents);
  if (expectedText && text !== expectedText) console.warn('Viewer text differs from analysed text; highlights may be offset.');
  const byPage = contents.map(() => []);
  for (const m of map) byPage[m.page].push(m);
  const pageRange = byPage.map(list => list.length ? [list[0].start, list[list.length - 1].end] : [Infinity, -1]);

  const width = Math.min(860, Math.max(320, container.clientWidth - 48));
  const pages = [];
  for (let i = 0; i < pdf.numPages; i++) {
    const page = await pdf.getPage(i + 1);
    const base = page.getViewport({ scale: 1 });
    const scale = width / base.width;
    const viewport = page.getViewport({ scale });
    const el = document.createElement('div');
    el.className = 'pdf-page';
    el.style.width = `${viewport.width}px`;
    el.style.height = `${viewport.height}px`;
    el.dataset.page = String(i + 1);
    container.appendChild(el);
    pages.push({ page, viewport, el, rendered: false, rendering: null, layer: null });
  }

  let highlights = [];
  const measure = document.createElement('canvas').getContext('2d');

  async function renderPage(i) {
    const p = pages[i];
    if (p.rendered) return;
    if (p.rendering) return p.rendering;
    p.rendering = (async () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(p.viewport.width * dpr);
      canvas.height = Math.floor(p.viewport.height * dpr);
      canvas.style.width = `${p.viewport.width}px`;
      canvas.style.height = `${p.viewport.height}px`;
      await p.page.render({ canvasContext: canvas.getContext('2d'), viewport: p.viewport, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null }).promise;
      p.el.appendChild(canvas);
      const layer = document.createElement('div');
      layer.className = 'pdf-text';
      p.el.appendChild(layer);
      p.layer = layer;
      buildLayer(i);
      p.rendered = true;
    })();
    return p.rendering;
  }

  function buildLayer(i) {
    const p = pages[i];
    const items = contents[i].items;
    const sorted = highlights.filter(h => h.e > pageRange[i][0] && h.s < pageRange[i][1]).sort((a, b) => a.s - b.s);
    let html = '';
    for (const m of byPage[i]) {
      const it = items[m.item];
      const tx = lib.Util.transform(p.viewport.transform, it.transform);
      const fontH = Math.hypot(tx[2], tx[3]);
      if (fontH < 1) continue;
      const angle = Math.atan2(tx[1], tx[0]);
      const style = contents[i].styles[it.fontName];
      const family = style?.fontFamily || 'sans-serif';
      measure.font = `${fontH}px ${family}`;
      const natural = measure.measureText(it.str).width || 1;
      const target = it.width * p.viewport.scale;
      const sx = target > 0 ? target / natural : 1;
      const left = tx[4], top = tx[5] - fontH * (style?.ascent ? style.ascent : 0.85);
      const pieces = piecesFor(m.start, m.end, sorted);
      let inner = '';
      let pos = 0;
      for (const pc of pieces) {
        if (pc.a > pos) inner += escapeHtml(it.str.slice(pos, pc.a));
        inner += markHtml(pc.h, it.str.slice(pc.a, pc.b), pc.a === 0 && pc.h.s >= m.start);
        pos = pc.b;
      }
      inner += escapeHtml(it.str.slice(pos));
      html += `<span style="left:${left.toFixed(1)}px;top:${top.toFixed(1)}px;font-size:${fontH.toFixed(1)}px;font-family:${family};transform:${angle ? `rotate(${angle}rad) ` : ''}scaleX(${sx.toFixed(3)})">${inner}</span>`;
    }
    p.layer.innerHTML = html;
  }

  const io = new IntersectionObserver(entries => {
    for (const e of entries) if (e.isIntersecting) renderPage(Number(e.target.dataset.page) - 1);
  }, { root: null, rootMargin: '1200px 0px' });
  pages.forEach(p => io.observe(p.el));

  function setHighlights(hs) {
    highlights = hs;
    pages.forEach((p, i) => { if (p.rendered) buildLayer(i); });
  }
  async function scrollToHighlight(id) {
    const h = highlights.find(x => String(x.id) === String(id));
    if (!h) return;
    const i = pageRange.findIndex(r => h.s < r[1] && h.e > r[0]);
    if (i < 0) return;
    pages[i].el.scrollIntoView({ block: 'center', behavior: 'auto' });
    await renderPage(i);
    const el = pages[i].el.querySelector(`mark[data-hid="${id}"]`);
    if (el) { el.scrollIntoView({ block: 'center', behavior: smooth() }); flash(el); }
  }
  async function prepareForPrint(onProgress) {
    for (let i = 0; i < pages.length; i++) { await renderPage(i); onProgress?.((i + 1) / pages.length); }
  }
  return { text, setHighlights, scrollToHighlight, prepareForPrint, destroy() { io.disconnect(); pdf.destroy(); container.innerHTML = ''; } };
}

function smooth() { return matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'; }
function flash(el) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }
