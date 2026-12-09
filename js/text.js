// Text primitives shared by the similarity and AI analysis.

export const STOP = new Set(`a about above after again against all am an and any are as at be because been before being below between both but by can could did do does doing down during each few for from further had has have having he her here hers herself him himself his how i if in into is it its itself just me more most my myself no nor not now of off on once only or other our ours ourselves out over own same she should so some such than that the their theirs them themselves then there these they this those through to too under until up very was we were what when where which while who whom why will with would you your yours yourself yourselves also may might must shall upon within without across among however thus therefore yet still even many much one two three`.split(/\s+/));

// Invisible characters sometimes inserted inside words to break matching.
export const INVISIBLE = '­͏؜ᅟᅠ឴឵᠎​‌‍‎‏‪-‮⁠-⁤⁪-⁯﻿';
export const INVISIBLE_RE = new RegExp(`[${INVISIBLE}]`, 'g');
const WORD = new RegExp(`[\\p{L}\\p{N}](?:[\\p{L}\\p{N}\\p{M}${INVISIBLE}]*[\\p{L}\\p{N}\\p{M}])?(?:['’][\\p{L}]+)*`, 'gu');

// Look-alike letters from other alphabets, mapped to the Latin letter they imitate.
export const CONFUSABLE = {
  'а': 'a', 'в': 'b', 'е': 'e', 'ё': 'e', 'к': 'k', 'м': 'm', 'н': 'h', 'о': 'o', 'р': 'p', 'с': 'c', 'т': 't', 'у': 'y', 'х': 'x',
  'ѕ': 's', 'і': 'i', 'ї': 'i', 'ј': 'j', 'ԁ': 'd', 'ɡ': 'g', 'һ': 'h', 'ԛ': 'q', 'ԝ': 'w', 'ү': 'y', 'ӏ': 'l',
  'α': 'a', 'β': 'b', 'ε': 'e', 'ι': 'i', 'κ': 'k', 'ν': 'v', 'ο': 'o', 'ρ': 'p', 'τ': 't', 'υ': 'u', 'χ': 'x', 'ω': 'w',
  'ℓ': 'l', 'ı': 'i', 'ⅰ': 'i', 'ⅼ': 'l', 'ｅ': 'e', 'ａ': 'a', 'ｏ': 'o',
};
const CONF_RE = new RegExp(`[${Object.keys(CONFUSABLE).join('')}]`, 'g');
const LATIN = /[a-z]/;

/** Normalize a word for matching: drop invisible characters, undo look-alike swaps. */
export function normWord(raw) {
  let w = raw.toLowerCase().replace(INVISIBLE_RE, '').replace(/’/g, "'");
  if (LATIN.test(w)) w = w.replace(CONF_RE, c => CONFUSABLE[c]);
  return w;
}

/** Words with their character offsets in the original text. */
export function tokenize(text) {
  const out = [];
  for (const m of text.matchAll(WORD)) {
    out.push({ w: normWord(m[0]), s: m.index, e: m.index + m[0].length });
  }
  return out;
}

export function stem(w) {
  if (w.length <= 4) return w;
  return w
    .replace(/'s$/, '')
    .replace(/(ies)$/, 'y')
    .replace(/(sses)$/, 'ss')
    .replace(/([^s])s$/, '$1')
    .replace(/(ing|ed|ly|ment|ness|tion|ation)$/, '')
    || w;
}

/** Sentence ranges in character offsets. */
export function splitSentences(text) {
  const out = [];
  const re = /[^.!?\n]+(?:[.!?]+["”’)\]]*|(?=\n)|$)/g;
  let m;
  while ((m = re.exec(text))) {
    if (!m[0]) { re.lastIndex++; continue; }
    const raw = m[0];
    const lead = raw.length - raw.trimStart().length;
    const s = m.index + lead;
    const e = m.index + raw.trimEnd().length;
    if (e > s && /[\p{L}\p{N}]/u.test(raw)) out.push({ s, e });
  }
  // Merge splits after common abbreviations ("e.g.", "Dr.", "et al.").
  const merged = [];
  for (const sent of out) {
    const prev = merged[merged.length - 1];
    if (prev && /\b(e\.g|i\.e|etc|al|Dr|Mr|Mrs|Ms|Prof|vs|Fig|No|St)\.$/i.test(text.slice(prev.s, prev.e)) && !/\n/.test(text.slice(prev.e, sent.s))) {
      prev.e = sent.e;
    } else merged.push({ ...sent });
  }
  return merged;
}

/** Paragraph ranges: blocks separated by line breaks. */
export function splitParagraphs(text) {
  const out = [];
  const re = /[^\n]+/g;
  let m;
  while ((m = re.exec(text))) {
    if (m[0].trim()) out.push({ s: m.index, e: m.index + m[0].length });
  }
  return out;
}

/** Attach token index ranges [t0, t1) to char ranges. */
export function attachTokens(ranges, tokens) {
  let t = 0;
  for (const r of ranges) {
    while (t < tokens.length && tokens[t].s < r.s) t++;
    r.t0 = t;
    let u = t;
    while (u < tokens.length && tokens[u].e <= r.e) u++;
    r.t1 = u;
  }
  return ranges;
}

export function fnv(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Hash of every K-word window; result[i] covers tokens i..i+K-1. */
export function shingleHashes(tokens, K) {
  const out = new Uint32Array(Math.max(0, tokens.length - K + 1));
  for (let i = 0; i < out.length; i++) {
    let key = tokens[i].w;
    for (let j = 1; j < K; j++) key += ' ' + tokens[i + j].w;
    out[i] = fnv(key);
  }
  return out;
}

export function escapeHtml(s) {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function countWords(text) {
  return (text.match(WORD) || []).length;
}
