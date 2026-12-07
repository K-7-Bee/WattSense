/* WattSense 3.0 app core: artifact loading and integrity, shared state, routing,
   the persistent date/replay bar, formatting and SVG charts. */
(function () {
  'use strict';
  var E = window.EnergyEngine, P = window.WattSensePipeline;
  var WS = window.WS = { art: {}, status: {}, pages: {}, mode: 'consumer', page: 'overview', cursor: 0, playing: null };
  var APP_VERSION = '3.0.0', DAY = 86400000, STEP = 600000;
  var CORE = ['metrics', 'experiments', 'events', 'summaries'];

  /* ---------- storage ---------- */
  WS.load = function (k, d) { try { var v = localStorage.getItem('ws3:' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
  WS.save = function (k, v) { try { localStorage.setItem('ws3:' + k, JSON.stringify(v)); } catch (e) { /* private mode: keep in memory */ } };

  /* ---------- formatting ---------- */
  var nf = function (d) { return new Intl.NumberFormat('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }); };
  var NF = [nf(0), nf(1), nf(2), nf(3), nf(4)];
  WS.fmt = function (v, d) { return v == null || !isFinite(v) ? '—' : NF[d == null ? 1 : d].format(v); };
  WS.pct = function (v, d) { return v == null || !isFinite(v) ? '—' : NF[d == null ? 0 : d].format(v * 100) + '%'; };
  WS.signed = function (v, d) { return v == null || !isFinite(v) ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + NF[d == null ? 1 : d].format(Math.abs(v)); };
  var MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], DN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  WS.MN = MN;
  var pad = function (n) { return (n < 10 ? '0' : '') + n; };
  WS.dt = function (ms) { var d = new Date(ms); return DN[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MN[d.getUTCMonth()] + ' ' + d.getUTCFullYear() + ', ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()); };
  WS.day = function (ms) { var d = new Date(ms); return d.getUTCDate() + ' ' + MN[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); };
  WS.dayShort = function (ms) { var d = new Date(ms); return d.getUTCDate() + ' ' + MN[d.getUTCMonth()]; };
  WS.hm = function (ms) { var d = new Date(ms); return pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()); };
  WS.isoDay = function (ms) { return new Date(ms).toISOString().slice(0, 10); };
  WS.esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  WS.$ = function (sel, el) { return (el || document).querySelector(sel); };
  WS.$$ = function (sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); };

  /* ---------- artifacts ---------- */
  var waiting = {};
  window.WS_ARTIFACT = function (name, obj) { WS.art[name] = obj; if (waiting[name]) waiting[name](obj); };
  function loadScript(name, path) {
    if (WS.art[name]) return Promise.resolve(WS.art[name]);
    return new Promise(function (res) {
      var s = document.createElement('script'), done = false;
      waiting[name] = function (o) { done = true; res(o); };
      s.src = path; s.async = true;
      s.onerror = function () { if (!done) res(null); };
      s.onload = function () { setTimeout(function () { if (!done) res(WS.art[name] || null); }, 0); };
      document.head.appendChild(s);
    });
  }
  function verify(name, obj) {
    var man = WS.art.manifest, rec = man && man.artifacts && man.artifacts[name];
    if (!obj) return 'missing';
    if (!rec) return 'unlisted';
    var h = P.sha256(new TextEncoder().encode(JSON.stringify(obj)));
    return h === rec.sha256 ? 'ok' : 'mismatch';
  }
  /* Loads one artifact and records its status; returns the object only when it verifies. */
  WS.artifact = function (name) {
    if (WS.status[name] === 'ok') return Promise.resolve(WS.art[name]);
    if (WS.custom) return Promise.resolve(WS.art[name] || null);
    WS.status[name] = 'loading';
    return loadScript(name, 'results/' + name + '.js').then(function (obj) {
      WS.status[name] = verify(name, obj);
      return WS.status[name] === 'ok' ? obj : null;
    });
  };
  WS.integrity = function () {
    var man = WS.art.manifest, issues = [];
    if (!man) return ['The manifest (data/manifest.js) could not be loaded, so no saved results are shown.'];
    if (man.version !== APP_VERSION) issues.push('The saved results were made by pipeline ' + man.version + ', but this app is ' + APP_VERSION + '. Regenerate them with wattsense-3/tools/precompute.ps1.');
    if (!man.rows.matchesExpected) issues.push('The source file has ' + man.rows.raw + ' rows; ' + man.rows.expected + ' were expected.');
    Object.keys(WS.status).forEach(function (k) {
      var s = WS.status[k];
      if (s === 'missing') issues.push('Result file "' + k + '" is missing. Its sections show "not available".');
      if (s === 'mismatch') issues.push('Result file "' + k + '" does not match the SHA-256 recorded in the manifest (stale or edited). Its numbers are not shown.');
      if (s === 'unlisted') issues.push('Result file "' + k + '" is not listed in the manifest.');
    });
    return issues;
  };
  WS.missing = function (what) { return '<div class="alert bad" role="status"><b>Not available.</b> ' + WS.esc(what || 'This result') + ' could not be loaded or failed its integrity check, so no numbers are shown. See Research Lab → Methods &amp; sources.</div>'; };

  /* ---------- measured series helpers ---------- */
  function prepSeries() {
    var S = WS.art.summaries.series, n = S.wh.length, t0 = Date.parse(S.t0), T = new Float64Array(n), cum = new Float64Array(n + 1);
    for (var i = 0; i < n; i++) { T[i] = t0 + S.tMin[i] * 60000; cum[i + 1] = cum[i] + S.wh[i]; }
    WS.S = { n: n, t: T, wh: S.wh, lights: S.lightsWh, cum: cum, first: T[0], last: T[n - 1] };
  }
  WS.prepSeries = prepSeries;
  /* Wh summed over indexes [a, b] inclusive. */
  WS.sumWh = function (a, b) { if (b < a) return 0; return WS.S.cum[b + 1] - WS.S.cum[a]; };
  /* Index of the last reading at or before ms (−1 if none). */
  WS.idxAt = function (ms) { var t = WS.S.t, lo = 0, hi = t.length - 1, r = -1; while (lo <= hi) { var m = (lo + hi) >> 1; if (t[m] <= ms) { r = m; lo = m + 1; } else hi = m - 1; } return r; };
  WS.now = function () { return WS.S.t[WS.cursor]; };
  /* Consumer forecast (adaptive hybrid) for the reading at index i, made h steps earlier. */
  WS.forecastAt = function (i, h) {
    var f = WS.art.summaries.forecasts['h' + h * 10]; if (!f) return null;
    var k = i - f.firstIndex; return k >= 0 && k < f.hybrid.length ? f.hybrid[k] : null;
  };
  WS.expectedAt = function (i) { var f = WS.art.summaries.forecasts.h10, k = i - f.firstIndex; return k >= 0 && k < f.rfNoLag.length ? f.rfNoLag[k] : null; };
  WS.bandAt = function (i, h, L) {
    var p = WS.forecastAt(i, h); if (p == null) return null;
    var iv = WS.art.summaries.intervals.filter(function (x) { return x.h === h; })[0];
    var q = iv.block[L][Math.floor(new Date(WS.S.t[i]).getUTCHours() / 4)];
    return [Math.max(0, p - q), p + q];
  };
  WS.forecastStart = function () { return WS.S.t[WS.art.summaries.forecasts.h10.firstIndex]; };

  /* ---------- cursor / replay ---------- */
  WS.setCursor = function (i, silent) {
    WS.cursor = Math.max(0, Math.min(WS.S.n - 1, i | 0));
    WS.save('cursor', WS.S.t[WS.cursor]);
    renderContext();
    if (!silent) WS.render();
  };
  WS.play = function (stepsPerTick) {
    WS.stop();
    if (WS.cursor >= WS.S.n - 1) WS.setCursor(WS.idxAt(WS.S.t[WS.cursor] - 7 * DAY));
    WS.playing = setInterval(function () {
      if (WS.cursor >= WS.S.n - 1) { WS.stop(); return; }
      WS.setCursor(WS.cursor + stepsPerTick);
    }, 400);
    renderContext();
  };
  WS.stop = function () { if (WS.playing) { clearInterval(WS.playing); WS.playing = null; renderContext(); } };

  function renderContext() {
    var el = WS.$('#context'); if (!el || !WS.S) return;
    var now = WS.now(), d = new Date(now), stepOfDay = d.getUTCHours() * 6 + d.getUTCMinutes() / 10;
    if (!el.dataset.built) {
      el.dataset.built = '1';
      el.innerHTML =
        '<div><div class="note">Viewing (historical replay)</div><div class="when" id="ctx-when" aria-live="polite"></div></div>' +
        '<label>Date <input type="date" id="ctx-date"></label>' +
        '<label>Time <input type="range" id="ctx-time" min="0" max="143" step="1" aria-label="Time of day"> <span id="ctx-hm" class="mono"></span></label>' +
        '<span class="edit-only" style="display:inline-flex;gap:6px">' +
        '<button class="btn small" id="ctx-back" title="Back one hour">−1 h</button>' +
        '<button class="btn small" id="ctx-play"></button>' +
        '<select id="ctx-speed" aria-label="Replay speed"><option value="1">10 min / tick</option><option value="6" selected>1 h / tick</option><option value="36">6 h / tick</option><option value="144">1 day / tick</option></select>' +
        '<button class="btn small" id="ctx-fwd" title="Forward one hour">+1 h</button>' +
        '<button class="btn small" id="ctx-latest">Latest reading</button></span>' +
        '<span class="src">Source: UCI Appliances Energy Prediction · one house, Belgium 2016 · <span class="tag measured">Measured</span> Appliances channel, 10-min Wh</span>';
      var di = WS.$('#ctx-date', el);
      di.min = WS.isoDay(WS.S.first); di.max = WS.isoDay(WS.S.last);
      di.addEventListener('change', function () {
        var ms = Date.parse(di.value + 'T00:00:00Z'); if (!isFinite(ms)) return;
        var cur = new Date(WS.now()), off = cur.getUTCHours() * 3600000 + cur.getUTCMinutes() * 60000;
        var j = WS.idxAt(ms + off); if (j < 0) j = 0; WS.setCursor(j);
      });
      WS.$('#ctx-time', el).addEventListener('input', function (e) {
        var day = Math.floor(WS.now() / DAY) * DAY, j = WS.idxAt(day + (+e.target.value) * STEP); if (j < 0) j = 0; WS.setCursor(j);
      });
      WS.$('#ctx-back', el).onclick = function () { WS.setCursor(WS.cursor - 6); };
      WS.$('#ctx-fwd', el).onclick = function () { WS.setCursor(WS.cursor + 6); };
      WS.$('#ctx-latest', el).onclick = function () { WS.stop(); WS.setCursor(WS.S.n - 1); };
      WS.$('#ctx-play', el).onclick = function () { if (WS.playing) WS.stop(); else WS.play(+WS.$('#ctx-speed').value); };
    }
    WS.$('#ctx-when').textContent = WS.dt(now);
    WS.$('#ctx-date').value = WS.isoDay(now);
    WS.$('#ctx-time').value = stepOfDay;
    WS.$('#ctx-hm').textContent = WS.hm(now);
    var pb = WS.$('#ctx-play'); pb.textContent = WS.playing ? '❚❚ Pause' : '▶ Play'; pb.setAttribute('aria-pressed', WS.playing ? 'true' : 'false');
  }

  /* ---------- routing ---------- */
  WS.NAV = {
    consumer: [['overview', 'Overview'], ['usage', 'Energy usage'], ['alerts', 'Smart alerts'], ['budget', 'Bill & budget'], ['appliances', 'My appliances'], ['plan', 'Saving plan']],
    research: [['ro', 'Research overview'], ['data', 'Dataset explorer'], ['models', 'Model evaluation'], ['features', 'Feature analysis'], ['anomaly', 'Anomaly testing'], ['econ', 'Economic analysis'], ['methods', 'Methods & sources']],
    hardware: [['meter', 'Virtual energy meter']]
  };
  WS.MODE_ORDER = ['consumer', 'research', 'hardware'];
  WS.MODE_LABEL = { consumer: 'Consumer', research: 'Research Lab', hardware: 'Hardware Simulation' };
  WS.go = function (mode, page) {
    WS.stop();
    if (WS.leave) { WS.leave(); WS.leave = null; }
    if (mode) WS.mode = mode;
    var ctx = WS.$('#context'); if (ctx) ctx.hidden = WS.mode === 'hardware'; // the replay bar is about the UCI data only
    var list = WS.NAV[WS.mode];
    WS.page = page && list.some(function (p) { return p[0] === page; }) ? page : list[0][0];
    if (location.hash !== '#' + WS.mode + '/' + WS.page) history.replaceState(null, '', '#' + WS.mode + '/' + WS.page);
    WS._focus = true; renderNav(); WS.render(); window.scrollTo(0, 0);
  };
  function renderNav() {
    WS.$$('.modes button').forEach(function (b) { b.setAttribute('aria-selected', b.dataset.mode === WS.mode ? 'true' : 'false'); b.tabIndex = b.dataset.mode === WS.mode ? 0 : -1; });
    var side = WS.$('#side-nav');
    side.innerHTML = '<div class="grp">' + WS.MODE_LABEL[WS.mode] + '</div>' + WS.NAV[WS.mode].map(function (p) {
      return '<button data-page="' + p[0] + '"' + (p[0] === WS.page ? ' aria-current="page"' : '') + '>' + WS.esc(p[1]) + '</button>';
    }).join('');
    WS.$$('button', side).forEach(function (b) { b.onclick = function () { WS.go(null, b.dataset.page); }; });
  }
  var renderToken = 0;
  WS.render = function () {
    var main = WS.$('#page'), fn = WS.pages[WS.mode + '/' + WS.page], tok = ++renderToken;
    if (!fn) { main.innerHTML = '<p>Unknown page.</p>'; return; }
    var issues = WS.integrity(), banner = issues.length ? '<div class="alert bad banner" role="alert"><b>Saved results problem.</b><ul>' + issues.map(function (s) { return '<li>' + WS.esc(s) + '</li>'; }).join('') + '</ul></div>' : '';
    if (WS.custom) banner += '<div class="alert info banner" role="status"><b>Custom run in memory.</b> These numbers come from the file you uploaded (' + WS.esc(WS.custom.name) + '), not the saved results. Reload the page to return to the saved results.</div>';
    Promise.resolve(fn()).then(function (html) {
      if (tok !== renderToken) return;
      main.innerHTML = banner + html;
      var hook = WS.pages[WS.mode + '/' + WS.page + ':after'];
      if (hook) hook(main);
      if (WS._focus) { WS._focus = false; var h1 = WS.$('h1', main); if (h1) h1.focus({ preventScroll: true }); }
    }).catch(function (e) {
      main.innerHTML = banner + '<div class="alert bad">This page failed to render: ' + WS.esc(e.message) + '</div>';
      if (window.console) console.error(e);
    });
  };

  /* ---------- charts (SVG, no libraries) ---------- */
  function niceMax(v) { if (!(v > 0)) return 1; var p = Math.pow(10, Math.floor(Math.log10(v))), m = v / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p; }
  WS.niceMax = niceMax;
  /* Decimates for display only: keeps min and max per pixel bucket. Computation never uses this. */
  function decimate(x, ys, maxPts) {
    var n = x.length; if (n <= maxPts) return { x: x, ys: ys };
    var B = Math.floor(maxPts / 2), size = n / B, ox = [], oys = ys.map(function () { return []; });
    for (var b = 0; b < B; b++) {
      var a = Math.floor(b * size), e = Math.min(n, Math.floor((b + 1) * size)), lo = a, hi = a, ref = ys[0];
      for (var i = a; i < e; i++) { if (ref[i] != null && (ref[lo] == null || ref[i] < ref[lo])) lo = i; if (ref[i] != null && (ref[hi] == null || ref[i] > ref[hi])) hi = i; }
      [Math.min(lo, hi), Math.max(lo, hi)].forEach(function (k, j) { if (j && lo === hi) return; ox.push(x[k]); ys.forEach(function (y, s) { oys[s].push(y[k]); }); });
    }
    return { x: ox, ys: oys };
  }
  /* opt: { x:[ms], series:[{y, color, dash, width, label}], band:{lo, hi, color}, height, yLabel, xFmt:'time'|'day'|'auto', markers:[{x,color,label}], vline, title } */
  WS.lineChart = function (opt) {
    var W = 800, H = opt.height || 260, L = 52, R = 12, T = 12, B = 30, pw = W - L - R, ph = H - T - B;
    var x = opt.x, n = x.length; if (!n) return '<p class="note">No data in this range.</p>';
    var ys = opt.series.map(function (s) { return s.y; }); if (opt.band) ys.push(opt.band.lo, opt.band.hi);
    var dec = decimate(x, ys, 900), X = dec.x, Y = dec.ys;
    var max = 0; Y.forEach(function (arr) { arr.forEach(function (v) { if (v != null && v > max) max = v; }); });
    max = opt.yMax || niceMax(max * 1.05);
    var x0 = X[0], x1 = X[X.length - 1] === x0 ? x0 + 1 : X[X.length - 1];
    var sx = function (v) { return L + (v - x0) / (x1 - x0) * pw; }, sy = function (v) { return T + ph - v / max * ph; };
    var path = function (arr) { var d = '', on = false; for (var i = 0; i < X.length; i++) { var v = arr[i]; if (v == null || !isFinite(v)) { on = false; continue; } d += (on ? 'L' : 'M') + sx(X[i]).toFixed(1) + ' ' + sy(v).toFixed(1); on = true; } return d; };
    var g = '<g class="grid">';
    for (var k = 0; k <= 4; k++) { var yv = max * k / 4; g += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + sy(yv) + '" y2="' + sy(yv) + '"/><text x="' + (L - 6) + '" y="' + (sy(yv) + 4) + '" text-anchor="end">' + WS.fmt(yv, yv < 10 && max < 20 ? 1 : 0) + '</text>'; }
    g += '</g>';
    var span = x1 - x0, ticks = '', nt = 6;
    for (k = 0; k <= nt; k++) {
      var tv = x0 + span * k / nt, lab = span <= 2 * DAY ? WS.hm(tv) : WS.dayShort(tv);
      ticks += '<text x="' + sx(tv) + '" y="' + (H - 8) + '" text-anchor="' + (k === 0 ? 'start' : k === nt ? 'end' : 'middle') + '">' + lab + '</text>';
    }
    var band = '';
    if (opt.band) {
      var lo = Y[Y.length - 2], hi = Y[Y.length - 1], segs = [], cur = [];
      for (var i = 0; i < X.length; i++) { if (lo[i] == null || hi[i] == null) { if (cur.length) segs.push(cur); cur = []; } else cur.push(i); }
      if (cur.length) segs.push(cur);
      segs.forEach(function (sg) {
        var d = sg.map(function (j, q) { return (q ? 'L' : 'M') + sx(X[j]).toFixed(1) + ' ' + sy(hi[j]).toFixed(1); }).join('') + sg.slice().reverse().map(function (j) { return 'L' + sx(X[j]).toFixed(1) + ' ' + sy(lo[j]).toFixed(1); }).join('') + 'Z';
        band += '<path d="' + d + '" fill="' + opt.band.color + '" opacity=".16"/>';
      });
    }
    var lines = opt.series.map(function (s, j) { return '<path d="' + path(Y[j]) + '" fill="none" stroke="' + s.color + '" stroke-width="' + (s.width || 1.6) + '"' + (s.dash ? ' stroke-dasharray="6 4"' : '') + ' stroke-linejoin="round"/>'; }).join('');
    var marks = (opt.markers || []).filter(function (m) { return m.x >= x0 && m.x <= x1; }).map(function (m) { return '<line x1="' + sx(m.x) + '" x2="' + sx(m.x) + '" y1="' + T + '" y2="' + (T + ph) + '" stroke="' + (m.color || '#0F172A') + '" stroke-width="1.5" stroke-dasharray="' + (m.dash || '0') + '"/>' + (m.label ? '<text x="' + (sx(m.x) + 4) + '" y="' + (T + 11) + '" style="fill:' + (m.color || '#0F172A') + '">' + WS.esc(m.label) + '</text>' : ''); }).join('');
    var pts = (opt.points || []).filter(function (p) { return p.x >= x0 && p.x <= x1; }).map(function (p) { return '<circle cx="' + sx(p.x) + '" cy="' + sy(Math.min(max, p.y)) + '" r="3.5" fill="' + p.color + '"><title>' + WS.esc(p.label || '') + '</title></circle>'; }).join('');
    var yl = opt.yLabel ? '<text x="12" y="' + (T + ph / 2) + '" transform="rotate(-90 12 ' + (T + ph / 2) + ')" text-anchor="middle">' + WS.esc(opt.yLabel) + '</text>' : '';
    var legend = '<div class="legend">' + opt.series.map(function (s) { return '<span><i style="background:' + (s.dash ? 'repeating-linear-gradient(90deg,' + s.color + ' 0 5px,transparent 5px 8px)' : s.color) + '"></i>' + WS.esc(s.label) + '</span>'; }).join('') + (opt.band ? '<span><i class="band" style="background:' + opt.band.color + '"></i>' + WS.esc(opt.band.label || 'range') + '</span>' : '') + (opt.extraLegend || '') + '</div>';
    return '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + WS.esc(opt.title || 'Chart') + '">' + g + '<line class="axis" x1="' + L + '" x2="' + (W - R) + '" y1="' + (T + ph) + '" y2="' + (T + ph) + '"/>' + band + lines + marks + pts + ticks + yl + '</svg>' + legend;
  };
  /* opt: { labels:[], values:[], colors:[] or color, height, yLabel, title, ref:{value,label}, fmt } */
  WS.barChart = function (opt) {
    var W = 800, H = opt.height || 220, L = 52, R = 12, T = 14, B = 34, pw = W - L - R, ph = H - T - B, n = opt.values.length;
    if (!n) return '<p class="note">No data.</p>';
    var max = opt.yMax || niceMax(Math.max.apply(null, opt.values.filter(isFinite).concat(opt.ref ? [opt.ref.value] : []).concat([0])) * 1.05);
    var bw = pw / n, sy = function (v) { return T + ph - v / max * ph; }, s = '<g class="grid">';
    for (var k = 0; k <= 4; k++) { var yv = max * k / 4; s += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + sy(yv) + '" y2="' + sy(yv) + '"/><text x="' + (L - 6) + '" y="' + (sy(yv) + 4) + '" text-anchor="end">' + WS.fmt(yv, max < 5 ? 1 : 0) + '</text>'; }
    s += '</g>';
    var every = Math.max(1, Math.ceil(n / 14));
    opt.values.forEach(function (v, i) {
      if (!isFinite(v)) return;
      var c = Array.isArray(opt.colors) ? opt.colors[i] : (opt.color || '#2563EB'), x = L + i * bw + bw * 0.12;
      s += '<rect x="' + x.toFixed(1) + '" y="' + sy(v).toFixed(1) + '" width="' + Math.max(1, bw * 0.76).toFixed(1) + '" height="' + Math.max(0, T + ph - sy(v)).toFixed(1) + '" rx="2" fill="' + c + '"><title>' + WS.esc(opt.labels[i] + ': ' + (opt.fmt ? opt.fmt(v) : WS.fmt(v, 2))) + '</title></rect>';
      if (i % every === 0) s += '<text x="' + (L + i * bw + bw / 2) + '" y="' + (H - 12) + '" text-anchor="middle">' + WS.esc(opt.labels[i]) + '</text>';
    });
    if (opt.ref) s += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + sy(opt.ref.value) + '" y2="' + sy(opt.ref.value) + '" stroke="#F59E0B" stroke-width="2" stroke-dasharray="6 4"/><text x="' + (W - R) + '" y="' + (sy(opt.ref.value) - 5) + '" text-anchor="end" style="fill:#B45309">' + WS.esc(opt.ref.label) + '</text>';
    var yl = opt.yLabel ? '<text x="12" y="' + (T + ph / 2) + '" transform="rotate(-90 12 ' + (T + ph / 2) + ')" text-anchor="middle">' + WS.esc(opt.yLabel) + '</text>' : '';
    return '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + WS.esc(opt.title || 'Bar chart') + '">' + s + '<line class="axis" x1="' + L + '" x2="' + (W - R) + '" y1="' + (T + ph) + '" y2="' + (T + ph) + '"/>' + yl + '</svg>';
  };
  WS.download = function (name, text, type) {
    var a = document.createElement('a'), blob = new Blob([text], { type: type || 'text/plain' });
    a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  };

  /* ---------- boot ---------- */
  WS.boot = async function () {
    renderNav();
    WS.$('#page').innerHTML = '<div class="loading">Loading saved results…</div>';
    var man = await loadScript('manifest', 'data/manifest.js');
    WS.status.manifest = man ? 'ok' : 'missing';
    if (man) await Promise.all(CORE.map(WS.artifact));
    var chip = WS.$('#data-chip');
    if (WS.art.summaries && WS.status.summaries === 'ok') {
      prepSeries();
      var saved = WS.load('cursor', null), j = saved ? WS.idxAt(saved) : -1;
      WS.cursor = j >= 0 ? j : WS.S.n - 1;
      renderContext();
      chip.className = 'chip ' + (WS.integrity().length ? 'warn' : 'ok');
      chip.textContent = 'UCI historical dataset · ' + WS.fmt(man.rows.valid, 0) + ' rows';
    } else {
      chip.className = 'chip bad'; chip.textContent = 'Saved results unavailable';
      WS.$('#context').innerHTML = '<span class="note">The measured series could not be loaded, so the date controls are off.</span>';
    }
    WS.$$('.modes button').forEach(function (b) {
      b.onclick = function () { WS.go(b.dataset.mode); };
      b.onkeydown = function (e) {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        var L = WS.MODE_ORDER, o = L[(L.indexOf(b.dataset.mode) + (e.key === 'ArrowRight' ? 1 : L.length - 1)) % L.length];
        WS.go(o); WS.$('.modes button[data-mode="' + o + '"]').focus();
      };
    });
    WS.$('#present-btn').onclick = togglePresent;
    document.addEventListener('keydown', function (e) {
      if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
      if (e.key === 'p' || e.key === 'P') togglePresent();
      if (document.body.classList.contains('present') && (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'PageDown' || e.key === 'PageUp')) {
        if (document.activeElement && document.activeElement.closest && document.activeElement.closest('.modes')) return;
        var list = WS.NAV[WS.mode], k = list.findIndex(function (p) { return p[0] === WS.page; }), d = (e.key === 'ArrowRight' || e.key === 'PageDown') ? 1 : -1;
        WS.go(null, list[(k + d + list.length) % list.length][0]); e.preventDefault();
      }
    });
    window.addEventListener('hashchange', fromHash);
    fromHash();
  };
  function fromHash() { var m = location.hash.replace('#', '').split('/'); WS.go(WS.MODE_ORDER.indexOf(m[0]) >= 0 ? m[0] : 'consumer', m[1]); }
  function togglePresent() {
    var on = document.body.classList.toggle('present');
    WS.$('#present-btn').setAttribute('aria-pressed', on ? 'true' : 'false');
    if (on && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(function () {});
    if (!on && document.fullscreenElement) document.exitFullscreen().catch(function () {});
  }
})();
