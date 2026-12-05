(() => {
'use strict';
const M = PaceModel, $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)], KEY = 'pace-lab-v2';
const SHOES = [['norm', 'Normale'], ['light', 'Leggera'], ['spike', 'Chiodata'], ['carbon', 'Carbonio'], ['worn', 'Molto usurata']];
const SURFS = ['Pista', 'Asfalto', 'Sterrato', 'Erba', 'Trail'], EFF = { max: 'Massimale', hard: 'Molto impegnativo', controlled: 'Controllato' };
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const z2 = v => String(v).padStart(2, '0');
const fmt = s => {
  if (!isFinite(s) || s <= 0) return '—';
  if (s < 120) return s.toFixed(1).replace('.', ',') + ' s';
  const n = Math.round(s), h = Math.floor(n / 3600), m = Math.floor(n % 3600 / 60), x = n % 60;
  return h ? `${h}:${z2(m)}:${z2(x)}` : `${m}:${z2(x)}`;
};
const pc = s => fmt(s) + '/km';
const tm = s => {
  const p = String(s).trim().replace(',', '.').split(':').map(Number);
  if (!p.length || p.length > 3 || p.some(x => !isFinite(x) || x < 0)) return 0;
  return p.reduce((a, x) => a * 60 + x, 0);
};
const fmtInputTime = s => {
  if (!isFinite(s) || s <= 0) return '';
  if (s < 120) return s.toFixed(1).replace('.', ',');
  const n = Math.round(s), h = Math.floor(n / 3600), m = Math.floor(n % 3600 / 60), x = n % 60;
  return h ? `${h}:${z2(m)}:${z2(x)}` : `${m}:${z2(x)}`;
};
const lab = d => d >= 1000 ? `${String(d / 1000).replace('.', ',')} km` : `${d} m`;
const shoeL = v => (SHOES.find(s => s[0] === v) || [0, v])[1];
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${z2(d.getMonth() + 1)}-${z2(d.getDate())}`; };

function zoneTip(zone, percentCS, dpMeters) {
  const reserve = Math.round(dpMeters || 0);
  if (zone === 'soglia') {
    return `Consiglio: mantieni un passo regolare (~${percentCS.toFixed(0)}% del ritmo soglia). Devi chiudere sentendo fatica ma senza "andare in debito" già a metà serie.`;
  }
  if (zone === 'vo2') {
    return `Consiglio: parti controllato sulla prima prova e punta a fare l'ultima allo stesso tempo della prima. Se perdi più del 3–4%, riduci il volume o allunga di 15–20 s il recupero.`;
  }
  if (zone === 'veloce') {
    return `Consiglio: cerca scioltezza e spinta senza irrigidirti. Con una riserva extra stimata di ~${reserve} m, il recupero serve a non portare acido lattico eccessivo nella prova successiva.`;
  }
  return `Consiglio: ritmo molto esigente che consuma gran parte della tua riserva extra (~${reserve} m). Usalo solo se sei fresco e ferma la serie se la tecnica peggiora.`;
}

function load() {
  try { const k = localStorage.getItem(KEY); if (k) return M.migrate(JSON.parse(k)); } catch (e) {}
  let best = [];
  const legacyKeys = ['pace-lab-v1', 'pace-lab', 'pacelab'];
  for (const lk of legacyKeys) {
    try { const raw = localStorage.getItem(lk); if (raw) { const x = M.migrate(JSON.parse(raw)); if (x.length > best.length) best = x; } } catch (e) {}
  }
  if (!best.length) {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!/^pace[-_]?lab/i.test(k)) continue;
        try { const x = M.migrate(JSON.parse(localStorage.getItem(k))); if (x.length > best.length) best = x; } catch (e) {}
      }
    } catch (e) {}
  }
  return best;
}

let recs = load(), mdl = null, kind = 'race', histFilter = 'all', mt = 0, editingId = null, dupConfirmKey = null, latestRecs = [], hasCalculatedTrain = false;
const msg = t => {
  const m = $('#message');
  m.textContent = t;
  clearTimeout(mt);
  mt = setTimeout(() => { if ($('#message').textContent === t) $('#message').textContent = ''; }, 6000);
};
const save = () => {
  try { localStorage.setItem(KEY, JSON.stringify({ schemaVersion: 2, records: recs })); }
  catch (e) { msg('Salvataggio non riuscito (memoria piena o navigazione privata): esporta un backup.'); }
};
const model = () => mdl || (mdl = M.createModel(recs, { corrections: $('#corr').checked }));
const changed = () => { mdl = null; save(); };

