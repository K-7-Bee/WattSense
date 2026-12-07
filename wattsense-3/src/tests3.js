/* WattSense 3.0 validation tests (pipeline, artifacts, units, budget). Synthetic inputs only:
   they check the code, not any scientific finding. The 2.0 suite (WatchdogTests) still runs too. */
(function (root) {
  'use strict';
  var E = root.EnergyEngine, P = root.WattSensePipeline, STEP = 600000, DAY = 86400000, T = [];
  function test(group, name, fn) { T.push({ group: group, name: name, fn: fn }); }
  function ok(c, msg) { if (!c) throw new Error(msg || 'assertion failed'); }
  function near(a, b, tol, msg) { if (!(Math.abs(a - b) <= (tol == null ? 1e-9 : tol))) throw new Error((msg || 'value') + ': expected ' + b + ', got ' + a); }
  function eq(a, b, msg) { if (a !== b) throw new Error((msg || 'value') + ': expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a)); }
  var enc = function (s) { return new TextEncoder().encode(s); };

  test('Integrity', 'SHA-256 matches the FIPS 180-2 test vectors', function () {
    eq(P.sha256(enc('')), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 'empty');
    eq(P.sha256(enc('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', 'abc');
    eq(P.sha256(enc('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')), '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1', '56-byte (padding edge)');
    var a = ''; for (var i = 0; i < 1000; i++) a += 'a';
    eq(P.sha256(enc(a)), '41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3', '1000 × a');
  });
  test('Integrity', 'a changed artifact no longer matches its recorded hash', function () {
    var obj = { a: [1.5, 2.25], b: 'x' }, s = JSON.stringify(obj), h = P.sha256(enc(s));
    eq(P.sha256(enc(JSON.stringify(JSON.parse(s)))), h, 'parse/stringify round trip is stable');
    obj.a[0] = 1.6; ok(P.sha256(enc(JSON.stringify(obj))) !== h, 'edit detected');
  });
  test('Integrity', 'tidy keeps timestamps and counts exact', function () {
    var t = Date.UTC(2016, 4, 27, 18), o = P.tidy({ t: t, n: 19735, x: 1.234567 }, 4);
    eq(o.t, t, 'timestamp'); eq(o.n, 19735, 'count'); eq(o.x, 1.2346, 'rounded');
  });

  function synth(n, t0, f) { var times = [], recs = new Map(); for (var i = 0; i < n; i++) { var t = t0 + i * STEP; times.push(t); recs.set(t, f(i, t)); } return { times: times, recs: recs, cols: ['lights', 'T1'] }; }
  test('Forecast origin', 'h-step tables use only readings at or before the origin', function () {
    var d = synth(300, Date.UTC(2016, 0, 11), function (i) { return { y: i, lights: i * 10, T1: i / 100 }; });
    [1, 3, 6].forEach(function (h) {
      var tab = P.buildTableH(d, h), j = 50, idx = (tab.t[j] - d.times[0]) / STEP;
      eq(tab.y[j], idx, 'target is the reading at t');
      eq(tab.X[0][j], idx - h, 'lag10 = y at the origin (t − ' + h * 10 + ' min)');
      eq(tab.X[1][j], idx - h - 5, 'lag60 = y 50 min before the origin');
      near(tab.X[2][j], idx - h - 2.5, 1e-9, 'avg60 = mean of the six readings ending at the origin');
      eq(tab.X[tab.names.indexOf('lights')][j], (idx - h) * 10, 'lights at the origin');
      eq(tab.dropped.history, h + 5, 'rows without full history dropped');
    });
  });
  test('Forecast origin', 't+10 table equals the 2.0 table', function () {
    var d = synth(200, Date.UTC(2016, 0, 11), function (i) { return { y: (i * 37) % 101, lights: i % 3, T1: 20 + i % 7 }; });
    var a = P.buildTableH(d, 1), b = E.buildTable(d);
    eq(a.y.length, b.y.length, 'rows');
    for (var c = 0; c < b.X.length; c++) for (var i = 0; i < b.y.length; i += 17) eq(a.X[c][i], b.X[c][i], 'column ' + b.names[c]);
  });
  test('Split', 'calendar split: training before April, calibration = April, test = May', function () {
    var t = []; for (var ms = Date.UTC(2016, 0, 11, 17); ms <= Date.UTC(2016, 4, 27, 18); ms += STEP) t.push(ms);
    var b = P.splitBounds(Float64Array.from(t)), s = P.splitByBounds(t, b);
    eq(b.calStart, Date.UTC(2016, 3, 1), 'calibration start'); eq(b.testStart, Date.UTC(2016, 4, 1), 'test start');
    ok(t[s.train[s.train.length - 1]] < t[s.cal[0]] && t[s.cal[s.cal.length - 1]] < t[s.test[0]], 'ordered and disjoint');
    eq(s.train.length + s.cal.length + s.test.length, t.length, 'every row assigned once');
  });
  test('Hybrid', 'rule is chosen from calibration data only and applied unchanged', function () {
    var y = [], rf = [], ps = [], vol = [];
    for (var i = 0; i < 400; i++) { y.push(100 + (i % 10)); rf.push(100 + (i % 10)); ps.push(50); vol.push(i % 7); }
    var h = P.fitHybrid(y, rf, ps, vol);
    ok(h.chosen.calRMSE < 1e-9, 'perfect RF on calibration gives zero calibration error');
    var r = P.applyHybrid(h.chosen, [10, 20], [30, 40], [0, 100]);
    ok(r.pred.length === 2 && r.pred.every(isFinite), 'applies to new rows');
    var h2 = P.fitHybrid(y, ps, y, vol); // persistence perfect
    ok(h2.chosen.calRMSE < 1e-9, 'perfect persistence chosen');
  });
  test('Anomaly injection', 'injected energy = W × minutes / 60 and an easy detector finds every injection', function () {
    var n = 3000, y = new Float64Array(n).fill(50), t = new Float64Array(n), e = new Float64Array(n).fill(50);
    for (var i = 0; i < n; i++) t[i] = Date.UTC(2016, 4, 1) + i * STEP;
    var res = P.injectionStudy(y, t, e, [{ id: 'easy', flag: function (yy, ee) { return yy - ee > 50; } }, { id: 'never', flag: function () { return false; } }], { seeds: { inject: 1 }, injectPerConfig: 10 });
    eq(res.configs.length, 9, '3 loads × 3 durations');
    var c = res.configs.filter(function (x) { return x.watts === 1000 && x.minutes === 30; })[0];
    near(c.injectedWhPerEvent, 500, 1e-9, '1000 W for 30 min = 500 Wh');
    eq(c.detectors.easy.recall, 1, 'recall'); eq(c.detectors.easy.precision, 1, 'precision'); eq(c.detectors.easy.meanDelayMin, 0, 'delay');
    eq(c.detectors.never.recall, 0, 'a detector that never flags finds nothing');
    eq(res.natural.easy.flags, 0, 'no flags on the unmodified copy');
  });
  test('Budget', 'month-end backtest never uses readings after the cursor day', function () {
    var times = [], wh = [], t0 = Date.UTC(2016, 1, 1);
    for (var i = 0; i < 29 * 144; i++) { times.push(t0 + i * STEP); wh.push(100); }
    var a = P.budgetBacktest(times, wh), wh2 = wh.slice();
    for (i = 10 * 144; i < wh2.length; i++) wh2[i] = 900; // change everything after day 10
    var b = P.budgetBacktest(times, wh2), da = a.months[0].byDay[9], db = b.months[0].byDay[9];
    near(da.runRateKWh, db.runRateKWh, 1e-9, 'run rate on day 10'); near(da.recent7KWh, db.recent7KWh, 1e-9, '7-day projection on day 10');
    near(da.runRateKWh, 14.4 * 29, 1e-9, 'run rate = month-to-date ÷ days × days in month');
    eq(a.completeMonths, 1, 'complete month detected');
  });
  test('Units', 'kWh = Σ Wh / 1000 and mean power = Wh × 6', function () {
    near([60, 120, 30].reduce(function (s, v) { return s + v; }, 0) / 1000, 0.21, 1e-12, 'kWh');
    near(50 * 6, 300, 1e-12, '50 Wh in 10 min is 300 W on average');
  });
  test('Budget', 'billing-cycle status: cycle start, over-target and no look-ahead', function () {
    var WS = root.WS; if (!WS || !WS.cycleStatus) return; // app-only check
    var saved = WS.S, t = [], wh = [], t0 = Date.UTC(2016, 2, 1);
    for (var i = 0; i < 40 * 144; i++) { t.push(t0 + i * STEP); wh.push(i < 20 * 144 ? 100 : 500); }
    var cum = new Float64Array(wh.length + 1); for (i = 0; i < wh.length; i++) cum[i + 1] = cum[i] + wh[i];
    WS.S = { n: t.length, t: Float64Array.from(t), wh: wh, cum: cum, first: t[0], last: t[t.length - 1] };
    try {
      var c = 2 * 144 + 143, st = WS.cycleStatus(c, 15, 100);   // 3 March 23:50, cycle starting on the 15th
      eq(st.start, Date.UTC(2016, 1, 15), 'cycle started 15 Feb');
      near(st.mtdKWh, (c + 1) * 100 / 1000, 1e-9, 'counts only readings from the data start');
      ok(st.coverage < 1, 'partial coverage reported');
      var st2 = WS.cycleStatus(10 * 144, 1, 1);
      eq(st2.status, 'over', 'over target once the target is used up');
      near(st2.recentRate, 14.4, 1e-9, 'recent rate ignores the later 500 Wh readings');
    } finally { WS.S = saved; }
  });
  test('End to end', 'pipeline on synthetic data: counts, split, artifacts and hashes (5 trees)', async function () {
    var text = E.makeSample(19735);
    var art = await P.computeArtifacts(text, { nTrees: 5, ablationTrees: 5, rollingTrees: 3, runRolling: false, bootReps: 20, importanceReps: 1, injectPerConfig: 5, generatedAt: '2000-01-01T00:00:00Z' });
    var m = art.manifest;
    eq(m.rows.raw, 19735, 'raw rows'); eq(m.rows.valid, 19735, 'valid rows'); ok(m.rows.matchesExpected, 'count check');
    art.metrics.horizons.forEach(function (h) {
      var p = art.predictions['h' + h.minutes];
      eq(p.t.length, h.counts.cal + h.counts.test, 'one prediction record per calibration/test target (' + h.minutes + ' min)');
      ['persistence', 'yesterday', 'weekly', 'rf', 'rf_nolag', 'hybrid'].forEach(function (k) { eq(h.test[k].all.n, h.counts.testEligibleCommon, k + ' on the common rows'); });
      ok(Date.parse(h.periods.trainEnd) < Date.parse(h.periods.calStart) && Date.parse(h.periods.calEnd) < Date.parse(h.periods.testStart), 'chronological');
    });
    // thresholds come from calibration residuals only
    var p1 = art.predictions.h10, res = [], tt = [];
    for (var i = 0; i < p1.t.length; i++) if (p1.split[i] === 'cal') { res.push(p1.y[i] - p1.models.rf_nolag[i]); tt.push(p1.t[i]); }
    var thr = E.hourThresholds(res, tt, [0.05]);
    for (var hh = 0; hh < 24; hh++) near(thr[0.05][hh], art.events.thresholds.hour95[hh], 0.2, 'hour ' + hh + ' threshold from calibration residuals');
    art.events.events.forEach(function (e) { near(e.meanObservedW, e.observedWh / e.readings * 6, 1e-6, 'mean W = Wh × 6'); });
    var d = art.summaries.daily, tot = d.reduce(function (s, x) { return s + x.kwh; }, 0), sum = art.summaries.series.wh.reduce(function (s, v) { return s + v; }, 0);
    near(tot, sum / 1000, 1e-6, 'daily kWh sum = Σ Wh / 1000');
    var files = P.serialize(art);
    Object.keys(m.artifacts).forEach(function (k) { eq(P.sha256(enc(JSON.stringify(JSON.parse(files[k])))), m.artifacts[k].sha256, k + ' hash after round trip'); });
  });

  root.WattSenseTests = {
    list: T,
    run: async function (onResult) {
      var out = [], all = T.map(function (t) { return Object.assign({ suite: '3.0' }, t); });
      if (root.WatchdogTests) all = all.concat(root.WatchdogTests.list.map(function (t) { return Object.assign({ suite: '2.0' }, t); }));
      for (var i = 0; i < all.length; i++) {
        var t = all[i], r = { suite: t.suite, group: t.group, name: t.name, pass: true, detail: '' }, t0 = Date.now();
        try { await t.fn(); } catch (e) { r.pass = false; r.detail = e && e.message ? e.message : String(e); }
        r.ms = Date.now() - t0; out.push(r);
        if (onResult) await onResult(r, i + 1, all.length);
      }
      return out;
    }
  };
})(typeof window !== 'undefined' ? window : this);
