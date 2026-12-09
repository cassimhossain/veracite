// Estimates how AI-like a text reads. Two layers:
//  1. Style signals: rhythm, stock phrasing, transitions, lists — instant.
//  2. Language-model scan: how predictable each sentence is to a small
//     language model (distilGPT-2) running in the browser.
// Neither is proof. Results are presented as signals with reasons.

const TRANSFORMERS = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.0.2/dist/transformers.min.js';
const MODEL = 'Xenova/distilgpt2';

const MARKERS = [
  'delve', 'delves', 'delving', 'tapestry', 'testament to', 'in today\'s', 'fast-paced', 'ever-evolving', 'ever-changing',
  'it is important to note', 'it is worth noting', 'it\'s important to note', 'plays a crucial role', 'plays a pivotal role',
  'plays a vital role', 'crucial role', 'pivotal', 'multifaceted', 'nuanced', 'intricate', 'intricacies', 'realm',
  'landscape of', 'navigate the', 'navigating the', 'underscores', 'underscore', 'highlighting the', 'showcasing', 'showcases',
  'fostering', 'foster', 'holistic', 'seamless', 'seamlessly', 'leverage', 'leveraging', 'robust', 'paramount', 'myriad',
  'a wide range of', 'a variety of', 'in conclusion', 'in summary', 'overall,', 'ultimately,', 'furthermore', 'moreover',
  'additionally', 'notably', 'embark', 'journey', 'unwavering', 'resonate', 'resonates', 'shed light', 'sheds light',
  'serves as a', 'stands as a', 'a pivotal', 'cannot be overstated', 'vibrant', 'bustling', 'interplay', 'commendable',
  'meticulous', 'meticulously', 'comprehensive', 'invaluable', 'transformative', 'enhance', 'enhancing', 'streamline',
  'harness', 'harnessing', 'paving the way', 'game-changer', 'in the realm of', 'at its core', 'dynamic', 'evolving',
  'significant role', 'key role', 'by doing so', 'not only', 'but also', 'whether it\'s', 'crucial', 'essential',
];
const MARKER_RE = new RegExp(`\\b(${MARKERS.map(m => m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
const TRANSITION_RE = /^(moreover|furthermore|additionally|however|overall|in conclusion|ultimately|notably|consequently|therefore|thus|in addition|similarly|conversely|nevertheless|importantly|firstly|secondly|lastly|finally|in summary|as a result|on the other hand)\b/i;
const CONTRACTION_RE = /\b\w+(n't|'re|'ll|'ve|'m|'d|’re|’ll|’ve|’m|’d|n’t)\b/gi;
const TRIAD_RE = /\b[\w-]+(?: [\w-]+){0,2}, [\w-]+(?: [\w-]+){0,2},? (?:and|or) [\w-]+/gi;

const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const mean = a => a.reduce((s, x) => s + x, 0) / (a.length || 1);
const cv = a => { const m = mean(a); if (!m) return 0; return Math.sqrt(mean(a.map(x => (x - m) ** 2))) / m; };

function sentenceTexts(doc, range) {
  return doc.sentences
    .filter(s => s.s >= range.s && s.e <= range.e && s.t1 - s.t0 >= 3)
    .map(s => ({ ...s, text: doc.text.slice(s.s, s.e), words: s.t1 - s.t0 }));
}

function styleFeatures(doc, range) {
  const text = doc.text.slice(range.s, range.e);
  const sents = sentenceTexts(doc, range);
  const words = sents.reduce((n, s) => n + s.words, 0) || 1;
  const per100 = n => (n / words) * 100;
  const markers = (text.match(MARKER_RE) || []).map(m => m.toLowerCase());
  return {
    words,
    sentences: sents.length,
    lenCV: cv(sents.map(s => s.words)),
    markers,
    markerRate: per100(markers.length),
    transitionFrac: sents.length ? sents.filter(s => TRANSITION_RE.test(s.text)).length / sents.length : 0,
    contractionRate: per100((text.match(CONTRACTION_RE) || []).length),
    triadRate: sents.length ? (text.match(TRIAD_RE) || []).length / sents.length : 0,
    dashRate: per100((text.match(/—|\s–\s/g) || []).length),
    questionFrac: sents.length ? sents.filter(s => /[?!]["”’)]*$/.test(s.text)).length / sents.length : 0,
  };
}

function styleSignals(f, paragraphsCV) {
  const sig = [];
  if (f.sentences >= 5) {
    sig.push({
      id: 'rhythm', name: 'Even sentence rhythm', weight: 1.4,
      value: clamp((0.58 - f.lenCV) / 0.3),
      detail: `Sentence lengths vary by ${Math.round(f.lenCV * 100)}%. People usually mix short and long sentences (often 55% or more); AI text tends to be more even.`,
    });
  }
  const top = [...new Set(f.markers)].slice(0, 6);
  sig.push({
    id: 'vocab', name: 'Stock AI phrasing', weight: 1.6,
    value: clamp(f.markerRate / 1.6),
    detail: f.markers.length
      ? `${f.markers.length} phrases common in AI output (${f.markerRate.toFixed(1)} per 100 words), such as “${top.join('”, “')}”.`
      : 'None of the phrases that AI tools overuse were found.',
  });
  if (f.sentences >= 5) {
    sig.push({
      id: 'transitions', name: 'Formulaic transitions', weight: 1.0,
      value: clamp((f.transitionFrac - 0.06) / 0.24),
      detail: `${Math.round(f.transitionFrac * 100)}% of sentences open with words like “Moreover”, “Additionally” or “Overall”.`,
    });
    sig.push({
      id: 'triads', name: 'Lists of three', weight: 0.8,
      value: clamp((f.triadRate - 0.05) / 0.3),
      detail: `${Math.round(f.triadRate * 100)} lists of three per 100 sentences (“X, Y and Z”). AI tools lean on this pattern heavily.`,
    });
  }
  sig.push({
    id: 'voice', name: 'No personal voice', weight: 0.6,
    value: f.contractionRate < 0.15 && f.questionFrac < 0.02 ? 0.65 : f.contractionRate < 0.6 ? 0.3 : 0,
    detail: `${f.contractionRate.toFixed(1)} contractions per 100 words and ${Math.round(f.questionFrac * 100)}% questions or exclamations. Very low numbers suggest a polished, impersonal voice, which is also normal in formal academic writing.`,
  });
  if (paragraphsCV !== null) {
    sig.push({
      id: 'paras', name: 'Uniform paragraphs', weight: 0.6,
      value: clamp((0.4 - paragraphsCV) / 0.3),
      detail: `Paragraph lengths vary by ${Math.round(paragraphsCV * 100)}%. AI tools often produce blocks of near-identical size.`,
    });
  }
  sig.push({
    id: 'dashes', name: 'Em dashes', weight: 0.35,
    value: clamp(f.dashRate / 0.9),
    detail: `${f.dashRate.toFixed(1)} em dashes per 100 words. A weak signal on its own.`,
  });
  return sig;
}

function combine(signals) {
  const wsum = signals.reduce((s, x) => s + x.weight, 0);
  const raw = signals.reduce((s, x) => s + x.weight * x.value, 0) / (wsum || 1);
  // Stretch the middle so mixed evidence lands near 50 and clear cases separate.
  return 1 / (1 + Math.exp(-(raw - 0.42) * 9));
}

export function levelOf(score) {
  if (score >= 0.7) return { key: 'high', text: 'Strong signals' };
  if (score >= 0.4) return { key: 'mid', text: 'Some signals' };
  return { key: 'low', text: 'Few signals' };
}

/* ---------------- language model ---------------- */

let lm = null;
async function loadModel(onProgress) {
  if (lm) return lm;
  const T = await import(TRANSFORMERS);
  T.env.allowLocalModels = false;
  const files = {};
  const progress_callback = p => {
    if (p.status === 'progress' && p.total) {
      files[p.file] = [p.loaded, p.total];
      const vals = Object.values(files);
      const loaded = vals.reduce((s, v) => s + v[0], 0), total = vals.reduce((s, v) => s + v[1], 0);
      onProgress?.(loaded / total, total);
    }
  };
  const [tokenizer, model] = await Promise.all([
    T.AutoTokenizer.from_pretrained(MODEL, { progress_callback }),
    T.AutoModelForCausalLM.from_pretrained(MODEL, { progress_callback, dtype: 'q8', model_file_name: 'decoder_model_merged' }),
  ]);
  lm = { T, tokenizer, model };
  return lm;
}

/** Mean negative log-likelihood per token for each sentence. */
async function scoreSentences(sentences, onProgress) {
  const { T, tokenizer, model } = lm;
  const MAX = 256;
  const chunks = [];
  let cur = { ids: [], ranges: [] };
  for (let i = 0; i < sentences.length; i++) {
    let ids = tokenizer.encode((cur.ids.length ? ' ' : '') + sentences[i].text);
    if (ids.length > MAX) ids = ids.slice(0, MAX);
    if (cur.ids.length + ids.length > MAX && cur.ids.length) {
      chunks.push(cur);
      cur = { ids: [], ranges: [] };
      ids = tokenizer.encode(sentences[i].text).slice(0, MAX);
    }
    cur.ranges.push({ i, a: cur.ids.length, b: cur.ids.length + ids.length });
    cur.ids.push(...ids);
  }
  if (cur.ids.length) chunks.push(cur);

  const nll = new Array(sentences.length).fill(null);
  const allTokens = [];
  for (let c = 0; c < chunks.length; c++) {
    const { ids, ranges } = chunks[c];
    const L = ids.length;
    const input_ids = new T.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, L]);
    const attention_mask = new T.Tensor('int64', new BigInt64Array(L).fill(1n), [1, L]);
    const out = await model({ input_ids, attention_mask });
    const logits = out.logits.data;
    const V = out.logits.dims[2];
    const tokNll = new Float32Array(L);
    for (let p = 0; p < L - 1; p++) {
      const off = p * V;
      let max = -Infinity;
      for (let v = 0; v < V; v++) if (logits[off + v] > max) max = logits[off + v];
      let sum = 0;
      for (let v = 0; v < V; v++) sum += Math.exp(logits[off + v] - max);
      tokNll[p + 1] = -(logits[off + ids[p + 1]] - max - Math.log(sum));
    }
    for (const r of ranges) {
      const a = Math.max(r.a, 1);
      if (r.b - a < 3) continue;
      let s = 0;
      for (let k = a; k < r.b; k++) { s += tokNll[k]; allTokens.push(tokNll[k]); }
      nll[r.i] = s / (r.b - a);
    }
    out.logits.dispose?.();
    onProgress?.((c + 1) / chunks.length);
    await new Promise(r => setTimeout(r, 0));
  }
  return { nll, mean: mean(allTokens) };
}

function modelSignals(sentNll, meanNll) {
  const ppl = Math.exp(meanNll);
  const valid = sentNll.filter(x => x !== null).map(Math.exp);
  const burst = cv(valid);
  return [
    {
      id: 'ppl', name: 'Predictable wording', weight: 2.6,
      value: clamp((95 - ppl) / 65),
      detail: `The language model found this text ${ppl < 45 ? 'very' : ppl < 75 ? 'fairly' : 'not very'} predictable (perplexity ${ppl.toFixed(0)}). AI text usually scores 15–45; human writing often 60 or more.`,
    },
    {
      id: 'burst', name: 'Steady predictability', weight: 1.6,
      value: clamp((0.75 - burst) / 0.45),
      detail: `Sentence-by-sentence predictability varies by ${Math.round(burst * 100)}%. Human writing swings between plain and surprising sentences; AI text stays steady.`,
    },
  ];
}

/* ---------------- public ---------------- */

export async function analyze(doc, { deep = false, onModelProgress, onScanProgress } = {}) {
  const whole = { s: 0, e: doc.bib > 0 ? doc.bib : doc.text.length };
  const f = styleFeatures(doc, whole);
  if (f.words < 120) {
    return { tooShort: true, words: f.words, score: null, signals: [], paragraphs: [] };
  }
  const paras = doc.paragraphs.filter(p => p.e <= whole.e && p.t1 - p.t0 >= 40);
  const paraCV = paras.length >= 3 ? cv(paras.map(p => p.t1 - p.t0)) : null;
  let signals = styleSignals(f, paraCV);

  let sentScores = null;
  let allSents = sentenceTexts(doc, whole);
  // Long papers: scan an even sample of sentences so the scan stays quick.
  const LM_MAX = 320;
  if (allSents.length > LM_MAX) {
    const step = allSents.length / LM_MAX;
    allSents = Array.from({ length: LM_MAX }, (_, i) => allSents[Math.floor(i * step)]);
  }
  if (deep) {
    await loadModel(onModelProgress);
    const { nll, mean: m } = await scoreSentences(allSents, onScanProgress);
    sentScores = allSents.map((s, i) => ({ s: s.s, e: s.e, ppl: nll[i] === null ? null : Math.exp(nll[i]) }));
    signals = [...modelSignals(nll, m), ...signals];
  }
  const score = combine(signals);

  // Per-paragraph scores so the document can show where the signals concentrate.
  const paragraphs = paras.map(p => {
    const pf = styleFeatures(doc, p);
    let ps = styleSignals(pf, null).filter(x => x.id !== 'voice' || pf.words > 80);
    if (sentScores) {
      const inside = sentScores.filter(s => s.s >= p.s && s.e <= p.e && s.ppl !== null);
      if (inside.length) {
        const pm = Math.log(mean(inside.map(s => s.ppl)));
        ps = [...modelSignals(inside.map(s => Math.log(s.ppl)), pm).filter(x => x.id === 'ppl' || inside.length >= 4), ...ps];
      }
    }
    return { s: p.s, e: p.e, score: combine(ps) };
  });

  return {
    score,
    level: levelOf(score),
    words: f.words,
    deep,
    signals: signals.sort((a, b) => b.value * b.weight - a.value * a.weight),
    paragraphs,
    sentences: sentScores,
  };
}

export function quickScore(doc) {
  const whole = { s: 0, e: doc.bib > 0 ? doc.bib : doc.text.length };
  const f = styleFeatures(doc, whole);
  if (f.words < 120) return null;
  const paras = doc.paragraphs.filter(p => p.e <= whole.e && p.t1 - p.t0 >= 40);
  return combine(styleSignals(f, paras.length >= 3 ? cv(paras.map(p => p.t1 - p.t0)) : null));
}