/* ---------- inizializzazione campi ---------- */
$$('[id=addCond],[id=fcCond]').forEach(b => b.append($('#cond').content.cloneNode(true)));
$$('select[name=shoe]').forEach(s => s.innerHTML = SHOES.map(([v, l]) => `<option value="${v}">${l}</option>`).join(''));
$$('select[name=surface]').forEach(s => s.innerHTML = SURFS.map(x => `<option${x === 'Asfalto' ? ' selected' : ''}>${x}</option>`).join(''));
$('#target').innerHTML = M.TARGETS.map(d => `<option value="${d}"${d === 5000 ? ' selected' : ''}>${lab(d)}</option>`).join('');
$('[name=date]').value = todayStr();

function ensureSurfaceOption(selectEl, surfaceName) {
  const norm = M.normalizeSurface(surfaceName);
  if (![...selectEl.options].some(o => o.value === norm)) {
    const opt = document.createElement('option');
    opt.value = norm;
    opt.textContent = `${norm} (coef. 1,00)`;
    selectEl.appendChild(opt);
  }
  selectEl.value = norm;
}

const cv = box => {
  const g = n => box.querySelector(`[name=${n}]`).value;
  return { shoe: g('shoe'), surface: M.normalizeSurface(g('surface')), temp: g('temp'), gain: g('gain') };
};

/* ---------- righe di ripetute ---------- */
function addRow(box, v = {}, time = true) {
  const r = document.createElement('div');
  r.className = 'rep' + (time ? '' : ' nt');
  r.innerHTML = `<input class="d" inputmode="numeric" placeholder="m" aria-label="Distanza" value="${esc(v.d ?? '')}">${time ? `<input class="t" inputmode="decimal" placeholder="m:ss" aria-label="Tempo" value="${esc(v.t ?? '')}">` : ''}<input class="r" inputmode="numeric" placeholder="rec s" aria-label="Recupero" value="${esc(v.r ?? '')}"><select class="k" aria-label="Tipo di recupero"><option value="rest">Fermo</option><option value="jog"${v.k === 'jog' ? ' selected' : ''}>Corsa</option></select><button type="button" class="x" aria-label="Rimuovi">×</button>`;
  r.querySelector('.x').onclick = () => { r.remove(); summ(); };
  r.oninput = summ;
  box.appendChild(r);
}
const rows = (box, time = true) => [...box.children].map(r => ({
  distance: +r.querySelector('.d').value,
  seconds: time ? tm(r.querySelector('.t').value) : 1,
  recovery: +r.querySelector('.r').value || 0,
  recoveryType: r.querySelector('.k').value
}));
function dup(box, time) {
  const l = box.lastElementChild;
  if (!l) {
    addRow(box, {}, time);
    if (time) summ();
    return;
  }
  const dVal = l.querySelector('.d').value.trim();
  const tVal = time ? l.querySelector('.t').value.trim() : '';
  const rVal = l.querySelector('.r').value.trim();
  const kVal = l.querySelector('.k').value;
  addRow(box, { d: dVal, t: time && tm(tVal) > 0 ? tVal : '', r: rVal, k: kVal }, time);
  if (time) summ();
}
function summ() {
  const r = rows($('#reps')).filter(x => x.distance > 0 && x.seconds > 0);
  if (!r.length) { $('#sum').textContent = ''; return; }
  const d = r.reduce((a, x) => a + x.distance, 0), s = r.reduce((a, x) => a + x.seconds, 0);
  $('#sum').textContent = `${r.length} ripetute · ${(d / 1000).toFixed(2).replace('.', ',')} km · tempo ${fmt(s)} · ritmo medio ${pc(s / d * 1000)}`;
}
addRow($('#reps'), { d: 400, r: 120 });
[[500, 90], [600, 120], [700, 0]].forEach(([d, r]) => addRow($('#trRows'), { d, r }, false));
$('#addRep').onclick = () => { addRow($('#reps')); summ(); };
$('#dupRep').onclick = () => dup($('#reps'), true);
$('#trAdd').onclick = () => addRow($('#trRows'), {}, false);
$('#trDup').onclick = () => dup($('#trRows'), false);

