/* WattSense 3.0 Research Lab: saved, reproducible results; raw data; methods; explicit retraining. */
(function () {
  'use strict';
  var WS = window.WS, E = window.EnergyEngine, P = window.WattSensePipeline, DAY = 86400000;
  var C = { blue: '#2563EB', emerald: '#10B981', amber: '#F59E0B', navy: '#0F172A', red: '#DC2626', muted: '#94A3B8', violet: '#7C3AED' };
  var esc = WS.esc, fmt = WS.fmt;
  var ORDER = ['persistence', 'yesterday', 'weekly', 'rf', 'rf_nolag', 'hybrid'];
  var SHORT = { persistence: 'Persistence', yesterday: 'Same time yesterday', weekly: 'Weekly profile', rf: 'Random Forest', rf_nolag: 'Lag-free RF', hybrid: 'Adaptive hybrid' };
  var STATUS_PILL = function (s) { var k = /complete/.test(s) ? 'complete' : /partial|limited/.test(s) ? 'partial' : /fail/.test(s) ? 'failed' : 'not'; return '<span class="pill ' + k + '">' + esc(s) + '</span>'; };
  var r2c = function (v) { return '<td class="num' + (v < 0 ? ' neg' : '') + '">' + fmt(v, 3) + '</td>'; };
  var skc = function (v) { return '<td class="num' + (v < 0 ? ' neg' : v > 0 ? ' pos' : '') + '">' + WS.signed(v * 100, 1) + '%</td>'; };
  function need(names) { for (var i = 0; i < names.length; i++) if (WS.status[names[i]] !== 'ok' && !WS.custom) return false; return true; }
  function head(title, lede) { return '<h1 tabindex="-1">' + title + '</h1>' + (lede ? '<p class="lede">' + lede + '</p>' : ''); }
  function kpi(label, value, sub) { return '<div class="card kpi"><div class="label"><span>' + label + '</span></div><div class="value">' + value + '</div><div class="sub">' + sub + '</div></div>'; }

  /* ---------- computed claim verdicts (never typed in by hand) ---------- */
  function claims() {
    var M = WS.art.metrics, X = WS.art.experiments, out = [];
    var ci = function (h, k) { return h.bootstrap.ci[k].skill; };
    var verdict = function (lo, hi) { return lo > 0 ? 'supported' : hi < 0 ? 'contradicted' : 'inconclusive'; };
    M.horizons.forEach(function (h) {
      var c = ci(h, 'rf');
      out.push({ claim: 'Random Forest beats persistence at t+' + h.minutes + ' min (RMSE skill)', evidence: 'skill ' + WS.signed(h.test.rf.skill * 100, 1) + '%, 95% day-block CI ' + WS.signed(c[0] * 100, 1) + ' to ' + WS.signed(c[1] * 100, 1) + '%, n = ' + h.counts.testEligibleCommon, verdict: verdict(c[0], c[1]) });
    });
    var h1 = M.horizons[0], ch = ci(h1, 'hybrid');
    out.push({ claim: 'Adaptive hybrid beats persistence at t+10 min', evidence: 'skill ' + WS.signed(h1.test.hybrid.skill * 100, 1) + '%, CI ' + WS.signed(ch[0] * 100, 1) + ' to ' + WS.signed(ch[1] * 100, 1) + '%', verdict: verdict(ch[0], ch[1]) });
    var cv = h1.intervals.coverage['0.8'].block.coverage;
    out.push({ claim: '80% forecast intervals cover about 80% of test readings (t+10)', evidence: 'empirical coverage ' + WS.pct(cv, 1) + ' on ' + h1.intervals.coverage['0.8'].block.n + ' readings', verdict: Math.abs(cv - 0.8) <= 0.03 ? 'supported' : cv < 0.8 ? 'contradicted (under-covers)' : 'over-covers (conservative)' });
    if (X.injection && X.injection.status === 'complete') {
      var f1 = function (id) { return E.mean(X.injection.configs.map(function (c) { return c.detectors[id].f1; })); };
      out.push({ claim: 'Hour-aware residual detector has a higher mean F1 than the static percentile on injected loads', evidence: 'mean F1 ' + fmt(f1('residual_hour'), 3) + ' vs ' + fmt(f1('static_p95'), 3) + ' over 9 settings (lower-bound precision)', verdict: f1('residual_hour') > f1('static_p95') ? 'supported (simulation)' : 'contradicted (simulation)' });
    }
    out.push({ claim: 'R² = 0.54 from the original slides', evidence: 'Not reproduced or reused. Every number here comes from the saved run on the held-out month.', verdict: 'not used' });
    return out;
  }

  function splitBar(per) {
    var a = Date.parse(per.trainStart), b = Date.parse(per.calStart), c = Date.parse(per.testStart), d = Date.parse(per.testEnd), tot = d - a;
    var w = function (x, y) { return ((y - x) / tot * 100).toFixed(2) + '%'; };
    return '<div class="split" role="img" aria-label="Training ' + esc(per.trainStart) + ' to ' + esc(per.trainEnd) + ', calibration ' + esc(per.calStart) + ' to ' + esc(per.calEnd) + ', test ' + esc(per.testStart) + ' to ' + esc(per.testEnd) + '"><div class="tr" style="width:' + w(a, b) + '">Training</div><div class="ca" style="width:' + w(b, c) + '">Calibration</div><div class="te" style="width:' + w(c, d) + '">Test</div></div>' +
      '<div class="split-labels"><div style="width:' + w(a, b) + '">' + WS.dt(a) + ' → ' + WS.dt(Date.parse(per.trainEnd)) + '</div><div style="width:' + w(b, c) + '">' + WS.dt(b) + ' → ' + WS.dt(Date.parse(per.calEnd)) + '</div><div style="width:' + w(c, d) + '">' + WS.dt(c) + ' → ' + WS.dt(d) + '</div></div>';
  }
  function benchTable(M, horizons) {
    var html = '<div class="tbl-wrap"><table><thead><tr><th>Horizon</th><th>Model</th><th class="num">n</th><th class="num">MAE (Wh)</th><th class="num">RMSE (Wh)</th><th class="num">R²</th><th class="num">Skill vs persistence</th></tr></thead><tbody>';
    M.horizons.filter(function (h) { return !horizons || horizons.indexOf(h.minutes) >= 0; }).forEach(function (h) {
      var best = ORDER.reduce(function (b, k) { return h.test[k].all.rmse < h.test[b].all.rmse ? k : b; }, 'persistence');
      ORDER.forEach(function (k, i) {
        var a = h.test[k].all;
        html += '<tr class="' + (k === best ? 'best' : k === 'persistence' ? 'ref' : '') + '"><td>' + (i === 0 ? '<b>' + h.minutes + ' min</b>' : '') + '</td><td>' + SHORT[k] + (k === best ? ' <span class="pill complete">lowest RMSE</span>' : '') + '</td><td class="num">' + fmt(a.n, 0) + '</td><td class="num">' + fmt(a.mae, 1) + '</td><td class="num">' + fmt(a.rmse, 1) + '</td>' + r2c(a.r2) + (k === 'persistence' ? '<td class="num">reference</td>' : skc(h.test[k].skill)) + '</tr>';
      });
    });
    return html + '</tbody></table></div><p class="note">Test month only, every model on the same readings. Target: Appliances Wh in the single 10-minute interval at the target time (not cumulative). Skill = 1 − RMSE(model) / RMSE(persistence). Negative skill or R² means worse than the reference or than predicting the test mean.</p>';
  }

  /* ================= Research overview ================= */
  WS.pages['research/ro'] = function () {
    var man = WS.art.manifest;
    if (!man) return head('Research overview') + WS.missing('The manifest');
    var html = head('Research overview', 'Predict. Detect. Optimize. Everything on these pages was computed once, offline, from the full CSV and saved. Opening the site trains nothing.');
    var ex = WS.status.experiments === 'ok' || WS.custom ? WS.art.experiments.list : null, done = ex ? ex.filter(function (e) { return e.status === 'complete'; }).length : 0;
    var runnable = ex ? ex.filter(function (e) { return !/not possible/.test(e.status); }).length : 0;
    html += '<div class="grid g4">' +
      kpi('Expected source rows', fmt(man.rows.expected, 0), man.rows.matchesExpected ? '<span class="status ok">Verified on import: ' + fmt(man.rows.raw, 0) + ' rows, ' + fmt(man.rows.valid, 0) + ' valid</span>' : '<span class="status bad">Mismatch: ' + fmt(man.rows.raw, 0) + ' rows found</span>') +
      kpi('Sampling interval', man.schema.intervalMin + ' <small>min</small>', WS.pct(man.schema.regularShare, 1) + ' of steps are exactly 10 min; ' + man.schema.gapSteps + ' missing steps') +
      kpi('Source households', '1', 'Belgium, ' + WS.day(Date.parse(man.schema.start)) + ' – ' + WS.day(Date.parse(man.schema.end))) +
      kpi('Results status', ex ? done + ' <small>of ' + runnable + ' complete</small>' : '—', 'Generated ' + esc(man.generatedAt) + ' by pipeline ' + esc(man.version)) + '</div>';
    html += '<div class="card"><h2>Chronological evaluation</h2>' + splitBar(man.split.periods[0]) + '<p class="note">' + esc(man.split.how) + '. Rows are assigned by target time, so all horizons share the same periods. Bin edges and baselines use training rows only; calibration rows fit intervals, thresholds and the hybrid rule; test rows are used only for scoring.</p></div>';
    if (!need(['metrics', 'experiments'])) return html + WS.missing('The benchmark metrics');
    html += '<div class="grid g3"><div class="card span2"><h2>Forecast benchmark</h2>' + benchTable(WS.art.metrics) + '</div>';
    html += '<div class="card"><h2>Experiment status</h2><ul class="list">' + ex.map(function (e) { return '<li><div class="grow"><b>' + esc(e.title) + '</b> <span class="note">' + esc(e.priority) + '</span><div class="note">' + esc(e.denominator) + '</div></div>' + STATUS_PILL(e.status) + '</li>'; }).join('') + '</ul></div></div>';
    html += '<div class="card"><h2>Claim status</h2><p class="note">Verdicts are computed from the saved results each time this page opens.</p><div class="tbl-wrap"><table><thead><tr><th>Claim</th><th>Evidence</th><th>Verdict</th></tr></thead><tbody>' + claims().map(function (c) { return '<tr><td>' + esc(c.claim) + '</td><td class="note">' + esc(c.evidence) + '</td><td>' + STATUS_PILL(c.verdict).replace('pill not', /supported/.test(c.verdict) ? 'pill complete' : /contradicted/.test(c.verdict) ? 'pill failed' : 'pill partial') + '</td></tr>'; }).join('') + '</tbody></table></div></div>';
    var sh = WS.art.experiments.features && WS.art.experiments.features.shift;
    if (sh) { var big = sh.test.filter(function (s) { return s.outside > 0.2; }); if (big.length) html += '<div class="alert">Distribution shift: in the test month, ' + big.length + ' input(s) are outside their training range for more than 20% of readings (for example ' + big.slice(0, 3).map(function (s) { return esc(s.name) + ' ' + WS.pct(s.outside); }).join(', ') + '). Forests cannot extrapolate beyond training values, which helps explain weak test-month scores. See Feature analysis.</div>'; }
    return html;
  };

  /* ================= Dataset explorer ================= */
  var RAW = null; // { header, rows: [[...strings]], verified }
  WS.pages['research/data'] = function () {
    var man = WS.art.manifest; if (!man) return head('Dataset explorer') + WS.missing('The manifest');
    var html = head('Dataset explorer', 'The unmodified source file and its quality checks. Every row is kept; nothing here is sampled or capped.');
    html += '<div class="grid g2"><div class="card"><h2>Data quality</h2><table><tbody>' +
      '<tr><td>File</td><td class="mono">' + esc(man.source.file) + '</td></tr><tr><td>SHA-256</td><td class="mono">' + esc(man.source.sha256) + '</td></tr><tr><td>Size</td><td>' + fmt(man.source.bytes, 0) + ' bytes</td></tr>' +
      '<tr><td>Rows (raw / valid / excluded)</td><td>' + fmt(man.rows.raw, 0) + ' / ' + fmt(man.rows.valid, 0) + ' / ' + fmt(man.rows.excluded, 0) + ' (bad ' + man.rows.excludedBad + ', duplicate time ' + man.rows.excludedDuplicate + ')</td></tr>' +
      '<tr><td>Expected rows</td><td>' + fmt(man.rows.expected, 0) + ' ' + (man.rows.matchesExpected ? '<span class="status ok">match</span>' : '<span class="status bad">mismatch</span>') + '</td></tr>' +
      '<tr><td>Time range</td><td>' + esc(man.schema.start) + ' → ' + esc(man.schema.end) + '</td></tr><tr><td>Missing 10-min steps</td><td>' + man.schema.gapSteps + '</td></tr>' +
      '<tr><td>Missing cells</td><td>' + (Object.keys(man.schema.missingCells).length ? esc(JSON.stringify(man.schema.missingCells)) : 'none') + '</td></tr>' +
      '<tr><td>Required columns missing</td><td>' + (man.schema.missingRequired.length ? esc(man.schema.missingRequired.join(', ')) : 'none') + '</td></tr>' +
      '<tr><td>Columns (' + man.schema.columns.length + ')</td><td class="mono">' + esc(man.schema.columns.join(', ')) + '</td></tr>' +
      '<tr><td>Eligible rows per horizon</td><td>' + man.rows.eligible.map(function (e) { return e.minutes + ' min: ' + fmt(e.tableRows, 0) + ' with full history (' + e.droppedHistory + ' dropped at the start); calibration ' + fmt(e.cal, 0) + ', test ' + fmt(e.test, 0); }).join('<br>') + '</td></tr>' +
      '</tbody></table><p class="note">Times are as written in the file (local time) and treated as UTC for arithmetic. rv1 and rv2 are random variables the dataset authors added; they are not used.</p></div>';
    html += '<div class="card"><h2>Source and licence</h2><p><a href="' + esc(man.source.url) + '" target="_blank" rel="noopener">' + esc(man.source.dataset) + '</a>. ' + esc(man.source.citation) + ' <a href="' + esc(man.source.doi) + '" target="_blank" rel="noopener">' + esc(man.source.doi) + '</a>.</p><p>Licence: <b>' + esc(man.source.license) + '</b>. ' + esc(man.source.household) + '. ' + esc(man.source.notes) + '</p>' +
      '<p>Appliances and lights are energy in Wh per 10-minute interval. T = temperature (°C), RH = relative humidity (%). Rooms 1–9: kitchen, living room, laundry, office, bathroom, outside north wall, ironing room, teenager room, parents room. Outdoor weather (T_out, pressure, RH_out, wind, visibility, dew point) is from Chièvres airport, about 12 km away.</p>' +
      '<p><a class="btn" href="' + esc(man.source.file) + '" download>Download the CSV</a></p></div></div>';
    html += '<div class="card"><h2>Raw rows</h2><div id="raw-box">' + (RAW ? rawTable() : '<p>The raw file (' + fmt(man.source.bytes / 1e6, 1) + ' MB) loads on request and is checked against the manifest SHA-256.</p><div class="form-row"><button class="btn primary" id="raw-load">Load raw rows</button><label>Or choose the CSV<input type="file" id="raw-file" accept=".csv,text/csv"></label></div><p class="note">From a local file:// page the browser blocks automatic loading; choose the file instead, or run wattsense-3/tools/serve.ps1.</p>') + '</div></div>';
    return html;
  };
  var RF = { from: '', to: '', min: '', max: '', q: '', page: 0, size: 50 };
  function rawFiltered() {
    var a = RF.from ? RF.from.replace('T', ' ') : '', b = RF.to ? RF.to.replace('T', ' ') + ' 23:59:59' : '', mn = RF.min === '' ? -Infinity : +RF.min, mx = RF.max === '' ? Infinity : +RF.max, q = RF.q.trim();
    var iA = RAW.header.indexOf('Appliances');
    return RAW.rows.filter(function (r) { var d = r[0]; if (a && d < a) return false; if (b && d > b) return false; var y = +r[iA]; if (y < mn || y > mx) return false; if (q && r.join(',').indexOf(q) < 0) return false; return true; });
  }
  function rawTable() {
    var rows = rawFiltered(), pages = Math.max(1, Math.ceil(rows.length / RF.size)); RF.page = Math.min(RF.page, pages - 1);
    var slice = rows.slice(RF.page * RF.size, RF.page * RF.size + RF.size);
    return '<p>' + (RAW.verified ? '<span class="status ok">SHA-256 matches the manifest</span>' : '<span class="status bad">SHA-256 does not match the manifest: this is a different file</span>') + ' · ' + fmt(RAW.rows.length, 0) + ' rows loaded.</p>' +
      '<div class="form-row"><label>From date<input type="date" id="rf-from" value="' + esc(RF.from) + '"></label><label>To date<input type="date" id="rf-to" value="' + esc(RF.to) + '"></label><label>Appliances ≥ (Wh)<input type="number" id="rf-min" value="' + esc(RF.min) + '"></label><label>Appliances ≤ (Wh)<input type="number" id="rf-max" value="' + esc(RF.max) + '"></label><label>Search text<input type="text" id="rf-q" value="' + esc(RF.q) + '" placeholder="e.g. 2016-03-14 18:"></label>' +
      '<button class="btn" id="rf-apply">Apply</button><button class="btn" id="rf-csv">Download ' + fmt(rows.length, 0) + ' filtered rows (CSV)</button></div>' +
      '<div class="tbl-wrap" style="max-height:520px;margin-top:10px"><table><thead><tr><th class="num">#</th>' + RAW.header.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '</tr></thead><tbody>' + slice.map(function (r) { return '<tr><td class="num">' + (r.idx + 1) + '</td>' + r.map(function (v, j) { return '<td' + (j ? ' class="num"' : '') + '>' + esc(v) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>' +
      '<div class="pager"><button class="btn small" id="rf-first"' + (RF.page ? '' : ' disabled') + '>First</button><button class="btn small" id="rf-prev"' + (RF.page ? '' : ' disabled') + '>Previous</button><span>Page ' + (RF.page + 1) + ' of ' + fmt(pages, 0) + ' · rows ' + fmt(rows.length ? RF.page * RF.size + 1 : 0, 0) + '–' + fmt(Math.min(rows.length, (RF.page + 1) * RF.size), 0) + ' of ' + fmt(rows.length, 0) + '</span><button class="btn small" id="rf-next"' + (RF.page < pages - 1 ? '' : ' disabled') + '>Next</button><button class="btn small" id="rf-last"' + (RF.page < pages - 1 ? '' : ' disabled') + '>Last</button>' +
      '<label class="note">Rows per page <select id="rf-size">' + [25, 50, 100, 250].map(function (s) { return '<option' + (s === RF.size ? ' selected' : '') + '>' + s + '</option>'; }).join('') + '</select></label></div>';
  }
  function ingestRaw(text) {
    var sha = P.sha256(new TextEncoder().encode(text)), lines = text.replace(/^﻿/, '').split(/\r?\n/), header = lines[0].split(',').map(function (s) { return s.replace(/"/g, ''); }), rows = [];
    for (var i = 1; i < lines.length; i++) { if (!lines[i].trim()) continue; var r = lines[i].split(',').map(function (s) { return s.replace(/"/g, ''); }); r.idx = rows.length; rows.push(r); }
    RAW = { header: header, rows: rows, verified: sha === WS.art.manifest.source.sha256 };
  }
  WS.pages['research/data:after'] = function (root) {
    var box = WS.$('#raw-box', root);
    var load = WS.$('#raw-load', root);
    if (load) load.onclick = function () {
      box.querySelector('p').textContent = 'Loading and checking the file…';
      fetch(WS.art.manifest.source.file).then(function (r) { if (!r.ok) throw new Error(r.status); return r.text(); }).then(function (t) { ingestRaw(t); WS.render(); })
        .catch(function () { box.querySelector('p').innerHTML = '<span class="status bad">The browser could not fetch the file here (this happens on file:// pages).</span> Choose the CSV with the file picker instead.'; });
    };
    var file = WS.$('#raw-file', root);
    if (file) file.onchange = function () { var f = file.files[0]; if (!f) return; f.text().then(function (t) { ingestRaw(t); WS.render(); }); };
    if (!RAW) return;
    var read = function () { RF.from = WS.$('#rf-from').value; RF.to = WS.$('#rf-to').value; RF.min = WS.$('#rf-min').value; RF.max = WS.$('#rf-max').value; RF.q = WS.$('#rf-q').value; RF.page = 0; WS.render(); };
    WS.$('#rf-apply', root).onclick = read;
    WS.$('#rf-q', root).onkeydown = function (e) { if (e.key === 'Enter') read(); };
    WS.$('#rf-csv', root).onclick = function () { var rows = rawFiltered(); WS.download('energydata_filtered.csv', [RAW.header.join(',')].concat(rows.map(function (r) { return r.join(','); })).join('\n'), 'text/csv'); };
    var nav = { '#rf-first': function () { RF.page = 0; }, '#rf-prev': function () { RF.page--; }, '#rf-next': function () { RF.page++; }, '#rf-last': function () { RF.page = 1e9; } };
    Object.keys(nav).forEach(function (id) { var b = WS.$(id, root); if (b) b.onclick = function () { nav[id](); WS.render(); }; });
    WS.$('#rf-size', root).onchange = function (e) { RF.size = +e.target.value; RF.page = 0; WS.render(); };
  };

  /* ================= Model evaluation ================= */
  WS.pages['research/models'] = async function () {
    if (!need(['metrics', 'experiments'])) return head('Model evaluation') + WS.missing('The model metrics');
    var M = WS.art.metrics, hz = WS.load('evalH', 10), h = M.horizons.filter(function (x) { return x.minutes === hz; })[0] || M.horizons[0];
    var html = head('Model evaluation', 'Direct models for each horizon, scored on the held-out test month against matched baselines.');
    html += '<div class="card"><div class="form-row"><div class="seg" role="group" aria-label="Horizon">' + M.horizons.map(function (x) { return '<button data-h="' + x.minutes + '" aria-pressed="' + (x.minutes === h.minutes) + '">t+' + x.minutes + ' min</button>'; }).join('') + '</div><span class="note">' + esc(h.target) + '. Origin: ' + esc(h.origin) + '.</span></div></div>';
    html += '<div class="card"><h2>Benchmark, t+' + h.minutes + ' min</h2><div class="tbl-wrap"><table><thead><tr><th>Model</th><th class="num">n</th><th class="num">MAE</th><th class="num">RMSE</th><th class="num">Bias</th><th class="num">R²</th><th class="num">R² 95% CI</th><th class="num">Skill</th><th class="num">Skill 95% CI</th><th class="num">RMSE spikes</th><th class="num">RMSE quiet</th><th class="num">RMSE 17–21 h</th></tr></thead><tbody>' + ORDER.map(function (k) {
      var t = h.test[k], c = h.bootstrap.ci[k];
      return '<tr class="' + (k === 'persistence' ? 'ref' : '') + '"><td>' + SHORT[k] + '</td><td class="num">' + fmt(t.all.n, 0) + '</td><td class="num">' + fmt(t.all.mae, 1) + '</td><td class="num">' + fmt(t.all.rmse, 1) + '</td><td class="num">' + WS.signed(t.all.bias, 1) + '</td>' + r2c(t.all.r2) + '<td class="num">' + fmt(c.r2[0], 3) + ' to ' + fmt(c.r2[1], 3) + '</td>' + (k === 'persistence' ? '<td class="num">ref.</td><td class="num">—</td>' : skc(t.skill) + '<td class="num">' + WS.signed(c.skill[0] * 100, 1) + ' to ' + WS.signed(c.skill[1] * 100, 1) + '%</td>') + '<td class="num">' + fmt(t.spike.rmse, 1) + ' <span class="note">(' + t.spike.n + ')</span></td><td class="num">' + fmt(t.quiet.rmse, 1) + '</td><td class="num">' + fmt(t.peak.rmse, 1) + ' <span class="note">(' + t.peak.n + ')</span></td></tr>';
    }).join('') + '</tbody></table></div><p class="note">Errors in Wh per 10-minute reading. Bias = mean(forecast − actual). Spikes: actual above the training 90th percentile (' + fmt(h.spikeCutWh, 0) + ' Wh). CIs: ' + h.bootstrap.reps + ' day-block bootstrap resamples over ' + h.bootstrap.days + ' test days. Same ' + fmt(h.counts.testEligibleCommon, 0) + ' readings for every model.</p></div>';
    // calibration month (for transparency)
    html += '<div class="grid g2"><div class="card"><h2>Adaptive hybrid</h2>' + hybridText(h) + '</div><div class="card"><h2>Calibration month (not the test)</h2><div class="tbl-wrap"><table><thead><tr><th>Model</th><th class="num">RMSE</th><th class="num">R²</th><th class="num">Skill</th></tr></thead><tbody>' + ORDER.map(function (k) { var c = h.calibration[k]; return '<tr><td>' + SHORT[k] + '</td><td class="num">' + fmt(c.rmse, 1) + '</td>' + r2c(c.r2) + (k === 'persistence' ? '<td class="num">ref.</td>' : skc(c.skill)) + '</tr>'; }).join('') + '</tbody></table></div><p class="note">April readings (' + fmt(h.counts.calEligibleCommon, 0) + '). Used to fix the hybrid rule, the intervals and the anomaly thresholds; shown so the gap to the test month is visible.</p></div></div>';
    // chart
    var P10 = await WS.artifact('predictions-h' + h.minutes);
    if (!P10) html += WS.missing('The prediction records for t+' + h.minutes + ' min');
    else {
      var weeks = [], t0 = Date.parse(h.periods.testStart);
      for (var w = 0; t0 + w * 7 * DAY <= Date.parse(h.periods.testEnd); w++) weeks.push(t0 + w * 7 * DAY);
      var wsel = Math.min(WS.load('evalWeek', 0), weeks.length - 1), a = weeks[wsel], b = a + 7 * DAY, x = [], y = [], rf = [], hy = [], ps = [], lo = [], hi = [];
      for (var i = 0; i < P10.t.length; i++) if (P10.split[i] === 'test' && P10.t[i] >= a && P10.t[i] < b) { x.push(P10.t[i]); y.push(P10.y[i]); rf.push(P10.models.rf[i]); hy.push(P10.models.hybrid[i]); ps.push(P10.models.persistence[i]); lo.push(P10.lo80[i]); hi.push(P10.hi80[i]); }
      html += '<div class="card"><h2>Actual vs forecast, t+' + h.minutes + ' min</h2><div class="form-row"><label>Test week<select id="ev-week">' + weeks.map(function (s, j) { return '<option value="' + j + '"' + (j === wsel ? ' selected' : '') + '>' + WS.day(s) + '</option>'; }).join('') + '</select></label><span class="note">Display only: long ranges are thinned to about 900 points per line for drawing; all metrics use every reading.</span></div>' +
        WS.lineChart({ x: x, series: [{ y: y, color: C.blue, label: 'Actual (measured)', width: 1.6 }, { y: rf, color: C.violet, label: 'Random Forest', width: 1.2 }, { y: hy, color: C.emerald, dash: true, label: 'Adaptive hybrid' }], band: { lo: lo, hi: hi, color: C.violet, label: 'RF 80% interval' }, yLabel: 'Wh per 10 min', height: 300, title: 'Actual vs forecast for one test week' }) + '</div>';
      html += '<div class="card"><h2>Export</h2><p>All ' + fmt(P10.t.length, 0) + ' prediction records for t+' + h.minutes + ' min (' + fmt(P10.split.filter(function (s) { return s === 'cal'; }).length, 0) + ' calibration, ' + fmt(P10.split.filter(function (s) { return s === 'test'; }).length, 0) + ' test): origin time, target time, actual, every model, the RF interval and the split. Nothing is truncated.</p><button class="btn primary" id="ev-csv">Download predictions (CSV)</button> <button class="btn" id="ev-json">Download JSON</button></div>';
    }
    // intervals
    html += '<div class="grid g2"><div class="card"><h2>Interval coverage (RF, test month)</h2><table><thead><tr><th>Level</th><th>Width by</th><th class="num">Coverage</th><th class="num">Mean width (Wh)</th></tr></thead><tbody>' + ['0.8', '0.95'].map(function (L) { var c = h.intervals.coverage[L]; return '<tr><td>' + WS.pct(+L) + '</td><td>4-hour block</td><td class="num">' + WS.pct(c.block.coverage, 1) + '</td><td class="num">' + fmt(c.block.meanWidth, 0) + '</td></tr><tr><td></td><td>one global width</td><td class="num">' + WS.pct(c.global.coverage, 1) + '</td><td class="num">' + fmt(c.global.meanWidth, 0) + '</td></tr>'; }).join('') + '</tbody></table><p class="note">' + esc(h.intervals.method) + ' (' + fmt(h.intervals.nCal, 0) + ' residuals). Consumer view (hybrid) 80% coverage: ' + WS.pct(h.consumer.intervals.coverage['0.8'].block.coverage, 1) + '.</p></div>' +
      '<div class="card"><h2>80% coverage by hour of day</h2>' + WS.barChart({ labels: h.intervals.coverage['0.8'].byHour.map(function (r) { return r.hour + 'h'; }), values: h.intervals.coverage['0.8'].byHour.map(function (r) { return r.coverage * 100; }), colors: h.intervals.coverage['0.8'].byHour.map(function (r) { return r.coverage < 0.75 ? C.amber : C.emerald; }), ref: { value: 80, label: 'nominal 80%' }, yMax: 100, yLabel: '% covered', title: 'Coverage by hour', fmt: function (v) { return fmt(v, 1) + '%'; } }) + '<p class="note">Amber: below 75%. Each hour has about ' + fmt(h.intervals.coverage['0.8'].byHour[0].n, 0) + ' test readings.</p></div></div>';
    // weekly + rolling
    var R = WS.art.experiments.rolling;
    html += '<div class="grid g2"><div class="card"><h2>Test month, week by week</h2><div class="tbl-wrap"><table><thead><tr><th>Week from</th><th class="num">n</th><th class="num">RMSE persistence</th><th class="num">RMSE RF</th><th class="num">RMSE hybrid</th><th class="num">RF skill</th></tr></thead><tbody>' + h.weeks.map(function (w) { return '<tr><td>' + WS.day(Date.parse(w.start)) + (w.complete ? '' : ' <span class="note">(partial)</span>') + '</td><td class="num">' + w.n + '</td><td class="num">' + fmt(w.persistence.rmse, 1) + '</td><td class="num">' + fmt(w.rf.rmse, 1) + '</td><td class="num">' + fmt(w.hybrid.rmse, 1) + '</td>' + skc(w.skillRF) + '</tr>'; }).join('') + '</tbody></table></div><p class="note">Fixed models (trained once on January–March).</p></div>';
    html += '<div class="card"><h2>Rolling-origin weekly evaluation (t+10)</h2>' + (R.status !== 'complete' ? '<p>' + STATUS_PILL(R.status) + ' Not part of this run.</p>' : '<p class="note">' + esc(R.scheme) + '; ' + R.trees + ' trees per refit.</p><div class="tbl-wrap"><table><thead><tr><th>Week from</th><th class="num">Training rows</th><th class="num">n</th><th class="num">RMSE persistence</th><th class="num">RMSE RF</th><th class="num">Skill</th></tr></thead><tbody>' + R.weeks.map(function (w) { return '<tr><td>' + WS.day(Date.parse(w.weekStart)) + (w.complete ? '' : ' <span class="note">(partial)</span>') + '</td><td class="num">' + fmt(w.trainRows, 0) + '</td><td class="num">' + w.n + '</td><td class="num">' + fmt(w.persistence.rmse, 1) + '</td><td class="num">' + fmt(w.rf.rmse, 1) + '</td>' + skc(w.skill) + '</tr>'; }).join('') + '</tbody></table></div><p>Weekly skill spread: ' + WS.signed(R.skillMin * 100, 1) + '% (worst) · ' + WS.signed(R.skillMedian * 100, 1) + '% (median) · ' + WS.signed(R.skillMax * 100, 1) + '% (best).</p>') + '</div></div>';
    return html;
  };
  function hybridText(h) {
    var r = h.hybrid.rule, c = h.hybrid.candidates;
    var txt = r.kind === 'blend' ? 'Fixed blend: forecast = ' + fmt(r.weightRF, 1) + ' × RF + ' + fmt(1 - r.weightRF, 1) + ' × persistence.' : 'Switch: use the RF when the SD of the six readings up to the origin is above ' + fmt(r.tau, 1) + ' Wh (calibration ' + WS.pct(r.tauQuantile) + ' quantile), otherwise persistence.';
    var sel = h.hybrid.testSelection ? '<p>Test month selections: RF ' + fmt(h.hybrid.testSelection.rf, 0) + ', persistence ' + fmt(h.hybrid.testSelection.persistence, 0) + '.</p>' : '<p>A blend uses both models on every reading.</p>';
    var t = h.test, verdict = t.hybrid.all.rmse < t.persistence.all.rmse && t.hybrid.all.rmse < t.rf.all.rmse ? 'beat both parents' : t.hybrid.all.rmse < t.persistence.all.rmse ? 'beat persistence but not the RF' : t.hybrid.all.rmse < t.rf.all.rmse ? 'beat the RF but not persistence (a negative result)' : 'beat neither parent (a negative result)';
    return '<p><b>Locked rule:</b> ' + txt + '</p><p class="note">Chosen on calibration RMSE (blend ' + fmt(c.blend.calRMSE, 2) + ' vs switch ' + fmt(c['switch'].calRMSE, 2) + ' Wh) before the test month was scored.</p>' + sel + '<p>On the test month the hybrid <b>' + verdict + '</b>: RMSE ' + fmt(t.hybrid.all.rmse, 1) + ' vs persistence ' + fmt(t.persistence.all.rmse, 1) + ' and RF ' + fmt(t.rf.all.rmse, 1) + ' Wh.</p>';
  }
  WS.pages['research/models:after'] = function (root) {
    WS.$$('[data-h]', root).forEach(function (b) { b.onclick = function () { WS.save('evalH', +b.dataset.h); WS.render(); }; });
    var wk = WS.$('#ev-week', root); if (wk) wk.onchange = function () { WS.save('evalWeek', +wk.value); WS.render(); };
    var hz = WS.load('evalH', 10), name = 'predictions-h' + hz;
    var csv = WS.$('#ev-csv', root); if (csv) csv.onclick = function () {
      var p = WS.art[name], keys = ORDER, lines = ['origin_time,target_time,split,eligible_common,actual_wh,' + keys.map(function (k) { return 'pred_' + k; }).join(',') + ',rf_lo80,rf_hi80,rf_lo95,rf_hi95'];
      for (var i = 0; i < p.t.length; i++) lines.push([new Date(p.t[i] + p.originOffsetMin * 60000).toISOString(), new Date(p.t[i]).toISOString(), p.split[i], p.eligible[i], p.y[i]].concat(keys.map(function (k) { return p.models[k][i]; }), [p.lo80[i], p.hi80[i], p.lo95[i], p.hi95[i]]).join(','));
      WS.download('wattsense_predictions_t' + hz + 'min.csv', lines.join('\n'), 'text/csv');
    };
    var js = WS.$('#ev-json', root); if (js) js.onclick = function () { WS.download(name + '.json', JSON.stringify(WS.art[name]), 'application/json'); };
  };

  /* ================= Feature analysis ================= */
  WS.pages['research/features'] = function () {
    if (!need(['experiments'])) return head('Feature analysis') + WS.missing('The feature analysis');
    var F = WS.art.experiments.features, showAll = WS.load('shiftAll', false);
    var html = head('Feature analysis', 'What each input group is worth to the t+10 min models on the test month, measured by shuffling the group (signed grouped permutation importance) and by refitting without it (ablation).');
    var bars = function (imp) {
      var g = imp.groups, m = Math.max.apply(null, g.map(function (x) { return Math.abs(x.drop) + x.sd; }).concat([1e-6]));
      return g.map(function (x) {
        var left = 50 + Math.min(0, x.drop) / m * 50, w = Math.abs(x.drop) / m * 50;
        return '<div class="hbar"><span>' + esc(x.group) + '</span><div class="track" role="img" aria-label="' + esc(x.group) + ': ' + fmt(x.drop, 4) + '"><span style="left:' + left + '%;width:' + w + '%;background:' + (x.drop < 0 ? C.amber : C.blue) + '"></span><i class="zero" style="left:50%"></i></div><span class="num mono">' + WS.signed(x.drop, 4) + ' ± ' + fmt(x.sd, 4) + '</span></div>';
      }).join('');
    };
    html += '<div class="grid g2"><div class="card"><h2>Random Forest (with recent use)</h2>' + bars(F.importance.rf) + '<p class="note">Test R² before shuffling: ' + fmt(F.importance.rf.baseR2, 3) + '.</p></div><div class="card"><h2>Lag-free forest (anomaly “expected” model)</h2>' + bars(F.importance.rf_nolag) + '<p class="note">Test R² before shuffling: ' + fmt(F.importance.rf_nolag.baseR2, 3) + '.</p></div></div>';
    html += '<div class="card note">Bars show the drop in test R² when one group is shuffled (mean ± SD over ' + WS.art.manifest.config.importanceReps + ' shuffles). Amber bars are negative: shuffling the group <i>improved</i> test R². That is not proof that the input is noise. It can also mean the relationship learned in January–March no longer held in May.</div>';
    html += '<div class="card"><h2>Ablation (refit without a group)</h2>' + (F.ablationRun ? '<div class="tbl-wrap"><table><thead><tr><th>Variant</th><th class="num">Inputs</th><th class="num">n</th><th class="num">RMSE</th><th class="num">R²</th><th class="num">Skill vs persistence</th></tr></thead><tbody>' + F.ablation.map(function (a) { return '<tr' + (a.id === 'all_features' ? ' class="ref"' : '') + '><td>' + esc(a.label) + '</td><td class="num">' + a.nFeatures + '</td><td class="num">' + fmt(a.test.n, 0) + '</td><td class="num">' + fmt(a.test.rmse, 1) + '</td>' + r2c(a.test.r2) + skc(a.skill) + '</tr>'; }).join('') + '</tbody></table></div><p class="note">Same test readings for every variant. ' + F.ablationTrees + ' trees each.</p>' : '<p>' + STATUS_PILL('not run') + '</p>') + '</div>';
    var sh = F.shift.test, list = showAll ? sh : sh.slice(0, 12);
    html += '<div class="card"><h2>Distribution shift: test month vs training</h2><div class="tbl-wrap"><table><thead><tr><th>Input</th><th class="num">Outside training range</th><th class="num">Above max</th><th class="num">Below min</th><th class="num">Training range</th><th class="num">Mean shift (training SD)</th></tr></thead><tbody>' + list.map(function (s) { return '<tr><td>' + esc(s.name) + '</td><td class="num">' + WS.pct(s.outside, 1) + '</td><td class="num">' + WS.pct(s.above, 1) + '</td><td class="num">' + WS.pct(s.below, 1) + '</td><td class="num">' + fmt(s.trainMin, 1) + ' to ' + fmt(s.trainMax, 1) + '</td><td class="num">' + WS.signed(s.shiftSD, 2) + '</td></tr>'; }).join('') + '</tbody></table></div><p class="pager">Showing ' + list.length + ' of ' + sh.length + ' inputs. <button class="btn small" id="sh-all">' + (showAll ? 'Show top 12' : 'Show all ' + sh.length) + '</button></p></div>';
    return html;
  };
  WS.pages['research/features:after'] = function (root) { var b = WS.$('#sh-all', root); if (b) b.onclick = function () { WS.save('shiftAll', !WS.load('shiftAll', false)); WS.render(); }; };

  /* ================= Anomaly testing ================= */
  WS.pages['research/anomaly'] = function () {
    if (!need(['experiments', 'events'])) return head('Anomaly testing') + WS.missing('The anomaly results');
    var X = WS.art.experiments.injection, EV = WS.art.events, th = EV.thresholds;
    var html = head('Anomaly testing', 'Three detectors compared on loads injected into copies of the held-out month. Expected use comes from the lag-free forest; thresholds come from the calibration month.');
    html += '<div class="grid g4">' + kpi('Test readings', fmt(EV.testN, 0), 'May 2016, held out') + kpi('Flagged readings (hour-aware 95%)', fmt(EV.flagged, 0), WS.pct(EV.flagged / EV.testN, 1) + ' of readings') + kpi('Alerts after merging', fmt(EV.events.length, 0), esc(EV.groupingRule)) + kpi('High severity', fmt(EV.events.filter(function (e) { return e.severity === 'high'; }).length, 0), 'any reading above the hour 99% threshold') + '</div>';
    html += '<div class="card"><h2>Hour-dependent thresholds (excess over expected, Wh per reading)</h2>' + WS.lineChart({ x: th.hour95.map(function (_, i) { return Date.UTC(2016, 0, 1, i); }), series: [{ y: th.hour95, color: C.amber, label: '95% (alert)' }, { y: th.hour99, color: C.red, label: '99% (high severity)' }, { y: th.hour95.map(function () { return th.global95; }), color: C.muted, dash: true, label: 'one global 95% threshold' }], yLabel: 'Wh above expected', height: 220, title: 'Thresholds by hour' }) + '<p class="note">Conformal one-sided quantiles of calibration residuals, each hour pooled with its neighbours (' + th.nPerHour[0] + '–' + Math.max.apply(null, th.nPerHour) + ' residuals per hour). Static rule cut-off: ' + fmt(th.top5CutWh, 0) + ' Wh (training 95th percentile).</p></div>';
    if (!X || X.status !== 'complete') return html + '<div class="card"><h2>Injection study</h2><p>' + STATUS_PILL(X ? X.status : 'not run') + '</p></div>';
    var ids = X.detectors.map(function (d) { return d.id; });
    html += '<div class="card"><h2>Flag rate on unmodified data</h2><table><thead><tr><th>Detector</th><th class="num">Flagged readings</th><th class="num">Rate</th><th class="num">Grouped events</th></tr></thead><tbody>' + X.detectors.map(function (d) { var n = X.natural[d.id]; return '<tr><td>' + esc(d.label) + '</td><td class="num">' + fmt(n.flags, 0) + '</td><td class="num">' + WS.pct(n.rate, 1) + '</td><td class="num">' + n.events + '</td></tr>'; }).join('') + '</tbody></table><p class="note">This is how often each detector fires on the real month. Some of those readings may be genuinely unusual, so it is <b>not a false-alarm rate</b>.</p></div>';
    html += '<div class="card"><h2>Injected loads: recall, precision, F1 and delay</h2><div class="tbl-wrap"><table><thead><tr><th>Load</th><th>Duration</th><th class="num">Energy / event</th>' + X.detectors.map(function (d) { return '<th class="num" colspan="4">' + esc(d.id.replace('_', ' ')) + '</th>'; }).join('') + '</tr><tr><th></th><th></th><th></th>' + ids.map(function () { return '<th class="num">Recall</th><th class="num">Prec.</th><th class="num">F1</th><th class="num">Delay</th>'; }).join('') + '</tr></thead><tbody>' + X.configs.map(function (c) { return '<tr><td>+' + c.watts + ' W</td><td>' + c.minutes + ' min</td><td class="num">' + fmt(c.injectedWhPerEvent, 0) + ' Wh</td>' + ids.map(function (id) { var d = c.detectors[id]; return '<td class="num">' + WS.pct(d.recall) + '</td><td class="num">' + WS.pct(d.precision) + '</td><td class="num"><b>' + fmt(d.f1, 2) + '</b></td><td class="num">' + (d.meanDelayMin == null ? '—' : fmt(d.meanDelayMin, 0) + ' min') + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>' +
      '<p class="note">' + X.injectPerConfig + ' injections per setting (seed ' + X.seed + '), at random non-overlapping times with at least an hour between them. Detectors: ' + X.detectors.map(function (d) { return '<b>' + esc(d.id) + '</b> = ' + esc(d.label); }).join('; ') + '. Delay: minutes from injection start to the first flag inside it.</p><p class="note">' + esc(X.notes) + '</p></div>';
    var mean = function (id, k) { return E.mean(X.configs.map(function (c) { return c.detectors[id][k]; })); };
    html += '<div class="card"><h2>Average over the 9 settings</h2><table><thead><tr><th>Detector</th><th class="num">Recall</th><th class="num">Precision (lower bound)</th><th class="num">F1</th></tr></thead><tbody>' + X.detectors.map(function (d) { return '<tr><td>' + esc(d.label) + '</td><td class="num">' + WS.pct(mean(d.id, 'recall'), 1) + '</td><td class="num">' + WS.pct(mean(d.id, 'precision'), 1) + '</td><td class="num">' + fmt(mean(d.id, 'f1'), 3) + '</td></tr>'; }).join('') + '</tbody></table><p class="note">Simulated loads on real background data. This tests detection of added energy; it does not show that real flagged events were faults.</p></div>';
    return html;
  };

  /* ================= Economic analysis ================= */
  WS.pages['research/econ'] = function () {
    var html = head('Economic analysis', 'Measured monthly appliance energy priced on editable tariffs, and a backtest of month-end projections. Prices are assumptions; energy is measured.');
    if (!need(['summaries', 'experiments'])) return html + WS.missing('The monthly summaries');
    var tariffs = WS.tariffs(), months = WS.art.summaries.months;
    html += '<div class="card"><h2>Monthly bills by tariff <span class="tag estimate">Estimate</span></h2><div class="tbl-wrap"><table><thead><tr><th>Month</th><th class="num">Days</th><th class="num">kWh (Appliances)</th><th class="num">kWh per 30 days</th>' + tariffs.map(function (t) { return '<th class="num">' + esc(t.name.split(',')[0].split('(')[0]) + '</th>'; }).join('') + '</tr></thead><tbody>' + months.map(function (m) {
      var mo = WS.MN.indexOf(m.label.split(' ')[0]) + 1, partial = m.days < 28;
      return '<tr><td>' + esc(m.label) + (partial ? ' <span class="note">(partial)</span>' : '') + '</td><td class="num">' + fmt(m.days, 1) + '</td><td class="num">' + fmt(m.kwh, 1) + '</td><td class="num">' + fmt(m.kwhPer30, 1) + '</td>' + tariffs.map(function (t) { return '<td class="num">' + WS.money(t, E.billTotal(t, t.type === 'tou' ? { kwh: m.kwhPer30, hourly: hourlyShare(m.kwhPer30) } : m.kwhPer30, { month: mo })) + '</td>'; }).join('') + '</tr>';
    }).join('') + '</tbody></table></div><p class="note">Bills use kWh per 30 days so partial months compare fairly. Appliances channel only, so these are partial bills. The TOU column spreads energy by the dataset\'s average hourly profile.</p></div>';
    var B = WS.art.experiments.budget;
    html += '<div class="card"><h2>Month-end projection backtest</h2>' + (B.completeMonths ? '<p>' + STATUS_PILL('limited evidence') + ' <b>Limited evidence:</b> ' + esc(B.note) + '</p>' +
      WS.lineChart({ x: B.byDay.map(function (d) { return Date.UTC(2016, 0, d.day); }), series: [{ y: B.byDay.map(function (d) { return d.mapeRunRate * 100; }), color: C.blue, label: 'Run rate (month-to-date ÷ days × month length)' }, { y: B.byDay.map(function (d) { return d.mapeRecent7 * 100; }), color: C.emerald, dash: true, label: 'App method (month-to-date + last 7 days\' rate × days left)' }], yLabel: '% abs. error', height: 220, title: 'Absolute percentage error of the month-end projection by billing day' }).replace(/>[0-9]+ Jan</g, function (s) { return '>day ' + s.slice(1, -5) + '<'; }) +
      '<p>Mean absolute error over every billing day: run rate <b>' + WS.pct(B.mapeRunRate, 1) + '</b>, app method <b>' + WS.pct(B.mapeRecent7, 1) + '</b>. Months: ' + B.months.map(function (m) { return esc(m.month) + (m.complete ? ' (' + fmt(m.actualKWh, 1) + ' kWh)' : ' (incomplete, excluded)'); }).join(', ') + '. Each day uses only readings up to the end of that day; n = ' + B.completeMonths + ' month(s) per day.</p>' : '<p>' + STATUS_PILL('not run') + '</p>') + '</div>';
    html += '<div class="grid g2"><div class="card"><h2>Tariff editor</h2><div class="form-row edit-only"><label>Tariff<select id="tf-sel">' + tariffs.map(function (t, i) { return '<option value="' + i + '">' + esc(t.name) + '</option>'; }).join('') + '</select></label><button class="btn" id="tf-new">Duplicate as new</button><button class="btn" id="tf-reset">Restore defaults</button><button class="btn" id="tf-export">Export JSON</button><label>Import JSON<input type="file" id="tf-import" accept=".json,application/json"></label></div><textarea id="tf-json" rows="16" spellcheck="false" aria-label="Tariff JSON">' + esc(JSON.stringify(tariffs[0], null, 2)) + '</textarea><div class="form-row" style="margin-top:8px"><button class="btn primary" id="tf-save">Validate and save</button><span id="tf-msg" class="note" role="status"></span></div></div>';
    html += '<div class="card"><h2>Why shifting alone does not cut a tiered bill</h2><p>Monthly tiered and flat tariffs price the month\'s total kWh. Moving a wash from 18:00 to 23:00 leaves the total, and so the bill, unchanged. Only a time-of-use tariff rewards shifting, and only by the price gap between periods.</p><p class="note">Effective dates: a tariff with no verified effective date is applied hypothetically and labelled so in Bill &amp; budget. Tier boundaries belong to the lower tier (for example, exactly 200 kWh is billed in tier 1). The validation tests check every boundary of the default tariffs.</p></div></div>';
    return html;
  };
  function hourlyShare(kwh) { var h = WS.art.summaries.hourly, s = h.reduce(function (a, b) { return a + b; }, 0); return h.map(function (v) { return kwh * v / s; }); }
  WS.pages['research/econ:after'] = function (root) {
    var list = WS.tariffs(), sel = WS.$('#tf-sel', root), ta = WS.$('#tf-json', root), msg = WS.$('#tf-msg', root);
    if (!sel) return;
    sel.onchange = function () { ta.value = JSON.stringify(list[+sel.value], null, 2); msg.textContent = ''; };
    WS.$('#tf-save', root).onclick = function () {
      var obj; try { obj = JSON.parse(ta.value); } catch (e) { msg.textContent = 'Not valid JSON: ' + e.message; return; }
      var err = E.validateTariff(obj); if (err.length) { msg.textContent = err.join(' '); return; }
      var i = +sel.value, dup = list.findIndex(function (t, j) { return t.id === obj.id && j !== i; });
      if (dup >= 0) { msg.textContent = 'Another tariff already uses the id "' + obj.id + '".'; return; }
      var s = WS.settings(); if (list[i].id === s.tariffId) { s.tariffId = obj.id; WS.saveSettings(s); }
      list[i] = obj; WS.save('tariffs', list); WS.render();
    };
    WS.$('#tf-new', root).onclick = function () { var c = JSON.parse(JSON.stringify(list[+sel.value])); c.id = c.id + '-copy-' + Date.now().toString(36); c.name = c.name + ' (copy)'; list.push(c); WS.save('tariffs', list); WS.render(); };
    WS.$('#tf-reset', root).onclick = function () { WS.save('tariffs', null); localStorage.removeItem('ws3:tariffs'); WS.render(); };
    WS.$('#tf-export', root).onclick = function () { WS.download('wattsense_tariffs.json', JSON.stringify(list, null, 2), 'application/json'); };
    WS.$('#tf-import', root).onchange = function (e) {
      var f = e.target.files[0]; if (!f) return;
      f.text().then(function (t) { var arr = JSON.parse(t); if (!Array.isArray(arr)) arr = [arr]; var bad = arr.map(E.validateTariff).filter(function (x) { return x.length; }); if (bad.length) { msg.textContent = 'Import refused: ' + bad[0].join(' '); return; } WS.save('tariffs', arr); WS.render(); }).catch(function (er) { msg.textContent = 'Import failed: ' + er.message; });
    };
  };

  /* ================= Methods & sources ================= */
  WS.pages['research/methods'] = function () {
    var man = WS.art.manifest;
    var html = head('Methods & sources', 'How the saved results were made, how to check them, and how to rerun everything.');
    html += '<div class="card"><h2>Pipeline</h2><ol>' +
      '<li><b>Ingest.</b> The unmodified UCI CSV is hashed (SHA-256), its rows counted (expected 19,735) and its columns, time range, gaps, duplicates and missing cells checked. Rows with an unreadable time or negative energy would be excluded and counted; none were.</li>' +
      '<li><b>Features at the forecast origin.</b> For a target time t and horizon h ∈ {10, 30, 60} min, the origin is o = t − h. Inputs: Appliances at o, at o − 50 min and their 1-hour mean; lights and all room and weather sensors at o; hour, weekday and weekend of t (known in advance). Nothing measured after o is used.</li>' +
      '<li><b>Calendar split by target time.</b> Training: January–March; calibration: April; test: May (to 27 May 18:00). Bin edges, the weekly profile and the 90th/95th percentiles come from training rows.</li>' +
      '<li><b>Models.</b> A direct Random Forest per horizon (histogram splits, ≤128 bins, depth ≤ 20, min leaf 2, mtry = inputs/3, ' + (man ? man.config.nTrees : 100) + ' trees, fixed seeds), a lag-free forest, persistence, same time yesterday, the weekly profile and an adaptive hybrid whose rule is fixed on calibration RMSE.</li>' +
      '<li><b>Scoring.</b> All models on the identical test readings; MAE, RMSE, R², bias, skill = 1 − RMSE/RMSE(persistence); day-block bootstrap CIs; spike, quiet and 17–21 h subsets.</li>' +
      '<li><b>Uncertainty.</b> Split-conformal absolute-residual intervals from calibration residuals (per 4-hour block and global), with empirical test coverage overall and by hour.</li>' +
      '<li><b>Anomalies.</b> Expected = lag-free forest. One-sided conformal 95%/99% thresholds per hour (pooled with neighbouring hours) from calibration residuals. Flags in the test month are merged into events (gaps ≤ 20 min).</li>' +
      '<li><b>Experiments.</b> Injected loads, ablations, signed grouped permutation importance, rolling-origin weekly refits and a month-end budget backtest, each with its own status and denominator.</li></ol>' +
      '<p class="note">What the data cannot support: one house, one season (winter to spring 2016), no device labels, no occupancy, no live meter, no measured savings. Results do not generalise to other homes without new data.</p></div>';
    // artifacts
    html += '<div class="card"><h2>Saved results and integrity</h2>' + (man ? '<p>Generated <b>' + esc(man.generatedAt) + '</b> by pipeline ' + esc(man.version) + ' in ' + (man.runtimeSec.wallClockSec != null ? fmt(man.runtimeSec.wallClockSec, 1) + ' s (wall clock)' : 'an unrecorded time') + '. Seeds: ' + esc(JSON.stringify(man.config.seeds)) + '.</p><div class="tbl-wrap"><table><thead><tr><th>Artifact</th><th class="num">Bytes</th><th>SHA-256 (manifest)</th><th>Status</th><th></th></tr></thead><tbody>' + Object.keys(man.artifacts).map(function (k) { var st = WS.status[k] || 'not loaded yet'; return '<tr><td>results/' + esc(k) + '.json</td><td class="num">' + fmt(man.artifacts[k].bytes, 0) + '</td><td class="mono">' + esc(man.artifacts[k].sha256) + '</td><td>' + (st === 'ok' ? '<span class="status ok">verified</span>' : st === 'mismatch' ? '<span class="status bad">does not match</span>' : st === 'missing' ? '<span class="status bad">missing</span>' : '<span class="status">' + esc(st) + '</span>') + '</td><td><button class="btn small" data-dl="' + esc(k) + '">Download</button></td></tr>'; }).join('') + '</tbody></table></div><div class="form-row" style="margin-top:10px"><button class="btn" id="m-verify">Load and verify all</button><button class="btn" id="m-man">Download manifest</button></div>' : WS.missing('The manifest')) + '</div>';
    // validation
    html += '<div class="card"><h2>Validation tests</h2><p>Code checks on synthetic inputs: the 3.0 pipeline (hashing, horizon leakage, calendar split, hybrid, injection energy, budget look-ahead, artifact round trip) plus the full 2.0 suite (loading, metrics, conformal intervals, thresholds, every tariff boundary, budget, appliances). They check the code, not any scientific claim.</p><button class="btn primary" id="m-tests">Run all tests</button> <span id="m-tests-sum" role="status"></span><div id="m-tests-out"></div></div>';
    // custom run
    html += '<div class="card edit-only"><h2>Custom upload and retrain</h2><p>Runs the same pipeline in this browser on a CSV you choose. The result replaces the saved results <b>in memory only</b>, is labelled as a custom run, and is lost on reload. The saved files are never changed.</p><div class="form-row"><label>CSV in the UCI layout<input type="file" id="c-file" accept=".csv,text/csv"></label><label>Trees per forest<input type="number" id="c-trees" min="5" max="200" value="50"></label><label style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" id="c-quick" checked> Skip rolling-origin and ablations (faster)</label><button class="btn primary" id="c-run">Retrain</button></div><p id="c-msg" class="note" role="status"></p></div>';
    html += '<div class="card"><h2>References</h2><ul><li>Candanedo, L. M., Feldheim, V., Deramaix, D. (2017). Data driven prediction models of energy use of appliances in a low-energy house. <i>Energy and Buildings</i> 140, 81–97. <a href="https://doi.org/10.1016/j.enbuild.2017.01.083" target="_blank" rel="noopener">doi:10.1016/j.enbuild.2017.01.083</a></li><li>UCI Machine Learning Repository: <a href="https://archive.ics.uci.edu/dataset/374/appliances-energy-prediction" target="_blank" rel="noopener">Appliances Energy Prediction</a> (CC BY 4.0).</li><li>Split-conformal prediction: Lei, G\'Sell, Rinaldo, Tibshirani, Wasserman (2018), Distribution-free predictive inference for regression, <i>JASA</i> 113(523).</li><li>Random forests: Breiman (2001), <i>Machine Learning</i> 45, 5–32.</li></ul>' +
      '<p class="note">Earlier versions: <a href="Energy%20Watchdog%202.0.html">Energy Watchdog 2.0</a> (in-browser training, kept unchanged). The 200-point question: no 200-row limit exists in the 2.0 or 3.0 analysis code; 2.0 paged event cards 12 at a time and listed the 12 largest shift rows. In 3.0 every list shows its full count with paging or “show all”, and exports contain every row.</p><p class="note">WattSense 3.0 · Group 6 · Capstone II. Rerun offline: <span class="mono">powershell -ExecutionPolicy Bypass -File wattsense-3\\tools\\precompute.ps1</span>.</p></div>';
    return html;
  };
  WS.pages['research/methods:after'] = function (root) {
    WS.$$('[data-dl]', root).forEach(function (b) { b.onclick = function () { var k = b.dataset.dl; WS.artifact(k).then(function (o) { if (o) WS.download(k + '.json', JSON.stringify(o), 'application/json'); else alert('This file is missing or failed its integrity check.'); }); }; });
    var v = WS.$('#m-verify', root); if (v) v.onclick = function () { v.disabled = true; v.textContent = 'Verifying…'; Promise.all(Object.keys(WS.art.manifest.artifacts).map(WS.artifact)).then(function () { WS.render(); }); };
    var mm = WS.$('#m-man', root); if (mm) mm.onclick = function () { WS.download('manifest.json', JSON.stringify(WS.art.manifest, null, 2), 'application/json'); };
    WS.$('#m-tests', root).onclick = function () { runTests(WS.$('#m-tests-out', root), WS.$('#m-tests-sum', root)); };
    var run = WS.$('#c-run', root); if (run) run.onclick = function () {
      var f = WS.$('#c-file', root).files[0], msg = WS.$('#c-msg', root); if (!f) { msg.textContent = 'Choose a CSV first.'; return; }
      run.disabled = true;
      f.text().then(function (text) {
        var trees = Math.max(5, Math.min(200, +WS.$('#c-trees', root).value || 50)), quick = WS.$('#c-quick', root).checked;
        return P.computeArtifacts(text, { nTrees: trees, ablationTrees: trees, rollingTrees: Math.max(5, trees >> 1), runRolling: !quick, runAblation: !quick, bootReps: 200, sourceName: f.name }, function (m, p) { msg.textContent = m + ' (' + Math.round(p * 100) + '%)'; return new Promise(function (r) { setTimeout(r, 0); }); });
      }).then(function (art) {
        var files = P.serialize(art);
        Object.keys(files).forEach(function (k) { WS.art[k] = JSON.parse(files[k]); WS.status[k] = 'ok'; });
        WS.custom = { name: f.name }; WS.prepSeries(); WS.setCursor(WS.S.n - 1, true); WS.render();
      }).catch(function (e) { msg.textContent = 'Failed: ' + e.message; run.disabled = false; });
    };
  };
  async function runTests(out, sum) {
    out.innerHTML = ''; sum.textContent = 'Running…';
    var res = await window.WattSenseTests.run(function (r, i, n) { sum.textContent = 'Running ' + i + ' of ' + n + '…'; return new Promise(function (ok) { setTimeout(ok, 0); }); });
    var fail = res.filter(function (r) { return !r.pass; });
    sum.innerHTML = fail.length ? '<span class="status bad">' + (res.length - fail.length) + ' of ' + res.length + ' passed</span>' : '<span class="status ok">All ' + res.length + ' passed</span>';
    out.innerHTML = '<div class="tbl-wrap" style="max-height:420px;margin-top:10px"><table><thead><tr><th>Suite</th><th>Group</th><th>Test</th><th>Result</th></tr></thead><tbody>' + res.map(function (r) { return '<tr><td>' + r.suite + '</td><td>' + esc(r.group) + '</td><td>' + esc(r.name) + (r.detail ? '<div class="note">' + esc(r.detail) + '</div>' : '') + '</td><td>' + (r.pass ? '<span class="status ok">pass</span>' : '<span class="status bad">FAIL</span>') + '</td></tr>'; }).join('') + '</tbody></table></div>';
    return res;
  }

  /* ---------- headless hooks: ?selftest runs every test; ?uitest visits every page ---------- */
  WS.headless = async function () {
    var q = new URLSearchParams(location.search);
    if (!q.has('selftest') && !q.has('uitest')) return;
    var out = document.createElement('pre'); out.id = 'selftest-out'; out.hidden = true;
    if (q.has('selftest')) {
      var res = await window.WattSenseTests.run();
      out.textContent = JSON.stringify(res);
    } else {
      var log = [], check = function (name, cond, detail) { log.push({ suite: 'ui', group: 'UI', name: name, pass: !!cond, detail: cond ? '' : (detail || '') }); };
      var wait = function () { return new Promise(function (r) { setTimeout(r, 50); }); };
      var settle = async function () { for (var k = 0; k < 40; k++) { await wait(); if (!WS.$('#page .loading')) break; } };
      await settle();
      check('cold open: manifest and core results verified', ['manifest', 'metrics', 'experiments', 'events', 'summaries'].every(function (k) { return WS.status[k] === 'ok'; }), JSON.stringify(WS.status));
      check('cold open: no integrity banner', !WS.$('#page .alert.bad.banner'), WS.$('#page').textContent.slice(0, 200));
      check('cold open: lands on Consumer → Overview', WS.mode === 'consumer' && WS.page === 'overview');
      for (var mode in WS.NAV) for (var i = 0; i < WS.NAV[mode].length; i++) {
        var pg = WS.NAV[mode][i][0]; WS.go(mode, pg); await settle(); await wait(); await wait();
        var txt = WS.$('#page').textContent;
        check('page renders: ' + mode + '/' + pg, WS.$('#page h1') && !/failed to render/.test(txt) && !/Not available/.test(txt), txt.slice(0, 160));
      }
      // date filter and replay
      WS.go('consumer', 'overview'); await settle();
      var target = Date.UTC(2016, 4, 10, 19, 0); WS.setCursor(WS.idxAt(target)); await settle();
      check('date control moves the replay', WS.now() === target, WS.dt(WS.now()));
      check('upcoming demand available inside the test month', WS.upcoming().every(function (u) { return !u.none; }));
      WS.setCursor(WS.S.n - 1); await settle();
      check('upcoming demand available at the last reading (frontier)', WS.upcoming().every(function (u) { return !u.none; }));
      var st = WS.cycleStatus(WS.cursor, 1, 100), manual = 0, d0 = Date.UTC(2016, 4, 1);
      for (var k = 0; k < WS.S.n; k++) if (WS.S.t[k] >= d0 && k <= WS.cursor) manual += WS.S.wh[k];
      check('cycle-to-date kWh = Σ Wh / 1000 (May)', Math.abs(st.mtdKWh - manual / 1000) < 1e-9, st.mtdKWh + ' vs ' + manual / 1000);
      WS.save('alertsAll', true); WS.save('alertsShown', 12); WS.save('alertsSev', 'all');
      WS.go('consumer', 'alerts'); await settle();
      var nCards = WS.$$('#page article.ev').length, total = WS.art.events.events.length;
      check('alert cards render (first page of 12)', nCards === Math.min(12, total), nCards + ' of ' + total);
      var more = WS.$('#al-more'); if (more) { more.click(); await settle(); }
      check('"show more" paginates', WS.$$('#page article.ev').length === Math.min(24, total), String(WS.$$('#page article.ev').length));
      WS.save('alertsShown', 12); WS.save('alertsAll', false);
      WS.go('research', 'models'); await settle(); await wait();
      var p10 = WS.art['predictions-h10'];
      check('prediction records verified and complete', WS.status['predictions-h10'] === 'ok' && p10 && p10.t.length === WS.art.manifest.rows.eligible[0].cal + WS.art.manifest.rows.eligible[0].test, p10 ? String(p10.t.length) : 'none');
      check('no 200-row cap in predictions', p10 && p10.t.length > 200);
      WS.go('hardware', 'meter'); await settle();
      check('hardware simulation: replay bar hidden and labelled simulation only', WS.$('#context').hidden && /Simulation only/.test(WS.$('#page').textContent));
      await new Promise(function (r) { setTimeout(r, 2100); });
      var clock = WS.$('#hw-clock') ? WS.$('#hw-clock').textContent : '', pk = WS.$('#hw-packet') ? JSON.parse(WS.$('#hw-packet').textContent) : {};
      check('hardware simulation: clock advances and the packet is marked simulated', /Elapsed: [1-9]/.test(clock) && pk.simulated === true, clock);
      WS.go('research', 'methods'); await settle();
      check('leaving the simulation stops its timer and shows the replay bar again', !WS.leave && !WS.$('#context').hidden);
      out.textContent = JSON.stringify(log);
      WS.go('consumer', 'overview');
    }
    document.body.appendChild(out);
  };
})();
