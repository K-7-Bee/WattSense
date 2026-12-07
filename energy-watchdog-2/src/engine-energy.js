/* Energy Watchdog 2.0 engine, part 3: tariffs, alerts, budget, appliances.
   Pure functions. Everything here is arithmetic on assumptions (SIMULATED),
   never a measured result. */
(function (root) {
  'use strict';
  var E = root.EnergyEngine;
  var DAY = 86400000, STEP = E.STEP;

  /* ---------- default tariff configurations (user-editable copies are stored by the app) ---------- */
  var DEFAULT_TARIFFS = [
    {
      id: 'kr-kepco-res', name: 'South Korea, KEPCO residential (low voltage)', currency: 'KRW', symbol: '₩', decimals: 0,
      type: 'tiered', effectiveFrom: '', effectiveTo: '',
      dateBasis: 'Rates as reported 13 Jul 2026; official effective date not verified against KEPCO.',
      source: 'Asia Economy via Daum, 13 Jul 2026', sourceUrl: 'https://v.daum.net/v/20260713160513612',
      tiers: [{ upTo: 200, rate: 120.0, fixed: 910 }, { upTo: 400, rate: 214.6, fixed: 1600 }, { upTo: null, rate: 307.3, fixed: 7300 }],
      seasonal: [{ months: [7, 8], label: 'July and August', tiers: [{ upTo: 300, rate: 120.0, fixed: 910 }, { upTo: 450, rate: 214.6, fixed: 1600 }, { upTo: null, rate: 307.3, fixed: 7300 }] }],
      lifeline: null, perKWhAdder: 14, vatPct: 10, fundPct: 2.7, fundRoundDown: 10, totalRoundDown: 10,
      notes: 'Adder = 9 KRW/kWh climate + 5 KRW/kWh fuel adjustment. Base charge set by the tier the monthly total falls in. Check: 450 kWh in summer = 85,740 KRW. Other-month energy rates assumed equal to summer.'
    },
    {
      id: 'bd-res', name: 'Bangladesh, residential slabs', currency: 'BDT', symbol: '৳', decimals: 2,
      type: 'tiered', effectiveFrom: '', effectiveTo: '',
      dateBasis: 'Rates as reported June 2026 after the BERC rollback; BERC order not checked.',
      source: 'bdnews24, June 2026', sourceUrl: 'https://bdnews24.com/bangladesh/e7c4b4a4b192',
      tiers: [{ upTo: 75, rate: 5.26, fixed: 0 }, { upTo: 200, rate: 8.50, fixed: 0 }, { upTo: 300, rate: 9.10, fixed: 0 }, { upTo: 400, rate: 9.62, fixed: 0 }, { upTo: 600, rate: 15.01, fixed: 0 }, { upTo: null, rate: 17.35, fixed: 0 }],
      seasonal: [], lifeline: { upTo: 50, rate: 4.63 }, perKWhAdder: 0, vatPct: 0, fundPct: 0, fundRoundDown: 0, totalRoundDown: 0,
      notes: 'Energy charge only, slab by slab (assumed). Lifeline rate applies to the whole bill only at 50 kWh or less. Demand charge, meter rent and VAT not included.'
    },
    {
      id: 'be-flat-2016', name: 'Belgium, flat household price (approx. 2016)', currency: 'EUR', symbol: '€', decimals: 2,
      type: 'tiered', effectiveFrom: '2016-01-01', effectiveTo: '2016-12-31',
      dateBasis: 'Approximate: interpolated between Eurostat 2015 (0.235) and early 2017 (0.280).',
      source: 'Eurostat household electricity prices', sourceUrl: 'https://ec.europa.eu/newsroom/representations/redirection/item/608242/en/232',
      tiers: [{ upTo: null, rate: 0.25, fixed: 0 }], seasonal: [], lifeline: null,
      perKWhAdder: 0, vatPct: 0, fundPct: 0, fundRoundDown: 0, totalRoundDown: 0,
      notes: 'All taxes included in the per-kWh price. Matches the period of the UCI data.'
    },
    {
      id: 'example-tou', name: 'Example two-period time-of-use (illustrative, not a real tariff)', currency: 'EUR', symbol: '€', decimals: 2,
      type: 'tou', effectiveFrom: '', effectiveTo: '',
      dateBasis: 'Illustrative only. Replace with a real tariff before drawing conclusions.',
      source: 'Example values for demonstration', sourceUrl: '',
      tou: { defaultRate: 0.20, windows: [{ from: 17, to: 21, rate: 0.40, label: 'Peak' }, { from: 23, to: 6, rate: 0.14, label: 'Night' }] },
      tiers: [{ upTo: null, rate: 0.20, fixed: 0 }], seasonal: [], lifeline: null,
      perKWhAdder: 0, vatPct: 0, fundPct: 0, fundRoundDown: 0, totalRoundDown: 0,
      notes: 'Windows are [from, to) in local hours; a window with from > to wraps past midnight.'
    }
  ];

  function roundDown(x, step) { return step > 0 ? Math.floor(x / step + 1e-9) * step : x; }

  function tiersFor(cfg, month) {
    var s = (cfg.seasonal || []).find(function (z) { return month && z.months.indexOf(month) >= 0; });
    return s ? s.tiers : cfg.tiers;
  }

  /* Index of the tier a monthly total falls in. Boundaries belong to the lower tier (k <= upTo). */
  function tierIndex(tiers, kwh) {
    for (var i = 0; i < tiers.length; i++) if (tiers[i].upTo == null || kwh <= tiers[i].upTo) return i;
    return tiers.length - 1;
  }

  /* Rate for a local hour in a TOU config. Windows are [from, to); from > to wraps midnight. */
  function touRate(tou, hour) {
    for (var i = 0; i < tou.windows.length; i++) {
      var w = tou.windows[i];
      var inside = w.from <= w.to ? hour >= w.from && hour < w.to : hour >= w.from || hour < w.to;
      if (inside) return w.rate;
    }
    return tou.defaultRate;
  }

  /* Monthly bill. usage: kWh number, or { kwh, hourly: [24 kWh] } (hourly needed for TOU).
     Returns a breakdown; total is in the tariff currency. */
  function bill(cfg, usage, opt) {
    opt = opt || {};
    var kwh = typeof usage === 'number' ? usage : usage.kwh;
    if (!(kwh >= 0)) kwh = 0;
    var energy = 0, fixed = 0, tiers = tiersFor(cfg, opt.month), lifeline = false;
    if (cfg.type === 'tou') {
      var hourly = usage.hourly;
      if (!hourly) { hourly = []; for (var h0 = 0; h0 < 24; h0++) hourly.push(kwh / 24); }
      var sum = hourly.reduce(function (a, b) { return a + b; }, 0), scale = sum > 0 ? kwh / sum : 0;
      for (var h = 0; h < 24; h++) energy += hourly[h] * scale * touRate(cfg.tou, h);
      fixed = (cfg.tou && cfg.tou.fixed) || 0;
    } else if (cfg.lifeline && kwh <= cfg.lifeline.upTo) {
      energy = kwh * cfg.lifeline.rate; fixed = tiers[0].fixed || 0; lifeline = true;
    } else {
      var prev = 0;
      for (var i = 0; i < tiers.length; i++) {
        var top = tiers[i].upTo == null ? Infinity : tiers[i].upTo;
        if (kwh > prev) energy += (Math.min(kwh, top) - prev) * tiers[i].rate;
        prev = top;
      }
      fixed = tiers[tierIndex(tiers, kwh)].fixed || 0;
    }
    var adder = kwh * (cfg.perKWhAdder || 0);
    var sub = fixed + energy + adder;
    var fund = roundDown(sub * (cfg.fundPct || 0) / 100, cfg.fundRoundDown || 0);
    var vat = sub * (cfg.vatPct || 0) / 100;
    var total = roundDown(sub + vat + fund, cfg.totalRoundDown || 0);
    return { kwh: kwh, fixed: fixed, energy: energy, adder: adder, vat: vat, fund: fund, total: total, lifeline: lifeline, tier: cfg.type === 'tou' ? -1 : tierIndex(tiers, kwh) };
  }
  function billTotal(cfg, usage, opt) { return bill(cfg, usage, opt).total; }

  /* All kWh boundaries at which the price structure changes. */
  function boundaries(cfg, month) {
    if (cfg.type === 'tou') return [];
    var b = tiersFor(cfg, month).filter(function (t) { return t.upTo != null; }).map(function (t) { return t.upTo; });
    if (cfg.lifeline) b.push(cfg.lifeline.upTo);
    return b.sort(function (x, y) { return x - y; });
  }
  /* Next boundary at or above kwh, the kWh left before it, and the bill jump just past it. */
  function nextBoundary(cfg, kwh, month) {
    var b = boundaries(cfg, month), edge = b.find(function (x) { return x >= kwh; });
    if (edge === undefined) return null;
    var atEdge = billTotal(cfg, edge, { month: month }), past = billTotal(cfg, edge + 0.01, { month: month });
    return { edge: edge, kwhLeft: edge - kwh, jump: past - atEdge, nextKWhCost: billTotal(cfg, edge + 1, { month: month }) - atEdge };
  }

  /* Is the tariff in force on a date? 'unverified' when no effective date is recorded. */
  function effectiveStatus(cfg, ms) {
    if (!cfg.effectiveFrom) return 'unverified';
    var from = Date.parse(cfg.effectiveFrom + 'T00:00:00Z'), to = cfg.effectiveTo ? Date.parse(cfg.effectiveTo + 'T23:59:59Z') : Infinity;
    return ms >= from && ms <= to ? 'in-force' : 'not-in-force';
  }

  function validateTariff(cfg) {
    var err = [];
    if (!cfg || typeof cfg !== 'object') return ['Not a tariff object.'];
    if (!cfg.id) err.push('Missing id.');
    if (!cfg.name) err.push('Missing name.');
    if (['tiered', 'tou'].indexOf(cfg.type) < 0) err.push('Type must be "tiered" or "tou".');
    var checkTiers = function (tiers, label) {
      if (!Array.isArray(tiers) || !tiers.length) { err.push(label + ': at least one tier is needed.'); return; }
      var prev = 0;
      tiers.forEach(function (t, i) {
        if (!(t.rate >= 0)) err.push(label + ' tier ' + (i + 1) + ': rate must be 0 or more.');
        if (i < tiers.length - 1) {
          if (!(t.upTo > prev)) err.push(label + ' tier ' + (i + 1) + ': "up to" must rise from tier to tier.');
          prev = t.upTo;
        } else if (t.upTo != null) err.push(label + ': the last tier must be open-ended (no "up to").');
      });
    };
    checkTiers(cfg.tiers, 'Tiers');
    (cfg.seasonal || []).forEach(function (s, i) { checkTiers(s.tiers, 'Season ' + (i + 1)); });
    if (cfg.type === 'tou') {
      if (!cfg.tou || !(cfg.tou.defaultRate >= 0) || !Array.isArray(cfg.tou.windows)) err.push('TOU tariffs need a default rate and a list of windows.');
      else cfg.tou.windows.forEach(function (w, i) {
        if (!(w.from >= 0 && w.from < 24 && w.to >= 0 && w.to <= 24 && w.from !== w.to)) err.push('Window ' + (i + 1) + ': hours must be 0–24 and from ≠ to.');
        if (!(w.rate >= 0)) err.push('Window ' + (i + 1) + ': rate must be 0 or more.');
      });
    }
    var d = /^\d{4}-\d{2}-\d{2}$/;
    if (cfg.effectiveFrom && !d.test(cfg.effectiveFrom)) err.push('Effective from must be YYYY-MM-DD.');
    if (cfg.effectiveTo && !d.test(cfg.effectiveTo)) err.push('Effective to must be YYYY-MM-DD.');
    if (cfg.effectiveFrom && cfg.effectiveTo && cfg.effectiveTo < cfg.effectiveFrom) err.push('Effective to is before effective from.');
    return err;
  }

  /* Bill-neutral hypothetical TOU (kept from v1): peak 17–21 h costs ratio × off-peak,
     scaled so the current bill is unchanged; only shifting changes it. */
  function touNeutral(cfg, k, peakK, baseShare, ratio, month) {
    if (!(k > 0)) return 0;
    return billTotal(cfg, k, { month: month }) * ((k - peakK) + ratio * peakK) / (k * ((1 - baseShare) + ratio * baseShare));
  }

  /* ---------- budget guardian ---------- */
  function monthStartUTC(ms) { var d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); }
  function daysInMonthUTC(ms) { var d = new Date(ms); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); }

  /* t: sorted ms, wh: Wh per reading, cursor: index of the latest reading "seen".
     Projection = month-to-date + recent daily rate × days left. Never uses readings after the cursor. */
  function budgetStatus(t, wh, cursor, targetKWh, opt) {
    opt = opt || {};
    var look = opt.lookbackDays || 7, now = t[cursor], m0 = monthStartUTC(now), dim = daysInMonthUTC(now);
    var mtd = 0, nMonth = 0, recent = 0, nRecent = 0, from = now + STEP - look * DAY;
    for (var i = cursor; i >= 0 && (t[i] >= m0 || t[i] >= from); i--) {
      if (t[i] >= m0) { mtd += wh[i]; nMonth++; }
      if (t[i] >= from) { recent += wh[i]; nRecent++; }
    }
    mtd /= 1000;
    var elapsedDays = (now + STEP - m0) / DAY, daysLeft = Math.max(0, dim - elapsedDays);
    var rate = nRecent ? recent / 1000 / (nRecent / 144) : NaN; // kWh per day over readings present
    var projected = mtd + (isFinite(rate) ? rate * daysLeft : 0);
    var remaining = targetKWh - mtd;
    var dailyLimit = daysLeft > 0 ? Math.max(0, remaining) / daysLeft : 0;
    var status = projected <= targetKWh ? 'on-track' : projected <= targetKWh * 1.1 ? 'at-risk' : 'over';
    if (remaining < 0) status = 'over';
    return {
      monthStart: m0, daysInMonth: dim, elapsedDays: elapsedDays, daysLeft: daysLeft, mtdKWh: mtd,
      coverage: nMonth / (elapsedDays * 144), recentRate: rate, projectedKWh: projected,
      remainingKWh: remaining, dailyLimitKWh: dailyLimit, status: status, targetKWh: targetKWh
    };
  }

  /* Tariff-aware alerts for the budget guardian. All are about projections, not measurements. */
  function tariffAlerts(cfg, st, nowMs) {
    var out = [], month = new Date(nowMs).getUTCMonth() + 1, sym = cfg.symbol || '';
    var fmt = function (v) { return sym + (Math.round(v * Math.pow(10, cfg.decimals || 0)) / Math.pow(10, cfg.decimals || 0)).toLocaleString('en-US'); };
    var eff = effectiveStatus(cfg, nowMs);
    if (eff !== 'in-force') out.push({ level: 'info', kind: 'effective', text: eff === 'unverified' ? 'No verified effective date for this tariff; prices are applied hypothetically.' : 'This tariff was not in force on the replay date; prices are applied hypothetically.' });
    if (cfg.type === 'tou') {
      var r = touRate(cfg.tou, new Date(nowMs).getUTCHours()), lo = Math.min.apply(null, cfg.tou.windows.map(function (w) { return w.rate; }).concat(cfg.tou.defaultRate));
      if (r > lo) out.push({ level: 'warn', kind: 'tou-peak', text: 'Current price ' + fmt(r) + '/kWh is above the cheapest period (' + fmt(lo) + '/kWh). Flexible loads could wait.' });
      return out;
    }
    var nb = nextBoundary(cfg, st.mtdKWh, month);
    if (nb && st.projectedKWh > nb.edge) {
      out.push({ level: 'warn', kind: 'tier', text: 'Projected ' + Math.round(st.projectedKWh) + ' kWh crosses the ' + nb.edge + ' kWh line (' + Math.round(nb.kwhLeft) + ' kWh left)' + (nb.jump >= 1 ? '; the bill jumps by ' + fmt(nb.jump) + ' just past it.' : '.') });
    } else if (nb && nb.kwhLeft < 20) {
      out.push({ level: 'info', kind: 'tier-near', text: 'Within ' + Math.round(nb.kwhLeft) + ' kWh of the ' + nb.edge + ' kWh line.' });
    }
    if (cfg.lifeline && st.mtdKWh <= cfg.lifeline.upTo && st.projectedKWh > cfg.lifeline.upTo) {
      out.push({ level: 'warn', kind: 'lifeline', text: 'Projected use passes ' + cfg.lifeline.upTo + ' kWh, so the whole month leaves the lifeline rate.' });
    }
    return out;
  }

  /* ---------- appliance inventory (user-entered, SIMULATED) ---------- */
  var MONTH_DAYS = 30;
  function applianceKWh(a) {
    var qty = +a.qty || 0, w = +a.watts || 0, duty = a.dutyPct == null ? 100 : +a.dutyPct;
    var hrs = Math.min(24, Math.max(0, +a.hoursPerDay || 0)), dpw = Math.min(7, Math.max(0, a.daysPerWeek == null ? 7 : +a.daysPerWeek));
    var useH = hrs * dpw / 7, standbyH = 24 - useH;
    return qty * (w * duty / 100 * useH + (+a.standbyW || 0) * standbyH) * MONTH_DAYS / 1000;
  }
  /* Applies a what-if change and returns the new monthly kWh. */
  function applianceWhatIf(a, ch) {
    ch = ch || {};
    var b = Object.assign({}, a);
    if (ch.newWatts != null && ch.newWatts !== '') b.watts = +ch.newWatts;
    if (ch.hoursCutPct) b.hoursPerDay = (+a.hoursPerDay || 0) * (1 - ch.hoursCutPct / 100);
    if (ch.removeStandby) b.standbyW = 0;
    return applianceKWh(b);
  }
  /* Inventory summary against a measured monthly kWh (from the dataset) and a tariff. */
  function inventoryPlan(items, measuredKWh, cfg, month) {
    var rows = items.map(function (a) {
      var before = applianceKWh(a), after = applianceWhatIf(a, a.change);
      return { id: a.id, name: a.name, before: before, after: after, saved: Math.max(0, before - after) };
    });
    var est = rows.reduce(function (s, r) { return s + r.before; }, 0), saved = rows.reduce(function (s, r) { return s + r.saved; }, 0);
    var savedCapped = Math.min(saved, measuredKWh);
    var b0 = billTotal(cfg, measuredKWh, { month: month }), b1 = billTotal(cfg, measuredKWh - savedCapped, { month: month });
    return { rows: rows, estimatedKWh: est, explainedShare: measuredKWh > 0 ? est / measuredKWh : NaN, savedKWh: savedCapped, billBefore: b0, billAfter: b1, billSaved: b0 - b1 };
  }

  /* ---------- anomaly investigation hints (possible, never confirmed) ---------- */
  function investigationHints(ev) {
    var h = new Date(ev.start).getUTCHours(), out = [], c = ev.ctx || {};
    if (h >= 0 && h < 6) out.push('Night-time: check for something left running or on a timer (heater, dryer, dishwasher, charger).');
    if ((h >= 6 && h < 9) || (h >= 11 && h < 14) || (h >= 17 && h < 21)) out.push('Meal-time hours: cooking appliances (oven, hob, kettle) are a possible explanation.');
    if (c.RH_3 > 3) out.push('Laundry-room humidity rose ' + c.RH_3.toFixed(1) + ' points: a washer or dryer cycle is possible.');
    if (c.RH_5 > 3) out.push('Bathroom humidity rose ' + c.RH_5.toFixed(1) + ' points: a shower with an electric water heater or towel rail is possible.');
    if (c.RH_1 > 3) out.push('Kitchen humidity rose ' + c.RH_1.toFixed(1) + ' points: cooking or a dishwasher is possible.');
    if (ev.durationMin >= 120) out.push('Lasted ' + Math.round(ev.durationMin / 60 * 10) / 10 + ' h: compare with appliances in your inventory that run for long periods.');
    if (!out.length) out.push('No sensor pattern stands out. Note what was happening at this time and label the event below.');
    return out;
  }

  Object.assign(E, {
    DEFAULT_TARIFFS: DEFAULT_TARIFFS, tiersFor: tiersFor, tierIndex: tierIndex, touRate: touRate,
    bill: bill, billTotal: billTotal, boundaries: boundaries, nextBoundary: nextBoundary,
    effectiveStatus: effectiveStatus, validateTariff: validateTariff, touNeutral: touNeutral,
    budgetStatus: budgetStatus, tariffAlerts: tariffAlerts, monthStartUTC: monthStartUTC, daysInMonthUTC: daysInMonthUTC,
    applianceKWh: applianceKWh, applianceWhatIf: applianceWhatIf, inventoryPlan: inventoryPlan,
    investigationHints: investigationHints, MONTH_DAYS: MONTH_DAYS
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = E;
})(typeof window !== 'undefined' ? window : this);