/* ---------- ritmi di allenamento e sedute consigliate ---------- */
function renderTrainingCalc(notifyOnError = false) {
  const m = model(), out = $('#trOut');
  if (!m) {
    if (notifyOnError) msg('Inserisci prima almeno una gara, un test o una seduta.');
    out.innerHTML = '';
    return false;
  }
  const reps = rows($('#trRows'), false);
  if (!reps.length || reps.some(r => !(r.distance >= 50 && r.distance <= 5000))) {
    if (notifyOnError) msg('Inserisci le distanze delle ripetute (tra 50 e 5000 m).');
    return false;
  }
  const soloRepsAdvice = m.B.R.length ? '' : ' · consiglio: aggiungi almeno 1–2 test massimali su distanza nota per avere ritmi più affidabili.';
  out.innerHTML = `<p class="s">Ritmo soglia stimato ${pc(1000 / m.fit.cs)} · Riserva extra (spinta sopra soglia) ≈ ${Math.round(m.fit.dPrime)} m${soloRepsAdvice}</p>` +
    M.trainingPlans(m.fit, reps).map(z => `<div class="card"><b>${z.label}</b> <span class="chip">${z.percentCS.toFixed(0)}% del ritmo soglia</span><div class="s">${pc(z.pace)} · totale ${(z.totalDistance / 1000).toFixed(2).replace('.', ',')} km in ${fmt(z.totalSeconds)}</div><div class="s" style="margin-top:6px">${esc(zoneTip(z.zone, z.percentCS, m.fit.dPrime))}</div>${z.reps.map(r => `<div class="rec"><span>${r.distance} m</span><b>${fmt(r.seconds)}</b><span class="s">rec ${r.recovery} s</span></div>`).join('')}</div>`).join('');
  hasCalculatedTrain = true;
  return true;
}

