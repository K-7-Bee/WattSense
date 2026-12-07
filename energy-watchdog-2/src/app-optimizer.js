/* Energy Watchdog 2.0 UI, part 4: Energy Optimizer (budget guardian, bill what-if,
   appliance inventory, tariff editor). Everything here is SIMULATED. */
(function () {
  'use strict';
  const { E, S, $, esc, ok, num, pct, day, when, MN, DAY, STEP, axis, chart, svg, kpi, BADGE, store, tariffById, money, fillTariffSelect, saveTariffs } = EW;

  /* ================= budget guardian ================= */
  let BG = store.get('budget', {}), wh = null, whFor = null;
  function whArray() {
    const lights = $('#bgLights').checked;
    if (wh && whFor === S.R && wh.lights === lights) return wh.a;
    const Z = S.R.series, a = Z.y.map((v, i) => v + (lights && Z.lights[i] != null ? Z.lights[i] : 0));
    wh = { a, lights }; whFor = S.R;
    return a;
  }
  function target() { return Math.max(1, +$('#bgTargetN').value || 1); }
  function renderBudget() {
    if (!S.R) return;
    const Z = S.R.series, i = EW.replay.cursor, t = Z.t[i], cfg = tariffById($('#bgTariff').value);
    const st = E.budgetStatus(Z.t, whArray(), i, target(), { lookbackDays: 7 });
    const month = new Date(t).getUTCMonth() + 1;
    const bProj = E.billTotal(cfg, Math.max(0, st.projectedKWh), { month }), bTarget = E.billTotal(cfg, st.targetKWh, { month });
    $('#bgAt').textContent = `Replay time: ${when(t)} ${new Date(t).getUTCFullYear()}`;
    const cls = st.status === 'on-track' ? 'good' : st.status === 'at-risk' ? 'warn' : 'bad';
    $('#bgKpis').innerHTML = [
      kpi(`${num(st.mtdKWh, 1)} kWh`, 'Month to date', `${num(st.elapsedDays, 1)} of ${st.daysInMonth} days`, '', BADGE.meas),
      kpi(`${num(st.projectedKWh)} kWh`, 'Projected month', `${st.status === 'on-track' ? 'on track' : st.status === 'at-risk' ? 'at risk (within 10%)' : 'over target'}; ${num(st.recentRate, 1)} kWh/day lately`, cls, BADGE.sim),
      kpi(`${num(st.remainingKWh, 1)} kWh`, 'Remaining allowance', st.remainingKWh < 0 ? 'target already exceeded' : `of ${num(st.targetKWh)} kWh`, st.remainingKWh < 0 ? 'bad' : ''),
      kpi(`${num(st.dailyLimitKWh, 1)} kWh`, 'Recommended daily limit', `for the ${num(st.daysLeft, 1)} days left`, 'lead', BADGE.sim),
      kpi(money(cfg, bProj), 'Projected bill', `target ${num(st.targetKWh)} kWh = ${money(cfg, bTarget)}`, '', BADGE.sim)
    ].join('');
    const mx = Math.max(st.targetKWh, st.projectedKWh, st.mtdKWh) * 1.12, P = v => (Math.max(0, v) / mx * 100).toFixed(2) + '%';
    $('#bgMeter').innerHTML = `<i style="width:${P(st.projectedKWh)};background:var(--acc);opacity:.28"></i><i style="width:${P(st.mtdKWh)};background:var(--acc)"></i><span class="tgt" style="left:${P(st.targetKWh)}"></span><span class="lab" style="left:${P(st.targetKWh)}">target ${num(st.targetKWh)}</span><span class="lab bot" style="left:${P(st.mtdKWh)}">so far ${num(st.mtdKWh)}</span>`;
    $('#bgMeter').setAttribute('role', 'img');
    $('#bgMeter').setAttribute('aria-label', `Month to date ${num(st.mtdKWh)} kWh, projected ${num(st.projectedKWh)} kWh, target ${num(st.targetKWh)} kWh`);
    const al = [];
    if (st.status === 'over') al.push({ level: 'bad', text: st.remainingKWh < 0 ? `Target exceeded by ${num(-st.remainingKWh, 1)} kWh.` : `At the recent rate the month ends about ${num(st.projectedKWh - st.targetKWh)} kWh over target. Staying under needs ${num(st.dailyLimitKWh, 1)} kWh/day against ${num(st.recentRate, 1)} recently.` });
    else if (st.status === 'at-risk') al.push({ level: 'warn', text: `Projected to finish within 10% above target. Keep to ${num(st.dailyLimitKWh, 1)} kWh/day.` });
    else al.push({ level: 'ok', text: `On track: ${num(st.targetKWh - st.projectedKWh)} kWh of headroom at the recent rate.` });
    if (st.coverage < 0.95) al.push({ level: 'info', text: `Readings cover only ${pct(st.coverage)} of this month so far (the file starts or has gaps here), so month-to-date is understated.` });
    E.tariffAlerts(cfg, st, t).forEach(a => al.push(a));
    $('#bgAlerts').innerHTML = al.map(a => `<div class="alert ${a.level}">${esc(a.text)}</div>`).join('');
    $('#bgNote').textContent = `Follows the replay position on the Predictions tab and never looks past it. Projection = month to date + (average daily use over the last 7 days × days left). Recommended daily limit = remaining allowance ÷ days left. The default target is 5% below the measured monthly average. A planning aid, not a forecast with an interval.`;
    chart($('#bgFig'), el => drawBudget(el, st));
  }
  function drawBudget(el, st) {
    const W = el.clientWidth, H = el.clientHeight; if (!W || !S.R) return;
    const Z = S.R.series, a = whArray(), i = EW.replay.cursor, m0 = st.monthStart, m1 = m0 + st.daysInMonth * DAY, m = { l: 44, r: 10, t: 12, b: 22 };
    const ax = axis(Math.max(st.targetKWh, st.projectedKWh) * 1.08, 4);
    const x = t => m.l + (t - m0) / (m1 - m0) * (W - m.l - m.r), y = v => H - m.b - v / ax.max * (H - m.t - m.b);
    let s = '';
    ax.t.forEach(v => { s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${m.l - 5}" y="${y(v) + 4}" text-anchor="end">${num(v)}</text>`; });
    for (let d = 0; d < st.daysInMonth; d += 5) s += `<text x="${x(m0 + d * DAY)}" y="${H - 5}">${day(m0 + d * DAY)}</text>`;
    s += `<line x1="${x(m0)}" y1="${y(0)}" x2="${x(m1)}" y2="${y(st.targetKWh)}" stroke="var(--muted)" stroke-dasharray="2 4"/>`;
    s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(st.targetKWh)}" y2="${y(st.targetKWh)}" stroke="var(--ink)" stroke-width="1.5"/><text class="dark" x="${m.l + 4}" y="${y(st.targetKWh) - 5}">target ${num(st.targetKWh)} kWh</text>`;
    let k = i; while (k > 0 && Z.t[k - 1] >= m0) k--;
    let cum = 0, p = '';
    for (let j = k; j <= i; j += 1) { cum += a[j] / 1000; if ((j - k) % 6 === 0 || j === i) p += (p ? 'L' : 'M') + x(Z.t[j] + STEP).toFixed(1) + ' ' + y(cum).toFixed(1); }
    s += `<path d="${p}" fill="none" stroke="var(--acc)" stroke-width="2.2"/>`;
    const tc = Z.t[i] + STEP;
    s += `<line x1="${x(tc)}" y1="${y(st.mtdKWh)}" x2="${x(m1)}" y2="${y(st.projectedKWh)}" stroke="var(--acc)" stroke-width="1.6" stroke-dasharray="6 4"/>`;
    s += `<circle cx="${x(m1)}" cy="${y(st.projectedKWh)}" r="4" fill="var(--acc)"/><text class="dark" x="${x(m1) - 6}" y="${y(st.projectedKWh) - 8}" text-anchor="end">projected ${num(st.projectedKWh)}</text>`;
    svg(el, W, H, s, 'Cumulative kWh this month: actual so far, projection, target and even pace');
  }
  function setTarget(v, from) {
    v = Math.max(1, Math.round(+v || 1));
    if (from !== 'n') $('#bgTargetN').value = v;
    if (from !== 'r') $('#bgTarget').value = v;
    $('#bgTargetV').textContent = num(v) + ' kWh';
    BG.target = v; store.set('budget', BG);
    renderBudget();
  }

  /* ================= bill what-if ================= */
  let ratio = 2;
  function billState() {
    const P = S.R.patterns, cfg = tariffById($('#country').value), month = +$('#billMonth').value;
    const app = P.kwhPerDay * 30, k0 = (P.kwhPerDay + ($('#incl').checked ? P.lightsKWhPerDay : 0)) * 30;
    const prof = P.hourly.map(v => (ok(v) ? v : 0) * 6 * 30 / 1000), ps = prof.reduce((a, b) => a + b, 0) || 1;
    const h0 = prof.map(v => v / ps * k0);
    const cut = +$('#cut').value / 100, shift = +$('#shift').value / 100;
    const cutK = Math.min(k0, P.baseWatts * cut * 24 * 30 / 1000);
    const h1 = h0.map(v => Math.max(0, v - cutK / 24));
    const h2 = h1.slice(); let moved = 0;
    for (let h = 17; h < 21; h++) { const d = h1[h] * shift; h2[h] -= d; moved += d; }
    for (let h = 1; h < 5; h++) h2[h] += moved / 4;
    const k1 = h1.reduce((a, b) => a + b, 0), s0 = P.eveningShare;
    const peak = arr => arr.slice(17, 21).reduce((a, b) => a + b, 0);
    const neutral = $('#tou').checked && cfg.type !== 'tou';
    const B = (k, hourly) => neutral ? E.touNeutral(cfg, k, peak(hourly), s0, ratio, month) : E.billTotal(cfg, { kwh: k, hourly }, { month });
    const b0 = neutral ? E.billTotal(cfg, k0, { month }) : B(k0, h0), bCut = B(k1, h1), b1 = B(k1, h2);
    return { cfg, month, k0, k1, cutK, b0, bCut, b1, neutral, shift, app };
  }
  function renderBill() {
    if (!S.R) return;
    const st = billState(), cfg = st.cfg;
    $('#monthBox').hidden = !(cfg.seasonal && cfg.seasonal.length);
    $('#touChk').hidden = cfg.type === 'tou';
    $('#touBox').hidden = !st.neutral;
    $('#cutV').textContent = `${$('#cut').value}% (−${num(st.cutK, 1)} kWh)`;
    $('#shiftV').textContent = `${$('#shift').value}%`;
    const save = st.b0 - st.b1, fromShift = st.bCut - st.b1;
    $('#readout').innerHTML = [
      kpi(`${num(st.k1)} kWh`, 'Monthly use', st.k0 - st.k1 >= 0.5 ? `down from ${num(st.k0)}` : 'at the measured rate', '', st.k0 - st.k1 >= 0.5 ? BADGE.sim : BADGE.meas),
      kpi(money(cfg, st.b0), 'Bill now', 'simulated on this tariff', '', BADGE.sim),
      kpi(money(cfg, st.b1), 'After the changes', '', ''),
      kpi(money(cfg, save), 'Saved a month', `${money(cfg, fromShift)} of it from moving evening use`, 'lead', BADGE.sim)
    ].join('');
    let msg;
    if (cfg.type === 'tou') msg = 'Time-of-use tariff: the bill depends on when energy is used, so moving evening use to the cheapest window changes it.';
    else {
      const nb = E.nextBoundary(cfg, st.k1, st.month), bands = E.boundaries(cfg, st.month);
      if (!bands.length) msg = st.neutral ? 'Flat price; the time-of-use option is hypothetical and priced so today’s bill stays the same, so only moving use changes it.' : 'One flat price: every kWh costs the same, so only using less saves money.';
      else if (nb) {
        const crossed = bands.some(b => st.k0 > b && st.k1 <= b);
        msg = (crossed ? `The changes bring the house back under the ${num(nb.edge)} kWh line, ${num(nb.kwhLeft)} kWh below it.` : `${num(nb.kwhLeft)} kWh below the ${num(nb.edge)} kWh line.`) +
          ` Crossing it adds ${money(cfg, nb.jump)} immediately${nb.jump > nb.nextKWhCost * 2 ? ' (a base-charge or lifeline cliff)' : ''}; the next whole kWh costs ${money(cfg, nb.nextKWhCost)}.`;
      } else msg = `Above the top line (${num(bands[bands.length - 1])} kWh): every extra kWh is charged at the highest rate.`;
      if (!st.neutral && st.shift > 0) msg += ' Moving use to night saves nothing here, because the price depends only on the monthly total.';
    }
    $('#cliff').textContent = msg;
    const eff = E.effectiveStatus(cfg, S.R.patterns.start);
    $('#tariffNote').innerHTML = `${esc(cfg.notes || '')} <br>Source: ${cfg.sourceUrl ? `<a href="${esc(cfg.sourceUrl)}" rel="noopener">${esc(cfg.source)}</a>` : esc(cfg.source || 'not given')}. ${esc(cfg.dateBasis || '')} ${eff === 'in-force' ? 'In force during the data period.' : eff === 'unverified' ? 'No verified effective date: applied hypothetically to 2016 data.' : 'Not in force during the data period: applied hypothetically.'}${st.neutral ? ` Bill-neutral time of use: peak (17:00–21:00) costs ${ratio}× the rest, scaled so today’s bill is unchanged.` : ''}`;
    chart($('#tierFig'), el => drawTier(el, st));
  }
  function drawTier(el, st) {
    const W = el.clientWidth, H = el.clientHeight; if (!W || !S.R) return;
    const cfg = st.cfg, m = { l: 10, r: 14 };
    let s = '';
    if (cfg.type === 'tou') {
      const rates = []; for (let h = 0; h < 24; h++) rates.push(E.touRate(cfg.tou, h));
      const mx = Math.max(...rates), bw = (W - m.l - m.r) / 24, by = H - 30;
      rates.forEach((r, h) => { const hh = r / mx * (by - 24); s += `<rect x="${(m.l + h * bw + 1).toFixed(1)}" y="${(by - hh).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${hh.toFixed(1)}" fill="var(--acc)" fill-opacity="${(0.25 + 0.7 * r / mx).toFixed(2)}"><title>${String(h).padStart(2, '0')}:00 ${money(cfg, r)}/kWh</title></rect>`; if (h % 3 === 0) s += `<text x="${m.l + h * bw + 2}" y="${H - 12}">${String(h).padStart(2, '0')}</text>`; });
      s += `<text x="${m.l}" y="14" class="dark">Price per kWh by hour</text>`;
      svg(el, W, H, s, 'Time-of-use price by hour'); return;
    }
    const tiers = E.tiersFor(cfg, st.month), bands = E.boundaries(cfg, st.month).filter(b => !cfg.lifeline || b !== cfg.lifeline.upTo || tiers.some(t => t.upTo === b));
    const last = bands.length ? bands[bands.length - 1] : 0;
    const ax = axis(Math.max(st.k0 * 1.3, last + 120), W < 520 ? 4 : 8);
    const x = k => m.l + k / ax.max * (W - m.l - m.r), by = H - 50, bh = 32, edges = [0, ...bands, ax.max];
    for (let i = 0; i < edges.length - 1; i++) {
      const x0 = x(edges[i]), x1 = x(edges[i + 1]), op = 0.12 + 0.6 * i / Math.max(1, edges.length - 2);
      s += `<rect x="${x0.toFixed(1)}" y="${by - bh}" width="${Math.max(0, x1 - x0 - 1).toFixed(1)}" height="${bh}" fill="var(--acc)" fill-opacity="${op.toFixed(2)}"/>`;
      const lab = `${cfg.symbol || ''}${tiers[Math.min(i, tiers.length - 1)].rate}`;
      if (x1 - x0 > lab.length * 7.5 + 8) s += `<text class="dark" x="${(x0 + 6).toFixed(1)}" y="${by - bh / 2 + 5}">${esc(lab)}</text>`;
    }
    ax.t.forEach(v => { const X = x(v); s += `<line x1="${X}" x2="${X}" y1="${by}" y2="${by + 6}" stroke="var(--muted)"/><text x="${X}" y="${by + 19}" text-anchor="${v === 0 ? 'start' : v === ax.max ? 'end' : 'middle'}">${num(v)}</text>`; });
    s += `<text x="${W - m.r}" y="${by + 36}" text-anchor="end">kWh per month</text>`;
    bands.forEach(b => { s += `<line x1="${x(b)}" x2="${x(b)}" y1="${by - bh - 4}" y2="${by}" stroke="var(--ink)" stroke-width="1.5"/>`; });
    if (cfg.lifeline) s += `<line x1="${x(cfg.lifeline.upTo)}" x2="${x(cfg.lifeline.upTo)}" y1="${by - bh - 4}" y2="${by}" stroke="var(--ink)" stroke-dasharray="3 2"/>`;
    const ptr = (k, label, row, solid) => {
      const X = x(k), ty = 14 + row * 17, anchor = X > W - 120 ? 'end' : X < 120 ? 'start' : 'middle';
      return `<line x1="${X}" x2="${X}" y1="${ty + 5}" y2="${by + 2}" stroke="${solid ? 'var(--acc)' : 'var(--ink)'}" stroke-width="2"${solid ? '' : ' stroke-dasharray="4 3"'}/><path d="M${X - 6} ${by + 8}L${X + 6} ${by + 8}L${X} ${by + 1}Z" fill="${solid ? 'var(--acc)' : 'var(--ink)'}"/><text class="dark" x="${X}" y="${ty}" text-anchor="${anchor}">${label}</text>`;
    };
    s += ptr(st.k0, `Now ${num(st.k0)} kWh`, 0, true);
    if (Math.abs(st.k1 - st.k0) >= 1) s += ptr(st.k1, `After ${num(st.k1)} kWh`, 1, false);
    svg(el, W, H, s, 'Monthly use on the tariff scale');
  }

  /* ================= appliance inventory ================= */
  const PRESETS = [
    ['Refrigerator', 150, 35, 24, 7, 0], ['Freezer', 120, 40, 24, 7, 0], ['Washing machine', 500, 100, 1, 4, 1], ['Tumble dryer', 2500, 100, 1, 3, 1],
    ['Dishwasher', 1200, 100, 1, 5, 1], ['Electric oven', 2000, 60, 0.75, 5, 2], ['Kettle', 2000, 100, 0.2, 7, 0], ['Microwave', 1000, 100, 0.2, 7, 2],
    ['Television', 100, 100, 4, 7, 1], ['Desktop computer', 150, 100, 4, 5, 3], ['Laptop', 50, 100, 5, 5, 1], ['Wi-Fi router', 8, 100, 24, 7, 0],
    ['LED lighting (whole home)', 60, 100, 5, 7, 0], ['Electric water heater', 2000, 100, 1.5, 7, 0], ['Space heater', 1500, 100, 3, 7, 0]
  ];
  let inv = store.get('inventory', []);
  const saveInv = () => store.set('inventory', inv);
  function renderInv() {
    if (!S.R) return;
    const cfg = tariffById($('#invTariff').value), P = S.R.patterns, measured = (P.kwhPerDay + P.lightsKWhPerDay) * 30;
    const month = +$('#billMonth').value || 5;
    const plan = E.inventoryPlan(inv, measured, cfg, month);
    const n = (it, k, step = 'any', min = 0, w = '') => `<input type="number" data-k="${k}" value="${it[k] == null ? '' : esc(it[k])}" step="${step}" min="${min}" aria-label="${k}" ${w}>`;
    const c = it => it.change || {};
    $('#invTable').innerHTML = inv.length ? `<thead><tr><th>Appliance</th><th>Qty</th><th>Rated W</th><th>Duty %</th><th>h/day</th><th>days/wk</th><th>Standby W</th><th>kWh/mo</th><th>What-if: new W</th><th>Cut hours %</th><th>No standby</th><th>kWh/mo after</th><th>Saved</th><th></th></tr></thead><tbody>` +
      inv.map((it, i) => { const r = plan.rows[i]; return `<tr data-i="${i}"><td><input type="text" data-k="name" value="${esc(it.name)}" aria-label="Name"></td><td>${n(it, 'qty', 1, 0)}</td><td>${n(it, 'watts')}</td><td>${n(it, 'dutyPct', 'any', 0)}</td><td>${n(it, 'hoursPerDay')}</td><td>${n(it, 'daysPerWeek', 'any', 0)}</td><td>${n(it, 'standbyW')}</td><td>${num(r.before, 1)}</td>` +
        `<td><input type="number" data-c="newWatts" value="${c(it).newWatts == null ? '' : esc(c(it).newWatts)}" placeholder="same" aria-label="New watts"></td><td><input type="number" data-c="hoursCutPct" value="${c(it).hoursCutPct || ''}" min="0" max="100" placeholder="0" aria-label="Cut hours percent"></td><td style="text-align:center"><input type="checkbox" data-c="removeStandby" ${c(it).removeStandby ? 'checked' : ''} aria-label="Remove standby"></td><td>${num(r.after, 1)}</td><td>${num(r.saved, 1)}</td><td><button class="ghost sm" data-del="${i}" aria-label="Remove ${esc(it.name)}">✕</button></td></tr>`; }).join('') + '</tbody>'
      : '<tbody><tr><td class="empty-state">No appliances yet. Pick a preset and press Add, then edit the values to match your home.</td></tr></tbody>';
    $('#invKpis').innerHTML = [
      kpi(`${num(plan.estimatedKWh)} kWh`, 'Inventory estimate', 'per month, from your entries', '', BADGE.sim),
      kpi(`${num(measured)} kWh`, 'Measured in the file', 'appliances + lights, per 30 days', '', BADGE.meas),
      kpi(pct(plan.explainedShare), 'Explained by inventory', 'estimate ÷ measured', plan.explainedShare > 1.2 ? 'warn' : ''),
      kpi(`${num(plan.savedKWh, 1)} kWh`, 'What-if saving', 'per month', 'lead', BADGE.sim),
      kpi(money(cfg, plan.billSaved), 'Bill saving', `${money(cfg, plan.billBefore)} → ${money(cfg, plan.billAfter)}`, '', BADGE.sim)
    ].join('');
    $('#invNote').textContent = `Monthly kWh = quantity × (watts × duty% × hours in use + standby watts × other hours) × 30 days ÷ 1000. Savings are priced as the drop in the measured month’s bill on the selected tariff, so tier lines are respected. ${plan.explainedShare > 1.2 ? 'The inventory adds up to more than the meter measured: some hours or ratings are probably too high (rated power is a maximum; most appliances draw less on average).' : ''} These are estimates from your entries, not measurements, and this house’s actual appliances are unknown.`;
  }

  /* ================= tariff editor ================= */
  let editId = null;
  const PRICE_KEYS = ['type', 'tiers', 'seasonal', 'lifeline', 'tou', 'perKWhAdder', 'vatPct', 'fundPct', 'fundRoundDown', 'totalRoundDown'];
  function renderTariffs() {
    const ds = S.R ? S.R.patterns.start : null;
    $('#tfTable').innerHTML = '<thead><tr><th>Tariff</th><th>Type</th><th>Effective</th><th>Data period</th><th>Source</th><th></th></tr></thead><tbody>' + S.tariffs.map(t => {
      const eff = ds ? E.effectiveStatus(t, ds) : '–';
      const effTxt = t.effectiveFrom ? `${t.effectiveFrom} → ${t.effectiveTo || 'open'}` : 'not verified';
      return `<tr><td>${esc(t.name)}</td><td>${esc(t.type)}</td><td>${esc(effTxt)}</td><td>${eff === 'in-force' ? 'in force' : eff === 'not-in-force' ? 'not in force' : eff}</td><td>${t.sourceUrl ? `<a href="${esc(t.sourceUrl)}" rel="noopener">${esc(t.source)}</a>` : esc(t.source || '–')}</td><td><button class="ghost sm np" data-edit="${esc(t.id)}">Edit</button></td></tr>`;
    }).join('') + '</tbody>';
  }
  function openEditor(id) {
    const t = S.tariffs.find(x => x.id === id); if (!t) return;
    editId = id; $('#tfEditor').hidden = false; $('#tfErr').hidden = true;
    $('#tfName').value = t.name || ''; $('#tfSym').value = t.symbol || ''; $('#tfDec').value = t.decimals || 0;
    $('#tfFrom').value = t.effectiveFrom || ''; $('#tfTo').value = t.effectiveTo || ''; $('#tfSrc').value = t.source || ''; $('#tfUrl').value = t.sourceUrl || '';
    $('#tfBasis').value = t.dateBasis || '';
    const pr = {}; PRICE_KEYS.forEach(k => { if (t[k] !== undefined) pr[k] = t[k]; });
    $('#tfJson').value = JSON.stringify(pr, null, 2);
    $('#tfName').focus();
  }
  function saveEditor() {
    let pr;
    try { pr = JSON.parse($('#tfJson').value); } catch (e) { return showErr(['Pricing structure is not valid JSON: ' + e.message]); }
    const old = S.tariffs.find(x => x.id === editId) || {};
    const cfg = Object.assign({}, old, pr, {
      id: editId, name: $('#tfName').value.trim(), symbol: $('#tfSym').value, decimals: Math.max(0, Math.min(4, +$('#tfDec').value || 0)),
      effectiveFrom: $('#tfFrom').value, effectiveTo: $('#tfTo').value, source: $('#tfSrc').value.trim(), sourceUrl: $('#tfUrl').value.trim(), dateBasis: $('#tfBasis').value.trim()
    });
    const err = E.validateTariff(cfg);
    if (err.length) return showErr(err);
    const i = S.tariffs.findIndex(x => x.id === editId);
    if (i >= 0) S.tariffs[i] = cfg; else S.tariffs.push(cfg);
    saveTariffs(); $('#tfEditor').hidden = true; editId = null; refreshTariffs();
  }
  function showErr(list) { const e = $('#tfErr'); e.innerHTML = list.map(esc).join('<br>'); e.hidden = false; }
  function refreshTariffs() {
    ['#bgTariff', '#country', '#invTariff'].forEach(s => fillTariffSelect($(s)));
    renderTariffs(); renderAll();
  }
  function download(name, text) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  /* ================= wiring ================= */
  function renderAll() { if (!S.R) { renderTariffs(); return; } renderBudget(); renderBill(); renderInv(); renderTariffs(); }
  function init() {
    ['#bgTariff', '#country', '#invTariff'].forEach(s => fillTariffSelect($(s)));
    if (BG.tariff) $('#bgTariff').value = BG.tariff;
    if (BG.lights === false) $('#bgLights').checked = false;
    $('#billMonth').innerHTML = MN.map((m, i) => `<option value="${i + 1}">${m}</option>`).join('');
    $('#invPreset').innerHTML = PRESETS.map((p, i) => `<option value="${i}">${p[0]} (${p[1]} W)</option>`).join('');
    $('#bgTarget').addEventListener('input', e => setTarget(e.target.value, 'r'));
    $('#bgTargetN').addEventListener('change', e => setTarget(e.target.value, 'n'));
    $('#bgTariff').addEventListener('change', () => { BG.tariff = $('#bgTariff').value; store.set('budget', BG); renderBudget(); });
    $('#bgLights').addEventListener('change', () => { BG.lights = $('#bgLights').checked; store.set('budget', BG); renderBudget(); });
    $('#bgGoto').addEventListener('click', () => EW.showTab('predictions'));
    EW.replay.listeners.push(() => renderBudget());
    ['#country', '#billMonth', '#incl', '#cut', '#shift', '#tou'].forEach(s => $(s).addEventListener('input', () => { if (S.R) { renderBill(); if (s === '#billMonth') renderInv(); } }));
    $('#touBox').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; ratio = +b.dataset.r; [...$('#touBox').children].forEach(x => x.setAttribute('aria-pressed', x === b)); renderBill(); });
    $('#reset').addEventListener('click', () => { $('#cut').value = 0; $('#shift').value = 0; $('#tou').checked = false; $('#incl').checked = true; renderBill(); });
    $('#invTariff').addEventListener('change', renderInv);
    $('#invAdd').addEventListener('click', () => {
      const p = PRESETS[+$('#invPreset').value];
      inv.push({ id: 'a' + Date.now().toString(36), name: p[0], qty: 1, watts: p[1], dutyPct: p[2], hoursPerDay: p[3], daysPerWeek: p[4], standbyW: p[5], change: {} });
      saveInv(); renderInv();
    });
    $('#invClear').addEventListener('click', () => { if (inv.length && confirm('Remove all appliances from the inventory?')) { inv = []; saveInv(); renderInv(); } });
    $('#invTable').addEventListener('change', e => {
      const tr = e.target.closest('tr[data-i]'); if (!tr) return;
      const it = inv[+tr.dataset.i], el = e.target;
      if (el.dataset.k) it[el.dataset.k] = el.dataset.k === 'name' ? el.value : (el.value === '' ? null : +el.value);
      if (el.dataset.c) { it.change = it.change || {}; it.change[el.dataset.c] = el.type === 'checkbox' ? el.checked : (el.value === '' ? null : +el.value); }
      saveInv(); renderInv();
    });
    $('#invTable').addEventListener('click', e => { const b = e.target.closest('[data-del]'); if (!b) return; inv.splice(+b.dataset.del, 1); saveInv(); renderInv(); });
    $('#tfTable').addEventListener('click', e => { const b = e.target.closest('[data-edit]'); if (b) openEditor(b.dataset.edit); });
    $('#tfNew').addEventListener('click', () => {
      const src = tariffById($('#country').value), copy = JSON.parse(JSON.stringify(src));
      copy.id = 'custom-' + Date.now().toString(36); copy.name = src.name + ' (copy)';
      S.tariffs.push(copy); saveTariffs(); refreshTariffs(); openEditor(copy.id);
    });
    $('#tfSave').addEventListener('click', saveEditor);
    $('#tfCancel').addEventListener('click', () => { $('#tfEditor').hidden = true; editId = null; });
    $('#tfDelete').addEventListener('click', () => {
      if (S.tariffs.length <= 1) return showErr(['At least one tariff must remain.']);
      if (!confirm('Delete this tariff?')) return;
      S.tariffs = S.tariffs.filter(t => t.id !== editId); saveTariffs(); $('#tfEditor').hidden = true; editId = null; refreshTariffs();
    });
    $('#tfExport').addEventListener('click', () => download('energy-watchdog-tariffs.json', JSON.stringify(S.tariffs, null, 2)));
    $('#tfImport').addEventListener('change', async e => {
      const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      try {
        let data = JSON.parse(await f.text()); if (!Array.isArray(data)) data = [data];
        const bad = []; data.forEach((t, i) => { const er = E.validateTariff(t); if (er.length) bad.push(`Item ${i + 1}: ${er.join(' ')}`); });
        if (bad.length) { $('#tfEditor').hidden = false; return showErr(bad); }
        data.forEach(t => { const i = S.tariffs.findIndex(x => x.id === t.id); if (i >= 0) S.tariffs[i] = t; else S.tariffs.push(t); });
        saveTariffs(); refreshTariffs();
      } catch (err) { $('#tfEditor').hidden = false; showErr(['Could not import: ' + err.message]); }
    });
    $('#tfReset').addEventListener('click', () => { if (confirm('Replace all tariffs with the defaults? Your edits will be lost.')) { S.tariffs = JSON.parse(JSON.stringify(E.DEFAULT_TARIFFS)); saveTariffs(); refreshTariffs(); } });
    renderTariffs();
  }
  function render() {
    const P = S.R.patterns, def = Math.round((P.kwhPerDay + P.lightsKWhPerDay) * 30 * 0.95 / 5) * 5;
    $('#bgTarget').max = Math.max(800, Math.ceil(def * 2 / 50) * 50);
    $('#billMonth').value = new Date(S.R.setup.testStart).getUTCMonth() + 1;
    setTarget(BG.target || def);
    renderBill(); renderInv(); renderTariffs();
  }
  S.renderers.push({ init, render });
})();
