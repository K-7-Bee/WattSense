/* Energy Watchdog 2.0 engine, part 1: CSV loading, statistics, Random Forest.
   Pure functions, no DOM, no dependencies. Attaches to root.EnergyEngine. */
(function (root) {
  'use strict';
  var E = root.EnergyEngine = root.EnergyEngine || {};

  var INDOOR = [];
  for (var k = 1; k <= 9; k++) INDOOR.push('T' + k, 'RH_' + k);
  var OUTDOOR = ['T_out', 'Press_mm_hg', 'RH_out', 'Windspeed', 'Visibility', 'Tdewpoint'];
  var RAW_FEATURES = ['lights'].concat(INDOOR, OUTDOOR);
  var STEP = 600000; // 10 minutes in ms

  /* ---------- CSV ---------- */
  function makeSplitter(delim) {
    return function (line) {
      var out = [], cur = '', q = false;
      for (var i = 0; i < line.length; i++) {
        var c = line[i];
        if (c === '"') { q = !q; continue; }
        if (c === delim && !q) { out.push(cur.trim()); cur = ''; continue; }
        cur += c;
      }
      out.push(cur.trim());
      return out;
    };
  }

  var ISO = /^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/;
  var DMY = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/;

  function detectOrder(samples) {
    for (var i = 0; i < samples.length; i++) {
      var m = (samples[i] || '').match(DMY);
      if (!m) continue;
      if (+m[1] > 12) return 'dmy';
      if (+m[2] > 12) return 'mdy';
    }
    return 'dmy';
  }

  function parseTime(s, order) {
    var m = s.match(ISO);
    if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
    m = s.match(DMY);
    if (m) {
      var y = +m[3]; if (y < 100) y += 2000;
      var d = order === 'mdy' ? +m[2] : +m[1];
      var mo = order === 'mdy' ? +m[1] : +m[2];
      return Date.UTC(y, mo - 1, d, +m[4], +m[5], +(m[6] || 0));
    }
    return NaN;
  }

  /* Parses one or more CSV texts. Rows with an unreadable time or target are
     counted and skipped; duplicate timestamps keep the first reading; missing
     feature cells become NaN and are counted per column. */
  function loadData(texts, opt) {
    opt = opt || {};
    var minRows = opt.minRows == null ? 1000 : opt.minRows;
    var recs = new Map(), present = {}, dupes = 0, badRows = 0, files = 0, missing = {};
    texts.forEach(function (text) {
      var lines = String(text).split(/\r?\n/);
      var h = 0;
      while (h < lines.length && !lines[h].trim()) h++;
      if (h >= lines.length) return;
      var first = lines[h].replace(/^﻿/, '');
      var delim = first.split(';').length > first.split(',').length ? ';' : ',';
      var num = delim === ';'
        ? function (s) { return s == null || String(s).trim() === '' ? NaN : Number(String(s).replace(',', '.')); }
        : function (s) { return s == null || String(s).trim() === '' ? NaN : Number(s); };
      var split = makeSplitter(delim);
      var lower = split(first).map(function (x) { return x.toLowerCase(); });
      var iDate = lower.indexOf('date'), iY = lower.indexOf('appliances');
      if (iDate < 0 || iY < 0) {
        throw new Error('This file has no "date" and "Appliances" columns. Use energydata_complete.csv from the UCI dataset.');
      }
      files++;
      var colIdx = {};
      RAW_FEATURES.forEach(function (c) {
        var j = lower.indexOf(c.toLowerCase());
        if (j >= 0) { colIdx[c] = j; present[c] = (present[c] || 0) + 1; }
      });
      var samples = [];
      for (var i = h + 1; i < lines.length && samples.length < 400; i++) {
        if (lines[i].trim()) samples.push(split(lines[i])[iDate]);
      }
      var order = detectOrder(samples);
      for (i = h + 1; i < lines.length; i++) {
        var l = lines[i];
        if (!l.trim()) continue;
        var f = split(l);
        var t = parseTime(f[iDate] || '', order);
        var y = num(f[iY]);
        if (!isFinite(t) || !isFinite(y) || y < 0) { badRows++; continue; }
        t = Math.round(t / 60000) * 60000;
        if (recs.has(t)) { dupes++; continue; }
        var rec = { y: y };
        for (var c in colIdx) {
          var v = num(f[colIdx[c]]);
          rec[c] = v;
          if (!isFinite(v)) missing[c] = (missing[c] || 0) + 1;
        }
        recs.set(t, rec);
      }
    });
    var times = Array.from(recs.keys()).sort(function (a, b) { return a - b; });
    var n = times.length;
    if (n < minRows) throw new Error('Only ' + n + ' readings were found. The full UCI file has 19,735.');
    var regular = 0, gaps = 0;
    for (var i2 = 1; i2 < n; i2++) {
      var dt = times[i2] - times[i2 - 1];
      if (dt === STEP) regular++; else if (dt > STEP) gaps += Math.round(dt / STEP) - 1;
    }
    return {
      times: times, recs: recs, dupes: dupes, badRows: badRows, files: files,
      cols: RAW_FEATURES.filter(function (c) { return present[c] === files; }),
      missingCols: RAW_FEATURES.filter(function (c) { return present[c] !== files; }),
      missingCells: missing, gapSteps: gaps,
      regularShare: n > 1 ? regular / (n - 1) : 0
    };
  }

  /* ---------- small stats ---------- */
  function sortedFinite(arr) {
    return Array.prototype.slice.call(arr).filter(function (v) { return typeof v === 'number' && isFinite(v); })
      .sort(function (a, b) { return a - b; });
  }
  function quantile(arr, q) {
    var s = sortedFinite(arr);
    if (!s.length) return NaN;
    var pos = (s.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
    return s[lo] + (s[hi] - s[lo]) * (pos - lo);
  }
  /* Split-conformal quantile: the ceil((n+1)(1-alpha))-th smallest score.
     Gives marginal coverage >= 1-alpha under exchangeability. Infinity if n is too small. */
  function conformalQuantile(scores, alpha) {
    var s = sortedFinite(scores), n = s.length;
    var k = Math.ceil((n + 1) * (1 - alpha));
    if (n === 0 || k > n) return Infinity;
    return s[k - 1];
  }
  function median(arr) { return quantile(arr, 0.5); }
  function mean(arr) { var s = 0; for (var i = 0; i < arr.length; i++) s += arr[i]; return s / arr.length; }

  /* MAE, RMSE, R² and mean bias (prediction − actual) over rows where mask is set (if given) and p is finite. */
  function metrics(y, p, mask) {
    var n = 0, ae = 0, se = 0, sy = 0, syy = 0, be = 0;
    for (var i = 0; i < y.length; i++) {
      if (mask && !mask[i]) continue;
      if (!isFinite(p[i])) continue;
      var e = y[i] - p[i];
      n++; ae += Math.abs(e); se += e * e; sy += y[i]; syy += y[i] * y[i]; be -= e;
    }
    var ss = syy - sy * sy / n;
    return { n: n, mae: n ? ae / n : NaN, rmse: n ? Math.sqrt(se / n) : NaN, r2: ss > 0 ? 1 - se / ss : NaN, bias: n ? be / n : NaN };
  }

  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  /* ---------- binning (edges from training rows only) ---------- */
  var MAX_BINS = 128;
  function makeEdges(values) {
    var s = Float64Array.from(values).sort(), uniq = [], edges = [], i;
    for (i = 0; i < s.length; i++) if (i === 0 || s[i] !== s[i - 1]) uniq.push(s[i]);
    if (uniq.length <= MAX_BINS) {
      for (i = 0; i < uniq.length - 1; i++) edges.push((uniq[i] + uniq[i + 1]) / 2);
    } else {
      for (var q = 1; q < MAX_BINS; q++) {
        var v = s[Math.floor(q * s.length / MAX_BINS)];
        if (!edges.length || v > edges[edges.length - 1]) edges.push(v);
      }
    }
    return edges;
  }
  function binColumn(values, edges) {
    var out = new Uint8Array(values.length);
    for (var i = 0; i < values.length; i++) {
      var v = values[i], lo = 0, hi = edges.length;
      while (lo < hi) { var mid = (lo + hi) >> 1; if (v <= edges[mid]) hi = mid; else lo = mid + 1; }
      out[i] = lo;
    }
    return out;
  }

  /* ---------- Random Forest (histogram splits) ---------- */
  function buildTree(cols, nb, y, idx0, o, rng) {
    var F = cols.length, cap = 2048, count = 0;
    var feat = new Int16Array(cap), thr = new Uint8Array(cap), left = new Int32Array(cap),
      right = new Int32Array(cap), val = new Float64Array(cap);
    function grow() {
      cap *= 2;
      var a = new Int16Array(cap); a.set(feat); feat = a;
      var b = new Uint8Array(cap); b.set(thr); thr = b;
      var c = new Int32Array(cap); c.set(left); left = c;
      var d = new Int32Array(cap); d.set(right); right = d;
      var e = new Float64Array(cap); e.set(val); val = e;
    }
    function newNode() { if (count >= cap) grow(); feat[count] = -1; return count++; }
    var cnt = new Float64Array(256), sum = new Float64Array(256);
    var fIdx = new Int32Array(F);
    for (var j = 0; j < F; j++) fIdx[j] = j;
    var stack = [[idx0, 0, newNode()]];
    while (stack.length) {
      var top = stack.pop(), idx = top[0], depth = top[1], id = top[2], n = idx.length;
      var s = 0, kk;
      for (kk = 0; kk < n; kk++) s += y[idx[kk]];
      val[id] = s / n;
      if (depth >= o.maxDepth || n < 2 * o.minLeaf) continue;
      for (j = 0; j < o.mtry; j++) {
        var r = j + Math.floor(rng() * (F - j)), tmp = fIdx[j];
        fIdx[j] = fIdx[r]; fIdx[r] = tmp;
      }
      var parent = s * s / n, bestGain = 1e-9, bestF = -1, bestT = 0;
      for (var jj = 0; jj < o.mtry; jj++) {
        var f = fIdx[jj], col = cols[f], B = nb[f], b;
        for (b = 0; b < B; b++) { cnt[b] = 0; sum[b] = 0; }
        for (kk = 0; kk < n; kk++) { var ii = idx[kk], bb = col[ii]; cnt[bb]++; sum[bb] += y[ii]; }
        var cl = 0, sl = 0;
        for (b = 0; b < B - 1; b++) {
          if (cnt[b] === 0) continue;
          cl += cnt[b]; sl += sum[b];
          if (cl < o.minLeaf) continue;
          var cr = n - cl;
          if (cr < o.minLeaf) break;
          var sr = s - sl, g = sl * sl / cl + sr * sr / cr - parent;
          if (g > bestGain) { bestGain = g; bestF = f; bestT = b; }
        }
      }
      if (bestF < 0) continue;
      var bc = cols[bestF], nl = 0;
      for (kk = 0; kk < n; kk++) if (bc[idx[kk]] <= bestT) nl++;
      var L = new Int32Array(nl), R = new Int32Array(n - nl), a2 = 0, c2 = 0;
      for (kk = 0; kk < n; kk++) { var i3 = idx[kk]; if (bc[i3] <= bestT) L[a2++] = i3; else R[c2++] = i3; }
      var li = newNode(), ri = newNode();
      feat[id] = bestF; thr[id] = bestT; left[id] = li; right[id] = ri;
      stack.push([L, depth + 1, li], [R, depth + 1, ri]);
    }
    return {
      feat: feat.slice(0, count), thr: thr.slice(0, count), left: left.slice(0, count),
      right: right.slice(0, count), val: val.slice(0, count)
    };
  }

  function predictRow(tree, cols, i) {
    var id = 0, f = tree.feat;
    while (f[id] >= 0) id = cols[f[id]][i] <= tree.thr[id] ? tree.left[id] : tree.right[id];
    return tree.val[id];
  }

  function predictForest(forest, cols, n) {
    var out = new Float64Array(n), T = forest.trees.length;
    for (var t = 0; t < T; t++) for (var i = 0; i < n; i++) out[i] += predictRow(forest.trees[t], cols, i);
    for (i = 0; i < n; i++) out[i] /= T;
    return out;
  }

  async function trainForest(cols, nb, y, opt, onTree) {
    var N = y.length, F = cols.length, rng = mulberry32(opt.seed || 42);
    var o = {
      maxDepth: opt.maxDepth || 20, minLeaf: opt.minLeaf || 2,
      mtry: Math.max(1, Math.min(F, opt.mtry || Math.round(F / 3)))
    };
    var trees = [], oobSum = new Float64Array(N), oobCnt = new Uint16Array(N), inbag = new Uint8Array(N);
    for (var t = 0; t < opt.nTrees; t++) {
      inbag.fill(0);
      var idx = new Int32Array(N);
      for (var k2 = 0; k2 < N; k2++) { var i = Math.floor(rng() * N); idx[k2] = i; inbag[i] = 1; }
      var tree = buildTree(cols, nb, y, idx, o, rng);
      trees.push(tree);
      for (i = 0; i < N; i++) if (!inbag[i]) { oobSum[i] += predictRow(tree, cols, i); oobCnt[i]++; }
      if (onTree) await onTree(t + 1, opt.nTrees);
    }
    var oob = new Float64Array(N);
    for (i = 0; i < N; i++) oob[i] = oobCnt[i] ? oobSum[i] / oobCnt[i] : NaN;
    return { trees: trees, oob: oob };
  }

  function pick(arr, idx) {
    var o = new Float64Array(idx.length);
    for (var k3 = 0; k3 < idx.length; k3++) o[k3] = arr[idx[k3]];
    return o;
  }

  Object.assign(E, {
    STEP: STEP, RAW_FEATURES: RAW_FEATURES, OUTDOOR: OUTDOOR,
    parseTime: parseTime, detectOrder: detectOrder, loadData: loadData,
    quantile: quantile, conformalQuantile: conformalQuantile, median: median, mean: mean,
    metrics: metrics, mulberry32: mulberry32, makeEdges: makeEdges, binColumn: binColumn,
    trainForest: trainForest, predictForest: predictForest, pick: pick
  });
})(typeof window !== 'undefined' ? window : this);
