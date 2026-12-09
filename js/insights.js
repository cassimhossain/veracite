// Dashboard panels shared by the overview and each assignment's Insights tab.
import { escapeHtml } from './text.js';

const DAY = 86400000;
export const FLAG_LABELS = {
  homoglyph: 'Look-alike letters', invisible: 'Invisible characters', spaces: 'Unusual spaces', tortured: 'Paraphrasing-tool phrases',
  chat: 'AI chat leftovers', quotes: 'Mostly quotations', shift: 'Sudden style changes', refs: 'Unverified references',
  cites: 'Citations missing from list', 'hidden-text': 'Hidden text', images: 'Images in document', 'image-pages': 'Image-only pages',
  nocites: 'No references',
};
const pct = x => `${Math.round(x * 100)}%`;
const mean = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
export const serious = s => (s.summary?.flags || []).filter(f => f.severity !== 'info');

/**
 * @param {object[]} subs  checked submissions (with summary)
 * @param {object} ctx  { scope: 'all'|'one', assignmentName: id=>name, link: sub=>href }
 */
export function insightsHtml(subs, ctx) {
  const done = subs.filter(s => s.summary);
  if (!done.length) {
    return `<div class="card empty-state"><h2>Nothing checked yet</h2><p>Scores, trends and the papers that need a closer look appear here once submissions are checked.</p></div>`;
  }
  const now = Date.now();
  const recent = done.filter(s => s.submitted >= now - 30 * DAY);
  const prior = done.filter(s => s.submitted < now - 30 * DAY && s.submitted >= now - 60 * DAY);
  const sims = done.map(s => s.summary.sim);
  const ais = done.map(s => s.summary.ai).filter(x => x !== null);
  const aiHigh = ais.filter(x => x >= 0.4).length;
  const flagged = done.filter(s => serious(s).length).length;
  const simDelta = prior.length && recent.length ? mean(recent.map(s => s.summary.sim)) - mean(prior.map(s => s.summary.sim)) : null;

  const kpis = `
  <div class="kpis">
    <div class="card kpi"><div class="l">Submissions checked</div><div class="v">${done.length}</div><div class="d">${recent.length} in the last 30 days</div></div>
    <div class="card kpi"><div class="l">Average similarity</div><div class="v">${pct(mean(sims))}</div>
      <div class="d ${simDelta === null ? '' : simDelta > 0.02 ? 'bad' : simDelta < -0.02 ? 'good' : ''}">${simDelta === null ? `Highest ${pct(Math.max(...sims))}` : `${simDelta >= 0 ? 'Up' : 'Down'} ${Math.abs(Math.round(simDelta * 100))} points on the month before`}</div></div>
    <div class="card kpi"><div class="l">Likely AI writing</div><div class="v">${aiHigh}</div><div class="d">${ais.length ? `${pct(aiHigh / ais.length)} of submissions scored 40% or more` : 'No AI scores yet'}</div></div>
    <div class="card kpi"><div class="l">With integrity flags</div><div class="v">${flagged}</div><div class="d">${pct(flagged / done.length)} of submissions</div></div>
  </div>`;

  const trend = `<div class="card panel"><div class="panel-h"><h2>Scores over time</h2>
      <div class="legend"><span><i style="background:#e0b021"></i>Similarity</span><span><i style="background:#8f74f5"></i>AI writing</span></div></div>
      <div class="chart">${trendSvg(done)}</div></div>`;

  const attention = done
    .map(s => ({ s, w: s.summary.sim * 1.2 + (s.summary.ai ?? 0) + serious(s).length * 0.25 + (serious(s).some(f => f.severity === 'high') ? 0.4 : 0) }))
    .filter(x => x.s.summary.sim >= 0.25 || (x.s.summary.ai ?? 0) >= 0.4 || serious(x.s).some(f => f.severity === 'high'))
    .sort((a, b) => b.w - a.w).slice(0, 6);
  const attentionPanel = `<div class="card panel"><div class="panel-h"><h2>Needs a closer look</h2><span class="muted">${attention.length ? 'Highest combined scores' : ''}</span></div>
    ${attention.length ? `<ul class="attention">${attention.map(({ s }) => `<li>
      <a class="t" href="${ctx.link(s, 'similarity')}">${escapeHtml(s.student || s.title)}</a>
      <span class="why">${escapeHtml(whyText(s, ctx))}</span>
      <span class="pills">${simPill(s.summary.sim, ctx.link(s, 'similarity'))}${aiPill(s.summary.ai, ctx.link(s, 'ai'))}</span></li>`).join('')}</ul>`
      : '<p class="empty-sm">No submission has high similarity, a high AI score or a serious flag.</p>'}</div>`;

  const dist = `<div class="card panel"><div class="panel-h"><h2>Similarity spread</h2></div>${distHtml([
    ['0–14%', sims.filter(x => x < 0.15).length, '#cfe0ff'], ['15–24%', sims.filter(x => x >= 0.15 && x < 0.25).length, '#ffe48f'],
    ['25–49%', sims.filter(x => x >= 0.25 && x < 0.5).length, '#ffc58f'], ['50% +', sims.filter(x => x >= 0.5).length, '#ff9c8f'],
  ], done.length)}
    <div class="panel-h" style="margin-top:22px"><h2>AI writing spread</h2></div>${distHtml([
    ['Few signs', ais.filter(x => x < 0.4).length, '#e6e0ff'], ['Some', ais.filter(x => x >= 0.4 && x < 0.7).length, '#c9bbff'],
    ['Strong', ais.filter(x => x >= 0.7).length, '#9d86f7'],
  ], Math.max(1, ais.length))}</div>`;

  const tally = {};
  for (const s of done) for (const f of new Set(serious(s).map(f => f.id))) tally[f] = (tally[f] || 0) + 1;
  const tl = Object.entries(tally).sort((a, b) => b[1] - a[1]).slice(0, 7);
  const flagsPanel = `<div class="card panel"><div class="panel-h"><h2>Most common flags</h2></div>${tl.length
    ? `<ul class="bars flags">${tl.map(([id, n]) => `<li><span>${escapeHtml(FLAG_LABELS[id] || id)}</span><span class="n">${n}</span><span class="track"><span style="width:${(n / tl[0][1]) * 100}%"></span></span></li>`).join('')}</ul>`
    : '<p class="empty-sm">No integrity flags so far.</p>'}</div>`;

  const srcMap = new Map();
  for (const s of done) for (const src of s.summary.sources || []) {
    if (src.kind === 'Classmate’s submission' || src.kind === 'Earlier submission') continue;
    const k = src.url || src.title;
    const e = srcMap.get(k) || { ...src, n: 0 };
    e.n++;
    srcMap.set(k, e);
  }
  const ts = [...srcMap.values()].sort((a, b) => b.n - a.n).slice(0, 7);
  const srcPanel = `<div class="card panel"><div class="panel-h"><h2>Most-matched sources</h2></div>${ts.length
    ? `<ul class="bars srcs">${ts.map(t => `<li>${t.url ? `<a href="${escapeHtml(t.url)}" target="_blank" rel="noopener">${escapeHtml(t.title)}</a>` : `<span>${escapeHtml(t.title)}</span>`}<span class="n">${t.n}</span><span class="track"><span style="width:${(t.n / ts[0].n) * 100}%"></span></span></li>`).join('')}</ul>`
    : '<p class="empty-sm">No matching sources so far.</p>'}</div>`;

  let byStudent = '';
  if (ctx.scope === 'one') {
    byStudent = `<div class="card panel" style="margin-bottom:18px"><div class="panel-h"><h2>Scores by student</h2>
      <div class="legend"><span><i style="background:var(--sim)"></i>Similarity</span><span><i style="background:var(--ai)"></i>AI writing</span></div></div>
      <div class="chart">${studentSvg(done, ctx)}</div></div>`;
  }

  return `${kpis}<div class="grid2">${trend}${attentionPanel}</div>${byStudent}<div class="grid3">${dist}${flagsPanel}${srcPanel}</div>`;
}