function renderRecommendedSessions() {
  const box = $('#recSessionsOut');
  const m = model();
  if (!m) {
    latestRecs = [];
    box.innerHTML = '<p class="hint">Inserisci almeno una gara, un test o una seduta per ricevere proposte su misura.</p>';
    return;
  }
  latestRecs = M.recommendedSessions(m);
  box.innerHTML = latestRecs.map((item, idx) => {
    const p = item.plan;
    return `<div class="card">
      <b>${esc(item.title)}</b>
      <span class="chip">${esc(item.focus)}</span>
      <span class="chip">${esc(p.label)} · ${p.percentCS.toFixed(0)}% soglia</span>
      <div class="s" style="margin-top:6px">${esc(item.why)}</div>
      <div class="s" style="margin-top:6px">Ritmo indicativo: <b>${pc(p.pace)}</b> · totale ${(p.totalDistance / 1000).toFixed(2).replace('.', ',')} km in ${fmt(p.totalSeconds)}</div>
      ${p.reps.map((r, i) => `<div class="rec"><span>#${i + 1} · ${r.distance} m</span><b>${fmt(r.seconds)}</b><span class="s">${r.recovery > 0 ? `rec ${r.recovery} s (${item.repsConfig[i] && item.repsConfig[i].recoveryType === 'jog' ? 'corsa lenta' : 'fermo'})` : 'ultima prova'}</span></div>`).join('')}
      <div class="row"><button type="button" class="sec" data-load-rec="${idx}">Carica serie nei calcoli</button></div>
    </div>`;
  }).join('');
  $$('[data-load-rec]').forEach(btn => {
    btn.onclick = () => {
      const chosen = latestRecs[+btn.dataset.loadRec];
      if (!chosen) return;
      $('#trRows').innerHTML = '';
      chosen.repsConfig.forEach(rep => addRow($('#trRows'), { d: rep.distance, r: rep.recovery, k: rep.recoveryType }, false));
      renderTrainingCalc(true);
      msg(`Serie "${chosen.title}" caricata ✓`);
    };
  });
}

$('#trCalc').onclick = () => {
  if (renderTrainingCalc(true)) renderRecommendedSessions();
};

/* ---------- schede ---------- */
function setKind(k) {
  kind = k;
  dupConfirmKey = null;
  $$('[data-kind]').forEach(x => x.classList.toggle('on', x.dataset.kind === k));
  $('#raceF').hidden = k !== 'race';
  $('#sessF').hidden = k !== 'session';
}
function show(t) {
  $$('.tab').forEach(s => s.hidden = s.id !== t);
  $$('.bar button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  if (t === 'forecast') renderF();
  if (t === 'train') {
    if (hasCalculatedTrain) renderTrainingCalc(false);
    renderRecommendedSessions();
  }
  if (t === 'history') renderH();
  scrollTo(0, 0);
}
$$('.bar button').forEach(b => b.onclick = () => show(b.dataset.tab));
$$('[data-kind]').forEach(b => b.onclick = () => { if (editingId === null) setKind(b.dataset.kind); });

/* ---------- modifica rapida record ---------- */
function cancelEdit() {
  editingId = null;
  dupConfirmKey = null;
  clearTimeout(mt);
  $('#message').textContent = '';
  $('#formTitle').textContent = 'Cosa vuoi registrare?';
  $('#submitBtn').textContent = 'Salva';
  $('#cancelEditBtn').hidden = true;
  $$('[data-kind]').forEach(b => b.disabled = false);
  const f = $('#recordForm');
  f.reset();
  f.querySelector('[name=date]').value = todayStr();
  $('#addCond [name=surface]').value = 'Asfalto';
  $('#addCond [name=shoe]').value = 'norm';
  $('#addCond [name=temp]').value = 15;
  $('#addCond [name=gain]').value = 0;
  $('#reps').innerHTML = '';
  addRow($('#reps'), { d: 400, r: 120 });
  summ();
}
$('#cancelEditBtn').onclick = cancelEdit;

function startEdit(id) {
  const r = recs.find(x => String(x.id) === String(id));
  if (!r) return;
  editingId = r.id;
  dupConfirmKey = null;
  setKind(r.type);
  $$('[data-kind]').forEach(b => b.disabled = true);
  $('#formTitle').textContent = 'Modifica prova';
  $('#submitBtn').textContent = 'Aggiorna';
  $('#cancelEditBtn').hidden = false;

  const f = $('#recordForm');
  f.querySelector('[name=date]').value = r.date;
  f.querySelector('[name=notes]').value = r.notes || '';
  ensureSurfaceOption($('#addCond [name=surface]'), r.surface || 'Asfalto');
  $('#addCond [name=shoe]').value = r.shoe || 'norm';
  $('#addCond [name=temp]').value = r.temp ?? 15;
  $('#addCond [name=gain]').value = r.gain ?? 0;

  if (r.type === 'race') {
    f.querySelector('[name=distance]').value = r.distance;
    f.querySelector('[name=time]').value = fmtInputTime(r.seconds);
    f.querySelector('[name=effort]').value = r.effort;
  } else {
    f.querySelector('[name=rpe]').value = r.rpe;
    $('#reps').innerHTML = '';
    r.repetitions.forEach(rep => addRow($('#reps'), { d: rep.distance, t: fmtInputTime(rep.seconds), r: rep.recovery, k: rep.recoveryType }, true));
    summ();
  }
  show('add');
  clearTimeout(mt);
  $('#message').textContent = `Modifica prova del ${r.date}: premi Aggiorna per salvare o Annulla modifica.`;
}

function recordKey(x) {
  const condPart = `${String(x.shoe || 'norm').toLowerCase()}|${M.normalizeSurface(x.surface).toLowerCase()}|${Number(x.temp ?? 15)}|${Number(x.gain ?? 0)}`;
  if (x.type === 'race') return `${x.date}|r|${Number(x.distance)}|${Number(x.seconds)}|${x.effort}|${condPart}`;
  return `${x.date}|s|${Number(x.rpe)}|${x.repetitions.map(y => `${Number(y.distance)}/${Number(y.seconds)}/${Number(y.recovery || 0)}/${y.recoveryType || 'rest'}`).join(',')}|${condPart}`;
}

/* ---------- salvataggio ---------- */
$('#recordForm').onsubmit = e => {
  e.preventDefault();
  const f = new FormData(e.target);
  const base = { id: editingId !== null ? editingId : undefined, date: f.get('date'), surface: M.normalizeSurface(f.get('surface')), shoe: f.get('shoe'), temp: f.get('temp'), gain: f.get('gain'), notes: f.get('notes') };
  const r = kind === 'race'
    ? { ...base, type: 'race', distance: +f.get('distance'), seconds: tm(f.get('time')), effort: f.get('effort') }
    : { ...base, type: 'session', rpe: +f.get('rpe'), repetitions: rows($('#reps')) };

  if (kind === 'race') {
    if (!(r.distance >= 400 && r.distance <= 10000)) return msg('Distanza: da 400 a 10000 m.');
    if (!(r.seconds > 45)) return msg('Tempo non valido: scrivilo come 12:34 oppure 58,4.');
    if (!(r.distance / r.seconds <= M.maxPlausibleSpeed(r.distance))) return msg('Ritmo non plausibile rispetto alla distanza: controlla tempo o metri.');
  } else {
    if (!r.repetitions.length) return msg('Inserisci almeno una ripetuta.');
    for (let i = 0; i < r.repetitions.length; i++) {
      const x = r.repetitions[i];
      if (!(x.distance >= 50 && x.distance <= 5000)) return msg(`Ripetuta ${i + 1}: distanza tra 50 e 5000 m.`);
      if (!(x.seconds > 0)) return msg(`Ripetuta ${i + 1}: inserisci il tempo (es. 1:15 o 58,4).`);
      if (!(x.seconds > 8)) return msg(`Ripetuta ${i + 1}: tempo troppo breve (minimo 8 s).`);
      if (!(x.recovery >= 0)) return msg(`Ripetuta ${i + 1}: recupero non valido.`);
      if (!(x.distance / r.seconds <= M.maxPlausibleSpeed(r.distance))) return msg(`Ripetuta ${i + 1}: ritmo non plausibile rispetto alla distanza.`);
    }
    if (!(r.rpe >= 1 && r.rpe <= 10)) return msg('La fatica percepita va da 1 a 10.');
  }

  const c = M.sanitizeRecord(r);
  if (!c) return msg('Controlla data valida, temperatura (−30…50 °C) e dislivello (0…5000 m).');
  const curKey = recordKey(c);
  if (recs.some(x => (editingId === null || String(x.id) !== String(editingId)) && recordKey(x) === curKey) && dupConfirmKey !== curKey) {
    dupConfirmKey = curKey;
    return msg('Esiste già una prova identica in quella data e con le stesse condizioni: premi ancora per confermare.');
  }
  dupConfirmKey = null;

  if (editingId !== null) {
    const idx = recs.findIndex(x => String(x.id) === String(editingId));
    if (idx >= 0) recs[idx] = c;
    changed();
    cancelEdit();
    msg('Prova aggiornata ✓');
    show('history');
  } else {
    recs.push(c);
    changed();
    const surfWarn = !M.isKnownSurface(c.surface) ? ` · superficie "${c.surface}" senza fattore dedicato (1,00×)` : '';
    msg((c.date > todayStr() ? 'Salvato ✓ (data futura: entrerà nel modello alla data indicata)' : 'Salvato ✓') + surfWarn);
    e.target.querySelector('[name=time]').value = '';
    $$('#reps .t').forEach(i => i.value = '');
    summ();
  }
};

/* ---------- previsione ---------- */
function renderF() {
  const out = $('#fOut'), m = model();
  if (!m) {
    out.innerHTML = '<p class="hint">Inserisci almeno una gara, un test o una seduta per ottenere una previsione.</p>';
    $('#planOut').innerHTML = $('#goalOut').innerHTML = '';
    return;
  }
  const d = +$('#target').value, c = cv($('#fcCond')), p = m.at(d, c), bt = p.backtest, adj = p.adjustment.seconds, ch = [];
  ch.push(`<span class="chip">${p.races} gare/test + ${p.sessions} sedute</span>`);
  if (p.modelBlend) {
    ch.push(`<span class="chip">Peso ritmo soglia/riserva ${Math.round(p.modelBlend.csShare * 100)}% · Riegel ${Math.round(p.modelBlend.riegelShare * 100)}%</span>`);
  }
  if (p.onlyReps) ch.push('<span class="chip warn">Solo ripetute: aggiungi una gara o un test a tutta per migliorare la stima</span>');
  if (p.extrapolated && !p.onlyReps) ch.push('<span class="chip warn">Distanza lontana da quelle provate: prendi il tempo con più margine</span>');
  if (p.monotonicWarning) ch.push(`<span class="chip warn" title="${esc(p.monotonicWarning)}">Tempo allineato alla crescita con la distanza</span>`);
  if (!M.isKnownSurface(c.surface) && m.corrections) ch.push(`<span class="chip warn">Superficie "${esc(c.surface)}" non in tabella (1,00×)</span>`);
  if (m.corrections && Math.abs(adj) >= .5) ch.push(`<span class="chip">Effetto condizioni ${adj > 0 ? '+' : '−'}${Math.abs(adj).toFixed(0)} s</span>`);
  ch.push(bt.n >= 3 ? `<span class="chip">Scarto medio sulle tue ${bt.n} gare passate: ${bt.maePercent.toFixed(1)}%</span>` : `<span class="chip">Servono almeno 3 gare per verificare lo storico (ora ${bt.n})</span>`);

  const rows2 = M.TARGETS.map(t => {
    const x = m.at(t, c);
    return `<tr><td>${lab(t)}</td><td><b>${fmt(x.seconds)}</b></td><td>${pc(x.seconds / t * 1000)}</td><td class="s">${fmt(x.low)} – ${fmt(x.high)}</td></tr>`;
  }).join('');

  const pacingAdvice = d <= 1500
    ? 'Consiglio gara: parti deciso ma senza "bruciare" tutto nei primi metri, così tieni l\'ultimo tratto.'
    : 'Consiglio gara: imposta i primi chilometri un paio di secondi più calmi del ritmo medio e accelera solo se hai margine.';

  out.innerHTML = `<div class="res"><div class="s">${lab(d)} · ${esc(shoeL(c.shoe))}</div><div class="big">${fmt(p.seconds)}</div><div>${pc(p.seconds / d * 1000)}</div><div class="band"><i></i></div><div class="ends"><span>${fmt(p.low)}</span><span>fascia probabile (80%)</span><span>${fmt(p.high)}</span></div></div><div>${ch.join('')}</div>
  <p class="s">Ritmo soglia stimato ${pc(1000 / p.cs.cs)} · Riserva extra (spinta sopra soglia) ≈ ${Math.round(p.cs.dPrime)} m · ${pacingAdvice}</p>
  <table><tr><th>Distanza</th><th>Tempo</th><th>Ritmo</th><th>Fascia</th></tr>${rows2}</table>`;

  const plan = M.racePlan(p.seconds, d, $('#style').value);
  $('#planOut').innerHTML = `<table><tr><th>Arrivo</th><th>Parziale</th><th>Tempo</th><th>Ritmo</th></tr>${plan.map(x => `<tr><td>${d <= 3000 ? x.to + ' m' : (x.to / 1000).toLocaleString('it', { maximumFractionDigits: 2 }) + ' km'}</td><td>${fmt(x.split)}</td><td><b>${fmt(x.elapsed)}</b></td><td>${pc(x.pace)}</td></tr>`).join('')}</table>`;

  const t = tm($('#goalT').value), g = t > 0 ? M.goal(m, d, t, c) : null;
  $('#goalOut').innerHTML = g ? `<div class="card"><b>Obiettivo ${fmt(t)}</b><div class="s">${g.gap > 0 ? `Oggi ti mancano ${fmt(g.gap)} (${g.gapPct.toFixed(1)}%) — punta a consolidare il ritmo soglia e la tenuta.` : `Sei già avanti di ${fmt(-g.gap)} (${(-g.gapPct).toFixed(1)}%) — mantieni costanza senza forzare all'inizio.`} · ritmo necessario ${pc(g.pace)} · probabilità indicativa ${Math.round(g.chance * 100)}%</div></div>` : '';
}
$('#forecast').addEventListener('input', e => {
  if (e.target.id === 'corr') {
    mdl = null;
    if (hasCalculatedTrain) renderTrainingCalc(false);
    renderRecommendedSessions();
  }
  renderF();
});

/* ---------- storico, record, progressi ---------- */
$$('[data-hfilter]').forEach(btn => {
  btn.onclick = () => {
    histFilter = btn.dataset.hfilter;
    $$('[data-hfilter]').forEach(b => b.classList.toggle('on', b.dataset.hfilter === histFilter));
    renderH();
  };
});

function renderH() {
  const today = todayStr();
  const L = recs
    .filter(r => histFilter === 'all' || r.type === histFilter)
    .slice()
    .sort((a, b) => -M.cmpRecordChrono(a, b));
  $('#hList').innerHTML = L.length ? L.map(r => {
    let t, s;
    const normSurf = M.normalizeSurface(r.surface);
    const surfTag = M.isKnownSurface(normSurf) ? normSurf : `${normSurf} (1,00×)`;
    if (r.type === 'race') { t = `${lab(r.distance)} · ${fmt(r.seconds)}`; s = EFF[r.effort]; }
    else {
      const d = r.repetitions.map(x => x.distance), n = d.length;
      t = `${d.every(x => x === d[0]) && n > 1 ? `${n}×${d[0]} m` : d.join(' · ') + ' m'} · ${pc(M.analyseSession(r).pace)}`;
      s = `RPE ${r.rpe}`;
    }
    const futureChip = r.date > today ? ' <span class="chip warn">Data futura (non ancora attiva)</span>' : '';
    return `<div class="rec"><div><b>${t}</b>${futureChip}<div class="s">${esc(r.date)} · ${s} · ${esc(shoeL(r.shoe))} · ${esc(surfTag)} · ${r.temp} °C · ${r.gain} m D+${r.notes ? `<br>${esc(r.notes)}` : ''}</div></div><div style="display:flex;gap:6px"><button type="button" class="sec" data-edit="${esc(r.id)}">Modifica</button><button type="button" class="danger" data-del="${esc(r.id)}">Elimina</button></div></div>`;
  }).join('') : '<p class="hint">Nessuna prova in questo filtro.</p>';
  $$('[data-edit]').forEach(b => b.onclick = () => startEdit(b.dataset.edit));
  $$('[data-del]').forEach(b => b.onclick = () => {
    if (editingId !== null && String(editingId) === b.dataset.del) cancelEdit();
    recs = recs.filter(x => String(x.id) !== b.dataset.del);
    changed();
    renderH();
  });

  const pb = M.personalBests(recs, $('#corr').checked);
  $('#pbList').innerHTML = pb.length ? pb.map(x => `<div class="rec"><span>${lab(x.distance)}</span><b>${fmt(x.seconds)}</b><span class="s">${esc(x.date)}</span></div>`).join('') : '<p class="hint">Nessuna gara registrata: i record si aggiornano con gare o test massimali.</p>';

  const pr = M.sessionProgress(recs, $('#corr').checked);
  $('#progList').innerHTML = pr.length ? pr.map(x => {
    const f = x.series[0], l = x.series[x.series.length - 1];
    const trend = x.changePct < -0.05 ? 'più veloce' : (x.changePct > 0.05 ? 'più lento' : 'invariato');
    return `<div class="rec"><div><b>${esc(x.label)}</b><div class="s">${x.series.length} sedute · ${pc(f.pace)} → ${pc(l.pace)} (RPE ${f.rpe} → ${l.rpe})</div></div><div style="text-align:right"><b>${x.changePct > 0 ? '+' : '−'}${Math.abs(x.changePct).toFixed(1)}%</b><div class="s">${trend}</div></div></div>`;
  }).join('') : '<p class="hint">Ripeti la stessa serie almeno due volte per vedere come cambia il tuo ritmo.</p>';
}

/* ---------- backup ---------- */
$('#exportB').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify({ schemaVersion: 2, records: recs })], { type: 'application/json' }));
  a.download = 'pace-lab-backup.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1e3);
};
$('label[for="imp"]').addEventListener('keydown', e => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    $('#imp').click();
  }
});
$('#imp').onchange = async e => {
  try {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    if (f.size > 5e6) {
      msg('File troppo grande (massimo 5 MB).');
      e.target.value = '';
      return;
    }
    const parsed = JSON.parse(await f.text());
    const rawCount = Array.isArray(parsed) ? parsed.length : (parsed && Array.isArray(parsed.records) ? parsed.records.length : (parsed && Array.isArray(parsed.efforts) ? parsed.efforts.length : 0));
    const inc = M.migrate(parsed);
    const skipped = Math.max(0, rawCount - inc.length);
    const ids = new Set(recs.map(r => String(r.id)));
    const add = inc.filter(r => !ids.has(String(r.id)));
    recs.push(...add);
    changed();
    renderH();
    const skipNote = skipped > 0 ? ` (${skipped} non validi ignorati)` : '';
    msg(`Importate ${add.length} prove (${inc.length - add.length} già presenti)${skipNote}.`);
  } catch (x) {
    msg('File non valido: verifica che sia un JSON di backup PACE LAB.');
  }
  e.target.value = '';
};
let ck = 0;
$('#clearB').onclick = e => {
  if (!ck) {
    ck = setTimeout(() => { ck = 0; e.target.textContent = 'Cancella tutto'; }, 4000);
    e.target.textContent = 'Tocca ancora per confermare';
    return;
  }
  clearTimeout(ck); ck = 0; e.target.textContent = 'Cancella tutto';
  if (editingId !== null) cancelEdit();
  recs = []; changed(); renderH();
};
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js?v=16').catch(() => {});
})();
