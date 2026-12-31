(() => {
'use strict';
/* ---------- Konstanten ---------- */
const SPORT = {
  swim:{l:'Schwimmen'}, bike:{l:'Rad'}, run:{l:'Laufen'}, strength:{l:'Kraft'},
  brick:{l:'Koppel'}, rest:{l:'Ruhetag'}, mobility:{l:'Mobility'}, walk:{l:'Gehen/Wandern'}, other:{l:'Sonstiges'}
};
const CORE = ['swim','bike','run','strength'];
const STATUS = {geplant:'Geplant',abgeschlossen:'Abgeschlossen',teilweise:'Teilweise',ausgefallen:'Ausgefallen',verschoben:'Verschoben'};
const VIEWS = [['uebersicht','Übersicht'],['strategie','Strategie'],['kalender','Kalender'],['essen','Essen'],['heute','Heute'],['ausdauer','Ausdauer'],['schwimmen','Schwimmen'],['kraft','Kraft'],['historie','Historie'],['analyse','Analyse'],['regeneration','Regeneration'],['ernaehrung','Ernährung'],['prognose','Prognose'],['log','Coaching-Log'],['einstellungen','Einstellungen']];
const WD = ['Mo','Di','Mi','Do','Fr','Sa','So'];
const WDL = ['Montag','Dienstag','Mittwoch','Donnerstag','Freitag','Samstag','Sonntag'];
const MON = ['Jan.','Feb.','März','Apr.','Mai','Juni','Juli','Aug.','Sep.','Okt.','Nov.','Dez.'];
const MONL = ['Januar','Februar','März','April','Mai','Juni','Juli','August','September','Oktober','November','Dezember'];

/* ---------- Zustand ---------- */
const S = {
  db:null, dbState:'loading', canWrite:true, err:null,
  sessions:new Map(), garmin:new Map(), meta:new Map(), feedback:new Map(), changes:[], nutrition:new Map(), body:new Map(), nut:{day:null}, chat:[], essen:{panel:null, foto:null, sendet:false, kick:0, ende:true},
  loaded:{}, view:'uebersicht', cal:{mode:'week', anchor:null}, filt:{sport:'all',status:'all'},
  hist:{sport:'all', range:'90'}, open:null, drafts:{}, ex:null, pending:false, busy:{}
};

/* ---------- Helfer ---------- */
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad = n => String(n).padStart(2,'0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const parse = s => { const [y,m,d] = s.slice(0,10).split('-').map(Number); return new Date(y, m-1, d); };
const today = () => ymd(new Date());
const addDays = (s,n) => { const d = parse(s); d.setDate(d.getDate()+n); return ymd(d); };
const wday = s => (parse(s).getDay()+6)%7;
const weekStart = s => addDays(s, -wday(s));
const diffDays = (a,b) => Math.round((parse(b)-parse(a))/864e5);
const isoWeek = s => { const d = parse(s); const t = new Date(d.getFullYear(), d.getMonth(), d.getDate()+3-((d.getDay()+6)%7)); const w1 = new Date(t.getFullYear(),0,4); return 1+Math.round(((t-w1)/864e5-3+((w1.getDay()+6)%7))/7); };
const nf = (v,dig=1) => v==null||isNaN(v) ? '–' : Number(v).toLocaleString('de-DE',{minimumFractionDigits:dig,maximumFractionDigits:dig});
const fmtDate = (s, long) => { const d = parse(s); return long ? `${WDL[wday(s)]}, ${d.getDate()}. ${MONL[d.getMonth()]}` : `${WD[wday(s)]} ${d.getDate()}. ${MON[d.getMonth()]}`; };
const fmtMin = m => { if(m==null||isNaN(m)) return '–'; m = Math.round(m); if(m < 60) return `${m} min`; return `${Math.floor(m/60)}:${pad(m%60)} h`; };
const fmtH = m => nf((m||0)/60, 1) + ' h';
const fmtClock = s => { s = Math.round(s); const h = Math.floor(s/3600), m = Math.floor(s%3600/60), x = s%60; return h ? `${h}:${pad(m)}:${pad(x)}` : `${m}:${pad(x)}`; };
const paceToSec = p => { if(!p) return null; const m = String(p).match(/(\d+):(\d{2})/); return m ? (+m[1])*60 + (+m[2]) : null; };
const uid = p => p + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2,6);
const nowIso = () => new Date().toISOString();
const sp = s => SPORT[s]?.l || s;
const meta = id => S.meta.get(id) || null;
const fmtTs = iso => { if(!iso) return ''; const d = new Date(iso); return `${d.getDate()}. ${MON[d.getMonth()]} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const src = (k, label) => `<span class="src ${k}" data-tip="${esc({g:'Messwert aus Garmin',c:'Berechnet aus deinen Daten',m:'Von dir eingetragen',k:'Coaching-Empfehlung',p:'Geplant'}[k]||'')}">${esc(label || {g:'Garmin',c:'berechnet',m:'manuell',k:'Coach',p:'Plan'}[k])}</span>`;

function toast(msg){ const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast._t); toast._t = setTimeout(()=>{ t.hidden = true; }, 3200); }
function errText(e){
  const c = e?.code;
  if(c==='invalid_argument') return 'Speichern nicht erlaubt oder ungültig. Prüfe, ob du Schreibrechte hast.';
  if(c==='quota_exceeded') return 'Speicher auf dem Gerät voll: Platz schaffen und erneut versuchen.';
  if(c==='resource_exhausted') return 'Zu viele Änderungen auf einmal. Kurz warten und erneut versuchen.';
  return 'Speichern fehlgeschlagen. Verbindung prüfen und erneut versuchen.';
}

/* ---------- Daten-Zugriff ---------- */
function acts(){
  const m = new Map();
  for(const [id,d] of S.garmin) if(id.startsWith('acts-')) for(const a of (d.items||[])) m.set(String(a.id), a);
  for(const a of [...m.values()]) if(a.auch) m.delete(a.auch); // Fahrt vom iGPSPORT, die inzwischen über Garmin da ist
  return [...m.values()].sort((a,b) => a.date < b.date ? 1 : -1);
}
const snap = () => S.garmin.get('snapshot') || null;
const sessionsArr = () => [...S.sessions.values()].sort((a,b) => (a.date+(a.time||'99')) < (b.date+(b.time||'99')) ? -1 : 1);
const sessOn = d => sessionsArr().filter(s => s.date === d);
function linkedIds(){ const set = new Set(); for(const s of S.sessions.values()) if(s.actual?.garmin_id) set.add(String(s.actual.garmin_id)); return set; }
/* „auch“: dieselbe Fahrt lag vorher schon vom iGPSPORT vor. Ist sie dort zugeordnet, zählt die Garmin-Fassung nicht noch einmal. */
const isLinked = (L, a) => L.has(String(a.id)) || (a.auch && L.has(a.auch));
function unlinkedActs(){ const L = linkedIds(); return acts().filter(a => !isLinked(L, a)); }
const actDate = a => a.date.slice(0,10);
const sportOfAct = a => a.sport;
const isDone = s => s.status==='abgeschlossen' || s.status==='teilweise';
function sessMatchesSport(s, a){ if(s.sport==='brick') return a.sport==='bike'||a.sport==='run'; return s.sport===a.sport; }
function candidates(s){
  if(!s || s.source==='garmin' || s.actual?.garmin_id) return [];
  const L = linkedIds();
  return acts().filter(a => actDate(a)===s.date && sessMatchesSport(s,a) && !isLinked(L, a));
}
function plannedMin(s){ return s.source==='garmin' ? 0 : (s.duration_min||0); }
function doneMin(s){ return isDone(s) ? (s.actual?.duration_min ?? 0) : 0; }
function weekStats(ws){
  const we = addDays(ws,6);
  const ss = sessionsArr().filter(s => s.date>=ws && s.date<=we && s.sport!=='rest');
  const by = {}; CORE.forEach(k => by[k] = {plan:0, done:0});
  let plan=0, done=0, nPlan=0, nDone=0;
  for(const s of ss){
    const k = s.sport==='brick' ? 'bike' : s.sport;
    if(s.source!=='garmin'){ plan += plannedMin(s); nPlan++; if(by[k]) by[k].plan += plannedMin(s); }
    if(isDone(s)){ done += doneMin(s); nDone += s.source==='garmin' ? 0 : 1; if(by[k]) by[k].done += doneMin(s); }
  }
  let extra = 0;
  for(const a of unlinkedActs()){ const d = actDate(a); if(d>=ws && d<=we && by[a.sport]){ by[a.sport].done += a.dur||0; done += a.dur||0; extra++; } }
  const ung = ss.filter(s => s.source==='garmin').length + extra;
  return {plan, done, nPlan, nDone, by, ung};
}
function rangeStats(from, to){
  const by = {}; CORE.forEach(k => by[k] = {n:0, min:0, km:0, hr:[]});
  for(const a of acts()){ const d = actDate(a); if(d>=from && d<=to && by[a.sport]){ const b = by[a.sport]; b.n++; b.min += a.dur||0; b.km += a.km||0; if(a.hr) b.hr.push(a.hr); } }
  for(const s of sessionsArr()){ if(s.date>=from && s.date<=to && isDone(s) && !s.actual?.garmin_id && s.source!=='garmin'){ const k = s.sport==='brick'?'bike':s.sport; const b = by[k]; if(b){ b.n++; b.min += s.actual?.duration_min||0; b.km += s.actual?.distance_km||0; } } }
  return by;
}
function phaseFor(d){
  const ph = meta('plan')?.phases || [];
  return ph.find(p => d >= p.start && d <= p.end) || null;
}

/* ---------- Schreiben ---------- */
const queues = new Map();
function enqueue(path, fn){
  const prev = queues.get(path) || Promise.resolve();
  const next = prev.catch(()=>{}).then(fn);
  queues.set(path, next);
  return next;
}
function guardWrite(){ if(!S.db){ toast('Noch nicht verbunden. Trag unter Einstellungen deinen Zugangsschlüssel ein.'); return false; } if(!S.canWrite){ toast('Nur Lesezugriff.'); return false; } return true; }
async function updSession(id, patch, change, logEntry){
  if(!guardWrite()) return false;
  const s = S.sessions.get(id); if(!s) return false;
  const history = [...(s.history||[]), {ts:nowIso(), by:'dashboard', change}].slice(-40);
  try{
    await enqueue('sessions/'+id, () => S.db.doc('sessions/'+id).update({...patch, history, updated_at:nowIso()}));
    if(logEntry) await S.db.collection('changelog').doc(uid('c')).set({ts:nowIso(), by:'dashboard', session_id:id, session_title:s.title, date:s.date, ...logEntry});
    return true;
  }catch(e){ if(e?.code==='invalid_argument') S.canWrite = false; toast(errText(e)); return false; }
}

/* ---------- Rendering-Steuerung ---------- */
let raf = 0;
function editing(){ const a = document.activeElement; return a && a.closest && a.closest('#view, #overlay') && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName); }
function schedule(){ if(editing()){ S.pending = true; return; } cancelAnimationFrame(raf); raf = requestAnimationFrame(render); }
document.addEventListener('focusout', () => setTimeout(() => { if(S.pending && !editing()){ S.pending = false; render(); } }, 180));

function render(){
  document.body.classList.toggle('setup', S.dbState==='none');
  renderNav();
  CH = [];
  const v = S.view;
  const fn = {uebersicht:vOverview, strategie:vStrategy, kalender:vCalendar, essen:vEssen, heute:vToday, ausdauer:vEndurance, schwimmen:vSwim, kraft:vStrength, historie:vHistory, analyse:vAnalysis, regeneration:vRecovery, ernaehrung:vNutrition, prognose:vForecast, log:vLog, einstellungen:vSettings}[v] || vOverview;
  let html;
  try{ html = S.dbState==='none' ? vSetup() : banner() + fn(); }catch(e){ console.error(e); html = `<div class="empty">Diese Ansicht konnte nicht geladen werden (${esc(e.message)}).</div>`; }
  const unten = v==='essen' && (S.essen.ende || window.innerHeight + window.scrollY > document.documentElement.scrollHeight - 140);
  $('#view').innerHTML = html;
  chatRahmen(unten);
  paintCharts(); paintReliefs();
  renderOverlay();
  const rf = $('#railfoot');
  if(rf){ const sn = snap(); rf.innerHTML = S.dbState==='ok' ? `${esc(syncText())}<br>Garmin-Stand: ${sn?.live_at ? esc(fmtTs(sn.live_at)) : '–'}` : 'Nicht verbunden'; }
}
const VL = Object.fromEntries(VIEWS);
const NAV = [['',['uebersicht','essen','heute','kalender','strategie']],['Training',['ausdauer','schwimmen','kraft']],['Körper',['regeneration','ernaehrung']],['Auswertung',['historie','analyse','prognose','log']],['App',['einstellungen']]];
const TABS = [['uebersicht','Start','<path d="M6 21V4"/><path d="M6 5h12l-2.6 3.5L18 12H6"/>'],['essen','Essen','<path d="M6.5 4v5.2a2.6 2.6 0 0 0 5.2 0V4M9.1 4v16"/><path d="M17.5 20v-6.8c-1.8 0-2.7-1.2-2.7-3.6 0-2.9 1-4.9 2.7-5.6z"/>'],['kalender','Kalender','<rect x="4" y="5.5" width="16" height="14" rx="2"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>'],['kraft','Kraft','<path d="M7 12h10M6.5 7.5v9M17.5 7.5v9M3.5 9.5v5M20.5 9.5v5"/>']];
function navGroups(more){
  return NAV.map(([g,ks]) => `<div class="${more?'more-g':'nav-g'}">${g?`<span class="eyebrow">${g}</span>`:''}${more?'<div class="more-l">':''}${ks.map(k => `<a href="#${k}" ${more?'data-act="moreclose"':''} ${S.view===k?'aria-current="page"':''}>${VL[k]}</a>`).join('')}${more?'</div>':''}</div>`).join('');
}
function renderNav(){
  $('#nav').innerHTML = navGroups(false);
  const inTab = TABS.some(t => t[0]===S.view);
  $('#tabbar').innerHTML = TABS.map(([k,l,ic]) => `<a href="#${k}" data-act="moreclose" ${S.view===k&&!S.more?'aria-current="page"':''}><span class="ico"><svg viewBox="0 0 24 24" aria-hidden="true">${ic}</svg>${k==='essen'&&chatNeu()?'<i class="dot-neu" aria-label="neue Antwort"></i>':''}</span>${l}</a>`).join('')
    + `<button type="button" data-act="more" aria-expanded="${S.more?'true':'false'}" class="${S.more||!inTab?'on':''}"><span class="ico"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4.5" y="4.5" width="6" height="6" rx="1.5"/><rect x="13.5" y="4.5" width="6" height="6" rx="1.5"/><rect x="4.5" y="13.5" width="6" height="6" rx="1.5"/><rect x="13.5" y="13.5" width="6" height="6" rx="1.5"/></svg></span>${inTab||S.more?'Mehr':esc(({log:'Log',einstellungen:'Setup',regeneration:'Erholung'})[S.view]||VL[S.view]||'Mehr')}</button>`;
  $('#more').innerHTML = S.more ? `<div class="more-scrim" data-act="moreclose"><div class="more-sheet" role="dialog" aria-label="Alle Bereiche">${navGroups(true)}</div></div>` : '';
}
function banner(){
  if(S.update) return `<div class="note good row between"><span>Neue Version der App ist da.</span><button class="btn sm" data-act="appupdate">Jetzt laden</button></div>`;
  if(S.dbState!=='ok') return '';
  const st = window.coachStore.status;
  if(st.state==='auth' || st.state==='fehler') return `<div class="note bad">${esc(st.error)}${st.pending?` ${st.pending} Änderung${st.pending>1?'en warten':' wartet'} auf diesem Gerät.`:''} <a href="#einstellungen">Einstellungen</a></div>`;
  if(st.state==='offline') return `<div class="note warn">Offline. Du siehst den letzten Stand${st.pending?`, ${st.pending} Änderung${st.pending>1?'en werden':' wird'} später übertragen`:''}.</div>`;
  return '';
}
function loadedAll(){ return ['sessions','garmin','meta'].every(k => S.loaded[k]); }
function waitBlock(what){ return `<div class="empty">${esc(what)} wird geladen …</div>`; }

/* ---------- Bausteine ---------- */
function sportTag(s){ return `<span class="tag sport-${esc(s)}"><span class="dot s"></span>${esc(sp(s))}</span>`; }
function statusPill(st){ return `<span class="pill st-${esc(st)}">${esc(STATUS[st]||st)}</span>`; }
function prioTag(p){ return p==='key' ? `<span class="badge-key" data-tip="Schlüsseleinheit: hat Vorrang, wenn Zeit knapp ist">KEY</span>` : p==='optional' ? `<span class="prio optional">optional</span>` : ''; }
function sessionLi(s){
  return `<div class="li clickable sport-${esc(s.sport)}" data-open="${esc(s.id)}" role="button" tabindex="0">
    <div class="when">${parse(s.date).getDate()}<small>${WD[wday(s.date)]}</small></div>
    <div class="t"><b>${esc(s.title)}</b><span>${sportTag(s.sport)} · ${fmtMin(s.duration_min)}${s.distance_km?` · ${s.sport==='swim'?Math.round(s.distance_km*1000).toLocaleString('de-DE')+' m':nf(s.distance_km,1)+' km'}`:''}${s.time?` · ${esc(s.time)}`:''}</span></div>
    <div class="row">${prioTag(s.priority)}${s.status==='geplant'?'':statusPill(s.status)}</div>
  </div>`;
}
function targetsHtml(t){
  if(!t) return '';
  const items = [];
  if(t.hr) items.push(['HF', t.hr]); if(t.pace) items.push(['Pace', t.pace]); if(t.power) items.push(['Leistung', t.power]);
  if(t.cadence) items.push(['Kadenz', t.cadence]); if(t.swim) items.push(['Tempo', t.swim]); if(t.rpe) items.push(['RPE', t.rpe]);
  return items.length ? `<div class="targets">${items.map(([k,v]) => `<span class="tgt">${esc(k)} <b>${esc(v)}</b></span>`).join('')}</div>` : '';
}
function stepsHtml(st){
  if(!st?.length) return '';
  return `<div class="steps">${st.map(x => `<div class="step ${x.main?'main':''}"><div class="k">${esc(x.k)}</div><div>${esc(x.t)}</div></div>`).join('')}</div>`;
}
function actualLine(a){
  if(!a) return '';
  const p = [];
  if(a.duration_min!=null) p.push(fmtMin(a.duration_min));
  if(a.distance_km) p.push(a.distance_km<5 && a.sport==='swim' ? `${Math.round(a.distance_km*1000)} m` : `${nf(a.distance_km, a.distance_km<5?2:1)} km`);
  if(a.hr_avg) p.push(`Ø ${a.hr_avg} bpm`);
  if(a.pace) p.push(`${a.pace}/km`);
  if(a.np) p.push(`NP ${a.np} W`); else if(a.power_avg) p.push(`Ø ${a.power_avg} W`);
  if(a.rpe) p.push(`RPE ${a.rpe}`);
  return p.join(' · ');
}

/* ---------- Plan-Ist-Vergleich (regelbasiert) ---------- */
function compare(s){
  const a = s.actual; if(!a) return null;
  const out = [];
  if(s.duration_min && a.duration_min!=null){
    const r = a.duration_min / s.duration_min;
    out.push({k:'Dauer', plan:fmtMin(s.duration_min), ist:fmtMin(a.duration_min), ok: r>=0.85 && r<=1.15, txt: r<0.85 ? `${Math.round((1-r)*100)} % kürzer als geplant` : r>1.15 ? `${Math.round((r-1)*100)} % länger als geplant` : 'im Plan'});
  }
  const t = s.tnum || {};
  if(t.hr_cap && a.hr_avg){
    const ok = a.hr_avg <= t.hr_cap;
    out.push({k:'Ø HF', plan:`≤ ${t.hr_cap} bpm`, ist:`${a.hr_avg} bpm`, ok, txt: ok ? 'Intensität eingehalten' : `${a.hr_avg - t.hr_cap} bpm über der Obergrenze: zu intensiv für eine lockere Einheit`});
  }
  if(t.power && (a.np||a.power_avg)){
    const w = a.np || a.power_avg; const [lo,hi] = t.power; const ok = w>=lo-5 && w<=hi+5;
    out.push({k:a.np?'NP':'Ø Leistung', plan:`${lo}–${hi} W`, ist:`${w} W`, ok, txt: ok ? 'im Zielbereich' : w>hi ? 'über dem Zielbereich' : 'unter dem Zielbereich'});
  }
  if(t.km && a.distance_km){
    const r = a.distance_km / t.km;
    out.push({k:'Distanz', plan: s.sport==='swim' ? `${Math.round(t.km*1000)} m` : `${nf(t.km)} km`, ist: s.sport==='swim' ? `${Math.round(a.distance_km*1000)} m` : `${nf(a.distance_km)} km`, ok: r>=0.85, txt: r>=0.85 ? 'erreicht' : 'unter Plan'});
  }
  return out;
}
function compareHtml(s){
  const c = compare(s); if(!c?.length) return '';
  const bad = c.filter(x => !x.ok);
  return `<div class="stack"><div class="row between"><h4>Plan-Ist-Vergleich</h4>${src('c','automatisch')}</div>
  <div class="cmp"><span class="h">Wert</span><span class="h">Plan</span><span class="h">Ist</span>
  ${c.map(x => `<span>${esc(x.k)}</span><span class="num">${esc(x.plan)}</span><span class="num" style="color:${x.ok?'var(--fg)':'var(--warn)'}">${esc(x.ist)}</span>`).join('')}</div>
  <div class="note ${bad.length?'warn':'good'}">${bad.length ? esc(bad.map(x => `${x.k}: ${x.txt}`).join(' · ')) : 'Einheit wie geplant umgesetzt.'}</div></div>`;
}

/* ---------- Einheitenkarte (voll) ---------- */
function sessionCard(s, opts={}){
  const cand = candidates(s);
  const isStr = s.sport==='strength';
  const canAct = s.source!=='garmin';
  return `<article class="sess sport-${esc(s.sport)}">
    <div class="sess-h">
      <div class="stack" style="gap:4px;min-width:0">
        <div class="row" style="gap:8px">${sportTag(s.sport)}${prioTag(s.priority)}<span class="muted" style="font-size:.85rem">${esc(fmtDate(s.date))}${s.time?' · '+esc(s.time):''}</span></div>
        <h3>${esc(s.title)}</h3>
      </div>
      ${statusPill(s.status)}
    </div>
    ${s.goal ? `<p><span class="eyebrow">Ziel</span><br>${esc(s.goal)}</p>` : ''}
    <div class="meta-row"><span>Dauer <b>${fmtMin(s.duration_min)}</b></span>${s.distance_km?`<span>Distanz <b>${s.sport==='swim'?Math.round(s.distance_km*1000)+' m':nf(s.distance_km)+' km'}</b></span>`:''}${s.intensity?`<span>Intensität <b>${esc(s.intensity)}</b></span>`:''}${s.load?`<span>Belastung <b>${esc(s.load.label)}</b>${s.load.est?` <span class="faint">(~${s.load.est} Pkt., geschätzt)</span>`:''}</span>`:''}</div>
    ${targetsHtml(s.targets)}
    ${!isStr ? stepsHtml(s.structure) : ''}
    ${isStr && s.exercises ? (opts.full ? strengthLogger(s) : strengthSummary(s) + (S.view!=='kraft' || opts.noOpen ? `<div><button class="btn sm pri" data-act="gostr" data-id="${esc(s.id)}">Sätze protokollieren</button></div>` : '')) : ''}
    ${s.notes ? `<div class="note">${esc(s.notes)}</div>` : ''}
    ${s.source==='garmin' ? `<div class="note">Ungeplante Einheit, aus Garmin übernommen.</div>` : ''}
    ${cand.map(a => `<div class="match"><div><span class="eyebrow">${a.von==='igpsport'?'iGPSPORT-Fahrt':'Garmin-Einheit'} gefunden</span><br><b>${esc(a.name)}</b> <span class="muted">· ${fmtMin(a.dur)}${a.km?` · ${nf(a.km, a.km<5?2:1)} km`:''}${a.hr?` · Ø ${a.hr} bpm`:''}${a.np?` · NP ${a.np} W`:''}${a.pace?` · ${esc(a.pace)}/km`:''}</span></div><button class="btn sm pri" data-act="link" data-id="${esc(s.id)}" data-gid="${esc(a.id)}">Übernehmen</button></div>`).join('')}
    ${isDone(s) && s.actual ? `<div class="stack"><div class="row between"><span class="eyebrow">Tatsächlich</span>${src(s.actual.source==='garmin'?'g':'m')}</div><div class="num">${esc(actualLine(s.actual))}</div></div>${compareHtml(s)}` : ''}
    ${s.feedback?.text ? `<div class="note">„${esc(s.feedback.text)}“ ${src('m')}</div>` : ''}
    ${canAct && !isStr ? actionsHtml(s) : ''}
    ${!opts.noOpen ? `<div><button class="btn sm" data-open="${esc(s.id)}">Details & Verlauf</button></div>` : ''}
  </article>`;
}
function actionsHtml(s){
  if(!S.canWrite || !S.db) return '';
  if(s.status==='geplant' || s.status==='verschoben'){
    return `<div class="row"><button class="btn pri sm" data-act="quickdone" data-id="${esc(s.id)}">Wie geplant erledigt</button><button class="btn sm" data-act="openfinish" data-id="${esc(s.id)}">Ist-Werte eintragen</button><button class="btn sm" data-act="status" data-id="${esc(s.id)}" data-v="ausgefallen">Ausgefallen</button></div>`;
  }
  return `<div class="row"><button class="btn sm" data-act="openfinish" data-id="${esc(s.id)}">Ist-Werte / Feedback bearbeiten</button></div>`;
}

/* ---------- Krafttraining ---------- */
function exLib(){ return meta('exercises')?.items || []; }
function exInfo(id){ return exLib().find(e => e.id===id) || null; }
function strengthHistory(exId){
  const res = [];
  for(const s of sessionsArr()) if(s.sport==='strength' && s.exercises) for(const e of s.exercises) if(e.ex===exId){ const done = (e.sets||[]).filter(x => x.done && x.reps); if(done.length) res.push({date:s.date, sid:s.id, sets:done, pain:e.pain}); }
  return res;
}
function lastFor(exId, beforeDate){ const h = strengthHistory(exId).filter(x => x.date < beforeDate || !beforeDate); return h.length ? h[h.length-1] : null; }
const e1rm = (kg, reps) => kg && reps ? kg * (1 + Math.min(reps,12)/30) : null;
function suggest(e, sDate){
  const last = lastFor(e.ex, sDate);
  const info = exInfo(e.ex) || {};
  if(!last) return e.sets?.[0]?.t_kg ? {txt:`Startwert ${nf(e.sets[0].t_kg,1)} kg ist abgeleitet. Erster Satz entscheidet: Ziel-RIR halten, sonst anpassen.`} : {txt:'Erste Einheit: Gewicht so wählen, dass die Ziel-RIR passt. Werte eintragen, dann kommen Vorschläge.'};
  const tReps = e.sets?.[0]?.t_reps || 0, tRir = e.sets?.[0]?.t_rir ?? 2;
  const kg = Math.max(...last.sets.map(x => x.kg||0));
  const allReps = last.sets.every(x => (x.reps||0) >= tReps);
  const rirs = last.sets.map(x => x.rir).filter(x => x!=null && x!=='');
  const avgRir = rirs.length ? rirs.reduce((a,b)=>a+Number(b),0)/rirs.length : null;
  const step = info.step_kg || 2.5;
  if(last.pain) return {kg: kg ? Math.round(kg*0.9/2.5)*2.5 : null, txt:'Letztes Mal Beschwerden notiert: Gewicht reduzieren, saubere Technik. Bei anhaltendem Schmerz im Chat melden.'};
  const tMax = e.sets?.[0]?.t_reps_max || null;
  if(!kg) return {txt: tMax && last.sets.every(x => (x.reps||0) >= tMax) ? `Alle Sätze mit ${tMax} Wdh. ohne Zusatzgewicht: jetzt mit Zusatzgewicht (z. B. +2,5 kg) wieder bei ${tReps} Wdh. starten.` : `Letztes Mal ${last.sets.length} Sätze ohne Zusatzgewicht. Wiederholungen Richtung ${tMax||'Ziel'} steigern.`};
  if(tMax){
    const top = last.sets.every(x => (x.reps||0) >= tMax);
    const okRir = avgRir==null || avgRir >= tRir - 0.5;
    if(top && okRir) return {kg: kg+step, txt:`Alle Sätze mit ${tMax} Wdh. geschafft: +${nf(step,1)} kg und wieder bei ${tReps} Wdh. beginnen.`};
    if(allReps) return {kg, txt:`${nf(kg,1)} kg halten und die Wiederholungen Richtung ${tMax} steigern (doppelte Progression).`};
    return {kg, txt:`Untergrenze von ${tReps} Wdh. nicht in allen Sätzen erreicht: ${nf(kg,1)} kg halten${avgRir!=null && avgRir < tRir-1 ? ', bei sehr niedriger RIR 5–10 % weniger' : ''}.`};
  }
  if(allReps && avgRir!=null && avgRir >= tRir + 0.5) return {kg: kg+step, txt:`Alle Wiederholungen bei Ø RIR ${nf(avgRir,1)} geschafft: +${nf(step,1)} kg möglich, wenn die Beine/der Rücken frisch sind.`};
  if(allReps) return {kg, txt:`Ziel geschafft, RIR lag am Limit: Gewicht halten und Technik festigen.`};
  return {kg, txt:`Nicht alle Wiederholungen erreicht: ${nf(kg,1)} kg halten. Bei hoher Ausdauerbelastung lieber 1 Satz weniger.`};
}
function strengthSummary(s){
  return `<div class="steps">${s.exercises.map(e => {
    const set0 = e.sets?.[0] || {}; const done = (e.sets||[]).filter(x => x.done).length;
    return `<div class="step"><div class="k">${esc(e.name)}</div><div>${e.sets.length} × ${esc(set0.t_reps_txt || set0.t_reps)}${set0.t_kg?` @ ${nf(set0.t_kg,1)} kg`:''} · RIR ${esc(set0.t_rir)} · Pause ${fmtClock(set0.rest_s||90)}${done?` · <span style="color:var(--good)">${done}/${e.sets.length} erledigt</span>`:''}</div></div>`;
  }).join('')}</div>`;
}
function draftVal(key, fallback){ return key in S.drafts ? S.drafts[key] : (fallback ?? ''); }
function strengthLogger(s){
  const ro = !S.canWrite || !S.db;
  return `<div class="stack" style="gap:14px">${s.exercises.map((e,ei) => {
    const info = exInfo(e.ex) || {};
    const last = lastFor(e.ex, s.date);
    const sug = suggest(e, s.date);
    const set0 = e.sets?.[0] || {};
    return `<div class="ex">
      <div class="ex-h"><div style="min-width:0"><h4>${esc(e.name)}</h4><div class="muted" style="font-size:.8rem">${esc(info.muscles || '')}</div></div>
        <div class="muted" style="font-size:.82rem;text-align:right">Ziel ${e.sets.length} × ${esc(set0.t_reps_txt || set0.t_reps)} · RIR ${esc(set0.t_rir)}<br>Pause ${fmtClock(set0.rest_s||90)}</div></div>
      <div class="ex-b">
        ${e.cue||info.cue ? `<div class="muted" style="font-size:.84rem">${esc(e.cue||info.cue)}</div>` : ''}
        <div class="row" style="font-size:.82rem;gap:6px 14px"><span class="muted">Letztes Mal:</span> <b class="num">${last ? esc(last.sets.map(x => `${x.reps}×${x.kg?nf(x.kg,1):'KG'}`).join(' · ')) + ` <span class="faint">(${esc(fmtDate(last.date))})</span>` : '–'}</b></div>
        <div class="note" style="font-size:.84rem">${sug.kg?`<b class="num">${nf(sug.kg,1)} kg</b> · `:''}${esc(sug.txt)} ${src('c','Vorschlag')}</div>
        <div class="setrow hd"><span>Satz</span><span class="tgh">Ziel</span><span>Wdh.</span><span>kg</span><span>RIR</span><span></span></div>
        ${e.sets.map((x,si) => {
          const kb = `${s.id}|${ei}|${si}`;
          const reps = draftVal(kb+'|reps', x.reps ?? x.t_reps);
          const kg = draftVal(kb+'|kg', x.kg ?? (x.t_kg ?? sug.kg ?? ''));
          const rir = draftVal(kb+'|rir', x.rir ?? '');
          return `<div class="setrow ${x.done?'done':''}">
            <span class="n">${si+1}</span>
            <span class="tg">${esc(x.t_reps_txt || x.t_reps)}${x.t_kg?` × ${nf(x.t_kg,1)} kg`:''} · RIR ${esc(x.t_rir)}</span>
            <input id="r-${esc(s.id)}-${ei}-${si}" inputmode="numeric" type="number" min="0" step="1" value="${esc(reps)}" data-draft="${esc(kb)}|reps" aria-label="Wiederholungen Satz ${si+1}" ${ro?'disabled':''}>
            <input id="k-${esc(s.id)}-${ei}-${si}" inputmode="decimal" type="number" min="0" step="0.5" value="${esc(kg)}" placeholder="kg" data-draft="${esc(kb)}|kg" aria-label="Gewicht Satz ${si+1}" ${ro?'disabled':''}>
            <input id="i-${esc(s.id)}-${ei}-${si}" inputmode="numeric" type="number" min="0" max="6" step="1" value="${esc(rir)}" placeholder="RIR" data-draft="${esc(kb)}|rir" aria-label="RIR Satz ${si+1}" ${ro?'disabled':''}>
            <button class="chk" aria-pressed="${x.done?'true':'false'}" data-act="set" data-sid="${esc(s.id)}" data-ei="${ei}" data-si="${si}" aria-label="Satz ${si+1} abhaken" ${ro?'disabled':''}>✓</button>
          </div>`;
        }).join('')}
        <div class="row" style="margin-top:4px">
          <button class="btn sm" data-act="addset" data-sid="${esc(s.id)}" data-ei="${ei}" ${ro?'disabled':''}>+ Satz</button>
          <button class="btn sm" data-act="pain" data-sid="${esc(s.id)}" data-ei="${ei}" aria-pressed="${e.pain?'true':'false'}" style="${e.pain?'border-color:var(--bad);color:var(--bad)':''}" ${ro?'disabled':''}>${e.pain?'Beschwerden notiert':'Beschwerden?'}</button>
          <input type="text" id="en-${esc(s.id)}-${ei}" placeholder="Notiz zur Übung (Technik, Gefühl)" value="${esc(draftVal(`${s.id}|${ei}|note`, e.note||''))}" data-draft="${esc(s.id)}|${ei}|note" data-blur="exnote" data-sid="${esc(s.id)}" data-ei="${ei}" style="flex:1;min-width:180px" ${ro?'disabled':''}>
        </div>
      </div></div>`;
  }).join('')}
  ${!ro && s.status!=='abgeschlossen' ? `<div class="card flat stack"><h4>Einheit abschließen</h4>
    <div class="row"><label class="f">Dauer (min)<input id="fd-${esc(s.id)}" type="number" min="0" value="${esc(draftVal(s.id+'|dur', s.duration_min))}" data-draft="${esc(s.id)}|dur" style="width:110px"></label>
    <label class="f">RPE gesamt (1–10)<input id="fr-${esc(s.id)}" type="number" min="1" max="10" value="${esc(draftVal(s.id+'|rpe',''))}" data-draft="${esc(s.id)}|rpe" style="width:110px"></label></div>
    <label class="f">Wie lief es?<textarea id="ft-${esc(s.id)}" data-draft="${esc(s.id)}|fb" placeholder="z. B. Kniebeuge schwerer als erwartet, Beine vom langen Lauf noch müde">${esc(draftVal(s.id+'|fb',''))}</textarea></label>
    <div><button class="btn pri" data-act="finishstr" data-id="${esc(s.id)}">Krafteinheit abschließen</button></div></div>` : ''}
  </div>`;
}

/* ---------- Ansichten ---------- */
const isRuhe = s => /^Ruhetag/.test(s.title||'');
const kurzMin = m => `${Math.floor(m/60)}:${pad(Math.round(m)%60)}`;
/** Ganz oben: was heute dran ist */
function heuteBlock(t){
  const ss = sessOn(t).filter(s => s.sport!=='rest'), offen = ss.filter(s => s.status==='geplant' && !isRuhe(s)), fertig = ss.filter(isDone), ruhe = ss.find(s => isRuhe(s) && !isDone(s));
  const row = (s, ok) => `<button class="now-r sport-${esc(s.sport)}" data-open="${esc(s.id)}"><span class="${ok?'ck':'dot s'}">${ok?'✓':''}</span><b>${esc(s.title.replace(/^Ruhetag · /,'').split(' · ')[0])}</b><span class="num">${ok ? fmtMin(doneMin(s)) : [s.time, fmtMin(s.duration_min)].filter(Boolean).map(esc).join(', ')}</span></button>`;
  const bericht = meta('coach')?.today?.date===t ? `<a class="btn" href="#heute">Tagesreport</a>` : `<a class="btn" href="#heute">Tagescheck</a>`;
  if(offen.length){
    const s = offen[0], [titel, ...rest] = s.title.split(' · '), g = s.targets || {}, ziel = [/\d/.test(g.hr||'') && `Puls ${g.hr}`, g.pace, g.swim, s.sport==='bike' && g.power].filter(Boolean).slice(0,2);
    return `<section class="now sport-${esc(s.sport)}"><div class="now-k"><span class="dot s"></span>Heute${s.time?` um ${esc(s.time)}`:''}${s.priority==='key'?' <span class="badge-key">KEY</span>':''}</div><h2>${esc(titel)}</h2>
      <p class="muted">${[rest.join(' · '), titel.includes(' min') ? '' : fmtMin(s.duration_min), ...ziel].filter(Boolean).map(esc).join(', ')}</p>
      <div class="row">${s.sport==='strength' ? `<button class="btn pri" data-act="gostr" data-id="${esc(s.id)}">Training starten</button>` : `<button class="btn pri" data-open="${esc(s.id)}">Training ansehen</button>`}${bericht}</div>
      ${offen.length>1 || fertig.length ? `<div class="now-l">${offen.slice(1).map(x => row(x)).join('')}${fertig.map(x => row(x,true)).join('')}</div>` : ''}</section>`;
  }
  if(fertig.length) return `<section class="now"><h2>Für heute erledigt</h2><div class="now-l">${fertig.map(x => row(x,true)).join('')}</div><div class="row">${bericht}</div></section>`;
  return `<section class="now"><h2>Heute ist Ruhetag</h2>${ruhe ? `<div class="now-l">${row(ruhe)}</div>` : '<p class="muted">Spaziergang oder etwas Mobility sind erlaubt.</p>'}<div class="row">${bericht}</div></section>`;
}
function wocheBlock(t){
  const ws = weekStart(t), w = weekStats(ws), un = unlinkedActs();
  const tage = [...Array(7)].map((_,i) => { const d = addDays(ws,i), ss = sessOn(d).filter(s => s.sport!=='rest'); return {d, i, done:ss.filter(isDone).reduce((a,s) => a+doneMin(s),0) + un.filter(a => actDate(a)===d && CORE.includes(a.sport)).reduce((a,x) => a+(x.dur||0),0), plan:d>=t ? ss.filter(s => s.status==='geplant').reduce((a,s) => a+(s.duration_min||0),0) : 0}; });
  return `<section class="card stack" style="gap:10px"><div class="card-head"><h3>Diese Woche</h3><span class="num"><b>${nf(w.done/60,1)}</b> <span class="muted">von ${nf(w.plan/60,1)} h</span></span></div>
    ${relief('wochen','Diese Woche als Gelände: jeder Hügel ein Training. Grau dahinter die vier Wochen davor.')}
    <div class="tage">${tage.map(x => `<button data-act="tag" data-v="${x.d}" class="${x.d===t?'an':''}" aria-label="${esc(fmtDate(x.d,true))}"><span>${WD[x.i]}</span><b class="num${x.done?'':' plan'}">${x.done ? kurzMin(x.done) : x.plan ? kurzMin(x.plan) : '–'}</b></button>`).join('')}</div>
    <div class="arten">${CORE.map(k => `<div class="sport-${k}"><span><span class="dot s"></span>${sp(k)}</span><span class="num"><b>${nf(w.by[k].done/60,1)}</b> <span class="faint">/ ${nf(w.by[k].plan/60,1)} h</span></span></div>`).join('')}</div>
  </section>`;
}
function erholungBlock(){
  const sn = snap() || {}, ln = sn.last_night, bb = sn.body_battery, h = sn.hrv?.daily?.[0], n = sn.hrv?.normal, sc = ln?.score ?? (sn.sleep?.score ? Math.round(sn.sleep.score) : null), tief = h && n && h.ms < n[0];
  const z = (l,v,p,c,s) => `<div><span class="l">${l}</span><span class="n">${v}</span><div class="bar" aria-hidden="true"><i style="width:${Math.round(Math.max(0,Math.min(1,p||0))*100)}%;--c:${c}"></i></div><span class="s">${s}</span></div>`;
  return `<section class="card stack"><div class="card-head"><h3>Erholung</h3></div><a class="tri" href="#regeneration">
    ${z('Schlaf', sc ?? '–', sc/100, 'var(--swim)', ln?.h ? fmtMin(ln.h*60) : 'noch kein Wert')}
    ${z('Energie', bb?.now ?? '–', bb?.now/100, 'var(--good)', 'von 100')}
    ${z('HRV', h?.ms ?? '–', n ? (h?.ms-n[0]+20)/(n[1]-n[0]+40) : (h?.ms||0)/100, tief?'var(--warn)':'var(--good)', n ? `normal ${n[0]}–${n[1]}` : 'ms')}
  </a></section>`;
}
function vOverview(){
  if(!loadedAll()) return waitBlock('Übersicht');
  const t = today(), next = sessionsArr().filter(s => s.date > t && s.status==='geplant' && s.sport!=='rest' && !isRuhe(s)).slice(0,3);
  return `<h1 class="vh">Übersicht</h1>
  <div class="start-h"><span>${esc(fmtDate(t,true))}</span><a href="#einstellungen" aria-label="Einstellungen"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7.5h9M18 7.5h2M4 16.5h2M11 16.5h9"/><circle cx="15.5" cy="7.5" r="2.4"/><circle cx="8.5" cy="16.5" r="2.4"/></svg></a></div>
  <div class="start-g"><div>${heuteBlock(t)}${wocheBlock(t)}</div><div>${erholungBlock()}
  <section class="card stack" style="gap:4px"><div class="card-head"><h3>Als Nächstes</h3><a href="#kalender" class="muted" style="font-size:.88rem">Kalender</a></div><div class="list">${next.length ? next.map(sessionLi).join('') : `<div class="muted">Keine geplanten Einheiten. Neuer Block folgt im Chat.</div>`}</div></section></div></div>`;
}
/* Diese Blöcke standen früher auf der Startseite und liegen jetzt dort, wo man sie sucht. */
function coachCard(){
  const coach = meta('coach') || {}, tasks = coach.tasks || [];
  return `<section class="card stack"><div class="card-head"><h3>Vom Coach</h3>${coach.as_of?`<span class="muted" style="font-size:.82rem">Stand ${esc(fmtTs(coach.as_of))}</span>`:''}</div>
      ${tasks.length ? `<div class="stack" style="gap:6px">${tasks.map((x,i) => `<label class="row" style="gap:10px;align-items:flex-start;cursor:pointer;flex-wrap:nowrap"><input type="checkbox" id="task-${i}" data-act="task" data-i="${i}" ${x.done?'checked':''} style="margin-top:4px;min-height:auto"><span style="${x.done?'text-decoration:line-through;color:var(--muted)':''}">${esc(x.text)}</span></label>`).join('')}</div>` : ''}
      ${(coach.hints||[]).map(h => `<div class="note ${esc(h.level||'')}" style="font-size:.9rem">${esc(h.text)}</div>`).join('')}
    </section>`;
}
function zielCard(){
  const t = today(), race = meta('race') || {}, ph = phaseFor(t), tgt = race.splits_target || {}, tot = Object.values(tgt).reduce((a,b)=>a+b,0) || 1, days = race.date ? diffDays(t, race.date) : null;
  return `<section class="card bib">
      <h3 class="vh">Ziel</h3>
      <div class="bib-top" aria-hidden="true">${[['swim','swim'],['t1','rest'],['bike','bike'],['t2','rest'],['run','run']].map(([k,c]) => `<i style="width:${(tgt[k]||0)/tot*100}%;--c:var(--${c})"></i>`).join('')}</div>
      <div class="bib-body">
        <div class="row between" style="align-items:flex-end">
          <div><div class="eyebrow">Hauptziel IRONMAN 70.3</div><div class="bib-num num">${esc(race.target_txt || '3:59:59')}<span>Ziel</span></div></div>
          <div>${days!=null ? `<div class="count num">${days} Tage</div><div class="muted" style="font-size:.85rem">bis ${esc(fmtDate(race.date))}</div>` : race.season ? `<div class="count">Saison ${esc(race.season)}</div><div class="muted" style="font-size:.85rem">Rennen und Datum folgen</div>` : `<div class="count">Datum offen</div><div class="muted" style="font-size:.85rem">Wettkampf im Chat festlegen</div>`}</div>
        </div>
        ${race.next && diffDays(t, race.next.date) >= 0 ? `<div class="row between sport-run" style="font-size:.9rem;border-top:1px solid var(--line);padding-top:12px;gap:8px 16px"><span class="row" style="gap:8px"><span class="dot s"></span><span>Nächster Wettkampf: <b>${esc(race.next.name)}</b> · ${esc(fmtDate(race.next.date))} · Ziel <b>${esc(race.next.target)}</b></span></span><span class="num" style="font-family:var(--f-display);font-size:1.25rem;font-weight:600">${diffDays(t, race.next.date)===0 ? 'Heute' : diffDays(t, race.next.date)+' Tage'}</span></div>` : ''}
        <div class="muted" style="font-size:.88rem">1,9 km · 90 km · 21,1 km${race.milestone ? ` · Etappenziel <b style="color:var(--fg)">${esc(race.milestone)}</b>` : ''}${meta('forecast')?.realistic ? ` · Prognose heute <b style="color:var(--fg)">${esc(meta('forecast').realistic.range_txt)}</b> ${src('c')}` : ''}</div>
        ${ph ? `<div class="row between" style="font-size:.88rem"><span>Phase: <b>${esc(ph.name)}</b> · ${esc(ph.focus)}</span><span class="muted">bis ${esc(fmtDate(ph.end))}</span></div>` : ''}
      </div>
    </section>`;
}
function kennzahlen(){
  const sn = snap() || {}, prof = meta('profile') || {};
  return `<div class="grid g6">
    ${kpiTile('FTP', sn.ftp ? `${sn.ftp}<small>W</small>` : '–', sn.ftp && prof.weight_kg ? `${nf(sn.ftp/prof.weight_kg,2)} W/kg · Rampentest ${esc(sn.ftp_date?fmtDate(sn.ftp_date):'')}` : '', 'g')}
    ${kpiTile('HM-Prognose', sn.race_predictions?.half_marathon?.time || '–', sn.stored_as_of ? `Garmin-Schätzung vom ${fmtDate(sn.stored_as_of)}` : 'Garmin-Schätzung', 'g')}
    ${kpiTile('Schwimmen', sn.swim_pace_moving || '–', '/100 m in Bewegung', 'c')}
    ${kpiTile('Umfang 7 Tage', sn.load ? `${nf(sn.load.minuten_7_tage/60,1)}<small>h</small>` : '–', sn.load ? `Schnitt 4 Wochen: ${fmtH(sn.load.minuten_wochenschnitt_28_tage)}` : '', 'c')}
  </div>`;
}
function vierWochen(){
  const t = today(), coach = meta('coach') || {}, r28 = rangeStats(addDays(t,-27), t), p28 = rangeStats(addDays(t,-55), addDays(t,-28));
  return `<section class="card stack"><div class="card-head"><h3>Letzte 4 Wochen</h3><span class="muted" style="font-size:.82rem">vs. 4 Wochen davor</span></div>
      <div class="list">${['run','bike','swim','strength'].map(k => { const a = r28[k], b = p28[k]; const val = k==='swim' ? `${nf(a.km,1)} km` : k==='strength' ? `${a.n} Einheiten` : `${nf(a.km,0)} km`; const prev = k==='swim' ? `${nf(b.km,1)} km` : k==='strength' ? `${b.n}` : `${nf(b.km,0)} km`; const d = k==='strength' ? a.n-b.n : a.km-b.km; return `<div class="li sport-${k}"><span class="dot s"></span><div class="t"><b>${sp(k)}: ${val}</b><span>${a.n} Einheiten · ${fmtH(a.min)} · vorher ${prev}</span></div><span class="num" style="color:${d>0?'var(--fg)':'var(--muted)'}">${d>0?'+':''}${k==='strength'?d:nf(d, k==='swim'?1:0)}</span></div>`; }).join('')}</div>
      ${(coach.progress||[]).length ? `<div class="stack" style="gap:6px">${coach.progress.map(p => `<div class="note good" style="font-size:.88rem">${esc(p)}</div>`).join('')}</div>` : ''}
    </section>`;
}
function kpiTile(l, v, sub, k){ return `<div class="card kpi"><span class="l row between"><span>${esc(l)}</span>${src(k)}</span><span class="v">${v}</span><span class="l">${esc(sub||'')}</span></div>`; }
function hrvStatus(s){ return ({BALANCED:'ausgeglichen',UNBALANCED:'unausgeglichen',LOW:'niedrig',POOR:'schlecht'}[s] || s); }

/* ---------- Kalender ---------- */
function vCalendar(){
  if(!loadedAll()) return waitBlock('Kalender');
  const c = S.cal; if(!c.anchor) c.anchor = today();
  const f = S.filt;
  const title = c.mode==='day' ? fmtDate(c.anchor,true) : c.mode==='week' ? `KW ${isoWeek(c.anchor)} · ${fmtDate(weekStart(c.anchor))} – ${fmtDate(addDays(weekStart(c.anchor),6))}` : `${MONL[parse(c.anchor).getMonth()]} ${parse(c.anchor).getFullYear()}`;
  const controls = `<div class="row between">
    <div class="row"><div class="seg" role="group" aria-label="Ansicht">${[['day','Tag'],['week','Woche'],['month','Monat']].map(([k,l]) => `<button data-act="calmode" data-v="${k}" aria-pressed="${c.mode===k}">${l}</button>`).join('')}</div>
    <div class="row" style="gap:4px"><button class="btn sm" data-act="calnav" data-v="-1" aria-label="Zurück">‹</button><button class="btn sm" data-act="calnav" data-v="0">Heute</button><button class="btn sm" data-act="calnav" data-v="1" aria-label="Weiter">›</button></div></div>
    <div class="row"><select id="f-sport" data-act="filt" data-k="sport" aria-label="Sportart">${[['all','Alle Sportarten'],...CORE.map(k=>[k,sp(k)]),['brick','Koppel']].map(([k,l]) => `<option value="${k}" ${f.sport===k?'selected':''}>${l}</option>`).join('')}</select>
    <select id="f-status" data-act="filt" data-k="status" aria-label="Status">${[['all','Alle Status'],...Object.entries(STATUS)].map(([k,l]) => `<option value="${k}" ${f.status===k?'selected':''}>${l}</option>`).join('')}</select></div></div>`;
  const keep = s => (f.sport==='all' || s.sport===f.sport || (f.sport==='bike'&&s.sport==='brick')) && (f.status==='all' || s.status===f.status);
  const keepA = a => (f.sport==='all' || a.sport===f.sport) && (f.status==='all' || f.status==='abgeschlossen');
  const un = unlinkedActs().filter(a => CORE.includes(a.sport) || a.sport==='walk');
  const dayItems = d => ({ss: sessOn(d).filter(keep), aa: un.filter(a => actDate(a)===d).filter(keepA)});
  let body = '';
  if(c.mode==='week'){
    const ws = weekStart(c.anchor), w = weekStats(ws), t = today();
    body = `<div class="row muted" style="font-size:.88rem;gap:16px"><span>Geplant <b class="num" style="color:var(--fg)">${fmtH(w.plan)}</b></span><span>Absolviert <b class="num" style="color:var(--fg)">${fmtH(w.done)}</b></span><span>${w.nDone}/${w.nPlan} Einheiten</span>${phaseFor(ws)?`<span>${esc(phaseFor(ws).name)}</span>`:''}</div>
    <div class="cal-week">${[0,1,2,3,4,5,6].map(i => { const d = addDays(ws,i); const {ss,aa} = dayItems(d); return `<div class="cal-day ${d===t?'today':''} ${d<t?'past':''}"><div class="cal-dh"><span>${WD[i]}</span><b class="num">${parse(d).getDate()}.</b></div><div class="chips stack" style="gap:6px">${ss.map(chip).join('')}${aa.map(gchip).join('')}${!ss.length&&!aa.length?'<span class="faint" style="font-size:.8rem">–</span>':''}</div></div>`; }).join('')}</div>`;
  } else if(c.mode==='day'){
    const {ss,aa} = dayItems(c.anchor);
    body = `<div class="stack" style="gap:14px">${ss.map(s => sessionCard(s)).join('')}${aa.map(a => `<div class="sess sport-${esc(a.sport)}"><div class="row between">${sportTag(a.sport)}${src('g')}</div><h3>${esc(a.name)}</h3><div class="num muted">${esc(actLine(a))}</div><div class="muted" style="font-size:.85rem">Nicht im Plan · keiner geplanten Einheit zugeordnet</div></div>`).join('')}${!ss.length&&!aa.length?'<div class="empty">Keine Einheiten an diesem Tag.</div>':''}</div>`;
  } else {
    const a = parse(c.anchor); const first = ymd(new Date(a.getFullYear(), a.getMonth(), 1)); const start = weekStart(first); const t = today();
    const cells = []; for(let i=0;i<42;i++){ const d = addDays(start,i); if(i>=35 && parse(d).getMonth()!==a.getMonth()) break; cells.push(d); }
    body = `<div class="cal-month">${WD.map(x => `<div class="dn">${x}</div>`).join('')}${cells.map(d => { const {ss,aa} = dayItems(d); const items = [...ss.map(s => `<span class="mchip sport-${esc(s.sport)}" title="${esc(s.title)}"><span class="dot s" style="${s.status==='ausgefallen'?'opacity:.35':''}"></span><span>${isDone(s)?'✓ ':''}${esc(s.title)}</span></span>`), ...aa.map(x => `<span class="mchip g sport-${esc(x.sport)}" title="${esc(x.name)}"><span class="dot s"></span><span>${esc(x.name)}</span></span>`)]; return `<button class="mcell ${parse(d).getMonth()!==a.getMonth()?'out':''} ${d===t?'today':''}" data-act="calday" data-v="${d}" aria-label="${esc(fmtDate(d,true))}"><span class="d num">${parse(d).getDate()}</span><span class="mchips">${items.slice(0,4).join('')}${items.length>4?`<span class="mchip faint">+${items.length-4}</span>`:''}</span></button>`; }).join('')}</div>
    <div class="legend"><span><span class="dot" style="background:var(--muted)"></span>geplante Einheit</span><span><span class="dot" style="border:1.5px solid var(--muted)"></span>Garmin, nicht im Plan</span></div>`;
  }
  return `<div class="head"><div><div class="eyebrow">Trainingskalender</div><h1>${esc(title)}</h1></div></div>${controls}${body}`;
}
function chip(s){
  return `<button class="chip sport-${esc(s.sport)} cs-${esc(s.status)}" data-open="${esc(s.id)}"><b>${isDone(s)?'<span class="ok">✓</span> ':''}${esc(s.title)}</b><span class="cm">${s.time?`<span>${esc(s.time)}</span>`:''}<span>${fmtMin(isDone(s)&&s.actual?.duration_min!=null ? s.actual.duration_min : s.duration_min)}</span>${s.priority==='key'?'<span class="badge-key">KEY</span>':''}${s.status!=='geplant'&&!isDone(s)?`<span>${esc(STATUS[s.status])}</span>`:''}</span></button>`;
}
function gchip(a){ return `<div class="chip g sport-${esc(a.sport)}" data-tip="${esc(a.name+'\n'+actLine(a)+'\n'+(a.von==='igpsport'?'iGPSPORT':'Garmin')+', keiner geplanten Einheit zugeordnet')}"><b>${esc(a.name)}</b><span class="cm"><span>${fmtMin(a.dur)}</span><span>Garmin</span></span></div>`; }
function actLine(a){ const p = [fmtMin(a.dur)]; if(a.km) p.push(a.sport==='swim'?`${Math.round(a.km*1000)} m`:`${nf(a.km, a.km<5?2:1)} km`); if(a.hr) p.push(`Ø ${a.hr} bpm`); if(a.pace) p.push(`${a.pace}/km`); if(a.np) p.push(`NP ${a.np} W`); return p.join(' · '); }

/* ---------- Heute ---------- */
function vToday(){
  if(!loadedAll()) return waitBlock('Heutiges Training');
  const t = today(), coach = meta('coach') || {}, fb = S.feedback.get(t) || {};
  const ss = sessOn(t);
  const ct = coach.today?.date===t ? coach.today : null;
  return `<div class="head"><div><div class="eyebrow">Heutiges Training</div><h1>${esc(fmtDate(t,true))}</h1>${phaseFor(t)?`<div class="sub">${esc(phaseFor(t).name)} · ${esc(phaseFor(t).focus)}</div>`:''}</div></div>
  <section class="card stack">
    <div class="card-head"><h3>Coaching</h3>${ct ? `<span class="row" style="gap:6px">${src('k')}<span class="muted" style="font-size:.8rem">Stand ${esc(fmtTs(coach.as_of))}</span></span>` : `<span class="pill st-teilweise">vorläufig</span>`}</div>
    ${ct ? `<div class="grid g2" style="gap:14px">
      <div class="stack"><div><span class="eyebrow">Heute · ${esc(ct.priority_txt||'')}</span><p style="font-size:1.05rem;margin-top:4px"><b>${esc(ct.headline)}</b></p></div><p>${esc(ct.recommendation)}</p><p class="muted"><b style="color:var(--fg)">Warum:</b> ${esc(ct.why)}</p><p class="muted"><b style="color:var(--fg)">Intensität:</b> ${esc(ct.intensity)}</p></div>
      <div class="stack"><span class="eyebrow">Relevante Daten</span>${(ct.data||[]).map(d => `<div class="note" style="font-size:.88rem">${esc(d)}</div>`).join('')}
      ${ct.adjust?`<span class="eyebrow">Anpassung</span><div class="note warn" style="font-size:.88rem">${esc(ct.adjust)}</div>`:''}</div>
      <div class="stack"><span class="eyebrow">Vermeiden</span>${(ct.avoid||[]).map(d => `<div class="note bad" style="font-size:.88rem">${esc(d)}</div>`).join('')}</div>
      <div class="stack"><span class="eyebrow">Danach dokumentieren</span>${(ct.log||[]).map(d => `<div class="note" style="font-size:.88rem">${esc(d)}</div>`).join('')}</div>
    </div>` : `<p class="muted">Für heute liegt noch keine Coach-Einschätzung aus dem Chat vor. Fülle den Tagescheck aus und schreib im Claude-Chat „Was steht heute an?“.</p>${autoHints(t, fb)}`}
  </section>
  <section class="card stack">
    <div class="card-head"><h3>Tagescheck</h3>${fb.updated_at?`<span class="row" style="gap:6px">${src('m')}<span class="muted" style="font-size:.8rem">gespeichert ${esc(fmtTs(fb.updated_at))}</span></span>`:''}</div>
    <div class="check-grid">
      ${scaleField('sleep','Schlafqualität',fb.sleep,['sehr schlecht','sehr gut'])}
      ${scaleField('legs','Beine',fb.legs,['schwer','frisch'])}
      ${scaleField('energy','Energie',fb.energy,['leer','top'])}
      ${scaleField('stress','Alltagsstress',fb.stress,['niedrig','hoch'])}
    </div>
    <div class="row" style="align-items:flex-end">
      <label class="f">Zeit heute (min)<input type="number" id="cq-time" min="0" step="5" value="${esc(draftVal('cq|time', fb.time_min ?? ''))}" data-draft="cq|time" style="width:120px"></label>
      <label class="f">Beschwerden<select id="cq-pain" data-draft="cq|pain"><option value="nein" ${(draftVal('cq|pain',fb.pain||'nein'))==='nein'?'selected':''}>keine</option><option value="leicht" ${(draftVal('cq|pain',fb.pain))==='leicht'?'selected':''}>leicht</option><option value="deutlich" ${(draftVal('cq|pain',fb.pain))==='deutlich'?'selected':''}>deutlich</option></select></label>
      <label class="f" style="flex:1;min-width:200px">Wo / Notiz<input type="text" id="cq-note" value="${esc(draftVal('cq|note', fb.note || ''))}" data-draft="cq|note" placeholder="z. B. linke Wade zieht beim Laufen"></label>
    </div>
    <div class="row"><button class="btn pri" data-act="savecheck">Tagescheck speichern</button></div>
    ${fb.pain==='deutlich' ? `<div class="note bad">Deutliche Beschwerden: Heute keine intensive oder lange Belastung in der betroffenen Region. Schreib mir im Chat, wo es wehtut, dann passe ich den Plan an. Bei starken oder anhaltenden Schmerzen ärztlich abklären lassen.</div>` : ''}
    ${fb.coach?.text ? `<div class="stack"><div class="row between"><span class="eyebrow">KI-Einschätzung</span><span class="row" style="gap:6px">${src('k','KI · automatisch')}<span class="muted" style="font-size:.8rem">${esc(fmtTs(fb.coach.ts))}</span></span></div><div class="coach-text">${mdLite(fb.coach.text)}</div><div class="faint" style="font-size:.8rem">Vorschlag ohne Planänderung. Änderungen am Plan übernehme ich, wenn du sie im Chat bestätigst.</div></div>` : ''}
  </section>
  ${coachCard()}
  <div class="stack" style="gap:14px">${ss.length ? ss.map(s => sessionCard(s, {full:true})).join('') : `<div class="empty">Heute ist nichts geplant. Ruhetag.</div>`}</div>`;
}
function scaleField(k, label, val, ends){
  const cur = Number(draftVal('cq|'+k, val ?? '')) || null;
  return `<div class="stack" style="gap:4px"><span class="f" style="font-size:.8rem;color:var(--muted)">${esc(label)}</span><div class="scale" role="group" aria-label="${esc(label)}">${[1,2,3,4,5].map(n => `<button type="button" data-act="scale" data-k="${k}" data-v="${n}" aria-pressed="${cur===n}">${n}</button>`).join('')}</div><div class="row between faint" style="font-size:.72rem"><span>${esc(ends[0])}</span><span>${esc(ends[1])}</span></div></div>`;
}
function autoHints(t, fb){
  const h = [];
  const sn = snap();
  if(fb.sleep && fb.sleep<=2) h.push(['warn','Schlecht geschlafen: Intervalle durch lockere Einheit ersetzen oder kürzen.']);
  if(fb.legs && fb.legs<=2) h.push(['warn','Schwere Beine: keine harten Laufreize; Rad locker oder Schwimmen bevorzugen.']);
  if(fb.pain && fb.pain!=='nein') h.push(['bad','Beschwerden gemeldet: betroffene Belastung meiden und im Chat melden.']);
  const st = sn?.as_of && sn.as_of !== t ? `Garmin-Daten vom ${fmtDate(sn.as_of)}. ` : '';
  return h.length || st ? `<div class="stack" style="gap:6px">${st?`<div class="note" style="font-size:.88rem">${esc(st)}Einschätzung vorläufig.</div>`:''}${h.map(([l,x]) => `<div class="note ${l}" style="font-size:.88rem">${esc(x)} ${src('c','Regel')}</div>`).join('')}</div>` : '';
}
function mdLite(t){ return esc(t).replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>'); }

/* ---------- Ausdauer ---------- */
function vEndurance(){
  if(!loadedAll()) return waitBlock('Ausdauer');
  const z = meta('plan')?.zones || {}, t = today();
  const up = sessionsArr().filter(s => s.date>=t && ['swim','bike','run','brick'].includes(s.sport) && s.status==='geplant').slice(0,10);
  const r = rangeStats(addDays(t,-27), t);
  const recent = acts().filter(a => ['swim','bike','run'].includes(a.sport)).slice(0,10);
  const zoneTbl = (k, title, cols) => { const Z = z[k]; if(!Z) return ''; return `<section class="card stack sport-${k}"><div class="card-head"><h3 class="row" style="gap:8px"><span class="dot s"></span>${esc(title)}</h3>${src(Z.src||'c')}</div><p class="muted" style="font-size:.86rem">${esc(Z.basis||'')}</p>${Z.rows?.length ? `<div class="tbl-wrap"><table class="zt"><thead><tr>${cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${Z.rows.map(row => `<tr>${row.map((v,i) => `<td class="${i>0?'num':''}">${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : ''}${Z.warn?`<div class="note warn" style="font-size:.86rem">${esc(Z.warn)}</div>`:''}</section>`; };
  return `<div class="head"><div><div class="eyebrow">Schwimmen · Rad · Laufen</div><h1>Ausdauertraining</h1></div></div>
  <div class="grid g4">${['swim','bike','run'].map(k => `<div class="card kpi sport-${k}"><span class="l row between"><span class="row" style="gap:6px"><span class="dot s"></span>${sp(k)} · 28 Tage</span>${src('g')}</span><span class="v num">${k==='swim'?nf(r[k].km,1):nf(r[k].km,0)}<small>km</small></span><span class="l">${r[k].n} Einheiten · ${fmtH(r[k].min)}${r[k].hr.length?` · Ø ${Math.round(r[k].hr.reduce((a,b)=>a+b,0)/r[k].hr.length)} bpm`:''}</span></div>`).join('')}</div>
  <div class="grid g3">${zoneTbl('run','Lauf-Zonen',['Zone','Herzfrequenz','Pace (Richtwert)','Zweck'])}${zoneTbl('bike','Rad-Zonen',['Zone','Leistung','% FTP','Zweck'])}${zoneTbl('swim','Schwimm-Zonen',['Zone','Tempo /100 m','Gefühl','Zweck'])}</div>
  <div class="grid g2">
    <section class="card stack"><div class="card-head"><h3>Nächste Ausdauereinheiten</h3></div><div class="list">${up.length?up.map(sessionLi).join(''):'<div class="muted">Keine geplant.</div>'}</div></section>
    <section class="card stack"><div class="card-head"><h3>Zuletzt absolviert</h3>${src('g')}</div><div class="list">${recent.map(a => `<div class="li sport-${esc(a.sport)}"><div class="when">${parse(actDate(a)).getDate()}<small>${MON[parse(actDate(a)).getMonth()]}</small></div><div class="t"><b>${esc(a.name)}</b><span class="num">${esc(actLine(a))}</span></div><span>${linkedIds().has(String(a.id))?'<span class="pill st-abgeschlossen">im Plan</span>':''}</span></div>`).join('')}</div></section>
  </div>`;
}

/* ---------- Kraft ---------- */
function vStrength(){
  if(!loadedAll()) return waitBlock('Krafttraining');
  const t = today();
  const all = sessionsArr().filter(s => s.sport==='strength' && s.exercises);
  const cur = all.find(s => s.date===t) || all.find(s => s.date>=t && s.status==='geplant') || null;
  const sel = S.krSel && S.sessions.get(S.krSel) ? S.sessions.get(S.krSel) : cur;
  const past = all.filter(s => isDone(s)).reverse();
  const lib = exLib();
  const prs = lib.map(e => { const h = strengthHistory(e.id); let best = null; for(const x of h) for(const st of x.sets){ const v = e1rm(st.kg, st.reps); if(v && (!best || v > best.v)) best = {v, kg:st.kg, reps:st.reps, date:x.date}; } return {e, best, n:h.length}; }).filter(x => x.best);
  const exSel = S.ex || (prs[0]?.e.id) || lib[0]?.id;
  const gKraft = acts().filter(a => a.sport==='strength').slice(0,8);
  return `<div class="head"><div><div class="eyebrow">Satzprotokoll · Übungen · Fortschritt</div><h1>Krafttraining</h1></div>
    <div class="row"><select id="kr-sel" data-act="krsel" aria-label="Krafteinheit wählen">${all.map(s => `<option value="${esc(s.id)}" ${sel&&sel.id===s.id?'selected':''}>${esc(fmtDate(s.date))} · ${esc(s.title)}${isDone(s)?' ✓':''}</option>`).join('')}</select></div></div>
  ${sel ? sessionCard(sel, {full:true}) : `<div class="empty">Keine Krafteinheit geplant.</div>`}
  <div class="grid g2">
    <section class="card stack"><div class="card-head"><h3>Bestleistungen</h3>${src('c','berechnet')}</div>
      ${prs.length ? `<div class="tbl-wrap"><table><thead><tr><th>Übung</th><th class="r">Bester Satz</th><th class="r">e1RM</th><th>Datum</th></tr></thead><tbody>${prs.map(p => `<tr><td>${esc(p.e.name)}</td><td class="r num">${p.best.reps} × ${nf(p.best.kg,1)} kg</td><td class="r num">${nf(p.best.v,1)} kg</td><td>${esc(fmtDate(p.best.date))}</td></tr>`).join('')}</tbody></table></div><p class="faint" style="font-size:.8rem">e1RM = geschätztes 1-Wiederholungs-Maximum (Epley), nur aus Sätzen mit ≤ 12 Wdh.</p>` : `<div class="empty">Noch keine protokollierten Sätze. Sobald du Sätze abhakst, erscheinen hier Bestleistungen, letzte Gewichte und Verläufe.</div>`}
    </section>
    <section class="card stack"><div class="card-head"><h3>Verlauf je Übung</h3><select id="ex-sel" data-act="exsel" aria-label="Übung">${lib.map(e => `<option value="${esc(e.id)}" ${exSel===e.id?'selected':''}>${esc(e.name)}</option>`).join('')}</select></div>
      ${exChart(exSel)}
    </section>
  </div>
  <section class="card stack"><div class="card-head"><h3>Wochenvolumen</h3>${src('c','kg × Wdh.')}</div>${strVolumeChart()}</section>
  <div class="grid g2">
    <section class="card stack"><div class="card-head"><h3>Abgeschlossene Krafteinheiten</h3></div>${past.length ? `<div class="list">${past.map(s => `<div class="li clickable sport-strength" data-open="${esc(s.id)}" role="button" tabindex="0"><div class="when">${parse(s.date).getDate()}<small>${WD[wday(s.date)]}</small></div><div class="t"><b>${esc(s.title)}</b><span>${s.exercises.reduce((a,e)=>a+(e.sets||[]).filter(x=>x.done).length,0)} Sätze · ${nf(s.exercises.reduce((a,e)=>a+(e.sets||[]).filter(x=>x.done).reduce((b,x)=>b+(x.kg||0)*(x.reps||0),0),0),0)} kg Volumen</span></div>${statusPill(s.status)}</div>`).join('')}</div>` : `<div class="muted">Noch keine im Dashboard protokolliert.</div>`}
      ${gKraft.length ? `<div class="note" style="font-size:.86rem">Garmin speichert deine Krafteinheiten nur mit Dauer und Puls, ohne Übungen und Gewichte (zuletzt ${esc(fmtDate(actDate(gKraft[0])))}). Die Sätze trägst du deshalb hier ein.</div>` : ''}
    </section>
    <section class="card stack"><div class="card-head"><h3>Übungsbibliothek</h3><span class="muted" style="font-size:.82rem">${lib.length} Übungen</span></div>
      <div class="list">${lib.map(e => `<div class="li"><span class="dot" style="background:var(--str)"></span><div class="t"><b>${esc(e.name)}</b><span>${esc(e.muscles)} · ${esc(e.cue)}</span></div><span class="muted num" style="font-size:.8rem">${lastFor(e.id)?esc(fmtDate(lastFor(e.id).date)):''}</span></div>`).join('')}</div>
    </section>
  </div>`;
}
function exChart(exId){
  const h = strengthHistory(exId);
  if(!h.length) return `<div class="empty">Noch keine Daten für diese Übung.</div>`;
  const pts = h.map(x => ({d:x.date, v:Math.max(...x.sets.map(st => e1rm(st.kg, st.reps)||0)), top:x.sets.reduce((a,b) => (b.kg||0)>(a.kg||0)?b:a)}));
  return lineChart(pts.map(p => ({x:p.d, y:p.v, tip:`${fmtDate(p.d)}\ne1RM ${nf(p.v,1)} kg\nTop-Satz ${p.top.reps} × ${nf(p.top.kg,1)} kg`})), {unit:'kg', color:'var(--str)', yLabel:'e1RM (kg)'});
}
function strVolumeChart(){
  const t = today(); const weeks = []; for(let i=7;i>=0;i--) weeks.push(addDays(weekStart(t), -7*i));
  const vals = weeks.map(ws => { const we = addDays(ws,6); let v = 0; for(const s of sessionsArr()) if(s.sport==='strength' && s.date>=ws && s.date<=we && s.exercises) for(const e of s.exercises) for(const x of e.sets||[]) if(x.done) v += (x.kg||0)*(x.reps||0); return v; });
  if(!vals.some(v => v>0)) return `<div class="empty">Noch kein protokolliertes Volumen. Erste Einheit: ${esc((sessionsArr().find(s => s.sport==='strength' && s.date>=t)||{}).title || '–')}.</div>`;
  return barChart(weeks.map((w,i) => ({label:`KW ${isoWeek(w)}`, segs:[{v:vals[i], c:'var(--str)', name:'Volumen'}], tip:`KW ${isoWeek(w)}\n${nf(vals[i],0)} kg × Wdh.`})), {unit:''});
}

/* ---------- Historie ---------- */
function vHistory(){
  if(!loadedAll()) return waitBlock('Historie');
  const h = S.hist, t = today();
  const from = h.range==='all' ? '0000' : addDays(t, -Number(h.range)+1);
  const sessByG = new Map(); for(const s of S.sessions.values()) if(s.actual?.garmin_id) sessByG.set(String(s.actual.garmin_id), s);
  let rows = acts().filter(a => actDate(a) >= from && (h.sport==='all' || a.sport===h.sport)).map(a => ({date:actDate(a), sport:a.sport, name:a.name, dur:a.dur, km:a.km, hr:a.hr, perf:a.np?`NP ${a.np} W`:a.pw?`Ø ${a.pw} W`:a.pace?`${a.pace}/km`:a.sport==='swim'&&a.km?`${fmtClock(a.dur*60/(a.km*10))}/100 m*`:'', link:sessByG.get(String(a.id)) || sessByG.get(a.auch), srcK:'g', srcL:a.von==='igpsport'?'iGPSPORT':null}));
  for(const s of S.sessions.values()) if(isDone(s) && !s.actual?.garmin_id && s.source!=='garmin' && s.date>=from && (h.sport==='all'||s.sport===h.sport)) rows.push({date:s.date, sport:s.sport, name:s.title, dur:s.actual?.duration_min, km:s.actual?.distance_km, hr:s.actual?.hr_avg, perf:s.sport==='strength'?`${s.exercises?.reduce((a,e)=>a+(e.sets||[]).filter(x=>x.done).length,0)||0} Sätze`:'', link:s, srcK:'m'});
  rows.sort((a,b) => a.date < b.date ? 1 : -1);
  const tot = rows.reduce((a,r) => a + (r.dur||0), 0);
  return `<div class="head"><div><div class="eyebrow">Alle Einheiten</div><h1>Trainingshistorie</h1></div>
  <div class="row"><select id="h-sport" data-act="hist" data-k="sport" aria-label="Sportart">${[['all','Alle'],...CORE.map(k=>[k,sp(k)]),['walk','Gehen/Wandern']].map(([k,l]) => `<option value="${k}" ${h.sport===k?'selected':''}>${l}</option>`).join('')}</select>
  <select id="h-range" data-act="hist" data-k="range" aria-label="Zeitraum">${[['30','30 Tage'],['90','90 Tage'],['180','180 Tage'],['all','Gesamt']].map(([k,l]) => `<option value="${k}" ${h.range===k?'selected':''}>${l}</option>`).join('')}</select></div></div>
  <div class="row muted" style="font-size:.88rem;gap:16px"><span><b class="num" style="color:var(--fg)">${rows.length}</b> Einheiten</span><span><b class="num" style="color:var(--fg)">${fmtH(tot)}</b> gesamt</span><span>${src('g')} Messwert · ${src('m')} manuell</span></div>
  ${rows.length ? `<div class="tbl-wrap"><table><thead><tr><th>Datum</th><th>Sport</th><th>Einheit</th><th class="r">Dauer</th><th class="r">Distanz</th><th class="r">Ø HF</th><th class="r">Pace/Leistung</th><th>Plan</th><th>Quelle</th></tr></thead><tbody>
  ${rows.map(r => `<tr><td class="num">${esc(fmtDate(r.date))}</td><td>${sportTag(r.sport)}</td><td>${esc(r.name)}</td><td class="r num">${fmtMin(r.dur)}</td><td class="r num">${r.km ? (r.sport==='swim'?`${Math.round(r.km*1000)} m`:`${nf(r.km, r.km<5?2:1)} km`) : '–'}</td><td class="r num">${r.hr||'–'}</td><td class="r num">${esc(r.perf||'–')}</td><td>${r.link && r.link.source!=='garmin' ? `<a href="#" data-open="${esc(r.link.id)}">${esc(r.link.title)}</a>` : '<span class="faint">ungeplant</span>'}</td><td>${src(r.srcK, r.srcL)}</td></tr>`).join('')}
  </tbody></table></div><p class="faint" style="font-size:.8rem">* Schwimmtempo inklusive Pausen am Beckenrand.</p>` : `<div class="empty">Keine Einheiten im gewählten Zeitraum.</div>`}`;
}

/* ---------- Analyse ---------- */
function vAnalysis(){
  if(!loadedAll()) return waitBlock('Analyse');
  const A = acts().slice().reverse();
  const runs = A.filter(a => a.sport==='run' && a.dur>=20 && a.hr && (a.cad||0)>=140 && a.km);
  const rides = A.filter(a => a.type==='virtual_ride' && a.hr && a.np && a.dur>=45 && !/test/i.test(a.name));
  const swims = A.filter(a => a.sport==='swim' && a.km>=0.5);
  const an = meta('analysis') || {};
  const t = today();
  const weeks = []; for(let i=7;i>=0;i--) weeks.push(addDays(weekStart(t), -7*i));
  const comp = weeks.map(ws => { const we = addDays(ws,6); const ss = sessionsArr().filter(s => s.date>=ws && s.date<=we && s.source!=='garmin' && s.sport!=='rest' && s.date<=t); return {ws, n:ss.length, d:ss.filter(isDone).length, miss:ss.filter(s=>s.status==='ausgefallen').length}; }).filter(x => x.n);
  const easyOver = runs.filter(a => a.hr > (meta('plan')?.zones?.run?.easy_cap || 155)).length;
  return `<div class="head"><div><div class="eyebrow">Entwicklung & Trends</div><h1>Leistungsanalyse</h1></div></div>
  <section class="card stack"><div class="card-head"><h3>Trainingsumfang pro Woche</h3>${src('g')}</div>${volumeChart(17, 4)}</section>
  ${kennzahlen()}
  ${vierWochen()}
  <div class="grid g2">
    <section class="card stack sport-run"><div class="card-head"><h3>Laufökonomie</h3>${src('c')}</div><p class="muted" style="font-size:.86rem">Meter pro Herzschlag bei Läufen ≥ 20 min. Steigt der Wert bei gleicher Intensität, läufst du ökonomischer.</p>${lineChart(runs.map(a => ({x:actDate(a), y:a.km*1000/a.dur/a.hr, tip:`${fmtDate(actDate(a))} · ${nf(a.km,1)} km\n${a.pace}/km bei Ø ${a.hr} bpm\n${nf(a.km*1000/a.dur/a.hr,2)} m/Schlag`})), {color:'var(--run)', dig:2, yLabel:'m pro Herzschlag'})}</section>
    <section class="card stack sport-bike"><div class="card-head"><h3>Rad-Effizienz</h3>${src('c')}</div><p class="muted" style="font-size:.86rem">Normalized Power ÷ Ø-Herzfrequenz (Zwift, ≥ 45 min, ohne Tests). Höher = mehr Watt pro Herzschlag.</p>${lineChart(rides.map(a => ({x:actDate(a), y:a.np/a.hr, tip:`${fmtDate(actDate(a))} · ${esc(a.name)}\nNP ${a.np} W bei Ø ${a.hr} bpm\nEF ${nf(a.np/a.hr,2)}`})), {color:'var(--bike)', dig:2, yLabel:'NP ÷ HF'})}</section>
    <section class="card stack sport-swim"><div class="card-head"><h3>Schwimmtempo</h3>${src('c')}</div><p class="muted" style="font-size:.86rem">Minuten pro 100 m inklusive Pausen. Sinkt der Wert, wirst du schneller oder pausierst kürzer. Echte Tempozonen folgen nach dem CSS-Test.</p>${lineChart(swims.map(a => ({x:actDate(a), y:a.dur/(a.km*10), tip:`${fmtDate(actDate(a))} · ${Math.round(a.km*1000)} m in ${fmtMin(a.dur)}\n${fmtClock(a.dur*60/(a.km*10))}/100 m inkl. Pausen`})), {color:'var(--swim)', dig:1, yLabel:'min/100 m', invert:true, fmt:v => fmtClock(v*60)})}</section>
    <section class="card stack"><div class="card-head"><h3>Plan-Erfüllung</h3>${src('c')}</div>${comp.length ? barChart(comp.map(c => ({label:`KW ${isoWeek(c.ws)}`, segs:[{v:c.d,c:'var(--good)',name:'erledigt'},{v:c.miss,c:'var(--bad)',name:'ausgefallen'},{v:c.n-c.d-c.miss,c:'var(--line-2)',name:'offen'}], tip:`KW ${isoWeek(c.ws)}\n${c.d} von ${c.n} erledigt${c.miss?`\n${c.miss} ausgefallen`:''}`})), {unit:'', legend:[['erledigt','var(--good)'],['ausgefallen','var(--bad)'],['offen','var(--line-2)']]}) : `<div class="empty">Erscheint, sobald die ersten geplanten Einheiten hinter dir liegen.</div>`}</section>
  </div>
  <section class="card stack"><div class="card-head"><h3>Befunde aus deinen Daten</h3>${src('k')}</div>
    <div class="stack" style="gap:8px">
      <div class="note ${easyOver>runs.length/3?'warn':'good'}">${easyOver} von ${runs.length} Läufen (≥ 20 min) lagen im Schnitt über ${meta('plan')?.zones?.run?.easy_cap||155} bpm. ${easyOver>runs.length/3?'Lockere Läufe sind oft zu intensiv. Das kostet Erholung, ohne die Grundlage schneller aufzubauen.':'Lockere Läufe sind überwiegend im Zielbereich.'} ${src('c')}</div>
      ${(an.findings||[]).map(f => `<div class="note ${esc(f.level||'')}">${esc(f.text)}</div>`).join('')}
    </div>
  </section>`;
}

/* ---------- Regeneration ---------- */
function vRecovery(){
  if(!loadedAll()) return waitBlock('Regeneration');
  const sn = snap() || {};
  const t = today();
  const fbs = [...S.feedback.values()].filter(f => f.date).sort((a,b) => a.date<b.date?1:-1).slice(0,14);
  const hrvD = (sn.hrv?.daily||[]).slice().sort((a,b) => a.date<b.date?-1:1);
  return `<div class="head"><div><div class="eyebrow">Belastung & Erholung</div><h1>Regeneration</h1><div class="sub">Garmin-Stand ${sn.as_of?esc(fmtDate(sn.as_of,true)):'–'}${sn.as_of && sn.as_of!==t?' · Einschätzung vorläufig':''}</div></div>
  <div class="row"><button class="btn" data-act="garmin" ${S.busy.garmin?'disabled':''}>${S.busy.garmin?'Garmin wird abgerufen …':'Garmin jetzt abrufen'}</button></div></div>
  ${S.garminMsg ? `<div class="note ${esc(S.garminMsg.l)}">${esc(S.garminMsg.t)}</div>` : ''}
  ${(sn.nights||[]).length > 2 ? `<div>${relief('naechte','Schlafgelände: Jede Linie ist eine Nacht, Höhe ist der Schlafscore.')}<p class="cap">Jede Linie eine Nacht, vorn die letzte. Je höher, desto besser der Score</p></div>` : ''}
  <div class="grid g4">
    ${kpiTile('Letzte Nacht', sn.last_night?.h ? `${nf(sn.last_night.h,1)}<small>h</small>` : '–', sn.last_night?.h ? `Score ${sn.last_night.score ?? '–'} · Tief ${nf(sn.last_night.tief_h,1)} h · REM ${nf(sn.last_night.rem_h,1)} h` : 'Uhr noch nicht synchronisiert', 'g')}
    ${kpiTile('HRV (7 Tage)', sn.hrv?.weekly_avg?`${sn.hrv.weekly_avg}<small>ms</small>`:'–', sn.hrv?.status?hrvStatus(sn.hrv.status):'', 'g')}
    ${kpiTile('Schlaf (7 Tage)', sn.sleep?.avg_h?`${nf(sn.sleep.avg_h,1)}<small>h</small>`:'–', sn.sleep?.score?`Score ${Math.round(sn.sleep.score)}`:'', 'g')}
    ${kpiTile('Ruhepuls', sn.rhr?`${sn.rhr}<small>bpm</small>`:'–', sn.stress_avg_7d!=null?`Stress Ø 7 Tage: ${Math.round(sn.stress_avg_7d)}`:'', 'g')}
    ${kpiTile('VO₂max Laufen', sn.vo2_run ? nf(sn.vo2_run,0) : '–', sn.vo2_bike ? `Rad ${nf(sn.vo2_bike,0)}` : '', 'g')}
    ${kpiTile('Body Battery', sn.body_battery?.now ?? '–', sn.body_battery?.max!=null ? `Heute bis ${sn.body_battery.max} · +${sn.body_battery.charged??'–'} / −${sn.body_battery.drained??'–'}` : '', 'g')}
  </div>
  <div class="grid g2">
    <section class="card stack"><div class="card-head"><h3>HRV letzte Nächte</h3>${src('g')}</div>${hrvD.length ? barChart(hrvD.map(d => ({label:`${parse(d.date).getDate()}.`, segs:[{v:d.ms, c:'var(--swim)', name:'HRV'}], tip:`${fmtDate(d.date)}\n${d.ms} ms (Schnitt ${d.weekly_avg} ms)`})), {unit:'ms', ref:sn.hrv?.weekly_avg, refLabel:'7-T-Schnitt'}) : '<div class="empty">Keine HRV-Daten.</div>'}</section>
    <section class="card stack"><div class="card-head"><h3>Umfang: 7 Tage gegen 4 Wochen</h3>${src('c')}</div>${loadCard(sn.load)}</section>
  </div>
  <div class="grid g2">
    <section class="card stack"><div class="card-head"><h3>Dein Befinden</h3>${src('m')}</div>
      ${fbs.length ? `<div class="tbl-wrap"><table><thead><tr><th>Datum</th><th class="r">Schlaf</th><th class="r">Beine</th><th class="r">Energie</th><th class="r">Stress</th><th>Beschwerden</th></tr></thead><tbody>${fbs.map(f => `<tr><td>${esc(fmtDate(f.date))}</td><td class="r num">${f.sleep??'–'}</td><td class="r num">${f.legs??'–'}</td><td class="r num">${f.energy??'–'}</td><td class="r num">${f.stress??'–'}</td><td>${esc(f.pain&&f.pain!=='nein'?`${f.pain}${f.note?': '+f.note:''}`:'–')}</td></tr>`).join('')}</tbody></table></div>` : `<div class="empty">Noch keine Tageschecks. Den ersten machst du unter „Heute“ in 20 Sekunden.</div>`}
    </section>
    <section class="card stack"><div class="card-head"><h3>Was Garmin nicht liefert</h3></div>${missingTxt(sn).map(m => `<div class="note" style="font-size:.88rem">${esc(m)}</div>`).join('') || '<div class="muted">Alles vorhanden.</div>'}</section>
  </div>`;
}
function loadCard(L){
  if(!L) return '<div class="empty">Erscheint nach dem ersten Garmin-Abruf.</div>';
  const a = L.minuten_7_tage||0, b = L.minuten_wochenschnitt_28_tage||0, max = Math.max(a,b,1);
  const row = (l,v,c) => `<div class="stack" style="gap:4px"><div class="row between" style="font-size:.88rem"><span>${l}</span><b class="num">${fmtMin(v)}</b></div><div class="bar"><i style="width:${v/max*100}%;--c:${c}"></i></div></div>`;
  return `${row('Letzte 7 Tage', a, 'var(--fg)')}${row('Wochenschnitt über 4 Wochen', b, 'var(--rest)')}<div class="list">${Object.entries(L.letzte_7_tage||{}).map(([k,v]) => `<div class="li sport-${esc(k)}"><span class="dot s"></span><div class="t"><b>${esc(sp(k))}</b><span>${v.anzahl} Einheit${v.anzahl>1?'en':''}${v.km?` · ${nf(v.km,1)} km`:''}</span></div><span class="num">${fmtMin(v.minuten)}</span></div>`).join('')}</div>`;
}
function missingTxt(sn){
  const old = /^(Ruhepuls|Training Readiness|Schlaf letzte Nacht|Herzfrequenz- und|Akute)/;
  return [...(sn.missing||[]).filter(m => !old.test(m)), 'Belastungsquote, Trainingsstatus, Training Readiness und neue Rennprognosen: Garmins persönlicher Zugang gibt sie nicht heraus.', ...Object.values(sn.live_errors||{}).map(String)];
}

/* ---------- Ernährung ---------- */
const NUT_DEF = {phase:'erhalt', phase_label:'–', kcal:2500, protein:120, carbs:300, fat:80, cut:{start:'2100-01-01', kcal:2500, note:''}, start:{date:'2026-01-01', kg:75, kfa:18}, goal:{kfa:12}, supplements:[]};
function nutCfg(){ const m = meta('nutrition') || {}; return {...NUT_DEF, ...m, cut:{...NUT_DEF.cut, ...(m.cut||{})}, start:{...NUT_DEF.start, ...(m.start||{})}, goal:{...NUT_DEF.goal, ...(m.goal||{})}}; }
const nutDay = d => S.nutrition.get('n-'+d) || {date:d, meals:[], supps:{}};
const nutSum = d => (nutDay(d).meals||[]).reduce((a,m) => ({kcal:a.kcal+(+m.kcal||0), p:a.p+(+m.p||0), c:a.c+(+m.c||0), f:a.f+(+m.f||0)}), {kcal:0,p:0,c:0,f:0});
const DT_ORDER = ['ruhe','leicht','mittel','hart'];
function dayTraining(d){
  let min = 0, n = 0;
  for(const s of sessOn(d)){
    if(s.sport==='rest' || s.sport==='mobility' || s.status==='ausgefallen' || s.status==='verschoben') continue;
    const m = isDone(s) ? (s.actual?.duration_min ?? s.duration_min ?? 0) : (s.duration_min || 0);
    if(m > 0){ min += m; n++; }
  }
  for(const a of unlinkedActs()) if(actDate(a)===d && (CORE.includes(a.sport) || a.sport==='walk') && (a.dur||0) >= 15){ min += a.dur||0; n++; }
  return {min:Math.round(min), n};
}
function autoDayType(d){
  const {min, n} = dayTraining(d);
  const key = min===0 ? 'ruhe' : (min>=150 || (n>=2 && min>=100)) ? 'hart' : (min>=75 || n>=2) ? 'mittel' : 'leicht';
  return {key, min, n};
}
function dayTarget(d){
  const cfg = nutCfg(), T = cfg.day_types;
  if(!T || cfg.phase!=='cut') return {key:null, label:null, kcal:cfg.kcal, protein:cfg.protein, carbs:cfg.carbs, fat:cfg.fat, auto:false};
  const set = nutDay(d).day_type, a = autoDayType(d);
  const key = set && T[set] ? set : a.key, t = T[key] || {};
  return {key, label:t.label||key, desc:t.desc||'', kcal:t.kcal ?? cfg.kcal, protein:t.protein ?? cfg.protein, carbs:t.carbs ?? cfg.carbs, fat:t.fat ?? cfg.fat, auto:!(set && T[set]), autoInfo:a};
}
function macroRow(l, v, t, unit, c){
  const pct = t ? Math.min(100, v/t*100) : 0, over = t && v > t*1.05;
  return `<div class="stack" style="gap:4px"><div class="row between" style="font-size:.88rem"><span>${esc(l)}</span><span class="num"><b>${nf(v,0)}</b> <span class="muted">/ ${nf(t,0)} ${esc(unit)}</span>${over?' <span class="faint">(über Ziel)</span>':''}</span></div><div class="bar" role="img" aria-label="${esc(l)} ${nf(v,0)} von ${nf(t,0)} ${esc(unit)}"><i style="width:${pct}%;--c:${c}"></i></div></div>`;
}
function vNutrition(){
  if(!loadedAll()) return waitBlock('Ernährung');
  const cfg = nutCfg(), t = today(), d = S.nut.day || t, day = nutDay(d), sum = nutSum(d), tg = dayTarget(d);
  const meals = (day.meals||[]).slice().sort((a,b) => (a.time||'') < (b.time||'') ? -1 : 1);
  const k = 'nut|';
  // Wochen-Gewicht
  const bodies = [...S.body.values()].filter(b => b.week && b.kg).sort((a,b) => a.week<b.week?-1:1);
  const ws = weekStart(t), cur = S.body.get('w-'+ws), last = bodies[bodies.length-1];
  const kfa = last?.kfa ?? cfg.start.kfa, kg = last?.kg ?? cfg.start.kg;
  const ffm = kg * (1 - kfa/100), goalKg = ffm / (1 - cfg.goal.kfa/100);
  const pts = [{x:cfg.start.date, y:cfg.start.kg, tip:`Start ${fmtDate(cfg.start.date)}\n${nf(cfg.start.kg,1)} kg · ${cfg.start.kfa} % KFA`}];
  for(const b of bodies){ const x = b.measured || b.week; if(x < cfg.start.date) continue; const pt = {x, y:b.kg, tip:`Woche ab ${fmtDate(b.week)}\n${nf(b.kg,1)} kg${b.kfa?` · ${nf(b.kfa,1)} % KFA`:''}`}; if(x === cfg.start.date) pts[0] = pt; else pts.push(pt); }
  // 7 Tage kcal
  const days7 = [...Array(7)].map((_,i) => addDays(t, i-6));
  const supps = cfg.supplements || [];
  const daily = supps.filter(s => s.daily);
  const cutActive = d >= cfg.cut.start && cfg.phase === 'cut';
  return `<div class="head"><div><div class="eyebrow">Ernährung & Körper</div><h1>Ernährung</h1><div class="sub">Phase: ${esc(cfg.phase_label)}${cutActive ? '' : ` · Cut ab ${esc(fmtDate(cfg.cut.start))} geplant`}</div></div>
    <div class="row" style="gap:4px"><button class="btn sm" data-act="nutday" data-v="-1" aria-label="Vortag">‹</button><button class="btn sm" data-act="nutday" data-v="0">Heute</button><button class="btn sm" data-act="nutday" data-v="1" aria-label="Folgetag" ${d>=t?'disabled':''}>›</button></div></div>
  <div class="note" style="font-size:.88rem">Foto oder Text statt Zahlen? Schreib es unter <a href="#essen">Essen</a>, dort schätzt Claude die Werte (Kennzeichnung ${src('k','Coach-Schätzung')}). Schätzungen von Fotos liegen oft ±20 % daneben, Packungsangaben sind genauer.</div>
  <div class="grid g2">
    <section class="card stack"><div class="card-head"><h3>${esc(fmtDate(d, true))}</h3>${src('c')}</div>
      ${tg.key ? `<div class="stack" style="gap:6px"><div class="seg" role="group" aria-label="Trainingstag">${DT_ORDER.filter(x => cfg.day_types[x]).map(x => `<button data-act="nutdt" data-v="${x}" aria-pressed="${tg.key===x}">${esc(cfg.day_types[x].label||x)}</button>`).join('')}</div>
        <div class="muted" style="font-size:.82rem">${tg.auto ? `Automatisch aus Plan und Garmin: ${tg.autoInfo.min ? `${tg.autoInfo.n} Einheit${tg.autoInfo.n>1?'en':''}, ${fmtMin(tg.autoInfo.min)}` : 'kein Training'}. Tippen zum Ändern.` : `Manuell gesetzt. <button class="btn sm" data-act="nutdt" data-v="">Automatisch</button>`}${tg.desc ? ` · ${esc(tg.desc)}` : ''}</div></div>` : ''}
      ${macroRow('Kalorien', sum.kcal, tg.kcal, 'kcal', 'var(--fg)')}
      ${macroRow('Protein', sum.p, tg.protein, 'g', 'var(--str)')}
      ${macroRow('Kohlenhydrate', sum.c, tg.carbs, 'g', 'var(--bike)')}
      ${macroRow('Fett', sum.f, tg.fat, 'g', 'var(--swim)')}
      <div class="muted" style="font-size:.84rem">Ziel${tg.label ? ` (${esc(tg.label)})` : ''}: ${nf(tg.kcal,0)} kcal, ${tg.protein} g Protein (${nf(tg.protein/kg,1)} g/kg). Noch offen: <b class="num" style="color:var(--fg)">${nf(Math.max(0, tg.kcal - sum.kcal),0)} kcal</b> · ${nf(Math.max(0, tg.protein - sum.p),0)} g Protein.</div>
    </section>
    <section class="card stack"><div class="card-head"><h3>Mahlzeit eintragen</h3>${src('m')}</div>
      <label class="stack" style="gap:4px"><span class="muted" style="font-size:.84rem">Was</span><input type="text" data-draft="${k}name" value="${esc(draftVal(k+'name',''))}" placeholder="z. B. Haferflocken mit Milch und Banane"></label>
      <div class="grid g4" style="gap:8px">
        ${[['kcal','kcal'],['p','Protein g'],['c','KH g'],['f','Fett g']].map(([f,l]) => `<label class="stack" style="gap:4px"><span class="muted" style="font-size:.84rem">${l}</span><input type="number" inputmode="decimal" min="0" data-draft="${k}${f}" value="${esc(draftVal(k+f,''))}"></label>`).join('')}
      </div>
      <div class="row between"><span class="faint" style="font-size:.8rem">Wird für ${esc(fmtDate(d))} gespeichert.</span><button class="btn pri" data-act="nutadd">Hinzufügen</button></div>
    </section>
  </div>
  <section class="card stack"><div class="card-head"><h3>Mahlzeiten</h3><span class="muted num" style="font-size:.85rem">${meals.length} Einträge</span></div>
    ${meals.length ? `<div class="tbl-wrap"><table><thead><tr><th>Zeit</th><th>Mahlzeit</th><th class="r">kcal</th><th class="r">P</th><th class="r">KH</th><th class="r">F</th><th>Quelle</th><th></th></tr></thead><tbody>${meals.map(m => `<tr><td class="num">${esc(m.time||'')}</td><td>${esc(m.name)}${m.note?`<div class="faint" style="font-size:.8rem">${esc(m.note)}</div>`:''}</td><td class="r num">${nf(m.kcal,0)}</td><td class="r num">${nf(m.p,0)}</td><td class="r num">${nf(m.c,0)}</td><td class="r num">${nf(m.f,0)}</td><td>${src(m.src==='coach'?'k':'m', m.src==='coach'?'Coach':'manuell')}</td><td class="r"><button class="btn sm" data-act="nutdel" data-id="${esc(m.id)}" aria-label="${esc(m.name)} löschen">Löschen</button></td></tr>`).join('')}</tbody></table></div>` : `<div class="empty">Noch nichts eingetragen.</div>`}
  </section>
  <div class="grid g2">
    <section class="card stack"><div class="card-head"><h3>Supplements heute</h3>${src('m')}</div>
      ${daily.length ? daily.map(s => `<label class="row" style="gap:10px;align-items:flex-start;cursor:pointer;flex-wrap:nowrap"><input type="checkbox" data-act="nutsupp" data-id="${esc(s.id)}" ${day.supps?.[s.id]?'checked':''} style="margin-top:3px;width:18px;height:18px"><span><b>${esc(s.name)}</b> <span class="muted">${esc(s.dose)}</span><div class="faint" style="font-size:.8rem">${esc(s.when||'')}</div></span></label>`).join('') : '<div class="empty">Keine täglichen Supplements hinterlegt.</div>'}
    </section>
    <section class="card stack"><div class="card-head"><h3>Letzte 7 Tage</h3>${src('c')}</div>
      ${barChart(days7.map(x => { const s = nutSum(x), g = dayTarget(x); return {label:WD[wday(x)], segs:[{v:s.p*4, c:'var(--str)'},{v:s.c*4, c:'var(--bike)'},{v:s.f*9, c:'var(--swim)'}], plan:g.key ? g.kcal : null, dim:x===t, tip:`${fmtDate(x)}${g.label?` · ${g.label}`:''}\n${nf(s.kcal,0)} von ${nf(g.kcal,0)} kcal\nProtein ${nf(s.p,0)} g · KH ${nf(s.c,0)} g · Fett ${nf(s.f,0)} g`}; }), {unit:'kcal', ref: cfg.day_types && cfg.phase==='cut' ? null : cfg.kcal, refLabel:'Ziel', H:190, legend:[['Protein','var(--str)'],['Kohlenhydrate','var(--bike)'],['Fett','var(--swim)'], ...(cfg.day_types && cfg.phase==='cut' ? [['Tagesziel (Umriss)','plan']] : [])]})}
      ${(() => { const ds = days7.filter(x => nutSum(x).kcal > 0); if(!ds.length) return ''; const eat = ds.reduce((a,x)=>a+nutSum(x).kcal,0), goal = ds.reduce((a,x)=>a+dayTarget(x).kcal,0); const diff = eat - goal; return `<div class="muted" style="font-size:.84rem">${ds.length} getrackte Tage: ${nf(eat,0)} von ${nf(goal,0)} kcal · Bilanz <b class="num" style="color:var(--fg)">${diff>0?'+':''}${nf(diff,0)} kcal</b> zum Tagesziel</div>`; })()}
    </section>
  </div>
  <div class="grid g2">
    <section class="card stack"><div class="card-head"><h3>Gewicht</h3>${src('m')}</div>
      <div class="muted" style="font-size:.85rem">Morgens, nüchtern, nach dem Toilettengang. Gezählt wird der Wochenschnitt: Schwankungen von 1–2 kg am Tag sind Wasser, kein Fett.</div>
      <div class="grid g3" style="gap:8px">
        <label class="stack" style="gap:4px"><span class="muted" style="font-size:.84rem">Gewicht heute kg</span><input type="text" inputmode="decimal" data-draft="${k}kg" value="${esc(draftVal(k+'kg', ''))}" placeholder="${esc(nf(nutDay(t).weight_kg ?? cur?.kg, 1))}"></label>
        <label class="stack" style="gap:4px"><span class="muted" style="font-size:.84rem">Körperfett % (optional)</span><input type="text" inputmode="decimal" data-draft="${k}kfa" value="${esc(draftVal(k+'kfa', ''))}" placeholder="${esc(cur?.kfa ?? '–')}"></label>
        <div class="stack" style="gap:4px;justify-content:flex-end"><button class="btn pri" data-act="nutweight">Speichern</button></div>
      </div>
      ${pts.length >= 2 ? lineChart(pts, {color:'var(--fg)', yLabel:'Gewicht (kg)', invert:false, dig:1, fmt:v => nf(v,1)+' kg'}) : `<div class="empty">Startwert ${nf(cfg.start.kg,1)} kg vom ${esc(fmtDate(cfg.start.date))}, der Verlauf erscheint ab dem ersten Wochenwert.</div>`}
    </section>
    <section class="card stack"><div class="card-head"><h3>Ziel ${cfg.goal.kfa} % Körperfett</h3>${src('c')}</div>
      <div class="grid g3" style="gap:8px">
        <div class="kpi"><span class="l">Aktuell</span><span class="v num">${nf(kg,1)}<small>kg</small></span><span class="l">${nf(kfa,0)} % KFA</span></div>
        <div class="kpi"><span class="l">Fettfreie Masse</span><span class="v num">${nf(ffm,1)}<small>kg</small></span><span class="l">soll gleich bleiben</span></div>
        <div class="kpi"><span class="l">Zielgewicht</span><span class="v num">≈ ${nf(goalKg,0)}<small>kg</small></span><span class="l">bei gleicher fettfreier Masse</span></div>
      </div>
      <div class="muted" style="font-size:.85rem">${esc(cfg.cut.note)} Mit 0,4 kg pro Woche dauert der Weg etwa ${Math.max(1, Math.round((kg-goalKg)/0.4))} Wochen. Bricht die Kraft deutlich ein oder fällt der Schlaf unter 7 h, wird das Defizit kleiner.</div>
      <div class="faint" style="font-size:.8rem">Körperfett per Waage liegt oft 2–4 Prozentpunkte daneben. Wichtiger als die Zahl ist, dass Kraftwerte und Trainingsleistung stabil bleiben.</div>
    </section>
  </div>
  <section class="card stack"><div class="card-head"><h3>Supplement-Liste</h3>${src('k')}</div>
    ${supps.length ? `<div class="tbl-wrap"><table><thead><tr><th>Supplement</th><th>Dosis</th><th>Wann</th><th>Warum</th><th>Evidenz</th></tr></thead><tbody>${supps.map(s => `<tr><td><b>${esc(s.name)}</b></td><td>${esc(s.dose)}</td><td>${esc(s.when||'')}</td><td>${esc(s.why||'')}</td><td>${esc(s.evidence||'')}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Liste wird geladen.</div>'}
    <div class="faint" style="font-size:.8rem">Keine Medikamente, keine Diagnose. Bei Vorerkrankungen oder Dauermedikation vorher ärztlich abklären. Vitamin D und Eisen nur nach Blutwert dosieren.</div>
  </section>`;
}
async function nutEdit(d, ops, msg){
  if(!guardWrite()) return false;
  const data = {base:{date:d, meals:[], supps:{}}, ...ops, merge:{...(ops.merge||{}), updated_at:nowIso()}};
  try{ await enqueue('nutrition/n-'+d, () => S.db.doc('nutrition/n-'+d).edit(data)); if(msg) toast(msg); return true; }catch(e){ toast(errText(e)); return false; }
}
const toNum = v => v===''||v==null ? null : Number(String(v).replace(',','.'));
const clock = () => { const n = new Date(); return `${pad(n.getHours())}:${pad(n.getMinutes())}`; };
async function nutAdd(){
  const d = S.nut.day || today(), k = 'nut|';
  const name = (S.drafts[k+'name']||'').trim(); const kcal = toNum(S.drafts[k+'kcal']);
  if(!name || kcal==null || isNaN(kcal)){ toast('Bitte mindestens Name und kcal eintragen.'); return; }
  const m = {id:uid('m'), name, kcal, p:toNum(S.drafts[k+'p'])||0, c:toNum(S.drafts[k+'c'])||0, f:toNum(S.drafts[k+'f'])||0, time: d===today() ? clock() : '', src:'manuell', ts:nowIso()};
  if(await nutEdit(d, {push:{meals:[m]}}, 'Mahlzeit gespeichert')) ['name','kcal','p','c','f'].forEach(f => delete S.drafts[k+f]);
}
const nutDel = (id, d) => nutEdit(d || S.nut.day || today(), {pull:{meals:[id]}}, 'Gelöscht');
const nutSupp = (id, on) => nutEdit(S.nut.day || today(), {merge:{supps:{[id]:on}}});
/* Tagesgewicht: Der Wochenwert ist der Schnitt aus den Tageswerten in der Notiz, z. B. „76,8 (28.12.), 77,25 (29.12.)“. */
function weekWeight(cur, date, kg){
  const vals = new Map([...String(cur?.note||'').matchAll(/(\d{2,3}(?:,\d+)?) \((\d{1,2})\.(\d{1,2})\.\)/g)].map(m => [`${pad(m[3])}-${pad(m[2])}`, +m[1].replace(',','.')]));
  vals.set(date.slice(5), kg);
  const ws = weekStart(date), list = [...Array(7)].map((_,i) => addDays(ws,i)).filter(x => vals.has(x.slice(5))).map(x => [x, vals.get(x.slice(5))]);
  return {week:ws, kg:Math.round(list.reduce((a,x) => a+x[1], 0)/list.length*10)/10, measured:date, note:list.map(([x,v]) => `${v.toLocaleString('de-DE',{maximumFractionDigits:2})} (${+x.slice(8)}.${+x.slice(5,7)}.)`).join(', ')};
}
async function nutWeight(){
  if(!guardWrite()) return;
  const k = 'nut|', d = today(), kg = toNum(S.drafts[k+'kg']), kfa = toNum(S.drafts[k+'kfa']), id = 'w-'+weekStart(d), cur = S.body.get(id);
  if(kg==null && kfa!=null && cur){ try{ await enqueue('body/'+id, () => S.db.doc('body/'+id).edit({merge:{kfa, updated_at:nowIso()}})); delete S.drafts[k+'kfa']; toast('Körperfett gespeichert'); }catch(e){ toast(errText(e)); } return; }
  if(!(kg >= 40 && kg <= 150)){ toast('Bitte ein gültiges Gewicht in kg eintragen.'); return; }
  const w = weekWeight(cur, d, kg);
  try{
    await nutEdit(d, {merge:{weight_kg:kg}});
    await enqueue('body/'+id, () => S.db.doc('body/'+id).edit({base:{kfa:null}, merge:{...w, ...(kfa!=null?{kfa}:{}), source:'manuell', updated_at:nowIso()}}));
    delete S.drafts[k+'kg']; delete S.drafts[k+'kfa']; S.essen.panel = null; toast(`${nf(kg,1)} kg gespeichert · Wochenschnitt ${nf(w.kg,1)} kg`); schedule();
  }catch(e){ toast(errText(e)); }
}

/* ---------- Essen: Chat, Schnelleintrag, Gewicht ---------- */
function mdInline(t){ return esc(t).replace(/\*\*(.+?)\*\*/g,'<b>$1</b>').replace(/(^|\s)\*(\S[^*]*?)\*(?=\s|[.,;:!?)]|$)/g,'$1<i>$2</i>'); }
function md(t){
  const out = []; let list = null, table = null;
  const flush = () => { if(list){ out.push(`<ul>${list.map(x => `<li>${mdInline(x)}</li>`).join('')}</ul>`); list = null; } if(table){ const [h,...b] = table; out.push(`<div class="tbl-wrap"><table><thead><tr>${h.map(c => `<th>${mdInline(c)}</th>`).join('')}</tr></thead><tbody>${b.map(x => `<tr>${x.map(c => `<td>${mdInline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`); table = null; } };
  for(const l of String(t||'').split('\n')){
    const s = l.trim();
    if(/^\|.*\|$/.test(s)){ if(list) flush(); if(/^\|[\s:|-]+\|$/.test(s)) continue; (table = table||[]).push(s.slice(1,-1).split('|').map(c => c.trim())); continue; }
    const li = s.match(/^(?:[-*•]|\d+\.)\s+(.*)/); if(li){ if(table) flush(); (list = list||[]).push(li[1]); continue; }
    flush(); if(s) out.push(`<p>${mdInline(s.replace(/^#+\s*/,''))}</p>`);
  }
  flush(); return out.join('');
}
const chatOffen = () => { const done = new Set(S.chat.flatMap(m => m.reply_to||[])); return S.chat.filter(m => m.role==='dex' && !done.has(m.id)); };
const chatNeu = () => { let seen = ''; try{ seen = localStorage.getItem('coach-chat-seen')||''; }catch{} const l = S.chat.filter(m => m.role==='coach').at(-1); return !!l && l.ts > seen; };
function eatFrequent(){
  const from = addDays(today(), -45), m = new Map();
  for(const [id,d] of S.nutrition) if(id.slice(2) >= from) for(const x of d.meals||[]){ const o = m.get(x.name) || {n:0, last:''}; m.set(x.name, {...(id>o.last ? {x, last:id} : {x:o.x, last:o.last}), n:o.n+1}); }
  return [...m.values()].sort((a,b) => b.n-a.n || (a.last<b.last?1:-1)).slice(0,14).map(o => o.x);
}
function chatDone(m){
  const items = (m.done||[]).map(x => {
    if(x.art==='gewicht') return `<div class="log"><span class="ck">✓</span><span>Gewicht <b class="num">${nf(x.kg,2).replace(/0$/,'')} kg</b><small>Wochenschnitt ${nf(x.schnitt,1)} kg</small></span></div>`;
    if(x.art==='merken') return `<div class="log"><span class="ck">✓</span><span>Gemerkt<small>${esc(x.text)}</small></span></div>`;
    if(x.art==='essen_loeschen') return `<div class="log"><span class="ck">–</span><span>${esc(x.name)}<small>gelöscht</small></span></div>`;
    if(x.art!=='essen_neu' && x.art!=='essen_aendern') return '';
    const cur = (nutDay(x.date).meals||[]).find(y => y.id===x.id);
    return `<div class="log${cur?'':' off'}"><span class="ck">${cur?'✓':'–'}</span><span>${esc((cur||x).name)}<small class="num">${cur?`${nf(cur.kcal,0)} kcal · ${nf(cur.p,0)} g Protein${x.date!==today()?` · ${fmtDate(x.date)}`:''}${x.art==='essen_aendern'?' · geändert':''}`:'nicht mehr eingetragen'}</small></span>${cur?`<button class="btn sm" data-act="eatdel" data-id="${esc(x.id)}" data-d="${esc(x.date)}" aria-label="${esc(cur.name)} entfernen">Entfernen</button>`:''}</div>`;
  }).join('');
  const st = m.stand && (m.done||[]).some(x => x.date && x.art!=='gewicht') ? `<div class="stand num">${m.stand.date===ymd(new Date(m.ts))?'Danach':fmtDate(m.stand.date)}: ${nf(m.stand.kcal,0)} von ${nf(m.stand.kcal_ziel,0)} kcal · ${nf(m.stand.p,0)} von ${nf(m.stand.p_ziel,0)} g Protein</div>` : '';
  return items || st ? `<div class="logs">${items}${st}</div>` : '';
}
function eatPanel(){
  const p = S.essen.panel, t = today();
  if(p==='schnell'){ const l = eatFrequent(); return `<div class="eat-panel"><div class="eyebrow">Oft gegessen · Tippen trägt sofort ein</div>${l.length ? `<div class="quick">${l.map((m,i) => `<button data-act="eatquick" data-i="${i}"><span>${esc(m.name)}</span><small class="num">${nf(m.kcal,0)} kcal · ${nf(m.p,0)} g</small></button>`).join('')}</div>` : '<div class="muted">Erscheint, sobald du ein paar Tage getrackt hast.</div>'}<a href="#ernaehrung" class="muted" style="font-size:.86rem">Mit genauen Werten eintragen</a></div>`; }
  if(p==='liste'){ const l = (nutDay(t).meals||[]).slice().sort((a,b) => (a.time||'')<(b.time||'')?-1:1); return `<div class="eat-panel">${l.length ? `<div class="logs">${l.map(m => `<div class="log"><span class="num faint">${esc(m.time||'–')}</span><span>${esc(m.name)}<small class="num">${nf(m.kcal,0)} kcal · ${nf(m.p,0)} P · ${nf(m.c,0)} KH · ${nf(m.f,0)} F</small></span><button class="btn sm" data-act="eatdel" data-id="${esc(m.id)}" data-d="${t}" aria-label="${esc(m.name)} entfernen">Entfernen</button></div>`).join('')}</div>` : '<div class="muted">Heute ist noch nichts eingetragen.</div>'}<a href="#ernaehrung" class="muted" style="font-size:.86rem">Verlauf, Makros und Supplements</a></div>`; }
  if(p==='gewicht'){ const w = S.body.get('w-'+weekStart(t)), v = S.body.get('w-'+addDays(weekStart(t),-7)); return `<div class="eat-panel"><div class="row" style="flex-wrap:nowrap;align-items:end"><label class="f" style="flex:1">Gewicht heute (kg)<input type="text" inputmode="decimal" data-draft="nut|kg" id="eat-kg" value="${esc(draftVal('nut|kg', ''))}" placeholder="${esc(nf(nutDay(t).weight_kg ?? w?.kg ?? 76, 1))}"></label><button class="btn pri" data-act="nutweight">Speichern</button></div><div class="muted num" style="font-size:.86rem">Schnitt diese Woche <b style="color:var(--fg)">${nf(w?.kg,1)} kg</b> · letzte Woche ${nf(v?.kg,1)} kg</div>${w?.note?`<div class="faint num" style="font-size:.8rem">${esc(w.note)}</div>`:''}</div>`; }
  return '';
}
function vEssen(){
  if(!loadedAll()) return waitBlock('Essen');
  const t = today(), s = nutSum(t), g = dayTarget(t), kg = nutDay(t).weight_kg, n = (nutDay(t).meals||[]).length, rest = g.kcal - s.kcal, pr = g.protein - s.p, offen = chatOffen(), seit = offen.length ? (Date.now()-Date.parse(offen[0].ts))/1000 : 0;
  const tab = (k,l,v) => `<button data-act="eatpanel" data-v="${k}" aria-expanded="${S.essen.panel===k}"><span>${l}</span>${v?`<b class="num">${v}</b>`:''}</button>`;
  let day = '';
  const msgs = S.chat.slice(-60).map(m => {
    const d = ymd(new Date(m.ts)), sep = d!==day ? `<div class="day">${d===t?'Heute':esc(fmtDate(d))}</div>` : ''; day = d;
    if(m.role==='dex') return `${sep}<div class="msg me">${m.thumb?`<img src="${esc(m.thumb)}" alt="Foto vom Essen">`:''}${m.text?`<div>${esc(m.text).replace(/\n/g,'<br>')}</div>`:''}</div>`;
    return `${sep}<div class="msg${m.fehler?' err':''}">${md(m.text)}${chatDone(m)}${m.fehler?`<div><button class="btn sm" data-act="chatretry" data-id="${esc(m.id)}">Nochmal versuchen</button></div>`:''}</div>`;
  }).join('');
  return `<h1 class="vh">Essen</h1><section class="eat-bar">
    <div class="eat-top"><div><span class="big num">${nf(Math.abs(rest),0)}</span><span class="u">kcal ${rest<0?'über Ziel':'offen'}</span></div><div><span class="big num">${nf(Math.max(0,pr),0)}</span><span class="u">g Protein offen</span></div></div>
    <div class="eat-bars"><div class="bar" role="img" aria-label="${nf(s.kcal,0)} von ${nf(g.kcal,0)} kcal"><i style="width:${Math.min(100,s.kcal/g.kcal*100)}%;--c:var(--fg)"></i></div><div class="bar" role="img" aria-label="${nf(s.p,0)} von ${nf(g.protein,0)} g Protein"><i style="width:${Math.min(100,s.p/g.protein*100)}%;--c:var(--str)"></i></div></div>
    <div class="faint num" style="font-size:.78rem">${nf(s.kcal,0)} von ${nf(g.kcal,0)} kcal · ${nf(s.p,0)} von ${nf(g.protein,0)} g${g.label?` · ${esc(g.label==='Ruhetag'?g.label:g.label+'er Tag')}`:''}</div>
    <div class="eat-tabs">${tab('schnell','Schnell')}${tab('liste','Gegessen', n||'')}${tab('gewicht','Gewicht', kg?nf(kg,1):'')}</div>${eatPanel()}</section>
  <div class="chat">${msgs || `<div class="msg"><p><b>Schreib einfach, was du gegessen hast.</b> Ich schätze die Werte und trage sie ein. Fotos, dein Gewicht und Fragen gehen auch.</p></div><div class="sugg">${['Rührei-Wrap mit Schmelzkäse gegessen','Was passt heute noch rein?','Shake mit fettarmer Milch'].map(x => `<button data-act="chatsugg" data-v="${esc(x)}">${esc(x)}</button>`).join('')}</div>`}
  ${offen.length ? (window.coachStore.status.pending && !navigator.onLine ? '<div class="msg wait">Wird gesendet, sobald du Internet hast.</div>' : S.essen.fehlt ? `<div class="msg err"><p>${esc(S.essen.fehlt)}</p><div><button class="btn sm" data-act="chatkick">Nochmal versuchen</button></div></div>` : seit > 180 ? '<div class="msg wait"><p>Das dauert länger als sonst.</p><div><button class="btn sm" data-act="chatkick">Nochmal anstoßen</button></div></div>' : '<div class="msg wait" role="status"><span class="dots" aria-hidden="true"><i></i><i></i><i></i></span> Claude antwortet, meist in unter einer Minute</div>') : ''}</div>`;
}
/* Eingabezeile liegt außerhalb der Ansicht, damit Aktualisierungen nicht in den Text greifen. */
function chatRahmen(unten){
  const an = S.view==='essen' && S.dbState==='ok';
  document.body.classList.toggle('chat-on', an); $('#composer').hidden = !an;
  const f = S.essen.foto; $('#cmp-foto').hidden = !f; $('#cmp-foto').innerHTML = f ? `<img src="${esc(f.thumb)}" alt="Angehängtes Foto"><button type="button" class="btn sm" data-act="chatfotoweg">Foto entfernen</button>` : '';
  $('#cmp-send').disabled = S.essen.sendet;
  if(!an) return;
  const l = S.chat.at(-1); if(l && document.visibilityState==='visible') try{ localStorage.setItem('coach-chat-seen', l.ts); }catch{}
  if(unten && S.chat.length){ S.essen.ende = false; window.scrollTo(0, document.documentElement.scrollHeight); }
}
function chatHoehe(){ const el = $('#cmp-text'); el.style.height = 'auto'; el.style.height = Math.min(140, el.scrollHeight+2)+'px'; }
async function chatFoto(file){
  try{
    const bmp = await createImageBitmap(file), jpg = (max, q) => { const z = Math.min(1, max/Math.max(bmp.width, bmp.height)), c = document.createElement('canvas'); c.width = Math.round(bmp.width*z); c.height = Math.round(bmp.height*z); c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', q); };
    S.essen.foto = {b64:jpg(1280,.8).split(',')[1], thumb:jpg(240,.6)}; chatRahmen(false);
  }catch(e){ toast('Das Foto lässt sich nicht lesen. Versuch ein anderes.'); }
}
async function chatSend(){
  const el = $('#cmp-text'), text = el.value.trim(), foto = S.essen.foto;
  if((!text && !foto) || S.essen.sendet || !guardWrite()) return;
  if(foto && !navigator.onLine){ toast('Für Fotos brauchst du Internet.'); return; }
  S.essen.sendet = true; $('#cmp-send').disabled = true;
  try{
    const sha = foto ? await window.coachStore.uploadFoto(foto.b64) : null;
    await S.db.doc('chat/'+uid('u')).set({ts:nowIso(), role:'dex', text, ...(sha?{foto:sha, thumb:foto.thumb}:{})});
    el.value = ''; S.essen.foto = null; S.essen.panel = null; S.essen.ende = true; S.essen.fehlt = null; chatHoehe();
    window.coachStore.sync().then(() => chatKick());
  }catch(e){ toast(errText(e)); }
  finally{ S.essen.sendet = false; render(); }
}
/* Weckt den Antwort-Dienst. Er bleibt nach einer Antwort kurz wach (wach_bis), dann ist kein neuer Start nötig. */
async function chatKick(hart){
  const wach = Math.max(S.essen.kick + 125e3, Date.parse(S.chat.filter(m => m.wach_bis).at(-1)?.wach_bis || 0) || 0);
  if((!hart && Date.now() < wach) || !navigator.onLine || S.dbState!=='ok') return;
  S.essen.kick = Date.now();
  try{ await window.coachStore.startChat(); S.essen.fehlt = null; }
  catch(e){ S.essen.kick = 0; S.essen.fehlt = e.status===403 ? 'Dein Zugangsschlüssel darf den Chat nicht starten. Er braucht „Actions: Read and write“.' : e.status===404 ? 'Der Chat ist im Repo noch nicht eingerichtet.' : null; schedule(); }
}
setInterval(() => {
  if(S.dbState!=='ok' || document.visibilityState!=='visible' || !navigator.onLine) return;
  const o = chatOffen(); if(!o.length) return;
  const alt = Date.now()-Date.parse(o[0].ts); if(alt > 864e5) return;
  if(alt < 6e5) window.coachStore.sync();
  if(alt > 5e4 && Date.now()-S.essen.kick > 9e4 && !S.essen.fehlt && !window.coachStore.status.pending) chatKick(true);
  if(S.view==='essen') schedule();
}, 5000);
$('#composer').addEventListener('submit', ev => { ev.preventDefault(); chatSend(); });
$('#cmp-text').addEventListener('input', chatHoehe);
$('#cmp-text').addEventListener('focus', () => { document.body.classList.add('tippt'); chatKick(); });
$('#cmp-text').addEventListener('blur', () => setTimeout(() => document.body.classList.remove('tippt'), 120));
$('#cmp-text').addEventListener('keydown', ev => { if(ev.key==='Enter' && !ev.shiftKey && !ev.isComposing){ ev.preventDefault(); chatSend(); } });
$('#cmp-file').addEventListener('change', ev => { const f = ev.target.files[0]; ev.target.value = ''; if(f) chatFoto(f); });
if(window.visualViewport) for(const e of ['resize','scroll']) visualViewport.addEventListener(e, () => document.documentElement.style.setProperty('--kb', Math.max(0, Math.round(innerHeight - visualViewport.height - visualViewport.offsetTop))+'px'));

/* ---------- Strategie ---------- */
function vSwim(){
  if(!loadedAll()) return waitBlock('Schwimmen');
  const X = meta('swim'), t = today();
  if(!X) return `<div class="empty">Noch keine Schwimmstrategie hinterlegt.</div>`;
  const next = sessionsArr().filter(s => s.sport==='swim' && s.status==='geplant' && s.date>=t).slice(0,3);
  const li = (inner) => `<div class="li" style="grid-template-columns:minmax(0,1fr);gap:4px;padding:12px 0">${inner}</div>`;
  const two = (a,b) => `<div class="row between" style="gap:4px 12px"><b>${esc(a)}</b><span class="muted num" style="font-size:.85rem">${esc(b)}</span></div>`;
  return `<div class="head"><div><div class="eyebrow">${esc(meta('race')?.name || 'Mitteldistanz')}</div><h1>Schwimmen</h1><div class="sub">${esc(X.goal)}</div></div>${src('k')}</div>
  <section class="card stack sport-swim"><p style="font-size:1.05rem"><b>${esc(X.headline)}</b></p>
    <div class="list">${(X.facts||[]).map(f => li(`<span class="muted" style="font-size:.86rem">${esc(f[0])}</span><div><b>${esc(f[1])}</b> <span class="muted">→ ${esc(f[2])}</span></div>`)).join('')}</div></section>
  ${next.length?`<section class="card stack"><div class="card-head"><h3>Nächste Einheiten</h3></div><div class="list">${next.map(s => li(`${two(s.title, fmtDate(s.date)+(s.time?' · '+s.time:''))}${(s.structure||[]).filter(q => q.main).map(q => `<div style="font-size:.92rem">${esc(q.t)}</div>`).join('')}`)).join('')}</div></section>`:''}
  <section class="card stack"><div class="card-head"><h3>Stufenplan</h3></div><p class="muted" style="font-size:.88rem">${esc(X.ladder_note||'')}</p>
    <div class="list">${(X.ladder||[]).map(l => li(two(l.n+' · '+l.set, l.when))).join('')}</div></section>
  <div class="grid g2">
    <section class="card stack"><div class="card-head"><h3>Drei Einheiten pro Woche</h3></div><div class="list">${(X.week||[]).map(w => li(`<b>${esc(w[0])}: ${esc(w[1])}</b><span class="muted" style="font-size:.88rem">${esc(w[2])}</span>`)).join('')}</div>
      <div class="card-head" style="margin-top:8px"><h3>Technik: immer nur ein Thema</h3></div><div class="list">${(X.focus||[]).map(f => li(`${two(f[1], f[0])}<span class="muted" style="font-size:.88rem">${esc(f[2])}</span>`)).join('')}</div></section>
    <section class="card stack"><div class="card-head"><h3>Regeln</h3></div>${(X.rules||[]).map(r => `<div class="note" style="font-size:.88rem">${esc(r)}</div>`).join('')}</section>
  </div>
  <section class="card stack"><div class="card-head"><h3>Warum so</h3></div>${(X.why||[]).map(w => `<div class="note ${esc(w.level||'')}">${esc(w.text)}</div>`).join('')}</section>
  <div class="grid g2">
    <section class="card stack"><div class="card-head"><h3>Kontrollpunkte</h3></div><div class="list">${(X.checkpoints||[]).map(c => li(`<b>${esc(c.when)}: ${esc(c.goal)}</b><span class="muted" style="font-size:.88rem">Sonst: ${esc(c.else)}</span>`)).join('')}</div></section>
    ${X.club?`<section class="card stack"><div class="card-head"><h3>${esc(X.club.title)}</h3></div><p style="font-size:.92rem">${esc(X.club.text)}</p><div class="list">${(X.club.slots||[]).map(s => li(esc(s))).join('')}</div><p class="faint" style="font-size:.8rem">${esc(X.club.note||'')}</p></section>`:''}
  </div>`;
}
function vStrategy(){
  if(!loadedAll()) return waitBlock('Strategie');
  const X = meta('strategy'), t = today();
  if(!X) return `<div class="empty">Noch keine Strategie hinterlegt. Schreib im Chat „Strategie erstellen“.</div>`;
  const ph = X.phases||[], cur = ph.find(p => t>=p.start && t<=p.end), ws = weekStart(t);
  const tbl = (head, rows) => `<div class="tbl-wrap"><table><thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
  const td = (a, wide) => a.map((v,i) => `<td class="${i?'num':''}" style="${i?(wide?'':'white-space:normal;min-width:74px'):'font-weight:600;white-space:nowrap'}">${esc(v)}</td>`).join('');
  const line = (k, v) => v ? `<div class="sport-${k}" style="display:flex;gap:8px;align-items:baseline;font-size:.86rem"><span class="dot s"></span><span><span class="muted">${esc(sp(k))}:</span> ${esc(v)}</span></div>` : '';
  return `<div class="head"><div><div class="eyebrow">${esc(meta('race')?.name || 'Mitteldistanz')}</div><h1>Strategie</h1><div class="sub">${esc(X.goal)}</div></div>${src('k')}</div>
  <section class="card stack"><p style="font-size:1.05rem"><b>${esc(X.headline)}</b></p>${(X.why||[]).map(w => `<div class="note ${esc(w.level||'')}">${esc(w.text)}</div>`).join('')}${X.reviewed?`<p class="faint" style="font-size:.8rem">${esc(X.reviewed)}</p>`:''}</section>
  <section class="card stack"><div class="card-head"><h3>${esc(X.block?.title||'Aktueller Block')}</h3></div><p class="muted" style="font-size:.88rem">${esc(X.block?.note||'')}</p>
    <div class="list">${(X.block?.weeks||[]).map(w => `<div class="li" style="grid-template-columns:minmax(0,1fr);gap:5px;padding:12px 0;${addDays(w.start,6)<t?'opacity:.55':''}"><div class="row between" style="gap:4px 12px"><b>${esc(w.kw)} <span class="muted num" style="font-weight:400;font-size:.85rem">ab ${esc(fmtDate(w.start))}</span>${w.start===ws?' <span class="badge-key">JETZT</span>':''}</b><b class="num">${esc(w.h)} h</b></div><div class="row" style="gap:4px 16px">${line('swim',w.swim)}${line('bike',w.bike)}${line('run',w.run)}</div>${w.note?`<div class="muted" style="font-size:.86rem">${esc(w.note)}</div>`:''}</div>`).join('')}</div></section>
  <div class="grid g2">
    <section class="card stack"><div class="card-head"><h3>Standardwoche</h3></div>${tbl(['Tag','Morgens','Nachmittags / abends'], (X.week||[]).map(r => `<tr>${td(r)}</tr>`))}
      ${(X.variants||[]).map(v => `<div style="font-size:.88rem"><b>${esc(v.name)}:</b> <span class="muted">${esc(v.text)}</span></div>`).join('')}</section>
    <section class="card stack"><div class="card-head"><h3>Mindestwoche</h3></div><p class="muted" style="font-size:.88rem">Für Klausuren, Stress und schlechte Wochen. Rund 3,5 h, zählt als geschafft.</p>
      <div class="list">${(X.minimum||[]).map(m => `<div class="li" style="grid-template-columns:1fr"><b>${esc(m)}</b></div>`).join('')}</div>
      <div class="card-head" style="margin-top:8px"><h3>Regeln</h3></div>${(X.rules||[]).map(r => `<div class="note" style="font-size:.88rem">${esc(r)}</div>`).join('')}</section>
  </div>
  <section class="card stack"><div class="card-head"><h3>Phasen bis zum Rennen</h3></div>
    <div aria-hidden="true" style="display:flex;gap:3px;height:14px">${ph.map(p => `<i data-tip="${esc(p.name)}" style="flex:${Math.max(1,diffDays(p.start,p.end))};border-radius:3px;background:${p===cur?'var(--fg)':t>p.end?'var(--line-2)':'var(--line)'}"></i>`).join('')}</div>
    <div class="list">${ph.map(p => `<div class="li" style="grid-template-columns:minmax(0,1fr);gap:6px;padding:14px 0"><div class="row between" style="gap:4px 12px"><b style="font-size:1.02rem">${esc(p.name)}</b><span class="muted num" style="font-size:.85rem">${esc(fmtDate(p.start))} – ${esc(fmtDate(p.end))} ${esc(p.end.slice(0,4))}</span></div>
      <div style="font-size:.92rem">${p===cur?'<span class="badge-key" style="margin-right:6px">JETZT</span>':''}${esc(p.focus)} <b class="num">${esc(p.hours)}</b> <span class="muted">Ausdauer pro Woche</span></div>
      ${['swim','bike','run','strength'].map(k => line(k, p[k])).join('')}</div>`).join('')}</div></section>
  <section class="card stack"><div class="card-head"><h3>Was du können musst</h3>${src('c')}</div>
    ${tbl(['Kennwert','Heute','Echte Finisher knapp unter 5:00','A · unter 5:00','B · 5:15'], (X.targets||[]).map(r => `<tr>${td(r,true)}</tr>`))}<p class="faint" style="font-size:.8rem">${esc(X.source||'')}</p></section>
  <div class="grid g2">
    <section class="card stack"><div class="card-head"><h3>Checkpoints</h3></div><div class="list">${(X.checkpoints||[]).map(c => `<div class="li" style="grid-template-columns:minmax(0,1fr);gap:4px;padding:12px 0"><b>${esc(c.when)}</b><div style="font-size:.88rem"><b>A</b> ${esc(c.a)}</div><div class="muted" style="font-size:.88rem"><b>B</b> ${esc(c.b)}</div>${c.s?`<div class="sport-strength" style="font-size:.88rem"><span class="dot s" style="margin-right:6px"></span>${esc(c.s)}</div>`:''}${c.note?`<div class="faint" style="font-size:.8rem">${esc(c.note)}</div>`:''}</div>`).join('')}</div></section>
    <section class="card stack"><div class="card-head"><h3>Rennen auf dem Weg</h3></div><div class="list">${(X.races||[]).map(r => `<div class="li" style="grid-template-columns:minmax(0,1fr);gap:4px;padding:12px 0"><div class="row between" style="gap:4px 12px"><b>${esc(r.name)}</b><span class="pill">${esc(r.prio)}</span></div><div class="muted" style="font-size:.88rem">${esc(r.date?fmtDate(r.date)+' '+r.date.slice(0,4):r.when)} · ${esc(r.dist)} · ${esc(r.why)}</div></div>`).join('')}</div></section>
  </div>`;
}

/* ---------- Prognose ---------- */
function vForecast(){
  if(!loadedAll()) return waitBlock('Prognose');
  const f = meta('forecast'); const race = meta('race') || {};
  if(!f) return `<div class="empty">Noch keine Prognose hinterlegt.</div>`;
  const rows = [['Ziel unter 4:00', race.splits_target], ['Etappenziel unter 5:00', race.splits_milestone], ['Theoretisch (Einzelleistungen)', f.theoretical], ['Realistisch heute', f.realistic?.splits]].filter(r => r[1]);
  const max = Math.max(...rows.map(r => Object.values(r[1]).reduce((a,b)=>a+b,0)));
  const keys = [['swim','Schwimmen','swim'],['t1','T1','t'],['bike','Rad','bike'],['t2','T2','t'],['run','Laufen','run']];
  return `<div class="head"><div><div class="eyebrow">IRONMAN 70.3 · 1,9 / 90 / 21,1 km</div><h1>Wettkampfprognose</h1><div class="sub">Stand ${esc(fmtDate(f.as_of,true))} · ${esc(f.course || '')}</div></div>${src('c','berechnet')}</div>
  ${zielCard()}
  ${f.next_race ? `<section class="card stack sport-run"><div class="card-head"><h3 class="row" style="gap:8px"><span class="dot s"></span>${esc(f.next_race.name)}</h3><span class="muted" style="font-size:.88rem">${esc(fmtDate(f.next_race.date,true))}${diffDays(today(), f.next_race.date)>=0?` · noch ${diffDays(today(), f.next_race.date)} Tage`:''}</span></div>
    <div class="grid g3"><div class="kpi"><span class="v num">${esc(f.next_race.range_txt)}</span><span class="l">realistische Spanne heute</span></div><div class="kpi"><span class="v num">${esc(f.next_race.target_txt)}</span><span class="l">Ziel · ${esc(f.next_race.pace_txt)}</span></div><div class="kpi"><span class="v num">${esc(f.next_race.garmin_txt)}</span><span class="l">Garmin-Prognose, ausgeruht</span></div></div>
    <p>${esc(f.next_race.verdict)}</p><div class="stack" style="gap:6px">${(f.next_race.rules||[]).map(x => `<div class="note" style="font-size:.88rem">${esc(x)}</div>`).join('')}</div></section>` : ''}
  <section class="card stack"><div class="card-head"><h3>Zeitleiste im Vergleich</h3><div class="legend">${keys.filter(k=>k[2]!=='t').map(k => `<span><span class="dot" style="background:var(--${k[2]})"></span>${k[1]}</span>`).join('')}<span><span class="dot" style="background:var(--rest)"></span>Wechsel</span></div></div>
    ${rows.map(([l,sp]) => { const tot = Object.values(sp).reduce((a,b)=>a+b,0); return `<div class="tl-row"><span class="tl-l" style="font-size:.9rem">${esc(l)}</span><div style="width:${tot/max*100}%"><div class="timeline">${keys.map(([k,n,c]) => `<i class="${c==='t'?'t':''}" style="flex:${sp[k]||0};${c!=='t'?`background:var(--${c})`:''}" data-tip="${esc(n)}: ${fmtClock(sp[k]||0)}">${(sp[k]||0)/tot>0.1?fmtClock(sp[k]):''}</i>`).join('')}</div></div><b class="num" style="font-family:var(--f-display);font-size:1.2rem;text-align:right">${fmtClock(tot)}</b></div>`; }).join('')}
  </section>
  <div class="grid g2">
    <section class="card stack"><div class="card-head"><h3>Realistische Spanne</h3></div><div class="kpi"><span class="v num">${esc(f.realistic?.range_txt||'')}</span><span class="l">unter Wettkampfbedingungen, flacher Kurs</span></div><p class="muted">${esc(f.verdict||'')}</p></section>
    <section class="card stack"><div class="card-head"><h3>Lücke zum Ziel</h3></div>
      <div class="tbl-wrap"><table><thead><tr><th>Disziplin</th><th class="r">Heute</th><th class="r">Sub 5</th><th class="r">Sub 4</th></tr></thead><tbody>${(f.gap||[]).map(g => `<tr><td>${esc(g.k)}</td><td class="r num">${esc(g.now)}</td><td class="r num">${esc(g.sub5)}</td><td class="r num">${esc(g.sub4)}</td></tr>`).join('')}</tbody></table></div>
    </section>
  </div>
  ${(f.targets||[]).length ? `<section class="card stack"><div class="card-head"><h3>Zielwerte für Sub 5 und Sub 4</h3>${src('k')}</div>
    <div class="tbl-wrap"><table><thead><tr><th>Kennwert</th><th class="r">Heute</th><th class="r">Sub 5</th><th class="r">Sub 4</th></tr></thead><tbody>${f.targets.map(g => `<tr><td>${esc(g.k)}</td><td class="r num">${esc(g.now)}</td><td class="r num">${esc(g.sub5)}</td><td class="r num">${esc(g.sub4)}</td></tr>`).join('')}</tbody></table></div>
    <div class="faint" style="font-size:.8rem">Sub 5 gilt für einen hügeligen Kurs, Sub 4 für einen flachen.</div></section>` : ''}
  <div class="grid g2">
    <section class="card stack"><h3>Annahmen</h3>${(f.assumptions||[]).map(a => `<div class="note" style="font-size:.88rem">${esc(a)}</div>`).join('')}</section>
    <section class="card stack"><h3>Was die Prognose verändert</h3>${(f.improves||[]).map(a => `<div class="note good" style="font-size:.88rem">${esc(a)}</div>`).join('')}${(f.worsens||[]).map(a => `<div class="note warn" style="font-size:.88rem">${esc(a)}</div>`).join('')}</section>
  </div>
  ${f.roadmap ? `<section class="card stack"><div class="card-head"><h3>Weg bis zur Mitteldistanz</h3>${src('k')}</div><div class="list">${f.roadmap.map(x => `<div class="li" style="grid-template-columns:minmax(90px,120px) 1fr"><b class="num" style="font-family:var(--f-display);font-size:1.05rem">${esc(x.when)}</b><div class="t"><b style="white-space:normal">${esc(x.title)}</b><span>${esc(x.text)}</span></div></div>`).join('')}</div></section>` : ''}`;
}

/* ---------- Log ---------- */
function vLog(){
  if(!S.loaded.changelog) return waitBlock('Coaching-Log');
  const list = S.changes.slice().sort((a,b) => a.ts<b.ts?1:-1);
  return `<div class="head"><div><div class="eyebrow">Nachvollziehbar</div><h1>Coaching-Log</h1><div class="sub">Jede Planänderung aus Chat oder Dashboard, mit Begründung.</div></div></div>
  ${list.length ? `<div class="stack" style="gap:10px">${list.map(c => `<article class="card stack" style="gap:6px"><div class="row between"><div class="row" style="gap:8px">${c.by==='coach'?src('k','Coach · Chat'):src('m','Dashboard')}<span class="muted" style="font-size:.85rem">${esc(fmtTs(c.ts))}</span></div>${c.session_id&&S.sessions.get(c.session_id)?`<button class="btn sm" data-open="${esc(c.session_id)}">${esc(c.session_title||'Einheit')}</button>`:''}</div>
  <h3>${esc(c.title||'Änderung')}</h3>${c.summary?`<p>${esc(c.summary)}</p>`:''}${c.before||c.after?`<div class="cmp" style="grid-template-columns:auto 1fr"><span class="h">Vorher</span><span>${esc(c.before||'–')}</span><span class="h">Nachher</span><span>${esc(c.after||'–')}</span></div>`:''}${c.reason?`<p class="muted" style="font-size:.9rem"><b style="color:var(--fg)">Grund:</b> ${esc(c.reason)}</p>`:''}${c.unchanged?`<p class="muted" style="font-size:.9rem"><b style="color:var(--fg)">Unverändert:</b> ${esc(c.unchanged)}</p>`:''}</article>`).join('')}</div>` : `<div class="empty">Noch keine Änderungen.</div>`}`;
}

/* ---------- Detail-Overlay ---------- */
function renderOverlay(){
  const o = $('#overlay');
  if(!S.open){ o.innerHTML = ''; return; }
  const s = S.sessions.get(S.open.id);
  if(!s){ o.innerHTML = ''; S.open = null; return; }
  const fin = S.open.finish;
  o.innerHTML = `<div class="scrim" data-act="close"><div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(s.title)}" data-stop="1">
    <div class="row between"><span class="eyebrow">Einheit · ${esc(s.id)}</span><button class="btn sm" data-act="close" aria-label="Schließen">Schließen</button></div>
    ${sessionCard(s, {full:s.sport!=='strength', noOpen:true})}
    ${fin && s.sport!=='strength' ? finishForm(s) : ''}
    <section class="stack"><h4>Verlauf</h4>${(s.history||[]).length ? `<div class="list">${s.history.slice().reverse().map(h => `<div class="li" style="grid-template-columns:auto 1fr"><span>${h.by==='coach'?src('k','Coach'):src('m','Dashboard')}</span><div class="t"><b style="font-weight:500;white-space:normal">${esc(h.change)}</b><span>${esc(fmtTs(h.ts))}</span></div></div>`).join('')}</div>` : '<div class="muted">Unverändert seit Planerstellung.</div>'}</section>
  </div></div>`;
}
function finishForm(s){
  const a = s.actual || {}, k = s.id+'|fin|';
  return `<section class="card stack"><h3>Ist-Werte & Feedback</h3>
    <div class="row">
      <label class="f">Status<select id="ff-st" data-draft="${esc(k)}st">${['abgeschlossen','teilweise','ausgefallen','verschoben'].map(v => `<option value="${v}" ${draftVal(k+'st', isDone(s)?s.status:'abgeschlossen')===v?'selected':''}>${STATUS[v]}</option>`).join('')}</select></label>
      <label class="f">Dauer (min)<input id="ff-dur" type="number" min="0" value="${esc(draftVal(k+'dur', a.duration_min ?? s.duration_min))}" data-draft="${esc(k)}dur" style="width:100px"></label>
      <label class="f">${s.sport==='swim'?'Meter':'Distanz (km)'}<input id="ff-km" type="number" min="0" step="${s.sport==='swim'?'50':'0.1'}" value="${esc(draftVal(k+'km', a.distance_km!=null ? (s.sport==='swim'?Math.round(a.distance_km*1000):a.distance_km) : ''))}" data-draft="${esc(k)}km" style="width:100px"></label>
      <label class="f">Ø HF<input id="ff-hr" type="number" min="40" max="220" value="${esc(draftVal(k+'hr', a.hr_avg ?? ''))}" data-draft="${esc(k)}hr" style="width:90px"></label>
      ${s.sport==='bike'||s.sport==='brick'?`<label class="f">Ø Watt<input id="ff-w" type="number" min="0" value="${esc(draftVal(k+'w', a.power_avg ?? ''))}" data-draft="${esc(k)}w" style="width:90px"></label>`:''}
      <label class="f">RPE (1–10)<input id="ff-rpe" type="number" min="1" max="10" value="${esc(draftVal(k+'rpe', a.rpe ?? ''))}" data-draft="${esc(k)}rpe" style="width:90px"></label>
    </div>
    <label class="f">Kommentar<textarea id="ff-fb" data-draft="${esc(k)}fb" placeholder="Wie hat es sich angefühlt? Abweichungen? Beschwerden?">${esc(draftVal(k+'fb', s.feedback?.text || ''))}</textarea></label>
    <div class="row"><button class="btn pri" data-act="savefinish" data-id="${esc(s.id)}">Speichern</button><button class="btn" data-act="cancelfinish">Abbrechen</button></div>
    <p class="faint" style="font-size:.8rem">Verschieben auf einen anderen Tag übernehme ich im Chat, damit die restliche Woche mitgeplant wird.</p>
  </section>`;
}

/* ---------- Charts ---------- */
function volumeChart(nWeeks, nFuture){
  const t = today(); const cw = weekStart(t);
  const weeks = []; for(let i=nWeeks-1;i>=0;i--) weeks.push(addDays(cw,-7*i)); for(let i=1;i<=nFuture;i++) weeks.push(addDays(cw,7*i));
  const data = weeks.map(ws => { const we = addDays(ws,6); const by = {}; CORE.forEach(k => by[k]=0);
    if(ws <= cw){ for(const a of acts()){ const d = actDate(a); if(d>=ws && d<=we && by[a.sport]!=null) by[a.sport] += (a.dur||0)/60; }
      for(const s of sessionsArr()) if(s.date>=ws && s.date<=we && isDone(s) && !s.actual?.garmin_id && s.source!=='garmin'){ const k = s.sport==='brick'?'bike':s.sport; if(by[k]!=null) by[k] += (s.actual?.duration_min||0)/60; } }
    const plan = sessionsArr().filter(s => s.date>=ws && s.date<=we && s.source!=='garmin').reduce((a,s)=>a+(s.duration_min||0),0)/60;
    return {ws, by, plan, future: ws>cw, cur: ws===cw}; });
  return barChart(data.map(d => ({label:`${parse(d.ws).getDate()}.${parse(d.ws).getMonth()+1}.`, segs:d.future?[]:CORE.map(k => ({v:d.by[k], c:`var(--${k==='strength'?'str':k})`, name:sp(k)})), plan:d.plan||null, dim:d.future,
    tip:`KW ${isoWeek(d.ws)}${d.cur?' (laufend)':d.future?' (geplant)':''}\n${d.future?'':CORE.map(k => `${sp(k)}: ${nf(d.by[k],1)} h`).join('\n')+'\n'}${d.plan?`Geplant: ${nf(d.plan,1)} h`:''}`})),
    {unit:'h', legend:[...CORE.map(k => [sp(k), `var(--${k==='strength'?'str':k})`]), ['Plan (Umriss)','plan']]});
}
function niceMax(v){ if(v<=0) return 1; const p = Math.pow(10, Math.floor(Math.log10(v))); const n = v/p; return (n<=1?1:n<=2?2:n<=2.5?2.5:n<=5?5:10)*p; }
let CH = [];
function slot(fn){ CH.push(fn); return `<div class="chartbox" data-ci="${CH.length-1}"></div>`; }
function paintCharts(){ document.querySelectorAll('#view .chartbox').forEach(b => { const f = CH[+b.dataset.ci]; if(f){ try{ b.innerHTML = f(Math.max(260, Math.round(b.clientWidth))); }catch(e){ console.error(e); } } }); }
let rsz = 0; window.addEventListener('resize', () => { clearTimeout(rsz); rsz = setTimeout(paintCharts, 150); });
function barChart(items, o={}){ return slot(W => barSvg(items, o, W)); }
function barSvg(items, o, W){
  const H = o.H || 220, L = 34, B = 24, T = 10, R = 6;
  const tot = items.map(it => Math.max(it.segs.reduce((a,s)=>a+(s.v||0),0), it.plan||0, o.ref||0));
  const max = niceMax(Math.max(...tot, 0.0001)*1.05);
  const n = items.length, bw = Math.min(38, (W-L-R)/n*0.62), step = (W-L-R)/n;
  const every = Math.max(1, Math.ceil(n * 40 / (W-L-R)));
  const y = v => T + (H-T-B) * (1 - v/max);
  const ticks = [0, max/2, max];
  let g = ticks.map(v => `<line class="gl" x1="${L}" x2="${W-R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L-6}" y="${y(v)+4}" text-anchor="end">${nf(v, max<5&&v%1?1:0)}</text>`).join('');
  items.forEach((it,i) => {
    const cx = L + step*i + step/2, x0 = cx - bw/2; let acc = 0;
    const segs = it.segs.filter(s => s.v>0);
    segs.forEach((s,j) => { const y1 = y(acc + s.v), y0 = y(acc); const h = Math.max(0, y0 - y1 - (j<segs.length-1?2:0)); const top = j===segs.length-1;
      // Balken aus einzelnen Linien, die oberste leuchtet
      for(let q = y0-2; q > y1+3; q -= 4) g += `<line x1="${x0}" x2="${x0+bw}" y1="${q}" y2="${q}" stroke="${s.c}" stroke-width="1.6" opacity="${(.38+.5*(y0-q)/Math.max(1,y0-y1)).toFixed(2)}"/>`;
      g += `<line class="hell" style="--c:${s.c}" x1="${x0}" x2="${x0+bw}" y1="${y1+1}" y2="${y1+1}" stroke="${s.c}" stroke-width="2.6"/>`;
      acc += s.v; });
    if(it.plan) g += `<rect x="${x0-2}" y="${y(it.plan)}" width="${bw+4}" height="${Math.max(1,y(0)-y(it.plan))}" rx="4" fill="none" stroke="var(--line-2)" stroke-width="1.2" stroke-dasharray="3 3"/>`;
    if((n-1-i) % every === 0) g += `<text x="${cx}" y="${H-6}" text-anchor="middle" ${it.dim?'opacity=".6"':''}>${esc(it.label)}</text>`;
    g += `<rect x="${L+step*i}" y="${T}" width="${step}" height="${H-T-B}" fill="transparent" data-tip="${esc(it.tip||'')}"/>`;
  });
  if(o.ref) g += `<line x1="${L}" x2="${W-R}" y1="${y(o.ref)}" y2="${y(o.ref)}" stroke="var(--fg)" stroke-width="1.5" stroke-dasharray="2 3"/><text x="${W-R}" y="${y(o.ref)-5}" text-anchor="end" style="fill:var(--fg)">${esc(o.refLabel||'')} ${nf(o.ref,0)} ${esc(o.unit||'')}</text>`;
  g += `<line class="ax" x1="${L}" x2="${W-R}" y1="${y(0)}" y2="${y(0)}"/>`;
  const leg = o.legend ? `<div class="legend">${o.legend.map(([l,c]) => `<span>${c==='plan'?'<span class="dot" style="border:1.5px dashed var(--muted);border-radius:3px"></span>':`<span class="dot" style="background:${c}"></span>`}${esc(l)}</span>`).join('')}</div>` : '';
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Balkendiagramm">${g}</svg>${leg}`;
}
function lineChart(pts, o={}){
  if(pts.length < 2) return `<div class="empty">Zu wenige Datenpunkte.</div>`;
  return slot(W => lineSvg(pts, o, W));
}
function lineSvg(pts, o, W){
  const H = o.H || 190, L = 44, B = 24, T = 10, R = 10;
  const xs = pts.map(p => parse(p.x).getTime()), ys = pts.map(p => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs); let y0 = Math.min(...ys), y1 = Math.max(...ys); const padY = (y1-y0)*0.15 || 0.1; y0 -= padY; y1 += padY;
  const X = v => L + (W-L-R) * ((v-x0)/((x1-x0)||1)), Y = v => o.invert ? T + (H-T-B)*((v-y0)/(y1-y0)) : T + (H-T-B)*(1-(v-y0)/(y1-y0));
  const f = o.fmt || (v => nf(v, o.dig ?? 1));
  let g = [y0+padY, (y0+y1)/2, y1-padY].map(v => `<line class="gl" x1="${L}" x2="${W-R}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${L-6}" y="${Y(v)+4}" text-anchor="end">${esc(f(v))}</text>`).join('');
  // Trend (lineare Regression)
  const n = pts.length, mx = xs.reduce((a,b)=>a+b,0)/n, my = ys.reduce((a,b)=>a+b,0)/n;
  const sl = xs.reduce((a,x,i)=>a+(x-mx)*(ys[i]-my),0) / (xs.reduce((a,x)=>a+(x-mx)**2,0) || 1);
  g += `<line x1="${X(x0)}" x2="${X(x1)}" y1="${Y(my+sl*(x0-mx))}" y2="${Y(my+sl*(x1-mx))}" stroke="var(--line-2)" stroke-width="1.5" stroke-dasharray="5 4"/>`;
  // Echo: dieselbe Linie wird nach unten hin schwächer wiederholt
  const path = dy => pts.map((p,i) => `${i?'L':'M'}${X(xs[i]).toFixed(1)},${Math.min(H-B, Y(p.y)+dy).toFixed(1)}`).join(' ');
  for(let e = 9; e >= 1; e--) g += `<path d="${path(e*6)}" fill="none" stroke="${o.color}" stroke-width="1" stroke-linejoin="round" opacity="${(.34*(1-e/10)).toFixed(2)}"/>`;
  g += `<path class="hell" style="--c:${o.color}" d="${path(0)}" fill="none" stroke="${o.color}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>`;
  pts.forEach((p,i) => { g += `<circle cx="${X(xs[i])}" cy="${Y(p.y)}" r="${i===pts.length-1?4.5:pts.length>24?0:2.4}" fill="${i===pts.length-1?'#fff':o.color}" ${i===pts.length-1?`class="hell" style="--c:${o.color}"`:''}/><circle cx="${X(xs[i])}" cy="${Y(p.y)}" r="12" fill="transparent" data-tip="${esc(p.tip||'')}"/>`; });
  const months = []; const d = new Date(x0); d.setDate(1); d.setMonth(d.getMonth()+1); while(d.getTime() <= x1){ months.push(new Date(d)); d.setMonth(d.getMonth()+1); }
  g += months.map(m => `<text x="${X(m.getTime())}" y="${H-6}" text-anchor="middle">${MON[m.getMonth()]}</text><line class="gl" x1="${X(m.getTime())}" x2="${X(m.getTime())}" y1="${H-B}" y2="${H-B+4}"/>`).join('');
  g += `<line class="ax" x1="${L}" x2="${W-R}" y1="${H-B}" y2="${H-B}"/>`;
  const first = ys[0], last = ys[n-1], better = o.invert ? last < first : last > first;
  const trendPerMonth = sl * 30*864e5;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.yLabel||'Verlauf')}">${g}</svg><div class="legend"><span><span class="dot" style="background:${o.color}"></span>${esc(o.yLabel||'')}</span><span><span class="dot" style="border:1.5px dashed var(--muted)"></span>Trend ${trendPerMonth>=0?'+':''}${esc(o.fmt?f(Math.abs(trendPerMonth)).replace(/^/, trendPerMonth<0?'−':''):nf(trendPerMonth, (o.dig??1)+1))} pro Monat</span><span>${pts.length} Einheiten</span></div>`;
}

/* ---------- Trainingsgelände ----------
   Jede Linie ist eine Woche (oder Nacht), hinten die älteste. Gezeichnet wird von hinten nach vorn, jede Linie verdeckt mit Schwarz, was dahinter liegt.
   Eine zweite, per CSS weichgezeichnete Fläche liefert das Leuchten. */
const RGB = {swim:[56,182,255], bike:[255,178,36], run:[255,84,128], strength:[166,132,255], brick:[255,178,36], good:[75,227,160], base:[96,106,118]};
const relief = (k, label) => `<figure class="relief" data-rel="${k}" role="img" aria-label="${esc(label)}"><canvas></canvas><canvas class="glow"></canvas></figure>`;
const RAD = new Image(); RAD.src = 'icons/renner-app.png'; RAD.onload = () => { if(S.view==='uebersicht' && S.dbState==='ok') paintReliefs(); };
const bump = (x,c,w) => Math.exp(-(((x-c)/w)**2));
/** Hügel einer Woche: Lage = Tag und Uhrzeit, Höhe und Breite = Dauer, Farbe = Sportart */
function weekHills(n){
  const t = today(), ws0 = weekStart(t), from = addDays(ws0, -7*(n-1)), A = new Map(acts().map(a => [String(a.id), a])), weeks = [...Array(n)].map(() => ({done:[], plan:[]}));
  const add = (d, hour, min, sport, plan) => { if(!RGB[sport] || !(min >= 8)) return; const day = diffDays(from, d), w = weeks[Math.floor(day/7)]; if(!w) return; (plan ? w.plan : w.done).push({c:(day%7+hour/24)/7, h:Math.min(1, .16+min/170), w:(.13+min/900)/7, rgb:RGB[sport]}); };
  const hr = s => { const m = String(s||'').match(/(\d{1,2}):(\d{2})/); return m ? +m[1]+m[2]/60 : 12; };
  for(const s of S.sessions.values()){
    if(s.date < from || s.sport==='rest' || s.sport==='mobility') continue;
    if(isDone(s)){ const a = A.get(String(s.actual?.garmin_id)); add(s.date, a ? hr(a.date.slice(11)) : hr(s.time), s.actual?.duration_min ?? s.duration_min, s.sport); }
    else if(s.status==='geplant' && s.date >= t) add(s.date, hr(s.time), s.duration_min, s.sport, true);
  }
  for(const a of unlinkedActs()) if(actDate(a) >= from) add(actDate(a), hr(a.date.slice(11)), a.dur, a.sport);
  return weeks;
}
function reliefRows(k){
  if(k==='naechte'){
    const m = s => { const x = String(s||'').split(':'); let h = +x[0]+x[1]/60; if(h < 14) h += 24; return (h-20)/16; }; // 20 bis 12 Uhr
    const N = (snap()?.nights||[]).filter(n => n.von && n.bis).slice(0,14).reverse();
    return {labels:[['22 Uhr',2/16],['2 Uhr',6/16],['6 Uhr',10/16],['10 Uhr',14/16]], rows:N.map((n,i) => { const a = m(n.von), b = m(n.bis), s = (n.score??50)/100, e = .018; return {y:x => s*s*1.25/(1+Math.exp(-(x-a)/e*2))/(1+Math.exp((x-b)/e*2))*(1-.1*(((x-(a+b)/2)/((b-a)/2))**2)), col:x => ({rgb:RGB[i===N.length-1?'swim':'strength'], k:Math.min(1,1.3/(1+Math.exp(-(x-a)/e*2))/(1+Math.exp((x-b)/e*2)))})}; })};
  }
  const n = 5, W = weekHills(n), now = new Date(), nx = (wday(today())+now.getHours()/24+now.getMinutes()/1440)/7;
  const mk = L => ({y:x => L.reduce((s,h) => s+h.h*bump(x,h.c,h.w), 0), col:x => { let r = 0, g = 0, b = 0, w = 0; for(const h of L){ const q = h.h*bump(x,h.c,h.w*1.25); r += h.rgb[0]*q; g += h.rgb[1]*q; b += h.rgb[2]*q; w += q; } return w > .001 ? {rgb:[r/w,g/w,b/w], k:Math.min(1,w*3.2)} : {rgb:RGB.base, k:0}; }});
  const grau = m => ({y:x => .85*Math.tanh(m.y(x)), col:x => { const c = m.col(x); return {rgb:c.rgb, k:c.k*.16}; }});
  return {labels:[], rows:W.map((w,i) => i===n-1 ? mk(w.done) : grau(mk(w.done))), plan:mk(W[n-1].plan), now:nx};
}
let reliefT0 = 0;
function paintReliefs(){
  const figs = document.querySelectorAll('#view .relief'); if(!figs.length) return;
  const ruhig = matchMedia('(prefers-reduced-motion: reduce)').matches; if(!reliefT0) reliefT0 = performance.now();
  const t = ruhig ? 9 : (performance.now()-reliefT0)/1000;
  figs.forEach(f => { try{ paintRelief(f, t); }catch(e){ console.error(e); } });
  if(t < 1.5) requestAnimationFrame(paintReliefs); // baut sich einmal pro App-Start auf
}
function paintRelief(f, t){
  const [cv, gl] = f.children, W = f.clientWidth, H = f.clientHeight, D = Math.min(3, devicePixelRatio||1); if(!W) return;
  const R = f._r || (f._r = reliefRows(f.dataset.rel)), n = R.rows.length, g = cv.getContext('2d'), N = Math.round(W/1.6);
  if(cv.width !== Math.round(W*D)){ cv.width = Math.round(W*D); cv.height = Math.round(H*D); }
  g.setTransform(D,0,0,D,0,0); g.clearRect(0,0,W,H); g.lineJoin = 'round';
  const eng = !R.labels.length, yF = H-(eng?12:44), hMax = Math.min(96, H*(eng?.48:.34)), yB = hMax*(eng?.62:.72)+10;
  const geo = i => { const q = n<2 ? 1 : i/(n-1), s = .7+.24*q; return {q, s, y0:yB+(yF-yB)*Math.pow(q,1.12), X:x => W/2+(x-.5)*W*s+(1-q)*W*.035, h:hMax*s}; };
  const tint = (c,q,front) => { const k = c.k, b = RGB.base, a = front ? 1 : .34+.5*q; const m = i => Math.round(b[i]+(c.rgb[i]-b[i])*k); return `rgba(${m(0)},${m(1)},${m(2)},${(a*(front?.55+.45*k:.4+.6*k)).toFixed(3)})`; };
  const line = (row, G, x0, x1, grow) => { const p = []; const m = Math.max(2, Math.round(N*(x1-x0))); for(let j = 0; j <= m; j++){ const x = x0+(x1-x0)*j/m; p.push([G.X(x), G.y0-row.y(x)*G.h*grow]); } return p; };
  const draw = (row, G, x0, x1, grow, front, lw) => {
    const p = line(row, G, x0, x1, grow), gr = g.createLinearGradient(G.X(x0),0,G.X(x1),0), st = Math.max(8, Math.round(90*(x1-x0))); for(let j = 0; j <= st; j++) gr.addColorStop(j/st, tint(row.col(x0+(x1-x0)*j/st), G.q, front));
    g.beginPath(); p.forEach(([x,y],j) => j ? g.lineTo(x,y) : g.moveTo(x,y)); g.strokeStyle = gr; g.lineWidth = lw; g.stroke(); return p;
  };
  const grow = i => { const z = Math.max(0, Math.min(1, (t-.045*i)/.75)); return 1-Math.pow(1-z,3); };
  R.rows.forEach((row,i) => {
    const G = geo(i), front = i===n-1, z = grow(i), p = line(row, G, 0, 1, z);
    g.beginPath(); p.forEach(([x,y],j) => j ? g.lineTo(x,y) : g.moveTo(x,y)); g.lineTo(G.X(1), G.y0+30); g.lineTo(G.X(0), G.y0+30); g.closePath(); g.fillStyle = '#000'; g.fill();
    if(!front || R.now==null) draw(row, G, 0, 1, z, front, front ? 2.4 : 1+.35*G.q);
    else {
      draw(row, G, 0, R.now, z, true, 2.6);
      if(R.plan){ g.setLineDash([2.5,4]); g.globalAlpha = .75; draw(R.plan, G, R.now, 1, z, true, 1.6); g.setLineDash([]); g.globalAlpha = 1; }
    }
  });
  // Leuchten: nur die Linien, ohne Beschriftung und Rad
  const k = .5; gl.width = Math.round(W*k); gl.height = Math.round(H*k); gl.getContext('2d').drawImage(cv, 0, 0, gl.width, gl.height);
  const G = geo(n-1);
  g.font = '500 11.5px Inter, system-ui, sans-serif'; g.textAlign = 'center';
  for(const [l,x,an] of R.labels){ g.fillStyle = an ? '#F3F5F7' : '#77818C'; g.fillText(l, Math.max(26, Math.min(W-26, G.X(x))), G.y0+24); }
  if(R.now!=null && RAD.complete && RAD.naturalWidth){
    const bw = R.labels.length ? 86 : 66, bh = bw*RAD.naturalHeight/RAD.naturalWidth, z = Math.max(0, Math.min(1, (t-.6)/.6)), fahrt = 1-Math.pow(1-z,3);
    const x = Math.max(bw/2+6, Math.min(W-bw/2-6, G.X(R.now)+bw/2-8))-(1-fahrt)*70; // fährt vorne an der Linie, damit der Hügel von heute sichtbar bleibt // rollt beim ersten Öffnen an seinen Platz
    g.globalAlpha = z; g.drawImage(RAD, x-bw/2, G.y0-bh+3, bw, bh); g.globalAlpha = 1;
  }
}
window.addEventListener('resize', () => requestAnimationFrame(paintReliefs));

/* ---------- Aktionen ---------- */
document.addEventListener('click', async ev => {
  const el = ev.target.closest('[data-act],[data-open]');
  if(!el) return;
  if(el.matches('[data-open]') && !el.matches('[data-act]')){ ev.preventDefault(); S.open = {id:el.dataset.open}; renderOverlay(); return; }
  const act = el.dataset.act;
  if(act==='more'){ S.more = !S.more; renderNav(); return; }
  if(act==='moreclose'){ if(el.classList.contains('more-scrim') && ev.target.closest('.more-sheet')) return; if(S.more){ S.more = false; renderNav(); } return; }
  if(act==='close'){ if(ev.target.closest('.sheet') && el.classList.contains('scrim')) return; S.open = null; renderOverlay(); return; }
  if(['set','task','scale','filt','hist','krsel','exsel'].includes(act) && el.tagName==='SELECT') return;
  switch(act){
    case 'calmode': S.cal.mode = el.dataset.v; render(); break;
    case 'calnav': { const v = +el.dataset.v; const c = S.cal; if(v===0) c.anchor = today(); else c.anchor = c.mode==='day' ? addDays(c.anchor,v) : c.mode==='week' ? addDays(c.anchor,7*v) : ymd(new Date(parse(c.anchor).getFullYear(), parse(c.anchor).getMonth()+v, 1)); render(); break; }
    case 'tag': S.cal.mode = 'day'; S.cal.anchor = el.dataset.v; location.hash = '#kalender'; break;
    case 'calday': S.cal.mode = 'day'; S.cal.anchor = el.dataset.v; render(); break;
    case 'quickdone': await quickDone(el.dataset.id); break;
    case 'openfinish': S.open = {id:el.dataset.id, finish:true}; renderOverlay(); break;
    case 'cancelfinish': if(S.open) S.open.finish = false; renderOverlay(); break;
    case 'savefinish': await saveFinish(el.dataset.id); break;
    case 'status': { const s = S.sessions.get(el.dataset.id); if(s && await updSession(s.id, {status:el.dataset.v}, `Status → ${STATUS[el.dataset.v]}`, {title:`${s.title}: ${STATUS[el.dataset.v]}`, before:STATUS[s.status], after:STATUS[el.dataset.v]})) toast(`Als „${STATUS[el.dataset.v]}“ gespeichert`); break; }
    case 'link': await linkGarmin(el.dataset.id, el.dataset.gid); break;
    case 'set': await toggleSet(el.dataset.sid, +el.dataset.ei, +el.dataset.si); break;
    case 'addset': await addSet(el.dataset.sid, +el.dataset.ei); break;
    case 'pain': await togglePain(el.dataset.sid, +el.dataset.ei); break;
    case 'finishstr': await finishStrength(el.dataset.id); break;
    case 'scale': S.drafts['cq|'+el.dataset.k] = el.dataset.v; render(); break;
    case 'savecheck': await saveCheck(); break;
    case 'appupdate': S.update?.postMessage('weiter'); break;
    case 'syncnow': await window.coachStore.sync(); toast(window.coachStore.status.state==='ok' ? 'Alles aktuell' : (window.coachStore.status.error || 'Nicht erreichbar')); render(); break;
    case 'setuphere': S.setupHere = true; render(); break;
    case 'newkey': S.newKey = !S.newKey; render(); break;
    case 'signout': await signOut(); break;
    case 'garmin': await garminImport(); break;
    case 'task': await toggleTask(+el.dataset.i, el.checked); break;
    case 'nutday': { const v = +el.dataset.v; const cur = S.nut.day || today(); S.nut.day = v===0 ? today() : addDays(cur, v); if(S.nut.day > today()) S.nut.day = today(); render(); break; }
    case 'nutadd': await nutAdd(); break;
    case 'nutdt': { const d = S.nut.day || today(), v = el.dataset.v; await nutEdit(d, v ? {merge:{day_type:v}} : {unset:['day_type']}, v ? 'Trainingstag gesetzt' : 'Wieder automatisch'); break; }
    case 'nutdel': await nutDel(el.dataset.id); break;
    case 'eatdel': await nutDel(el.dataset.id, el.dataset.d); break;
    case 'eatpanel': S.essen.panel = S.essen.panel===el.dataset.v ? null : el.dataset.v; render(); if(S.essen.panel){ window.scrollTo(0,0); if(S.essen.panel==='gewicht') $('#eat-kg').focus(); } break;
    case 'eatquick': { const m = eatFrequent()[+el.dataset.i]; if(m){ const {name,kcal,p,c,f,note} = m; S.essen.panel = null; await nutEdit(today(), {push:{meals:[{id:uid('m'), name, kcal, p:p||0, c:c||0, f:f||0, time:clock(), src:'manuell', ts:nowIso(), ...(note?{note}:{})}]}}, `Eingetragen: ${name}`); } break; }
    case 'chatsugg': $('#cmp-text').value = el.dataset.v; chatHoehe(); $('#cmp-text').focus(); break;
    case 'chatfotoweg': S.essen.foto = null; chatRahmen(false); break;
    case 'chatkick': S.essen.fehlt = null; await chatKick(true); render(); break;
    case 'chatretry': S.essen.ende = true; await S.db.doc('chat/'+el.dataset.id).delete(); window.coachStore.sync().then(() => chatKick(true)); render(); break;
    case 'nutweight': await nutWeight(); break;
    case 'gostr': S.krSel = el.dataset.id; S.open = null; if(location.hash==='#kraft') render(); else location.hash = '#kraft'; break;
  }
});
document.addEventListener('keydown', ev => {
  if(ev.key==='Escape' && S.more){ S.more = false; renderNav(); }
  if(ev.key==='Escape' && S.open){ S.open = null; renderOverlay(); }
  if((ev.key==='Enter'||ev.key===' ') && ev.target.matches('[data-open][role=button]')){ ev.preventDefault(); S.open = {id:ev.target.dataset.open}; renderOverlay(); }
});
document.addEventListener('submit', ev => { ev.preventDefault(); if(ev.target.id==='key-form' && !S.busy.connect) connect(); });
document.addEventListener('input', ev => { const k = ev.target.dataset?.draft; if(k) S.drafts[k] = ev.target.value; });
document.addEventListener('change', ev => {
  const el = ev.target; const k = el.dataset?.draft; if(k) S.drafts[k] = el.value;
  const a = el.dataset?.act;
  if(a==='filt'){ S.filt[el.dataset.k] = el.value; render(); }
  else if(a==='hist'){ S.hist[el.dataset.k] = el.value; render(); }
  else if(a==='krsel'){ S.krSel = el.value; render(); }
  else if(a==='exsel'){ S.ex = el.value; render(); }
  else if(a==='nutsupp'){ nutSupp(el.dataset.id, el.checked); }
  else if(el.dataset?.blur==='exnote'){ saveExNote(el.dataset.sid, +el.dataset.ei, el.value); }
});

async function quickDone(id){
  const s = S.sessions.get(id); if(!s) return;
  const actual = {duration_min:s.duration_min, distance_km:s.distance_km||null, source:'manuell', note:'wie geplant (Schnellabschluss)'};
  if(await updSession(id, {status:'abgeschlossen', actual}, 'Als wie geplant erledigt markiert', {title:`${s.title}: erledigt`, before:'Geplant', after:'Abgeschlossen (wie geplant, manuell)'})) toast('Als erledigt gespeichert');
}
async function saveFinish(id){
  const s = S.sessions.get(id); if(!s) return; const k = id+'|fin|';
  const num = v => v===''||v==null ? null : Number(String(v).replace(',','.'));
  const st = S.drafts[k+'st'] || (isDone(s)?s.status:'abgeschlossen');
  let km = num(draftVal(k+'km', s.actual?.distance_km!=null ? (s.sport==='swim'?Math.round(s.actual.distance_km*1000):s.actual.distance_km) : ''));
  if(km!=null && s.sport==='swim') km = km/1000;
  const actual = {...(s.actual||{}), duration_min:num(draftVal(k+'dur', s.actual?.duration_min ?? s.duration_min)), distance_km:km, hr_avg:num(draftVal(k+'hr', s.actual?.hr_avg ?? '')), rpe:num(draftVal(k+'rpe', s.actual?.rpe ?? '')), source: s.actual?.source==='garmin' ? 'garmin' : 'manuell'};
  if(s.sport==='bike'||s.sport==='brick'){ const w = num(draftVal(k+'w', s.actual?.power_avg ?? '')); if(w!=null) actual.power_avg = w; }
  const fbt = draftVal(k+'fb', s.feedback?.text || '');
  const patch = {status:st, feedback:{text:fbt, rpe:actual.rpe, ts:nowIso()}};
  if(st!=='ausgefallen' && st!=='verschoben') patch.actual = actual;
  if(await updSession(id, patch, `Ist-Werte/Feedback gespeichert (${STATUS[st]})`, {title:`${s.title}: ${STATUS[st]}`, summary:fbt||'', before:STATUS[s.status], after:STATUS[st]})){
    Object.keys(S.drafts).filter(x => x.startsWith(k)).forEach(x => delete S.drafts[x]);
    S.open.finish = false; toast('Gespeichert'); renderOverlay();
  }
}
async function linkGarmin(id, gid){
  const s = S.sessions.get(id); const a = acts().find(x => String(x.id)===String(gid)); if(!s||!a) return;
  const ratio = s.duration_min ? a.dur/s.duration_min : 1;
  const st = isDone(s) ? s.status : ratio >= 0.8 ? 'abgeschlossen' : 'teilweise';
  const actual = {...(s.actual||{}), garmin_id:String(a.id), source:'garmin', duration_min:a.dur, distance_km:a.km||null, hr_avg:a.hr||null, hr_max:a.hrmax||null, pace:a.pace||null, np:a.np||null, power_avg:a.pw||null, cadence:a.cad||null, name:a.name, linked_at:nowIso(), sport:a.sport};
  if(await updSession(id, {status:st, actual}, `${a.von==='igpsport'?'iGPSPORT-Fahrt':'Garmin-Einheit'} „${a.name}“ zugeordnet`, {title:`${s.title}: Garmin zugeordnet`, before:'Geplant', after:`${STATUS[st]} · ${actLine(a)}`})) toast('Garmin-Daten übernommen');
}
function curSets(sid, ei){ const s = S.sessions.get(sid); return s ? JSON.parse(JSON.stringify(s.exercises)) : null; }
async function toggleSet(sid, ei, si){
  const ex = curSets(sid); if(!ex) return; const st = ex[ei].sets[si]; const kb = `${sid}|${ei}|${si}`;
  const num = v => v===''||v==null ? null : Number(String(v).replace(',','.'));
  if(!st.done){
    st.reps = num(draftVal(kb+'|reps', st.reps ?? st.t_reps)); st.kg = num(draftVal(kb+'|kg', st.kg ?? st.t_kg ?? '')); st.rir = num(draftVal(kb+'|rir', st.rir ?? ''));
    st.done = true; st.ts = nowIso();
  } else { st.done = false; }
  const s = S.sessions.get(sid);
  const patch = {exercises:ex}; if(s.status==='geplant' && st.done) patch.status = 'teilweise';
  if(await updSession(sid, patch, `${ex[ei].name} Satz ${si+1}: ${st.done?`${st.reps} × ${st.kg??'KG'} kg${st.rir!=null?` @ RIR ${st.rir}`:''}`:'Haken entfernt'}`)){
    ['reps','kg','rir'].forEach(f => delete S.drafts[`${kb}|${f}`]);
    if(st.done) startTimer(st.rest_s || 90);
  }
}
async function addSet(sid, ei){ const ex = curSets(sid); if(!ex) return; const last = ex[ei].sets[ex[ei].sets.length-1] || {}; ex[ei].sets.push({n:ex[ei].sets.length+1, t_reps:last.t_reps, t_reps_txt:last.t_reps_txt, t_kg:last.t_kg ?? null, t_rir:last.t_rir, rest_s:last.rest_s, done:false, extra:true}); await updSession(sid, {exercises:ex}, `${ex[ei].name}: Satz hinzugefügt`); }
async function togglePain(sid, ei){ const ex = curSets(sid); if(!ex) return; ex[ei].pain = !ex[ei].pain; if(await updSession(sid, {exercises:ex}, `${ex[ei].name}: Beschwerden ${ex[ei].pain?'notiert':'entfernt'}`, ex[ei].pain ? {title:`Beschwerden bei ${ex[ei].name}`, summary:ex[ei].note||'', reason:'Im Dashboard markiert'} : null) && ex[ei].pain) toast('Notiert. Schreib im Chat, was genau schmerzt.'); }
async function saveExNote(sid, ei, v){ const ex = curSets(sid); if(!ex || (ex[ei].note||'')===v) return; ex[ei].note = v; await updSession(sid, {exercises:ex}, `${ex[ei].name}: Notiz`); }
async function finishStrength(id){
  const s = S.sessions.get(id); if(!s) return;
  const all = s.exercises.reduce((a,e)=>a+e.sets.filter(x=>!x.extra).length,0), done = s.exercises.reduce((a,e)=>a+e.sets.filter(x=>x.done).length,0);
  const st = done===0 ? 'ausgefallen' : done >= all*0.85 ? 'abgeschlossen' : 'teilweise';
  const num = v => v===''||v==null ? null : Number(v);
  const vol = s.exercises.reduce((a,e)=>a+e.sets.filter(x=>x.done).reduce((b,x)=>b+(x.kg||0)*(x.reps||0),0),0);
  const actual = {...(s.actual||{}), duration_min:num(draftVal(id+'|dur', s.duration_min)), rpe:num(draftVal(id+'|rpe','')), sets_done:done, sets_planned:all, volume_kg:Math.round(vol), source: s.actual?.garmin_id ? 'garmin' : 'manuell'};
  const fbt = draftVal(id+'|fb','');
  if(await updSession(id, {status:st, actual, feedback:{text:fbt, rpe:actual.rpe, ts:nowIso()}}, `Krafteinheit abgeschlossen: ${done}/${all} Sätze`, {title:`${s.title}: ${STATUS[st]}`, summary:`${done}/${all} Sätze · ${Math.round(vol)} kg Volumen${fbt?' · '+fbt:''}`, before:STATUS[s.status], after:STATUS[st]})){
    toast(`Gespeichert: ${done}/${all} Sätze`); $('#timer').hidden = true;
  }
}
async function saveCheck(){
  if(!guardWrite()) return;
  const t = today(), old = S.feedback.get(t) || {};
  const num = v => v===''||v==null ? null : Number(v);
  const doc = {...old, date:t, sleep:num(draftVal('cq|sleep', old.sleep)), legs:num(draftVal('cq|legs', old.legs)), energy:num(draftVal('cq|energy', old.energy)), stress:num(draftVal('cq|stress', old.stress)), time_min:num(draftVal('cq|time', old.time_min)), pain:draftVal('cq|pain', old.pain||'nein'), note:draftVal('cq|note', old.note||''), source:'manuell', updated_at:nowIso()};
  try{ await enqueue('feedback/'+t, () => S.db.doc('feedback/'+t).set(doc)); Object.keys(S.drafts).filter(k => k.startsWith('cq|')).forEach(k => delete S.drafts[k]); toast('Tagescheck gespeichert'); }catch(e){ toast(errText(e)); }
}
async function toggleTask(i, checked){
  if(!guardWrite()) return; const c = meta('coach'); if(!c) return;
  const tasks = JSON.parse(JSON.stringify(c.tasks||[])); if(!tasks[i]) return; tasks[i].done = checked; tasks[i].done_at = checked ? nowIso() : null;
  try{ await enqueue('meta/coach', () => S.db.doc('meta/coach').update({tasks})); }catch(e){ toast(errText(e)); }
}

/* ---------- Pausen-Timer ---------- */
let timerInt = 0;
function startTimer(sec){
  const el = $('#timer'); let end = Date.now() + sec*1000; el.hidden = false;
  clearInterval(timerInt);
  const tick = () => { const r = Math.max(0, Math.round((end-Date.now())/1000)); el.textContent = r>0 ? `Pause ${fmtClock(r)}` : 'Nächster Satz'; el.setAttribute('aria-label', r>0 ? `Satzpause, noch ${r} Sekunden. Tippen zum Schließen.` : 'Pause vorbei. Tippen zum Schließen.'); if(r<=0) clearInterval(timerInt); };
  tick(); timerInt = setInterval(tick, 1000);
}
$('#timer').addEventListener('click', () => { clearInterval(timerInt); $('#timer').hidden = true; });

/* ---------- Garmin-Abruf (GitHub holt die Daten) ---------- */
/* GitHub lässt geplante Läufe manchmal aus. Sind die Daten beim Öffnen älter als 45 min, holt die App sie selbst (höchstens alle 30 min). */
async function garminAuto(){
  const at = Date.parse(snap()?.live_at || ''), KEY = 'coach-garmin-auto';
  let last = 0; try{ last = +localStorage.getItem(KEY) || 0; }catch{}
  if(S.dbState!=='ok' || S.busy.garmin || !at || document.visibilityState!=='visible' || !navigator.onLine || window.coachStore.status.state!=='ok') return;
  if(Date.now()-at < 45*6e4 || Date.now()-last < 30*6e4) return;
  try{ localStorage.setItem(KEY, String(Date.now())); }catch{ return; }
  S.busy.garmin = true; schedule();
  try{ await window.coachStore.fetchGarmin(); }catch(e){ console.warn('Garmin-Abruf', e); }
  S.busy.garmin = false; schedule();
}
async function garminImport(){
  if(S.busy.garmin) return;
  if(!navigator.onLine){ toast('Dafür brauchst du Internet.'); return; }
  S.busy.garmin = true; S.garminMsg = null; render();
  try{
    const r = await window.coachStore.fetchGarmin();
    S.garminMsg = {l:'good', t: r.added ? `${r.added} neue Aktivität${r.added>1?'en':''} geladen. Passt sie zu einer geplanten Einheit, erscheint dort „Übernehmen“.` : 'Abgerufen: keine neuen Aktivitäten. Fehlt etwas, synchronisiere erst die Uhr mit der Garmin-App'+(snap()?.igpsport?' oder den Radcomputer mit der iGPSPORT-App':'')+'.'};
  }catch(e){
    S.garminMsg = {l:'warn', t: e.status===403 ? 'Dein Zugangsschlüssel darf keinen Abruf starten. Er braucht „Actions: Read and write“. Der automatische Abruf läuft trotzdem weiter.' : e.message};
  }finally{ S.busy.garmin = false; render(); }
}

/* ---------- Einrichtung und Einstellungen ---------- */
function syncText(){
  const st = window.coachStore.status;
  if(st.state==='sync') return 'Wird abgeglichen …';
  if(st.pending) return `${st.pending} Änderung${st.pending>1?'en':''} noch nicht übertragen`;
  return st.lastPull ? `Abgeglichen: ${fmtTs(st.lastPull)}` : 'Noch nicht abgeglichen';
}
function keyForm(){
  const C = window.COACH_CONFIG, u = `https://github.com/settings/personal-access-tokens/new?name=${encodeURIComponent('Sub-4 Coach App')}&target_name=${encodeURIComponent(C.owner)}&expires_in=365&contents=write&actions=write`;
  return `<div class="steps">
      <div class="step"><div class="k">1 · Seite öffnen</div><div><a href="${esc(u)}" target="_blank" rel="noopener">Schlüssel bei GitHub erstellen</a>. Name, Laufzeit und Rechte sind schon ausgefüllt.</div></div>
      <div class="step"><div class="k">2 · Repo wählen</div><div>Bei „Repository access“ auf <b>Only select repositories</b> tippen und <b>${esc(C.repo)}</b> auswählen.</div></div>
      <div class="step"><div class="k">3 · Erstellen</div><div>Ganz unten <b>Generate token</b> antippen und den Schlüssel kopieren.</div></div>
      <div class="step main"><div class="k">4 · Einfügen</div><form class="stack" id="key-form"><input type="text" name="username" autocomplete="username" value="Sub-4 Coach" readonly tabindex="-1" aria-hidden="true" class="ghost"><input type="password" id="key-in" name="password" autocomplete="current-password" autocapitalize="off" spellcheck="false" placeholder="github_pat_…" aria-label="Zugangsschlüssel"><div><button class="btn pri" id="key-go" ${S.busy.connect?'disabled':''}>${S.busy.connect?'Wird geprüft …':'Verbinden'}</button></div>${S.connectErr?`<div class="note bad">${esc(S.connectErr)}</div>`:''}</form></div>
    </div>
    <p class="faint" style="font-size:.82rem">Der Schlüssel bleibt auf diesem Gerät und gilt nur für dieses eine Repo. Schick ihn niemandem. Bietet iOS an, ihn in „Passwörter“ zu sichern, sag ja.</p>`;
}
const isApp = () => navigator.standalone===true || matchMedia('(display-mode: standalone)').matches;
const isIos = () => /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
function vSetup(){
  const head = sub => `<div class="head"><div><div class="eyebrow">Einrichtung</div><h1>App verbinden</h1><div class="sub">${sub}</div></div></div>`;
  if(isIos() && !isApp() && !S.setupHere) return `${head('Du bist gerade in Safari, nicht in der App.')}
  <section class="card stack"><h3>Zuerst auf den Home-Bildschirm</h3>
    <div class="steps">
      <div class="step"><div class="k">1 · Teilen</div><div>In Safari auf <b>Teilen</b> tippen (Quadrat mit Pfeil nach oben, eventuell hinter •••).</div></div>
      <div class="step"><div class="k">2 · Hinzufügen</div><div><b>Zum Home-Bildschirm</b> wählen, den Schalter <b>Als Web-App öffnen</b> anlassen und hinzufügen.</div></div>
      <div class="step main"><div class="k">3 · App öffnen</div><div>Safari schließen und das neue Symbol <b>Sub-4</b> antippen. Dort den Schlüssel einmal eintragen, dann bleibt er gespeichert.</div></div>
    </div>
    <div class="note" style="font-size:.88rem">Du hast das Symbol schon und landest trotzdem hier? Dann lösch es und füg es neu hinzu, mit eingeschaltetem „Als Web-App öffnen“.</div>
  </section>
  <div><button class="btn sm" data-act="setuphere">Trotzdem hier in Safari verbinden</button></div>`;
  return `${head('Einmal pro Gerät, dauert etwa zwei Minuten.')}
  ${isIos() && !isApp() ? `<div class="note warn">In einem privaten Tab vergisst Safari den Schlüssel, sobald du ihn schließt.</div>` : ''}
  <section class="card stack"><h3>Zugangsschlüssel</h3>${keyForm()}</section>`;
}
function igCard(g){
  return `<section class="card stack"><h3>iGPSPORT</h3><p>${g.fehler ? 'Gerade nicht verbunden' : `Verbunden, zuletzt geprüft ${esc(fmtTs(g.geprueft))}`}</p>${g.fehler ? `<div class="note warn">${esc(g.fehler)}</div>` : ''}<p class="muted" style="font-size:.88rem">${g.neueste ? `Neueste Fahrt: ${esc(fmtDate(g.neueste.slice(0,10)))}, ${esc(g.neueste.slice(11,16))} Uhr.` : 'Keine Fahrt in den letzten 4 Wochen.'} Neue Fahrten kommen bei jedem Garmin-Abruf mit. Lief dieselbe Fahrt auch über die Uhr, zählt nur die von Garmin.</p></section>`;
}
function vSettings(){
  const C = window.COACH_CONFIG, sn = snap() || {}, st = window.coachStore.status;
  return `<div class="head"><div><div class="eyebrow">App</div><h1>Einstellungen</h1></div></div>
  <div class="grid g2">
    <section class="card stack"><h3>Plan und Protokolle</h3><p>${esc(syncText())}</p><p class="muted" style="font-size:.88rem">Gespeichert in deinem privaten Repo ${esc(C.owner)}/${esc(C.repo)}. Jede Änderung bleibt dort im Verlauf nachvollziehbar.</p>${st.error?`<div class="note warn">${esc(st.error)}</div>`:''}<div><button class="btn" data-act="syncnow">Jetzt abgleichen</button></div></section>
    <section class="card stack"><h3>Garmin</h3><p>${sn.live_at ? `Stand: ${esc(fmtTs(sn.live_at))}` : 'Noch keine Daten'}</p><p class="muted" style="font-size:.88rem">GitHub holt die Daten tagsüber regelmäßig. Sind sie beim Öffnen der App älter als 45 Minuten, holt sie die App selbst neu.</p>${S.garminMsg ? `<div class="note ${esc(S.garminMsg.l)}">${esc(S.garminMsg.t)}</div>` : ''}<div><button class="btn" data-act="garmin" ${S.busy.garmin?'disabled':''}>${S.busy.garmin?'Läuft, etwa eine Minute …':'Garmin jetzt abrufen'}</button></div></section>
    ${sn.igpsport ? igCard(sn.igpsport) : ''}
  </div>
  <section class="card stack"><h3>Zugangsschlüssel</h3>${S.newKey ? keyForm() : '<p class="muted" style="font-size:.88rem">Er läuft nach einem Jahr ab. Dann hier einen neuen eintragen.</p>'}<div class="row"><button class="btn sm" data-act="newkey">${S.newKey?'Abbrechen':'Neuen Schlüssel eintragen'}</button><button class="btn sm" data-act="signout">Dieses Gerät abmelden</button></div></section>
  <p class="faint" style="font-size:.8rem">Version ${esc(C.version)} · ${isApp() ? 'läuft als App' : 'läuft im Browser'}</p>`;
}
async function connect(){
  const v = $('#key-in')?.value; S.busy.connect = true; S.connectErr = null;
  const b = $('#key-go'); if(b){ b.disabled = true; b.textContent = 'Wird geprüft …'; }
  try{ await window.coachStore.connect(v); S.newKey = false; S.busy.connect = false; if(S.dbState!=='ok') attach(); location.hash = '#uebersicht'; toast('Verbunden'); }
  catch(e){ S.connectErr = e.message; }
  finally{ S.busy.connect = false; render(); }
}
async function signOut(){
  const n = window.coachStore.status.pending;
  if(!confirm(n ? `${n} Änderungen sind noch nicht übertragen und gehen verloren. Trotzdem abmelden?` : 'Schlüssel und Daten von diesem Gerät entfernen? Im Repo bleibt alles erhalten.')) return;
  await window.coachStore.signOut(); location.hash = ''; location.reload();
}

/* ---------- Tooltip ---------- */
const tip = $('#tip');
document.addEventListener('pointerover', ev => { const t = ev.target.closest?.('[data-tip]'); if(!t || !t.dataset.tip){ tip.hidden = true; return; } tip.textContent = t.dataset.tip; tip.hidden = false; });
document.addEventListener('pointermove', ev => { if(tip.hidden) return; const w = tip.offsetWidth, h = tip.offsetHeight; let x = ev.clientX + 14, y = ev.clientY + 14; if(x + w > innerWidth - 8) x = ev.clientX - w - 14; if(y + h > innerHeight - 8) y = ev.clientY - h - 14; tip.style.left = Math.max(8,x)+'px'; tip.style.top = Math.max(8,y)+'px'; });
document.addEventListener('pointerout', ev => { if(ev.target.closest?.('[data-tip]') && !ev.relatedTarget?.closest?.('[data-tip]')) tip.hidden = true; });

/* ---------- Routing ---------- */
function route(){ const h = location.hash.replace('#',''); S.view = VIEWS.some(v => v[0]===h) ? h : (S.view || 'uebersicht'); if(!h) S.view = 'uebersicht'; S.open = null; S.more = false; S.essen.ende = S.view==='essen'; render(); if(S.view!=='essen') window.scrollTo(0,0); }
window.addEventListener('hashchange', route);

/* ---------- Start ---------- */
async function boot(){
  S.cal.anchor = today();
  const h = location.hash.replace('#',''); if(VIEWS.some(v => v[0]===h)) S.view = h;
  render();
  window.coachStore.onStatus(() => { if(S.dbState==='ok'){ schedule(); garminAuto(); } });
  if(!(await window.coachStore.open())){ S.dbState = 'none'; render(); return; }
  attach(); await window.coachStore.start();
}
function attach(){
  const db = window.coachStore.db; S.db = db; S.dbState = 'ok';
  const sub = (col, fn) => db.collection(col).onSnapshot(snp => { fn(snp); S.loaded[col] = true; schedule(); }, err => { S.err = err?.code || 'unavailable'; schedule(); });
  sub('sessions', snp => { S.sessions = new Map(snp.docs.map(d => [d.id, {...d.data(), id:d.id}])); });
  sub('garmin', snp => { S.garmin = new Map(snp.docs.map(d => [d.id, d.data()])); });
  sub('meta', snp => { S.meta = new Map(snp.docs.map(d => [d.id, d.data()])); });
  sub('feedback', snp => { S.feedback = new Map(snp.docs.map(d => [d.id, d.data()])); });
  sub('nutrition', snp => { S.nutrition = new Map(snp.docs.map(d => [d.id, d.data()])); });
  sub('body', snp => { S.body = new Map(snp.docs.map(d => [d.id, d.data()])); });
  sub('chat', snp => { S.chat = snp.docs.map(d => ({...d.data(), id:d.id})).filter(m => m.ts).sort((a,b) => a.ts<b.ts?-1:1); });
  sub('changelog', snp => { S.changes = snp.docs.map(d => ({...d.data(), id:d.id})); });
  render();
}

/* ---------- Offline-Betrieb und Updates ---------- */
if('serviceWorker' in navigator && location.protocol==='https:' || location.hostname==='localhost'){
  const hadOld = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then(reg => {
    const check = w => { if(w && w.state==='installed' && navigator.serviceWorker.controller){ if(S.dbState==='none') w.postMessage('weiter'); else { S.update = w; schedule(); } } };
    check(reg.waiting); reg.addEventListener('updatefound', () => { const w = reg.installing; w?.addEventListener('statechange', () => check(w)); });
    document.addEventListener('visibilitychange', () => { if(document.visibilityState==='visible') reg.update().catch(()=>{}); });
  }).catch(()=>{});
  navigator.serviceWorker.addEventListener('controllerchange', () => { if(hadOld) location.reload(); });
}
boot();
})();
