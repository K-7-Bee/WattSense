# WattSense 3.0

**Predict. Detect. Optimize.** WattSense forecasts, monitors and budgets household appliance energy. It runs on the [UCI Appliances Energy Prediction](https://archive.ics.uci.edu/dataset/374/appliances-energy-prediction) dataset (one house, Belgium, 2016; CC BY 4.0; Candanedo et al. 2017, [doi:10.1016/j.enbuild.2017.01.083](https://doi.org/10.1016/j.enbuild.2017.01.083)).

## Open it
Open `index.html` in a browser, or serve the folder with `powershell -ExecutionPolicy Bypass -File wattsense-3\tools\serve.ps1` and go to http://localhost:8080/. It works offline. The page loads the saved results and trains nothing.

- **Consumer:** usage, upcoming demand, alerts, bill and budget, appliances and a saving plan.
- **Research Lab:** the dataset, model evaluation, features, anomaly tests, economics and methods.

## Layout
| Path | What |
|---|---|
| `index.html` | the app (built) |
| `data/energydata_complete.csv` | unmodified source data (19,735 rows) |
| `data/manifest.json` | hashes, counts, schema, split, config, seeds |
| `results/*.json` (+ `.js`) | saved metrics, experiments, events, summaries and predictions |
| `results/validation-log.md` | latest test run |
| `wattsense-3/` | 3.0 source, offline precompute, build and tests |
| `energy-watchdog-2/`, `Energy Watchdog 2.0.html` | previous version (kept) |

## Rebuild
```
powershell -ExecutionPolicy Bypass -File wattsense-3\tools\precompute.ps1   # regenerate results (about 40 s)
powershell -ExecutionPolicy Bypass -File wattsense-3\build.ps1              # rebuild index.html
powershell -ExecutionPolicy Bypass -File wattsense-3\tests\run-tests.ps1    # 81 checks; writes the validation log
```
You need Chrome or Edge. Node and Python aren't needed. See `CHANGELOG.md` for methods and results.

Group 6 · Capstone II
