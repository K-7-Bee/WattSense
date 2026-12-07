/* Synthetic practice data in the UCI column layout (unchanged from v1).
   Never present results from this data as findings. */
(function (root) {
  'use strict';
  root.EnergyEngine.makeSample = function (n) {
    var s = 20260808;
    var rnd = function () { return (s = s * 16807 % 2147483647) / 2147483647; };
    var gauss = function () { return Math.sqrt(-2 * Math.log(rnd() || 1e-9)) * Math.cos(2 * Math.PI * rnd()); };
    var cols = ['date', 'Appliances', 'lights'];
    for (var k = 1; k <= 9; k++) cols.push('T' + k, 'RH_' + k);
    cols.push('T_out', 'Press_mm_hg', 'RH_out', 'Windspeed', 'Visibility', 'Tdewpoint', 'rv1', 'rv2');
    var lines = [cols.map(function (c) { return '"' + c + '"'; }).join(',')];
    n = n || 19735;
    var t0 = Date.UTC(2016, 0, 11, 17), act = 0, spike = 0, left = 0, To = 5, Ro = 80, P = 755, Wd = 4, V = 40;
    var drift = []; for (k = 0; k < 18; k++) drift.push(0);
    for (var i = 0; i < n; i++) {
      var t = t0 + i * 600000, d = new Date(t), h = d.getUTCHours() + d.getUTCMinutes() / 60, wk = d.getUTCDay() % 6 === 0;
      var prof = (30 + 120 * Math.exp(-Math.pow(h - 18, 2) / 2) + 60 * Math.exp(-Math.pow(h - 8, 2) / 1.5) + 30 * Math.exp(-Math.pow(h - 13, 2) / 3)) * (wk ? 1.15 : 1);
      act = 0.85 * act + 25 * gauss();
      if (left > 0) left--; else {
        spike = 0;
        var p = 0.004 + 0.03 * Math.exp(-Math.pow(h - 18, 2) / 3) + 0.015 * Math.exp(-Math.pow(h - 8, 2) / 2);
        if (rnd() < p) { spike = 150 + 450 * rnd(); left = Math.floor(-Math.log(rnd() || 1e-9) * 2.5); }
      }
      if (i % 6 === 0) { To += 0.12 * gauss(); Ro = Math.min(100, Math.max(30, Ro + 0.2 * gauss())); P += 0.3 * gauss(); Wd = Math.abs(Wd + 0.06 * gauss()); V = Math.min(66, Math.max(1, V + 0.3 * gauss())); }
      var tout = To + 4 * Math.sin(2 * Math.PI * h / 24) + 10 * i / n;
      var y = Math.min(1080, Math.max(10, Math.round((prof + act + spike - 0.8 * (tout - 10)) / 10) * 10));
      var lp = 0.05 + 0.6 * Math.exp(-Math.pow(h - 19.5, 2) / 4) + 0.3 * Math.exp(-Math.pow(h - 7.5, 2));
      var lights = rnd() < lp ? 10 * (1 + Math.floor(rnd() * 3)) : 0;
      var row = ['"' + d.toISOString().slice(0, 19).replace('T', ' ') + '"', y, lights];
      for (k = 0; k < 9; k++) {
        drift[2 * k] += 0.002 * gauss(); drift[2 * k + 1] += 0.01 * gauss();
        var T = 20 + (k - 4) * 0.4 + 0.15 * (tout - 10) + drift[2 * k], H = 40 + drift[2 * k + 1];
        if (k === 5) { T = tout + 0.5; H = Ro; }
        if (k === 0) T += 0.0015 * spike;
        if (k === 4) H += 0.006 * spike;
        row.push(T.toFixed(3), H.toFixed(3));
      }
      var rv = (50 * rnd()).toFixed(6);
      row.push(tout.toFixed(2), P.toFixed(2), Ro.toFixed(2), Wd.toFixed(2), V.toFixed(2), (tout - (100 - Ro) / 5).toFixed(2), rv, rv);
      lines.push(row.join(','));
    }
    return lines.join('\n');
  };
})(typeof window !== 'undefined' ? window : this);
