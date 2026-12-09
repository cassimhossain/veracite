// Reads an uploaded file into (a) text for analysis and (b) a way to show it
// in its original format. The same builders run in the viewer, so character
// offsets found by the analysis line up with what is drawn on screen.

export const LIBS = {
  jszip: 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
  docx: 'https://cdn.jsdelivr.net/npm/docx-preview@0.3.7/dist/docx-preview.min.js',
  pdf: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
  pdfWorker: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
};
export const MAX_BYTES = 250 * 1024 * 1024;

const loaded = {};
export function loadScript(src) {
  if (!loaded[src]) {
    loaded[src] = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => { delete loaded[src]; reject(new Error('Couldn’t load the document reader. Check your internet connection and try again.')); };
      document.head.appendChild(s);
    });
  }
  return loaded[src];
}
export async function pdfLib() {
  await loadScript(LIBS.pdf);
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = LIBS.pdfWorker;
  return window.pdfjsLib;
}
export async function docxLib() {
  await loadScript(LIBS.jszip);
  await loadScript(LIBS.docx);
  return window.docx;
}

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function kindOf(name) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (ext === 'pdf') return 'pdf';
  if (ext === 'docx') return 'docx';
  return 'text';
}

/** Guess "student" and "title" from a file name like "Rohaan - Aim C Report (1).docx". */
export function guessNames(fileName) {
  const base = fileName.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/\s*\(\d+\)\s*$/, '').trim();
  const m = base.split(/\s+[-–—]\s+/);
  if (m.length >= 2 && m[0].split(/\s+/).length <= 4) return { student: m[0].trim(), title: m.slice(1).join(' - ').trim() };
  return { student: '', title: base };
}

/* ---------------- text builders (shared with the viewer) ---------------- */

const BLOCK = new Set(['P', 'LI', 'TD', 'TH', 'TR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TABLE', 'SECTION', 'ARTICLE', 'BLOCKQUOTE', 'PRE', 'DIV']);

function blockOf(node, root) {
  let n = node.parentNode;
  while (n && n !== root) {
    if (BLOCK.has(n.nodeName)) return n;
    n = n.parentNode;
  }
  return root;
}
function skipped(node, root) {
  let n = node.parentNode;
  while (n && n !== root) {
    const name = n.nodeName;
    if (name === 'HEADER' || name === 'FOOTER' || name === 'STYLE' || name === 'SCRIPT') return true;
    n = n.parentNode;
  }
  return false;
}

/** Text from rendered DOM, with a map from character offsets to text nodes. */
export function buildDomText(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let text = '';
  const map = [];
  let lastBlock = null;
  let node;
  while ((node = walker.nextNode())) {
    const v = node.nodeValue;
    if (!v || skipped(node, root)) continue;
    const block = blockOf(node, root);
    if (lastBlock && block !== lastBlock && text && !text.endsWith('\n')) text += '\n';
    lastBlock = block;
    map.push({ node, start: text.length, end: text.length + v.length });
    text += v;
  }
  return { text, map };
}

/** Text from pdf.js text content of every page, with offsets for each text item. */
export function buildPdfText(pages) {
  let text = '';
  const map = [];
  for (let p = 0; p < pages.length; p++) {
    const items = pages[p].items;
    let lastY = null, lastH = 0, lineBroken = false;
    if (text && !text.endsWith('\n')) text += '\n';
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it.str) { if (it.hasEOL) lineBroken = true; continue; }
      const y = it.transform[5];
      const h = it.height || Math.abs(it.transform[3]) || 10;
      if (lastY !== null) {
        const dy = Math.abs(y - lastY);
        if (dy > Math.max(h, lastH) * 0.5) {
          text += dy > Math.max(h, lastH) * 1.8 ? '\n' : (text.endsWith(' ') || text.endsWith('-') ? '' : ' ');
        } else if (lineBroken && !text.endsWith(' ')) text += ' ';
      }
      map.push({ page: p, item: i, start: text.length, end: text.length + it.str.length });
      text += it.str;
      lastY = y; lastH = h; lineBroken = !!it.hasEOL;
    }
  }
  return { text, map };
}

