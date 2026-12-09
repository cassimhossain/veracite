// Finds passages of a document that match source texts: word-for-word
// runs (shingle matching) and close rewordings (sentence overlap).
import { tokenize, splitSentences, splitParagraphs, attachTokens, shingleHashes, stem, STOP } from './text.js';

const K = 5; // words per shingle

export function prepareDoc(text, opts = {}) {
  const tokens = tokenize(text);
  const excluded = new Uint8Array(tokens.length);
  if (opts.exQuotes) markRanges(quoteRanges(text), tokens, excluded);
  if (opts.exBib) {
    const b = bibStart(text);
    if (b >= 0) markRanges([{ s: b, e: text.length }], tokens, excluded);
  }
  const sentences = attachTokens(splitSentences(text), tokens);
  const paragraphs = attachTokens(splitParagraphs(text), tokens);
  const hashes = shingleHashes(tokens, K);
  let counted = 0;
  for (let i = 0; i < tokens.length; i++) if (!excluded[i]) counted++;
  return { text, tokens, excluded, sentences, paragraphs, hashes, counted, bib: opts.exBib ? bibStart(text) : -1 };
}

function quoteRanges(text) {
  const out = [];
  for (const m of text.matchAll(/["“]([^"”\n]{3,800}?)["”]/g)) out.push({ s: m.index, e: m.index + m[0].length });
  return out;
}

function bibStart(text) {
  const m = /^[ \t]*(references|reference list|bibliography|works cited|sources cited|citations)[ \t]*:?[ \t]*$/im.exec(text);
  return m ? m.index : -1;
}

function markRanges(ranges, tokens, flags) {
  for (const r of ranges) for (let i = 0; i < tokens.length; i++) if (tokens[i].s >= r.s && tokens[i].e <= r.e) flags[i] = 1;
}

export function prepareSource(src) {
  const tokens = tokenize(src.text);
  const hashes = shingleHashes(tokens, K);
  const first = new Map();
  for (let i = 0; i < hashes.length; i++) if (!first.has(hashes[i])) first.set(hashes[i], i);
  const sentences = attachTokens(splitSentences(src.text), tokens);
  return { ...src, tokens, hashes, first, sentences };
}

function contentSet(tokens, t0, t1) {
  const s = new Set();
  for (let i = t0; i < t1; i++) {
    const w = tokens[i].w;
    if (w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w)) s.add(stem(w));
  }
  return s;
}

/**
 * Compare a prepared doc against prepared sources.
 * Returns spans (char ranges tagged with a source) and per-source stats.
 */
export function compare(doc, sources, { minWords = 8 } = {}) {
  const n = doc.tokens.length;
  // 1. Word-for-word coverage per source.
  const perSource = sources.map(src => {
    const cov = new Uint8Array(n);
    for (let i = 0; i < doc.hashes.length; i++) {
      if (src.first.has(doc.hashes[i])) for (let j = i; j < i + K; j++) cov[j] = 1;
    }
    let total = 0;
    for (let i = 0; i < n; i++) if (cov[i] && !doc.excluded[i]) total++;
    return { cov, total };
  });

  // 2. Give each word to the source that explains the most text overall.
  const owner = new Int16Array(n).fill(-1);
  const kind = new Uint8Array(n); // 1 exact, 2 reworded
  const order = sources.map((_, i) => i).sort((a, b) => perSource[b].total - perSource[a].total);
  for (const si of order) {
    const { cov } = perSource[si];
    for (let i = 0; i < n; i++) if (cov[i] && owner[i] < 0 && !doc.excluded[i]) { owner[i] = si; kind[i] = 1; }
  }
  // Bridge gaps of 1–3 changed words inside a copied passage (light edits).
  for (let i = 0; i < n; i++) {
    if (owner[i] < 0 || owner[i + 1] >= 0 || i + 1 >= n) continue;
    for (let g = 1; g <= 3 && i + g + 1 < n; g++) {
      if (owner[i + g + 1] === owner[i] && kind[i + g + 1] === 1) {
        for (let k = i + 1; k <= i + g; k++) if (!doc.excluded[k]) { owner[k] = owner[i]; kind[k] = 1; }
        break;
      }
      if (owner[i + g + 1] >= 0) break;
    }
  }
  // Drop runs shorter than minWords.
  pruneShortRuns(owner, kind, minWords);

  // 3. Reworded sentences: high overlap of content words with one source sentence.
  const index = new Map(); // stem -> [ [srcIdx, sentIdx] ]
  const srcSets = sources.map((src, si) => src.sentences.map((st, ti) => {
    const set = contentSet(src.tokens, st.t0, st.t1);
    for (const w of set) {
      let arr = index.get(w);
      if (!arr) index.set(w, (arr = []));
      arr.push(si * 100000 + ti);
    }
    return set;
  }));
  const paraphrase = [];
  for (const st of doc.sentences) {
    const len = st.t1 - st.t0;
    if (len < 8) continue;
    let exact = 0, excl = 0;
    for (let i = st.t0; i < st.t1; i++) { if (owner[i] >= 0) exact++; if (doc.excluded[i]) excl++; }
    if (exact / len > 0.5 || excl / len > 0.5) continue;
    const A = contentSet(doc.tokens, st.t0, st.t1);
    if (A.size < 6) continue;
    const hits = new Map();
    for (const w of A) for (const key of index.get(w) || []) hits.set(key, (hits.get(key) || 0) + 1);
    let best = null, bestScore = 0;
    for (const [key, inter] of hits) {
      if (inter < 5) continue;
      const si = Math.floor(key / 100000), ti = key % 100000;
      const B = srcSets[si][ti];
      const containment = inter / A.size;
      const jaccard = inter / (A.size + B.size - inter);
      const score = containment * 0.6 + jaccard * 0.4;
      if (containment >= 0.6 && jaccard >= 0.35 && score > bestScore) { bestScore = score; best = { si, ti }; }
    }
    if (best) {
      for (let i = st.t0; i < st.t1; i++) if (owner[i] < 0 && !doc.excluded[i]) { owner[i] = best.si; kind[i] = 2; }
      paraphrase.push({ s: st.s, e: st.e, si: best.si, ti: best.ti });
    }
  }

  // 4. Build spans and stats.
  const spans = [];
  let i = 0;
  while (i < n) {
    if (owner[i] < 0) { i++; continue; }
    let j = i;
    while (j + 1 < n && owner[j + 1] === owner[i] && kind[j + 1] === kind[i]) j++;
    spans.push({ s: doc.tokens[i].s, e: doc.tokens[j].e, t0: i, t1: j + 1, si: owner[i], kind: kind[i] === 1 ? 'exact' : 'para' });
    i = j + 1;
  }
  const words = new Array(sources.length).fill(0);
  let matched = 0;
  for (let k = 0; k < n; k++) if (owner[k] >= 0) { words[owner[k]]++; matched++; }
  const stats = sources.map((src, si) => ({ si, words: words[si], pct: doc.counted ? words[si] / doc.counted : 0 }));
  return { spans, stats, matched, score: doc.counted ? matched / doc.counted : 0, paraphrase };
}

function pruneShortRuns(owner, kind, minWords) {
  const n = owner.length;
  let i = 0;
  while (i < n) {
    if (owner[i] < 0) { i++; continue; }
    let j = i;
    while (j + 1 < n && owner[j + 1] === owner[i]) j++;
    if (j - i + 1 < minWords) for (let k = i; k <= j; k++) { owner[k] = -1; kind[k] = 0; }
    i = j + 1;
  }
}

/** Source text around the part that matches a doc span, for the detail panel. */
export function sourceExcerpt(doc, span, src) {
  let p = -1;
  if (span.kind === 'exact') {
    for (let i = span.t0; i < span.t1 - K + 1 && i < doc.hashes.length; i++) {
      const hit = src.first.get(doc.hashes[i]);
      if (hit !== undefined) { p = hit - (i - span.t0); break; }
    }
    if (p < 0) return null;
    p = Math.max(0, p);
    const q = Math.min(src.tokens.length - 1, p + (span.t1 - span.t0) - 1);
    return cut(src, src.tokens[p].s, src.tokens[q].e);
  }
  const st = doc.sentences.find(s => s.s <= span.s && s.e >= span.e - 1) || doc.sentences.find(s => s.s >= span.s);
  if (!st) return null;
  // Find the source sentence chosen for this doc sentence again.
  const A = contentSet(doc.tokens, st.t0, st.t1);
  let best = null, bestInter = 0;
  for (const ss of src.sentences) {
    const B = contentSet(src.tokens, ss.t0, ss.t1);
    let inter = 0;
    for (const w of A) if (B.has(w)) inter++;
    if (inter > bestInter) { bestInter = inter; best = ss; }
  }
  return best ? cut(src, best.s, best.e) : null;
}

function cut(src, s, e) {
  const pad = 140;
  const a = Math.max(0, s - pad), b = Math.min(src.text.length, e + pad);
  return {
    before: (a > 0 ? '…' : '') + src.text.slice(a, s),
    match: src.text.slice(s, e),
    after: src.text.slice(e, b) + (b < src.text.length ? '…' : ''),
  };
}

/** Pairwise overlap between whole documents, for class comparison. */
export function pairOverlap(a, b, minWords = 8) {
  const setB = new Set(b.hashes);
  const n = a.tokens.length;
  const cov = new Uint8Array(n);
  for (let i = 0; i < a.hashes.length; i++) if (setB.has(a.hashes[i])) for (let j = i; j < i + K; j++) cov[j] = 1;
  // Drop runs below minWords, measure the longest.
  let shared = 0, longest = 0, i = 0;
  const runs = [];
  while (i < n) {
    if (!cov[i]) { i++; continue; }
    let j = i;
    while (j + 1 < n && cov[j + 1]) j++;
    const len = j - i + 1;
    if (len >= minWords) { shared += len; longest = Math.max(longest, len); runs.push({ s: a.tokens[i].s, e: a.tokens[j].e }); }
    i = j + 1;
  }
  return { shared, longest, ratio: n ? shared / n : 0, runs };
}
