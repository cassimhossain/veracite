// Checks a paper's reference list against CrossRef (a free index of ~150M
// scholarly works) and cross-checks in-text citations against the list.
import { STOP } from './text.js';

const CROSSREF = 'https://api.crossref.org/works';
const DOI_RE = /\b(10\.\d{4,9}\/[^\s"<>]+?)(?=[.,;)\]]?(?:\s|$))/i;
const HEADING_RE = /^[ \t]*(references|reference list|bibliography|works cited|sources cited|citations|literature cited)[ \t]*:?[ \t]*$/im;

export function findReferences(text) {
  const m = HEADING_RE.exec(text);
  if (!m) return { start: -1, entries: [] };
  const start = m.index + m[0].length;
  const body = text.slice(start);
  const lines = body.split('\n');
  const entries = [];
  let pos = start;
  let cur = null;
  for (const line of lines) {
    const t = line.trim();
    const lineStart = pos + (line.length - line.trimStart().length);
    pos += line.length + 1;
    if (!t) { if (cur) { entries.push(cur); cur = null; } continue; }
    // A new entry usually starts with a surname, a number marker or "[n]".
    const looksNew = /^(\[\d+\]|\d+\.\s|[A-Z][\p{L}'’-]+,?\s+[A-Z]|[A-Z][\p{L}'’-]+ et al)/u.test(t);
    if (cur && !looksNew && !/[.)]$/.test(cur.text)) {
      cur.text += ' ' + t;
      cur.e = lineStart + t.length;
    } else {
      if (cur) entries.push(cur);
      cur = { text: t, s: lineStart, e: lineStart + t.length };
    }
  }
  if (cur) entries.push(cur);
  return { start: m.index, entries: entries.filter(e => e.text.length > 15).slice(0, 60) };
}

function contentWords(s) {
  return (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).filter(w => w.length > 2 && !STOP.has(w));
}

function titleMatch(entry, title) {
  const tw = contentWords(title);
  // Very short titles ("Biology", a person's name) match almost anything.
  if (tw.length < 3) return 0;
  const ew = new Set(contentWords(entry));
  return tw.filter(w => ew.has(w)).length / tw.length;
}

const wait = ms => new Promise(r => setTimeout(r, ms));
let lastCall = 0;

// CrossRef's free service limits request rates and its error replies are
// blocked by the browser, so space requests out and retry with backoff.
async function getJSON(url, signal) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const gap = 350 - (Date.now() - lastCall);
    if (gap > 0) await wait(gap);
    lastCall = Date.now();
    try {
      const res = await fetch(url, { signal });
      if (res.status === 404) return null;
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      if (e.name === 'AbortError' || attempt === 3) throw e;
      await wait(1200 * 2 ** attempt);
    }
  }
}

async function checkEntry(entry, signal) {
  const doi = (entry.text.match(DOI_RE) || [])[1];
  if (doi) {
    const data = await getJSON(`${CROSSREF}/${encodeURIComponent(doi)}`, signal);
    if (!data) return { status: 'fake-doi', note: `The DOI ${doi} does not exist.` };
    const w = data.message;
    const title = (w.title || [''])[0];
    const score = titleMatch(entry.text, title);
    if (score < 0.5) return { status: 'mismatch', note: `The DOI points to a different work: “${title}”.`, url: `https://doi.org/${doi}` };
    return { status: 'verified', note: `Found: “${title}”.`, url: `https://doi.org/${doi}` };
  }
  if (/https?:\/\/|www\./i.test(entry.text) && !/doi\.org/i.test(entry.text)) {
    return { status: 'web', note: 'Web page. Open the link to confirm it says what the paper claims.' };
  }
  const q = entry.text.replace(/https?:\/\/\S+/g, '').slice(0, 300);
  const data = await getJSON(`${CROSSREF}?rows=3&select=DOI,title,author,issued,type&query.bibliographic=${encodeURIComponent(q)}`, signal);
  const items = data?.message?.items || [];
  let best = null, bestScore = 0;
  for (const it of items) {
    const s = titleMatch(entry.text, (it.title || [''])[0]);
    if (s > bestScore) { bestScore = s; best = it; }
  }
  if (best && bestScore >= 0.8) {
    // Year sanity check.
    const year = best.issued?.['date-parts']?.[0]?.[0];
    const yearsInEntry = (entry.text.match(/\b(19|20)\d{2}\b/g) || []).map(Number);
    if (year && yearsInEntry.length && !yearsInEntry.some(y => Math.abs(y - year) <= 1)) {
      return { status: 'mismatch', note: `A work with this title exists, but it was published in ${year}, not ${yearsInEntry[0]}.`, url: `https://doi.org/${best.DOI}` };
    }
    return { status: 'verified', note: `Found: “${(best.title || [''])[0]}”.`, url: `https://doi.org/${best.DOI}` };
  }
  if (best && bestScore >= 0.5) return { status: 'partial', note: `Closest match: “${(best.title || [''])[0]}”. Check that the details are right.`, url: `https://doi.org/${best.DOI}` };
  const isBook = /\b(press|publisher|publishing|edition|ed\.|eds\.|isbn|pearson|wiley|springer|routledge|oxford|cambridge|mcgraw|sage)\b/i.test(entry.text);
  return isBook
    ? { status: 'unindexed', note: 'Looks like a book. Many books aren’t in CrossRef, so check it by hand.' }
    : { status: 'notfound', note: 'No matching work found in CrossRef. AI tools often invent references that look real.' };
}

