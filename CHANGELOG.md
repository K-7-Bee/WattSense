# Changelog

## WattSense 3.0: Hardware Simulation (2026-12-08)
- New third mode, **03 Hardware Simulation**, with one page: Virtual energy meter. Adapted from `WattSense_Hardware_Simulation.html`.
- It shows four virtual plug meters (refrigerator, TV, laptop, kettle) along the chain appliance → energy sensor → ESP32 gateway → app.
- Readings per meter: V, A, W, power factor, Hz, VA and integrated kWh. Scenarios: normal, standby, +35% and off. Also an editable example tariff, session cost, a standby-saving estimate (marked "Not recommended" for the fridge), rule-based alerts and a telemetry packet. Time runs at 1 s = 1 simulated min.
- Everything is labelled simulation only. It is kept separate from the UCI data and the saved results: the replay bar is hidden in this mode, and the timer stops when you leave the page.
- It uses the 3.0 theme and works on mobile. Four UI checks were added, so the suite now has 85 checks.

## WattSense 3.0 (2026-12-07)

An upgrade of Energy Watchdog 2.0, not a replacement. It opens straight onto real data and saved, reproducible results; opening the site trains nothing.

### Data pipeline (P0)
- **Full CSV → offline compute → saved artifacts → web app.** `data/energydata_complete.csv` is the unmodified UCI file. Its SHA-256 is `2820bf71…a25d` and it has 19,735 rows (verified: 0 excluded, 0 gaps, 0 missing cells).
- `wattsense-3/tools/precompute.ps1` runs the whole pipeline once in headless Chrome or Edge (about 40 s) and writes:
  - `data/manifest.json`: hashes, row counts (raw/valid/excluded/eligible), schema, split timestamps, config, seeds and runtime;
  - `results/metrics.json`, `experiments.json`, `events.json` and `summaries.json`;
  - `predictions-h10/h30/h60.json`: every calibration and test record, 8,173 per horizon.
- Each file also has a `.js` wrapper, so the app works from `file://` with no server and no network. Two runs give byte-identical artifacts.
- **Integrity.** The app checks every artifact against the manifest SHA-256. A missing, stale or mismatched file shows a visible banner and "Not available", never a substitute number. Experiments that weren't run show as "not run".
- **The ~200-point issue.** No 200-row limit exists in the 2.0 or 3.0 analysis code. 2.0 only paged its event cards (12 at a time) and showed the top 12 shift rows. 3.0 shows full counts with paging or "show all", and every export contains every row.

### Experiments (run on the supplied CSV; genuine results, including negative ones)
- **Split.** Calendar months, assigned by target time: training 11 Jan–31 Mar, calibration April, test 1–27 May.
- **P0 / P1 multi-horizon.** Direct models at t+10, t+30 and t+60 min. The target is the single 10-minute interval in Wh, not a cumulative total. Six models are scored on the identical 3,853 test readings, with MAE, RMSE, R², bias, skill vs persistence, day-block bootstrap CIs, and spike, quiet and 17–21 h errors.
- **Forest vs persistence.** At t+10 the Random Forest is worse than persistence: skill −22%, CI −36% to −12%. At t+60 it is level: skill +0.4%, CI −12% to +9%. 2.0's covariate-shift diagnosis still applies: May inputs fall outside the training range.
- **P1 adaptive hybrid.** The rule (a fixed blend, or a switch on origin variability) is chosen on April only, then locked. Test skill is −2.7% at 10 min, −0.8% at 30 min and +5.2% at 60 min. The weekly profile scores +8.9% at 30 min and +14.7% at 60 min.
- **P1 anomaly injection.** Loads of +500, 1000 and 1500 W are injected for 10, 30 and 60 min, 40 times per setting with a fixed seed, on copies of May. Three detectors are compared. Mean F1: static percentile 0.15, global calibrated residual 0.27, hour-aware residual 0.37. Precision is a lower bound. The flag rate on unmodified data is reported but is not called a false-alarm rate.
- **P1 features and uncertainty.** Signed grouped permutation importance and an ablation:
  - no weather: R² 0.23;
  - lags + time only: R² 0.52 (skill +6.3%);
  - all features: R² 0.18.

  Conformal 80% intervals under-cover on May (60% at t+10), shown overall and by hour.
