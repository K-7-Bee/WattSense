# WattSense 3.0 validation log

Run: 2026-12-07 15:38:51 UTC, headless chrome, page opened from file:// with no server and no network requests.

## Source and artifacts
- CSV: `data/energydata_complete.csv`, SHA-256 `2820bf712ad0275cb18b85a05250926100d8e65ebb9f4d2d016ca91ea152a25d` (matches the manifest).
- Rows: raw 19735, valid 19735, excluded 0, expected 19735 (match: True).
- Artifacts generated 2026-12-07T14:25:52Z by pipeline 3.0.0 in 40.3 s (wall clock).

| File | Bytes | SHA-256 check (file on disk) |
|---|---:|---|
| results/metrics.json | 35,894 | matches manifest |
| results/experiments.json | 30,065 | matches manifest |
| results/events.json | 26,433 | matches manifest |
| results/summaries.json | 499,230 | matches manifest |
| results/predictions-h10.json | 595,755 | matches manifest |
| results/predictions-h30.json | 583,390 | matches manifest |
| results/predictions-h60.json | 587,778 | matches manifest |

## Tests: 85 of 85 passed
Suites: `3.0` pipeline and artifact tests, `2.0` engine tests (kept), `ui` walk-through of every page with the saved artifacts. These check the code and the artifacts' internal consistency. They do not validate any scientific finding.