/* ---------------- ingest ---------------- */

/**
 * @returns {Promise<{kind, text, flags, pages?}>}
 */
export async function ingestFile(file, onProgress) {
  const out = await ingestRaw(file, onProgress);
  if (out.kind === 'text') out.text = canonText(out.text);
  return out;
}

/** Plain text in the exact form the text viewer draws it: one line per paragraph. */
export function canonText(t) {
  return t.replace(/\r\n?/g, '\n').split('\n').filter(l => l.trim()).join('\n');
}

async function ingestRaw(file, onProgress) {
  if (file.size > MAX_BYTES) throw new Error(`${file.name} is ${formatBytes(file.size)}. The limit is ${formatBytes(MAX_BYTES)}.`);
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (ext === 'doc') throw new Error('Old .doc files can’t be read. Save it as .docx or PDF and try again.');
  if (ext === 'pages') throw new Error('Apple Pages files can’t be read. Export it as .docx or PDF and try again.');
  if (ext === 'pdf') return ingestPdf(file, onProgress);
  if (ext === 'docx') return ingestDocx(file, onProgress);
  if (ext === 'odt') return { kind: 'text', text: await odtText(file), flags: [] };
  if (ext === 'html' || ext === 'htm') {
    const d = new DOMParser().parseFromString(await file.text(), 'text/html');
    d.querySelectorAll('script,style,noscript').forEach(n => n.remove());
    return { kind: 'text', text: tidy(d.body.innerText || d.body.textContent || ''), flags: [] };
  }
  if (ext === 'rtf') return { kind: 'text', text: tidy(stripRtf(await file.text())), flags: [] };
  return { kind: 'text', text: tidy(await file.text()), flags: [] };
}

export async function renderDocxInto(blob, container) {
  const docx = await docxLib();
  await docx.renderAsync(blob, container, container, {
    className: 'docx', inWrapper: true, breakPages: true, ignoreLastRenderedPageBreak: false,
    renderHeaders: true, renderFooters: true, renderFootnotes: true, renderEndnotes: true, useBase64URL: true,
    experimental: false,
  });
}

async function ingestDocx(file, onProgress) {
  onProgress?.(0.15, 'Opening document');
  const holder = document.createElement('div');
  holder.style.cssText = 'position:absolute;left:-10000px;top:0;width:900px;visibility:hidden;';
  document.body.appendChild(holder);
  try {
    await renderDocxInto(file, holder);
    onProgress?.(0.7, 'Reading text');
    const { text } = buildDomText(holder);
    const flags = await docxFlags(file);
    if (text.replace(/\s/g, '').length < 10) throw new Error('This Word document has no readable text.');
    return { kind: 'docx', text, flags };
  } finally {
    holder.remove();
  }
}

async function docxFlags(file) {
  const flags = [];
  try {
    await loadScript(LIBS.jszip);
    const zip = await window.JSZip.loadAsync(await file.arrayBuffer());
    const xml = await zip.file('word/document.xml')?.async('string');
    if (xml) {
      const hidden = hiddenRuns(xml);
      if (hidden.words > 0) {
        flags.push({
          id: 'hidden-text', severity: hidden.words > 15 ? 'high' : 'medium', title: 'Hidden text in the document',
          detail: `${hidden.words} words are formatted so a reader can’t see them (${[...hidden.kinds].join(', ')}). Hidden text is a known way to pad word counts or fool checkers. Example: “${hidden.sample.slice(0, 120)}”.`,
          ranges: [], find: hidden.snippets,
        });
      }
    }
    const media = Object.keys(zip.files).filter(n => n.startsWith('word/media/'));
    if (media.length) {
      flags.push({
        id: 'images', severity: media.length > 4 ? 'medium' : 'info', title: `${media.length} image${media.length === 1 ? '' : 's'} in the document`,
        detail: 'Text inside images isn’t checked. Look at the images to make sure they aren’t screenshots of copied paragraphs.',
        ranges: [],
      });
    }
  } catch { /* extra checks are best-effort */ }
  return flags;
}