function whyText(s, ctx) {
  const bits = [];
  if (s.summary.sim >= 0.25) bits.push(`${pct(s.summary.sim)} matching text`);
  if ((s.summary.ai ?? 0) >= 0.4) bits.push(`${(s.summary.ai >= 0.7 ? 'strong' : 'some')} AI signs`);
  const hi = serious(s).filter(f => f.severity === 'high');
  if (hi.length) bits.push(hi.map(f => (FLAG_LABELS[f.id] || f.title).toLowerCase()).slice(0, 2).join(', '));
  const where = ctx.scope === 'all' ? ctx.assignmentName(s.aid) : s.title;
  return `${where ? `${where}: ` : ''}${bits.join(', ')}`;
}

export function simClass(x) { return x < 0.15 ? 's0' : x < 0.25 ? 's1' : x < 0.5 ? 's2' : 's3'; }
export function simPill(x, href) {
  if (x === null || x === undefined) return '<span class="pill none">–</span>';
  return `<a class="pill ${simClass(x)}" href="${href}" title="Similarity report">${pct(x)}</a>`;
}
export function aiPill(x, href) {
  if (x === null || x === undefined) return '<span class="pill none" title="Too short to score">–</span>';
  return `<a class="pill ai${x >= 0.7 ? ' hi' : ''}" href="${href}" title="AI writing report">${pct(x)}</a>`;
}
export function flagPill(flags, href) {
  const ser = flags.filter(f => f.severity !== 'info');
  if (!ser.length) return `<a class="pill f0" href="${href}" title="No serious flags">0</a>`;
  const hi = ser.some(f => f.severity === 'high');
  return `<a class="pill ${hi ? 'f2' : 'f1'}" href="${href}" title="${escapeHtml(ser.map(f => f.title).join('\n'))}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 1.5v13h1.5V9.5h8l-2-3.5 2-3.5h-8V1.5z"/></svg>${ser.length}</a>`;
}

