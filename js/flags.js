// Integrity flags: tricks used to dodge similarity checkers, signs of
// paraphrasing tools, leftovers from AI chat tools, and sudden style changes.
import { CONFUSABLE, INVISIBLE_RE, STOP, tokenize } from './text.js';

const CONF_CHARS = new Set(Object.keys(CONFUSABLE));
const LATIN_RE = /[A-Za-z]/;

// Known "tortured phrases": odd synonym swaps produced by paraphrasing tools
// (documented by the Problematic Paper Screener research project).
const TORTURED = [
  ['counterfeit consciousness', 'artificial intelligence'], ['man-made consciousness', 'artificial intelligence'],
  ['fake knowledge', 'artificial intelligence'], ['profound learning', 'deep learning'], ['profound neural organization', 'deep neural network'],
  ['neural organization', 'neural network'], ['convolutional neural organization', 'convolutional neural network'],
  ['intermittent neural organization', 'recurrent neural network'], ['long momentary memory', 'long short-term memory'],
  ['colossal information', 'big data'], ['enormous information', 'big data'], ['huge information', 'big data'],
  ['irregular woodland', 'random forest'], ['arbitrary woodland', 'random forest'], ['choice tree', 'decision tree'],
  ['bolster vector machine', 'support vector machine'], ['backing vector machine', 'support vector machine'],
  ['haze figuring', 'cloud computing'], ['cloud figuring', 'cloud computing'], ['edge figuring', 'edge computing'],
  ['bosom malignant growth', 'breast cancer'], ['bosom disease', 'breast cancer'], ['lung malignant growth', 'lung cancer'],
  ['flag to commotion', 'signal to noise'], ['sign to clamor', 'signal to noise'], ['remote sensor organization', 'wireless sensor network'],
  ['remote organization', 'wireless network'], ['versatile organization', 'mobile network'], ['mean square blunder', 'mean square error'],
  ['root mean square blunder', 'root mean square error'], ['expectation exactness', 'prediction accuracy'],
  ['information mining', 'data mining'], ['information stockpiling', 'data storage'], ['hereditary calculation', 'genetic algorithm'],
  ['molecule swarm enhancement', 'particle swarm optimization'], ['insect state streamlining', 'ant colony optimization'],
  ['picture handling', 'image processing'], ['discourse acknowledgment', 'speech recognition'], ['face acknowledgment', 'face recognition'],
  ['design acknowledgment', 'pattern recognition'], ['characteristic language handling', 'natural language processing'],
  ['normal language preparing', 'natural language processing'], ['pc vision', 'computer vision'], ['savvy city', 'smart city'],
  ['shrewd matrix', 'smart grid'], ['sustainable power source', 'renewable energy'], ['worldwide temperature alteration', 'global warming'],
  ['ozone harming substance', 'greenhouse gas'], ['consideration component', 'attention mechanism'], ['parcel misfortune', 'packet loss'],
  ['virtual entertainment', 'social media'], ['kidney disappointment', 'kidney failure'], ['heart disappointment', 'heart failure'],
  ['safe framework', 'immune system'], ['irregular access memory', 'random access memory'], ['web of things', 'internet of things'],
  ['AI calculation', 'machine learning algorithm'], ['gaining from information', 'learning from data'], ['component extraction', 'feature extraction'],
  ['exactness rate', 'accuracy rate'], ['ground truth esteem', 'ground truth value'], ['straight relapse', 'linear regression'],
  ['calculated relapse', 'logistic regression'], ['k-closest neighbor', 'k-nearest neighbor'], ['grouping calculation', 'clustering algorithm'],
];
const TORTURED_RE = new RegExp(`\\b(${TORTURED.map(([t]) => t.replace(/[-]/g, '[- ]')).join('|')})\\b`, 'gi');

