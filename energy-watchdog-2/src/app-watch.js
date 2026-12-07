/* Energy Watchdog 2.0 UI, part 3: Watchdog tab (hour-dependent thresholds, event cards, feedback). */
(function () {
  'use strict';
  const { E, S, $, esc, ok, num, pct, hhmm, when, H2, axis, chart, svg, kpi, BADGE, store } = EW;
  const LABELS = [['expected', 'Expected activity'], ['unexpected', 'Unexpected'], ['unsure', 'Not sure']];
  let filter = 'all', sortBy = 'dev', shown = 12;
  let fb = store.get('feedback', {});
  const thr = () => S.R.anomalies.thr;

  function render() {
    const A = S.R.anomalies, P = S.R.patterns, St = S.R.setup;
    $('#anHead').textContent = `${pct(A.rate95, 1)} of test readings were unusual for their hour (nominal 5%), forming ${num(A.events.length)} events`;
    $('#anNote').textContent = `“Expected” is the forest without recent use: typical consumption for this time and the conditions measured 10 minutes earlier. Each hour gets its own line: the conservative 95th percentile of how far readings rose above expected during the calibration weeks (${num(St.calN)} readings, pooled with the neighbouring hours: ${Math.min(...thr().n) === Math.max(...thr().n) ? num(thr().n[0]) : `${num(Math.min(...thr().n))}–${num(Math.max(...thr().n))}`} residuals per hour). A single line for all hours would over-flag evenings and miss night-time oddities. The test month was not used to set any line.`;
    $('#anKpis').innerHTML = [
      kpi(pct(A.rate95, 1), 'Flagged, hour-dependent 95% rule', 'nominal 5% if the test month behaves like calibration', Math.abs(A.rate95 - 0.05) < 0.015 ? 'good' : 'warn', BADGE.meas),
      kpi(pct(A.rate99, 1), 'Flagged, 99% rule', 'nominal 1%', '', BADGE.meas),
      kpi(pct(A.rateGlobal95, 1), 'One line for all hours', 'same 95% rule without the hour', '', BADGE.meas),
      kpi(num(A.top5Flags), 'Top-5% rule flags', `readings above ${num(A.top5Cut)} Wh; ${num(A.overlap95)} also flagged by the hour rule`, '', BADGE.meas),
      kpi(`${num(A.excessKWhPer30, 1)} kWh`, 'Above expected, per 30 days', 'sum over flagged readings; not proven waste', '', BADGE.meas)
    ].join('');
    $('#tieNote').textContent = `The top-5% rule flags any reading above ${num(A.top5Cut)} Wh, the 95th percentile of the training months, whatever the hour. Readings come in 10 Wh steps, so ties make its rate differ from exactly 5%.`;
    $('#anLegend').innerHTML = `<span class="tog"><i style="background:var(--acc)"></i>Hour-dependent</span><span class="tog"><i style="background:var(--blue)"></i>One line</span><span class="tog"><i style="background:var(--muted)"></i>Top-5%</span>`;
    chart($('#anFig'), drawRates); chart($('#thrFig'), drawThr);
    renderEvents();
  }

  function drawRates(el) {
    const W = el.clientWidth, H = el.clientHeight; if (!W || !S.R) return;
    const B = S.R.anomalies.byHour, m = { l: 40, r: 6, t: 10, b: 22 };
    const rate = (a, h) => B.n[h] ? a[h] / B.n[h] : 0;
    let mx = 0.1; for (let h = 0; h < 24; h++) mx = Math.max(mx, rate(B.hour95, h), rate(B.global95, h), rate(B.top5, h));
    const ax = axis(mx * 100, 4), bw = (W - m.l - m.r) / 24, y = v => H - m.b - v * 100 / ax.max * (H - m.t - m.b);
    let s = '';
    ax.t.forEach(v => { s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v / 100)}" y2="${y(v / 100)}" stroke="var(--line)"/><text x="${m.l - 5}" y="${y(v / 100) + 4}" text-anchor="end">${v}%</text>`; });
    for (let h = 0; h < 24; h++) {
      const x0 = m.l + h * bw, w = Math.max(1, bw * 0.27);
      [[B.top5, 'var(--muted)', 0.06], [B.global95, 'var(--blue)', 0.36], [B.hour95, 'var(--acc)', 0.66]].forEach(([a, c, off]) => {
        const v = rate(a, h);
        s += `<rect x="${(x0 + bw * off - w / 2 + w / 2).toFixed(1)}" y="${y(v).toFixed(1)}" width="${w.toFixed(1)}" height="${(y(0) - y(v)).toFixed(1)}" fill="${c}"><title>${H2(h)}: ${pct(v, 1)}</title></rect>`;
      });
      if (h % (W < 520 ? 6 : 3) === 0) s += `<text x="${x0 + 2}" y="${H - 5}">${String(h).padStart(2, '0')}</text>`;
    }
    s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(0.05)}" y2="${y(0.05)}" stroke="var(--ink)" stroke-dasharray="5 3"/><text class="dark" x="${W - m.r}" y="${y(0.05) - 4}" text-anchor="end">nominal 5%</text>`;
    svg(el, W, H, s, 'Share of test readings flagged in each hour, for three rules');
  }
  function drawThr(el) {
    const W = el.clientWidth, H = el.clientHeight; if (!W || !S.R) return;
    const T = thr(), t95 = T['0.05'], t99 = T['0.01'], g = T.global['0.05'], m = { l: 44, r: 8, t: 10, b: 22 };
    const ax = axis(Math.max(...t99.filter(ok), ...t95.filter(ok), g || 0)), bw = (W - m.l - m.r) / 24;
    const y = v => H - m.b - Math.max(0, v) / ax.max * (H - m.t - m.b), xc = h => m.l + (h + 0.5) * bw;
    let s = '';
    ax.t.forEach(v => { s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${m.l - 5}" y="${y(v) + 4}" text-anchor="end">${num(v)}</text>`; });
    for (let h = 0; h < 24; h++) {
      s += `<rect x="${(m.l + h * bw + bw * 0.15).toFixed(1)}" y="${y(t95[h]).toFixed(1)}" width="${(bw * 0.7).toFixed(1)}" height="${(y(0) - y(t95[h])).toFixed(1)}" fill="var(--acc)" fill-opacity=".85"><title>${H2(h)}: 95% line +${num(t95[h])} Wh, 99% line +${num(t99[h])} Wh</title></rect>`;
      if (h % (W < 520 ? 6 : 3) === 0) s += `<text x="${m.l + h * bw + 2}" y="${H - 5}">${String(h).padStart(2, '0')}</text>`;
    }
    s += `<path d="M${t99.map((v, h) => `${xc(h).toFixed(1)} ${y(v).toFixed(1)}`).join('L')}" fill="none" stroke="var(--ink)" stroke-width="1.4"/>`;
    if (ok(g)) s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(g)}" y2="${y(g)}" stroke="var(--blue)" stroke-width="1.5" stroke-dasharray="5 3"/><text x="${m.l + 4}" y="${y(g) - 4}" class="dark">one line for all hours, +${num(g)} Wh</text>`;
    s += `<text x="${W - m.r}" y="${m.t + 10}" text-anchor="end">bars: 95% line · black: 99% line</text>`;
    svg(el, W, H, s, 'Anomaly threshold above expected consumption, by hour');
  }

  /* ---------- event cards ---------- */
  function renderEvents() {
    const all = S.R.anomalies.events;
    let list = all.slice();
    if (filter === 'open') list = list.filter(e => !(fb[e.id] && fb[e.id].label));
    if (filter === 'done') list = list.filter(e => fb[e.id] && fb[e.id].label);
    list.sort(sortBy === 'dev' ? (a, b) => b.deviation - a.deviation : (a, b) => a.start - b.start);
    const counts = { expected: 0, unexpected: 0, unsure: 0 };
    all.forEach(e => { const l = fb[e.id] && fb[e.id].label; if (l) counts[l]++; });
    const lab = counts.expected + counts.unexpected + counts.unsure;
    $('#evNote').innerHTML = `${num(all.length)} events in the test month (consecutive flagged readings up to 20 minutes apart). You have labelled ${num(lab)}: ${num(counts.expected)} expected, ${num(counts.unexpected)} unexpected, ${num(counts.unsure)} not sure. ${BADGE.user} Labels are your opinion, stored only in this browser; they are not used to retrain or validate the models.`;
    $('#events').innerHTML = list.slice(0, shown).map(card).join('') || '<p class="empty-state">No events match this filter.</p>';
    $('#evMore').hidden = list.length <= shown;
    $('#evMore').textContent = `Show more (${num(list.length - shown)} left)`;
  }
  function card(e) {
    const f = fb[e.id] || {}, hints = E.investigationHints(e);
    const dur = e.durationMin >= 60 ? `${num(e.durationMin / 60, 1)} h` : `${num(e.durationMin)} min`;
    return `<article class="ev ${f.label ? 'l-' + f.label : ''}" data-id="${e.id}">
      <div class="head" style="margin:0"><h3>${when(e.start)}${e.n > 1 ? '–' + hhmm(e.end) : ''}</h3><span class="note">${dur} · ${e.n} reading${e.n > 1 ? 's' : ''}</span></div>
      <div class="nums">
        <div><b>${num(e.actual / 1000, 2)}</b><span>kWh actual</span></div>
        <div><b>${num(e.expected / 1000, 2)}</b><span>kWh expected</span></div>
        <div><b>+${num(e.deviation / 1000, 2)}</b><span>kWh (${ok(e.devPct) ? '+' + pct(e.devPct) : '–'})</span></div>
      </div>
      <p class="note" style="margin:0">Largest single excess +${num(e.peak)} Wh against an hour line of +${num(e.thr)} Wh. Lights on in ${num(e.lightsOn)} of ${num(e.n)} readings.</p>
      <div><p class="note" style="margin:0 0 3px"><strong>Possible things to check</strong> (not a diagnosis)</p><ul>${hints.map(h => `<li>${esc(h)}</li>`).join('')}</ul></div>
      <div class="fb np" role="group" aria-label="Your label for this event">${LABELS.map(([k, l]) => `<button data-l="${k}" aria-pressed="${f.label === k}">${l}</button>`).join('')}<button data-act="replay" class="ghost">Replay</button></div>
      <label class="sr" for="n-${e.id}">Note</label><textarea class="np" id="n-${e.id}" placeholder="Note (optional): what was happening?">${esc(f.note || '')}</textarea>
    </article>`;
  }
  function saveFb(id, patch) {
    fb[id] = Object.assign({}, fb[id], patch, { at: Date.now() });
    if (!fb[id].label && !fb[id].note) delete fb[id];
    store.set('feedback', fb);
  }

  function init() {
    $('#evFilter').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; filter = b.dataset.f; shown = 12; [...$('#evFilter').children].forEach(x => x.setAttribute('aria-pressed', x === b)); renderEvents(); });
    $('#evSort').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; sortBy = b.dataset.s; [...$('#evSort').children].forEach(x => x.setAttribute('aria-pressed', x === b)); renderEvents(); });
    $('#evMore').addEventListener('click', () => { shown += 12; renderEvents(); });
    $('#events').addEventListener('click', e => {
      const b = e.target.closest('button'), c = e.target.closest('.ev'); if (!b || !c) return;
      const id = c.dataset.id, ev = S.R.anomalies.events.find(x => x.id === id);
      if (b.dataset.act === 'replay') { EW.showTab('predictions'); EW.setCursor(EW.idxAt(ev.end) + 6); return; }
      const cur = fb[id] && fb[id].label;
      saveFb(id, { label: cur === b.dataset.l ? null : b.dataset.l });
      renderEvents();
    });
    $('#events').addEventListener('change', e => { const c = e.target.closest('.ev'); if (c && e.target.tagName === 'TEXTAREA') saveFb(c.dataset.id, { note: e.target.value.trim() }); });
  }
  S.renderers.push({ init, render });
})();
