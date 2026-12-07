/* Energy Watchdog 2.0 UI, part 5: Research Lab (claims, method, signed importance,
   ablation, validation tests) and the headless self-test hooks. */
(function () {
  'use strict';
  const { E, S, $, esc, ok, num, pct, r2s, day, kpi, BADGE } = EW;

  function claims() {
    const R = S.R, M = R && R.models, C = R && R.intervals.coverage, A = R && R.anomalies;
    const v = (f, alt) => R ? f() : (alt || 'Load data to compute.');
    const syn = S.META && S.META.sample ? ' <span class="b b-syn">Synthetic data</span>' : '';
    // Verdicts are computed from this run, never written in advance.
    const verdict = yes => yes ? '<strong class="pass">Supported on this data.</strong> ' : '<strong class="failc">Not supported on this data.</strong> ';
    const rows = [
      ['10-minute-ahead forecasts beat persistence (copy the last reading)', 'meas', v(() => `${verdict(R.ci.skillFull[0] > 0)}Forest R² ${r2s(M.full.all.r2)} vs ${r2s(M.baseline.all.r2)} for persistence; skill ${pct(M.skillFull)} (95% range ${pct(R.ci.skillFull[0])} to ${pct(R.ci.skillFull[1])}). One house, one held-out month.`)],
      ['Prediction intervals reach their nominal coverage', 'meas', v(() => `${verdict(Math.abs(C[0.95].block.coverage - 0.95) <= 0.02 && Math.abs(C[0.8].block.coverage - 0.8) <= 0.03)}95% interval covered ${pct(C[0.95].block.coverage, 1)}, 80% covered ${pct(C[0.8].block.coverage, 1)} of test readings.`)],
      ['Hour-dependent anomaly rule flags at its nominal rate', 'meas', v(() => `${verdict(Math.abs(A.rate95 - 0.05) <= 0.015)}${pct(A.rate95, 1)} of test readings flagged (nominal 5%). Even when the rate matches, that shows calibration, not that flagged readings are faults or waste.`)],
      ['Which input groups the forests rely on', 'meas', v(() => `Signed permutation importance on the test month. Describes these models, not causes of consumption.`)],
      ['The models transfer to a new season', 'meas', v(() => { const sw = EW.shiftWarnings(); return sw.length ? `${verdict(false)}${sw.length} inputs moved outside the training range in the test month and the forests are biased (${num(M.full.all.bias, 1)} Wh with recent use). See the shift table.` : 'No large shift detected between training and test.'; })],
      ['Random splits overstate accuracy', 'meas', v(() => R.randomCheck ? `${verdict(R.randomCheck.all.r2 > M.nolag.all.r2)}Random 75/25 split R² ${r2s(R.randomCheck.all.r2)} vs ${r2s(M.nolag.all.r2)} chronological (same lag-free inputs).` : 'Random-split check was not run.')],
      ['Monthly bills on real tariffs', 'sim', 'Arithmetic on the measured monthly total and tariff tables with recorded sources; tariffs are not from 2016 except Belgium.'],
      ['Budget projection and recommended daily limit', 'sim', 'Month-to-date + recent daily average × days left, on replayed data.'],
      ['Savings from cutting always-on load or shifting evening use', 'sim', 'What-if arithmetic; no behaviour change was observed.'],
      ['Appliance-level costs and savings', 'sim', 'From user-entered ratings and hours; the dataset has no device-level data.'],
      ['Event labels (expected / unexpected)', 'user', 'User opinion stored in the browser; not ground truth and not used by any model.'],
      ['Always-on load is about 23% of household electricity', 'lit', 'NRDC study of California homes; not validated here.'],
      ['Feedback reduces consumption by about 1.9–3.9%', 'lit', 'Buckley 2020 meta-analysis; this app has not measured any saving.'],
      ['Replay, budget guardian, tariff editor, inventory, presentation mode, offline single file, validation tests', 'impl', 'Built and testable in this page.'],
      ['Live smart-meter connection', 'prop', 'Not implemented: the app replays a 2016 file.'],
      ['Device-level breakdown (smart plugs or disaggregation)', 'prop', 'Not implemented: needs sub-metering data.'],
      ['Occupancy sensing', 'prop', 'Not implemented: occupancy is only indirectly reflected in lights and humidity.'],
      ['Validation on more houses and seasons', 'prop', 'Not done: results come from one house over about 4.5 months.'],
      ['Field study of savings from alerts', 'prop', 'Not done: would need a controlled trial with real households.'],
      ['Rolling retraining and drift monitoring', 'prop', 'Not implemented: models are trained once per load.']
    ];
    $('#claims').innerHTML = '<thead><tr><th>Claim or feature</th><th>Status</th><th>Evidence in this app</th></tr></thead><tbody>' +
      rows.map(([c, k, e]) => `<tr><td>${esc(c)}</td><td>${BADGE[k]}${k === 'meas' ? syn : ''}</td><td>${e}</td></tr>`).join('') + '</tbody>';
  }

  function render() {
    claims();
    const R = S.R, St = R.setup, n = St.trainN + St.calN + St.testN;
    const seg = (w, c, label, ink = '#111') => `<i style="width:${(w / n * 100).toFixed(2)}%;background:${c};display:flex;align-items:center;justify-content:center;font-size:11.5px;color:${ink};overflow:hidden;white-space:nowrap">${label}</i>`;
    $('#splitBar').innerHTML = seg(St.trainN, 'var(--line)', 'Train', 'var(--ink)') + seg(St.calN, 'color-mix(in srgb,var(--blue) 55%,white)', 'Calibration') + seg(St.testN, 'color-mix(in srgb,var(--green) 55%,white)', 'Test');
    $('#splitNote').textContent = `Train ${day(St.trainStart)}–${day(St.trainEnd)} (${num(St.trainN)} readings) · calibration ${day(St.calStart)}–${day(St.calEnd)} (${num(St.calN)}, ${St.calHow}) · test ${day(St.testStart)}–${day(St.testEnd)} (${num(St.testN)}, ${St.split}).`;
    $('#methodList').innerHTML = [
      'Target: Appliances energy in the next 10-minute reading. Forecast origin: the reading before it.',
      'Inputs available at the origin only: the last reading, the reading an hour before the target, the mean of the last six readings, lights and all room and weather sensors <em>at the origin</em>, and the target’s clock time and weekday (known in advance). Nothing measured at the target time is used.',
      `Histogram bin edges and the weekly-profile baseline are computed from training rows only. ${num(St.dropped.history)} targets lacked an hour of history and ${num(St.dropped.missing)} had a missing input at the origin; they are dropped, not imputed.`,
      'Calibration weeks are used for two things only: interval half-widths and anomaly thresholds. No model is trained on them, and the test month is used for nothing but scoring.',
      `All five models are scored on the same ${num(St.commonN)} test readings, so differences are not caused by different samples.`,
      '95% ranges resample whole test days (500 bootstrap draws), which keeps within-day correlation.',
      'The random 75/25 split is run only to show how much shuffling, the method of the 2017 paper, inflates R²; it is not used for any other result.'
    ].map(x => `<li>${x}</li>`).join('');
    renderImportance();
    renderShift();
    const M = R.models, full = M.full.all.r2, nol = M.nolag.all.r2;
    $('#ablKpis').innerHTML = [
      kpi(`R² ${r2s(full)}`, 'With recent use', `skill vs persistence ${pct(M.skillFull)}`, 'lead', BADGE.meas),
      kpi(`R² ${r2s(nol)}`, 'Without recent use', `skill vs persistence ${pct(M.skillNoLag)} (95% ${pct(R.ci.skillNoLag[0])} to ${pct(R.ci.skillNoLag[1])})`, '', BADGE.meas),
      kpi(ok(full) && ok(nol) ? (full - nol >= 0 ? '+' : '') + (full - nol).toFixed(2) : '–', 'R² from recent use', 'difference between the two forests')
    ].join('');
    $('#ablNote').textContent = `Removing the three recent-use inputs isolates what time, lights and sensors contribute on their own. A forest without recent use that still beats persistence would show real skill from context; one that does not shows the forecast mostly repeats the latest reading.`;
  }

  function renderImportance() {
    const I = S.R.importance, cols = [['full', 'With recent use', 'test month, main model'], ['nolag', 'Without recent use', 'test month']];
    if (I.random) cols.push(['random', 'Without recent use, random split', 'shuffled 75/25 split, as in the 2017 paper']);
    let lo = 0, hi = 0;
    cols.forEach(([k]) => I[k].groups.forEach(g => { lo = Math.min(lo, g.drop - (g.sd || 0)); hi = Math.max(hi, g.drop + (g.sd || 0)); }));
    const span = (hi - lo) || 1, P = v => ((v - lo) / span * 100).toFixed(2), z = P(0);
    $('#imp').innerHTML = cols.map(([k, t, sub]) => `<div><h3>${t}, R² ${r2s(I[k].baseR2)}<small class="note" style="display:block;font-weight:400">${sub}</small></h3>` +
      I[k].groups.map(g => {
        const a = Math.min(+P(g.drop), +z), b = Math.max(+P(g.drop), +z), sd = g.sd || 0;
        return `<div class="irow"><div>${esc(g.group)}</div><div class="ln"><div class="dtrack" role="img" aria-label="${esc(g.group)}: change in R² ${num(g.drop, 3)}, SD ${num(sd, 3)}"><span class="${g.drop >= 0 ? 'p' : 'n'}" style="left:${a}%;width:${(b - a).toFixed(2)}%"></span><span class="e" style="left:${P(g.drop - sd)}%;width:${(P(g.drop + sd) - P(g.drop - sd)).toFixed(2)}%"></span><span class="z" style="left:${z}%"></span></div><span class="v">${g.drop >= 0 ? '+' : '−'}${num(Math.abs(g.drop), 3)} <small class="note">±${num(sd, 3)}</small></span></div></div>`;
      }).join('') + '</div>').join('');
    const top = I.full.groups[0], topN = I.nolag.groups[0];
    $('#impHead').textContent = top.group === topN.group ? `Both forests lean most on ${top.group.toLowerCase()}` : `The forest leans most on ${top.group.toLowerCase()}; without it, on ${topN.group.toLowerCase()}`;
    const wx = k => { const g = I[k] && I[k].groups.find(z2 => z2.group.indexOf('Airport') === 0); return g ? g.drop : NaN; };
    const neg = [].concat(...cols.map(([k]) => I[k].groups.filter(g => g.drop + (g.sd || 0) < 0).map(g => g.group)));
    let txt = '';
    if (S.R.randomCheck) {
      const rr = S.R.randomCheck.all.r2, nol = S.R.models.nolag.all.r2;
      txt = `A random 75/25 split gives R² ${r2s(rr)} for the same lag-free inputs, against ${r2s(nol)} on the chronological test: shuffling ${rr > nol ? 'inflates' : 'does not inflate'} the score by ${num(Math.abs(rr - nol), 2)}, because test readings sit between training readings from the same days. Airport weather is worth ${num(wx('random'), 3)} R² under the random split and ${num(wx('nolag'), 3)} chronologically.`;
    } else txt = 'Tick “Random-split check” before loading to compare with the shuffled split used in the 2017 paper.';
    if (neg.length) txt += ` Groups whose shuffling improved the score by more than one SD (${[...new Set(neg)].map(s => s.toLowerCase()).join('; ')}) add noise rather than signal for that model.`;
    $('#randNote').textContent = txt;
  }

  function renderShift() {
    const sh = S.R.shift; if (!sh) return;
    const cal = Object.fromEntries(sh.cal.map(f => [f.name, f])), sw = EW.shiftWarnings(), M = S.R.models;
    $('#shiftTable').innerHTML = '<thead><tr><th>Input (at forecast origin)</th><th>Training range</th><th>Calibration outside</th><th>Test outside</th><th>Test mean shift</th></tr></thead><tbody>' +
      sh.test.slice(0, 12).map(f => `<tr class="${sw.includes(f) ? 'hl' : ''}"><td>${esc(EW.featLabel(f.name))}</td><td>${num(f.trainMin, 1)} to ${num(f.trainMax, 1)}</td><td>${pct(cal[f.name] && cal[f.name].outside)}</td><td>${pct(f.outside)}${f.above > f.below ? ' (above)' : f.below > 0 ? ' (below)' : ''}</td><td>${f.shiftSD >= 0 ? '+' : ''}${num(f.shiftSD, 1)} SD</td></tr>`).join('') + '</tbody>';
    $('#shiftHead').textContent = sw.length ? `${sw.length} input${sw.length > 1 ? 's' : ''} moved outside the training conditions in the test month` : 'No large distribution shift between training and test';
    $('#shiftNote').textContent = sw.length
      ? `Bold rows: at least 20% of test readings outside the training range, or a mean shift of 1.5 SD or more. Mean bias on the test month: ${num(M.full.all.bias, 1)} Wh with recent use, ${num(M.nolag.all.bias, 1)} Wh without, against ${num(M.baseline.all.bias, 1)} Wh for persistence. A seasonal change in temperatures, with similar consumption, is one possible reason; the data cannot confirm the cause. Options worth testing (proposed, not implemented): inputs that are differences rather than levels, training on a rolling recent window, or models that extrapolate linearly.`
      : 'No input moved far outside its training range, so the test month is a fair check of these models.';
  }

  /* ---------- validation tests ---------- */
  async function runTests() {
    const btn = $('#runTests'); btn.disabled = true; $('#testSum').textContent = 'Running…';
    const rows = [];
    const res = await window.WatchdogTests.run((r, i, n) => {
      rows.push(r);
      $('#testTable').innerHTML = '<thead><tr><th>Area</th><th>Test</th><th>Result</th><th>ms</th></tr></thead><tbody>' + rows.map(x => `<tr><td>${esc(x.group)}</td><td>${esc(x.name)}${x.detail ? `<br><span class="note">${esc(x.detail)}</span>` : ''}</td><td class="${x.pass ? 'pass' : 'failc'}">${x.pass ? 'pass' : 'FAIL'}</td><td>${num(x.ms)}</td></tr>`).join('') + '</tbody>';
      $('#testSum').textContent = `Running ${i} of ${n}…`;
      return new Promise(r2 => setTimeout(r2, 0));
    });
    const f = res.filter(r => !r.pass).length;
    $('#testSum').innerHTML = f ? `<span class="failc">${f} of ${res.length} failed</span>` : `<span class="pass">All ${res.length} passed</span>`;
    btn.disabled = false;
    return res;
  }

  /* ---------- headless hooks: ?selftest runs the suite; ?e2e=<url> analyses a CSV ---------- */
  async function headless() {
    const q = new URLSearchParams(location.search), out = document.createElement('pre');
    out.id = 'selftest-out'; out.hidden = true;
    if (q.get('ui')) {
      // drives the real UI: load a CSV, render every tab, report errors and element counts
      const errs = [];
      window.addEventListener('error', e => errs.push(String(e.message)));
      const ce = console.error; console.error = (...a) => { errs.push(a.map(String).join(' ')); ce.apply(console, a); };
      try {
        $('#trees').value = q.get('trees') || '50';
        const text = await (await fetch(q.get('ui'))).text();
        await EW.run([text], { name: 'energydata_complete.csv', sample: false, when: Date.now() });
        for (const t of ['overview', 'predictions', 'watchdog', 'optimizer', 'lab']) { EW.showTab(t); await new Promise(r => setTimeout(r, 50)); }
        EW.playReplay(true); await new Promise(r => setTimeout(r, 400)); EW.playReplay(false);
        $('#invAdd').click(); $('#invAdd').click();
        const c = s => document.querySelectorAll(s).length;
        out.textContent = JSON.stringify({
          errors: errs, err: $('#err').hidden ? '' : $('#err').textContent, stored: !!localStorage.getItem('ew2:run'),
          counts: { ovKpis: c('#ovKpis .kpi'), mtableRows: c('#mtable tbody tr'), ivRows: c('#ivTable tbody tr'), events: c('#events .ev'), bgKpis: c('#bgKpis .kpi'), bgAlerts: c('#bgAlerts .alert'), readout: c('#readout .kpi'), invRows: c('#invTable tbody tr'), tariffs: c('#tfTable tbody tr'), claims: c('#claims tbody tr'), shiftRows: c('#shiftTable tbody tr'), svgs: c('svg') },
          texts: { headline: $('#headline').textContent, shift: $('#shiftAlert').hidden ? '' : $('#shiftAlert').textContent, ivHead: $('#ivHead').textContent, anHead: $('#anHead').textContent, bgAlerts: $('#bgAlerts').textContent, cliff: $('#cliff').textContent, shiftHead: $('#shiftHead').textContent, rClock: $('#rClock').textContent }
        });
      } catch (e) { out.textContent = JSON.stringify({ fatal: String(e && e.stack || e), errors: errs }); }
      document.body.appendChild(out); document.title = 'SELFTEST DONE';
    } else if (q.has('selftest')) {
      const res = await window.WatchdogTests.run();
      out.textContent = JSON.stringify(res); document.body.appendChild(out); document.title = 'SELFTEST DONE';
    } else if (q.get('e2e')) {
      try {
        const text = await (await fetch(q.get('e2e'))).text(), t0 = performance.now();
        const R = await E.analyze([text], { nTrees: +(q.get('trees') || 100), randomCheck: q.get('random') !== '0', calDays: q.get('cal') ? +q.get('cal') : undefined });
        const M = R.models, keys = ['baseline', 'yesterday', 'clim', 'full', 'nolag'];
        const Z = R.series, dg = { n: 0, y: 0, p: 0, e: 0 };
        Z.seg.forEach((s, i) => { if (s === 2 && Z.p[i] != null) { dg.n++; dg.y += Z.y[i]; dg.p += Z.p[i]; dg.e += Z.e[i]; } });
        out.textContent = JSON.stringify({
          seconds: (performance.now() - t0) / 1000, setup: R.setup, testMeans: { y: dg.y / dg.n, full: dg.p / dg.n, nolag: dg.e / dg.n },
          models: Object.fromEntries(keys.map(k => [k, { r2: M[k].all.r2, mae: M[k].all.mae, rmse: M[k].all.rmse, n: M[k].all.n, ci: R.ci[k] }])),
          skillFull: M.skillFull, skillFullCI: R.ci.skillFull, skillNoLag: M.skillNoLag, random: R.randomCheck && R.randomCheck.all.r2,
          coverage: { c80: R.intervals.coverage[0.8].block.coverage, c95: R.intervals.coverage[0.95].block.coverage, g95: R.intervals.coverage[0.95].global.coverage, byBlock95: R.intervals.coverage[0.95].block.byBlock },
          anomalies: { rate95: R.anomalies.rate95, rate99: R.anomalies.rate99, rateGlobal95: R.anomalies.rateGlobal95, events: R.anomalies.events.length },
          importance: { full: R.importance.full.groups, nolag: R.importance.nolag.groups }, jsonBytes: JSON.stringify(R).length
        });
      } catch (e) { out.textContent = JSON.stringify({ error: String(e && e.stack || e) }); }
      document.body.appendChild(out); document.title = 'SELFTEST DONE';
    }
  }

  function init() { claims(); $('#runTests').addEventListener('click', runTests); }
  S.renderers.push({ init, render });
  EW.headless = headless;
})();
