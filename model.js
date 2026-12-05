/* PACE LAB · model.js v4.1 (nessun DOM). Metri e secondi ovunque.
   Browser: window.PaceModel · Node: require('./model.js')
   Motore ibrido: velocita' critica CS + riserva D' (bilancio con recupero esponenziale, lag breve e calo >30')
   combinato con Riegel personale tramite pesatura sensibile alla distanza, coerenza e backtest normalizzato. */
(function (root) {
'use strict';
const DAY = 864e5, TARGETS = [400, 800, 1500, 3000, 5000, 10000];
const P = { tau: 400, jog: 1.25, tau0: 25, k: .07, hl: 55, dp: 170, dpS: .26, csPrior: 3.85, csS: .18, sR: .02, sW: .25, sess: .6 };
const SHOE = { norm: 1, normale: 1, light: .99, leggera: .99, spike: .985, chiodata: .985, carbon: .975, carbonio: .975, worn: 1.01, usurata: 1.01 };
const SURF = { pista: 1, asfalto: 1, strada: 1, sterrato: 1.03, erba: 1.05, trail: 1.08 };
const EF = { max: [1, 1], hard: [.6, .985], controlled: [.3, .95] }; // [peso, moltiplicatore tempo]
const ZONES = { soglia: [.12, 'Soglia'], vo2: [.55, 'VO₂max'], veloce: [.85, 'Ripetute veloci'], massimo: [1, 'Massimale'] };
const fin = Number.isFinite;

function dateMs(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || ''));
  if (!m) return NaN;
  const y = +m[1], mo = +m[2], d = +m[3];
  const dt = new Date(y, mo - 1, d, 0, 0, 0, 0);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return NaN;
  return dt.getTime();
}

function endOfDayMs(v) {
  const t = dateMs(v);
  return fin(t) ? t + DAY - 1 : NaN;
}

function endOfTodayMs() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999).getTime();
}

function cmpRecordChrono(a, b) {
  const da = dateMs(a && a.date), db = dateMs(b && b.date);
  if (fin(da) && fin(db) && da !== db) return da - db;
  return String(a && a.id || '').localeCompare(String(b && b.id || ''));
}

function normalizeSurface(val) {
  const s = String(val || '').trim();
  if (!s) return 'Asfalto';
  const low = s.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(SURF, low)) {
    return low === 'strada' ? 'Asfalto' : s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
  }
  return s.slice(0, 20);
}

const isKnownSurface = val => {
  const key = String(val || '').trim().toLowerCase();
  return Boolean(key && Object.prototype.hasOwnProperty.call(SURF, key));
};

