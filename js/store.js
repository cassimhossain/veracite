// Assignments and submissions, kept in IndexedDB in this browser.
// Light records live in two lists; texts, original files and full reports
// are stored under their own keys so lists stay fast.
import { dbGet, dbSet, dbDel } from './db.js';

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

export const DEFAULT_CHECK = {
  wiki: true, academic: true, web: false, peers: true, allAssignments: true,
  aiStyle: true, aiDeep: false, flags: true, refs: true,
  exQuotes: true, exBib: true, minWords: 8,
};

export const data = { assignments: [], subs: [] };

export async function loadAll() {
  [data.assignments, data.subs] = await Promise.all([dbGet('assignments', []), dbGet('subs', [])]);
  // Submissions left mid-check when the page closed.
  for (const s of data.subs) if (s.status === 'checking' || s.status === 'queued') s.status = 'stopped';
}

let saveTimer = null;
export function saveLists() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    dbSet('assignments', data.assignments);
    dbSet('subs', data.subs.map(({ progress, progressText, ...rest }) => rest));
  }, 150);
}

export function createAssignment(name) {
  const a = { id: uid(), name: name || 'Untitled assignment', created: Date.now(), check: { ...DEFAULT_CHECK } };
  data.assignments.unshift(a);
  saveLists();
  return a;
}
export function getAssignment(id) { return data.assignments.find(a => a.id === id); }
export function subsOf(aid) { return data.subs.filter(s => s.aid === aid); }
export function getSub(id) { return data.subs.find(s => s.id === id); }

export async function addSubmission({ aid, student, title, fileName, size, kind, text, blob }) {
  const s = { id: uid(), aid, student, title, fileName, size, kind, submitted: Date.now(), status: 'queued', words: 0, summary: null };
  data.subs.unshift(s);
  await Promise.all([dbSet('text:' + s.id, text), blob ? dbSet('file:' + s.id, blob) : null]);
  saveLists();
  return s;
}
export const getText = id => dbGet('text:' + id, '');
export const saveText = (id, t) => dbSet('text:' + id, t);
export const getFile = id => dbGet('file:' + id, null);
export const getReport = id => dbGet('report:' + id, null);
export const saveReport = (id, r) => dbSet('report:' + id, r);
export const getExtractFlags = id => dbGet('xflags:' + id, []);
export const saveExtractFlags = (id, f) => dbSet('xflags:' + id, f);

export async function deleteSubmission(id) {
  data.subs = data.subs.filter(s => s.id !== id);
  await Promise.all(['text:', 'file:', 'report:', 'xflags:'].map(k => dbDel(k + id)));
  saveLists();
}
export async function deleteAssignment(id) {
  const ids = subsOf(id).map(s => s.id);
  data.assignments = data.assignments.filter(a => a.id !== id);
  for (const sid of ids) await deleteSubmission(sid);
  saveLists();
}
