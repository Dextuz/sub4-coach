/**
 * Datenschicht: Plan und Protokolle liegen als JSON-Dateien im privaten Repo (Branch „coach“, Ordner db/<sammlung>/<id>.json),
 * Garmin-Daten im Branch „daten“. Alles wird auf dem Gerät zwischengespeichert, Änderungen landen zuerst in einer
 * Warteschlange. So funktioniert die App auch offline und überträgt später.
 */
(() => {
'use strict';
const C = window.COACH_CONFIG;
const API = 'https://api.github.com';
const REPO = `/repos/${C.owner}/${C.repo}`;
const TOKEN_KEY = 'coach-token';

let token = null;
try { token = localStorage.getItem(TOKEN_KEY); } catch {}
let docs = new Map();      // pfad -> {data, oid}, Stand auf GitHub
let view = new Map();      // pfad -> data, inklusive noch nicht übertragener Änderungen
let outbox = [];           // {key, op, path, data}
let head = null, liveHead = null, live = {};
let ready = false;         // erster Stand (Gerät oder GitHub) ist da
const status = { state: 'start', pending: 0, lastPull: null, error: null };
const listeners = new Set(), statusListeners = new Set();

/* ---------- Speicher auf dem Gerät ---------- */
let idb = null;
const openDb = () => new Promise((ok) => {
  try {
    const r = indexedDB.open('coach', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('outbox', { autoIncrement: true }); };
    r.onsuccess = () => ok(r.result);
    r.onerror = r.onblocked = () => ok(null);
  } catch { ok(null); }
});
function tx(store, mode, fn, opt) {
  return new Promise((ok, no) => {
    if (!idb) return ok(undefined);
    const t = idb.transaction(store, mode, opt), req = fn(t.objectStore(store));
    t.oncomplete = () => ok(req?.result);
    t.onerror = t.onabort = () => no(t.error || new Error('Speicher auf dem Gerät nicht verfügbar'));
  });
}
let memKey = 0;
/* Der Schlüssel liegt doppelt: iOS schreibt localStorage verzögert auf die Platte und kann ihn beim schnellen Schließen verlieren. */
async function saveToken(t) {
  try { localStorage.setItem(TOKEN_KEY, t); } catch {}
  await tx('kv', 'readwrite', (s) => s.put(t, 'token'), { durability: 'strict' }).catch(() => {});
}
async function loadToken() {
  const kept = await tx('kv', 'readonly', (s) => s.get('token')).catch(() => null);
  const t = token || kept || null;
  if (t && (t !== kept || t !== token)) await saveToken(t);
  token = t;
}
const saveCache = () => tx('kv', 'readwrite', (s) => s.put({ docs: [...docs], head, live, liveHead, lastPull: status.lastPull }, 'cache')).catch(() => {});
async function loadCache() {
  const c = await tx('kv', 'readonly', (s) => s.get('cache')).catch(() => null);
  if (c) { docs = new Map(c.docs); head = c.head; live = c.live || {}; liveHead = c.liveHead; status.lastPull = c.lastPull; ready = docs.size > 0; }
  if (idb) await new Promise((ok) => {
    const cur = idb.transaction('outbox').objectStore('outbox').openCursor();
    cur.onsuccess = () => { const r = cur.result; if (!r) return ok(); outbox.push({ ...r.value, key: r.key }); r.continue(); };
    cur.onerror = () => ok();
  });
}

/* ---------- Änderungen anwenden ---------- */
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const plain = (v) => v && typeof v === 'object' && !Array.isArray(v);
function merge(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = plain(v) && plain(out[k]) ? merge(out[k], v) : v;
  return out;
}
/** Ändert nur einzelne Einträge, damit sich Chat und Schnelleintrag nicht gegenseitig überschreiben. */
function edit(cur, d) {
  const out = merge({ ...(d.base || {}), ...(cur || {}) }, d.merge || {});
  for (const k of d.unset || []) delete out[k];
  for (const [k, ids] of Object.entries(d.pull || {})) out[k] = (out[k] || []).filter((x) => !ids.includes(x.id));
  for (const [k, items] of Object.entries(d.push || {})) { const have = new Set((out[k] || []).map((x) => x.id)); out[k] = [...(out[k] || []), ...items.filter((x) => !have.has(x.id))]; }
  return out;
}
const applyOp = (cur, op) => (op.op === 'edit' ? edit(cur, op.data) : op.op === 'set' ? op.data : op.op === 'delete' ? undefined : cur === undefined ? undefined : merge(cur, op.data));
function rebuild() {
  view = new Map([...docs].map(([p, d]) => [p, d.data]));
  for (const op of outbox) { const n = applyOp(view.get(op.path), op); if (n === undefined) view.delete(op.path); else view.set(op.path, n); }
  status.pending = outbox.length;
}
function setStatus(patch) { Object.assign(status, patch); for (const f of statusListeners) f(status); }
function emit(cols) { if (ready) for (const l of listeners) if (!cols || cols.has(l.col)) l.fire(); }
const colOf = (p) => p.slice(0, p.lastIndexOf('/'));

/* ---------- GitHub ---------- */
class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }
async function api(path, { method = 'GET', body, raw } = {}) {
  let res;
  try {
    res = await fetch(API + path, {
      method, cache: 'no-store', signal: AbortSignal.timeout(25000),
      headers: { accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', authorization: `Bearer ${token}`, 'x-github-api-version': '2022-11-28', ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch { throw new ApiError(0, 'Keine Verbindung zu GitHub'); }
  if (!res.ok) { const j = await res.json().catch(() => ({})); throw new ApiError(res.status, j.message || `GitHub meldet Fehler ${res.status}`); }
  if (res.status === 204) return null;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}
const branchHead = async (b) => { try { return (await api(`${REPO}/git/ref/heads/${b}`)).object.sha; } catch (e) { if (e.status === 404) return null; throw e; } };
const file = (name, ref) => api(`${REPO}/contents/${name}?ref=${ref}`, { raw: true });
async function pool(items, n, fn) {
  const q = [...items];
  await Promise.all(Array.from({ length: Math.min(n, q.length) }, async () => { while (q.length) await fn(q.shift()); }));
}
const serialize = (d) => JSON.stringify(d, null, 1) + '\n';
async function blobSha(text) {
  const b = new TextEncoder().encode(text), h = new TextEncoder().encode(`blob ${b.length}\0`);
  const all = new Uint8Array(h.length + b.length); all.set(h); all.set(b, h.length);
  return [...new Uint8Array(await crypto.subtle.digest('SHA-1', all))].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** Holt den neuesten Stand des Plans. Lädt nur Dateien, die sich geändert haben. */
async function pull() {
  const h = await branchHead(C.branch);
  if (!h) throw new ApiError(404, `Im Repo ${C.repo} fehlt der Branch „${C.branch}“ mit deinen Plandaten.`);
  if (h === head) return false;
  const tree = await api(`${REPO}/git/trees/${h}?recursive=1`);
  if (tree.truncated) throw new ApiError(500, 'Zu viele Dateien im Repo');
  const files = tree.tree.filter((e) => e.type === 'blob' && e.path.startsWith('db/') && e.path.endsWith('.json')).map((e) => ({ path: e.path.slice(3, -5), oid: e.sha }));
  const byOid = new Map([...docs.values()].map((d) => [d.oid, d.data]));
  if (files.filter((f) => !byOid.has(f.oid)).length > 20) {
    // Erster Start: alles auf einmal aus dem Paket holen, statt hunderte Dateien einzeln.
    try { const b = await file('coach-paket.json', C.live); for (const d of b.docs || []) byOid.set(d.oid, d.data); } catch (e) { if (e.status !== 404) throw e; }
  }
  await pool([...new Set(files.filter((f) => !byOid.has(f.oid)).map((f) => f.oid))], 8, async (oid) => {
    try { byOid.set(oid, await api(`${REPO}/git/blobs/${oid}`, { raw: true })); }
    catch (e) { if (e.status !== undefined) throw e; } // Kaputte Datei: alte Fassung behalten, statt die ganze App zu blockieren.
  });
  const old = docs; docs = new Map();
  for (const f of files) { const data = byOid.get(f.oid) ?? old.get(f.path)?.data; if (data) docs.set(f.path, { oid: f.oid, data }); }
  head = h;
  return true;
}
async function pullLive() {
  const h = await branchHead(C.live);
  if (!h || h === liveHead) return false;
  const [latest, all] = await Promise.all([file('latest.json', h), file('activities.json', h)]);
  live = { latest, items: all.items || [] }; liveHead = h;
  return true;
}

let running = null, again = false, retryT = 0;
/** Ein Durchlauf nach dem anderen: übertragen, dann neu laden. */
function sync() {
  if (!token) return Promise.resolve();
  if (running) { again = true; return running; }
  running = (async () => {
    try {
      do {
        again = false;
        setStatus({ state: 'sync' });
        const c = outbox.length ? await push() : false;
        const a = await pull(), b = await pullLive(), first = !ready;
        ready = true;
        if (a) rebuild();
        status.lastPull = new Date().toISOString();
        if (a || b || c || first) emit();
        saveCache();
      } while (again);
      setStatus({ state: 'ok', error: null });
    } catch (e) {
      // Kam währenddessen ein neuer Auftrag (z. B. Internet wieder da), sofort noch einmal, sonst gleich wieder versuchen.
      clearTimeout(retryT); if (e.status !== 401) retryT = setTimeout(sync, again ? 300 : 15000);
      const state = e.status === 0 ? 'offline' : e.status === 401 ? 'auth' : 'fehler';
      setStatus({ state, error: e.status === 401 ? 'Der Zugangsschlüssel ist abgelaufen oder ungültig.' : e.message });
    } finally { running = null; }
  })();
  return running;
}
/** Überträgt die Warteschlange. Liefert true, wenn dabei fremde Änderungen dazukamen. */
async function push() {
  let pulled = false;
  for (let i = 0; i < 6 && outbox.length; i++) {
    if (i || !head) pulled = (await pull()) || pulled;
    const ops = [...outbox], next = new Map();
    for (const op of ops) next.set(op.path, applyOp(next.has(op.path) ? next.get(op.path) : docs.get(op.path)?.data, op));
    const tree = [], done = [];
    for (const [path, data] of next) {
      const f = { path: `db/${path}.json`, mode: '100644', type: 'blob' };
      if (data === undefined) { if (docs.has(path)) { tree.push({ ...f, sha: null }); done.push([path, null]); } continue; }
      const text = serialize(data), oid = await blobSha(text);
      if (docs.get(path)?.oid === oid) continue;
      tree.push({ ...f, content: text }); done.push([path, { oid, data: clone(data) }]);
    }
    if (tree.length) {
      const base = (await api(`${REPO}/git/commits/${head}`)).tree.sha;
      const t = await api(`${REPO}/git/trees`, { method: 'POST', body: { base_tree: base, tree } });
      const names = done.map(([p]) => p);
      const c = await api(`${REPO}/git/commits`, { method: 'POST', body: { message: `App: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` und ${names.length - 3} weitere` : ''}`, tree: t.sha, parents: [head] } });
      try { await api(`${REPO}/git/refs/heads/${C.branch}`, { method: 'PATCH', body: { sha: c.sha, force: false } }); }
      catch (e) { if (e.status === 422 || e.status === 409) continue; throw e; } // Jemand war schneller: neu laden und noch einmal anwenden.
      head = c.sha;
      for (const [p, d] of done) if (d) docs.set(p, d); else docs.delete(p);
    }
    const keys = new Set(ops.map((o) => o.key));
    outbox = outbox.filter((o) => !keys.has(o.key));
    await tx('outbox', 'readwrite', (s) => { for (const k of keys) if (typeof k === 'number' && k > 0) s.delete(k); }).catch(() => {});
    rebuild(); setStatus({}); await saveCache();
  }
  if (outbox.length) throw new ApiError(409, 'Übertragen hat nicht geklappt, neuer Versuch folgt.');
  return pulled;
}

/* ---------- Schreiben: sofort lokal, dann übertragen ---------- */
let flushT = 0;
async function write(op, path, data) {
  if (op === 'update' && !view.has(path)) throw { code: 'invalid_argument', message: 'Dokument fehlt' };
  const o = { op, path, data: clone(data) };
  try { o.key = (await tx('outbox', 'readwrite', (s) => s.add(o))) ?? --memKey; } catch { throw { code: 'quota_exceeded', message: 'Speicher auf dem Gerät voll' }; }
  outbox.push(o); rebuild(); emit(new Set([colOf(path)])); setStatus({});
  clearTimeout(flushT); flushT = setTimeout(sync, 1200); // mehrere Haken kurz nacheinander ergeben eine Übertragung
}

/* ---------- Garmin: Live-Daten über die gespeicherten legen ---------- */
const toAct = (a) => ({ id: String(a.activity_id), name: a.name, sport: a.sport, type: a.type_key, date: a.date, dur: a.duration_min, km: a.distance_km || null, hr: a.hr_avg || null, hrmax: a.hr_max || null, pace: a.pace_min_km || null, cad: a.cadence_spm || null, pw: a.sport === 'bike' ? a.avg_power_w || null : null, np: a.sport === 'bike' ? a.normalized_power_w || null : null, te: a.aerobic_te ?? null, load: a.training_load ?? null, von: a.quelle || null, auch: a.auch || null });
function garminDocs(base) {
  const L = live.latest;
  if (!L) return base;
  const out = base.filter((d) => d.id !== 'snapshot'), snap = base.find((d) => d.id === 'snapshot')?.data || {};
  // „acts-~“ kommt zuletzt und überschreibt deshalb ältere Kopien derselben Aktivität.
  const acts = new Map(live.items.map((a) => [String(a.activity_id), a]));
  for (const a of L.activities || []) acts.set(String(a.activity_id), a);
  out.push({ id: 'acts-~', data: { items: [...acts.values()].map(toAct) } });
  const r = L.recovery || {}, m = r.schnitt_7_tage || {}, d0 = r.tage?.[0] || {}, f = L.fitness || {};
  out.push({ id: 'snapshot', data: {
    ...snap, as_of: L.stand, live_at: L.abgerufen, stored_as_of: snap.as_of || null,
    hrv: r.hrv?.length ? { normal: r.hrv[0].normal_von ? [r.hrv[0].normal_von, r.hrv[0].normal_bis] : null, weekly_avg: r.hrv[0].weekly_avg, status: r.hrv[0].status, daily: r.hrv.slice(0, 7).map((h) => ({ date: h.date, ms: h.ms, weekly_avg: h.weekly_avg })) } : snap.hrv,
    sleep: m.schlaf_h ? { avg_h: m.schlaf_h, score: m.schlaf_score ?? null } : snap.sleep,
    last_night: r.letzte_nacht || null, nights: (r.schlaf || []).slice(0, 14).map((n) => ({ date: n.date, h: n.h, score: n.score, von: n.eingeschlafen, bis: n.aufgestanden })), rhr: d0.ruhepuls ?? m.ruhepuls ?? snap.rhr ?? null, stress_avg_7d: m.stress ?? snap.stress_avg_7d ?? null,
    body_battery: d0.body_battery ? { now: d0.body_battery.jetzt, max: d0.body_battery.max, charged: d0.body_battery.geladen, drained: d0.body_battery.verbraucht } : snap.body_battery,
    vo2_run: f.vo2max_lauf?.[0]?.wert ?? snap.vo2_run ?? null, vo2_bike: f.vo2max_rad?.[0]?.wert ?? snap.vo2_bike ?? null,
    lthr: f.hf_zonen?.[0]?.lactateThresholdHeartRateUsed ?? snap.lthr ?? null, load: L.load || null, live_errors: L.fehler || null, igpsport: L.igpsport || null,
  } });
  return out;
}

/* ---------- Schnittstelle wie bisher im Dashboard ---------- */
function collDocs(col) {
  const out = [];
  for (const [p, d] of view) if (colOf(p) === col) out.push({ id: p.slice(col.length + 1), data: d });
  return (col === 'garmin' ? garminDocs(out) : out).sort((a, b) => (a.id < b.id ? -1 : 1));
}
const docRef = (path) => ({ id: path.split('/').pop(), path, set: (d) => write('set', path, d), update: (d) => write('update', path, d), edit: (d) => write('edit', path, d), delete: () => write('delete', path) });
const db = {
  doc: docRef,
  collection: (col) => ({
    path: col,
    doc: (id) => docRef(`${col}/${id}`),
    onSnapshot(next) {
      const l = { col, fire: () => next({ docs: collDocs(col).map((d) => ({ id: d.id, exists: true, data: () => d.data })) }), };
      listeners.add(l); if (ready) l.fire();
      return () => listeners.delete(l);
    },
  }),
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
window.coachStore = {
  db, status,
  onStatus(f) { statusListeners.add(f); },
  configured: () => !!token,
  sync,
  /** Öffnet den Speicher und liefert, ob dieses Gerät schon verbunden ist. */
  async open() { idb = await openDb(); await loadToken(); return !!token; },
  async start() {
    await loadCache(); rebuild(); emit(); setStatus({});
    sync();
  },
  /** Prüft den Schlüssel, bevor er gespeichert wird. */
  async connect(t) {
    t = String(t || '').trim();
    if (!t.startsWith('github_pat_')) throw new Error('Das ist kein passender Schlüssel. Er muss mit „github_pat_“ anfangen.');
    const old = token; token = t;
    try {
      const r = await api(REPO);
      if (!r.private) throw new Error(`Das Repo ${C.repo} ist öffentlich. Stell es erst auf privat.`);
      const h = await branchHead(C.branch);
      if (!h) throw new Error('Der Schlüssel passt, aber die Plandaten fehlen im Repo noch.');
      const c = await api(`${REPO}/git/commits/${h}`);
      await api(`${REPO}/git/trees`, { method: 'POST', body: { base_tree: c.tree.sha, tree: [{ path: 'db/.test', mode: '100644', type: 'blob', content: 'ok' }] } }); // legt nichts sichtbar an, prüft nur das Schreibrecht
    } catch (e) {
      token = old;
      if (e.status === 401) throw new Error('GitHub kennt diesen Schlüssel nicht. Kopier ihn noch einmal vollständig.');
      if (e.status === 404) throw new Error(`Der Schlüssel hat keinen Zugriff auf ${C.repo}. Wähl beim Erstellen genau dieses Repo aus.`);
      if (e.status === 403) throw new Error('Dem Schlüssel fehlt das Schreibrecht. Stell „Contents“ auf „Read and write“.');
      throw e;
    }
    await saveToken(t);
    navigator.storage?.persist?.().catch(() => {});
    await sync();
  },
  async signOut() {
    token = null; try { localStorage.removeItem(TOKEN_KEY); } catch {}
    docs = new Map(); view = new Map(); outbox = []; head = liveHead = null; live = {}; ready = false;
    await tx('kv', 'readwrite', (s) => s.clear()).catch(() => {}); await tx('outbox', 'readwrite', (s) => s.clear()).catch(() => {});
  },
  /** Legt ein Foto im privaten Repo ab, ohne den Verlauf aufzublähen, und liefert seine Kennung. */
  async uploadFoto(b64) { return (await api(`${REPO}/git/blobs`, { method: 'POST', body: { content: b64, encoding: 'base64' } })).sha; },
  /** Weckt den Antwort-Dienst des Essen-Chats. */
  startChat() { return api(`${REPO}/actions/workflows/${C.chat}/dispatches`, { method: 'POST', body: { ref: 'main' } }); },
  /** Startet einen frischen Garmin-Abruf in GitHub und wartet auf das Ergebnis. */
  async fetchGarmin() {
    await pullLive();
    const before = liveHead, known = new Set((live.items || []).map((a) => String(a.activity_id)));
    await api(`${REPO}/actions/workflows/${C.workflow}/dispatches`, { method: 'POST', body: { ref: 'main' } });
    for (let i = 0; i < 30; i++) {
      await sleep(5000);
      try { if (await pullLive()) break; } catch (e) { if (e.status) throw e; }
    }
    if (liveHead === before) throw new Error('Der Abruf dauert länger als sonst. Schau in ein paar Minuten noch einmal.');
    rebuild(); emit(new Set(['garmin'])); saveCache(); setStatus({});
    return { added: live.items.filter((a) => !known.has(String(a.activity_id))).length };
  },
};
addEventListener('online', () => sync());
addEventListener('offline', () => setStatus({ state: 'offline', error: 'Keine Verbindung zu GitHub' }));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync(); else if (outbox.length) { clearTimeout(flushT); sync(); } });
setInterval(() => { if (document.visibilityState === 'visible' && navigator.onLine) sync(); }, 60000);
})();