const lk = (o, k) => {
  const key = String(k || '').trim().toLowerCase();
  if (!key || !Object.prototype.hasOwnProperty.call(o, key)) return 1;
  return o[key];
};
const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
const cdf = z => {
  const t = 1 / (1 + .2316419 * Math.abs(z));
  const p = .3989423 * Math.exp(-z * z / 2) * t * (.3193815 + t * (-.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
};

function gradeFactor(gainM, distM) {
  const km = Math.max(0.05, distM / 1000);
  const g = Math.max(0, +gainM || 0);
  const rawPct = g / (km * 10);
  const effPct = rawPct <= 12 ? rawPct : 12 + (rawPct - 12) * 0.45;
  return 1 + 0.025 * Math.min(25, effPct);
}

function cond(r, distM) {
  if (!r) return 1;
  const d = Math.max(200, +distM || 1500);
  const distScale = Math.min(1.25, Math.max(0.45, 0.55 + 0.35 * Math.log10(d / 400)));
  const t = r.temp === '' || r.temp == null ? 15 : +r.temp;
  const heatRate = 0.0024 * distScale;
  const coldRate = 0.0018 * Math.min(1.15, Math.max(0.65, distScale));
  const tempFactor = 1 + heatRate * Math.max(0, t - 15) + coldRate * Math.max(0, 5 - t);
  return lk(SHOE, r.shoe) * lk(SURF, r.surface) * gradeFactor(r.gain, d) * tempFactor;
}

const curve = (m, t) => m.cs * (1 - P.k * Math.max(0, Math.log(t / 1800))) * t + m.dp * t / (t + P.tau0);
const timeFor = (m, d) => {
  const target = Math.max(0, +d || 0);
  if (target === 0) return 0;
  let lo = 1, hi = 2e4;
  while (curve(m, hi) < target && hi < 2e6) {
    lo = hi;
    hi *= 2;
  }
  for (let i = 0; i < 60; i++) {
    const x = (lo + hi) / 2;
    curve(m, x) < target ? lo = x : hi = x;
  }
  return (lo + hi) / 2;
};

// Bilancio W' con recupero parziale tra le ripetute:
// - `end`: W' accumulato alla fine dell'ultima ripetuta (prima del recupero finale)
// - `afterAll`: W' residuo dopo l'eventuale recupero dell'ultima ripetuta
// - `mx`: picco di W' raggiunto durante la serie
function wEnd(m, segs) {
  let W = 0, mx = 0, end = 0;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    const v = s.t > 0 ? s.d / s.t : 0;
    W += Math.max(0, v - m.cs) * s.t;
    end = W;
    mx = Math.max(mx, W);
    const rec = Math.max(0, +(s.rec || 0));
    if (rec > 0) {
      const tauEff = P.tau * (s.jog ? P.jog : 1);
      W *= Math.exp(-rec / tauEff);
    }
  }
  return { last: end, afterAll: W, mx };
}

function maxPlausibleSpeed(distM) {
  if (distM <= 100) return 11.8;
  if (distM <= 200) return 11.0;
  if (distM <= 400) return 9.8;
  return 8.6;
}

/* ---------- dati ---------- */
function sanitizeRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const temp = raw.temp === '' || raw.temp == null ? 15 : Number(raw.temp), gain = raw.gain === '' || raw.gain == null ? 0 : Number(raw.gain);
  const base = {
    id: String(raw.id || newId()),
    date: String(raw.date || ''),
    notes: String(raw.notes || '').slice(0, 500),
    shoe: String(raw.shoe || 'norm').slice(0, 20),
    surface: normalizeSurface(raw.surface),
    temp,
    gain
  };
  if (!fin(dateMs(base.date)) || !fin(temp) || temp < -30 || temp > 50 || !fin(gain) || gain < 0 || gain > 5000) return null;
  if (raw.type === 'race') {
    const distance = Number(raw.distance), seconds = Number(raw.seconds), effort = raw.effort;
    if (!fin(distance) || !fin(seconds) || distance < 400 || distance > 10000 || seconds <= 45 || !Object.prototype.hasOwnProperty.call(EF, effort)) return null;
    if (distance / seconds > maxPlausibleSpeed(distance)) return null;
    return { ...base, type: 'race', distance, seconds, effort };
  }
  if (raw.type === 'session') {
    const rpe = Number(raw.rpe), repetitions = Array.isArray(raw.repetitions) ? raw.repetitions.slice(0, 50).map(x => ({ distance: Number(x.distance), seconds: Number(x.seconds), recovery: Number(x.recovery || 0), recoveryType: x.recoveryType === 'jog' ? 'jog' : 'rest' })) : [];
    if (!fin(rpe) || rpe < 1 || rpe > 10 || !repetitions.length || !repetitions.every(x => fin(x.distance) && fin(x.seconds) && fin(x.recovery) && x.distance >= 50 && x.distance <= 5000 && x.seconds > 8 && x.recovery >= 0 && x.distance / x.seconds <= maxPlausibleSpeed(x.distance))) return null;
    return { ...base, type: 'session', rpe, repetitions };
  }
  return null;
}

