/* Energy Watchdog 2.0 engine, part 2: features, chronological split, models,
   intervals, anomaly thresholds and events. Requires engine-core.js. */
(function (root) {
  'use strict';
  var E = root.EnergyEngine;
  var STEP = E.STEP, DAY = 86400000;
  var quantile = E.quantile, metrics = E.metrics, mulberry32 = E.mulberry32, pick = E.pick;

  var LAGS = ['lag10', 'lag60', 'avg60'];
  var TIMEF = ['hour', 'dow', 'weekend'];
  // Rooms (UCI variable list): 1 kitchen, 2 living room, 3 laundry, 4 office, 5 bathroom,
  // 6 outside the north wall, 7 ironing room, 8 teenager room, 9 parents room.
  var GROUPS = [
    { name: 'Recent use', cols: LAGS },
    { name: 'Time of day / week', cols: TIMEF },
    { name: 'Lights', cols: ['lights'] },
    { name: 'Wet-room humidity (kitchen, laundry, bathroom)', cols: ['RH_1', 'RH_3', 'RH_5'] },
    { name: 'Other indoor sensors', cols: ['T1', 'T2', 'RH_2', 'T3', 'T4', 'RH_4', 'T5', 'T7', 'RH_7', 'T8', 'RH_8', 'T9', 'RH_9'] },
    { name: 'On-site outdoor sensor (north wall)', cols: ['T6', 'RH_6'] },
    { name: 'Airport weather (12 km away)', cols: E.OUTDOOR }
  ];
  var DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  var MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var BLOCKS = 6; // 4-hour blocks for hour-dependent prediction intervals

  /* ---------- descriptive patterns over all readings (no model involved) ---------- */
  function patterns(data) {
    var times = data.times, recs = data.recs, n = times.length;
    var hSum = new Float64Array(24), hCnt = new Float64Array(24), hd = [], i, j;
    for (i = 0; i < 7; i++) hd.push({ s: new Float64Array(24), c: new Float64Array(24) });
    var daily = new Map(), months = new Map(), night = [], ys = new Float64Array(n), total = 0, evening = 0, lightsTotal = 0;
    for (i = 0; i < n; i++) {
      var t = times[i], r = recs.get(t), y = r.y, d = new Date(t);
      var h = d.getUTCHours(), dow = (d.getUTCDay() + 6) % 7;
      ys[i] = y; total += y;
      if (isFinite(r.lights)) lightsTotal += r.lights;
      var mk = d.getUTCFullYear() * 12 + d.getUTCMonth(), mv = months.get(mk) || { s: 0, c: 0 };
      mv.s += y; mv.c++; months.set(mk, mv);
      hSum[h] += y; hCnt[h]++;
      hd[dow].s[h] += y; hd[dow].c[h]++;
      if (h >= 1 && h < 5) night.push(y);
      if (h >= 17 && h < 21) evening += y;
      var key = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
      var dv = daily.get(key) || { s: 0, c: 0 };
      dv.s += y; dv.c++; daily.set(key, dv);
    }
    var hourly = [];
    for (i = 0; i < 24; i++) hourly.push(hCnt[i] ? hSum[i] / hCnt[i] : NaN);
    var heat = hd.map(function (r) { var row = []; for (j = 0; j < 24; j++) row.push(r.c[j] ? r.s[j] / r.c[j] : NaN); return row; });
    var peakHour = 0;
    for (i = 1; i < 24; i++) if (hourly[i] > hourly[peakHour]) peakHour = i;
    var nightMean = E.mean([hourly[1], hourly[2], hourly[3], hourly[4]]);
    var dailyArr = [];
    daily.forEach(function (v, key) { if (v.c >= 140) dailyArr.push({ t: key, kwh: v.s / 1000 }); });
    dailyArr.sort(function (a, b) { return a.t - b.t; });
    var monthArr = [];
    months.forEach(function (v, mk) {
      monthArr.push({ key: mk, label: MN[mk % 12] + ' ' + Math.floor(mk / 12), days: v.c / 144, kwh: v.s / 1000, kwhPer30: v.s / 1000 / (v.c / 144) * 30 });
    });
    monthArr.sort(function (a, b) { return a.key - b.key; });
    var baseWh = E.median(night);
    var spanDays = (times[n - 1] - times[0]) / DAY + 1 / 144;
    return {
      n: n, start: times[0], end: times[n - 1], spanDays: spanDays,
      meanWh: total / n, medianWh: E.median(ys), totalKWh: total / 1000,
      kwhPerDay: total / 1000 / spanDays, lightsKWhPerDay: lightsTotal / 1000 / spanDays, months: monthArr,
      hourly: hourly, heat: heat, days: DAYS, daily: dailyArr,
      peakHour: peakHour, peakMean: hourly[peakHour], nightMean: nightMean, peakToNight: hourly[peakHour] / nightMean,
      baseWh: baseWh, baseWatts: baseWh * 6, alwaysOnShare: Math.min(1, baseWh * n / total), eveningShare: evening / total,
      dupes: data.dupes, badRows: data.badRows, regularShare: data.regularShare, gapSteps: data.gapSteps,
      missingCols: data.missingCols, missingCells: data.missingCells
    };
  }

  /* ---------- feature table: forecast-origin features only ----------
     Target: Appliances at time t. Forecast origin: o = t - 10 min.
     Allowed: readings at or before o (lags, sensors, lights at o) and the
     calendar of t, which is known in advance. Nothing measured at t is used. */
  function buildTable(data) {
    var times = data.times, recs = data.recs, raw = data.cols;
    var names = LAGS.concat(TIMEF, raw);
    var cols = names.map(function () { return []; }), T = [], Y = [];
    var dropped = { history: 0, missing: 0 };
    for (var a = 0; a < times.length; a++) {
      var t = times[a], r = recs.get(t);
      var s = 0, ok = true, p1 = null, p6 = null;
      for (var k = 1; k <= 6; k++) {
        var p = recs.get(t - k * STEP);
        if (!p) { ok = false; break; }
        if (k === 1) p1 = p;
        if (k === 6) p6 = p;
        s += p.y;
      }
      if (!ok) { dropped.history++; continue; }
      var d = new Date(t), dow = (d.getUTCDay() + 6) % 7;
      var vals = [p1.y, p6.y, s / 6, d.getUTCHours() + d.getUTCMinutes() / 60, dow, dow >= 5 ? 1 : 0];
      for (var c = 0; c < raw.length; c++) vals.push(p1[raw[c]]); // sensors at the origin
      var bad = false;
      for (c = 0; c < vals.length; c++) if (!isFinite(vals[c])) { bad = true; break; }
      if (bad) { dropped.missing++; continue; }
      T.push(t); Y.push(r.y);
      for (c = 0; c < vals.length; c++) cols[c].push(vals[c]);
    }
    return {
      names: names, X: cols.map(function (c) { return Float64Array.from(c); }),
      y: Float64Array.from(Y), t: Float64Array.from(T), dropped: dropped
    };
  }

  function monthKey(ms) { var d = new Date(ms); return d.getUTCFullYear() * 12 + d.getUTCMonth(); }

  /* Chronological train / calibration / test split on sorted times.
     Test: last calendar month (fallback: last 20%). Calibration: the 28 days
     before the test (fallback: last 15% of the rest). Train: everything earlier. */
  function splitChrono(t, opt) {
    opt = opt || {};
    var calDays = opt.calDays || 28, n = t.length, i;
    var last = monthKey(t[n - 1]), testStartIdx = n;
    for (i = 0; i < n; i++) if (monthKey(t[i]) === last) { testStartIdx = i; break; }
    var how = 'last calendar month';
    if (n - testStartIdx < 500 || testStartIdx < n * 0.5) { testStartIdx = Math.floor(n * 0.8); how = 'last 20% of readings'; }
    var calFrom = t[testStartIdx] - calDays * DAY, calStartIdx = testStartIdx;
    for (i = 0; i < testStartIdx; i++) if (t[i] >= calFrom) { calStartIdx = i; break; }
    var calHow = 'the ' + calDays + ' days before the test';
    if (testStartIdx - calStartIdx < 300 || calStartIdx < n * 0.4) {
      calStartIdx = Math.floor(testStartIdx * 0.85); calHow = 'last 15% of the pre-test readings';
    }
    var range = function (a, b) { var o = new Int32Array(b - a); for (var k = 0; k < o.length; k++) o[k] = a + k; return o; };
    return { train: range(0, calStartIdx), cal: range(calStartIdx, testStartIdx), test: range(testStartIdx, n), how: how, calHow: calHow };
  }

  function blockOf(ms) { return Math.floor(new Date(ms).getUTCHours() / (24 / BLOCKS)); }

  /* Split-conformal absolute-residual intervals, global and per 4-hour block. */
  function fitIntervals(calY, calP, calT, levels) {
    var res = [], byBlock = [];
    for (var b = 0; b < BLOCKS; b++) byBlock.push([]);
    for (var i = 0; i < calY.length; i++) {
      if (!isFinite(calP[i])) continue;
      var a = Math.abs(calY[i] - calP[i]);
      res.push(a); byBlock[blockOf(calT[i])].push(a);
    }
    var out = { levels: levels, global: {}, block: {}, nCal: res.length, nBlock: byBlock.map(function (x) { return x.length; }) };
    levels.forEach(function (L) {
      out.global[L] = E.conformalQuantile(res, 1 - L);
      out.block[L] = byBlock.map(function (x) { var q = E.conformalQuantile(x, 1 - L); return isFinite(q) ? q : out.global[L]; });
    });
    return out;
  }
  function intervalAt(iv, L, p, ms, mode) {
    var q = mode === 'global' ? iv.global[L] : iv.block[L][blockOf(ms)];
    return [Math.max(0, p - q), p + q];
  }
  function coverage(iv, L, y, p, t, mask, mode) {
    var n = 0, hit = 0, w = 0, nb = new Float64Array(BLOCKS), hb = new Float64Array(BLOCKS);
    for (var i = 0; i < y.length; i++) {
      if (mask && !mask[i]) continue;
      if (!isFinite(p[i])) continue;
      var r = intervalAt(iv, L, p[i], t[i], mode), b = blockOf(t[i]), inside = y[i] >= r[0] && y[i] <= r[1];
      n++; w += r[1] - r[0]; nb[b]++;
      if (inside) { hit++; hb[b]++; }
    }
    var per = [];
    for (var k = 0; k < BLOCKS; k++) per.push(nb[k] ? hb[k] / nb[k] : NaN);
    return { n: n, coverage: n ? hit / n : NaN, meanWidth: n ? w / n : NaN, byBlock: per };
  }

  /* Hour-dependent one-sided thresholds on residual y - expected.
     Each hour pools calibration residuals from hours h-1, h, h+1 (circular). */
  function hourThresholds(resid, times, alphas) {
    var byH = [];
    for (var h = 0; h < 24; h++) byH.push([]);
    for (var i = 0; i < resid.length; i++) if (isFinite(resid[i])) byH[new Date(times[i]).getUTCHours()].push(resid[i]);
    var out = { n: [], global: {} };
    alphas.forEach(function (a) { out[a] = []; out.global[a] = E.conformalQuantile(resid, a); });
    for (h = 0; h < 24; h++) {
      var pool = byH[(h + 23) % 24].concat(byH[h], byH[(h + 1) % 24]);
      out.n.push(pool.length);
      alphas.forEach(function (a) { var q = E.conformalQuantile(pool, a); out[a].push(isFinite(q) ? q : out.global[a]); });
    }
    return out;
  }

  /* Groups consecutive flagged readings (gap of at most maxGap ms) into events. */
  function groupEvents(rows, maxGap) {
    maxGap = maxGap || 2 * STEP;
    var ev = [], cur = null;
    rows.forEach(function (r) {
      if (!r.flag) return;
      if (cur && r.t - cur.end <= maxGap) {
        cur.end = r.t; cur.n++; cur.actual += r.y; cur.expected += r.e; cur.peak = Math.max(cur.peak, r.y - r.e); cur.thr = Math.max(cur.thr, r.thr);
        if (r.lights > 0) cur.lightsOn++;
      } else {
        cur = { start: r.t, end: r.t, n: 1, actual: r.y, expected: r.e, peak: r.y - r.e, thr: r.thr, lightsOn: r.lights > 0 ? 1 : 0 };
        ev.push(cur);
      }
    });
    ev.forEach(function (e) {
      e.deviation = e.actual - e.expected;
      e.devPct = e.expected > 0 ? e.deviation / e.expected : NaN;
      e.durationMin = (e.end - e.start) / 60000 + 10;
    });
    return ev;
  }

  /* Grouped permutation importance, signed: mean and SD of the R² change. */
  function groupImportance(forest, cols, names, y, rng, reps) {
    var n = y.length, base = metrics(y, E.predictForest(forest, cols, n)).r2, out = [];
    GROUPS.forEach(function (g) {
      var gi = [];
      names.forEach(function (nm, j) { if (g.cols.indexOf(nm) >= 0) gi.push(j); });
      if (!gi.length) return;
      var drops = [];
      for (var r = 0; r < reps; r++) {
        var perm = new Int32Array(n), i;
        for (i = 0; i < n; i++) perm[i] = i;
        for (i = n - 1; i > 0; i--) { var j = Math.floor(rng() * (i + 1)), tmp = perm[i]; perm[i] = perm[j]; perm[j] = tmp; }
        var c2 = cols.slice();
        gi.forEach(function (j2) { var src = cols[j2], dst = new Uint8Array(n); for (var k = 0; k < n; k++) dst[k] = src[perm[k]]; c2[j2] = dst; });
        drops.push(base - metrics(y, E.predictForest(forest, c2, n)).r2);
      }
      var m = E.mean(drops), sd = Math.sqrt(drops.reduce(function (s, d) { return s + (d - m) * (d - m); }, 0) / Math.max(1, reps - 1));
      out.push({ group: g.name, drop: m, sd: sd, nCols: gi.length });
    });
    out.sort(function (a, b) { return b.drop - a.drop; });
    return { baseR2: base, groups: out };
  }

  /* Rows where every compared prediction is finite: models are scored on identical observations. */
  function commonMask(preds, n) {
    var m = new Uint8Array(n), keys = Object.keys(preds);
    for (var i = 0; i < n; i++) {
      var ok = 1;
      for (var k = 0; k < keys.length; k++) if (!isFinite(preds[keys[k]][i])) { ok = 0; break; }
      m[i] = ok;
    }
    return m;
  }

  /* Covariate shift: for each input, the share of evaluation rows outside the
     training range and the mean shift in training standard deviations. */
  function shiftReport(tab, trainIdx, evalIdx, skip) {
    var out = [];
    tab.names.forEach(function (nm, j) {
      if (skip.indexOf(nm) >= 0) return;
      var tr = pick(tab.X[j], trainIdx), te = pick(tab.X[j], evalIdx), lo = Infinity, hi = -Infinity, k;
      for (k = 0; k < tr.length; k++) { if (tr[k] < lo) lo = tr[k]; if (tr[k] > hi) hi = tr[k]; }
      var mt = E.mean(tr), sd = Math.sqrt(tr.reduce(function (s, v) { return s + (v - mt) * (v - mt); }, 0) / tr.length);
      var above = 0, below = 0;
      for (k = 0; k < te.length; k++) { if (te[k] > hi) above++; else if (te[k] < lo) below++; }
      out.push({ name: nm, outside: (above + below) / te.length, above: above / te.length, below: below / te.length, trainMin: lo, trainMax: hi, shiftSD: sd > 0 ? (E.mean(te) - mt) / sd : 0 });
    });
    out.sort(function (a, b) { return b.outside - a.outside || Math.abs(b.shiftSD) - Math.abs(a.shiftSD); });
    return out;
  }

  /* ---------- full analysis ---------- */
  async function analyze(texts, opt, progress) {
    opt = opt || {};
    var nTrees = opt.nTrees || 100, runRandom = opt.randomCheck !== false, reps = opt.reps || 4;
    var say = progress || function () { return Promise.resolve(); };
    await say('Reading the file', 0.02);
    var data = E.loadData(texts, { minRows: opt.minRows });
    var pat = patterns(data);
    var tab = buildTable(data);
    var names = tab.names, i;
    var split = splitChrono(tab.t, { calDays: opt.calDays });
    var keep = [], allCols = [];
    names.forEach(function (nm, j) { allCols.push(j); if (LAGS.indexOf(nm) < 0) keep.push(j); });
    var nJobs = runRandom ? 3 : 2, job = 0;

    async function fit(trainIdx, evalSets, cols, seed, label) {
      var lo = 0.05 + 0.75 * job / nJobs, span = 0.75 / nJobs; job++;
      var trY = pick(tab.y, trainIdx), trB = [], nb = [], edges = [];
      cols.forEach(function (j) {
        var tr = pick(tab.X[j], trainIdx), e = E.makeEdges(tr);
        edges.push(e); trB.push(E.binColumn(tr, e)); nb.push(e.length + 1);
      });
      await say(label, lo);
      var forest = await E.trainForest(trB, nb, trY, { nTrees: nTrees, seed: seed }, function (k, T) {
        return (k % 5 === 0 || k === T) ? say(label + ': tree ' + k + ' of ' + T, lo + span * k / T) : null;
      });
      var out = { forest: forest, names: cols.map(function (j) { return names[j]; }) };
      Object.keys(evalSets).forEach(function (key) {
        var idx = evalSets[key], B = cols.map(function (j, c) { return E.binColumn(pick(tab.X[j], idx), edges[c]); });
        out[key] = { B: B, pred: E.predictForest(forest, B, idx.length) };
      });
      return out;
    }

    var sets = { cal: split.cal, test: split.test };
    var full = await fit(split.train, sets, allCols, 7, 'Forest 1 of ' + nJobs + ': with recent use');
    var nolag = await fit(split.train, sets, keep, 11, 'Forest 2 of ' + nJobs + ': without recent use');
    var rnd = null;
    if (runRandom) {
      var rr = mulberry32(5), order = [];
      for (i = 0; i < tab.y.length; i++) order.push(i);
      for (i = order.length - 1; i > 0; i--) { var j2 = Math.floor(rr() * (i + 1)), tm = order[i]; order[i] = order[j2]; order[j2] = tm; }
      var cutR = Math.floor(order.length * 0.75);
      var rTrain = Int32Array.from(order.slice(0, cutR)).sort(), rTest = Int32Array.from(order.slice(cutR)).sort();
      rnd = await fit(rTrain, { test: rTest }, keep, 13, 'Forest 3 of 3: random-split check (no recent use)');
      rnd.teY = pick(tab.y, rTest); rnd.trN = rTrain.length;
    }

    await say('Scoring every model on the same test readings', 0.82);
    var trY = pick(tab.y, split.train), trT = pick(tab.t, split.train);
    var caY = pick(tab.y, split.cal), caT = pick(tab.t, split.cal);
    var teY = pick(tab.y, split.test), teT = pick(tab.t, split.test), nTest = teY.length;
    // baselines, all computable at the forecast origin
    var lagCol = tab.X[names.indexOf('lag10')];
    var clim = new Float64Array(168), climN = new Float64Array(168);
    var how = function (ms) { var d = new Date(ms); return ((d.getUTCDay() + 6) % 7) * 24 + d.getUTCHours(); };
    for (i = 0; i < trY.length; i++) { var hk = how(trT[i]); clim[hk] += trY[i]; climN[hk]++; }
    for (i = 0; i < 168; i++) clim[i] = climN[i] ? clim[i] / climN[i] : NaN;
    function baselines(idx, T) {
      var n = idx.length, base = pick(lagCol, idx), yday = new Float64Array(n), cl = new Float64Array(n);
      for (var k = 0; k < n; k++) { var pr = data.recs.get(T[k] - DAY); yday[k] = pr ? pr.y : NaN; cl[k] = clim[how(T[k])]; }
      return { baseline: base, yesterday: yday, clim: cl };
    }
    var bT = baselines(split.test, teT);
    var preds = { baseline: bT.baseline, yesterday: bT.yesterday, clim: bT.clim, full: full.test.pred, nolag: nolag.test.pred };
    var mask = commonMask(preds, nTest), nCommon = 0;
    for (i = 0; i < nTest; i++) nCommon += mask[i];
    var spikeCut = quantile(trY, 0.9);
    var spike = new Uint8Array(nTest), quiet = new Uint8Array(nTest);
    for (i = 0; i < nTest; i++) if (mask[i]) { if (teY[i] > spikeCut) spike[i] = 1; else quiet[i] = 1; }
    var models = {};
    Object.keys(preds).forEach(function (k) {
      models[k] = { all: metrics(teY, preds[k], mask), spike: metrics(teY, preds[k], spike), quiet: metrics(teY, preds[k], quiet) };
    });
    models.skillFull = 1 - models.full.all.rmse / models.baseline.all.rmse;
    models.skillNoLag = 1 - models.nolag.all.rmse / models.baseline.all.rmse;
    models.skillFullVsYesterday = 1 - models.full.all.rmse / models.yesterday.all.rmse;

    // R² week by week (same mask) and day-block bootstrap
    var weeks = [], t0 = teT[0];
    for (var w = 0; ; w++) {
      var m = new Uint8Array(nTest), cnt = 0, any = 0;
      for (i = 0; i < nTest; i++) if (Math.floor((teT[i] - t0) / (7 * DAY)) === w) { any++; if (mask[i]) { m[i] = 1; cnt++; } }
      if (!any) break;
      if (cnt < 288) continue;
      var wk = { start: t0 + w * 7 * DAY, n: cnt };
      Object.keys(preds).forEach(function (k) { wk[k] = metrics(teY, preds[k], m).r2; });
      weeks.push(wk);
    }
    var dayKeys = new Map(), dayOf = new Int32Array(nTest);
    for (i = 0; i < nTest; i++) { var dk = Math.floor(teT[i] / DAY); if (!dayKeys.has(dk)) dayKeys.set(dk, dayKeys.size); dayOf[i] = dayKeys.get(dk); }
    var D = dayKeys.size, mk = Object.keys(preds);
    var dn = new Float64Array(D), dsy = new Float64Array(D), dsyy = new Float64Array(D), dse = {};
    mk.forEach(function (k) { dse[k] = new Float64Array(D); });
    for (i = 0; i < nTest; i++) {
      if (!mask[i]) continue;
      var dd = dayOf[i]; dn[dd]++; dsy[dd] += teY[i]; dsyy[dd] += teY[i] * teY[i];
      mk.forEach(function (k) { var e = teY[i] - preds[k][i]; dse[k][dd] += e * e; });
    }
    var br = mulberry32(21), boot = { skillFull: [], skillNoLag: [] };
    mk.forEach(function (k) { boot[k] = []; });
    for (var rep = 0; rep < 500; rep++) {
      var sn = 0, sy = 0, syy = 0, se = {};
      mk.forEach(function (k) { se[k] = 0; });
      for (var q2 = 0; q2 < D; q2++) {
        var p2 = Math.floor(br() * D);
        sn += dn[p2]; sy += dsy[p2]; syy += dsyy[p2];
        mk.forEach(function (k) { se[k] += dse[k][p2]; });
      }
      mk.forEach(function (k) { boot[k].push(1 - se[k] / (syy - sy * sy / sn)); });
      boot.skillFull.push(1 - Math.sqrt(se.full / se.baseline));
      boot.skillNoLag.push(1 - Math.sqrt(se.nolag / se.baseline));
    }
    var ci = {};
    Object.keys(boot).forEach(function (k) { ci[k] = [quantile(boot[k], 0.025), quantile(boot[k], 0.975)]; });

    var shift = { test: shiftReport(tab, split.train, split.test, LAGS.concat(TIMEF)), cal: shiftReport(tab, split.train, split.cal, LAGS.concat(TIMEF)) };

    await say('Calibrating prediction intervals', 0.86);
    var LEVELS = [0.8, 0.95];
    var iv = fitIntervals(caY, full.cal.pred, caT, LEVELS);
    var cov = {};
    LEVELS.forEach(function (L) {
      cov[L] = { block: coverage(iv, L, teY, full.test.pred, teT, mask, 'block'), global: coverage(iv, L, teY, full.test.pred, teT, mask, 'global') };
    });

    await say('Measuring what each input group is worth (signed)', 0.89);
    var rng = mulberry32(99);
    var importance = {
      full: groupImportance(full.forest, full.test.B, full.names, teY, rng, reps),
      nolag: groupImportance(nolag.forest, nolag.test.B, nolag.names, teY, rng, reps)
    };
    var randomCheck = null;
    if (rnd) {
      importance.random = groupImportance(rnd.forest, rnd.test.B, rnd.names, rnd.teY, rng, reps);
      randomCheck = { all: metrics(rnd.teY, rnd.test.pred), trainN: rnd.trN, testN: rnd.teY.length };
    }

    await say('Setting hour-dependent anomaly thresholds on the calibration weeks', 0.96);
    // expected = lag-free forest: typical use for this hour and these (origin) conditions
    var caRes = new Float64Array(caY.length);
    for (i = 0; i < caY.length; i++) caRes[i] = caY[i] - nolag.cal.pred[i];
    var thr = hourThresholds(caRes, caT, [0.05, 0.01]);
    var top5Cut = quantile(trY, 0.95); // simple rule, fitted on training months only
    var hm = { hour95: new Float64Array(24), hour99: new Float64Array(24), global95: new Float64Array(24), top5: new Float64Array(24), n: new Float64Array(24) };
    var rows = [], f95 = 0, f99 = 0, g95 = 0, t5 = 0, both = 0, ex95 = 0;
    for (i = 0; i < nTest; i++) {
      var tt = teT[i], h = new Date(tt).getUTCHours(), ex = teY[i] - nolag.test.pred[i];
      var a95 = ex > thr[0.05][h], a99 = ex > thr[0.01][h], ag = ex > thr.global[0.05], at5 = teY[i] > top5Cut;
      hm.n[h]++;
      if (a95) { f95++; hm.hour95[h]++; ex95 += ex; }
      if (a99) { f99++; hm.hour99[h]++; }
      if (ag) { g95++; hm.global95[h]++; }
      if (at5) { t5++; hm.top5[h]++; }
      if (a95 && at5) both++;
      var rec = data.recs.get(tt);
      rows.push({ t: tt, y: teY[i], e: nolag.test.pred[i], thr: thr[0.05][h], flag: a95, lights: rec ? rec.lights : NaN });
    }
    var events = groupEvents(rows);
    // context for investigation hints: humidity change over the event vs 1 h before it
    events.forEach(function (ev) {
      var before = data.recs.get(ev.start - 6 * STEP), at = data.recs.get(ev.end);
      ev.ctx = {};
      ['RH_1', 'RH_3', 'RH_5', 'T1'].forEach(function (c) { ev.ctx[c] = before && at && isFinite(before[c]) && isFinite(at[c]) ? at[c] - before[c] : NaN; });
      ev.id = 'ev' + ev.start;
    });

    await say('Preparing replay data', 0.98);
    // replay: every reading, with out-of-sample forecasts for calibration and test rows
    var S = { t: [], y: [], lights: [], seg: [], p: [], e: [] };
    var segOf = new Map(), pOf = new Map(), eOf = new Map();
    for (i = 0; i < split.cal.length; i++) { segOf.set(caT[i], 1); pOf.set(caT[i], full.cal.pred[i]); eOf.set(caT[i], nolag.cal.pred[i]); }
    for (i = 0; i < nTest; i++) { segOf.set(teT[i], 2); pOf.set(teT[i], full.test.pred[i]); eOf.set(teT[i], nolag.test.pred[i]); }
    var trSet = new Set(Array.from(trT));
    var r1 = function (v) { return isFinite(v) ? Math.round(v * 10) / 10 : null; };
    data.times.forEach(function (t) {
      var rec = data.recs.get(t);
      S.t.push(t); S.y.push(rec.y); S.lights.push(isFinite(rec.lights) ? rec.lights : null);
      S.seg.push(segOf.has(t) ? segOf.get(t) : trSet.has(t) ? 0 : -1);
      S.p.push(pOf.has(t) ? r1(pOf.get(t)) : null); S.e.push(eOf.has(t) ? r1(eOf.get(t)) : null);
    });

    await say('Done', 1);
    return {
      version: 2,
      patterns: pat,
      setup: {
        nTrees: nTrees, features: names, featuresNoLag: nolag.names, split: split.how, calHow: split.calHow,
        trainN: trY.length, calN: caY.length, testN: nTest, commonN: nCommon,
        trainStart: trT[0], trainEnd: trT[trT.length - 1], calStart: caT[0], calEnd: caT[caT.length - 1],
        testStart: teT[0], testEnd: teT[nTest - 1], dropped: tab.dropped, spikeCut: spikeCut, horizonMin: 10
      },
      models: models, weeks: weeks, ci: ci, importance: importance, randomCheck: randomCheck, shift: shift,
      intervals: { levels: LEVELS, global: iv.global, block: iv.block, nCal: iv.nCal, nBlock: iv.nBlock, coverage: cov, blocks: BLOCKS },
      anomalies: {
        thr: thr, top5Cut: top5Cut, testN: nTest, flags95: f95, flags99: f99, global95: g95, top5Flags: t5, overlap95: both,
        rate95: f95 / nTest, rate99: f99 / nTest, rateGlobal95: g95 / nTest,
        excessKWhPer30: ex95 / 1000 / (nTest / 144) * 30,
        byHour: { hour95: Array.from(hm.hour95), hour99: Array.from(hm.hour99), global95: Array.from(hm.global95), top5: Array.from(hm.top5), n: Array.from(hm.n) },
        events: events
      },
      series: S
    };
  }

  Object.assign(E, {
    LAGS: LAGS, TIMEF: TIMEF, GROUPS: GROUPS, BLOCKS: BLOCKS,
    patterns: patterns, buildTable: buildTable, splitChrono: splitChrono, fitIntervals: fitIntervals,
    intervalAt: intervalAt, coverage: coverage, hourThresholds: hourThresholds, groupEvents: groupEvents,
    groupImportance: groupImportance, commonMask: commonMask, analyze: analyze, blockOf: blockOf, shiftReport: shiftReport
  });
})(typeof window !== 'undefined' ? window : this);
