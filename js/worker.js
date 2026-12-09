// Background thread for the heavy comparison work, so large papers and
// big classes don't freeze the page.
import { prepareDoc, prepareSource, compare, pairOverlap } from './similarity.js';
import { quickScore } from './ai.js';

const inWorker = typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope;

export const tasks = {
  prepare({ text, opts }) {
    return prepareDoc(text, opts);
  },
  compare({ doc, sources, minWords }) {
    const prepared = sources.map(prepareSource);
    return { sources: prepared, result: compare(doc, prepared, { minWords }) };
  },
  batch({ papers, others, minWords }) {
    const all = [...papers, ...others].map(p => ({ ...p, doc: prepareDoc(p.text, { exQuotes: true, exBib: true }) }));
    const n = papers.length;
    const pairs = [];
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const ab = pairOverlap(all[i].doc, all[j].doc, minWords), ba = pairOverlap(all[j].doc, all[i].doc, minWords);
        if (!ab.shared && !ba.shared) continue;
        pairs.push({ a: i, b: j, abRuns: ab.runs, baRuns: ba.runs, ratio: Math.max(ab.ratio, ba.ratio), longest: Math.max(ab.longest, ba.longest) });
      }
      if (inWorker) self.postMessage({ progress: (i + 1) / n });
    }
    const docs = all.slice(0, n).map(p => ({ words: p.doc.tokens.length, ai: quickScore(p.doc) }));
    return { pairs: pairs.sort((x, y) => y.ratio - x.ratio), docs, names: all.map(p => ({ name: p.name, lib: !!p.lib })) };
  },
};

if (inWorker) {
  self.onmessage = e => {
    const { id, type, payload } = e.data;
    try {
      self.postMessage({ id, ok: true, value: tasks[type](payload) });
    } catch (err) {
      self.postMessage({ id, ok: false, error: String(err?.message || err) });
    }
  };
}