function migrate(input) {
  const source = Array.isArray(input) ? input : (input && (input.records || input.efforts)) || [];
  const now = new Date(), today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`, out = [];
  for (const old of source) {
    let c = old;
    if (old && old.type === 'reps' && Array.isArray(old.segs)) c = { ...old, type: 'session', repetitions: old.segs.map(s => ({ distance: s.d, seconds: s.sec, recovery: s.rec, recoveryType: s.recoveryType })) };
    if (old && old.type === 'race' && old.km) c = { ...old, distance: Number(old.km) * 1000, seconds: old.sec, effort: old.effort === 'ctrl' ? 'controlled' : old.effort };
    if (old && Array.isArray(old.reps) && old.d) c = { ...old, type: 'session', repetitions: old.reps.map((seconds, i) => ({ distance: old.d, seconds, recovery: i === old.reps.length - 1 ? 0 : old.recovery || old.rec || 0 })) };
    const v = sanitizeRecord({ ...c, date: c && c.date || today });
    if (v) out.push(v);
  }
  if (input && Array.isArray(input.tests)) for (const t of input.tests) {
    const v = sanitizeRecord({ id: t.id, type: 'race', date: t.date || today, distance: Number(t.km) * 1000, seconds: t.sec, effort: t.effort || 'max', shoe: t.shoe, surface: normalizeSurface(t.surface || 'Pista'), notes: t.notes, gain: t.gain });
    if (v) out.push(v);
  }
  if (input && Array.isArray(input.workouts)) for (const w of input.workouts) {
    const reps = Array.isArray(w.reps) ? w.reps : [];
    const v = sanitizeRecord({ id: w.id, type: 'session', date: fin(dateMs(w.date)) ? w.date : today, rpe: w.rpe || 5, shoe: w.shoe, surface: normalizeSurface(w.surface), notes: w.notes, gain: w.gain, repetitions: reps.map((seconds, i) => ({ distance: w.dist, seconds, recovery: i === reps.length - 1 ? 0 : w.recovery || 0, recoveryType: 'rest' })) });
    if (v) out.push(v);
  }
  return out;
}

const usableRaces = (records, asOf = endOfTodayMs()) => records.filter(x => x.type === 'race' && dateMs(x.date) <= asOf);

/* ---------- stima ---------- */
function fit(R, S) {
  const cells = [];
  let Jm = 1e18;
  const noRaces = R.length === 0;
  for (let cs = 2; cs <= 7.001; cs += .05) {
    for (let i = 0; i < 48; i++) {
      const dp = 60 * Math.pow(10, i / 47), m = { cs, dp };
      let J = (Math.log(dp / P.dp) / P.dpS) ** 2 + (noRaces ? (Math.log(cs / P.csPrior) / P.csS) ** 2 : 0);
      for (const r of R) {
        const x = Math.log(curve(m, r.t) / r.d) / P.sR;
        J += r.w * x * x;
      }
      for (const s of S) {
        const q = wEnd(m, s.segs);
        // Phi modulato da RPE ma attenuato quando i recuperi tra le ripetute sono lunghi:
        // con recuperi lunghi l'RPE alto non implica necessariamente esaurimento totale di D'.
        const phi = Math.min(1, Math.max(.1, (s.rpe - 2) / 8));
        const x = (q.last - phi * dp) / (P.sW * dp);
        J += s.w * (s.continuous ? 0.8 : 1) * x * x;
        if (q.mx > 1.05 * dp) {
          const y = (q.mx - 1.05 * dp) / (.05 * dp);
          J += 4 * y * y;
        }
      }
      cells.push({ m, J });
      if (J < Jm) Jm = J;
    }
  }
  const o = cells.map(c => ({ m: c.m, q: Math.exp(-(c.J - Jm) / 2) })).filter(c => c.q > .01).sort((a, b) => b.q - a.q).slice(0, 300);
  const sq = o.reduce((a, c) => a + c.q, 0) || 1;
  return o.map(c => ({ m: c.m, q: c.q / sq }));
}

function riegel(R) {
  if (!R.length) return null;
  const L = R.map(r => ({ x: Math.log(r.d), y: Math.log(r.t), w: r.w }));
  const sw = L.reduce((a, p) => a + p.w, 0) || 1;
  const mx = L.reduce((a, p) => a + p.w * p.x, 0) / sw;
  const my = L.reduce((a, p) => a + p.w * p.y, 0) / sw;
  const sxx = L.reduce((a, p) => a + p.w * (p.x - mx) ** 2, 0);
  const sxy = L.reduce((a, p) => a + p.w * (p.x - mx) * (p.y - my), 0);
  const lam = R.length >= 3 && Math.max(...R.map(r => r.d)) / Math.min(...R.map(r => r.d)) >= 2.5 ? .02 : .05;
  const b = Math.min(1.15, Math.max(1.02, (sxy + lam * 1.06) / (sxx + lam)));
  const a = my - b * mx;
  return { a, b, sd: Math.sqrt(L.reduce((s, p) => s + p.w * (p.y - a - b * p.x) ** 2, 0) / sw) };
}

function build(recs, asOf, corr) {
  const R = [], S = [];
  let newest = 0;
  for (const r of recs) {
    const t0 = dateMs(r.date);
    if (!fin(t0) || t0 > asOf) continue;
    newest = Math.max(newest, t0);
    const ageDays = Math.max(0, (asOf - t0) / DAY);
    const recBoost = ageDays <= 14 ? 1.12 : 1.0;
    const w = Math.pow(.5, ageDays / P.hl) * recBoost;
    if (r.type === 'race') {
      const e = EF[r.effort] || EF.max;
      const cf = corr ? cond(r, r.distance) : 1;
      R.push({ d: r.distance, t: (r.seconds * e[1]) / cf, w: w * e[0] });
    } else if (r.type === 'session') {
      const totDist = r.repetitions.reduce((a, x) => a + x.distance, 0) || 1;
      const totGain = +r.gain || 0;
      const interReps = r.repetitions.slice(0, -1);
      const hasInterRepRec = interReps.some(x => (x.recovery || 0) > 0);
      const continuous = r.repetitions.length > 1 && !hasInterRepRec;
      S.push({
        segs: r.repetitions.map(x => {
          const share = x.distance / totDist;
          const repCond = corr ? cond({ ...r, gain: totGain * share }, x.distance) : 1;
          const tNorm = x.seconds / repCond;
          const dEff = x.distance * (1 - .08 * Math.exp(-x.seconds / 120));
          return { d: dEff, t: tNorm, rec: x.recovery || 0, jog: x.recoveryType === 'jog' };
        }),
        rpe: r.rpe,
        continuous,
        w: w * P.sess
      });
    }
  }
  const raceWeightSum = R.reduce((acc, r) => acc + r.w, 0);
  if (raceWeightSum > 0) {
    const scale = Math.max(0.22, 1 / (1 + 1.1 * raceWeightSum));
    S.forEach(s => { s.w *= scale; });
  }
  const f = R.length || S.length ? fit(R, S) : [];
  const mean = k => f.reduce((a, c) => a + c.q * c.m[k], 0);
  return { R, S, f, rg: riegel(R), age: newest ? Math.max(0, (asOf - newest) / DAY) : 1e3, cs: mean('cs'), dp: mean('dp') };
}

function distanceAffinity(races, d) {
  if (!races.length) return 0.5;
  const logD = Math.log(d);
  let num = 0, den = 0;
  for (const r of races) {
    const delta = Math.abs(Math.log(r.d) - logD);
    const k = r.w * Math.exp(-delta * delta / 0.65);
    num += k;
    den += r.w;
  }
  return den > 0 ? Math.min(1, Math.max(0.15, num / den)) : 0.5;
}

function atB(B, d, cf, bt, condSpread = 0) {
  let a = 0, a2 = 0;
  for (const c of B.f) {
    const l = Math.log(timeFor(c.m, d));
    a += c.q * l;
    a2 += c.q * l * l;
  }
  const sd1 = Math.sqrt(Math.max(0, a2 - a * a));
  const ds = B.R.map(r => r.d);
  const ok = bt && bt.n >= 3;
  const minD = ds.length ? Math.min(...ds) : 0;
  const maxD = ds.length ? Math.max(...ds) : 0;
  const extLow = ds.length > 0 && d < minD / 1.5;
  const extHigh = ds.length > 0 && d > maxD * 1.5;
  const ext = ds.length > 0 && (extLow || extHigh);

  const aff = distanceAffinity(B.R, d);
  const csDistBoost = d <= 1500 ? (1.18 - 0.12 * aff) : (d >= 5000 ? 0.92 : 1.0);
  const rgDistBoost = d >= 3000 ? (1.05 + 0.15 * aff) : (ext ? 0.72 : 0.95);

  const csWeight = (ok ? 1 / (bt.cs ** 2 + 1e-4) : .62) * csDistBoost;
  const rgWeight = B.rg ? (ok ? 1 / (bt.rg ** 2 + 1e-4) : .42) * rgDistBoost * (ext ? .35 : 1) : 0;

  const csMu = a;
  const rgMu = B.rg ? (B.rg.a + B.rg.b * Math.log(d)) : null;
  const M = [{ mu: csMu, w: csWeight }];
  if (B.rg && rgMu != null) M.push({ mu: rgMu, w: rgWeight });
  const sw = M.reduce((s, x) => s + x.w, 0);
  const mu = M.reduce((s, x) => s + x.w * x.mu, 0) / sw;
  const dis2 = M.reduce((s, x) => s + x.w * (x.mu - mu) ** 2, 0) / sw;
  const fl = ok ? Math.max(.012, bt.pool) : .024;

  const fewRacesPenalty = B.R.length === 0 ? .055 : (B.R.length === 1 ? .022 : 0);
  const shortDistPenalty = d <= 800 && (B.R.length === 0 || minD > d * 1.5) ? (d <= 400 ? .045 : .025) : 0;
  const extPenalty = extHigh ? Math.min(.05, .02 + .02 * Math.log2(d / maxD)) : (extLow ? .03 : 0);
  const sd = Math.sqrt(
    sd1 ** 2 + dis2 + fl ** 2 + extPenalty ** 2 + fewRacesPenalty ** 2 + shortDistPenalty ** 2 +
    (condSpread * 0.35) ** 2 + 1e-4 * Math.max(0, (B.age - 60) / 30)
  );

  let pen = 0;
  if (maxD && d > maxD * 1.8) {
    const shortBias = maxD <= 1500 ? 1.35 : 1.0;
    pen = Math.min(.075, (.015 + .032 * Math.log2(d / (maxD * 1.8))) * shortBias);
  }
  let shortAnaerobicPen = 0;
  if (d <= 800 && (B.R.length === 0 || minD > 1000)) {
    const distFactor = Math.max(0, (1000 - d) / 600);
    shortAnaerobicPen = (B.R.length === 0 ? 0.115 : 0.025) * distFactor;
  }
  const sec = Math.exp(mu) * cf * (1 + pen + shortAnaerobicPen);
  return {
    sec,
    lo: sec * Math.exp(-1.28 * sd),
    hi: sec * Math.exp(1.28 * sd),
    sd,
    tCS: Math.exp(csMu) * cf,
    tRG: rgMu != null ? Math.exp(rgMu) * cf : null,
    ext,
    csShare: csWeight / sw
  };
}

function backtest(records, corr = true) {
  const ordered = records.slice().sort(cmpRecordChrono);
  const rs = ordered.filter(x => x.type === 'race' && x.effort === 'max');
  const er = { cs: [], rg: [], all: [] };
  for (let idx = 0; idx < rs.length; idx++) {
    const r = rs[idx];
    const rMs = dateMs(r.date);
    if (!fin(rMs)) continue;
    const sameDayPriorCount = rs.slice(0, idx).filter(other => dateMs(other.date) === rMs).length;
    const pr = ordered.filter(x => {
      const xMs = dateMs(x.date);
      if (!fin(xMs)) return false;
      if (xMs < rMs) return true;
      return xMs === rMs && x.id !== r.id && cmpRecordChrono(x, r) < 0;
    });
    if (!pr.length) continue;
    const e = EF[r.effort] || EF.max;
    const sameDayFatigueFactor = sameDayPriorCount > 0 ? (1 + Math.min(0.04, 0.015 * sameDayPriorCount)) : 1;
    const cf = (corr ? cond(r, r.distance) : 1) * sameDayFatigueFactor;
    const baseSec = (r.seconds * e[1]) / cf;
    const x = atB(build(pr, rMs, corr), r.distance, 1, null, 0);
    const a = Math.log(baseSec);
    er.cs.push(Math.log(x.tCS) - a);
    er.all.push(Math.log(x.sec) - a);
    if (x.tRG) er.rg.push(Math.log(x.tRG) - a);
  }
  const rm = a => a.length ? Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length) : .05;
  const n = er.all.length, cs = rm(er.cs), rg = rm(er.rg);
  return { n, cs, rg, pool: Math.min(cs, er.rg.length ? rg : cs), rmseLog: n ? rm(er.all) : null, maePercent: n ? er.all.reduce((s, v) => s + Math.abs(Math.expm1(v)), 0) / n * 100 : null };
}

function createModel(records, o = {}) {
  const asOf = o.asOf != null ? o.asOf : endOfTodayMs();
  const corr = o.corrections !== false;
  const B = build(records, asOf, corr);
  if (!B.R.length && !B.S.length) return null;
  const bt = o.backtest || backtest(records, corr);
  const monCache = new Map();
  function monotoneAt(d, c) {
    if (!(d > 0) || !fin(d)) return null; // distanza non valida
    const cf = corr && c ? cond(c, d) : 1;
    const condSpread = corr && c ? Math.abs(Math.log(cf)) : 0;
    const raw = atB(B, d, cf, bt, condSpread);
    const key = `${corr ? 1 : 0}|${cf.toFixed(6)}|${condSpread.toFixed(6)}`;
    let map = monCache.get(key);
    if (!map) {
      map = new Map();
      const grid = [...new Set([...TARGETS, d])].filter(x => x >= 400 && x <= 10000).sort((a, b) => a - b);
      let prevSec = 0, prevLo = 0, prevHi = 0;
      for (const gd of grid) {
        const gx = atB(B, gd, cf, bt, condSpread);
        const sec = Math.max(prevSec, gx.sec);
        const lo = Math.max(prevLo, Math.min(sec * 0.995, gx.lo));
        const hi = Math.max(prevHi, Math.max(sec * 1.005, gx.hi));
        const monotonicAdjusted = sec > gx.sec + 1e-9 || lo > gx.lo + 1e-9 || hi < gx.hi - 1e-9;
        prevSec = sec; prevLo = lo; prevHi = hi;
        map.set(gd, { ...gx, sec, lo, hi, monotonicAdjusted });
      }
      monCache.set(key, map);
    }
    const adjX = map.get(d) || raw;
    const monotonicWarning = adjX.monotonicAdjusted
      ? `Tempo corretto a ${adjX.sec.toFixed(1)} s per mantenere la crescita monotona con la distanza (grezzo: ${raw.sec.toFixed(1)} s).`
      : null;
    return {
      seconds: adjX.sec,
      low: adjX.lo,
      high: adjX.hi,
      spread: adjX.sd,
      races: B.R.length,
      sessions: B.S.length,
      onlyReps: !B.R.length,
      extrapolated: adjX.ext,
      monotonicAdjusted: Boolean(adjX.monotonicAdjusted),
      monotonicWarning,
      backtest: bt,
      cs: { cs: B.cs, dPrime: B.dp },
      adjustment: { factor: cf, seconds: adjX.sec - adjX.sec / cf },
      modelBlend: { csShare: adjX.csShare, riegelShare: B.rg ? (1 - adjX.csShare) : 0 },
      candidates: [{ name: 'Velocità critica / D′', seconds: adjX.tCS }].concat(adjX.tRG != null ? [{ name: 'Riegel personale', seconds: adjX.tRG }] : [])
    };
  }
  return {
    B, bt, corrections: corr, fit: { cs: B.cs, dPrime: B.dp },
    at: monotoneAt
  };
}

const predict = (records, distance, o = {}) => {
  const m = createModel(records, o);
  return m ? m.at(distance, o.conditions) : null;
};

/* ---------- allenamento, gara, record, progressi, obiettivo ---------- */
function trainingPlan(fitState, reps, zone = 'vo2') {
  const safeReps = Array.isArray(reps) ? reps.filter(r => r && (+r.distance || 0) > 0) : [];
  if (!fitState || !safeReps.length) {
    return { zone, label: (ZONES[zone] || ZONES.vo2)[1], speed: 0, percentCS: 0, pace: 0, totalDistance: 0, totalSeconds: 0, reps: [] };
  }
  const phi = (ZONES[zone] || ZONES.vo2)[0];
  const m = { cs: fitState.cs, dp: fitState.dPrime };
  const segs = v => safeReps.map(r => ({ d: r.distance, t: r.distance / v, rec: r.recovery || 0, jog: r.recoveryType === 'jog' }));

  const totDist = safeReps.reduce((a, r) => a + r.distance, 0);
  const avgRec = safeReps.length > 1 ? safeReps.slice(0, -1).reduce((a, r) => a + (r.recovery || 0), 0) / (safeReps.length - 1) : 60;

  let v;
  if (zone === 'soglia') {
    const volAdj = totDist > 6000 ? 0.975 : (totDist < 3000 ? 1.005 : 0.99);
    const recAdj = avgRec > 90 ? 1.005 : 0.995;
    v = m.cs * volAdj * recAdj;
    const q = wEnd(m, segs(v));
    if (q.mx > Math.max(30, phi * m.dp * 1.5) && v > m.cs * 0.92) {
      let lo = m.cs * 0.85, hi = v;
      for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2;
        wEnd(m, segs(mid)).mx > phi * m.dp ? hi = mid : lo = mid;
      }
      v = lo;
    }
  } else {
    // Per zone sopra CS, il target di consumo D' scala in modo non lineare con phi e con il volume:
    // usa un target efficace moderato così il modello non spinge v oltre il limite fisiologico della singola ripetuta.
    const volFactor = totDist > 4500 ? 0.85 : (totDist < 2000 ? 1.08 : 1.0);
    const recFactor = Math.min(1.25, Math.max(0.75, avgRec / 90));
    const targetW = Math.min(0.92, phi * 0.85 * volFactor * recFactor) * m.dp;
    let lo = m.cs * 1.01, hi = m.cs * 1.45;
    for (let i = 0; i < 50; i++) {
      const mid = (lo + hi) / 2;
      wEnd(m, segs(mid)).last < targetW ? lo = mid : hi = mid;
    }
    v = (lo + hi) / 2;
  }

  const maxSingleRepV = Math.min(...safeReps.map(r => r.distance / Math.max(1, timeFor(m, r.distance)))) * 0.985;
  const zoneFloor = zone === 'vo2' ? 1.02 : (zone === 'veloce' ? 1.06 : (zone === 'massimo' ? 1.10 : 0.85));
  const zoneCap = zone === 'vo2' ? 1.12 : (zone === 'veloce' ? 1.18 : (zone === 'massimo' ? 1.25 : 1.02));
  if (zone !== 'soglia') {
    v = Math.max(m.cs * zoneFloor, Math.min(m.cs * zoneCap, v));
  }
  v = Math.min(v, maxSingleRepV);

  const outReps = safeReps.map(r => ({ distance: r.distance, seconds: r.distance / v, pace: 1000 / v, recovery: r.recovery || 0 }));
  const totalSeconds = outReps.reduce((a, r) => a + r.seconds, 0);
  return { zone, label: (ZONES[zone] || ZONES.vo2)[1], speed: v, percentCS: v / m.cs * 100, pace: 1000 / v, totalDistance: totDist, totalSeconds, reps: outReps };
}

const trainingPlans = (fitState, reps) => Object.keys(ZONES).map(z => trainingPlan(fitState, reps, z));

function recommendedSessions(modelObj) {
  if (!modelObj || !modelObj.fit) return [];
  const fitState = modelObj.fit;
  const B = modelObj.B || {};
  const races = Array.isArray(B.R) ? B.R : [];
  const sessions = Array.isArray(B.S) ? B.S : [];
  const maxRaceDist = races.length ? Math.max(...races.map(r => r.d)) : 0;
  const dpRatio = fitState.dPrime / Math.max(60, fitState.cs * 45);

  const proposals = [];

  if (!races.length || maxRaceDist < 3000) {
    const thresholdReps = [
      { distance: 1000, recovery: 75, recoveryType: 'jog' },
      { distance: 1000, recovery: 75, recoveryType: 'jog' },
      { distance: 1000, recovery: 75, recoveryType: 'jog' },
      { distance: 1000, recovery: 0, recoveryType: 'rest' }
    ];
    proposals.push({
      id: 'threshold-endurance',
      title: 'Blocco medio-soglia per tenuta (4×1000 m)',
      focus: 'Tenuta aerobica vicino a CS',
      why: !races.length
        ? 'Hai solo ripetute registrate: un blocco controllato vicino alla velocità critica aiuta a consolidare il ritmo medio.'
        : `Le tue gare/test arrivano fino a ${Math.round(maxRaceDist)} m: ripetute da 1000 m con recupero attivo costruiscono continuità oltre la media distanza.`,
      plan: trainingPlan(fitState, thresholdReps, 'soglia'),
      repsConfig: thresholdReps
    });
  } else {
    const cruiseReps = [
      { distance: 1200, recovery: 90, recoveryType: 'jog' },
      { distance: 1200, recovery: 90, recoveryType: 'jog' },
      { distance: 1200, recovery: 90, recoveryType: 'jog' },
      { distance: 800, recovery: 0, recoveryType: 'rest' }
    ];
    proposals.push({
      id: 'cruise-tempo',
      title: 'Progressione controllata su media distanza (3×1200 + 800 m)',
      focus: 'Consolidamento ritmo soglia',
      why: 'Ottima per abituare gambe e respiro a mantenere un passo regolare senza accumulare eccessivo debito sopra CS.',
      plan: trainingPlan(fitState, cruiseReps, 'soglia'),
      repsConfig: cruiseReps
    });
  }

  if (dpRatio >= 1.08) {
    const vo2Reps = [
      { distance: 600, recovery: 105, recoveryType: 'jog' },
      { distance: 600, recovery: 105, recoveryType: 'jog' },
      { distance: 600, recovery: 105, recoveryType: 'jog' },
      { distance: 600, recovery: 105, recoveryType: 'jog' },
      { distance: 600, recovery: 0, recoveryType: 'rest' }
    ];
    proposals.push({
      id: 'vo2-calibration',
      title: 'Ripetute VO₂max con recupero calibrato (5×600 m)',
      focus: 'Equilibrio tra consumo D′ e recupero',
      why: `La riserva D′ stimata (≈ ${Math.round(fitState.dPrime)} m) è relativamente ampia rispetto a CS: recuperi misurati ti aiutano a non bruciarla troppo presto.`,
      plan: trainingPlan(fitState, vo2Reps, 'vo2'),
      repsConfig: vo2Reps
    });
  } else {
    const speedReps = [
      { distance: 400, recovery: 90, recoveryType: 'rest' },
      { distance: 400, recovery: 90, recoveryType: 'rest' },
      { distance: 400, recovery: 90, recoveryType: 'rest' },
      { distance: 400, recovery: 90, recoveryType: 'rest' },
      { distance: 400, recovery: 90, recoveryType: 'rest' },
      { distance: 400, recovery: 0, recoveryType: 'rest' }
    ];
    proposals.push({
      id: 'speed-reserve',
      title: 'Ripetute veloci per brillantezza e cambio ritmo (6×400 m)',
      focus: 'Spinta sopra CS e reattività',
      why: `D′ stimata su ≈ ${Math.round(fitState.dPrime)} m: tratti brevi e brillanti stimolano la tolleranza al ritmo superiore a CS senza allungare troppo i tempi.`,
      plan: trainingPlan(fitState, speedReps, 'veloce'),
      repsConfig: speedReps
    });
  }

  if (sessions.length < 2) {
    const pyramidReps = [
      { distance: 400, recovery: 75, recoveryType: 'rest' },
      { distance: 800, recovery: 105, recoveryType: 'jog' },
      { distance: 400, recovery: 0, recoveryType: 'rest' }
    ];
    proposals.push({
      id: 'mixed-pyramid',
      title: 'Serie mista di calibrazione (400 · 800 · 400 m)',
      focus: 'Sensibilità ai cambi di ritmo',
      why: 'Con poche sedute registrate, una serie mista aiuta a osservare la risposta tra ritmo veloce breve e tratto più continuo.',
      plan: trainingPlan(fitState, pyramidReps, 'vo2'),
      repsConfig: pyramidReps
    });
  } else {
    const splitReps = [
      { distance: 500, recovery: 90, recoveryType: 'rest' },
      { distance: 600, recovery: 120, recoveryType: 'jog' },
      { distance: 700, recovery: 0, recoveryType: 'rest' }
    ];
    proposals.push({
      id: 'progressive-ladder',
      title: 'Scala progressiva (500 · 600 · 700 m)',
      focus: 'Gestione fatica sull’ultima ripetuta',
      why: 'L’allungamento graduale della distanza mette alla prova la tenuta finale e il controllo del ritmo.',
      plan: trainingPlan(fitState, splitReps, 'vo2'),
      repsConfig: splitReps
    });
  }

  return proposals.slice(0, 3);
}

function racePlan(seconds, distance, style = 'even', step) {
  step = step || (distance <= 3000 ? 400 : 1000);
  const s = style === 'negative' ? .015 : 0, avg = seconds / distance, out = [];
  let pos = 0, t = 0;
  while (pos < distance - 1e-6) {
    const end = Math.min(distance, pos + step);
    const f = 1 + s * ((pos + end) / 2 < distance / 2 ? 1 : -1);
    const seg = (end - pos) * avg * f;
    t += seg;
    out.push({ to: end, split: seg, elapsed: t, pace: seg / (end - pos) * 1000 });
    pos = end;
  }
  const k = seconds / t;
  return out.map(x => ({ ...x, split: x.split * k, elapsed: x.elapsed * k, pace: x.pace * k }));
}

function personalBests(records, corr = true, asOf = endOfTodayMs()) {
  const by = {};
  for (const r of records) {
    const t0 = dateMs(r.date);
    if (!fin(t0) || t0 > asOf) continue;
    if (r.type === 'race' && r.effort !== 'controlled' && (!by[r.distance] || r.seconds < by[r.distance].seconds)) by[r.distance] = r;
  }
  return Object.keys(by).map(Number).sort((a, b) => a - b).map(d => ({
    distance: d, seconds: by[d].seconds, date: by[d].date, id: by[d].id,
    normalized: by[d].seconds / (corr ? cond(by[d], d) : 1)
  }));
}

function sessionProgress(records, corr = true, asOf = endOfTodayMs()) {
  const g = {};
  for (const r of records) {
    const t0 = dateMs(r.date);
    if (!fin(t0) || t0 > asOf || r.type !== 'session') continue;
    const tot = r.repetitions.reduce((a, x) => a + (+x.distance || 0), 0);
    const sec = r.repetitions.reduce((a, x) => a + (+x.seconds || 0), 0);
    if (!(tot > 0) || !(sec > 0)) continue;
    const k = r.repetitions.map(x => x.distance).join('-');
    const cf = corr ? cond(r, tot) : 1;
    (g[k] = g[k] || []).push({ date: r.date, id: r.id, rpe: r.rpe, pace: (sec / tot * 1000) / (cf || 1) });
  }
  return Object.keys(g).filter(k => g[k].length >= 2).map(k => {
    const d = k.split('-').map(Number), series = g[k].sort(cmpRecordChrono);
    const firstPace = series[0].pace, lastPace = series[series.length - 1].pace;
    const changePct = (fin(firstPace) && firstPace > 0 && fin(lastPace)) ? (lastPace / firstPace - 1) * 100 : 0;
    return {
      key: k,
      label: d.every(x => x === d[0]) ? `${d.length}×${d[0]} m` : d.join(' · ') + ' m',
      series,
      changePct
    };
  });
}

function goal(model, distance, target, c) {
  const p = model && model.at(distance, c);
  if (!p) return null;
  return {
    predicted: p.seconds, gap: p.seconds - target, gapPct: (p.seconds / target - 1) * 100,
    chance: cdf(Math.log(target / p.seconds) / p.spread), pace: target / distance * 1000
  };
}

function analyseSession(session, f) {
  const reps = Array.isArray(session && session.repetitions) ? session.repetitions : [];
  const totalDistance = reps.reduce((s, r) => s + (+r.distance || 0), 0);
  const totalSeconds = reps.reduce((s, r) => s + (+r.seconds || 0), 0);
  const validPaces = reps.filter(r => (+r.distance || 0) > 0 && (+r.seconds || 0) > 0).map(r => (+r.seconds) / (+r.distance) * 1000);
  const mean = (totalDistance > 0 && totalSeconds > 0) ? (totalSeconds / totalDistance * 1000) : 0;
  const sd = validPaces.length ? Math.sqrt(validPaces.reduce((s, p) => s + (p - mean) ** 2, 0) / validPaces.length) : 0;
  const res = {
    totalDistance,
    totalSeconds,
    pace: mean,
    fastest: validPaces.length ? Math.min(...validPaces) : 0,
    slowest: validPaces.length ? Math.max(...validPaces) : 0,
    variability: mean > 0 ? sd / mean * 100 : 0,
    wbal: null
  };
  if (!f || !reps.length) return res;
  let W = 0, minimum = f.dPrime, overReserve = false;
  const rows = reps.map((r, idx) => {
    const d = +r.distance || 0, t = +r.seconds || 0;
    if (d > 0 && t > 0) {
      W += Math.max(0, d / t - f.cs) * t;
    }
    if (W > f.dPrime) overReserve = true;
    const rem = Math.max(0, f.dPrime - W);
    minimum = Math.min(minimum, rem);
    const out = { percentCS: (d > 0 && t > 0 && f.cs > 0) ? (d / t) / f.cs * 100 : 0, remainingAfter: rem, exceeded: W > f.dPrime };
    if (idx < reps.length - 1 && (r.recovery || 0) > 0) {
      W *= Math.exp(-r.recovery / (P.tau * (r.recoveryType === 'jog' ? P.jog : 1)));
    }
    return out;
  });
  res.wbal = { rows, minimum, overReserve, assumption: 'Recupero con costante fissa (400 s, 1,25× se in corsa; 0 s se continuo): indicatore esplorativo.' };
  return res;
}

const fitCriticalSpeed = list => {
  const m = createModel(list);
  return m ? { cs: m.B.cs, dPrime: m.B.dp, n: m.B.R.length + m.B.S.length } : null;
};

const api = {
  TARGETS, ZONES, P, cond, gradeFactor, normalizeSurface, isKnownSurface, curve, timeFor, wEnd, sanitizeRecord, migrate, usableRaces,
  createModel, predict, backtest, fitCriticalSpeed, trainingPlan, trainingPlans, recommendedSessions, racePlan,
  personalBests, sessionProgress, goal, analyseSession, cmpRecordChrono, endOfDayMs, endOfTodayMs, maxPlausibleSpeed
};
if (typeof module === 'object' && module.exports) module.exports = api; else root.PaceModel = api;
})(typeof self !== 'undefined' ? self : globalThis);