// Leftovers when text is pasted from an AI chat tool.
const CHAT_LEFTOVERS = [
  /\bas an ai(?: language)? model\b/gi, /\bi(?:'m| am) (?:just )?an ai\b/gi, /\bas a large language model\b/gi,
  /^\s*(?:certainly|sure|absolutely|of course)[!,.] (?:here(?:'s| is| are)|below is)\b/gim, /\bhere(?:'s| is) (?:a|an|the) (?:revised|rewritten|improved|polished|refined) (?:version|essay|paragraph)\b/gi,
  /\bi hope this helps\b/gi, /\blet me know if you(?:'d| would)? (?:like|need|want)\b/gi, /\bfeel free to (?:adjust|modify|ask)\b/gi,
  /\bregenerate response\b/gi, /\bmy (?:knowledge|training) cutoff\b/gi, /\[(?:insert|your|add|citation needed)[^\]]{0,40}\]/gi,
  /^\s*#{1,4} \S/gm, /\*\*[^*\n]{2,80}\*\*/g, /\bchatgpt\b|\bgpt-[345]\b|\bclaude\b(?= (?:said|wrote|suggests))/gi,
];

export function computeFlags(text, { extractFlags = [], doc, ai } = {}) {
  const flags = [...extractFlags];

  // 1. Look-alike characters inside Latin words.
  const homo = [];
  for (const m of text.matchAll(/[\p{L}\p{M}]+/gu)) {
    const w = m[0];
    if (!LATIN_RE.test(w)) continue;
    let n = 0;
    for (const c of w) if (CONF_CHARS.has(c)) n++;
    if (n) homo.push({ s: m.index, e: m.index + w.length, n });
  }
  if (homo.length) {
    const chars = homo.reduce((s, h) => s + h.n, 0);
    flags.push({
      id: 'homoglyph', severity: 'high', title: 'Look-alike letters from other alphabets',
      detail: `${homo.length} word${homo.length === 1 ? '' : 's'} contain${homo.length === 1 ? 's' : ''} ${chars} letter${chars === 1 ? '' : 's'} from the Cyrillic or Greek alphabet that look like English letters. This is a known trick to stop checkers from matching text. Veracite undoes it before comparing.`,
      ranges: homo,
    });
  }

  // 2. Invisible characters.
  const inv = [];
  for (const m of text.matchAll(INVISIBLE_RE)) {
    if (m[0] === '­') continue; // soft hyphens are common in pasted PDFs
    inv.push({ s: Math.max(0, m.index - 1), e: Math.min(text.length, m.index + 2) });
  }
  if (inv.length) {
    flags.push({
      id: 'invisible', severity: inv.length > 5 ? 'high' : 'medium', title: 'Invisible characters',
      detail: `${inv.length} zero-width or direction-control character${inv.length === 1 ? '' : 's'} hidden in the text. These split words so a checker can't match them, and have no reason to appear in normal writing.`,
      ranges: mergeRanges(inv),
    });
  }

  // 3. Unusual spacing between words (non-breaking or odd-width spaces).
  const odd = [...text.matchAll(/[  -   　]/g)];
  if (odd.length > 20) {
    flags.push({
      id: 'spaces', severity: 'medium', title: 'Unusual space characters',
      detail: `${odd.length} special space characters were used instead of normal spaces. Some tools use them to disguise copied text.`,
      ranges: [],
    });
  }

  // 4. Paraphrasing-tool phrases.
  const tort = [];
  const found = new Map();
  for (const m of text.matchAll(TORTURED_RE)) {
    tort.push({ s: m.index, e: m.index + m[0].length });
    const key = m[0].toLowerCase().replace(/-/g, ' ');
    const orig = TORTURED.find(([t]) => t.toLowerCase().replace(/-/g, ' ') === key);
    found.set(m[0].toLowerCase(), orig ? orig[1] : '');
  }
  if (tort.length) {
    const ex = [...found.entries()].slice(0, 4).map(([t, o]) => `“${t}” (for “${o}”)`).join(', ');
    flags.push({
      id: 'tortured', severity: 'high', title: 'Paraphrasing-tool phrases',
      detail: `${tort.length} phrase${tort.length === 1 ? '' : 's'} that rewording tools produce when swapping words for synonyms: ${ex}. Real authors almost never write these.`,
      ranges: tort,
    });
  }

  // 5. AI chat leftovers.
  const left = [];
  for (const re of CHAT_LEFTOVERS) for (const m of text.matchAll(re)) left.push({ s: m.index, e: m.index + m[0].length, t: m[0].trim() });
  if (left.length) {
    const ex = [...new Set(left.map(l => l.t.slice(0, 40)))].slice(0, 3).map(t => `“${t}”`).join(', ');
    flags.push({
      id: 'chat', severity: left.some(l => /ai|model|regenerate|help|let me know|here/i.test(l.t)) ? 'high' : 'medium',
      title: 'Leftovers from an AI chat tool',
      detail: `${left.length} trace${left.length === 1 ? '' : 's'} of text copied from a chat assistant, such as ${ex}. Includes chat phrases, unfilled placeholders and Markdown formatting.`,
      ranges: mergeRanges(left),
    });
  }

  // 6. Heavy quoting.
  if (doc) {
    let q = 0;
    for (const m of text.matchAll(/["“]([^"”\n]{3,800}?)["”]/g)) q += tokenize(m[1]).length;
    const ratio = doc.tokens.length ? q / doc.tokens.length : 0;
    if (ratio > 0.25 && doc.tokens.length > 150) {
      flags.push({
        id: 'quotes', severity: 'medium', title: 'Mostly quotations',
        detail: `${Math.round(ratio * 100)}% of the text is inside quotation marks. Quoted text is left out of the similarity score, so a high share can hide how little original writing there is.`,
        ranges: [],
      });
    }
  }

  // 7. Sudden change of writing style.
  if (doc) {
    const shifts = styleShifts(doc, ai);
    if (shifts.length) {
      flags.push({
        id: 'shift', severity: shifts.filter(s => s.d > 2.3).length >= 2 ? 'high' : 'medium', title: 'Writing style changes suddenly',
        detail: `The writing voice changes sharply at ${shifts.length} point${shifts.length === 1 ? '' : 's'}: ${shifts.map(s => s.why).slice(0, 2).join('; ')}. This can mean a section was written by someone else or pasted in.`,
        ranges: shifts.map(s => ({ s: s.s, e: s.e })),
      });
    }
  }

  const order = { high: 0, medium: 1, info: 2 };
  return flags.sort((a, b) => order[a.severity] - order[b.severity]);
}

function mergeRanges(r) {
  const s = [...r].sort((a, b) => a.s - b.s);
  const out = [];
  for (const x of s) {
    const last = out[out.length - 1];
    if (last && x.s <= last.e + 1) last.e = Math.max(last.e, x.e);
    else out.push({ s: x.s, e: x.e });
  }
  return out;
}

/** Compare each paragraph's style with the ones before it. */
function styleShifts(doc, ai) {
  const paras = doc.paragraphs.filter(p => p.t1 - p.t0 >= 45 && (doc.bib < 0 || p.s < doc.bib));
  if (paras.length < 4) return [];
  const feats = paras.map(p => {
    const toks = doc.tokens.slice(p.t0, p.t1);
    const text = doc.text.slice(p.s, p.e);
    const sents = doc.sentences.filter(s => s.s >= p.s && s.e <= p.e && s.t1 - s.t0 > 2);
    const n = toks.length;
    return {
      sentLen: n / Math.max(1, sents.length),
      wordLen: toks.reduce((a, t) => a + t.w.length, 0) / n,
      func: toks.filter(t => STOP.has(t.w)).length / n,
      commas: (text.match(/,/g) || []).length / Math.max(1, sents.length),
      ttr: new Set(toks.map(t => t.w)).size / n,
      contractions: toks.filter(t => t.w.includes("'")).length / n * 100,
    };
  });
  const keys = Object.keys(feats[0]);
  const stats = {};
  for (const k of keys) {
    const v = feats.map(f => f[k]);
    const m = v.reduce((a, b) => a + b, 0) / v.length;
    const sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length) || 1;
    stats[k] = { m, sd };
  }
  const z = feats.map(f => Object.fromEntries(keys.map(k => [k, (f[k] - stats[k].m) / stats[k].sd])));
  const aiBy = new Map((ai?.paragraphs || []).map(p => [p.s, p.score]));
  const out = [];
  for (let i = 1; i < paras.length; i++) {
    const d = Math.sqrt(keys.reduce((a, k) => a + (z[i][k] - z[i - 1][k]) ** 2, 0) / keys.length);
    const aiJump = Math.abs((aiBy.get(paras[i].s) ?? 0.5) - (aiBy.get(paras[i - 1].s) ?? 0.5));
    // Long papers have more natural variation, so they need a bigger jump.
    const limit = paras.length > 30 ? 1.9 : paras.length > 12 ? 1.7 : 1.55;
    if (d > limit || (d > 1.1 && aiJump > 0.45)) {
      const big = keys.map(k => [k, z[i][k] - z[i - 1][k]]).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))[0];
      const label = { sentLen: 'sentence length', wordLen: 'word length', func: 'use of common words', commas: 'comma use', ttr: 'vocabulary variety', contractions: 'use of contractions' }[big[0]];
      const opening = doc.tokens.slice(paras[i].t0, paras[i].t0 + 5).map(t => doc.text.slice(t.s, t.e)).join(' ');
      const where = `the paragraph starting “${opening}…”`;
      out.push({ s: paras[i].s, e: Math.min(paras[i].e, paras[i].s + 120), why: `${label} ${big[1] > 0 ? 'jumps' : 'drops'} at ${where}`, d });
    }
  }
  return out.sort((a, b) => b.d - a.d).slice(0, 4);
}