/** In-text citations like (Smith, 2019) or Smith et al. (2020), and whether the list has them. */
export function inTextCitations(text, refStart, entries) {
  const body = refStart > 0 ? text.slice(0, refStart) : text;
  const refText = entries.map(e => e.text).join(' ').toLowerCase();
  const out = [];
  const seen = new Set();
  const patterns = [
    /\(([A-Z][\p{L}'’-]+)(?: et al\.?| (?:and|&) [A-Z][\p{L}'’-]+)?,? (\d{4})[a-z]?(?:[,;][^)]*)?\)/gu,
    /\b([A-Z][\p{L}'’-]+)(?: et al\.?| (?:and|&) [A-Z][\p{L}'’-]+)? \((\d{4})[a-z]?\)/gu,
  ];
  for (const re of patterns) {
    for (const m of body.matchAll(re)) {
      const author = m[1].replace(/['’]s?$/, '');
      const key = `${author} ${m[2]}`;
      if (seen.has(key) || STOP.has(author.toLowerCase()) || /^(In|The|See|As|And|This|For|From|Table|Figure|Fig|Section|Page|Version|Since|Until|During)$/.test(author)) continue;
      seen.add(key);
      const inList = refText.includes(author.toLowerCase());
      out.push({ author, year: m[2], s: m.index, e: m.index + m[0].length, inList: entries.length ? inList : null });
    }
  }
  return out;
}

export async function checkCitations(text, { signal, onProgress } = {}) {
  const { start, entries } = findReferences(text);
  const cites = inTextCitations(text, start, entries);
  const results = new Array(entries.length);
  let done = 0, next = 0;
  async function worker() {
    while (next < entries.length) {
      const i = next++;
      try { results[i] = { ...entries[i], ...(await checkEntry(entries[i], signal)) }; }
      catch { results[i] = { ...entries[i], status: 'error', note: 'Couldn’t reach CrossRef to check this one.' }; }
      onProgress?.(++done, entries.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(1, entries.length) }, worker));
  return { refStart: start, entries: results, cites };
}

/** Turn the citation check into flags for the report. */
export function citationFlags(c) {
  if (!c) return [];
  const flags = [];
  const bad = c.entries.filter(e => e.status === 'fake-doi' || e.status === 'notfound' || e.status === 'mismatch');
  const missing = c.cites.filter(x => x.inList === false);
  if (bad.length) {
    flags.push({
      id: 'refs', severity: bad.some(b => b.status === 'fake-doi') || bad.length >= 2 ? 'high' : 'medium',
      title: `${bad.length} reference${bad.length === 1 ? '' : 's'} couldn’t be verified`,
      detail: `${bad.filter(b => b.status === 'fake-doi').length ? 'Some DOIs don’t exist. ' : ''}Invented or wrong references are a common sign of AI-written work. Each is listed under References below.`,
      ranges: bad.map(b => ({ s: b.s, e: b.e })),
    });
  }
  if (missing.length) {
    flags.push({
      id: 'cites', severity: 'medium',
      title: `${missing.length} citation${missing.length === 1 ? '' : 's'} missing from the reference list`,
      detail: `Cited in the text but not listed: ${missing.slice(0, 5).map(m => `${m.author} (${m.year})`).join(', ')}.`,
      ranges: missing.map(m => ({ s: m.s, e: m.e })),
    });
  }
  if (!c.entries.length && c.cites.length === 0) {
    flags.push({ id: 'nocites', severity: 'info', title: 'No references or citations', detail: 'The paper has no reference list and no in-text citations. That may be fine for this kind of writing.', ranges: [] });
  }
  return flags;
}
