// Runs every check on one submission and returns a storable report.
import { sourceExcerpt } from './similarity.js';
import { findSources } from './sources.js';
import { analyze } from './ai.js';
import { computeFlags } from './flags.js';
import { checkCitations, citationFlags } from './citations.js';

let worker, wid = 0;
const pending = new Map();
function getWorker() {
  if (worker !== undefined) return worker;
  try {
    worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = e => {
      const { id, ok, value, error } = e.data;
      if (id === undefined) return;
      const p = pending.get(id);
      if (!p) return;
      pending.delete(id);
      ok ? p.resolve(value) : p.reject(new Error(error));
    };
    worker.onerror = () => {
      worker = null;
      const waiting = [...pending.values()];
      pending.clear();
      for (const p of waiting) runInline(p.type, p.payload).then(p.resolve, p.reject);
    };
  } catch { worker = null; }
  return worker;
}
async function runInline(type, payload) {
  const { tasks } = await import('./worker.js');
  return tasks[type](payload);
}
export function runTask(type, payload) {
  const w = getWorker();
  if (!w) return runInline(type, payload);
  return new Promise((resolve, reject) => {
    const id = ++wid;
    pending.set(id, { resolve, reject, type, payload });
    w.postMessage({ id, type, payload });
  });
}

function findSnippets(text, snippets) {
  const out = [];
  for (const sn of snippets || []) {
    const i = text.indexOf(sn);
    if (i >= 0) out.push({ s: i, e: i + sn.length });
  }
  return out;
}

/**
 * @param {object} p
 * @param {string} p.text
 * @param {object[]} p.extractFlags  flags found while reading the file
 * @param {{id,student,title,text}[]} p.peers  other submissions to compare with
 * @param {object} p.opts  check options
 * @param {object} p.settings  Google key etc.
 * @param {(fraction:number, label:string)=>void} p.onProgress
 */
export async function checkSubmission({ text, extractFlags = [], peers = [], opts, settings, onProgress, signal }) {
  const started = performance.now();
  const step = (f, label) => onProgress?.(f, label);
  step(0.03, 'Reading');
  const doc = await runTask('prepare', { text, opts: { exQuotes: opts.exQuotes, exBib: opts.exBib } });

  const refsP = opts.refs
    ? checkCitations(text, { signal }).catch(e => { if (e.name === 'AbortError') throw e; return null; })
    : Promise.resolve(null);

  step(0.1, 'Searching sources');
  const found = await findSources(doc, { ...opts, depth: Number(settings.depth) || 14, gKey: settings.gKey, gCx: settings.gCx, signal }, (id, status) => {
    if (status === 'done') step(id === 'wiki' ? 0.25 : id === 'academic' ? 0.4 : 0.45, 'Searching sources');
  });
  if (signal?.aborted) throw new DOMException('Stopped', 'AbortError');
  let sources = found.sources;
  if (opts.peers && peers.length) {
    sources = sources.concat(peers.map(p => ({
      title: p.student ? `${p.student}: ${p.title}` : p.title, url: '', kind: p.sameAssignment ? 'Classmate’s submission' : 'Earlier submission', text: p.text, subId: p.id,
    })));
  }
  step(0.5, 'Comparing');
  const cmp = await runTask('compare', { doc, sources, minWords: opts.minWords });

  let ai = null;
  if (opts.aiStyle || opts.aiDeep) {
    step(0.6, opts.aiDeep ? 'Loading AI model' : 'Reading style');
    try {
      ai = await analyze(doc, {
        deep: opts.aiDeep,
        onModelProgress: p => step(0.6 + p * 0.15, 'Downloading AI model'),
        onScanProgress: p => step(0.75 + p * 0.15, 'Scanning for AI writing'),
      });
    } catch (e) {
      console.error(e);
      ai = await analyze(doc, { deep: false });
      ai.modelFailed = true;
    }
  }

  step(0.92, 'Verifying references');
  const citations = await refsP;
  let flags = [];
  if (opts.flags) {
    const fileFlags = extractFlags.map(f => ({ ...f, ranges: f.find ? findSnippets(text, f.find) : (f.ranges || []) }));
    flags = computeFlags(text, { extractFlags: fileFlags, doc, ai });
  }
  if (opts.refs) flags = flags.concat(citationFlags(citations));
  const order = { high: 0, medium: 1, info: 2 };
  flags.sort((a, b) => order[a.severity] - order[b.severity]);

  // Keep only what the report needs; source texts are too big to store.
  const used = new Map();
  const stats = cmp.result.stats.filter(s => s.words > 0).sort((a, b) => b.words - a.words);
  const srcOut = stats.map((s, rank) => {
    used.set(s.si, rank);
    const src = cmp.sources[s.si];
    return { title: src.title, url: src.url || '', kind: src.kind, subId: src.subId || null, pct: s.pct, words: s.words };
  });
  const spans = cmp.result.spans.map(sp => ({
    s: sp.s, e: sp.e, kind: sp.kind, words: sp.t1 - sp.t0, src: used.get(sp.si),
    excerpt: sourceExcerpt(doc, sp, cmp.sources[sp.si]),
  }));

  const excluded = [];
  for (let i = 0; i < doc.tokens.length;) {
    if (!doc.excluded[i]) { i++; continue; }
    let j = i;
    while (j + 1 < doc.tokens.length && doc.excluded[j + 1]) j++;
    excluded.push({ s: doc.tokens[i].s, e: doc.tokens[j].e });
    i = j + 1;
  }

  step(1, 'Done');
  return {
    date: Date.now(), seconds: (performance.now() - started) / 1000, words: doc.tokens.length, opts,
    similarity: { score: cmp.result.score, sources: srcOut, spans, excluded },
    ai: ai && {
      tooShort: !!ai.tooShort, words: ai.words, score: ai.score, level: ai.level, deep: !!ai.deep, modelFailed: !!ai.modelFailed,
      signals: ai.signals || [], paragraphs: ai.paragraphs || [],
      hot: (ai.sentences || []).filter(s => s.ppl !== null && s.ppl < 30).map(s => ({ s: s.s, e: s.e })),
    },
    flags,
    citations: citations && { entries: citations.entries.map(({ text, s, e, status, note, url }) => ({ text, s, e, status, note, url })), cites: citations.cites },
    searched: {
      kinds: [opts.wiki && 'Wikipedia', opts.academic && 'OpenAlex academic papers', opts.web && found.notes.every(n => !/Google/.test(n)) && 'the web (Google)', opts.peers && peers.length && `${peers.length} other submission${peers.length === 1 ? '' : 's'}`].filter(Boolean),
      queries: found.queries, notes: found.notes,
    },
  };
}

export function summarize(report) {
  return {
    sim: report.similarity.score,
    ai: report.ai && !report.ai.tooShort ? report.ai.score : null,
    deep: !!report.ai?.deep,
    flags: report.flags.map(f => ({ id: f.id, title: f.title, severity: f.severity })),
    sources: report.similarity.sources.slice(0, 5).map(s => ({ title: s.title, url: s.url, kind: s.kind, pct: s.pct })),
  };
}
