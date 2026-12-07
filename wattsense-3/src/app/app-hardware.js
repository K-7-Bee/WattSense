/* WattSense 3.0, mode 03: Hardware Simulation. A browser-only virtual plug meter per appliance
   (appliance → energy sensor → ESP32 gateway → app). Nothing physical is connected: every reading
   is generated here and labelled as simulated. It does not touch the UCI data or saved results. */
(function () {
  'use strict';
  var WS = window.WS, esc = WS.esc;
  // name, id, baseline W, standby W, power factor, safe to switch off at the wall
  var SPECS = [['Refrigerator', 'WS-001', 120, 3, 0.83, false], ['Television', 'WS-002', 85, 2, 0.92, true], ['Laptop', 'WS-003', 65, 3, 0.95, true], ['Electric kettle', 'WS-004', 1500, 0, 1, true]];
  var MODES = { normal: 'Normal operation', standby: 'Standby mode', high: 'Elevated consumption (+35%)', off: 'Powered off' };
  var sim = null, timer = null;

  function fresh() {
    sim = { selected: 0, elapsed: 0, running: true, tariff: WS.load('hwTariff', 200), ds: SPECS.map(function (s) {
      return { name: s[0], id: s[1], base: s[2], standby: s[3], pf: s[4], safe: s[5], mode: 'normal', energy: 0, history: [], power: s[2], voltage: 220, current: s[2] / (220 * s[4]), actualPF: s[4], hz: 60 };
    }) };
  }
  /* One virtual sensor sample. advance = one simulated minute passes (energy is integrated, kWh = W / 60000 per minute). */
  function readings(d, advance) {
    var p = d.mode === 'off' ? 0 : d.mode === 'standby' ? d.standby : d.base * (d.mode === 'high' ? 1.35 : 1);
    var noise = p === 0 ? 0 : (Math.random() - 0.5) * p * 0.035;
    d.power = Math.max(0, p + noise);
    d.voltage = 220 + (Math.random() - 0.5) * 2;
    d.actualPF = d.power === 0 ? 0 : d.mode === 'standby' ? 0.55 : d.pf;
    d.current = d.actualPF ? d.power / (d.voltage * d.actualPF) : 0;
    d.hz = 60 + (Math.random() - 0.5) * 0.06;
    if (advance) { d.energy += d.power / 60000; d.history.push(d.power); if (d.history.length > 60) d.history.shift(); }
  }

  WS.pages['hardware/meter'] = function () {
    if (!sim) fresh();
    var node = function (n, t, s) { return '<div class="card hw-node"><b>' + n + ' · ' + t + '</b><div class="note">' + s + '</div></div>'; };
    return '<h1 tabindex="-1">Hardware simulation: virtual energy meter</h1>' +
      '<p class="lede">A demonstration of what per-appliance measurement could add: one plug meter per appliance reporting electrical readings to WattSense. <span class="tag sim">Simulation only</span> No appliance, sensor, ESP32, circuit or network is connected.</p>' +
      '<div class="hw-flow">' + node('01', 'Appliance', '220 V / 60 Hz virtual load') + '<span class="hw-arrow" aria-hidden="true">→</span>' + node('02', 'Energy sensor', 'Virtual V, A, W, PF, Hz, kWh') + '<span class="hw-arrow" aria-hidden="true">→</span>' + node('03', 'ESP32 gateway', 'Emulated JSON / Wi-Fi telemetry') + '<span class="hw-arrow" aria-hidden="true">→</span>' + node('04', 'WattSense app', 'Cost, trends and waste insights') + '</div>' +
      '<div class="hw-layout"><aside class="card"><h2>Connected appliances</h2><div class="hw-devices" id="hw-devices"></div>' +
      '<div class="form-row hw-col"><label>Selected appliance scenario<select id="hw-mode">' + Object.keys(MODES).map(function (k) { return '<option value="' + k + '">' + MODES[k] + '</option>'; }).join('') + '</select></label><span class="note">Changes only the selected virtual appliance.</span>' +
      '<label>Example tariff (KRW/kWh) <span class="tag user">Your input</span><input id="hw-tariff" type="number" min="0" max="2000" step="10" value="' + sim.tariff + '"></label><span class="note">Flat illustrative rate; not an actual utility bill.</span></div>' +
      '<div class="form-row" style="margin-top:12px"><button class="btn primary" id="hw-toggle"></button><button class="btn" id="hw-reset">Reset demo</button></div>' +
      '<p class="note" style="margin-top:10px"><span id="hw-clock"></span> · <span id="hw-run" role="status"></span><br>1 real second = 1 simulated minute.</p></aside>' +
      '<section class="card"><div class="hw-title"><h2 id="hw-name"></h2><span class="mono" id="hw-id"></span></div><div class="grid g4" id="hw-metrics"></div>' +
      '<div class="hw-title" style="margin-top:14px"><b>Real-time active power</b><span class="note">Last 60 simulated minutes · W</span></div><canvas id="hw-chart" class="hw-canvas" role="img" aria-label="Simulated power trend for the selected appliance"></canvas>' +
      '<div class="grid g2" style="margin-top:12px"><div class="card kpi"><div class="label"><span>Session electricity cost</span><span class="tag sim">Simulated</span></div><div class="value" id="hw-cost"></div><div class="sub">Accumulated simulated kWh × tariff</div></div>' +
      '<div class="card kpi"><div class="label"><span>Potential monthly standby savings</span><span class="tag estimate">Estimate</span></div><div class="value" id="hw-save"></div><div class="sub">Scenario: remove 8 h/day of standby power for 30 days, only where safe.</div></div></div>' +
      '<div class="alert" id="hw-alert" role="status" style="margin-top:12px"></div>' +
      '<div class="hw-title" style="margin-top:14px"><b>Example telemetry packet</b><span class="note">Virtual sensor output</span></div><pre class="mono hw-packet" id="hw-packet"></pre></section></div>' +
      '<div class="card note" style="margin-top:14px"><b>Research concept.</b> A dedicated plug meter per appliance would collect electrical parameters that the UCI dataset does not have (it records one whole-house appliance total). This browser demo emulates both the sensor and the communication pipeline. All readings, baselines and costs are illustrative, not experimental validation, and are never mixed with the measured data or the saved results. Elevated-power flags are rule-based and do not establish a fault. A real prototype needs safe mains-rated hardware, calibration and validation.</div>';
  };

  function update() {
    var root = WS.$('#hw-metrics'); if (!root || !sim) return;
    var d = sim.ds[sim.selected], rate = Math.max(0, +sim.tariff || 0);
    WS.$('#hw-devices').innerHTML = sim.ds.map(function (x, i) {
      return '<button class="hw-device' + (i === sim.selected ? ' active' : '') + '" data-i="' + i + '" aria-pressed="' + (i === sim.selected) + '"><span><b>' + esc(x.name) + '</b><small>' + x.id + ' · ' + (x.mode === 'high' ? 'elevated' : x.mode) + '</small></span><span class="hw-watts">' + x.power.toFixed(1) + ' W</span></button>';
    }).join('');
    WS.$$('#hw-devices button').forEach(function (b) { b.onclick = function () { sim.selected = +b.dataset.i; WS.$('#hw-mode').value = sim.ds[sim.selected].mode; update(); }; });
    WS.$('#hw-name').textContent = d.name; WS.$('#hw-id').textContent = d.id;
    WS.$('#hw-clock').textContent = 'Elapsed: ' + sim.elapsed + ' simulated min';
    WS.$('#hw-run').textContent = sim.running ? '● Simulation running' : '● Simulation paused';
    WS.$('#hw-run').style.color = sim.running ? '#047857' : '#64748B';
    WS.$('#hw-toggle').textContent = sim.running ? 'Pause' : 'Resume';
    root.innerHTML = [['Active power', d.power.toFixed(1) + ' W', 'Virtual sensor'], ['Voltage', d.voltage.toFixed(1) + ' V', 'Virtual sensor'], ['Current', d.current.toFixed(3) + ' A', 'Virtual sensor'], ['Energy', d.energy.toFixed(4) + ' kWh', 'Integrated virtual power'],
      ['Power factor', d.actualPF.toFixed(2), 'Virtual sensor'], ['Frequency', d.hz.toFixed(2) + ' Hz', 'Virtual sensor'], ['Apparent power', (d.voltage * d.current).toFixed(1) + ' VA', 'Calculated V × A'], ['Baseline', d.base + ' W', 'Illustrative normal load']]
      .map(function (m) { return '<div class="card kpi hw-metric"><div class="label"><span>' + m[0] + '</span></div><div class="value">' + m[1] + '</div><div class="sub">' + m[2] + '</div></div>'; }).join('');
    WS.$('#hw-cost').textContent = '₩' + (d.energy * rate).toFixed(2);
    WS.$('#hw-save').textContent = d.safe ? '₩' + Math.round(d.standby * 8 * 30 / 1000 * rate).toLocaleString('en-US') : 'Not recommended';
    var high = d.mode === 'high' && d.power > d.base * 1.2, standby = d.mode === 'standby' && d.power > 0, a = WS.$('#hw-alert');
    a.className = 'alert ' + (high || standby ? '' : 'ok');
    a.textContent = high ? 'Elevated consumption: ' + ((d.power / d.base - 1) * 100).toFixed(0) + '% above the normal example. Investigate operating conditions; this is not a fault diagnosis.'
      : standby ? (d.safe ? 'Standby draw detected. Consider switching it off when not needed.' : 'Low-power state detected. Do not disconnect essential cooling equipment to save energy.')
        : d.mode === 'off' ? 'Appliance switched off in the simulation. No active power draw.' : 'Normal scenario: power within the illustrative operating range.';
    WS.$('#hw-packet').textContent = JSON.stringify({ device_id: d.id, sim_min: sim.elapsed, voltage_v: +d.voltage.toFixed(1), current_a: +d.current.toFixed(3), power_w: +d.power.toFixed(1), energy_kwh: +d.energy.toFixed(4), pf: +d.actualPF.toFixed(2), frequency_hz: +d.hz.toFixed(2), simulated: true });
    draw(d);
  }

  function draw(d) {
    var c = WS.$('#hw-chart'); if (!c) return;
    var r = c.getBoundingClientRect(), dpi = window.devicePixelRatio || 1;
    c.width = Math.round(r.width * dpi); c.height = Math.round(r.height * dpi);
    var x = c.getContext('2d'); x.scale(dpi, dpi);
    var w = r.width, h = r.height, L = 46, R = 10, T = 12, B = 22, pw = w - L - R, ph = h - T - B;
    var data = d.history.length ? d.history : [d.power], max = Math.max.apply(null, [d.base * 1.5, 1].concat(data));
    x.font = '11px system-ui, sans-serif'; x.lineWidth = 1;
    for (var i = 0; i <= 4; i++) { var y = T + ph * i / 4; x.strokeStyle = '#E2E8F0'; x.beginPath(); x.moveTo(L, y); x.lineTo(w - R, y); x.stroke(); x.fillStyle = '#64748B'; x.textAlign = 'right'; x.fillText(Math.round(max * (1 - i / 4)), L - 6, y + 4); }
    var bl = T + ph * (1 - d.base / max);
    x.setLineDash([5, 5]); x.strokeStyle = '#F59E0B'; x.beginPath(); x.moveTo(L, bl); x.lineTo(w - R, bl); x.stroke(); x.setLineDash([]);
    x.fillStyle = '#B45309'; x.textAlign = 'left'; x.fillText('Normal baseline', L + 5, Math.max(10, bl - 5));
    var start = Math.max(0, 60 - data.length), pt = function (v, k) { return [L + (start + k) * pw / 59, T + ph * (1 - v / max)]; };
    if (data.length > 1) { x.beginPath(); data.forEach(function (v, k) { var p = pt(v, k); if (k) x.lineTo(p[0], p[1]); else x.moveTo(p[0], p[1]); }); x.strokeStyle = '#2563EB'; x.lineWidth = 2.5; x.stroke(); }
    var last = pt(data[data.length - 1], data.length - 1); x.fillStyle = '#2563EB'; x.beginPath(); x.arc(last[0], last[1], 3.5, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#64748B'; x.textAlign = 'left'; x.fillText('−59 min', L, h - 5); x.textAlign = 'right'; x.fillText('Now', w - R, h - 5);
  }

  WS.pages['hardware/meter:after'] = function (root) {
    WS.$('#hw-mode', root).value = sim.ds[sim.selected].mode;
    WS.$('#hw-mode', root).onchange = function (e) { var d = sim.ds[sim.selected]; d.mode = e.target.value; readings(d, false); update(); };
    WS.$('#hw-tariff', root).oninput = function (e) { sim.tariff = Math.max(0, +e.target.value || 0); WS.save('hwTariff', sim.tariff); update(); };
    WS.$('#hw-toggle', root).onclick = function () { sim.running = !sim.running; update(); };
    WS.$('#hw-reset', root).onclick = function () { fresh(); WS.$('#hw-mode').value = 'normal'; update(); };
    if (WS.leave) WS.leave();
    var onResize = function () { update(); };
    window.addEventListener('resize', onResize);
    clearInterval(timer);
    timer = setInterval(function () { if (sim.running) { sim.elapsed++; sim.ds.forEach(function (d) { readings(d, true); }); update(); } }, 1000);
    WS.leave = function () { clearInterval(timer); timer = null; window.removeEventListener('resize', onResize); };
    update();
  };
})();