- **P2.** Rolling-origin weekly refits (expanding window): RF skill ranges from −31% to +8% (median +4%). A month-end budget backtest on Feb, Mar and Apr, labelled as limited evidence: run-rate MAPE 5.7% vs 3.8% for the app's 7-day method.

### App
- **Two modes.** Consumer (default) and Research Lab, each with a side menu. The palette uses #2563EB, #10B981, #F59E0B, #0F172A and #F1F5F9 as central CSS tokens.
- A persistent date and replay bar is shared by both modes and shows the data source at all times.
- **Consumer pages.**
  - Overview: today's usage, estimated partial bill, use vs target, status, 24-hour observed vs expected chart, upcoming demand for 10, 30 and 60 min with an 80% range, goal, alert and plan.
  - Energy usage: date filters, daily, weekly and monthly totals, actual vs expected on complete matched days.
  - Smart alerts: merged events, severity, investigation hints, local feedback that doesn't retrain.
  - Bill & budget: editable target, billing-cycle day and tariff; projection without look-ahead; tier and lifeline alerts; tariff assumptions.
  - My appliances: essential or flexible flag, labelled manual estimates.
  - Saving plan: ranked by kWh, priced as the change in the tiered bill; states that shifting alone doesn't cut a tiered bill.
- **Research Lab pages.**
  - Overview: KPIs, the split bar with exact timestamps, the benchmark, experiment status and computed claim verdicts. The slide R² of 0.54 is marked "not used".
  - Dataset explorer: raw rows with SHA check, filters, pagination and filtered CSV download.
  - Model evaluation: CSV/JSON export of all predictions.
  - Feature analysis, Anomaly testing and Economic analysis (tariff editor and backtest).
  - Methods & sources: artifact verification, validation tests, custom upload and retrain (in memory, labelled).
- Presentation mode (P key, arrow keys between pages), keyboard-accessible tabs and responsive layout down to phone width.
- The 2.0 app stays available at `Energy Watchdog 2.0.html`.

### Validation
- `wattsense-3/tests/run-tests.ps1` runs:
  - 12 new 3.0 tests: SHA-256 vectors, horizon leakage, calendar split, calibration-only hybrid, injection energy, budget no-look-ahead, unit conversions, artifact round trip, synthetic end-to-end;
  - the 45 kept 2.0 tests, including every tariff boundary;
  - a 24-check UI walk-through: cold open, every page, date control, upcoming demand, cycle kWh, alert paging, complete prediction records.
- Result: 81 of 81 pass, from `file://` with no network. Log: `results/validation-log.md`.
- Rebuild the app with `wattsense-3/build.ps1` and regenerate results with `wattsense-3/tools/precompute.ps1`. For offline serving use `wattsense-3/tools/serve.ps1`.
- **Limits.** One Belgian house, winter–spring 2016. No device labels, occupancy, live meter or measured savings.

## Energy Watchdog 2.0 (2026-12-07)

New single-file app: `Energy Watchdog 2.0.html` (offline, no backend). The v1 page `Appliance Energy Watchdog.html` is unchanged.
Source is in `energy-watchdog-2/src/`; rebuild with `energy-watchdog-2/build.ps1`.