function hiddenRuns(xml) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const kinds = new Set();
  let words = 0, sample = '';
  const snippets = [];
  for (const r of doc.getElementsByTagNameNS(W, 'r')) {
    const pr = r.getElementsByTagNameNS(W, 'rPr')[0];
    if (!pr) continue;
    let why = null;
    if (pr.getElementsByTagNameNS(W, 'vanish').length) why = 'marked hidden';
    const color = pr.getElementsByTagNameNS(W, 'color')[0]?.getAttribute('w:val');
    if (!why && color && /^(FFFFFF|FEFEFE|FDFDFD|FCFCFC|FAFAFA|F8F8F8|F5F5F5)$/i.test(color)) {
      const shd = pr.getElementsByTagNameNS(W, 'shd')[0]?.getAttribute('w:fill');
      if (!shd || /^(auto|FFFFFF)$/i.test(shd)) why = 'white text';
    }
    const sz = pr.getElementsByTagNameNS(W, 'sz')[0]?.getAttribute('w:val');
    if (!why && sz && Number(sz) <= 4) why = 'tiny 2pt text';
    if (!why) continue;
    const t = [...r.getElementsByTagNameNS(W, 't')].map(n => n.textContent).join('');
    const n = (t.match(/[\p{L}\p{N}]+/gu) || []).length;
    if (!n) continue;
    kinds.add(why);
    words += n;
    if (sample.length < 120) sample += (sample ? ' ' : '') + t.trim();
    if (t.trim().length > 6) snippets.push(t.trim().slice(0, 60));
  }
  return { words, kinds, sample, snippets: snippets.slice(0, 30) };
}

export async function pdfPagesText(pdf, onProgress) {
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    pages.push(await page.getTextContent());
    if (i % 5 === 0 || i === pdf.numPages) {
      onProgress?.(i / pdf.numPages, `Page ${i} of ${pdf.numPages}`);
      await new Promise(r => setTimeout(r, 0));
    }
  }
  return pages;
}

async function ingestPdf(file, onProgress) {
  const lib = await pdfLib();
  const pdf = await lib.getDocument({ data: await file.arrayBuffer() }).promise;
  const pages = await pdfPagesText(pdf, onProgress);
  const { text } = buildPdfText(pages);
  if (text.replace(/\s/g, '').length < 20) throw new Error('This PDF has no readable text. It may be a scan; export it with text recognition (OCR) first.');
  const empty = [];
  pages.forEach((p, i) => { if (p.items.map(x => x.str).join('').replace(/\s/g, '').length < 15) empty.push(i + 1); });
  const flags = [];
  if (empty.length) {
    flags.push({
      id: 'image-pages', severity: empty.length > 2 ? 'medium' : 'info',
      title: `${empty.length} page${empty.length === 1 ? '' : 's'} with no readable text`,
      detail: `Page${empty.length === 1 ? '' : 's'} ${empty.slice(0, 12).join(', ')}${empty.length > 12 ? '…' : ''} ${empty.length === 1 ? 'is' : 'are'} images only, so ${empty.length === 1 ? 'it' : 'they'} couldn’t be checked.`,
      ranges: [],
    });
  }
  await pdf.destroy();
  return { kind: 'pdf', text, flags, pages: pages.length };
}

async function odtText(file) {
  await loadScript(LIBS.jszip);
  const zip = await window.JSZip.loadAsync(await file.arrayBuffer());
  const xml = await zip.file('content.xml')?.async('string');
  if (!xml) throw new Error('This .odt file has no readable text.');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const paras = [...doc.getElementsByTagName('text:p'), ...doc.getElementsByTagName('text:h')];
  return tidy(paras.map(p => p.textContent).join('\n\n'));
}

function stripRtf(rtf) {
  return rtf.replace(/\\par[d]?/g, '\n').replace(/\{\\\*[^{}]*\}/g, '').replace(/\\'[0-9a-f]{2}/gi, '').replace(/\\[a-z]+-?\d* ?/gi, '').replace(/[{}]/g, '');
}
export function tidy(t) {
  return t.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
