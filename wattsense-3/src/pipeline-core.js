/* WattSense 3.0 offline pipeline, part 1: SHA-256, multi-horizon feature tables,
   calendar split, forest fitting and scoring helpers. Uses the 2.0 engine (EnergyEngine). */
(function (root) {
  'use strict';
  var E = root.EnergyEngine, STEP = E.STEP, DAY = 86400000;
  var P = root.WattSensePipeline = root.WattSensePipeline || {};

  /* ---------- SHA-256 over bytes (pure JS, works on file:// and in headless runs) ---------- */
  var K = [], H0 = [];
  (function () {
    var primes = [], n = 2;
    while (primes.length < 64) { var isP = true; for (var i = 0; i < primes.length && primes[i] * primes[i] <= n; i++) if (n % primes[i] === 0) { isP = false; break; } if (isP) primes.push(n); n++; }
    var frac = function (x) { return ((x - Math.floor(x)) * 4294967296) | 0; };
    for (var j = 0; j < 64; j++) K.push(frac(Math.cbrt(primes[j])));
    for (j = 0; j < 8; j++) H0.push(frac(Math.sqrt(primes[j])));
  })();
  function sha256(bytes) {
    var l = bytes.length, nb = ((l + 9 + 63) >> 6) << 6, m = new Uint8Array(nb);
    m.set(bytes); m[l] = 0x80;
    var dv = new DataView(m.buffer), bits = l * 8;
    dv.setUint32(nb - 4, bits >>> 0); dv.setUint32(nb - 8, Math.floor(bits / 4294967296));
    var Hh = H0.slice(), w = new Int32Array(64), ror = function (x, k) { return (x >>> k) | (x << (32 - k)); };
    for (var i = 0; i < nb; i += 64) {
      for (var j = 0; j < 16; j++) w[j] = dv.getInt32(i + j * 4);
      for (j = 16; j < 64; j++) {
        var a1 = w[j - 15], a2 = w[j - 2];
        w[j] = (w[j - 16] + (ror(a1, 7) ^ ror(a1, 18) ^ (a1 >>> 3)) + w[j - 7] + (ror(a2, 17) ^ ror(a2, 19) ^ (a2 >>> 10))) | 0;
      }
      var a = Hh[0], b = Hh[1], c = Hh[2], d = Hh[3], e = Hh[4], f = Hh[5], g = Hh[6], h = Hh[7];
      for (j = 0; j < 64; j++) {
        var t1 = (h + (ror(e, 6) ^ ror(e, 11) ^ ror(e, 25)) + ((e & f) ^ (~e & g)) + K[j] + w[j]) | 0;
        var t2 = ((ror(a, 2) ^ ror(a, 13) ^ ror(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      Hh[0] = (Hh[0] + a) | 0; Hh[1] = (Hh[1] + b) | 0; Hh[2] = (Hh[2] + c) | 0; Hh[3] = (Hh[3] + d) | 0;
      Hh[4] = (Hh[4] + e) | 0; Hh[5] = (Hh[5] + f) | 0; Hh[6] = (Hh[6] + g) | 0; Hh[7] = (Hh[7] + h) | 0;
    }
    return Hh.map(function (x) { return ('00000000' + (x >>> 0).toString(16)).slice(-8); }).join('');
  }

  /* ---------- multi-horizon feature table ----------
     Target: Appliances Wh of the single 10-minute reading at time t (not cumulative).
     Origin: o = t − h·10 min. Inputs: y(o), y(o−50 min), mean of y(o−50..o), lights and
     sensors at o, calendar of t. For h = 1 this equals the 2.0 table exactly. */
  function buildTableH(data, h) {
    var times = data.times, recs = data.recs, raw = data.cols, names = E.LAGS.concat(E.TIMEF, raw);
    var cols = names.map(function () { return []; }), T = [], Y = [], VOL = [];
    var dropped = { history: 0, missing: 0 };
    for (var a = 0; a < times.length; a++) {
      var t = times[a], r = recs.get(t), o = t - h * STEP, hist = [], ok = true;
      for (var k = 0; k < 6; k++) { var p = recs.get(o - k * STEP); if (!p) { ok = false; break; } hist.push(p); }
      if (!ok) { dropped.history++; continue; }
      var s = 0; for (k = 0; k < 6; k++) s += hist[k].y;
      var mu = s / 6, v = 0; for (k = 0; k < 6; k++) v += (hist[k].y - mu) * (hist[k].y - mu);
      var d = new Date(t), dow = (d.getUTCDay() + 6) % 7;
      var vals = [hist[0].y, hist[5].y, mu, d.getUTCHours() + d.getUTCMinutes() / 60, dow, dow >= 5 ? 1 : 0];
      for (var c = 0; c < raw.length; c++) vals.push(hist[0][raw[c]]);
      var bad = false;
      for (c = 0; c < vals.length; c++) if (!isFinite(vals[c])) { bad = true; break; }
      if (bad) { dropped.missing++; continue; }
      T.push(t); Y.push(r.y); VOL.push(Math.sqrt(v / 5));
      for (c = 0; c < vals.length; c++) cols[c].push(vals[c]);
    }
    return { h: h, names: names, X: cols.map(function (c) { return Float64Array.from(c); }), y: Float64Array.from(Y), t: Float64Array.from(T), vol: Float64Array.from(VOL), dropped: dropped };
  }

  /* Feature row for a forecast made at origin o for target o + h·10 min (same definition as
     buildTableH); used for "frontier" forecasts beyond the last reading. null if history is missing. */
  function featureRowAt(data, o, h) {
    var recs = data.recs, hist = [];
    for (var k = 0; k < 6; k++) { var p = recs.get(o - k * STEP); if (!p) return null; hist.push(p); }
    var s = 0; for (k = 0; k < 6; k++) s += hist[k].y;
    var mu = s / 6, v = 0; for (k = 0; k < 6; k++) v += (hist[k].y - mu) * (hist[k].y - mu);
    var t = o + h * STEP, d = new Date(t), dow = (d.getUTCDay() + 6) % 7;
    var vals = [hist[0].y, hist[5].y, mu, d.getUTCHours() + d.getUTCMinutes() / 60, dow, dow >= 5 ? 1 : 0];
    data.cols.forEach(function (c) { vals.push(hist[0][c]); });
    return { t: t, vals: vals, vol: Math.sqrt(v / 5) };
  }
  function predictRow(fit, vals) {
    var B = fit.colIdx.map(function (j, c) { return E.binColumn([vals[j]], fit.edges[c]); });
    return E.predictForest(fit.forest, B, 1)[0];
  }

  /* ---------- calendar split: train = before the previous month, calibration = previous
     calendar month, test = last calendar month. Boundaries are timestamps so every horizon
     uses the same periods (assigned by target time). Falls back to 2.0's split. ---------- */
  function monthStart(ms) { var d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); }
  function splitBounds(t) {
    var n = t.length, testStart = monthStart(t[n - 1]), d = new Date(testStart);
    var calStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1);
    var cnt = function (a, b) { var c = 0; for (var i = 0; i < n; i++) if (t[i] >= a && t[i] < b) c++; return c; };
    var nTest = cnt(testStart, Infinity), nCal = cnt(calStart, testStart), nTrain = cnt(-Infinity, calStart);
    if (nTest >= 500 && nCal >= 300 && nTrain >= 0.3 * n) return { calStart: calStart, testStart: testStart, how: 'calendar months: training before the calibration month, calibration = previous calendar month, test = last calendar month' };
    var s = E.splitChrono(t);
    return { calStart: t[s.cal[0]], testStart: t[s.test[0]], how: '2.0 fallback: ' + s.how + ', calibration ' + s.calHow };
  }
  function splitByBounds(t, b) {
    var tr = [], ca = [], te = [];
    for (var i = 0; i < t.length; i++) (t[i] < b.calStart ? tr : t[i] < b.testStart ? ca : te).push(i);
    return { train: Int32Array.from(tr), cal: Int32Array.from(ca), test: Int32Array.from(te) };
  }

  /* ---------- forest fitting with training-only bin edges ---------- */
  async function fitForest(tab, trainIdx, colIdx, opt, evalSets, onTree) {
    var trY = E.pick(tab.y, trainIdx), trB = [], nb = [], edges = [];
    colIdx.forEach(function (j) { var tr = E.pick(tab.X[j], trainIdx), e = E.makeEdges(tr); edges.push(e); trB.push(E.binColumn(tr, e)); nb.push(e.length + 1); });
    var forest = await E.trainForest(trB, nb, trY, { nTrees: opt.nTrees, seed: opt.seed }, onTree);
    var out = { forest: forest, names: colIdx.map(function (j) { return tab.names[j]; }), edges: edges, colIdx: colIdx };
    Object.keys(evalSets || {}).forEach(function (k) {
      var idx = evalSets[k], B = colIdx.map(function (j, c) { return E.binColumn(E.pick(tab.X[j], idx), edges[c]); });
      out[k] = { B: B, pred: E.predictForest(forest, B, idx.length) };
    });
    return out;
  }
  function colsExcept(tab, drop) { var o = []; tab.names.forEach(function (n, j) { if (drop.indexOf(n) < 0) o.push(j); }); return o; }

  /* ---------- scoring ---------- */
  function hourOf(ms) { return new Date(ms).getUTCHours(); }
  function blockMetrics(y, p, mask, t, spikeCut) {
    var n = y.length, sp = new Uint8Array(n), qu = new Uint8Array(n), pk = new Uint8Array(n);
    for (var i = 0; i < n; i++) if (mask[i]) { if (y[i] > spikeCut) sp[i] = 1; else qu[i] = 1; var h = hourOf(t[i]); if (h >= 17 && h < 21) pk[i] = 1; }
    return { all: E.metrics(y, p, mask), spike: E.metrics(y, p, sp), quiet: E.metrics(y, p, qu), peak: E.metrics(y, p, pk) };
  }
  /* Day-block bootstrap of R² per model and of skill vs a reference, all on the same rows. */
  function bootstrapDays(y, preds, mask, t, reps, seed, ref) {
    var keys = Object.keys(preds), dayIdx = new Map(), dayOf = new Int32Array(y.length);
    for (var i = 0; i < y.length; i++) { var dk = Math.floor(t[i] / DAY); if (!dayIdx.has(dk)) dayIdx.set(dk, dayIdx.size); dayOf[i] = dayIdx.get(dk); }
    var D = dayIdx.size, dn = new Float64Array(D), dsy = new Float64Array(D), dsyy = new Float64Array(D), dse = {};
    keys.forEach(function (k) { dse[k] = new Float64Array(D); });
    for (i = 0; i < y.length; i++) {
      if (!mask[i]) continue;
      var d = dayOf[i]; dn[d]++; dsy[d] += y[i]; dsyy[d] += y[i] * y[i];
      keys.forEach(function (k) { var e = y[i] - preds[k][i]; dse[k][d] += e * e; });
    }
    var rng = E.mulberry32(seed), r2 = {}, sk = {};
    keys.forEach(function (k) { r2[k] = []; sk[k] = []; });
    for (var r = 0; r < reps; r++) {
      var sn = 0, sy = 0, syy = 0, se = {};
      keys.forEach(function (k) { se[k] = 0; });
      for (var q = 0; q < D; q++) { var p = Math.floor(rng() * D); sn += dn[p]; sy += dsy[p]; syy += dsyy[p]; keys.forEach(function (k) { se[k] += dse[k][p]; }); }
      keys.forEach(function (k) { r2[k].push(1 - se[k] / (syy - sy * sy / sn)); sk[k].push(1 - Math.sqrt(se[k] / se[ref])); });
    }
    var ci = {};
    keys.forEach(function (k) { ci[k] = { r2: [E.quantile(r2[k], 0.025), E.quantile(r2[k], 0.975)], skill: [E.quantile(sk[k], 0.025), E.quantile(sk[k], 0.975)] }; });
    return { days: D, reps: reps, ci: ci };
  }
  function coverageByHour(iv, L, y, p, t, mask) {
    var n = new Float64Array(24), hit = new Float64Array(24), w = new Float64Array(24);
    for (var i = 0; i < y.length; i++) {
      if (mask && !mask[i]) continue;
      if (!isFinite(p[i])) continue;
      var r = E.intervalAt(iv, L, p[i], t[i], 'block'), h = hourOf(t[i]);
      n[h]++; w[h] += r[1] - r[0]; if (y[i] >= r[0] && y[i] <= r[1]) hit[h]++;
    }
    var out = []; for (var k = 0; k < 24; k++) out.push({ hour: k, n: n[k], coverage: n[k] ? hit[k] / n[k] : null, meanWidth: n[k] ? w[k] / n[k] : null });
    return out;
  }
  function round1(v) { return isFinite(v) ? Math.round(v * 10) / 10 : null; }
  function round4(v) { return isFinite(v) ? Math.round(v * 1e4) / 1e4 : null; }
  /* Rounds every finite number in a plain object tree (for compact, stable artifacts). */
  function tidy(x, dec) {
    if (typeof x === 'number') {
      if (!isFinite(x)) return null;
      if (Number.isInteger(x) || Math.abs(x) >= 1e9) return x;   // keep timestamps and counts exact
      return Math.round(x * Math.pow(10, dec)) / Math.pow(10, dec);
    }
    if (Array.isArray(x) || (x && x.buffer instanceof ArrayBuffer)) return Array.prototype.map.call(x, function (v) { return tidy(v, dec); });
    if (x && typeof x === 'object') { var o = {}; Object.keys(x).forEach(function (k) { o[k] = tidy(x[k], dec); }); return o; }
    return x;
  }

  Object.assign(P, {
    sha256: sha256, buildTableH: buildTableH, featureRowAt: featureRowAt, predictRow: predictRow, splitBounds: splitBounds, splitByBounds: splitByBounds, monthStart: monthStart,
    fitForest: fitForest, colsExcept: colsExcept, blockMetrics: blockMetrics, bootstrapDays: bootstrapDays,
    coverageByHour: coverageByHour, round1: round1, round4: round4, tidy: tidy, hourOf: hourOf
  });
})(typeof window !== 'undefined' ? window : this);
