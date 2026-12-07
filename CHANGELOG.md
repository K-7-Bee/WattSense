# Changelog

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