### Scientific correctness
- **Forecast-origin features.** The target is the next 10-minute reading. Lights and all sensors are now taken at the origin (t − 10 min), not at the target time. Lags are y(t−10), y(t−60) and the mean of the six previous readings. Calendar features use the target time, which is known in advance.
- **Chronological train / calibration / test.** Train runs from the start of the data, calibration covers the 28 days before the test, and the test is the last calendar month. Fallbacks are proportional blocks, still in time order. Bin edges and the weekly-profile baseline use training rows only. Calibration rows are used only for intervals and thresholds; test rows only for scoring.
- **Identical test rows.** All five models (persistence, same time yesterday, weekly profile, forest, lag-free forest) are scored on the same rows. The n is shown. Weekly R² and the day-block bootstrap use the same mask. A bootstrap CI for skill vs persistence was added, plus a mean-bias column.
- **Calibrated prediction intervals.** Split-conformal absolute-residual intervals at 80% and 95%, per 4-hour block and with a single global width. Empirical test coverage and mean width are reported overall and by block.
- **Hour-dependent anomaly thresholds.** Conformal one-sided 95% and 99% thresholds on calibration residuals, per hour, pooled with the neighbouring hours. They are compared on the test month against one global threshold and the top-5% rule, whose cutoff now comes from training months only (in v1 it used all data). Anomaly statistics now cover the independent test month only.
- **Signed permutation importance.** Mean ± SD over repeats. Negative values are shown, not clipped to zero.
- **Distribution-shift diagnostic (new).** For each input: the share of calibration and test readings outside the training range, and the mean shift in training SD. When the shift is large, a warning appears on the Overview tab. Added after a verification run on the UCI file found that the test month's temperatures exceed the training range and the forests over-predict.
- **Wording.** Flags are described as "unusual for its hour", never as waste. Investigation hints are labelled as possibilities. Claim verdicts in the Research Lab are computed from each run.

### Application
- Five ARIA tabs: Overview, Predictions, Watchdog, Energy Optimizer, Research Lab. Keyboard support: arrow keys and keys 1–5. The URL hash keeps the current tab.
- **Historical replay.** Play/pause, 4 speeds, ±1 h, a timestamp slider and a date-time jump. Shows the last 24 h with the forecast and 80/95% bands, the expected value, flagged readings and live KPIs. A timeline shows the train/calibration/test periods.
- **Budget guardian.** Linked to the replay position; never reads data past it. Shows month to date, projected month, remaining allowance, recommended daily limit, projected bill and an adjustable target.
- **Tariff-aware alerts.** Projected tier-line crossing with the bill jump, loss of the lifeline rate, TOU peak warnings, and a notice when a tariff isn't in force on the data's dates.
- **Editable tariffs.** Generic engine for tiered, seasonal, lifeline, TOU, adders, VAT, fund and rounding. Each tariff stores effective-from/to, a source, a URL and a date basis. Includes validation, JSON import/export and restore defaults. Unverified effective dates are stored as blank, not guessed.
- **Anomaly event cards.** Consecutive flags are grouped into events. Each card shows actual vs expected kWh, deviation (kWh and %), peak excess vs the hour threshold, possible checks, user labels, notes and a jump to the replay.
- **Appliance inventory and what-if calculator.** Presets, duty cycle, days/week, standby, new wattage, hours cut and standby removal. Totals are reconciled against measured use. Savings are priced on the selected tariff.
- All v1 features are kept: CSV loading, Random Forests, persistence baselines, lag ablation, grouped permutation importance, weekly evaluation, bootstrap CIs, heatmap, average day, months, bill what-if with tier scale and bill-neutral TOU, random-split check, synthetic practice data, copy results for slides.

### Design
- Compact KPI cards, with badges on figures and sections: Measured / Simulated / Proposed / Implemented / Literature / User label.
- Same orange accent. Theme toggle (auto, light, dark). Responsive down to phone width.
- Presentation mode: press P or use the button. Larger type, editing controls hidden, ◀ ▶ / PageUp/PageDown move through tabs, fullscreen.
- Offline: no web-font request; system font fallback.

### Validation
- `energy-watchdog-2/src/tests.js`: 45 tests covering data loading (BOM, `;` with decimal commas, day/month-first dates, duplicates, bad rows), missing values and gaps, forecast-origin leakage, chronological splitting, metrics, conformal quantiles and coverage, hourly thresholds, events, shift report, the forest, and every tariff boundary (Korea 200/300/400/450 kWh, Bangladesh 50/75/200/300/400/600 kWh, TOU window edges and midnight wrap). Also budget (including no look-ahead), alerts, appliances and an end-to-end run on synthetic data.
- Run them in the app (Research Lab → Run tests) or headless: `energy-watchdog-2/tests/run-tests.ps1`. Add `-E2ECsv <csv>` for a full analysis, plus `-UI` to drive the whole interface.
- Tests check the code only. They don't validate any scientific finding.