function distHtml(rows, total) {
  return `<div class="dist">${rows.map(([l, n, c]) => `<div class="row"><span>${l}</span><span class="track"><span style="width:${(n / total) * 100}%;background:${c}"></span></span><span class="n">${n}</span></div>`).join('')}</div>`;
}

function trendSvg(done) {
  const now = Date.now();
  const first = Math.min(...done.map(s => s.submitted));
  const spanDays = (now - first) / DAY;
  const daily = spanDays < 21;
  const n = daily ? Math.max(7, Math.ceil(spanDays) + 1) : Math.min(12, Math.ceil(spanDays / 7) + 1);
  const unit = daily ? DAY : 7 * DAY;
  const end = new Date(); end.setHours(23, 59, 59, 999);
  const buckets = Array.from({ length: n }, (_, i) => ({ start: end.getTime() - (n - i) * unit, sims: [], ais: [] }));
  for (const s of done) {
    const i = Math.floor((s.submitted - (end.getTime() - n * unit)) / unit);
    if (i < 0 || i >= n) continue;
    buckets[i].sims.push(s.summary.sim);
    if (s.summary.ai !== null) buckets[i].ais.push(s.summary.ai);
  }
  const W = 640, H = 220, L = 34, R = 8, T = 10, B = 26;
  const cw = (W - L - R) / n;
  const y = v => T + (1 - v) * (H - T - B);
  const x = i => L + cw * (i + 0.5);
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Average similarity and AI writing scores over time">`;
  for (const v of [0, 0.25, 0.5, 0.75, 1]) svg += `<line class="gl" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${v * 100}%</text>`;
  const step = Math.ceil(n / 8);
  buckets.forEach((b, i) => {
    if (i % step !== 0 && i !== n - 1) return;
    const d = new Date(b.start + unit);
    svg += `<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</text>`;
  });
  for (const [key, cls] of [['sims', 'sim'], ['ais', 'ai']]) {
    const pts = buckets.map((b, i) => (b[key].length ? [x(i), y(mean(b[key])), b[key].length, mean(b[key])] : null)).filter(Boolean);
    if (pts.length > 1) svg += `<polyline class="line-${cls}" points="${pts.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')}"/>`;
    for (const p of pts) svg += `<circle class="dot-${cls}" cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="4"><title>${cls === 'sim' ? 'Similarity' : 'AI writing'} ${pct(p[3])} average over ${p[2]} submission${p[2] === 1 ? '' : 's'}</title></circle>`;
  }
  return svg + '</svg>';
}

function studentSvg(done, ctx) {
  const rows = [...done].sort((a, b) => Math.max(b.summary.sim, b.summary.ai ?? 0) - Math.max(a.summary.sim, a.summary.ai ?? 0)).slice(0, 30);
  const W = 720, rowH = 30, L = 170, R = 44, T = 4;
  const H = T + rows.length * rowH + 22;
  const bw = W - L - R;
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Similarity and AI writing score for each student">`;
  for (const v of [0, 0.25, 0.5, 0.75, 1]) {
    const gx = L + v * bw;
    svg += `<line class="gl" x1="${gx}" x2="${gx}" y1="${T}" y2="${H - 20}"/><text x="${gx}" y="${H - 6}" text-anchor="middle">${v * 100}%</text>`;
  }
  rows.forEach((s, i) => {
    const y0 = T + i * rowH;
    const name = s.student || s.title || 'Untitled';
    svg += `<a href="${ctx.link(s, 'similarity')}"><text x="${L - 10}" y="${y0 + 18}" text-anchor="end" style="font-size:12px;fill:var(--ink-2)">${escapeHtml(name.length > 24 ? name.slice(0, 23) + '…' : name)}</text></a>`;
    svg += `<rect x="${L}" y="${y0 + 6}" width="${Math.max(2, s.summary.sim * bw)}" height="8" rx="2" fill="var(--sim)"><title>Similarity ${pct(s.summary.sim)}</title></rect>`;
    if (s.summary.ai !== null) svg += `<rect x="${L}" y="${y0 + 16}" width="${Math.max(2, s.summary.ai * bw)}" height="8" rx="2" fill="var(--ai)"><title>AI writing ${pct(s.summary.ai)}</title></rect>`;
    svg += `<text x="${L + Math.max(s.summary.sim, s.summary.ai ?? 0) * bw + 6}" y="${y0 + 19}" style="font-size:11px">${pct(s.summary.sim)} / ${s.summary.ai === null ? '–' : pct(s.summary.ai)}</text>`;
  });
  return svg + '</svg>';
}