```
pass  [3.0 / Integrity] SHA-256 matches the FIPS 180-2 test vectors
pass  [3.0 / Integrity] a changed artifact no longer matches its recorded hash
pass  [3.0 / Integrity] tidy keeps timestamps and counts exact
pass  [3.0 / Forecast origin] h-step tables use only readings at or before the origin
pass  [3.0 / Forecast origin] t+10 table equals the 2.0 table
pass  [3.0 / Split] calendar split: training before April, calibration = April, test = May
pass  [3.0 / Hybrid] rule is chosen from calibration data only and applied unchanged
pass  [3.0 / Anomaly injection] injected energy = W × minutes / 60 and an easy detector finds every injection
pass  [3.0 / Budget] month-end backtest never uses readings after the cursor day
pass  [3.0 / Units] kWh = Σ Wh / 1000 and mean power = Wh × 6
pass  [3.0 / Budget] billing-cycle status: cycle start, over-target and no look-ahead
pass  [3.0 / End to end] pipeline on synthetic data: counts, split, artifacts and hashes (5 trees)
pass  [2.0 / Data loading] comma CSV with BOM, quoted headers and ISO dates
pass  [2.0 / Data loading] semicolon CSV with decimal commas and day-first dates
pass  [2.0 / Data loading] month-first dates are detected when the day is above 12
pass  [2.0 / Data loading] duplicates keep the first reading; unreadable and negative rows are counted
pass  [2.0 / Data loading] a file without date/Appliances columns is rejected
pass  [2.0 / Data loading] too few readings is rejected with the default minimum
pass  [2.0 / Missing values] empty cells become NaN, are counted, and drop only rows that use them
pass  [2.0 / Missing values] a missing timestamp drops the six targets whose history needs it
pass  [2.0 / Forecast origin] features use only readings at or before t − 10 min
pass  [2.0 / Forecast origin] lag features are y(t−10), y(t−60) and the mean of the six previous readings
pass  [2.0 / Chronological split] train < calibration < test, no overlap, everything used
pass  [2.0 / Chronological split] short data falls back to proportional chronological blocks
pass  [2.0 / Model calculations] MAE, RMSE and R² on a hand-checked example
pass  [2.0 / Model calculations] quantile interpolates; conformal quantile uses ceil((n+1)(1−α))
pass  [2.0 / Model calculations] models are compared on identical rows
pass  [2.0 / Model calculations] conformal intervals reach nominal coverage on exchangeable data
pass  [2.0 / Model calculations] hour-dependent thresholds follow hourly spread
pass  [2.0 / Model calculations] distribution-shift report counts readings outside the training range
pass  [2.0 / Model calculations] flagged readings are grouped into events
pass  [2.0 / Model calculations] the forest learns a simple function
pass  [2.0 / Tariffs] all default tariffs pass validation
pass  [2.0 / Tariffs] validation rejects falling tiers, closed last tier and bad dates
pass  [2.0 / Tariffs] Korea: 450 kWh in July = 85,740 KRW (published check)
pass  [2.0 / Tariffs] Korea: 0 kWh = base charge with VAT and fund
pass  [2.0 / Tariff boundaries] Korea 200 kWh (month 3): boundary belongs to the lower tier
pass  [2.0 / Tariff boundaries] Korea 400 kWh (month 3): boundary belongs to the lower tier
pass  [2.0 / Tariff boundaries] Korea 300 kWh (month 7): boundary belongs to the lower tier
pass  [2.0 / Tariff boundaries] Korea 450 kWh (month 8): boundary belongs to the lower tier
pass  [2.0 / Tariff boundaries] Bangladesh lifeline: 50 kWh at 4.63; 50.01 kWh leaves it for all units
pass  [2.0 / Tariff boundaries] Bangladesh slab edge 75 kWh
pass  [2.0 / Tariff boundaries] Bangladesh slab edge 200 kWh
pass  [2.0 / Tariff boundaries] Bangladesh slab edge 300 kWh
pass  [2.0 / Tariff boundaries] Bangladesh slab edge 400 kWh
pass  [2.0 / Tariff boundaries] Bangladesh slab edge 600 kWh
pass  [2.0 / Tariffs] Belgium flat: 100 kWh = 25 EUR; season has no effect
pass  [2.0 / Tariff boundaries] time-of-use windows are [from, to) and wrap midnight
pass  [2.0 / Tariffs] next boundary and bill jump
pass  [2.0 / Tariffs] effective dates
pass  [2.0 / Tariffs] bill-neutral time of use leaves today’s bill unchanged
pass  [2.0 / Budget] month-to-date, projection and recommended daily limit
pass  [2.0 / Budget] the projection never reads data after the replay cursor
pass  [2.0 / Budget] tariff alert when the projection crosses a tier line
pass  [2.0 / Appliances] monthly kWh with duty cycle, days per week and standby
pass  [2.0 / Appliances] what-if changes and plan savings capped at measured use
pass  [2.0 / End to end] full pipeline on synthetic data (10 trees)
pass  [ui / UI] cold open: manifest and core results verified
pass  [ui / UI] cold open: no integrity banner
pass  [ui / UI] cold open: lands on Consumer → Overview
pass  [ui / UI] page renders: consumer/overview
pass  [ui / UI] page renders: consumer/usage
pass  [ui / UI] page renders: consumer/alerts
pass  [ui / UI] page renders: consumer/budget
pass  [ui / UI] page renders: consumer/appliances
pass  [ui / UI] page renders: consumer/plan
pass  [ui / UI] page renders: research/ro
pass  [ui / UI] page renders: research/data
pass  [ui / UI] page renders: research/models
pass  [ui / UI] page renders: research/features
pass  [ui / UI] page renders: research/anomaly
pass  [ui / UI] page renders: research/econ
pass  [ui / UI] page renders: research/methods
pass  [ui / UI] page renders: hardware/meter
pass  [ui / UI] date control moves the replay
pass  [ui / UI] upcoming demand available inside the test month
pass  [ui / UI] upcoming demand available at the last reading (frontier)
pass  [ui / UI] cycle-to-date kWh = Σ Wh / 1000 (May)
pass  [ui / UI] alert cards render (first page of 12)
pass  [ui / UI] "show more" paginates
pass  [ui / UI] prediction records verified and complete
pass  [ui / UI] no 200-row cap in predictions
pass  [ui / UI] hardware simulation: replay bar hidden and labelled simulation only
pass  [ui / UI] hardware simulation: clock advances and the packet is marked simulated
pass  [ui / UI] leaving the simulation stops its timer and shows the replay bar again
```