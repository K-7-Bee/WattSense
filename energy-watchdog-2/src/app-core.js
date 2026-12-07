/* Energy Watchdog 2.0 UI, part 1: shared state and helpers, tabs, theme,
   presentation mode, loading, persistence, Overview. */
window.EW = (function () {
  'use strict';
  const E = window.EnergyEngine;
  const MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const DAY = 86400000, STEP = 600000;
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ok = x => typeof x === 'number' && Number.isFinite(x);
  const num = (x, d = 0) => ok(x) ? x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–';
  const pct = (x, d = 0) => ok(x) ? num(x * 100, d) + '%' : '–';
  const r2s = x => ok(x) ? x.toFixed(2) : '–';
  const day = ms => { const d = new Date(ms); return MN[d.getUTCMonth()] + ' ' + d.getUTCDate(); };
  const dayY = ms => day(ms) + ', ' + new Date(ms).getUTCFullYear();
  const hhmm = ms => { const d = new Date(ms); return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0'); };
  const when = ms => DN[new Date(ms).getUTCDay()] + ' ' + day(ms) + ', ' + hhmm(ms);
  const H2 = h => String(h).padStart(2, '0') + ':00';

  /* ---------- storage (may be unavailable in sandboxed frames) ---------- */
  const store = {
    get(k, def) { try { const v = localStorage.getItem('ew2:' + k); return v == null ? def : JSON.parse(v); } catch (e) { return def; } },
    set(k, v) { try { localStorage.setItem('ew2:' + k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  };

  /* ---------- charts ---------- */
  function axis(vmax, n = 4, vmin = 0) {
    const span = (vmax - vmin) > 0 ? vmax - vmin : 1, raw = span / n, p = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map(m => m * p).find(s => s >= raw);
    const min = Math.floor(vmin / step) * step, max = Math.ceil(vmax / step) * step || step, t = [];
    for (let v = min; v <= max + 1e-9; v += step) t.push(+v.toFixed(6));
    return { min, max, t };
  }
  function chart(el, draw) {
    if (!el) return;
    el._draw = draw;
    if (!el._ro) { el._ro = new ResizeObserver(() => { if (el._draw) el._draw(el); }); el._ro.observe(el); }
    draw(el);
  }
  const svg = (el, W, H, body, label) => { el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}"><title>${esc(label)}</title>${body}</svg>`; };
  const kpi = (v, k, s, cls = '', badge = '') => `<div class="kpi ${cls}"><div class="k"><span>${k}</span>${badge}</div><div class="v">${v}</div>${s ? `<div class="s">${s}</div>` : ''}</div>`;
  const BADGE = {
    meas: '<span class="b b-meas">Measured</span>', sim: '<span class="b b-sim">Simulated</span>', prop: '<span class="b b-prop">Proposed</span>',
    impl: '<span class="b b-impl">Implemented</span>', lit: '<span class="b b-lit">Literature</span>', user: '<span class="b b-user">User label</span>'
  };

  const S = { R: null, META: null, renderers: [], tariffs: null, tab: 'overview' };
  const ROOMS = ['kitchen', 'living room', 'laundry', 'office', 'bathroom', 'outside north wall', 'ironing room', 'teenager room', 'parents room'];
  const AIRPORT = { T_out: 'airport temperature', Press_mm_hg: 'airport pressure', RH_out: 'airport humidity', Windspeed: 'wind speed', Visibility: 'visibility', Tdewpoint: 'dew point' };
  function featLabel(nm) {
    let m = /^T(\d)$/.exec(nm); if (m) return `${nm} (${ROOMS[m[1] - 1]} temperature)`;
    m = /^RH_(\d)$/.exec(nm); if (m) return `${nm} (${ROOMS[m[1] - 1]} humidity)`;
    return AIRPORT[nm] ? `${nm} (${AIRPORT[nm]})` : nm;
  }
  /* Returns the shifted inputs worth warning about (test month vs training). */
  function shiftWarnings() {
    const sh = S.R && S.R.shift; if (!sh) return [];
    return sh.test.filter(f => f.outside >= 0.2 || Math.abs(f.shiftSD) >= 1.5);
  }

  /* ---------- tariffs held in the browser ---------- */
  function loadTariffs() {
    const saved = store.get('tariffs', null);
    S.tariffs = Array.isArray(saved) && saved.length ? saved : JSON.parse(JSON.stringify(E.DEFAULT_TARIFFS));
  }
  function saveTariffs() { store.set('tariffs', S.tariffs); }
  const tariffById = id => S.tariffs.find(t => t.id === id) || S.tariffs[0];
  const money = (cfg, v) => ok(v) ? (cfg.symbol || '') + num(v, cfg.decimals || 0) : '–';
  function fillTariffSelect(sel, value) {
    const cur = value || sel.value;
    sel.innerHTML = S.tariffs.map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
    if (S.tariffs.some(t => t.id === cur)) sel.value = cur;
  }

  /* ---------- tabs ---------- */
  const TABS = ['overview', 'predictions', 'watchdog', 'optimizer', 'lab'];
  function showTab(name, focus) {
    if (TABS.indexOf(name) < 0) name = 'overview';
    S.tab = name;
    TABS.forEach(t => {
      const b = $('#tab-' + t), v = $('#view-' + t), on = t === name;
      b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; v.hidden = !on;
    });
    if (focus) $('#tab-' + name).focus();
    if (location.hash !== '#' + name) history.replaceState(null, '', '#' + name);
    $('#presPos').textContent = `${TABS.indexOf(name) + 1} / ${TABS.length}`;
    window.scrollTo({ top: 0 });
  }
  function stepTab(d) { showTab(TABS[(TABS.indexOf(S.tab) + d + TABS.length) % TABS.length], false); }
  $('.tabs').addEventListener('click', e => { const b = e.target.closest('.tab'); if (b) showTab(b.id.slice(4)); });
  $('.tabs').addEventListener('keydown', e => {
    const i = TABS.indexOf(S.tab);
    let n = null;
    if (e.key === 'ArrowRight') n = (i + 1) % TABS.length;
    else if (e.key === 'ArrowLeft') n = (i - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') n = 0; else if (e.key === 'End') n = TABS.length - 1;
    if (n !== null) { e.preventDefault(); showTab(TABS[n], true); }
  });
  window.addEventListener('hashchange', () => showTab(location.hash.slice(1)));

  /* ---------- theme ---------- */
  const THEMES = ['auto', 'light', 'dark'];
  function applyTheme(t) {
    if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.dataset.theme = t;
    $('#themeBtn').textContent = 'Theme: ' + t; $('#themeBtn').setAttribute('aria-label', 'Theme: ' + t + '. Click to change.');
    store.set('theme', t);
    S.renderers.forEach(r => r.redraw && r.redraw());
  }
  $('#themeBtn').addEventListener('click', () => applyTheme(THEMES[(THEMES.indexOf(store.get('theme', 'auto')) + 1) % 3]));

  /* ---------- presentation mode ---------- */
  function setPresent(on) {
    document.body.classList.toggle('present', on);
    $('#presentBtn').setAttribute('aria-pressed', on);
    if (on && document.documentElement.requestFullscreen && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
    if (!on && document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
  }
  $('#presentBtn').addEventListener('click', () => setPresent(!document.body.classList.contains('present')));
  $('#presExit').addEventListener('click', () => setPresent(false));
  $('#presPrev').addEventListener('click', () => stepTab(-1));
  $('#presNext').addEventListener('click', () => stepTab(1));
  document.addEventListener('keydown', e => {
    const typing = /INPUT|TEXTAREA|SELECT/.test((e.target || {}).tagName || '') || (e.target && e.target.isContentEditable);
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    const pres = document.body.classList.contains('present');
    if (e.key === 'p' || e.key === 'P') { setPresent(!pres); e.preventDefault(); }
    else if (pres && (e.key === 'ArrowRight' || e.key === 'PageDown') && !e.target.closest('.tabs')) { stepTab(1); e.preventDefault(); }
    else if (pres && (e.key === 'ArrowLeft' || e.key === 'PageUp') && !e.target.closest('.tabs')) { stepTab(-1); e.preventDefault(); }
    else if (pres && e.key === 'Escape') setPresent(false);
    else if (/^[1-5]$/.test(e.key)) showTab(TABS[+e.key - 1]);
  });
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && document.body.classList.contains('present')) document.body.classList.remove('present'), $('#presentBtn').setAttribute('aria-pressed', false); });

  /* ---------- loading and running ---------- */
  function setBusy(b) { ['#file', '#sample', '#trees', '#rcheck'].forEach(s => { $(s).disabled = b; }); $('#prog').hidden = !b && !$('#pmsg').textContent; }
  function fail(msg) { const e = $('#err'); e.textContent = msg; e.hidden = false; }

  async function run(texts, meta) {
    $('#err').hidden = true; $('#pmsg').textContent = 'Starting'; $('#pbar').style.width = '0%';
    setBusy(true);
    try {
      const opt = { nTrees: +$('#trees').value, randomCheck: $('#rcheck').checked };
      const t0 = performance.now();
      const res = await E.analyze(texts, opt, (msg, p) => {
        $('#pmsg').textContent = msg; $('#pbar').style.width = (p * 100).toFixed(1) + '%';
        return new Promise(r => setTimeout(r, 0));
      });
      meta.seconds = (performance.now() - t0) / 1000;
      S.R = res; S.META = meta;
      $('#pmsg').textContent = `Finished in ${num(meta.seconds, 1)} s.`;
      const saved = store.set('run', { meta, R: res });
      if (!saved) $('#pmsg').textContent += ' (Could not save this run in the browser; it will be lost on reload.)';
      renderAll();
    } catch (e) {
      fail(e && e.message ? e.message : String(e));
    } finally { setBusy(false); }
  }
  async function handleFiles(list) {
    const files = [...list];
    if (!files.length) return;
    try {
      const texts = await Promise.all(files.map(f => f.text()));
      run(texts, { name: files.map(f => f.name).join(' + '), sample: false, when: Date.now() });
    } catch (e) { fail('Could not read that file: ' + (e.message || e)); }
  }
  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, () => drop.classList.remove('over')));
  drop.addEventListener('drop', e => { e.preventDefault(); handleFiles(e.dataTransfer.files); });
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', e => e.preventDefault());
  $('#file').addEventListener('change', e => { handleFiles(e.target.files); e.target.value = ''; });
  $('#sample').addEventListener('click', () => {
    $('#pmsg').textContent = 'Making synthetic practice data'; $('#prog').hidden = false;
    setTimeout(() => run([E.makeSample()], { name: 'Synthetic practice data', sample: true, when: Date.now() }), 30);
  });

  function renderAll() {
    if (!S.R) return;
    document.body.classList.add('loaded');
    $('#sampleBanner').hidden = !S.META.sample;
    S.renderers.forEach(r => { try { r.render(); } catch (e) { console.error(e); } });
  }

  /* ---------- Overview ---------- */
  function renderOverview() {
    const R = S.R, P = R.patterns, M = R.models, St = R.setup, I = R.intervals;
    $('#emptySteps').hidden = true; $('#ovResults').hidden = false; $('#copyRow').hidden = false;
    const full = M.full.all.r2, nol = M.nolag.all.r2, base = M.baseline.all.r2;
    let head;
    if (!(M.skillFull > 0.02)) head = 'The forest does not clearly beat “copy the last reading”';
    else if (full - nol > nol) head = 'The forest beats “copy the last reading”, and most of its accuracy comes from recent use';
    else head = 'The forest beats “copy the last reading”, and most of its accuracy comes from time and sensors';
    $('#headline').textContent = head;
    $('#subline').textContent = `Ten-minute-ahead forecasts on ${day(St.testStart)} to ${day(St.testEnd)}, a month the forests never saw, scored on ${num(St.commonN)} readings where every model has a prediction. R² is ${r2s(full)} with recent use (95% range ${r2s(R.ci.full[0])} to ${r2s(R.ci.full[1])}), ${r2s(nol)} without it, and ${r2s(base)} for copying the last reading.`;
    const sync = S.META.sample ? ' <span class="b b-syn">Synthetic</span>' : '';
    const mc = Object.keys(P.missingCells || {}).reduce((s, k) => s + P.missingCells[k], 0);
    let miss = P.missingCols.length ? ` Missing columns: ${esc(P.missingCols.join(', '))}.` : '';
    if (P.regularShare < 0.95) miss += ` <strong>Only ${pct(P.regularShare)} of readings are 10 minutes apart, so many rows lack recent-use inputs.</strong>`;
    $('#dataline').innerHTML = `${esc(S.META.name)}${sync}: ${num(P.n)} readings, ${dayY(P.start)} to ${dayY(P.end)}. ${num(P.dupes)} duplicate and ${num(P.badRows)} unreadable rows, ${num(P.gapSteps)} missing time steps, ${num(mc)} empty sensor cells; ${num(St.dropped.history + St.dropped.missing)} targets dropped for missing inputs. rv1 and rv2 not used. ${num(St.nTrees)} trees per forest, run in ${num(S.META.seconds, 1)} s${S.META.restored ? ', restored from this browser' : ''}.${miss}`;
    const c95 = I.coverage[0.95].block;
    const nEv = R.anomalies.events.length;
    $('#ovKpis').innerHTML = [
      kpi(`R² ${r2s(full)}`, 'Forecast accuracy', `forest, test month; 95% range ${r2s(R.ci.full[0])} to ${r2s(R.ci.full[1])}`, 'lead', BADGE.meas),
      kpi(pct(M.skillFull), 'Skill vs persistence', `lower RMSE than copying the last reading; 95% range ${pct(R.ci.skillFull[0])} to ${pct(R.ci.skillFull[1])}`, '', BADGE.meas),
      kpi(pct(c95.coverage, 1), '95% interval coverage', `of test readings fell inside; mean width ${num(c95.meanWidth)} Wh`, Math.abs(c95.coverage - 0.95) <= 0.02 ? 'good' : 'warn', BADGE.meas),
      kpi(num(nEv), 'Anomaly events', `in the test month, ${pct(R.anomalies.rate95, 1)} of readings flagged (nominal 5%)`, '', BADGE.meas),
      kpi(`${num(P.baseWatts)} W`, 'Always-on load', `${pct(P.alwaysOnShare)} of appliance energy`, '', BADGE.meas),
      kpi(`${num(P.kwhPerDay * 30)} kWh`, 'Per month', `appliances at the measured rate; lights add ${num(P.lightsKWhPerDay * 30)} kWh`, '', BADGE.meas)
    ].join('');
    const sw = shiftWarnings();
    if (sw.length) {
      const top = sw.slice(0, 3), bf = M.full.all.bias, bn = M.nolag.all.bias;
      $('#shiftAlert').hidden = false;
      $('#shiftAlert').innerHTML = `<strong>Distribution shift detected</strong> ${BADGE.meas}<br>The test month is outside the conditions the forests were trained on: ${top.map(f => `${esc(featLabel(f.name))} was outside its training range in ${pct(f.outside)} of test readings (mean shifted ${f.shiftSD >= 0 ? '+' : ''}${num(f.shiftSD, 1)} SD)`).join('; ')}${sw.length > 3 ? `; ${sw.length - 3} more inputs also shifted` : ''}. Trees cannot extrapolate, so forecasts that lean on these inputs are biased (mean bias ${bf >= 0 ? '+' : ''}${num(bf, 1)} Wh with recent use, ${bn >= 0 ? '+' : ''}${num(bn, 1)} Wh without). Read every test-month result with this in mind; see Research Lab.`;
    } else $('#shiftAlert').hidden = true;
    $('#status').innerHTML = `${esc(S.META.name)}${sync} · ${num(P.n)} readings · test ${day(St.testStart)}–${day(St.testEnd)}`;
    $('#patNote').textContent = `Average ${num(P.meanWh, 1)} Wh per 10 minutes (median ${num(P.medianWh)}). Use peaks at ${H2(P.peakHour)}, ${num(P.peakToNight, 1)}× the night average; ${pct(P.eveningShare)} of appliance energy is used 17:00–21:00. Between 01:00 and 05:00 the median reading is ${num(P.baseWh)} Wh, an always-on load near ${num(P.baseWatts)} W (NRDC reports about 23% of household electricity across California homes; a literature figure, not measured here).`;
    $('#dailyLegend').innerHTML = `<span class="tog"><i style="background:var(--muted)"></i>Train</span> <span class="tog"><i style="background:var(--blue)"></i>Calibration</span> <span class="tog"><i style="background:var(--green)"></i>Test</span>`;
    chart($('#dailyFig'), drawDaily); chart($('#heatFig'), drawHeat); chart($('#hourFig'), drawHour);
    const mm = Math.max(...P.months.map(m => m.kwhPer30));
    $('#months').innerHTML = P.months.map(m => `<div class="mrow"><span>${m.label.split(' ')[0]}${m.days < 27 ? ' *' : ''}</span><div class="track"><i style="width:${(m.kwhPer30 / mm * 100).toFixed(1)}%"></i></div><span class="v">${num(m.kwhPer30)} kWh</span></div>`).join('') +
      `<p class="note">* Partial month (${P.months.filter(m => m.days < 27).map(m => `${m.label.split(' ')[0]}: ${num(m.days, 1)} days`).join(', ') || 'none'}), scaled to 30 days.</p>`;
  }
  function segColor(t) {
    const St = S.R.setup;
    return t >= St.testStart ? 'var(--green)' : t >= St.calStart ? 'var(--blue)' : 'var(--muted)';
  }
  function drawDaily(el) {
    const W = el.clientWidth, H = el.clientHeight; if (!W || !S.R) return;
    const D = S.R.patterns.daily, m = { l: 38, r: 6, t: 8, b: 22 };
    if (!D.length) return;
    const ax = axis(Math.max(...D.map(d => d.kwh)), 4), t0 = D[0].t, t1 = D[D.length - 1].t + DAY;
    const x = t => m.l + (t - t0) / (t1 - t0) * (W - m.l - m.r), y = v => H - m.b - v / ax.max * (H - m.t - m.b), bw = Math.max(1, (W - m.l - m.r) / ((t1 - t0) / DAY) - 1);
    let s = '';
    ax.t.forEach(v => { s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${m.l - 5}" y="${y(v) + 4}" text-anchor="end">${num(v)}</text>`; });
    D.forEach(d => { s += `<rect x="${x(d.t).toFixed(1)}" y="${y(d.kwh).toFixed(1)}" width="${bw.toFixed(1)}" height="${(y(0) - y(d.kwh)).toFixed(1)}" fill="${segColor(d.t + DAY / 2)}" fill-opacity=".8"><title>${day(d.t)}: ${num(d.kwh, 1)} kWh</title></rect>`; });
    for (let mo = new Date(t0); mo.getTime() < t1; mo = new Date(Date.UTC(mo.getUTCFullYear(), mo.getUTCMonth() + 1, 1))) {
      const ms = Date.UTC(mo.getUTCFullYear(), mo.getUTCMonth(), 1);
      if (ms >= t0) s += `<line x1="${x(ms)}" x2="${x(ms)}" y1="${m.t}" y2="${H - m.b}" stroke="var(--line)" stroke-dasharray="2 3"/>`;
      s += `<text x="${Math.max(m.l, x(ms)) + 3}" y="${H - 6}">${MN[mo.getUTCMonth()]}</text>`;
    }
    s += `<text x="${m.l}" y="${m.t + 10}" class="dark">kWh/day</text>`;
    svg(el, W, H, s, 'Daily appliance energy over the dataset, coloured by train, calibration and test period');
  }
  function drawHeat(el) {
    const W = el.clientWidth, H = el.clientHeight; if (!W || !S.R) return;
    const P = S.R.patterns, m = { l: 36, r: 4, t: 20, b: 4 }, cw = (W - m.l - m.r) / 24, ch = (H - m.t - m.b) / 7;
    let lo = Infinity, hi = -Infinity;
    P.heat.forEach(r => r.forEach(v => { if (ok(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }));
    let s = '';
    for (let h = 0; h < 24; h += (W < 520 ? 6 : 3)) s += `<text x="${m.l + h * cw + 2}" y="13">${String(h).padStart(2, '0')}</text>`;
    P.heat.forEach((row, d) => {
      s += `<text x="${m.l - 5}" y="${m.t + d * ch + ch / 2 + 4}" text-anchor="end">${P.days[d]}</text>`;
      row.forEach((v, h) => {
        const a = ok(v) ? 0.06 + 0.94 * (v - lo) / ((hi - lo) || 1) : 0;
        s += `<rect x="${(m.l + h * cw + 0.5).toFixed(1)}" y="${(m.t + d * ch + 0.5).toFixed(1)}" width="${Math.max(0, cw - 1).toFixed(1)}" height="${Math.max(0, ch - 1).toFixed(1)}" fill="var(--acc)" fill-opacity="${a.toFixed(3)}" rx="2"><title>${P.days[d]} ${H2(h)}, ${num(v)} Wh</title></rect>`;
      });
    });
    svg(el, W, H, s, 'Average appliance use by weekday and hour');
  }
  function drawHour(el) {
    const W = el.clientWidth, H = el.clientHeight; if (!W || !S.R) return;
    const P = S.R.patterns, m = { l: 38, r: 8, t: 22, b: 22 }, ax = axis(Math.max(...P.hourly.filter(ok)), 3);
    const x = h => m.l + h / 23 * (W - m.l - m.r), y = v => H - m.b - v / ax.max * (H - m.t - m.b);
    let s = '';
    ax.t.forEach(v => { s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${m.l - 5}" y="${y(v) + 4}" text-anchor="end">${num(v)}</text>`; });
    for (let h = 0; h < 24; h += 6) s += `<text x="${x(h)}" y="${H - 5}" text-anchor="${h === 0 ? 'start' : 'middle'}">${H2(h)}</text>`;
    const pts = P.hourly.map((v, h) => `${x(h).toFixed(1)} ${y(v).toFixed(1)}`);
    s += `<path d="M${x(0)} ${y(0)}L${pts.join('L')}L${x(23)} ${y(0)}Z" fill="var(--acc)" fill-opacity=".16"/><path d="M${pts.join('L')}" fill="none" stroke="var(--acc)" stroke-width="2"/>`;
    const ph = P.peakHour, px = x(ph), py = y(P.hourly[ph]);
    s += `<circle cx="${px}" cy="${py}" r="4" fill="var(--acc)"/><text class="dark" x="${px + (ph > 18 ? -8 : 8)}" y="${Math.max(14, py - 8)}" text-anchor="${ph > 18 ? 'end' : 'start'}">${H2(ph)}, ${num(P.hourly[ph])} Wh</text>`;
    svg(el, W, H, s, 'Average appliance use by hour of day');
  }

  /* ---------- copy for slides ---------- */
  function summary() {
    const R = S.R, P = R.patterns, M = R.models, St = R.setup, A = R.anomalies, I = R.importance, C = R.intervals.coverage;
    const L = [];
    L.push(`Energy Watchdog 2.0: ${S.META.sample ? 'SYNTHETIC PRACTICE DATA, NOT RESULTS' : S.META.name}`);
    L.push(`Data: ${num(P.n)} readings, ${dayY(P.start)} to ${dayY(P.end)}; ${num(P.dupes)} duplicates, ${num(P.badRows)} unreadable rows.`);
    L.push(`Chronological split: train ${day(St.trainStart)}–${day(St.trainEnd)} (${num(St.trainN)}), calibration ${day(St.calStart)}–${day(St.calEnd)} (${num(St.calN)}), test ${day(St.testStart)}–${day(St.testEnd)} (${num(St.testN)}; ${num(St.commonN)} scored by every model). Forecast horizon 10 min, origin features only. ${St.nTrees} trees.`);
    const line = (n, k) => `${n}: R² ${r2s(M[k].all.r2)} (95% ${r2s(R.ci[k][0])} to ${r2s(R.ci[k][1])}), MAE ${num(M[k].all.mae, 1)} Wh, RMSE ${num(M[k].all.rmse, 1)} Wh`;
    L.push(line('Copy last reading', 'baseline')); L.push(line('Same time yesterday', 'yesterday')); L.push(line('Weekly profile (train mean by weekday-hour)', 'clim'));
    L.push(line('Forest with recent use', 'full') + `; skill vs persistence ${pct(M.skillFull)} (95% ${pct(R.ci.skillFull[0])} to ${pct(R.ci.skillFull[1])})`);
    L.push(line('Forest without recent use', 'nolag') + `; skill ${pct(M.skillNoLag)}`);
    if (R.randomCheck) L.push(`Random 75/25 split, no recent use: R² ${r2s(R.randomCheck.all.r2)}`);
    L.push(`Interval coverage on test (hour-block conformal): 80% → ${pct(C[0.8].block.coverage, 1)}, 95% → ${pct(C[0.95].block.coverage, 1)}`);
    L.push(`Signed importance, with recent use (ΔR²): ${I.full.groups.map(g => `${g.group} ${num(g.drop, 3)}`).join('; ')}`);
    L.push(`Signed importance, without recent use: ${I.nolag.groups.map(g => `${g.group} ${num(g.drop, 3)}`).join('; ')}`);
    L.push(`Hour-dependent anomaly rule (5%): ${pct(A.rate95, 1)} of test readings flagged, ${num(A.events.length)} events; single global threshold: ${pct(A.rateGlobal95, 1)}; top-5% rule: ${num(A.top5Flags)} readings.`);
    L.push(`Peak ${H2(P.peakHour)}, ${num(P.peakToNight, 1)}× night; always-on ${num(P.baseWatts)} W, ${pct(P.alwaysOnShare)} of appliance energy; ${num(P.kwhPerDay * 30)} kWh a month.`);
    L.push('Bills, budgets and savings in the app are simulations, not measurements.');
    return L.join('\n');
  }
  $('#copy').addEventListener('click', async () => {
    const text = summary();
    try { await navigator.clipboard.writeText(text); $('#copied').textContent = 'Copied.'; $('#copybox').hidden = true; }
    catch (e) { const t = $('#copybox'); t.hidden = false; t.value = text; t.select(); $('#copied').textContent = 'Copying is blocked here: the text is selected below, press Ctrl+C.'; }
  });

  S.renderers.push({ render: renderOverview });

  function boot() {
    loadTariffs();
    applyTheme(store.get('theme', 'auto'));
    showTab(location.hash.slice(1) || 'overview');
    S.renderers.forEach(r => r.init && r.init());
    const saved = store.get('run', null);
    if (saved && saved.R && saved.R.version === 2 && saved.R.series) {
      S.R = saved.R; S.META = Object.assign(saved.meta || {}, { restored: true });
      $('#hint').textContent = `Showing your last run from this browser (${S.META.name}, ${new Date(S.META.when).toLocaleString()}). Load the file again to rerun.`;
      renderAll();
    }
  }

  return { run, E, S, $, $$, esc, ok, num, pct, r2s, day, dayY, hhmm, when, H2, MN, DN, DAY, STEP, store, axis, chart, svg, kpi, BADGE, featLabel, shiftWarnings, tariffById, money, fillTariffSelect, saveTariffs, loadTariffs, showTab, renderAll, boot };
})();
