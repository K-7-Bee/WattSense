/* Energy Watchdog 2.0 validation suite. Runs in the page (Research Lab, "Run tests")
   and headless (tests/run-tests.ps1). Synthetic inputs only: these tests check the
   code, they are not scientific findings. */
(function (root) {
  'use strict';
  var E = root.EnergyEngine, STEP = 600000, DAY = 86400000;
  var T = [];
  function test(group, name, fn) { T.push({ group: group, name: name, fn: fn }); }
  function ok(c, msg) { if (!c) throw new Error(msg || 'assertion failed'); }
  function near(a, b, tol, msg) { if (!(Math.abs(a - b) <= (tol == null ? 1e-9 : tol))) throw new Error((msg || 'value') + ': expected ' + b + ', got ' + a); }
  function eq(a, b, msg) { if (a !== b) throw new Error((msg || 'value') + ': expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a)); }
  function throws(fn, msg) { var t = false; try { fn(); } catch (e) { t = true; } if (!t) throw new Error(msg || 'expected an error'); }

  var HEAD = ['date', 'Appliances', 'lights', 'T1', 'RH_1'];
  function csv(rows, delim, fmt) {
    delim = delim || ',';
    return [HEAD.join(delim)].concat(rows.map(function (r) {
      var d = new Date(r[0]), p2 = function (x) { return String(x).padStart(2, '0'); };
      var ds = fmt === 'dmy' ? p2(d.getUTCDate()) + '/' + p2(d.getUTCMonth() + 1) + '/' + d.getUTCFullYear() + ' ' + p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes())
        : fmt === 'mdy' ? p2(d.getUTCMonth() + 1) + '/' + p2(d.getUTCDate()) + '/' + d.getUTCFullYear() + ' ' + p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes())
          : d.toISOString().slice(0, 19).replace('T', ' ');
      return [ds].concat(r.slice(1).map(function (v) { return delim === ';' && typeof v === 'number' ? String(v).replace('.', ',') : v; })).join(delim);
    })).join('\n');
  }
  function series(n, t0, f) { var o = []; for (var i = 0; i < n; i++) o.push(f(t0 + i * STEP, i)); return o; }
  var T0 = Date.UTC(2016, 0, 11, 0, 0);

  /* ---------- data loading ---------- */
  test('Data loading', 'comma CSV with BOM, quoted headers and ISO dates', function () {
    var rows = series(50, T0, function (t, i) { return [t, 10 * i, 0, 20.5, 40.25]; });
    var txt = '﻿' + csv(rows).replace(/^[^\n]+/, '"date","Appliances","lights","T1","RH_1"');
    var d = E.loadData([txt], { minRows: 1 });
    eq(d.times.length, 50, 'rows'); eq(d.recs.get(T0 + STEP).y, 10, 'y'); near(d.recs.get(T0).RH_1, 40.25, 1e-12, 'RH_1');
    ok(d.cols.indexOf('T1') >= 0 && d.cols.indexOf('RH_1') >= 0, 'columns detected');
  });
  test('Data loading', 'semicolon CSV with decimal commas and day-first dates', function () {
    var rows = series(30, Date.UTC(2016, 1, 13, 0, 0), function (t, i) { return [t, 60, 10, 19.75, 41.5]; });
    var d = E.loadData([csv(rows, ';', 'dmy')], { minRows: 1 });
    eq(d.times[0], Date.UTC(2016, 1, 13, 0, 0), 'first time (13 Feb, day-first)'); near(d.recs.get(d.times[0]).T1, 19.75, 1e-12, 'decimal comma');
  });
  test('Data loading', 'month-first dates are detected when the day is above 12', function () {
    var rows = series(10, Date.UTC(2016, 2, 20, 0, 0), function (t) { return [t, 50, 0, 20, 40]; });
    var d = E.loadData([csv(rows, ',', 'mdy')], { minRows: 1 });
    eq(d.times[0], Date.UTC(2016, 2, 20, 0, 0), 'first time (20 Mar)');
  });
  test('Data loading', 'duplicates keep the first reading; unreadable and negative rows are counted', function () {
    var rows = series(10, T0, function (t, i) { return [t, 10 + i, 0, 20, 40]; });
    var txt = csv(rows) + '\n' + csv([[T0, 999, 0, 20, 40]]).split('\n')[1] + '\nnot-a-date,50,0,20,40\n2016-01-11 05:00:00,,0,20,40\n2016-01-11 06:00:00,-5,0,20,40';
    var d = E.loadData([txt], { minRows: 1 });
    eq(d.dupes, 1, 'duplicates'); eq(d.badRows, 3, 'unreadable rows'); eq(d.recs.get(T0).y, 10, 'first reading kept');
  });
  test('Data loading', 'a file without date/Appliances columns is rejected', function () {
    throws(function () { E.loadData(['time,power\n2016-01-01 00:00,5'], { minRows: 1 }); });
  });
  test('Data loading', 'too few readings is rejected with the default minimum', function () {
    throws(function () { E.loadData([csv(series(20, T0, function (t) { return [t, 1, 0, 1, 1]; }))]); });
  });

  /* ---------- missing values and gaps ---------- */
  test('Missing values', 'empty cells become NaN, are counted, and drop only rows that use them', function () {
    var rows = series(40, T0, function (t, i) { return [t, 10 * i, 0, i === 20 ? '' : 20, 40]; });
    var d = E.loadData([csv(rows)], { minRows: 1 });
    eq(d.missingCells.T1, 1, 'missing T1 cells');
    var tab = E.buildTable(d);
    // row 20 is the origin for target row 21 only: exactly one row dropped for a missing value
    eq(tab.dropped.missing, 1, 'rows dropped for missing value');
    ok(Array.from(tab.t).indexOf(T0 + 21 * STEP) < 0, 'target at row 21 dropped (its origin has the gap)');
    ok(Array.from(tab.t).indexOf(T0 + 20 * STEP) >= 0, 'target at row 20 kept (measured at t is not a feature)');
  });
  test('Missing values', 'a missing timestamp drops the six targets whose history needs it', function () {
    var rows = series(60, T0, function (t, i) { return [t, 10, 0, 20, 40]; }).filter(function (r, i) { return i !== 30; });
    var d = E.loadData([csv(rows)], { minRows: 1 });
    eq(d.gapSteps, 1, 'gap steps');
    var tab = E.buildTable(d);
    eq(tab.dropped.history, 6 + 6, 'first 6 rows + 6 after the gap');
  });

  /* ---------- forecast origin ---------- */
  test('Forecast origin', 'features use only readings at or before t − 10 min', function () {
    var base = series(80, T0, function (t, i) { return [t, 10 * (i % 7), i % 3 ? 0 : 10, 20 + i / 10, 40 + i / 20]; });
    var tab1 = E.buildTable(E.loadData([csv(base)], { minRows: 1 }));
    var changed = base.map(function (r, i) { return i === 50 ? [r[0], 9999, 70, 99, 99] : r; });
    var tab2 = E.buildTable(E.loadData([csv(changed)], { minRows: 1 }));
    var i50 = Array.from(tab1.t).indexOf(T0 + 50 * STEP);
    tab1.X.forEach(function (col, j) { eq(tab2.X[j][i50], col[i50], 'feature ' + tab1.names[j] + ' at the changed target'); });
    eq(tab2.y[i50], 9999, 'target itself changed');
    var i51 = i50 + 1;
    eq(tab2.X[tab2.names.indexOf('lag10')][i51], 9999, 'next row sees it as the last reading');
    eq(tab2.X[tab2.names.indexOf('T1')][i51], 99, 'next row sees the sensor at its origin');
  });
  test('Forecast origin', 'lag features are y(t−10), y(t−60) and the mean of the six previous readings', function () {
    var rows = series(30, T0, function (t, i) { return [t, i * 10, 0, 20, 40]; });
    var tab = E.buildTable(E.loadData([csv(rows)], { minRows: 1 }));
    var k = Array.from(tab.t).indexOf(T0 + 20 * STEP);
    eq(tab.X[tab.names.indexOf('lag10')][k], 190); eq(tab.X[tab.names.indexOf('lag60')][k], 140);
    near(tab.X[tab.names.indexOf('avg60')][k], (190 + 180 + 170 + 160 + 150 + 140) / 6);
  });

  /* ---------- chronological split ---------- */
  test('Chronological split', 'train < calibration < test, no overlap, everything used', function () {
    var t = []; for (var i = 0; i < 120 * 144; i++) t.push(T0 + i * STEP);
    var s = E.splitChrono(Float64Array.from(t));
    ok(t[s.train[s.train.length - 1]] < t[s.cal[0]], 'train before calibration');
    ok(t[s.cal[s.cal.length - 1]] < t[s.test[0]], 'calibration before test');
    eq(s.train.length + s.cal.length + s.test.length, t.length, 'all rows assigned once');
    eq(s.how, 'last calendar month');
    eq(new Date(t[s.test[0]]).getUTCDate(), 1, 'test starts on the 1st');
    near((t[s.test[0]] - t[s.cal[0]]) / DAY, 28, 1e-9, 'calibration days');
  });
  test('Chronological split', 'short data falls back to proportional chronological blocks', function () {
    var t = []; for (var i = 0; i < 3000; i++) t.push(T0 + i * STEP);
    var s = E.splitChrono(Float64Array.from(t));
    eq(s.how, 'last 20% of readings'); eq(s.test.length, 600);
    ok(s.train[s.train.length - 1] + 1 === s.cal[0] && s.cal[s.cal.length - 1] + 1 === s.test[0], 'contiguous, ordered');
  });

  /* ---------- model calculations ---------- */
  test('Model calculations', 'MAE, RMSE and R² on a hand-checked example', function () {
    var m = E.metrics([1, 2, 3, 4], [1, 2, 3, 5]);
    near(m.mae, 0.25); near(m.rmse, 0.5); near(m.r2, 0.8); near(m.bias, 0.25); eq(m.n, 4);
    var mm = E.metrics([1, 2, 3, 4], [1, 2, 3, 5], [1, 1, 1, 0]);
    near(mm.mae, 0); eq(mm.n, 3);
  });
  test('Model calculations', 'quantile interpolates; conformal quantile uses ceil((n+1)(1−α))', function () {
    near(E.quantile([1, 2, 3, 4], 0.5), 2.5);
    var s = []; for (var i = 1; i <= 19; i++) s.push(i);
    eq(E.conformalQuantile(s, 0.1), 18); eq(E.conformalQuantile([1, 2, 3], 0.05), Infinity);
  });
  test('Model calculations', 'models are compared on identical rows', function () {
    var m = E.commonMask({ a: [1, NaN, 3, 4], b: [1, 2, 3, NaN] }, 4);
    eq(Array.from(m).join(''), '1010');
  });
  test('Model calculations', 'conformal intervals reach nominal coverage on exchangeable data', function () {
    var r = E.mulberry32(3), g = function () { return Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r()); };
    var mk = function (n) { var y = [], p = [], t = []; for (var i = 0; i < n; i++) { var hh = i % 24; p.push(100); y.push(100 + g() * (hh < 12 ? 5 : 30)); t.push(T0 + hh * 3600000); } return { y: y, p: p, t: t }; };
    var cal = mk(4800), te = mk(20000), iv = E.fitIntervals(cal.y, cal.p, cal.t, [0.8, 0.95]);
    var cb = E.coverage(iv, 0.95, te.y, te.p, te.t, null, 'block'), cg = E.coverage(iv, 0.95, te.y, te.p, te.t, null, 'global');
    ok(cb.coverage > 0.94 && cb.coverage < 0.965, 'block coverage ' + cb.coverage);
    ok(cg.coverage > 0.94 && cg.coverage < 0.965, 'global coverage ' + cg.coverage);
    ok(Math.min.apply(null, cb.byBlock) > 0.93, 'hour-dependent intervals hold in every block');
    ok(Math.min.apply(null, cg.byBlock) < 0.93, 'one global width under-covers the noisy hours');
  });
  test('Model calculations', 'hour-dependent thresholds follow hourly spread', function () {
    var r = E.mulberry32(8), res = [], tt = [];
    for (var i = 0; i < 24 * 400; i++) { var h = i % 24; res.push((r() - 0.5) * (h >= 17 && h < 21 ? 200 : 20)); tt.push(T0 + h * 3600000); }
    var th = E.hourThresholds(res, tt, [0.05]);
    ok(th[0.05][19] > 5 * th[0.05][3], 'evening threshold far above night');
    eq(th.n[12], 1200, 'pooled hours h−1..h+1');
  });
  test('Model calculations', 'distribution-shift report counts readings outside the training range', function () {
    var tab = { names: ['lag10', 'T1'], X: [Float64Array.from([1, 2, 3, 4, 5, 6]), Float64Array.from([10, 11, 12, 13, 11.5, 14])] };
    var r = E.shiftReport(tab, Int32Array.from([0, 1, 2, 3]), Int32Array.from([4, 5]), ['lag10']);
    eq(r.length, 1, 'lags skipped'); eq(r[0].name, 'T1'); near(r[0].outside, 0.5); near(r[0].above, 0.5); eq(r[0].trainMax, 13);
    ok(r[0].shiftSD > 0, 'mean moved up');
  });
  test('Model calculations', 'flagged readings are grouped into events', function () {
    var rows = [0, 1, 2, 5, 6].map(function (k) { return { t: T0 + k * STEP, y: 300, e: 100, thr: 50, flag: true, lights: 0 }; });
    rows.splice(3, 0, { t: T0 + 3 * STEP, y: 100, e: 100, thr: 50, flag: false, lights: 0 });
    var ev = E.groupEvents(rows);
    eq(ev.length, 2, 'events'); eq(ev[0].n, 3); near(ev[0].deviation, 600); near(ev[0].durationMin, 30);
  });
  test('Model calculations', 'the forest learns a simple function', async function () {
    var n = 1500, r = E.mulberry32(4), x = [], y = [];
    for (var i = 0; i < n; i++) { var v = r() * 10; x.push(v); y.push(5 * v + r()); }
    var e = E.makeEdges(x.slice(0, 1000)), B = E.binColumn(x, e);
    var f = await E.trainForest([B.slice(0, 1000)], [e.length + 1], Float64Array.from(y.slice(0, 1000)), { nTrees: 15, seed: 1 });
    var p = E.predictForest(f, [B.slice(1000)], 500);
    ok(E.metrics(y.slice(1000), p).r2 > 0.95, 'R² on held-out rows');
  });

  /* ---------- tariffs ---------- */
  var TF = {}; E.DEFAULT_TARIFFS.forEach(function (c) { TF[c.id] = c; });
  var KR = TF['kr-kepco-res'], BD = TF['bd-res'], BE = TF['be-flat-2016'], TOU = TF['example-tou'];
  test('Tariffs', 'all default tariffs pass validation', function () {
    E.DEFAULT_TARIFFS.forEach(function (c) { eq(E.validateTariff(c).length, 0, c.id + ' errors'); });
  });
  test('Tariffs', 'validation rejects falling tiers, closed last tier and bad dates', function () {
    var bad = JSON.parse(JSON.stringify(KR)); bad.tiers[1].upTo = 100; ok(E.validateTariff(bad).length > 0, 'falling tiers');
    bad = JSON.parse(JSON.stringify(KR)); bad.tiers[2].upTo = 900; ok(E.validateTariff(bad).length > 0, 'closed last tier');
    bad = JSON.parse(JSON.stringify(KR)); bad.effectiveFrom = '2026-09-01'; bad.effectiveTo = '2026-01-01'; ok(E.validateTariff(bad).length > 0, 'dates reversed');
  });
  test('Tariffs', 'Korea: 450 kWh in July = 85,740 KRW (published check)', function () {
    eq(E.billTotal(KR, 450, { month: 7 }), 85740);
  });
  test('Tariffs', 'Korea: 0 kWh = base charge with VAT and fund', function () { eq(E.billTotal(KR, 0, { month: 3 }), 1020); });
  [[200, 3, 0, 1], [400, 3, 1, 2], [300, 7, 0, 1], [450, 8, 1, 2]].forEach(function (c) {
    test('Tariff boundaries', 'Korea ' + c[0] + ' kWh (month ' + c[1] + '): boundary belongs to the lower tier', function () {
      var tiers = E.tiersFor(KR, c[1]);
      eq(E.bill(KR, c[0], { month: c[1] }).tier, c[2], 'tier at the line');
      eq(E.bill(KR, c[0] + 0.01, { month: c[1] }).tier, c[3], 'tier just past');
      eq(E.bill(KR, c[0], { month: c[1] }).fixed, tiers[c[2]].fixed, 'base charge at the line');
      eq(E.bill(KR, c[0] + 0.01, { month: c[1] }).fixed, tiers[c[3]].fixed, 'base charge just past');
      near(E.bill(KR, c[0] + 1, { month: c[1] }).energy - E.bill(KR, c[0], { month: c[1] }).energy, tiers[c[3]].rate, 1e-6, 'marginal energy rate');
    });
  });
  test('Tariff boundaries', 'Bangladesh lifeline: 50 kWh at 4.63; 50.01 kWh leaves it for all units', function () {
    near(E.billTotal(BD, 50), 231.5, 1e-9); ok(E.bill(BD, 50).lifeline, 'lifeline at 50');
    near(E.billTotal(BD, 50.01), 50.01 * 5.26, 1e-9); ok(!E.bill(BD, 50.01).lifeline, 'not lifeline past 50');
  });
  [[75, 394.5, 8.50], [200, 1457, 9.10], [300, 2367, 9.62], [400, 3329, 15.01], [600, 6331, 17.35]].forEach(function (c) {
    test('Tariff boundaries', 'Bangladesh slab edge ' + c[0] + ' kWh', function () {
      near(E.billTotal(BD, c[0]), c[1], 1e-6, 'bill at edge');
      near(E.billTotal(BD, c[0] + 1) - E.billTotal(BD, c[0]), c[2], 1e-6, 'next kWh rate');
      near(E.billTotal(BD, c[0] - 0.001), c[1] - 0.001 * E.tiersFor(BD).find(function (t) { return t.upTo == null || t.upTo >= c[0]; }).rate, 1e-6, 'continuous from below');
    });
  });
  test('Tariffs', 'Belgium flat: 100 kWh = 25 EUR; season has no effect', function () {
    near(E.billTotal(BE, 100), 25, 1e-9); near(E.billTotal(BE, 100, { month: 7 }), 25, 1e-9);
  });
  test('Tariff boundaries', 'time-of-use windows are [from, to) and wrap midnight', function () {
    var exp = { 5: 0.14, 6: 0.20, 16: 0.20, 17: 0.40, 20: 0.40, 21: 0.20, 22: 0.20, 23: 0.14, 0: 0.14 };
    Object.keys(exp).forEach(function (h) { near(E.touRate(TOU.tou, +h), exp[h], 1e-12, 'hour ' + h); });
    var hourly = []; for (var h = 0; h < 24; h++) hourly.push(h === 18 ? 10 : h === 2 ? 10 : 0);
    near(E.billTotal(TOU, { kwh: 20, hourly: hourly }), 10 * 0.40 + 10 * 0.14, 1e-9, 'TOU bill');
  });
  test('Tariffs', 'next boundary and bill jump', function () {
    var nb = E.nextBoundary(KR, 190, 3);
    eq(nb.edge, 200); near(nb.kwhLeft, 10); ok(nb.jump > 700, 'base charge jump past 200 kWh');
    eq(E.nextBoundary(KR, 200, 3).kwhLeft, 0, 'at the line');
    eq(E.nextBoundary(BE, 100), null, 'flat tariff has no boundary');
    eq(E.nextBoundary(BD, 40).edge, 50, 'lifeline is a boundary');
  });
  test('Tariffs', 'effective dates', function () {
    eq(E.effectiveStatus(BE, Date.UTC(2016, 4, 1)), 'in-force');
    eq(E.effectiveStatus(BE, Date.UTC(2017, 0, 1)), 'not-in-force');
    eq(E.effectiveStatus(BE, Date.UTC(2016, 11, 31, 23)), 'in-force', 'last day included');
    eq(E.effectiveStatus(KR, Date.UTC(2016, 4, 1)), 'unverified');
  });
  test('Tariffs', 'bill-neutral time of use leaves today’s bill unchanged', function () {
    near(E.touNeutral(KR, 300, 300 * 0.3, 0.3, 2, 3), E.billTotal(KR, 300, { month: 3 }), 1e-6);
    ok(E.touNeutral(KR, 300, 300 * 0.15, 0.3, 2, 3) < E.billTotal(KR, 300, { month: 3 }), 'shifting lowers it');
  });

  /* ---------- budget and appliances ---------- */
  function flatMonth() { var t = [], wh = []; for (var i = 0; i < 31 * 144; i++) { t.push(Date.UTC(2016, 4, 1) + i * STEP); wh.push(1000 / 144); } return { t: t, wh: wh }; }
  test('Budget', 'month-to-date, projection and recommended daily limit', function () {
    var m = flatMonth(), st = E.budgetStatus(m.t, m.wh, 10 * 144 - 1, 40);
    near(st.mtdKWh, 10, 1e-9); near(st.elapsedDays, 10, 1e-9); near(st.projectedKWh, 31, 1e-9);
    near(st.dailyLimitKWh, 30 / 21, 1e-9); eq(st.status, 'on-track');
    eq(E.budgetStatus(m.t, m.wh, 10 * 144 - 1, 30).status, 'at-risk');
    eq(E.budgetStatus(m.t, m.wh, 10 * 144 - 1, 9).status, 'over');
  });
  test('Budget', 'the projection never reads data after the replay cursor', function () {
    var m = flatMonth(), a = E.budgetStatus(m.t, m.wh, 500, 40);
    for (var i = 501; i < m.wh.length; i++) m.wh[i] = 1e6;
    var b = E.budgetStatus(m.t, m.wh, 500, 40);
    near(a.projectedKWh, b.projectedKWh, 1e-12); near(a.mtdKWh, b.mtdKWh, 1e-12);
  });
  test('Budget', 'tariff alert when the projection crosses a tier line', function () {
    var al = E.tariffAlerts(KR, { mtdKWh: 120, projectedKWh: 230 }, Date.UTC(2016, 2, 15));
    ok(al.some(function (a) { return a.kind === 'tier'; }), 'tier alert');
    ok(al.some(function (a) { return a.kind === 'effective'; }), 'effective-date notice');
    ok(!E.tariffAlerts(KR, { mtdKWh: 120, projectedKWh: 150 }, Date.UTC(2016, 2, 15)).some(function (a) { return a.kind === 'tier'; }), 'no alert below the line');
  });
  test('Appliances', 'monthly kWh with duty cycle, days per week and standby', function () {
    near(E.applianceKWh({ qty: 1, watts: 100, hoursPerDay: 24 }), 72, 1e-9);
    near(E.applianceKWh({ qty: 1, watts: 1000, hoursPerDay: 4, standbyW: 5 }), 123, 1e-9);
    near(E.applianceKWh({ qty: 2, watts: 150, hoursPerDay: 24, dutyPct: 40 }), 86.4, 1e-9);
    near(E.applianceKWh({ qty: 1, watts: 2000, hoursPerDay: 1, daysPerWeek: 3.5 }), 30, 1e-9);
  });
  test('Appliances', 'what-if changes and plan savings capped at measured use', function () {
    var a = { id: 'a', name: 'TV', qty: 1, watts: 1000, hoursPerDay: 4, standbyW: 5, change: { removeStandby: true } };
    near(E.applianceWhatIf(a, a.change), 120, 1e-9);
    var plan = E.inventoryPlan([a], 100, BE, 5);
    near(plan.savedKWh, 3, 1e-9); near(plan.billSaved, 0.75, 1e-9);
    var big = { id: 'b', name: 'Heater', qty: 1, watts: 3000, hoursPerDay: 10, change: { hoursCutPct: 100 } };
    near(E.inventoryPlan([big], 100, BE, 5).savedKWh, 100, 1e-9, 'capped');
  });

  /* ---------- end-to-end on synthetic data ---------- */
  test('End to end', 'full pipeline on synthetic data (10 trees)', async function () {
    var R = await E.analyze([E.makeSample(8000)], { nTrees: 10, randomCheck: false, reps: 1 });
    var S = R.setup, M = R.models;
    ok(S.trainEnd < S.calStart && S.calEnd < S.testStart, 'chronological');
    ['baseline', 'yesterday', 'clim', 'full', 'nolag'].forEach(function (k) { eq(M[k].all.n, S.commonN, k + ' scored on the common rows'); });
    ok(S.commonN <= S.testN, 'common ≤ test');
    eq(R.anomalies.thr[0.05].length, 24, '24 hourly thresholds');
    ok(R.intervals.coverage[0.95].block.coverage > 0.5, 'coverage computed');
    ok(R.importance.full.groups.some(function (g) { return g.drop < 0 || g.drop >= 0; }), 'signed importance');
    eq(R.series.t.length, R.patterns.n, 'replay has every reading');
    ok(R.series.seg.indexOf(2) > R.series.seg.lastIndexOf(0), 'replay segments ordered');
  });

  root.WatchdogTests = {
    list: T,
    run: async function (onResult) {
      var out = [];
      for (var i = 0; i < T.length; i++) {
        var t = T[i], r = { group: t.group, name: t.name, pass: true, detail: '' }, t0 = Date.now();
        try { await t.fn(); } catch (e) { r.pass = false; r.detail = e && e.message ? e.message : String(e); }
        r.ms = Date.now() - t0; out.push(r);
        if (onResult) await onResult(r, i + 1, T.length);
      }
      return out;
    }
  };
})(typeof window !== 'undefined' ? window : this);
