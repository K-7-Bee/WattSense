/* WattSense 3.0 consumer mode: plain-language views on the measured history and saved forecasts. */
(function () {
  'use strict';
  var WS = window.WS, E = window.EnergyEngine, DAY = 86400000, STEP = 600000;
  var C = { blue: '#2563EB', emerald: '#10B981', amber: '#F59E0B', navy: '#0F172A', red: '#DC2626', muted: '#94A3B8' };
  var esc = WS.esc, fmt = WS.fmt;

  /* ---------- settings shared by the consumer pages ---------- */
  function lastCompleteMonthKWh() {
    var d = WS.art.summaries.daily, byM = {};
    d.forEach(function (x) { var m = x.date.slice(0, 7); byM[m] = byM[m] || { kwh: 0, days: 0, complete: true }; byM[m].kwh += x.kwh; byM[m].days++; if (!x.complete) byM[m].complete = false; });
    var best = null;
    Object.keys(byM).sort().forEach(function (m) { var dim = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate(); if (byM[m].complete && byM[m].days === dim) best = { month: m, kwh: byM[m].kwh }; });
    return best;
  }
  WS.settings = function () {
    var s = WS.load('settings', null);
    if (!s) {
      var lm = lastCompleteMonthKWh();
      s = { targetKWh: lm ? Math.round(lm.kwh / 5) * 5 : 100, targetFrom: lm ? 'last complete month (' + lm.month + ': ' + fmt(lm.kwh, 1) + ' kWh, rounded)' : 'placeholder', cycleDay: 1, tariffId: 'be-flat-2016', cutPct: 25 };
    }
    return s;
  };
  WS.saveSettings = function (s) { WS.save('settings', s); };
  WS.tariffs = function () { return WS.load('tariffs', null) || JSON.parse(JSON.stringify(E.DEFAULT_TARIFFS)); };
  WS.tariff = function () { var s = WS.settings(), list = WS.tariffs(); return list.filter(function (t) { return t.id === s.tariffId; })[0] || list[0]; };
  WS.appliances = function () { return WS.load('appliances', []); };

  /* ---------- billing-cycle status at the replay cursor (never reads past it) ---------- */
  WS.cycleStatus = function (c, startDay, target) {
    var t = WS.S.t, now = t[c], d = new Date(now), y = d.getUTCFullYear(), m = d.getUTCMonth();
    var start = Date.UTC(y, m, startDay); if (start > now) start = Date.UTC(y, m - 1, startDay);
    var sd = new Date(start), end = Date.UTC(sd.getUTCFullYear(), sd.getUTCMonth() + 1, startDay);
    var a = WS.idxAt(start - 1) + 1, mtd = WS.sumWh(a, c) / 1000, nIn = c - a + 1;
    var elapsed = (now + STEP - start) / DAY, total = (end - start) / DAY, left = Math.max(0, total - elapsed);
    var from = WS.idxAt(now + STEP - 7 * DAY - 1) + 1, nR = c - from + 1, rate = nR > 0 ? WS.sumWh(from, c) / 1000 / (nR / 144) : NaN;
    var projected = mtd + (isFinite(rate) ? rate * left : 0), remaining = target - mtd;
    var status = remaining < 0 ? 'over' : projected <= target ? 'on-track' : projected <= target * 1.1 ? 'at-risk' : 'over';
    var hourly = []; for (var h = 0; h < 24; h++) hourly.push(0);
    for (var i = a; i <= c; i++) hourly[new Date(t[i]).getUTCHours()] += WS.S.wh[i] / 1000;
    return { start: start, end: end, totalDays: total, elapsedDays: elapsed, daysLeft: left, mtdKWh: mtd, readings: nIn, coverage: nIn / (elapsed * 144), recentRate: rate, recentDays: nR / 144, projectedKWh: projected, remainingKWh: remaining, dailyAllowance: left > 0 ? Math.max(0, remaining) / left : 0, status: status, targetKWh: target, hourly: hourly, startIdx: a };
  };
  var STATUS_TXT = { 'on-track': ['ok', 'On track'], 'at-risk': ['warn', 'At risk'], over: ['bad', 'Over target'] };
  WS.statusHtml = function (s) { var x = STATUS_TXT[s]; return '<span class="status ' + x[0] + '">' + x[1] + '</span>'; };
  WS.money = function (cfg, v) { return (cfg.symbol || '') + fmt(v, cfg.decimals == null ? 2 : cfg.decimals); };
  function billFor(cfg, kwh, hourly, month) { return E.bill(cfg, cfg.type === 'tou' ? { kwh: kwh, hourly: hourly } : kwh, { month: month }); }

  /* ---------- upcoming demand at the cursor ---------- */
  WS.upcoming = function () {
    var c = WS.cursor, out = [], fr = WS.art.summaries.frontier;
    [1, 3, 6].forEach(function (h) {
      var i = c + h, rec = null;
      if (i < WS.S.n && WS.S.t[i] - WS.S.t[c] === h * STEP) { var p = WS.forecastAt(i, h); if (p != null) rec = { h: h, target: WS.S.t[i], wh: p, band: WS.bandAt(i, h, 0.8) }; }
      else if (c === WS.S.n - 1 && fr) { var f = fr.forecasts.filter(function (x) { return x.h === h; })[0]; if (f) rec = { h: h, target: Date.parse(f.target), wh: f.hybrid, band: [f.lo80, f.hi80], frontier: true }; }
      out.push(rec || { h: h, none: true });
    });
    return out;
  };

  function todayUsage() {
    var c = WS.cursor, now = WS.now(), d0 = Math.floor(now / DAY) * DAY, a = WS.idxAt(d0 - 1) + 1, kwh = WS.sumWh(a, c) / 1000, off = now - d0, past = [];
    for (var k = 1; k <= 7; k++) {
      var s = d0 - k * DAY, ia = WS.idxAt(s - 1) + 1, ib = WS.idxAt(s + off);
      if (ia >= 0 && ib >= ia && WS.S.t[ia] === s && ib - ia === (off / STEP)) past.push(WS.sumWh(ia, ib) / 1000);
    }
    return { kwh: kwh, typical: past.length ? E.mean(past) : NaN, nDays: past.length, readings: c - a + 1 };
  }

  function kpi(label, value, sub, tag) { return '<div class="card kpi"><div class="label"><span>' + label + '</span>' + (tag || '') + '</div><div class="value">' + value + '</div><div class="sub">' + sub + '</div></div>'; }
  var T_MEAS = '<span class="tag measured">Measured</span>', T_FC = '<span class="tag forecast">Forecast</span>', T_EST = '<span class="tag estimate">Estimate</span>', T_USER = '<span class="tag user">Your input</span>';

  function usageChart(hours, title) {
    var c = WS.cursor, a = Math.max(0, WS.idxAt(WS.now() - hours * 3600000)), x = [], obs = [], exp = [], lo = [], hi = [];
    for (var i = a; i <= c; i++) { x.push(WS.S.t[i]); obs.push(WS.S.wh[i]); var f = WS.forecastAt(i, 1); exp.push(f); var b = WS.bandAt(i, 1, 0.8); lo.push(b ? b[0] : null); hi.push(b ? b[1] : null); }
    var any = exp.some(function (v) { return v != null; });
    var series = [{ y: obs, color: C.blue, label: 'Observed (measured)', width: 1.8 }];
    if (any) series.push({ y: exp, color: C.emerald, dash: true, label: 'Expected: forecast made 10 min earlier' });
    var html = WS.lineChart({ x: x, series: series, band: any ? { lo: lo, hi: hi, color: C.emerald, label: '80% forecast range' } : null, yLabel: 'Wh per 10 min', title: title });
    if (!any) html += '<p class="note">Expected values are shown only from ' + WS.day(WS.forecastStart()) + ', the months the models never trained on. Before that, only measured use is shown.</p>';
    return html;
  }

  /* ================= Overview ================= */
  WS.pages['consumer/overview'] = function () {
    if (!WS.S) return WS.missing('The measured series');
    var s = WS.settings(), cfg = WS.tariff(), st = WS.cycleStatus(WS.cursor, s.cycleDay, s.targetKWh), tu = todayUsage(), month = new Date(WS.now()).getUTCMonth() + 1;
    var b = billFor(cfg, st.projectedKWh, st.hourly, month), up = WS.upcoming();
    var pctUsed = st.mtdKWh / s.targetKWh;
    var html = '<h1 tabindex="-1">Overview</h1><p class="lede">Your appliance use as of <b>' + WS.dt(WS.now()) + '</b>. This is a replay of a real house\'s 2016 readings, not a live meter.</p>';
    html += '<div class="grid g4">' +
      kpi("Today's usage", fmt(tu.kwh, 2) + ' <small>kWh</small>', isFinite(tu.typical) ? (tu.kwh > tu.typical ? fmt(tu.kwh - tu.typical, 2) + ' kWh more' : fmt(tu.typical - tu.kwh, 2) + ' kWh less') + ' than the last ' + tu.nDays + ' days by this time (' + fmt(tu.typical, 2) + ' kWh)' : 'Midnight to ' + WS.hm(WS.now()), T_MEAS) +
      kpi('Estimated bill this cycle', WS.money(cfg, b.total), 'Partial-energy estimate: Appliances channel only, on “' + esc(cfg.name.split(',')[0]) + '” for a projected ' + fmt(st.projectedKWh, 0) + ' kWh', T_EST) +
      kpi('Energy use vs target', fmt(st.mtdKWh, 1) + ' <small>/ ' + fmt(s.targetKWh, 0) + ' kWh</small>', '<div class="bar" role="img" aria-label="' + WS.pct(pctUsed) + ' of target used"><span style="width:' + Math.min(100, pctUsed * 100) + '%"></span></div>' + WS.pct(pctUsed) + ' used after ' + fmt(st.elapsedDays, 1) + ' of ' + fmt(st.totalDays, 0) + ' days', T_MEAS) +
      kpi('Usage status', WS.statusHtml(st.status), 'Projected ' + fmt(st.projectedKWh, 0) + ' kWh at cycle end vs ' + fmt(s.targetKWh, 0) + ' kWh target', T_FC) +
      '</div>';
    html += '<div class="grid g3"><div class="card span2"><h2>Energy usage, last 24 hours</h2>' + usageChart(24, 'Observed and expected appliance energy, last 24 hours') + '</div>';
    html += '<div class="card"><h2>Upcoming demand</h2><p class="note">Forecast energy for the 10-minute reading ending at each time, made now (at ' + WS.hm(WS.now()) + '). Mean power = Wh × 6.</p><ul class="list">' + up.map(function (u) {
      var lab = 'Next ' + (u.h === 1 ? '10 min' : u.h === 3 ? '30 min' : 'hour');
      if (u.none) return '<li><div class="grow"><b>' + lab + '</b><div class="note">Not available at this time (forecasts cover ' + WS.day(WS.forecastStart()) + ' onward).</div></div></li>';
      return '<li><div class="grow"><b>' + lab + '</b> <span class="note">reading ending ' + WS.hm(u.target) + (u.frontier ? ', after the last recorded reading' : '') + '</span><div class="note">likely range ' + fmt(u.band[0], 0) + '–' + fmt(u.band[1], 0) + ' Wh (80%)</div></div><div style="text-align:right"><b>' + fmt(u.wh, 0) + ' Wh</b><div class="note">≈ ' + fmt(u.wh * 6, 0) + ' W</div></div></li>';
    }).join('') + '</ul></div></div>';
    // goal, alert, plan
    var ev = latestEvent();
    var plan = WS.savingPlan ? WS.savingPlan().rows : [];
    html += '<div class="grid g3">';
    html += '<div class="card"><h2>Monthly energy goal</h2><div class="kpi"><div class="value">' + fmt(st.mtdKWh, 1) + ' <small>/ ' + fmt(s.targetKWh, 0) + ' kWh</small></div></div>' +
      '<div class="bar" style="margin:8px 0" role="img" aria-label="Used and projected against target"><span class="proj" style="width:' + Math.min(100, st.projectedKWh / s.targetKWh * 100) + '%"></span><span style="width:' + Math.min(100, pctUsed * 100) + '%"></span></div>' +
      '<div class="facts"><dl><dt>Remaining</dt><dd>' + fmt(st.remainingKWh, 1) + ' kWh</dd><dt>Projected at cycle end</dt><dd>' + fmt(st.projectedKWh, 1) + ' kWh</dd><dt>Daily allowance</dt><dd>' + fmt(st.dailyAllowance, 2) + ' kWh/day for ' + fmt(st.daysLeft, 1) + ' days</dd><dt>Recent rate</dt><dd>' + fmt(st.recentRate, 2) + ' kWh/day (last ' + fmt(st.recentDays, 1) + ' days)</dd></dl></div>' +
      '<p class="note">Target ' + esc(s.targetFrom === 'user' ? 'set by you' : 'defaults to ' + s.targetFrom) + '. <a href="#consumer/budget">Change it</a>.</p></div>';
    html += '<div class="card"><h2>Smart alert</h2>' + (ev ? alertSummary(ev) : '<p>' + (WS.status.events !== 'ok' ? 'Alert results are not available.' : WS.now() < WS.testStart() ?'Alerts cover ' + WS.day(WS.testStart()) + ' onward, the month the alert thresholds were never fitted on. Move the date forward to see them.' : 'No unusual use flagged in the 24 hours before the viewing time.') + '</p>') + '<p><a href="#consumer/alerts">All alerts</a></p></div>';
    html += '<div class="card"><h2>Saving plan</h2>' + (plan.length ? '<p>Top idea: <b>' + esc(plan[0].text) + '</b></p><p>About <b>' + fmt(plan[0].kwh, 1) + ' kWh/month</b>, worth ' + WS.money(cfg, plan[0].cost) + ' on your tariff.</p><p class="note">Estimate from your appliance list, not a measured saving.</p>' : '<p>Add the appliances you can control in <a href="#consumer/appliances">My appliances</a> to get a ranked plan.</p>') + '<p><a href="#consumer/plan">Open the plan</a></p></div>';
    html += '</div>';
    return html;
  };
  WS.testStart = function () { return Date.parse(WS.art.manifest.split.testStart); };
  function latestEvent() {
    if (!WS.art.events || WS.status.events !== 'ok') return null;
    var now = WS.now(), list = WS.art.events.events.filter(function (e) { return e.endMs <= now && e.endMs > now - DAY; });
    return list.length ? list[list.length - 1] : null;
  }
  function alertSummary(e) {
    return '<p><span class="tag ' + (e.severity === 'high' ? 'bad' : 'estimate') + '">' + e.severity.toUpperCase() + '</span> ' + WS.dt(e.startMs) + ', ' + fmt(e.durationMin, 0) + ' min</p><p>Used <b>' + fmt(e.observedWh / 1000, 2) + ' kWh</b> where about ' + fmt(e.expectedWh / 1000, 2) + ' kWh was expected (' + WS.signed(e.excessWh / 1000, 2) + ' kWh).</p><p class="note">Unusual for this hour. That does not mean waste or a fault.</p>';
  }

  /* ================= Energy usage ================= */
  WS.pages['consumer/usage'] = function () {
    if (!WS.S) return WS.missing('The measured series');
    var r = WS.load('usageRange', { kind: '30' }), now = WS.now(), endDay = Math.floor(now / DAY) * DAY, from, to;
    if (r.kind === 'custom' && r.from && r.to) { from = Date.parse(r.from + 'T00:00:00Z'); to = Math.min(Date.parse(r.to + 'T00:00:00Z'), endDay); }
    else { to = endDay; from = to - (+r.kind - 1) * DAY; }
    if (from > to) from = to;
    var days = WS.art.summaries.daily.filter(function (d) { var ms = Date.parse(d.date + 'T00:00:00Z'); return ms >= from && ms <= to; });
    // the viewing day is counted only up to the cursor
    var rows = days.map(function (d) {
      var ms = Date.parse(d.date + 'T00:00:00Z'), a = WS.idxAt(ms - 1) + 1, b = Math.min(WS.idxAt(ms + DAY - 1), WS.cursor), kwh = WS.sumWh(a, b) / 1000, n = b - a + 1;
      var fs = 0, fn = 0; for (var i = a; i <= b; i++) { var f = WS.forecastAt(i, 1); if (f != null) { fs += f; fn++; } }
      return { ms: ms, kwh: kwh, n: n, complete: n === 144, expKWh: fn === n && n === 144 ? fs / 1000 : null };
    });
    var total = rows.reduce(function (s, x) { return s + x.kwh; }, 0), complete = rows.filter(function (x) { return x.complete; });
    var html = '<h1 tabindex="-1">Energy usage</h1><p class="lede">Daily, weekly and monthly totals from the measured 10-minute readings. kWh = sum of Wh ÷ 1000. Mean power over an interval = Wh × 6.</p>';
    html += '<div class="card"><div class="form-row"><div class="seg" role="group" aria-label="Range">' + ['7', '30', '90'].map(function (k) { return '<button data-r="' + k + '" aria-pressed="' + (r.kind === k) + '">Last ' + k + ' days</button>'; }).join('') + '<button data-r="custom" aria-pressed="' + (r.kind === 'custom') + '">Custom</button></div>' +
      '<label>From <input type="date" id="u-from" value="' + WS.isoDay(from) + '" min="' + WS.isoDay(WS.S.first) + '" max="' + WS.isoDay(endDay) + '"></label><label>To <input type="date" id="u-to" value="' + WS.isoDay(to) + '" min="' + WS.isoDay(WS.S.first) + '" max="' + WS.isoDay(endDay) + '"></label>' +
      '<span class="note">Range ends at the viewing date (' + WS.day(now) + '). The last day counts readings up to ' + WS.hm(now) + '.</span></div></div>';
    html += '<div class="grid g4">' + kpi('Total in range', fmt(total, 1) + ' <small>kWh</small>', rows.length + ' days, ' + complete.length + ' complete', T_MEAS) +
      kpi('Average per complete day', fmt(complete.length ? complete.reduce(function (s, x) { return s + x.kwh; }, 0) / complete.length : NaN, 2) + ' <small>kWh</small>', 'Partial days are left out of the average', T_MEAS) +
      kpi('Average power', fmt(rows.reduce(function (s, x) { return s + x.kwh * 1000; }, 0) / Math.max(1, rows.reduce(function (s, x) { return s + x.n; }, 0)) * 6, 0) + ' <small>W</small>', 'Mean Wh per 10-min reading × 6', T_MEAS) +
      kpi('Always-on load', fmt(WS.art.summaries.baseWatts, 0) + ' <small>W</small>', 'Median of 01:00–05:00 readings over the whole dataset', T_MEAS) + '</div>';
    html += '<div class="card"><h2>Daily totals</h2>' + WS.barChart({ labels: rows.map(function (x) { return WS.dayShort(x.ms); }), values: rows.map(function (x) { return x.kwh; }), colors: rows.map(function (x) { return x.complete ? C.blue : '#93C5FD'; }), yLabel: 'kWh per day', title: 'Daily appliance energy', fmt: function (v) { return fmt(v, 2) + ' kWh'; } }) + '<div class="legend"><span><i style="background:' + C.blue + ';height:10px"></i>Complete day</span><span><i style="background:#93C5FD;height:10px"></i>Partial day (data starts, ends, or the viewing time)</span></div></div>';
    html += '<div class="card"><h2>' + WS.day(now) + ': observed vs expected</h2>' + usageChart(Math.max(1, (now - endDay) / 3600000 + 1 / 6), 'Observed and expected energy on the viewing day') + '</div>';
    // actual vs expected for complete matched days
    var matched = rows.filter(function (x) { return x.expKWh != null; });
    html += '<div class="grid g2"><div class="card"><h2>Actual vs expected (complete matched days)</h2>' + (matched.length ? '<p class="note">Only days where every reading has a forecast (made 10 min before) are compared, so both sides cover the same readings.</p><div class="tbl-wrap" style="max-height:340px"><table><thead><tr><th>Day</th><th class="num">Actual kWh</th><th class="num">Expected kWh</th><th class="num">Difference</th></tr></thead><tbody>' + matched.slice().reverse().map(function (x) { return '<tr><td>' + WS.day(x.ms) + '</td><td class="num">' + fmt(x.kwh, 2) + '</td><td class="num">' + fmt(x.expKWh, 2) + '</td><td class="num">' + WS.signed(x.kwh - x.expKWh, 2) + '</td></tr>'; }).join('') + '</tbody></table></div>' : '<p>No complete matched days in this range. Forecasts start on ' + WS.day(WS.forecastStart()) + '.</p>') + '</div>';
    // weekly + monthly
    var weeks = {}; rows.forEach(function (x) { var d = new Date(x.ms), mon = x.ms - ((d.getUTCDay() + 6) % 7) * DAY; weeks[mon] = weeks[mon] || { kwh: 0, days: 0, complete: 0 }; weeks[mon].kwh += x.kwh; weeks[mon].days++; if (x.complete) weeks[mon].complete++; });
    var months = {}; rows.forEach(function (x) { var k = WS.isoDay(x.ms).slice(0, 7); months[k] = months[k] || { kwh: 0, days: 0, complete: 0 }; months[k].kwh += x.kwh; months[k].days++; if (x.complete) months[k].complete++; });
    html += '<div class="card"><h2>Weekly and monthly totals (in range)</h2><div class="tbl-wrap"><table><thead><tr><th>Week starting (Mon)</th><th class="num">kWh</th><th class="num">Days</th><th>Complete?</th></tr></thead><tbody>' + Object.keys(weeks).map(function (k) { var w = weeks[k]; return '<tr><td>' + WS.day(+k) + '</td><td class="num">' + fmt(w.kwh, 1) + '</td><td class="num">' + w.days + '</td><td>' + (w.days === 7 && w.complete === 7 ? 'Yes' : 'No, partial') + '</td></tr>'; }).join('') + '</tbody></table></div>' +
      '<div class="tbl-wrap" style="margin-top:10px"><table><thead><tr><th>Month</th><th class="num">kWh</th><th class="num">Days in range</th><th>Complete?</th></tr></thead><tbody>' + Object.keys(months).map(function (k) { var m = months[k], dim = new Date(Date.UTC(+k.slice(0, 4), +k.slice(5, 7), 0)).getUTCDate(); return '<tr><td>' + WS.MN[+k.slice(5, 7) - 1] + ' ' + k.slice(0, 4) + '</td><td class="num">' + fmt(m.kwh, 1) + '</td><td class="num">' + m.days + '</td><td>' + (m.complete === dim ? 'Yes' : 'No, partial') + '</td></tr>'; }).join('') + '</tbody></table></div><p class="note">Compare only complete periods: a partial week or month is not comparable with a full one.</p></div></div>';
    return html;
  };
  WS.pages['consumer/usage:after'] = function (root) {
    WS.$$('[data-r]', root).forEach(function (b) { b.onclick = function () { var r = { kind: b.dataset.r }; if (r.kind === 'custom') { r.from = WS.$('#u-from').value; r.to = WS.$('#u-to').value; } WS.save('usageRange', r); WS.render(); }; });
    ['#u-from', '#u-to'].forEach(function (id) { WS.$(id, root).onchange = function () { WS.save('usageRange', { kind: 'custom', from: WS.$('#u-from').value, to: WS.$('#u-to').value }); WS.render(); }; });
  };

  /* ================= Smart alerts ================= */
  WS.pages['consumer/alerts'] = function () {
    if (WS.status.events !== 'ok') return '<h1 tabindex="-1">Smart alerts</h1>' + WS.missing('The anomaly events');
    var ev = WS.art.events, now = WS.now(), showAll = WS.load('alertsAll', false), sev = WS.load('alertsSev', 'all'), fb = WS.load('feedback', {});
    var list = ev.events.filter(function (e) { return (showAll || e.endMs <= now) && (sev === 'all' || e.severity === sev); }).slice().reverse();
    var later = ev.events.filter(function (e) { return e.endMs > now; }).length, shown = WS.load('alertsShown', 12);
    var html = '<h1 tabindex="-1">Smart alerts</h1><p class="lede">Periods when appliance use was well above what is typical for that hour and those conditions. <b>Unusual does not mean waste or a fault</b>: a party, guests or a long wash can all cause one.</p>';
    html += '<div class="alert info banner">Alerts cover ' + WS.day(WS.testStart()) + ' – ' + WS.day(WS.S.last) + ', the held-out month. Thresholds were fitted on the previous month. Consecutive flagged readings within 20 minutes are merged into one alert. ' + ev.events.length + ' alerts in total.</div>';
    html += '<div class="card"><div class="form-row"><div class="seg" role="group" aria-label="Severity">' + ['all', 'high', 'medium', 'low'].map(function (k) { return '<button data-sev="' + k + '" aria-pressed="' + (sev === k) + '">' + (k === 'all' ? 'All' : k[0].toUpperCase() + k.slice(1)) + '</button>'; }).join('') + '</div>' +
      '<label style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" id="al-all"' + (showAll ? ' checked' : '') + '> Include alerts after the viewing time (' + later + ')</label>' +
      '<span class="note">Severity: ' + esc(ev.severityRule) + '.</span></div></div>';
    if (!list.length) html += '<div class="card"><p>No alerts match. ' + (later && !showAll ? 'There are ' + later + ' after the viewing time; move the date forward or tick the box above.' : '') + '</p></div>';
    html += '<div class="events" style="margin-top:14px">' + list.slice(0, shown).map(function (e) { return eventCard(e, fb[e.id] || {}); }).join('') + '</div>';
    if (list.length > shown) html += '<div class="pager"><button class="btn" id="al-more">Show ' + Math.min(12, list.length - shown) + ' more</button><span class="note">Showing ' + shown + ' of ' + list.length + '</span></div>';
    else if (list.length) html += '<p class="note">Showing all ' + list.length + '.</p>';
    html += '<p class="note">Your labels and notes stay in this browser. They do not retrain any model or change any threshold.</p>';
    return html;
  };
  function eventCard(e, f) {
    var thrW = e.hourThresholdWh;
    return '<article class="card ev ' + e.severity + '" id="' + e.id + '"><div class="head"><h3>' + WS.dt(e.startMs) + '</h3><span class="tag ' + (e.severity === 'high' ? 'bad' : 'estimate') + '">' + e.severity.toUpperCase() + '</span></div>' +
      '<dl><dt>Duration</dt><dd>' + fmt(e.durationMin, 0) + ' min (' + e.readings + ' readings, to ' + WS.hm(e.endMs) + ')</dd>' +
      '<dt>Observed</dt><dd>' + fmt(e.observedWh / 1000, 2) + ' kWh, average ' + fmt(e.meanObservedW, 0) + ' W <span class="tag measured">Measured</span></dd>' +
      '<dt>Expected</dt><dd>' + fmt(e.expectedWh / 1000, 2) + ' kWh, average ' + fmt(e.meanExpectedW, 0) + ' W; alerts start above +' + fmt(thrW, 0) + ' Wh per reading at this hour</dd>' +
      '<dt>Excess energy</dt><dd><b>' + WS.signed(e.excessWh / 1000, 2) + ' kWh</b>' + (isFinite(e.excessPct) && e.excessPct != null ? ' (' + WS.signed(e.excessPct * 100, 0) + '%)' : '') + '</dd></dl>' +
      '<details><summary>Things you could check</summary><ul>' + e.hints.map(function (h) { return '<li>' + esc(h) + '</li>'; }).join('') + '</ul><p class="note">Possibilities only. The data has no device labels.</p></details>' +
      '<div class="form-row edit-only" style="margin-top:8px"><div class="seg" role="group" aria-label="Your label">' + [['known', 'I know what it was'], ['check', 'Worth checking'], ['unsure', 'Not sure']].map(function (o) { return '<button data-ev="' + e.id + '" data-lab="' + o[0] + '" aria-pressed="' + (f.label === o[0]) + '">' + o[1] + '</button>'; }).join('') + '</div>' +
      '<input type="text" data-note="' + e.id + '" placeholder="Note (optional)" value="' + esc(f.note || '') + '" aria-label="Note for this alert" style="flex:1;min-width:140px"></div>' +
      '<p><button class="btn small" data-jump="' + e.startMs + '">Show on the timeline</button></p></article>';
  }
  WS.pages['consumer/alerts:after'] = function (root) {
    WS.$$('[data-sev]', root).forEach(function (b) { b.onclick = function () { WS.save('alertsSev', b.dataset.sev); WS.save('alertsShown', 12); WS.render(); }; });
    var all = WS.$('#al-all', root); if (all) all.onchange = function () { WS.save('alertsAll', all.checked); WS.render(); };
    var more = WS.$('#al-more', root); if (more) more.onclick = function () { WS.save('alertsShown', WS.load('alertsShown', 12) + 12); WS.render(); };
    WS.$$('[data-lab]', root).forEach(function (b) { b.onclick = function () { var fb = WS.load('feedback', {}), id = b.dataset.ev; fb[id] = Object.assign(fb[id] || {}, { label: b.dataset.lab, at: new Date().toISOString() }); WS.save('feedback', fb); WS.$$('[data-ev="' + id + '"]', root).forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); }); }; });
    WS.$$('[data-note]', root).forEach(function (inp) { inp.onchange = function () { var fb = WS.load('feedback', {}), id = inp.dataset.note; fb[id] = Object.assign(fb[id] || {}, { note: inp.value }); WS.save('feedback', fb); }; });
    WS.$$('[data-jump]', root).forEach(function (b) { b.onclick = function () { WS.setCursor(WS.idxAt(+b.dataset.jump + 2 * 3600000), true); WS.go('consumer', 'usage'); }; });
  };

  /* ================= Bill & budget ================= */
  WS.pages['consumer/budget'] = function () {
    if (!WS.S) return WS.missing('The measured series');
    var s = WS.settings(), list = WS.tariffs(), cfg = WS.tariff(), st = WS.cycleStatus(WS.cursor, s.cycleDay, s.targetKWh), month = new Date(WS.now()).getUTCMonth() + 1;
    var bNow = billFor(cfg, st.mtdKWh, st.hourly, month), bProj = billFor(cfg, st.projectedKWh, st.hourly, month), bTarget = billFor(cfg, s.targetKWh, st.hourly, month);
    var alerts = E.tariffAlerts(cfg, { mtdKWh: st.mtdKWh, projectedKWh: st.projectedKWh }, WS.now());
    var eff = E.effectiveStatus(cfg, WS.now()), tiers = cfg.type === 'tou' ? null : E.tiersFor(cfg, month);
    var html = '<h1 tabindex="-1">Bill &amp; budget</h1><p class="lede">Track this billing cycle against your target. The projection adds the last 7 days\' average daily use for each remaining day, and only uses readings up to the viewing time.</p>';
    html += '<div class="card edit-only"><div class="form-row"><label>Monthly target (kWh) ' + T_USER + '<input type="number" id="b-target" min="1" step="1" value="' + s.targetKWh + '"></label>' +
      '<label>Billing cycle starts on day<input type="number" id="b-day" min="1" max="28" step="1" value="' + s.cycleDay + '"></label>' +
      '<label>Tariff<select id="b-tariff">' + list.map(function (t) { return '<option value="' + esc(t.id) + '"' + (t.id === cfg.id ? ' selected' : '') + '>' + esc(t.name) + '</option>'; }).join('') + '</select></label>' +
      '<span class="note">Edit tariffs in Research Lab → Economic analysis.</span></div></div>';
    html += '<div class="grid g4">' + kpi('Used this cycle', fmt(st.mtdKWh, 1) + ' <small>kWh</small>', WS.day(st.start) + ' to ' + WS.dt(WS.now()) + (st.coverage < 0.98 ? '. <b>Only ' + WS.pct(st.coverage) + ' of this cycle has readings</b>' : ''), T_MEAS) +
      kpi('Projected at cycle end', fmt(st.projectedKWh, 1) + ' <small>kWh</small>', fmt(st.recentRate, 2) + ' kWh/day × ' + fmt(st.daysLeft, 1) + ' days left', T_FC) +
      kpi('Remaining allowance', fmt(st.remainingKWh, 1) + ' <small>kWh</small>', fmt(st.dailyAllowance, 2) + ' kWh per day to stay on target', T_USER) +
      kpi('Status', WS.statusHtml(st.status), 'Projected ' + WS.signed(st.projectedKWh - s.targetKWh, 1) + ' kWh vs target', T_FC) + '</div>';
    // cumulative chart
    var x = [], cum = [], proj = [], tgt = [], run = 0, startT = st.start;
    for (var i = st.startIdx; i <= WS.cursor; i += 6) { run = WS.sumWh(st.startIdx, i) / 1000; x.push(WS.S.t[i]); cum.push(run); proj.push(null); }
    x.push(WS.now()); cum.push(st.mtdKWh); proj.push(st.mtdKWh);
    x.push(st.end); cum.push(null); proj.push(st.projectedKWh);
    for (var k = 0; k < x.length; k++) tgt.push(s.targetKWh * (x[k] - startT) / (st.end - startT));
    html += '<div class="grid g3"><div class="card span2"><h2>Target vs projected</h2>' + WS.lineChart({ x: x, series: [{ y: cum, color: C.blue, label: 'Used so far (measured)', width: 2.2 }, { y: proj, color: C.emerald, dash: true, label: 'Projection' }, { y: tgt, color: C.amber, label: 'Even pace to target', width: 1.4 }], yLabel: 'kWh this cycle', title: 'Cumulative use against target', markers: [{ x: WS.now(), color: C.navy, label: 'Now', dash: '3 3' }] }) + '</div>';
    html += '<div class="card"><h2>Estimated bill</h2><p class="note">' + T_EST + ' Partial-energy estimate: it prices the <b>Appliances channel only</b> (not lights, heating or the whole house), so a real bill would be higher.</p><table><tbody>' +
      '<tr><td>So far (' + fmt(st.mtdKWh, 0) + ' kWh)</td><td class="num">' + WS.money(cfg, bNow.total) + '</td></tr>' +
      '<tr><td>Projected (' + fmt(st.projectedKWh, 0) + ' kWh)</td><td class="num"><b>' + WS.money(cfg, bProj.total) + '</b></td></tr>' +
      '<tr><td>At target (' + fmt(s.targetKWh, 0) + ' kWh)</td><td class="num">' + WS.money(cfg, bTarget.total) + '</td></tr>' +
      (tiers && tiers.length > 1 ? '<tr><td>Tariff level (projected)</td><td class="num">Tier ' + (bProj.tier + 1) + ' of ' + tiers.length + (bProj.lifeline ? ', lifeline' : '') + '</td></tr>' : '') +
      '</tbody></table>' + alerts.map(function (a) { return '<div class="alert ' + (a.level === 'warn' ? '' : 'info') + '" style="margin-top:8px">' + esc(a.text) + '</div>'; }).join('') + '</div></div>';
    html += '<div class="card"><h2>Tariff assumptions</h2><p><b>' + esc(cfg.name) + '</b>. ' + esc(cfg.dateBasis || '') + ' Source: ' + (cfg.sourceUrl ? '<a href="' + esc(cfg.sourceUrl) + '" target="_blank" rel="noopener">' + esc(cfg.source) + '</a>' : esc(cfg.source || 'not given')) + '. Status on the viewing date: <b>' + (eff === 'in-force' ? 'in force' : eff === 'unverified' ? 'effective date not verified' : 'not in force (applied hypothetically)') + '</b>.</p>' +
      (tiers ? '<div class="tbl-wrap"><table><thead><tr><th>Monthly kWh</th><th class="num">Rate per kWh</th><th class="num">Fixed charge</th></tr></thead><tbody>' + tiers.map(function (t, j) { return '<tr' + (j === bProj.tier ? ' class="best"' : '') + '><td>' + (j ? 'over ' + tiers[j - 1].upTo : '0') + (t.upTo != null ? ' to ' + t.upTo : ' and above') + '</td><td class="num">' + WS.money(cfg, t.rate) + '</td><td class="num">' + WS.money(cfg, t.fixed || 0) + '</td></tr>'; }).join('') + '</tbody></table></div>' : '<p>Time-of-use tariff: ' + cfg.tou.windows.map(function (w) { return esc(w.label) + ' ' + w.from + ':00–' + w.to + ':00 at ' + WS.money(cfg, w.rate); }).join('; ') + '; other hours ' + WS.money(cfg, cfg.tou.defaultRate) + '.</p>') +
      '<p class="note">' + esc(cfg.notes || '') + ' VAT ' + (cfg.vatPct || 0) + '%, other adders ' + (cfg.perKWhAdder || 0) + ' per kWh.</p></div>';
    return html;
  };
  WS.pages['consumer/budget:after'] = function (root) {
    var upd = function () { var s = WS.settings(), t = +WS.$('#b-target').value, d = +WS.$('#b-day').value; if (t > 0) { s.targetKWh = t; s.targetFrom = 'user'; } if (d >= 1 && d <= 28) s.cycleDay = Math.round(d); s.tariffId = WS.$('#b-tariff').value; WS.saveSettings(s); WS.render(); };
    ['#b-target', '#b-day', '#b-tariff'].forEach(function (id) { var el = WS.$(id, root); if (el) el.onchange = upd; });
  };

  /* ================= My appliances ================= */
  var PRESETS = [
    ['Fridge-freezer', 150, 24, 7, 35, 0, 'essential'], ['Washing machine', 2000, 1, 3, 100, 1, 'flexible'], ['Tumble dryer', 2500, 1, 2, 100, 1, 'flexible'],
    ['Dishwasher', 1800, 1.5, 5, 100, 1, 'flexible'], ['Electric oven', 2400, 1, 5, 60, 0, 'essential'], ['Kettle', 2200, 0.3, 7, 100, 0, 'essential'],
    ['TV and set-top box', 120, 4, 7, 100, 8, 'flexible'], ['Desktop computer', 200, 4, 5, 100, 3, 'flexible'], ['Electric heater', 2000, 2, 7, 100, 0, 'flexible']
  ];
  function newItem(p) { return { id: 'a' + Date.now() + Math.floor(Math.random() * 1e4), name: p ? p[0] : 'New appliance', qty: 1, watts: p ? p[1] : 100, hoursPerDay: p ? p[2] : 1, daysPerWeek: p ? p[3] : 7, dutyPct: p ? p[4] : 100, standbyW: p ? p[5] : 0, status: p ? p[6] : 'flexible' }; }
  function last30KWh() { var c = WS.cursor, a = WS.idxAt(WS.now() - 30 * DAY) + 1; return { kwh: WS.sumWh(a, c) / 1000 * (30 * 144 / Math.max(1, c - a + 1)), n: c - a + 1 }; }
  WS.pages['consumer/appliances'] = function () {
    var items = WS.appliances(), m = WS.S ? last30KWh() : null, total = 0;
    var html = '<h1 tabindex="-1">My appliances</h1><p class="lede">List the appliances you use to estimate where your energy goes. These are <b>your manual estimates</b> (rating × hours), not measurements: the dataset has one total reading and cannot tell devices apart.</p>';
    html += '<div class="card"><div class="tbl-wrap"><table class="inv"><thead><tr><th>Appliance</th><th class="num">Qty</th><th class="num">Rated W</th><th class="num">Hours/day in use</th><th class="num">Days/week</th><th class="num">Duty %</th><th class="num">Standby W</th><th>Type</th><th class="num">kWh/month</th><th class="edit-only"></th></tr></thead><tbody>';
    items.forEach(function (a) {
      var k = E.applianceKWh(a); total += k;
      var num = function (f, step, max) { return '<td class="num"><input type="number" min="0"' + (max ? ' max="' + max + '"' : '') + ' step="' + step + '" data-id="' + a.id + '" data-f="' + f + '" value="' + a[f] + '" aria-label="' + esc(a.name) + ' ' + f + '"></td>'; };
      html += '<tr><td><input type="text" data-id="' + a.id + '" data-f="name" value="' + esc(a.name) + '" aria-label="Appliance name"></td>' + num('qty', 1) + num('watts', 1) + num('hoursPerDay', 0.1, 24) + num('daysPerWeek', 1, 7) + num('dutyPct', 5, 100) + num('standbyW', 0.5) +
        '<td><select data-id="' + a.id + '" data-f="status" aria-label="Essential or flexible"><option value="essential"' + (a.status === 'essential' ? ' selected' : '') + '>Essential</option><option value="flexible"' + (a.status !== 'essential' ? ' selected' : '') + '>Flexible</option></select></td>' +
        '<td class="num"><b>' + fmt(k, 1) + '</b></td><td class="edit-only"><button class="btn small" data-del="' + a.id + '" aria-label="Remove ' + esc(a.name) + '">Remove</button></td></tr>';
    });
    if (!items.length) html += '<tr><td colspan="10" class="note">No appliances yet. Add one or start from a typical item below.</td></tr>';
    html += '</tbody></table></div><div class="form-row edit-only" style="margin-top:10px"><button class="btn primary" id="ap-add">Add appliance</button><label>Typical item (edit the numbers to match its label)<select id="ap-preset"><option value="">Choose…</option>' + PRESETS.map(function (p, i) { return '<option value="' + i + '">' + p[0] + ' (' + p[1] + ' W)</option>'; }).join('') + '</select></label></div>' +
      '<p class="note">Monthly kWh = qty × (rated W × duty % × hours/day × days/week ÷ 7 + standby W × remaining hours) × 30 days ÷ 1000. Duty % covers appliances that cycle, such as a fridge compressor.</p></div>';
    html += '<div class="grid g3">' + kpi('Your list, per month', fmt(total, 1) + ' <small>kWh</small>', items.length + ' appliances', T_USER) +
      kpi('Measured, last 30 days', m ? fmt(m.kwh, 1) + ' <small>kWh</small>' : '—', m ? 'Appliances channel, up to the viewing time' + (m.n < 30 * 144 ? ' (scaled from ' + fmt(m.n / 144, 1) + ' days)' : '') : '', T_MEAS) +
      kpi('Share your list accounts for', m && total ? WS.pct(total / m.kwh) : '—', 'Above 100% means the list overstates use; well below means something is missing. Neither is a measurement of any one device.', T_EST) + '</div>';
    return html;
  };
  WS.pages['consumer/appliances:after'] = function (root) {
    var items = WS.appliances(), find = function (id) { return items.filter(function (a) { return a.id === id; })[0]; };
    WS.$$('[data-f]', root).forEach(function (inp) { inp.onchange = function () { var a = find(inp.dataset.id); if (!a) return; a[inp.dataset.f] = inp.type === 'number' ? Math.max(0, +inp.value || 0) : inp.value; WS.save('appliances', items); WS.render(); }; });
    WS.$$('[data-del]', root).forEach(function (b) { b.onclick = function () { WS.save('appliances', items.filter(function (a) { return a.id !== b.dataset.del; })); WS.render(); }; });
    WS.$('#ap-add', root).onclick = function () { items.push(newItem()); WS.save('appliances', items); WS.render(); };
    WS.$('#ap-preset', root).onchange = function (e) { if (e.target.value === '') return; items.push(newItem(PRESETS[+e.target.value])); WS.save('appliances', items); WS.render(); };
  };

  /* ================= Saving plan ================= */
  WS.savingPlan = function () {
    var s = WS.settings(), cfg = WS.tariff(), items = WS.appliances(), base = WS.S ? WS.cycleStatus(WS.cursor, s.cycleDay, s.targetKWh) : null;
    var baseKWh = base ? base.projectedKWh : 0, month = WS.S ? new Date(WS.now()).getUTCMonth() + 1 : 1, rows = [];
    items.filter(function (a) { return a.status !== 'essential'; }).forEach(function (a) {
      var before = E.applianceKWh(a), cut = E.applianceWhatIf(a, { hoursCutPct: s.cutPct }), sb = E.applianceWhatIf(a, { removeStandby: true });
      if (before - cut > 0.05) rows.push({ id: a.id + 'h', text: 'Use ' + a.name + ' ' + s.cutPct + '% less', kwh: before - cut, item: a.name, how: 'hours in use × ' + (1 - s.cutPct / 100) });
      if (a.standbyW > 0 && before - sb > 0.05) rows.push({ id: a.id + 's', text: 'Switch ' + a.name + ' off at the wall', kwh: before - sb, item: a.name, how: 'standby ' + a.standbyW + ' W removed' });
    });
    rows.forEach(function (r) {
      var k = Math.min(r.kwh, baseKWh), b0 = cfg.type === 'tou' ? E.billTotal(cfg, { kwh: baseKWh, hourly: base.hourly }, { month: month }) : E.billTotal(cfg, baseKWh, { month: month });
      var b1 = cfg.type === 'tou' ? E.billTotal(cfg, { kwh: baseKWh - k, hourly: base.hourly }, { month: month }) : E.billTotal(cfg, baseKWh - k, { month: month });
      r.cost = b0 - b1;
    });
    rows.sort(function (a, b) { return b.kwh - a.kwh; });
    return { rows: rows, baseKWh: baseKWh, cfg: cfg };
  };
  WS.pages['consumer/plan'] = function () {
    var s = WS.settings(), plan = WS.savingPlan(), cfg = plan.cfg, totalK = 0, totalC = 0;
    var html = '<h1 tabindex="-1">Saving plan</h1><p class="lede">Ideas ranked by estimated energy saved per month, using only appliances you marked <b>flexible</b>. Every figure is an estimate from your appliance list. Nothing here is a measured saving.</p>';
    html += '<div class="card edit-only"><div class="form-row"><label>Assumed cut in hours of use (%) ' + T_USER + '<input type="number" id="pl-cut" min="5" max="100" step="5" value="' + s.cutPct + '"></label><span class="note">Priced on “' + esc(cfg.name) + '” as the change in the projected cycle bill (' + fmt(plan.baseKWh, 0) + ' kWh), so tier steps are included.</span></div></div>';
    if (!plan.rows.length) return html + '<div class="card"><p>No flexible appliances yet. Add some in <a href="#consumer/appliances">My appliances</a> and mark the ones you could use less as flexible.</p></div>';
    html += '<div class="card"><div class="tbl-wrap"><table><thead><tr><th>#</th><th>Idea</th><th>Assumption</th><th class="num">kWh / month</th><th class="num">Bill change</th></tr></thead><tbody>' + plan.rows.map(function (r, i) { totalK += r.kwh; totalC += r.cost; return '<tr' + (i === 0 ? ' class="best"' : '') + '><td>' + (i + 1) + '</td><td><b>' + esc(r.text) + '</b></td><td class="note">' + esc(r.how) + '</td><td class="num">' + fmt(r.kwh, 1) + '</td><td class="num">−' + WS.money(cfg, r.cost) + '</td></tr>'; }).join('') + '</tbody></table></div>' +
      '<p class="note">Totals are not simply added: ideas for the same appliance overlap, and tier prices change as use falls. Listed individually they sum to ' + fmt(totalK, 1) + ' kWh.</p></div>';
    html += '<div class="card"><h2>What this plan cannot tell you</h2><ul><li>Savings are calculated from your ratings and hours, not measured. The dataset has no per-device data.</li><li>' + (cfg.type === 'tou' ? 'On this time-of-use tariff, moving flexible loads to cheaper hours lowers the bill even when total kWh is unchanged.' : 'On a monthly tiered or flat tariff, <b>moving use to another time of day does not lower the bill</b>: only using fewer kWh does.') + '</li><li>Comfort, safety and essential needs come first. Mark anything you cannot change as essential.</li></ul></div>';
    return html;
  };
  WS.pages['consumer/plan:after'] = function (root) { var el = WS.$('#pl-cut', root); if (el) el.onchange = function () { var s = WS.settings(), v = +el.value; if (v > 0 && v <= 100) { s.cutPct = v; WS.saveSettings(s); } WS.render(); }; };
})();
