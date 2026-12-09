// Looks up candidate sources for a document. Only short phrases leave the browser.
import { STOP } from './text.js';

const WIKI = 'https://en.wikipedia.org/w/api.php';
const OPENALEX = 'https://api.openalex.org/works';
const GOOGLE = 'https://www.googleapis.com/customsearch/v1';

async function getJSON(url, signal) {
  const res = await fetch(url, { signal });
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      try { out[i] = await fn(items[i], i); } catch (e) { out[i] = { error: e }; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** Pick evenly spaced, wordy sentences to look up. */
export function pickQueries(doc, count) {
  const candidates = doc.sentences.filter(s => {
    const len = s.t1 - s.t0;
    if (len < 10) return false;
    let ex = 0;
    for (let i = s.t0; i < s.t1; i++) if (doc.excluded[i]) ex++;
    return ex / len < 0.3;
  });
  if (candidates.length <= count) return candidates.map(s => toQuery(doc, s));
  const step = candidates.length / count;
  const out = [];
  for (let i = 0; i < count; i++) out.push(toQuery(doc, candidates[Math.floor(i * step + step / 2)]));
  return out;
}

function toQuery(doc, s) {
  const words = doc.tokens.slice(s.t0, s.t1).map(t => t.w);
  const mid = Math.max(0, Math.floor(words.length / 2) - 4);
  const phrase = words.slice(mid, mid + 8).join(' ');
  const keywords = words.filter(w => w.length > 2 && !STOP.has(w)).slice(0, 8).join(' ');
  return { phrase, keywords };
}

export async function findSources(doc, opts, onStep) {
  // Longer papers get more lookups: +2 for every 1,500 words, up to 48.
  const base = opts.depth || 14;
  const queries = pickQueries(doc, Math.min(48, base + Math.floor(doc.tokens.length / 1500) * 2));
  const results = [];
  const notes = [];
  const signal = opts.signal;

  if (opts.wiki) {
    onStep?.('wiki', 'start', `Looking up ${queries.length} passages`);
    try {
      const found = await wikipedia(queries, signal);
      results.push(...found);
      onStep?.('wiki', 'done', `${found.length} articles read`);
    } catch (e) {
      notes.push('Wikipedia could not be reached.');
      onStep?.('wiki', 'done', 'Could not be reached');
    }
  }
  if (opts.academic) {
    onStep?.('academic', 'start', `Looking up ${queries.length} passages`);
    try {
      const found = await openAlex(queries, signal);
      results.push(...found);
      onStep?.('academic', 'done', `${found.length} abstracts read`);
    } catch (e) {
      notes.push('OpenAlex could not be reached.');
      onStep?.('academic', 'done', 'Could not be reached');
    }
  }
  if (opts.web && opts.gKey && opts.gCx) {
    onStep?.('web', 'start', `Searching ${queries.length} exact phrases`);
    try {
      const found = await google(queries, opts.gKey, opts.gCx, signal);
      results.push(...found);
      onStep?.('web', 'done', `${found.length} pages found`);
    } catch (e) {
      const msg = e.status === 429 ? 'Google’s daily search limit is used up.' : e.status === 400 || e.status === 403 ? 'Google rejected the search key. Check it in Settings.' : 'Google search could not be reached.';
      notes.push(msg);
      onStep?.('web', 'done', msg);
    }
  }
  return { sources: dedupe(results), notes, queries: queries.length };
}

function dedupe(list) {
  const seen = new Set();
  return list.filter(s => {
    const key = (s.url || s.title).toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return s.text && s.text.length > 40;
  });
}

async function wikipedia(queries, signal) {
  const tally = new Map();
  const res = await pool(queries, 4, async q => {
    const base = `${WIKI}?action=query&list=search&format=json&origin=*&srlimit=3&srprop=`;
    let data = await getJSON(`${base}&srsearch=${encodeURIComponent(`"${q.phrase}"`)}`, signal);
    let hits = data?.query?.search || [];
    if (!hits.length) {
      data = await getJSON(`${base}&srsearch=${encodeURIComponent(q.keywords)}`, signal);
      hits = (data?.query?.search || []).slice(0, 2);
    } else hits = hits.map(h => ({ ...h, exact: true }));
    return hits;
  });
  if (res.every(r => r?.error)) throw res[0].error;
  for (const hits of res) {
    if (!Array.isArray(hits)) continue;
    for (const h of hits) tally.set(h.title, (tally.get(h.title) || 0) + (h.exact ? 3 : 1));
  }
  const titles = [...tally.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([t]) => t);
  const pages = await pool(titles, 4, async title => {
    const data = await getJSON(`${WIKI}?action=query&prop=extracts&explaintext=1&exsectionformat=plain&redirects=1&format=json&origin=*&titles=${encodeURIComponent(title)}`, signal);
    const page = Object.values(data?.query?.pages || {})[0];
    if (!page?.extract) return null;
    return {
      title: page.title,
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, '_'))}`,
      kind: 'Encyclopedia',
      text: page.extract,
    };
  });
  return pages.filter(p => p && !p.error);
}

async function openAlex(queries, signal) {
  const works = new Map();
  const res = await pool(queries, 3, async q => {
    const url = `${OPENALEX}?search=${encodeURIComponent(q.keywords)}&per-page=4&select=id,display_name,doi,publication_year,abstract_inverted_index`;
    const data = await getJSON(url, signal);
    return data.results || [];
  });
  if (res.every(r => r?.error)) throw res[0].error;
  for (const list of res) {
    if (!Array.isArray(list)) continue;
    for (const w of list) {
      if (!w.abstract_inverted_index || works.has(w.id)) continue;
      works.set(w.id, {
        title: w.display_name + (w.publication_year ? ` (${w.publication_year})` : ''),
        url: w.doi || w.id,
        kind: 'Academic paper',
        text: unInvert(w.abstract_inverted_index),
      });
    }
  }
  return [...works.values()];
}

function unInvert(index) {
  const words = [];
  for (const [word, positions] of Object.entries(index)) for (const p of positions) words[p] = word;
  return words.filter(Boolean).join(' ');
}

async function google(queries, key, cx, signal) {
  const pages = new Map();
  const res = await pool(queries, 3, async q => {
    const url = `${GOOGLE}?key=${encodeURIComponent(key)}&cx=${encodeURIComponent(cx)}&num=5&q=${encodeURIComponent(`"${q.phrase}"`)}`;
    return getJSON(url, signal);
  });
  const firstErr = res.find(r => r?.error);
  if (firstErr && res.every(r => r?.error)) throw firstErr.error;
  for (const data of res) {
    for (const item of data?.items || []) {
      const snippet = (item.snippet || '').replace(/^\w{3} \d{1,2}, \d{4} \.\.\. /, '').replace(/\s*\.\.\.\s*/g, ' … ');
      const p = pages.get(item.link) || { title: item.title, url: item.link, kind: 'Web page', text: '' };
      p.text += (p.text ? ' … ' : '') + snippet;
      pages.set(item.link, p);
    }
  }
  return [...pages.values()];
}
