/* WattSense 3.0 offline pipeline, part 2: runs every experiment once on a CSV and returns
   the artifacts (manifest, metrics, experiments, predictions, events, summaries).
   Used by precompute.html (saved results) and by the Research Lab (explicit custom retrain). */
(function (root) {
  'use strict';
  var E = root.EnergyEngine, P = root.WattSensePipeline, STEP = E.STEP, DAY = 86400000;
  var VERSION = '3.0.0';
  var HORIZONS = [1, 3, 6];               // steps of 10 min: t+10, t+30, t+60
  var LEVELS = [0.8, 0.95];
  var MODEL_KEYS = ['persistence', 'yesterday', 'weekly', 'rf', 'rf_nolag', 'hybrid'];
  var MODEL_LABELS = {
    persistence: 'Persistence (last reading at the origin)', yesterday: 'Same time yesterday',
    weekly: 'Weekly profile (training mean for that weekday and hour)', rf: 'Random Forest',
    rf_nolag: 'Lag-free Random Forest', hybrid: 'Adaptive hybrid'
  };
  var WEATHER = E.OUTDOOR.concat(['T6', 'RH_6']);
  var r1 = P.round1;

  function defaults(cfg) {
    return Object.assign({
      nTrees: 100, ablationTrees: 100, rollingTrees: 50, seeds: { rf: 7, nolag: 11, ablation: 17, rolling: 23, boot: 21, importance: 99, inject: 2016 },
      bootReps: 500, importanceReps: 5, injectPerConfig: 40, runAblation: true, runRolling: true, runInjection: true,
      expectedRows: 19735, sourceName: 'energydata_complete.csv', generatedAt: null
    }, cfg || {});
  }

  /* ---------- P0 audit of the raw file ---------- */
  function auditCsv(text) {
    var lines = String(text).split(/\r?\n/), hdr = 0;
    while (hdr < lines.length && !lines[hdr].trim()) hdr++;
    var header = (lines[hdr] || '').replace(/^﻿/, '').split(',').map(function (s) { return s.replace(/"/g, '').trim(); });
    var rawRows = 0;
    for (var i = hdr + 1; i < lines.length; i++) if (lines[i].trim()) rawRows++;
    var required = ['date', 'Appliances', 'lights'].concat(E.RAW_FEATURES.slice(1));
    var missingRequired = required.filter(function (c) { return header.indexOf(c) < 0; });
    return { header: header, rawRows: rawRows, required: required, missingRequired: missingRequired };
  }

  function iso(ms) { return isFinite(ms) ? new Date(ms).toISOString().replace('.000Z', 'Z') : null; }

  /* Predictions of all models for one horizon on rows idx of tab. */
  function baselineSet(tab, data, idx, clim, how) {
    var n = idx.length, pers = new Float64Array(n), yd = new Float64Array(n), wk = new Float64Array(n), lag = tab.X[0];
    for (var k = 0; k < n; k++) {
      var t = tab.t[idx[k]], pr = data.recs.get(t - DAY);
      pers[k] = lag[idx[k]]; yd[k] = pr ? pr.y : NaN; wk[k] = clim[how(t)];
    }
    return { persistence: pers, yesterday: yd, weekly: wk };
  }

  /* Adaptive hybrid. Candidate rules are fitted on the calibration month only:
     (a) fixed blend w·RF + (1−w)·persistence, w on a 0.1 grid;
     (b) switch: RF when the origin's recent variability (SD of the last six readings)
         is above τ, persistence otherwise; τ from calibration variability deciles.
     The rule with the lower calibration RMSE is locked before the test month is scored. */
  function fitHybrid(calY, calRF, calP, calVol) {
    var n = calY.length, best = null, i;
    var rmse = function (f) { var s = 0, c = 0; for (i = 0; i < n; i++) { var p = f(i); if (isFinite(p)) { var e = calY[i] - p; s += e * e; c++; } } return Math.sqrt(s / c); };
    for (var w = 0; w <= 10; w++) {
      var ww = w / 10, r = rmse(function (k) { return ww * calRF[k] + (1 - ww) * calP[k]; });
      if (!best || r < best.calRMSE - 1e-12) best = { kind: 'blend', weightRF: ww, calRMSE: r };
    }
    var blend = best, sw = null;
    for (var q = 1; q <= 9; q++) {
      var tau = E.quantile(calVol, q / 10), r2 = rmse(function (k) { return calVol[k] > tau ? calRF[k] : calP[k]; });
      if (!sw || r2 < sw.calRMSE - 1e-12) sw = { kind: 'switch', tau: tau, tauQuantile: q / 10, calRMSE: r2 };
    }
    var chosen = sw.calRMSE < blend.calRMSE ? sw : blend;
    return { chosen: chosen, candidates: { blend: blend, switch: sw } };
  }
  function applyHybrid(rule, rf, pers, vol) {
    var n = rf.length, out = new Float64Array(n), useRF = 0;
    for (var i = 0; i < n; i++) {
      if (rule.kind === 'blend') out[i] = rule.weightRF * rf[i] + (1 - rule.weightRF) * pers[i];
      else { var u = vol[i] > rule.tau; out[i] = u ? rf[i] : pers[i]; if (u) useRF++; }
    }
    return { pred: out, useRF: useRF, usePersistence: rule.kind === 'switch' ? n - useRF : 0 };
  }

  function metricBlock(m) { return m ? { n: m.n, mae: m.mae, rmse: m.rmse, r2: m.r2, bias: m.bias } : null; }

  /* ---------- anomaly injection on copies of the held-out month ---------- */
  function injectionStudy(teY, teT, expected, detectors, cfg) {
    var out = [], n = teY.length, watts = [500, 1000, 1500], durs = [1, 3, 6];
    // contiguous 10-minute runs only (no gaps) so an injected window is well defined
    var contiguous = new Uint8Array(n);
    for (var i = 1; i < n; i++) contiguous[i] = teT[i] - teT[i - 1] === STEP ? 1 : 0;
    function baseFlags(det, y) { var f = new Uint8Array(n); for (var k = 0; k < n; k++) f[k] = det.flag(y[k], expected[k], teT[k]) ? 1 : 0; return f; }
    function groups(f) { var ev = [], cur = null; for (var k = 0; k < n; k++) { if (!f[k]) continue; if (cur && teT[k] - teT[cur.e] <= 2 * STEP) cur.e = k; else { cur = { s: k, e: k }; ev.push(cur); } } return ev; }
    var natural = {};
    detectors.forEach(function (d) { var f = baseFlags(d, teY); var c = 0; for (var k = 0; k < n; k++) c += f[k]; natural[d.id] = { flags: c, rate: c / n, events: groups(f).length }; });
    watts.forEach(function (W) {
      durs.forEach(function (S) {
        var rng = E.mulberry32(cfg.seeds.inject + W + S), starts = [], taken = new Uint8Array(n), tries = 0;
        while (starts.length < cfg.injectPerConfig && tries < 20000) {
          tries++;
          var s = Math.floor(rng() * (n - S - 12)) + 6, ok = true;
          for (var k = s - 6; k < s + S + 6; k++) if (taken[k]) { ok = false; break; }
          for (k = s + 1; k < s + S && ok; k++) if (!contiguous[k]) ok = false;
          if (!ok) continue;
          for (k = s - 6; k < s + S + 6; k++) taken[k] = 1;
          starts.push(s);
        }
        starts.sort(function (a, b) { return a - b; });
        var y = Float64Array.from(teY), addWh = W * 10 / 60, inWin = new Int32Array(n).fill(-1);
        starts.forEach(function (s, j) { for (var k = s; k < s + S; k++) { y[k] += addWh; inWin[k] = j; } });
        var row = { watts: W, minutes: S * 10, injectedWhPerEvent: W * S * 10 / 60, nInjected: starts.length, detectors: {} };
        detectors.forEach(function (d) {
          var f = baseFlags(d, y), ev = groups(f), hitEv = 0, detected = new Int32Array(starts.length).fill(-1);
          ev.forEach(function (g) {
            var hit = false;
            for (var k = g.s; k <= g.e; k++) if (inWin[k] >= 0) { hit = true; var j = inWin[k]; if (detected[j] < 0 || k < detected[j]) detected[j] = k; }
            if (hit) hitEv++;
          });
          var nDet = 0, delays = [];
          starts.forEach(function (s, j) { if (detected[j] >= 0) { nDet++; delays.push((detected[j] - s) * 10); } });
          var recall = starts.length ? nDet / starts.length : NaN, precision = ev.length ? hitEv / ev.length : NaN;
          row.detectors[d.id] = {
            detected: nDet, recall: recall, flaggedEvents: ev.length, eventsOverlappingInjection: hitEv, precision: precision,
            f1: recall + precision > 0 ? 2 * recall * precision / (recall + precision) : 0,
            meanDelayMin: delays.length ? E.mean(delays) : null, medianDelayMin: delays.length ? E.median(delays) : null
          };
        });
        out.push(row);
      });
    });
    return { natural: natural, configs: out };
  }

  /* ---------- P2 budget backtest on complete calendar months (uses history only) ---------- */
  function budgetBacktest(times, wh) {
    var byMonth = new Map();
    times.forEach(function (t, i) { var m = P.monthStart(t); if (!byMonth.has(m)) byMonth.set(m, []); byMonth.get(m).push(i); });
    var months = [];
    byMonth.forEach(function (idx, m) {
      var d = new Date(m), dim = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
      var complete = idx.length === dim * 144;
      var total = 0; idx.forEach(function (i) { total += wh[i]; }); total /= 1000;
      var row = { month: iso(m).slice(0, 7), days: dim, readings: idx.length, expectedReadings: dim * 144, complete: complete, actualKWh: total, byDay: [] };
      if (complete) {
        for (var day = 1; day < dim; day++) {
          var cursor = idx[day * 144 - 1];                 // last reading of day `day`
          var st = E.budgetStatus(times, wh, cursor, 0, { lookbackDays: 7 });
          var runRate = st.mtdKWh / day * dim;
          row.byDay.push({ day: day, mtdKWh: st.mtdKWh, runRateKWh: runRate, recent7KWh: st.projectedKWh, errRunRate: runRate - total, errRecent7: st.projectedKWh - total });
        }
      }
      months.push(row);
    });
    var done = months.filter(function (m) { return m.complete; });
    var maxD = Math.max.apply(null, done.map(function (m) { return m.byDay.length; }).concat([0])), byDay = [];
    for (var d2 = 1; d2 <= maxD; d2++) {
      var a = [], b = [];
      done.forEach(function (m) { var r = m.byDay[d2 - 1]; if (r) { a.push(Math.abs(r.errRunRate) / m.actualKWh); b.push(Math.abs(r.errRecent7) / m.actualKWh); } });
      if (a.length) byDay.push({ day: d2, n: a.length, mapeRunRate: E.mean(a), mapeRecent7: E.mean(b) });
    }
    var all = function (k) { var v = []; done.forEach(function (m) { m.byDay.forEach(function (r) { v.push(Math.abs(r[k]) / m.actualKWh); }); }); return v.length ? E.mean(v) : null; };
    return { months: months, completeMonths: done.length, byDay: byDay, mapeRunRate: all('errRunRate'), mapeRecent7: all('errRecent7') };
  }

  /* ---------- main ---------- */
  async function computeArtifacts(text, cfg, progress) {
    cfg = defaults(cfg);
    var say = progress || function () { return Promise.resolve(); }, t0 = Date.now(), timing = {};
    var mark = function (k, s) { timing[k] = Math.round((Date.now() - s) / 100) / 10; };
    await say('Checking the file', 0.01);
    var bytes = new TextEncoder().encode(text), sha = P.sha256(bytes), audit = auditCsv(text);
    var data = E.loadData([text], { minRows: 500 }), n = data.times.length;
    var pat = E.patterns(data);
    var bounds = P.splitBounds(Float64Array.from(data.times));
    var how = function (ms) { var d = new Date(ms); return ((d.getUTCDay() + 6) % 7) * 24 + d.getUTCHours(); };

    var metrics = { version: VERSION, horizons: [], modelLabels: MODEL_LABELS, units: { energy: 'Wh per 10-minute interval', meanPower: 'W = Wh × 6' } };
    var predictions = {}, experiments = { version: VERSION, list: [] }, h1 = null, frontier = [];
    var nJobs = HORIZONS.length * 2 + (cfg.runAblation ? 3 : 0) + (cfg.runRolling ? 8 : 0), job = 0;
    var treeSay = function (label) {
      var lo = 0.05 + 0.85 * job / nJobs, span = 0.85 / nJobs; job++;
      return function (k, T) { return (k % 10 === 0 || k === T) ? say(label + ': tree ' + k + ' of ' + T, lo + span * k / T) : null; };
    };

    for (var hi = 0; hi < HORIZONS.length; hi++) {
      var h = HORIZONS[hi], s0 = Date.now();
      var tab = P.buildTableH(data, h), sp = P.splitByBounds(tab.t, bounds);
      var lagNames = E.LAGS, noLagCols = P.colsExcept(tab, lagNames), allCols = tab.names.map(function (_, j) { return j; });
      var sets = { cal: sp.cal, test: sp.test };
      var full = await P.fitForest(tab, sp.train, allCols, { nTrees: cfg.nTrees, seed: cfg.seeds.rf }, sets, treeSay('Horizon ' + h * 10 + ' min: Random Forest'));
      var nolag = await P.fitForest(tab, sp.train, noLagCols, { nTrees: cfg.nTrees, seed: cfg.seeds.nolag }, sets, treeSay('Horizon ' + h * 10 + ' min: lag-free forest'));
      var trY = E.pick(tab.y, sp.train), trT = E.pick(tab.t, sp.train);
      var clim = new Float64Array(168), climN = new Float64Array(168), i;
      for (i = 0; i < trY.length; i++) { var hk = how(trT[i]); clim[hk] += trY[i]; climN[hk]++; }
      for (i = 0; i < 168; i++) clim[i] = climN[i] ? clim[i] / climN[i] : NaN;
      var caY = E.pick(tab.y, sp.cal), caT = E.pick(tab.t, sp.cal), caV = E.pick(tab.vol, sp.cal);
      var teY = E.pick(tab.y, sp.test), teT = E.pick(tab.t, sp.test), teV = E.pick(tab.vol, sp.test);
      var bCal = baselineSet(tab, data, sp.cal, clim, how), bTest = baselineSet(tab, data, sp.test, clim, how);
      var hyb = fitHybrid(caY, full.cal.pred, bCal.persistence, caV);
      var hybCal = applyHybrid(hyb.chosen, full.cal.pred, bCal.persistence, caV), hybTest = applyHybrid(hyb.chosen, full.test.pred, bTest.persistence, teV);
      var predT = { persistence: bTest.persistence, yesterday: bTest.yesterday, weekly: bTest.weekly, rf: full.test.pred, rf_nolag: nolag.test.pred, hybrid: hybTest.pred };
      var predC = { persistence: bCal.persistence, yesterday: bCal.yesterday, weekly: bCal.weekly, rf: full.cal.pred, rf_nolag: nolag.cal.pred, hybrid: hybCal.pred };
      var mask = E.commonMask(predT, teY.length), maskC = E.commonMask(predC, caY.length), nCommon = 0;
      for (i = 0; i < mask.length; i++) nCommon += mask[i];
      var spikeCut = E.quantile(trY, 0.9), models = {}, calModels = {};
      MODEL_KEYS.forEach(function (k) {
        var b = P.blockMetrics(teY, predT[k], mask, teT, spikeCut);
        models[k] = { all: metricBlock(b.all), spike: metricBlock(b.spike), quiet: metricBlock(b.quiet), peak: metricBlock(b.peak) };
        calModels[k] = metricBlock(E.metrics(caY, predC[k], maskC));
      });
      MODEL_KEYS.forEach(function (k) { models[k].skill = 1 - models[k].all.rmse / models.persistence.all.rmse; calModels[k].skill = 1 - calModels[k].rmse / calModels.persistence.rmse; });
      var boot = P.bootstrapDays(teY, predT, mask, teT, cfg.bootReps, cfg.seeds.boot, 'persistence');
      var iv = E.fitIntervals(caY, full.cal.pred, caT, LEVELS), cov = {};
      LEVELS.forEach(function (L) {
        cov[L] = { block: E.coverage(iv, L, teY, full.test.pred, teT, mask, 'block'), global: E.coverage(iv, L, teY, full.test.pred, teT, mask, 'global'), byHour: P.coverageByHour(iv, L, teY, full.test.pred, teT, mask) };
      });
      // consumer forecast = adaptive hybrid (chosen as the consumer model by design, before any test scoring);
      // its intervals use the same calibration month its rule was fitted on, so test coverage is the check.
      var ivH = E.fitIntervals(caY, hybCal.pred, caT, LEVELS), covH = {};
      LEVELS.forEach(function (L) {
        covH[L] = { block: E.coverage(ivH, L, teY, hybTest.pred, teT, mask, 'block'), byHour: P.coverageByHour(ivH, L, teY, hybTest.pred, teT, mask) };
      });
      // test-period weekly scores (same mask)
      var weeks = [], wt0 = bounds.testStart;
      for (var w = 0; ; w++) {
        var m = new Uint8Array(teY.length), cnt = 0, any = 0;
        for (i = 0; i < teY.length; i++) if (Math.floor((teT[i] - wt0) / (7 * DAY)) === w) { any++; if (mask[i]) { m[i] = 1; cnt++; } }
        if (!any) break;
        var wk = { start: iso(wt0 + w * 7 * DAY), n: cnt, complete: cnt >= 7 * 144 * 0.95 };
        ['persistence', 'rf', 'hybrid'].forEach(function (k) { var mm = E.metrics(teY, predT[k], m); wk[k] = { rmse: mm.rmse, r2: mm.r2 }; });
        wk.skillRF = 1 - wk.rf.rmse / wk.persistence.rmse;
        weeks.push(wk);
      }
      var hRec = {
        h: h, minutes: h * 10,
        target: 'Appliances energy of the single 10-minute interval ending at the target time (Wh, not cumulative)',
        origin: 'target time − ' + h * 10 + ' min; inputs are readings at or before the origin plus the calendar of the target time',
        counts: { tableRows: tab.y.length, dropped: tab.dropped, train: sp.train.length, cal: sp.cal.length, test: sp.test.length, testEligibleCommon: nCommon, calEligibleCommon: (function () { var c = 0; for (var k = 0; k < maskC.length; k++) c += maskC[k]; return c; })() },
        periods: { trainStart: iso(trT[0]), trainEnd: iso(trT[trT.length - 1]), calStart: iso(caT[0]), calEnd: iso(caT[caT.length - 1]), testStart: iso(teT[0]), testEnd: iso(teT[teT.length - 1]) },
        spikeCutWh: spikeCut, peakWindow: '17:00–21:00 (target time)',
        test: models, calibration: calModels, bootstrap: boot, weeks: weeks,
        hybrid: { rule: hyb.chosen, candidates: hyb.candidates, testSelection: hyb.chosen.kind === 'switch' ? { rf: hybTest.useRF, persistence: hybTest.usePersistence } : null, calSelection: hyb.chosen.kind === 'switch' ? { rf: hybCal.useRF, persistence: hybCal.usePersistence } : null },
        intervals: { model: 'rf', method: 'split-conformal absolute residuals fitted on the calibration month', levels: LEVELS, global: iv.global, block: iv.block, nCal: iv.nCal, nBlock: iv.nBlock, coverage: cov },
        consumer: { model: 'hybrid', why: 'The consumer view uses the adaptive hybrid by design: its rule falls back to persistence and is fixed on the calibration month before the test month is scored.', intervals: { method: 'split-conformal absolute residuals on the calibration month (the same month that fixed the hybrid rule)', global: ivH.global, block: ivH.block, nCal: ivH.nCal, coverage: covH } },
        runtimeSec: null
      };
      // prediction records (columnar; one entry per eligible calibration/test target)
      var rec = { h: h, originOffsetMin: -h * 10, units: 'Wh per 10-minute interval', t: [], split: [], y: [], eligible: [], models: {}, lo80: [], hi80: [], lo95: [], hi95: [] };
      MODEL_KEYS.forEach(function (k) { rec.models[k] = []; });
      var push = function (Y, T, PR, M, splitName) {
        for (var k = 0; k < Y.length; k++) {
          rec.t.push(T[k]); rec.split.push(splitName); rec.y.push(Y[k]); rec.eligible.push(M[k] ? 1 : 0);
          MODEL_KEYS.forEach(function (mk) { rec.models[mk].push(r1(PR[mk][k])); });
          var a = E.intervalAt(iv, 0.8, PR.rf[k], T[k], 'block'), b = E.intervalAt(iv, 0.95, PR.rf[k], T[k], 'block');
          rec.lo80.push(r1(a[0])); rec.hi80.push(r1(a[1])); rec.lo95.push(r1(b[0])); rec.hi95.push(r1(b[1]));
        }
      };
      push(caY, caT, predC, maskC, 'cal'); push(teY, teT, predT, mask, 'test');
      predictions['h' + h * 10] = rec;
      // frontier: forecast made at the last reading for a target after the data ends (no actual exists)
      var lastT = data.times[data.times.length - 1], fr = P.featureRowAt(data, lastT, h);
      if (fr) {
        var pRF = P.predictRow(full, fr.vals), pH = applyHybrid(hyb.chosen, [pRF], [fr.vals[0]], [fr.vol]).pred[0];
        var a80 = E.intervalAt(ivH, 0.8, pH, fr.t, 'block');
        frontier.push({ h: h, origin: iso(lastT), target: iso(fr.t), hybrid: pH, rf: pRF, persistence: fr.vals[0], lo80: a80[0], hi80: a80[1] });
      }
      if (h === 1) h1 = { tab: tab, sp: sp, full: full, nolag: nolag, caY: caY, caT: caT, teY: teY, teT: teT, trY: trY, mask: mask, predT: predT, allCols: allCols, noLagCols: noLagCols };
      mark('h' + h * 10, s0); hRec.runtimeSec = timing['h' + h * 10];
      metrics.horizons.push(hRec);
    }

    /* ---------- P1 feature analysis at t+10 ---------- */
    var feat = { status: 'not run' }, s1 = Date.now();
    await say('Signed grouped permutation importance', 0.62);
    var rngI = E.mulberry32(cfg.seeds.importance);
    var imp = {
      rf: E.groupImportance(h1.full.forest, h1.full.test.B, h1.full.names, h1.teY, rngI, cfg.importanceReps),
      rf_nolag: E.groupImportance(h1.nolag.forest, h1.nolag.test.B, h1.nolag.names, h1.teY, rngI, cfg.importanceReps)
    };
    var abl = [];
    if (cfg.runAblation) {
      var variants = [
        { id: 'no_weather', label: 'No weather (airport weather and outdoor north-wall sensor removed)', drop: WEATHER },
        { id: 'no_time', label: 'No time of day / week', drop: E.TIMEF },
        { id: 'lag_time_only', label: 'Recent use and time only', keepOnly: E.LAGS.concat(E.TIMEF) }
      ];
      for (var vi = 0; vi < variants.length; vi++) {
        var v = variants[vi], cols = v.keepOnly ? h1.tab.names.map(function (nm, j) { return v.keepOnly.indexOf(nm) >= 0 ? j : -1; }).filter(function (j) { return j >= 0; }) : P.colsExcept(h1.tab, v.drop);
        var fit = await P.fitForest(h1.tab, h1.sp.train, cols, { nTrees: cfg.ablationTrees, seed: cfg.seeds.ablation }, { test: h1.sp.test }, treeSay('Ablation: ' + v.id));
        var mm = E.metrics(h1.teY, fit.test.pred, h1.mask);
        abl.push({ id: v.id, label: v.label, nFeatures: cols.length, test: metricBlock(mm), skill: 1 - mm.rmse / E.metrics(h1.teY, h1.predT.persistence, h1.mask).rmse });
      }
      ['rf', 'rf_nolag'].forEach(function (k) {
        var mm2 = E.metrics(h1.teY, h1.predT[k], h1.mask);
        abl.unshift({ id: k === 'rf' ? 'all_features' : 'no_lags', label: k === 'rf' ? 'All features (reference)' : 'No recent use (lag-free forest)', nFeatures: (k === 'rf' ? h1.allCols : h1.noLagCols).length, test: metricBlock(mm2), skill: 1 - mm2.rmse / E.metrics(h1.teY, h1.predT.persistence, h1.mask).rmse, trees: cfg.nTrees });
      });
    }
    var shift = { test: E.shiftReport(h1.tab, h1.sp.train, h1.sp.test, E.LAGS.concat(E.TIMEF)), cal: E.shiftReport(h1.tab, h1.sp.train, h1.sp.cal, E.LAGS.concat(E.TIMEF)) };
    mark('features', s1);
    feat = { status: 'complete', horizonMin: 10, importance: imp, ablation: abl, ablationTrees: cfg.ablationTrees, ablationRun: !!cfg.runAblation, shift: shift, groups: E.GROUPS };

    /* ---------- anomalies (expected = lag-free forest at t+10) ---------- */
    var s2 = Date.now();
    await say('Anomaly thresholds and events', 0.8);
    var caRes = new Float64Array(h1.caY.length), i2;
    for (i2 = 0; i2 < h1.caY.length; i2++) caRes[i2] = h1.caY[i2] - h1.nolag.cal.pred[i2];
    var thr = E.hourThresholds(caRes, h1.caT, [0.05, 0.01]), top5Cut = E.quantile(h1.trY, 0.95), teE = h1.nolag.test.pred;
    var rows = [];
    for (i2 = 0; i2 < h1.teY.length; i2++) {
      var tt = h1.teT[i2], hh = new Date(tt).getUTCHours(), rr = data.recs.get(tt);
      rows.push({ t: tt, y: h1.teY[i2], e: teE[i2], thr: thr[0.05][hh], thr99: thr[0.01][hh], flag: h1.teY[i2] - teE[i2] > thr[0.05][hh], lights: rr ? rr.lights : NaN });
    }
    var evs = E.groupEvents(rows, 2 * STEP).map(function (ev) {
      var before = data.recs.get(ev.start - 6 * STEP), at = data.recs.get(ev.end), ctx = {};
      ['RH_1', 'RH_3', 'RH_5', 'T1'].forEach(function (c) { ctx[c] = before && at && isFinite(before[c]) && isFinite(at[c]) ? at[c] - before[c] : null; });
      var over99 = rows.some(function (r) { return r.t >= ev.start && r.t <= ev.end && r.y - r.e > r.thr99; });
      var severity = over99 ? 'high' : (ev.durationMin >= 30 || ev.deviation >= 300) ? 'medium' : 'low';
      return {
        id: 'ev' + ev.start, start: iso(ev.start), end: iso(ev.end), startMs: ev.start, endMs: ev.end, readings: ev.n, durationMin: ev.durationMin,
        observedWh: ev.actual, expectedWh: ev.expected, excessWh: ev.deviation, excessPct: ev.devPct, peakExcessWh: ev.peak, hourThresholdWh: ev.thr,
        meanObservedW: ev.actual / ev.n * 6, meanExpectedW: ev.expected / ev.n * 6, over99: over99, severity: severity, ctx: ctx,
        hints: E.investigationHints({ start: ev.start, durationMin: ev.durationMin, ctx: ctx }), kind: 'measured reading vs model expectation'
      };
    });
    var detectors = [
      { id: 'static_p95', label: 'Static percentile (reading above the training 95th percentile)', flag: function (y) { return y > top5Cut; } },
      { id: 'residual_global', label: 'Calibrated residual (one 95% threshold from calibration residuals)', flag: function (y, e) { return y - e > thr.global[0.05]; } },
      { id: 'residual_hour', label: 'Hour-aware residual (95% threshold per hour, pooled with neighbouring hours)', flag: function (y, e, t) { return y - e > thr[0.05][new Date(t).getUTCHours()]; } }
    ];
    var inj = { status: 'not run' };
    if (cfg.runInjection) {
      inj = injectionStudy(h1.teY, h1.teT, teE, detectors, cfg);
      inj.status = 'complete';
      inj.detectors = detectors.map(function (d) { return { id: d.id, label: d.label }; });
      inj.notes = 'Loads are added to copies of the held-out test month only. The expected value comes from the lag-free forest, whose inputs (lights, room and weather sensors, calendar) are not changed by an added appliance load, so recomputing features causally leaves it unchanged. Injected energy per 10-minute step = W × 10 / 60 Wh. Precision counts flagged events that overlap an injected window; flags on genuine unusual use count against precision, so it is a lower bound, and the flag rate on unmodified data is not a false-alarm rate.';
      inj.injectPerConfig = cfg.injectPerConfig; inj.seed = cfg.seeds.inject;
    }
    mark('anomalies', s2);
    var events = {
      version: VERSION, period: 'test month only (thresholds fitted on the calibration month)', expectedModel: 'lag-free Random Forest, t+10 min',
      thresholds: { hour95: thr[0.05], hour99: thr[0.01], global95: thr.global[0.05], global99: thr.global[0.01], nPerHour: thr.n, top5CutWh: top5Cut },
      severityRule: 'high: any reading above the hour 99% threshold; medium: 30 min or longer, or ≥ 300 Wh excess; low: otherwise',
      groupingRule: 'consecutive flagged readings with gaps of at most 20 minutes form one event',
      testN: h1.teY.length, flagged: rows.filter(function (r) { return r.flag; }).length, events: evs
    };

    /* ---------- P2 rolling-origin weekly evaluation (expanding window, t+10) ---------- */
    var rolling = { status: 'not run' }, s3 = Date.now();
    if (cfg.runRolling) {
      var tab1 = h1.tab, wkRows = [], start = bounds.calStart, end = tab1.t[tab1.t.length - 1];
      for (var ws = start; ws <= end && wkRows.length < 8; ws += 7 * DAY) {
        var trI = [], evI = [];
        for (var k2 = 0; k2 < tab1.t.length; k2++) { if (tab1.t[k2] < ws) trI.push(k2); else if (tab1.t[k2] < ws + 7 * DAY) evI.push(k2); }
        if (evI.length < 144) continue;
        trI = Int32Array.from(trI); evI = Int32Array.from(evI);
        var ff = await P.fitForest(tab1, trI, h1.allCols, { nTrees: cfg.rollingTrees, seed: cfg.seeds.rolling }, { ev: evI }, treeSay('Rolling origin: week of ' + iso(ws).slice(0, 10)));
        var yv = E.pick(tab1.y, evI), pp = E.pick(tab1.X[0], evI), mRF = E.metrics(yv, ff.ev.pred), mP = E.metrics(yv, pp);
        wkRows.push({ weekStart: iso(ws), trainRows: trI.length, n: evI.length, complete: evI.length >= 7 * 144 * 0.95, rf: metricBlock(mRF), persistence: metricBlock(mP), skill: 1 - mRF.rmse / mP.rmse });
      }
      var sk = wkRows.map(function (r) { return r.skill; });
      rolling = { status: 'complete', horizonMin: 10, trees: cfg.rollingTrees, scheme: 'expanding window: retrain on every row before the week, score the week', weeks: wkRows, skillMin: Math.min.apply(null, sk), skillMedian: E.median(sk), skillMax: Math.max.apply(null, sk) };
    }
    mark('rolling', s3);

    /* ---------- P2 budget backtest ---------- */
    var whAll = data.times.map(function (t) { return data.recs.get(t).y; });
    var budget = budgetBacktest(data.times, whAll);
    budget.status = budget.completeMonths ? 'complete' : 'not run';
    budget.note = 'Only ' + budget.completeMonths + ' complete calendar month(s) exist in the file, so this is limited evidence.';

    /* ---------- summaries for the consumer views ---------- */
    await say('Writing summaries', 0.97);
    var T0 = data.times[0], S = { t0: iso(T0), stepMin: 10, tMin: [], wh: [], lightsWh: [] };
    data.times.forEach(function (t) { var r = data.recs.get(t); S.tMin.push((t - T0) / 60000); S.wh.push(r.y); S.lightsWh.push(isFinite(r.lights) ? r.lights : null); });
    // out-of-sample forecasts by target time for each horizon (cal + test), aligned to S
    var idxOf = new Map(); data.times.forEach(function (t, i) { idxOf.set(t, i); });
    var fc = {};
    HORIZONS.forEach(function (h) {
      var p = predictions['h' + h * 10], first = idxOf.get(p.t[0]), arrH = [], arrE = [];
      var last = idxOf.get(p.t[p.t.length - 1]);
      for (var i3 = first; i3 <= last; i3++) { arrH.push(null); arrE.push(null); }
      for (var j = 0; j < p.t.length; j++) { var at = idxOf.get(p.t[j]) - first; arrH[at] = p.models.hybrid[j]; arrE[at] = p.models.rf_nolag[j]; }
      fc['h' + h * 10] = { firstIndex: first, hybrid: arrH, rfNoLag: arrE };
    });
    var daily = [], dmap = new Map();
    data.times.forEach(function (t) { var d = Math.floor(t / DAY) * DAY, r = data.recs.get(t), v = dmap.get(d) || { wh: 0, l: 0, n: 0 }; v.wh += r.y; v.l += isFinite(r.lights) ? r.lights : 0; v.n++; dmap.set(d, v); });
    dmap.forEach(function (v, d) { daily.push({ date: iso(d).slice(0, 10), kwh: v.wh / 1000, lightsKWh: v.l / 1000, readings: v.n, complete: v.n === 144 }); });
    daily.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    var summaries = {
      version: VERSION, kind: 'measured (Appliances channel, Wh per 10 min) plus out-of-sample model forecasts', series: S, forecasts: fc,
      daily: daily, months: pat.months.map(function (m) { return { label: m.label, days: m.days, kwh: m.kwh, kwhPer30: m.kwhPer30 }; }),
      hourly: pat.hourly, heat: pat.heat, baseWatts: pat.baseWatts, meanWh: pat.meanWh, kwhPerDay: pat.kwhPerDay, lightsKWhPerDay: pat.lightsKWhPerDay,
      peakHour: pat.peakHour, eveningShare: pat.eveningShare, alwaysOnShare: pat.alwaysOnShare,
      intervals: metrics.horizons.map(function (hr) { return { h: hr.h, model: 'hybrid', block: hr.consumer.intervals.block, global: hr.consumer.intervals.global }; }),
      anomalyThresholds: { hour95: thr[0.05], hour99: thr[0.01] },
      frontier: { note: 'Forecasts made at the last reading in the file for targets after it; there is no actual value to compare.', forecasts: frontier }
    };

    /* ---------- experiments list (status + denominators) ---------- */
    var hz = metrics.horizons;
    experiments.list = [
      { id: 'p0_audit', priority: 'P0', title: 'Data and baseline audit', status: 'complete', denominator: hz[0].counts.testEligibleCommon + ' test readings, identical for all models at t+10 min' },
      { id: 'p1_multihorizon', priority: 'P1', title: 'Multi-horizon models (t+10, t+30, t+60 min)', status: 'complete', denominator: hz.map(function (x) { return x.minutes + ' min: ' + x.counts.testEligibleCommon; }).join('; ') + ' test readings' },
      { id: 'p1_hybrid', priority: 'P1', title: 'Hybrid comparison', status: 'complete', denominator: 'rule chosen on ' + hz[0].counts.calEligibleCommon + ' calibration readings; scored on the same test readings as the other models' },
      { id: 'p1_injection', priority: 'P1', title: 'Injected anomaly tests', status: inj.status, denominator: inj.status === 'complete' ? '9 load/duration settings × ' + cfg.injectPerConfig + ' injections × 3 detectors on copies of the test month' : '—' },
      { id: 'p1_features', priority: 'P1', title: 'Weather / time ablation and signed importance', status: cfg.runAblation ? 'complete' : 'partial', denominator: hz[0].counts.testEligibleCommon + ' test readings at t+10 min' },
      { id: 'p1_intervals', priority: 'P1', title: 'Prediction-interval coverage', status: 'complete', denominator: 'fitted on ' + hz[0].intervals.nCal + ' calibration residuals; tested on ' + hz[0].counts.testEligibleCommon + ' readings' },
      { id: 'p2_rolling', priority: 'P2', title: 'Rolling-origin weekly evaluation', status: rolling.status, denominator: rolling.status === 'complete' ? rolling.weeks.length + ' weeks' : '—' },
      { id: 'p2_budget', priority: 'P2', title: 'Monthly forecast backtest', status: budget.completeMonths ? 'limited evidence' : 'not run', denominator: budget.completeMonths + ' complete month(s) × each billing day', limitedEvidence: true },
      { id: 'pending_multi_house', priority: '—', title: 'Other households, live meter, measured savings', status: 'not possible with this dataset', denominator: 'one Belgian house, 2016, no device labels or occupancy' }
    ];
    experiments.features = feat; experiments.injection = inj; experiments.rolling = rolling; experiments.budget = budget;

    /* ---------- manifest ---------- */
    var gen = cfg.generatedAt || new Date().toISOString();
    var manifest = {
      app: 'WattSense', version: VERSION, generatedAt: gen,
      source: {
        file: 'data/' + cfg.sourceName, sha256: sha, bytes: bytes.length,
        dataset: 'Appliances Energy Prediction (UCI Machine Learning Repository, id 374)', url: 'https://archive.ics.uci.edu/dataset/374/appliances-energy-prediction',
        citation: 'Candanedo, L. M., Feldheim, V., Deramaix, D. (2017). Data driven prediction models of energy use of appliances in a low-energy house. Energy and Buildings 140, 81–97.', doi: 'https://doi.org/10.1016/j.enbuild.2017.01.083',
        license: 'CC BY 4.0', household: 'one house in Belgium, January–May 2016', notes: 'No device labels, occupancy, live meter or measured savings.'
      },
      rows: {
        expected: cfg.expectedRows, raw: audit.rawRows, valid: n, excluded: data.badRows + data.dupes, excludedBad: data.badRows, excludedDuplicate: data.dupes,
        matchesExpected: audit.rawRows === cfg.expectedRows && n === cfg.expectedRows,
        eligible: hz.map(function (x) { return { minutes: x.minutes, tableRows: x.counts.tableRows, droppedHistory: x.dropped || x.counts.dropped.history, cal: x.counts.calEligibleCommon, test: x.counts.testEligibleCommon }; })
      },
      schema: { columns: audit.header, required: audit.required, missingRequired: audit.missingRequired, missingCells: data.missingCells, gapSteps: data.gapSteps, regularShare: data.regularShare, start: iso(data.times[0]), end: iso(data.times[n - 1]), intervalMin: 10, timezone: 'timestamps as written in the file (local time, treated as UTC for arithmetic)' },
      split: {
        how: bounds.how, assignedBy: 'target time', calStart: iso(bounds.calStart), testStart: iso(bounds.testStart),
        periods: hz.map(function (x) { return Object.assign({ minutes: x.minutes }, x.periods); })
      },
      config: { pipelineVersion: VERSION, model: 'histogram Random Forest (engine 2.0), max depth 20, min leaf 2, mtry = features/3, ≤128 bins from training rows', nTrees: cfg.nTrees, ablationTrees: cfg.ablationTrees, rollingTrees: cfg.rollingTrees, seeds: cfg.seeds, horizonsMin: HORIZONS.map(function (h) { return h * 10; }), intervalLevels: LEVELS, anomalyAlphas: [0.05, 0.01], bootstrapReps: cfg.bootReps, importanceReps: cfg.importanceReps },
      // The offline script replaces wallClockSec with the measured wall-clock time of the run.
      // In-page clocks are not reliable under headless virtual time, so stage times are indicative only.
      runtimeSec: { wallClockSec: null, inPageTotal: Math.round((Date.now() - t0) / 100) / 10, inPageStages: timing },
      artifacts: {}
    };
    await say('Done', 1);
    return { manifest: manifest, metrics: metrics, experiments: experiments, predictions: predictions, events: events, summaries: summaries };
  }

  /* Serialises artifacts to text and records each text's SHA-256 in the manifest. */
  function serialize(art) {
    var files = {}, enc = new TextEncoder();
    var put = function (name, obj) { var s = JSON.stringify(P.tidy(obj, 4)); files[name] = s; art.manifest.artifacts[name] = { sha256: P.sha256(enc.encode(s)), bytes: s.length }; };
    put('metrics', art.metrics); put('experiments', art.experiments); put('events', art.events); put('summaries', art.summaries);
    Object.keys(art.predictions).forEach(function (k) { put('predictions-' + k, art.predictions[k]); });
    files.manifest = JSON.stringify(P.tidy(art.manifest, 6));
    return files;
  }

  Object.assign(P, { VERSION: VERSION, HORIZONS: HORIZONS, MODEL_KEYS: MODEL_KEYS, MODEL_LABELS: MODEL_LABELS, computeArtifacts: computeArtifacts, serialize: serialize, fitHybrid: fitHybrid, applyHybrid: applyHybrid, injectionStudy: injectionStudy, budgetBacktest: budgetBacktest, auditCsv: auditCsv, iso: iso });
})(typeof window !== 'undefined' ? window : this);
