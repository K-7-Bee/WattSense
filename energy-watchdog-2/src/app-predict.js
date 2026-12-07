/* Energy Watchdog 2.0 UI, part 2: historical replay and the Predictions tab. */
(function () {
  'use strict';
  const { E, S, $, esc, ok, num, pct, r2s, day, hhmm, when, DN, DAY, STEP, axis, chart, svg, kpi, BADGE } = EW;
  const SEGN = { '-1': 'not modelled', 0: 'training period', 1: 'calibration period', 2: 'test period' };
  const RP = { cursor: 0, timer: null, acc: 0, show: { y: true, p: true, band: true, e: false }, listeners: [] };
  EW.replay = RP;
  let weekIdx = 0;
  const show = { y: true, full: true, base: true, nolag: false, band: false };
  const SER = [['y', 'Actual', 'var(--ink)'], ['full', 'Forest with recent use', 'var(--acc)'], ['base', 'Copy last reading', 'var(--muted)'], ['nolag', 'Forest without recent use', 'var(--blue)'], ['band', '95% interval', 'var(--acc-soft)']];

  /* ---------- helpers on the stored series ---------- */
  const ser = () => S.R.series;
  function idxAt(ms) {
    const t = ser().t; let lo = 0, hi = t.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (t[mid] < ms) lo = mid + 1; else hi = mid; }
    return lo;
  }
  function band(i, L) {
    const Z = ser(); if (Z.p[i] == null) return null;
    return E.intervalAt(S.R.intervals, L, Z.p[i], Z.t[i], 'block');
  }
  function flagAt(i) {
    const Z = ser(); if (Z.e[i] == null || Z.seg[i] < 1) return null;
    const h = new Date(Z.t[i]).getUTCHours(), thr = S.R.anomalies.thr['0.05'] || S.R.anomalies.thr[0.05];
    return { ex: Z.y[i] - Z.e[i], thr: thr[h], flag: Z.y[i] - Z.e[i] > thr[h] };
  }
  EW.flagAt = flagAt; EW.idxAt = idxAt;

  /* ---------- replay ---------- */
  function setCursor(i, fromSlider) {
    const n = ser().t.length;
    RP.cursor = Math.max(0, Math.min(n - 1, i | 0));
    if (!fromSlider) $('#rSlider').value = RP.cursor;
    renderReplay();
    RP.listeners.forEach(f => f(RP.cursor));
  }
  EW.setCursor = setCursor;
  function play(on) {
    if (on && !RP.timer) {
      if (RP.cursor >= ser().t.length - 1) setCursor(idxAt(S.R.setup.testStart));
      RP.acc = 0;
      RP.timer = setInterval(() => {
        RP.acc += +$('#rSpeed').value / 10;
        const k = Math.floor(RP.acc);
        if (k > 0) { RP.acc -= k; setCursor(RP.cursor + k); }
        if (RP.cursor >= ser().t.length - 1) play(false);
      }, 100);
    } else if (!on && RP.timer) { clearInterval(RP.timer); RP.timer = null; }
    $('#rPlay').textContent = RP.timer ? '❚❚ Pause' : '▶ Play';
    $('#rPlay').setAttribute('aria-label', RP.timer ? 'Pause' : 'Play');
  }
  EW.playReplay = play;

  function renderReplay() {
    if (!S.R) return;
    const Z = ser(), i = RP.cursor, t = Z.t[i], seg = Z.seg[i];
    $('#rClock').textContent = when(t) + ' ' + new Date(t).getUTCFullYear();
    $('#rSeg').textContent = SEGN[seg]; $('#rSeg').className = 'pill s' + Math.max(0, seg);
    const iso = new Date(t).toISOString().slice(0, 16);
    if (document.activeElement !== $('#rWhen')) $('#rWhen').value = iso;
    // KPIs
    const nxt = i + 1 < Z.t.length && Z.t[i + 1] - t === STEP ? i + 1 : -1;
    const fc = nxt >= 0 && Z.p[nxt] != null ? Z.p[nxt] : null;
    const b80 = fc != null ? band(nxt, 0.8) : null, b95 = fc != null ? band(nxt, 0.95) : null;
    const fl = flagAt(i);
    let todayWh = 0; const d0 = Math.floor(t / DAY) * DAY;
    for (let k = i; k >= 0 && Z.t[k] >= d0; k--) todayWh += Z.y[k];
    const fcNote = fc == null ? (seg === 0 ? 'no out-of-sample forecast in the training period' : 'no forecast for the next step') : `80%: ${num(b80[0])}–${num(b80[1])} · 95%: ${num(b95[0])}–${num(b95[1])} Wh`;
    $('#rKpis').innerHTML = [
      kpi(`${num(Z.y[i])} Wh`, 'Reading now', `about ${num(Z.y[i] * 6)} W average over 10 min`, '', BADGE.meas),
      kpi(fc == null ? '–' : `${num(fc)} Wh`, `Forecast for ${hhmm(t + STEP)}`, fcNote, 'lead'),
      kpi(Z.e[i] == null ? '–' : `${num(Z.e[i])} Wh`, 'Expected for this hour', fl ? `${fl.ex >= 0 ? '+' : ''}${num(fl.ex)} Wh vs expected; line +${num(fl.thr)}` : 'available in calibration and test'),
      kpi(fl == null ? '–' : fl.flag ? 'Unusual' : 'Normal', 'Watchdog status', fl && fl.flag ? 'above the hour-specific 95% line' : 'within the hour-specific line', fl && fl.flag ? 'warn' : fl ? 'good' : ''),
      kpi(`${num(todayWh / 1000, 2)} kWh`, 'Today so far', 'appliances, since 00:00')
    ].join('');
    chart($('#rFig'), drawReplay);
  }

  function drawReplay(el) {
    const W = el.clientWidth, H = el.clientHeight; if (!W || !S.R) return;
    const Z = ser(), i = RP.cursor, tC = Z.t[i], t0 = tC - DAY, t1 = tC + 2 * STEP;
    const lo = idxAt(t0), m = { l: 44, r: 10, t: 10, b: 24 };
    const hiIdx = Math.min(Z.t.length - 1, i + 1);
    let vmax = 0;
    for (let k = lo; k <= hiIdx; k++) {
      if (k <= i) vmax = Math.max(vmax, Z.y[k]);
      if (RP.show.p && Z.p[k] != null) { const b = RP.show.band ? band(k, 0.95) : [0, Z.p[k]]; vmax = Math.max(vmax, b[1]); }
    }
    const ax = axis(vmax || 100, 4);
    const x = t => m.l + (t - t0) / (t1 - t0) * (W - m.l - m.r), y = v => H - m.b - Math.min(v, ax.max) / ax.max * (H - m.t - m.b);
    let s = '';
    ax.t.forEach(v => { s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${m.l - 5}" y="${y(v) + 4}" text-anchor="end">${num(v)}</text>`; });
    for (let h = Math.ceil(t0 / (3 * 3600000)) * 3 * 3600000; h <= t1; h += 3 * 3600000) s += `<text x="${x(h)}" y="${H - 6}" text-anchor="middle">${hhmm(h)}</text>`;
    const path = (get, upto) => { let p = '', prev = null; for (let k = lo; k <= upto; k++) { const v = get(k); if (v == null || !ok(v)) { prev = null; continue; } p += (prev !== null && Z.t[k] - prev <= STEP ? 'L' : 'M') + x(Z.t[k]).toFixed(1) + ' ' + y(v).toFixed(1); prev = Z.t[k]; } return p; };
    if (RP.show.p && RP.show.band) {
      [[0.95, '.22'], [0.8, '.35']].forEach(([L, op]) => {
        let top = [], bot = [];
        const flush = () => { if (top.length > 1) s += `<path d="M${top.join('L')}L${bot.reverse().join('L')}Z" fill="var(--acc)" fill-opacity="${op}" stroke="none"/>`; top = []; bot = []; };
        let prev = null;
        for (let k = lo; k <= hiIdx; k++) {
          const b = band(k, L);
          if (!b || (prev !== null && Z.t[k] - prev > STEP)) flush();
          if (b) { top.push(`${x(Z.t[k]).toFixed(1)} ${y(b[1]).toFixed(1)}`); bot.push(`${x(Z.t[k]).toFixed(1)} ${y(b[0]).toFixed(1)}`); prev = Z.t[k]; }
        }
        flush();
      });
    }
    if (RP.show.e) s += `<path d="${path(k => Z.e[k], i)}" fill="none" stroke="var(--blue)" stroke-width="1.3" stroke-dasharray="5 3"/>`;
    if (RP.show.y) s += `<path d="${path(k => Z.y[k], i)}" fill="none" stroke="var(--ink)" stroke-width="1.3"/>`;
    if (RP.show.p) s += `<path d="${path(k => Z.p[k], hiIdx)}" fill="none" stroke="var(--acc)" stroke-width="1.8"/>`;
    for (let k = lo; k <= i; k++) { const f = flagAt(k); if (f && f.flag) s += `<circle cx="${x(Z.t[k]).toFixed(1)}" cy="${y(Z.y[k]).toFixed(1)}" r="3.5" fill="none" stroke="var(--red)" stroke-width="1.6"><title>${when(Z.t[k])}: unusual for its hour</title></circle>`; }
    s += `<line x1="${x(tC)}" x2="${x(tC)}" y1="${m.t}" y2="${H - m.b}" stroke="var(--ink)" stroke-dasharray="3 3"/><text class="dark" x="${x(tC) - 4}" y="${m.t + 10}" text-anchor="end">now</text>`;
    if (Z.seg[i] === 0) s += `<text x="${(m.l + W) / 2}" y="${m.t + 28}" text-anchor="middle">Training period: no out-of-sample forecasts</text>`;
    svg(el, W, H, s, `Replay: last 24 hours to ${when(tC)}`);
  }

  function renderTimeline() {
    const Z = ser(), n = Z.t.length, St = S.R.setup;
    const share = (a, b) => (idxAt(b) - idxAt(a)) / n * 100;
    $('#rTimeline').innerHTML = `<i style="width:${share(Z.t[0], St.calStart)}%;background:var(--line)"></i><i style="width:${share(St.calStart, St.testStart)}%;background:var(--blue);opacity:.6"></i><i style="flex:1;background:var(--green);opacity:.6"></i>`;
  }

  /* ---------- models ---------- */
  function testRows() {
    if (S._testRows && S._testRowsFor === S.R) return S._testRows;
    const Z = ser(), rows = [];
    for (let k = 0; k < Z.t.length; k++) if (Z.seg[k] === 2) {
      const b = band(k, 0.95);
      rows.push({ t: Z.t[k], y: Z.y[k], full: Z.p[k], nolag: Z.e[k], base: k > 0 && Z.t[k] - Z.t[k - 1] === STEP ? Z.y[k - 1] : null, lo: b ? b[0] : null, hi: b ? b[1] : null });
    }
    S._testRows = rows; S._testRowsFor = S.R;
    return rows;
  }
  function weeks() {
    const St = S.R.setup, s0 = Math.floor(St.testStart / DAY) * DAY, out = [];
    for (let s = s0; s <= St.testEnd; s += 7 * DAY) out.push({ s, e: s + 7 * DAY });
    return out;
  }
  function renderModels() {
    const R = S.R, M = R.models, St = R.setup;
    $('#modelNote').textContent = `Trained on ${day(St.trainStart)}–${day(St.trainEnd)} (${num(St.trainN)} readings), calibrated on ${day(St.calStart)}–${day(St.calEnd)}, tested on ${day(St.testStart)}–${day(St.testEnd)}. Each forecast uses only readings up to 10 minutes before its target plus the clock. Every model is scored on the same ${num(St.commonN)} of ${num(St.testN)} test readings (those where all baselines exist). Skill = 1 − RMSE ÷ RMSE of copying the last reading. Spikes: readings above ${num(St.spikeCut)} Wh, the top 10% of training readings.`;
    const rows = [['Copy last reading', 'baseline', 'var(--muted)'], ['Same time yesterday', 'yesterday', 'var(--line)'], ['Weekly profile', 'clim', 'var(--amber)'], ['Forest with recent use', 'full', 'var(--acc)'], ['Forest without recent use', 'nolag', 'var(--blue)']];
    const cols = ['R²', '95% range', 'MAE', 'RMSE', 'Bias', 'Skill', 'Spikes MAE', 'Quiet MAE', 'n'];
    const baseRmse = M.baseline.all.rmse;
    $('#mtable').innerHTML = `<thead><tr><th>Model</th>${cols.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>` + rows.map(([label, key, c]) => {
      const m = M[key], ci = R.ci[key];
      const v = [r2s(m.all.r2), ci ? `${r2s(ci[0])} to ${r2s(ci[1])}` : '–', num(m.all.mae, 1), num(m.all.rmse, 1), ok(m.all.bias) ? (m.all.bias >= 0 ? '+' : '') + num(m.all.bias, 1) : '–', key === 'baseline' ? '0%' : pct(1 - m.all.rmse / baseRmse), num(m.spike.mae, 1), num(m.quiet.mae, 1), num(m.all.n)];
      return `<tr class="${key === 'full' ? 'hl' : ''}"><td><span class="sw" style="background:${c}"></span>${label}</td>${v.map((x, i) => `<td data-l="${cols[i]}">${x}</td>`).join('')}</tr>`;
    }).join('') + '</tbody>';
    const better = M.full.spike.mae < M.baseline.spike.mae, quietB = M.full.quiet.mae < M.baseline.quiet.mae;
    $('#ciNote').textContent = `Errors in Wh per 10 minutes; bias is the mean of prediction − actual (positive = over-predicts). 95% ranges from resampling whole test days 500 times. Forest skill vs copying: ${pct(M.skillFull)} (95% range ${pct(R.ci.skillFull[0])} to ${pct(R.ci.skillFull[1])}). On spikes the forest is ${better ? 'better' : 'worse'} than copying (${num(M.full.spike.mae, 1)} vs ${num(M.baseline.spike.mae, 1)} Wh); in quiet periods it is ${quietB ? 'better' : 'worse'} (${num(M.full.quiet.mae, 1)} vs ${num(M.baseline.quiet.mae, 1)} Wh).`;
    $('#wtable').innerHTML = '<thead><tr><th>Week from</th><th>Copy last</th><th>Yesterday</th><th>Weekly</th><th>Forest</th><th>No recent use</th></tr></thead><tbody>' +
      R.weeks.map(w => `<tr><td>${day(w.start)}</td><td>${r2s(w.baseline)}</td><td>${r2s(w.yesterday)}</td><td>${r2s(w.clim)}</td><td>${r2s(w.full)}</td><td>${r2s(w.nolag)}</td></tr>`).join('') + '</tbody>';
    const W = weeks(); if (weekIdx >= W.length) weekIdx = 0;
    $('#weekBtns').innerHTML = W.map((w, i) => `<button data-w="${i}" aria-pressed="${i === weekIdx}">${day(w.s)}</button>`).join('');
    $('#legend').innerHTML = SER.map(([k, l, c]) => `<button class="tog" data-k="${k}" aria-pressed="${show[k]}"><i style="background:${c}"></i>${l}</button>`).join('');
    chart($('#weekFig'), drawWeek);
  }
  function drawWeek(el) {
    const W = el.clientWidth, H = el.clientHeight; if (!W || !S.R) return;
    const wk = weeks()[weekIdx], rows = testRows().filter(r => r.t >= wk.s && r.t < wk.e);
    const m = { l: 44, r: 8, t: 8, b: 24 };
    const keys = [['base', 'var(--muted)', '4 3', 1.2], ['nolag', 'var(--blue)', '', 1.4], ['y', 'var(--ink)', '', 1.1], ['full', 'var(--acc)', '', 1.7]];
    let vmax = 0;
    rows.forEach(r => { keys.forEach(([k]) => { if (show[k] && r[k] > vmax) vmax = r[k]; }); if (show.band && r.hi > vmax) vmax = r.hi; });
    const ax = axis(vmax);
    const x = t => m.l + (t - wk.s) / (wk.e - wk.s) * (W - m.l - m.r), y = v => H - m.b - v / ax.max * (H - m.t - m.b);
    let s = '';
    ax.t.forEach(v => { s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${m.l - 5}" y="${y(v) + 4}" text-anchor="end">${num(v)}</text>`; });
    for (let d = wk.s, i = 0; d < wk.e; d += DAY, i++) {
      const X = x(d);
      s += `<line x1="${X}" x2="${X}" y1="${m.t}" y2="${H - m.b}" stroke="var(--line)" stroke-dasharray="2 4"/>`;
      if (W > 560 || i % 2 === 0) s += `<text x="${X + 4}" y="${H - 7}">${DN[new Date(d).getUTCDay()]} ${new Date(d).getUTCDate()}</text>`;
    }
    if (show.band) {
      let top = [], bot = [], prev = null;
      const flush = () => { if (top.length > 1) s += `<path d="M${top.join('L')}L${bot.reverse().join('L')}Z" fill="var(--acc)" fill-opacity=".2"/>`; top = []; bot = []; };
      rows.forEach(r => { if (r.lo == null || (prev !== null && r.t - prev > STEP)) flush(); if (r.lo != null) { top.push(`${x(r.t).toFixed(1)} ${y(r.hi).toFixed(1)}`); bot.push(`${x(r.t).toFixed(1)} ${y(r.lo).toFixed(1)}`); prev = r.t; } });
      flush();
    }
    keys.forEach(([k, c, dash, w]) => {
      if (!show[k]) return;
      let p = '', prev = null;
      rows.forEach(r => { const v = r[k]; if (v == null || !ok(v)) { prev = null; return; } p += (prev !== null && r.t - prev <= STEP ? 'L' : 'M') + x(r.t).toFixed(1) + ' ' + y(v).toFixed(1); prev = r.t; });
      s += `<path d="${p}" fill="none" stroke="${c}" stroke-width="${w}"${dash ? ` stroke-dasharray="${dash}"` : ''} stroke-linejoin="round"/>`;
    });
    if (!rows.length) s += `<text x="${W / 2}" y="${H / 2}" text-anchor="middle">No test readings this week</text>`;
    svg(el, W, H, s, `Actual and predicted appliance use, week of ${day(wk.s)}`);
  }

  /* ---------- intervals ---------- */
  function renderIntervals() {
    const I = S.R.intervals, C = I.coverage;
    const c95 = C[0.95].block.coverage;
    $('#ivHead').textContent = `The 95% interval covered ${pct(c95, 1)} of test readings`;
    $('#ivNote').textContent = `Split-conformal intervals around the forest forecast: the half-width is a conservative quantile of absolute errors on the ${num(I.nCal)} calibration readings (never used for training or testing), set separately for each 4-hour block of the day so evenings get wider intervals than nights. Coverage is then counted on the test month. Conformal coverage is guaranteed only if errors behave the same in calibration and test; a month later the house may behave differently, which is what this table checks.`;
    const rows = [];
    I.levels.forEach(L => ['block', 'global'].forEach(mode => {
      const c = C[L][mode];
      rows.push(`<tr class="${mode === 'block' && L === 0.95 ? 'hl' : ''}"><td>${pct(L)} ${mode === 'block' ? 'by 4-hour block' : 'one width for all hours'}</td><td>${pct(c.coverage, 1)}</td><td>${num((c.coverage - L) * 100, 1)} pts</td><td>${num(c.meanWidth)}</td><td>${num(c.n)}</td></tr>`);
    }));
    $('#ivTable').innerHTML = '<thead><tr><th>Interval</th><th>Coverage</th><th>vs nominal</th><th>Mean width (Wh)</th><th>n</th></tr></thead><tbody>' + rows.join('') + '</tbody>';
    $('#ivLegend').innerHTML = `<span class="tog"><i style="background:var(--acc)"></i>By 4-hour block</span><span class="tog"><i style="background:var(--muted)"></i>One width</span>`;
    chart($('#ivFig'), drawIv);
  }
  function drawIv(el) {
    const W = el.clientWidth, H = el.clientHeight; if (!W || !S.R) return;
    const C = S.R.intervals.coverage[0.95], B = S.R.intervals.blocks, m = { l: 40, r: 8, t: 10, b: 24 };
    const lo = Math.min(0.6, ...C.block.byBlock.filter(ok), ...C.global.byBlock.filter(ok));
    const y = v => H - m.b - (v - lo) / (1 - lo) * (H - m.t - m.b), bw = (W - m.l - m.r) / B;
    let s = '';
    [lo, (lo + 1) / 2, 1].forEach(v => { s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${m.l - 5}" y="${y(v) + 4}" text-anchor="end">${pct(v)}</text>`; });
    for (let b = 0; b < B; b++) {
      const x0 = m.l + b * bw, w = bw * 0.36;
      [[C.block.byBlock[b], 'var(--acc)', 0.1], [C.global.byBlock[b], 'var(--muted)', 0.52]].forEach(([v, c, off]) => {
        if (ok(v)) s += `<rect x="${(x0 + bw * off).toFixed(1)}" y="${y(v).toFixed(1)}" width="${w.toFixed(1)}" height="${(y(lo) - y(v)).toFixed(1)}" fill="${c}"><title>${pct(v, 1)}</title></rect>`;
      });
      s += `<text x="${x0 + bw / 2}" y="${H - 6}" text-anchor="middle">${String(b * 24 / B).padStart(2, '0')}–${String((b + 1) * 24 / B).padStart(2, '0')}</text>`;
    }
    s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(0.95)}" y2="${y(0.95)}" stroke="var(--ink)" stroke-width="1.5" stroke-dasharray="5 3"/><text class="dark" x="${W - m.r}" y="${y(0.95) - 5}" text-anchor="end">nominal 95%</text>`;
    svg(el, W, H, s, 'Coverage of the 95% interval by time of day, test month');
  }

  /* ---------- wiring ---------- */
  function init() {
    $('#rPlay').addEventListener('click', () => play(!RP.timer));
    $('#rBack').addEventListener('click', () => setCursor(RP.cursor - 6));
    $('#rFwd').addEventListener('click', () => setCursor(RP.cursor + 6));
    $('#rTest').addEventListener('click', () => setCursor(idxAt(S.R.setup.testStart) + 143));
    $('#rSlider').addEventListener('input', e => setCursor(+e.target.value, true));
    $('#rWhen').addEventListener('change', e => { const ms = Date.parse(e.target.value + ':00Z'); if (ok(ms)) setCursor(idxAt(ms)); });
    $('#rLegend').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; RP.show[b.dataset.k] = !RP.show[b.dataset.k]; b.setAttribute('aria-pressed', RP.show[b.dataset.k]); chart($('#rFig'), drawReplay); });
    $('#weekBtns').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; weekIdx = +b.dataset.w; renderModels(); });
    $('#legend').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; show[b.dataset.k] = !show[b.dataset.k]; renderModels(); });
    $('#rLegend').innerHTML = [['y', 'Actual', 'var(--ink)'], ['p', 'Forecast', 'var(--acc)'], ['band', '80/95% interval', 'var(--acc-soft)'], ['e', 'Expected for the hour', 'var(--blue)']]
      .map(([k, l, c]) => `<button class="tog" data-k="${k}" aria-pressed="${RP.show[k]}"><i style="background:${c}"></i>${l}</button>`).join('');
    document.addEventListener('visibilitychange', () => { if (document.hidden) play(false); });
  }
  function render() {
    play(false);
    S._testRows = null;
    const n = ser().t.length;
    $('#rSlider').max = n - 1;
    renderTimeline();
    renderModels(); renderIntervals();
    setCursor(Math.min(n - 1, idxAt(S.R.setup.testStart) + 143));
  }
  S.renderers.push({ init, render });
})();
