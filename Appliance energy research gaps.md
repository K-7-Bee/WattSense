# Baselines and tariffs turn replication into research

As described, the capstone repeats work that already exists. Its Random Forest test R² of 0.54 is **exactly the RF test score in the original 2017 paper on this dataset**. A 2025 UCLA thesis already used the **same January–April train / May test split and got R² 0.594** with a Random Forest. The claim that "activity, not weather" drives use repeats findings from at least four earlier studies. The open gaps are about rigour and money, not accuracy. **Only one of about a dozen later studies compares against a persistence ("copy the last reading") baseline, and its abstract gives no numbers.** No study reports grouped feature importance with numbers under a chronological split. The single anomaly-detection paper on this dataset has no false-alarm calibration. None of the studies located turns predictions into bills under real tariffs. A few analyses can close most of this tonight: a persistence skill score, a lag/weather ablation with grouped permutation importance, and a calibrated anomaly flag in place of the top-5% rule. For the demo, build a "predict, explain, price" simulator rather than another usage dashboard. In Korea one extra kWh at the summer 450 kWh boundary raises the bill by about 6,790 KRW. In Bangladesh the marginal rate rises 56% above 400 kWh. In both countries the app's real job is guarding monthly tier limits, not shifting use to other hours. The app still cannot name individual appliances, uses 2016 replay data instead of live data, and has no measured savings. For future work, IDEAL and REFIT (UK) and ENERTALK (Korea) support multi-house tests. Bangladesh has no public household-level interval data.

## Your R² of 0.54 already exists in the literature

The dataset comes from one passive house in Stambruges, Belgium, with **four occupants, logged every 10 minutes for 137 days** ([Candanedo et al. 2017, PDF](https://orbi.umons.ac.be/bitstream/20.500.12907/23357/1/1-s2.0-S0378778816308970-main.pdf)). Its weather is **hourly data from Chièvres Airport, about 12 km away, linearly interpolated to 10 minutes** (same source). The original paper compared a linear model, an SVM, a Random Forest and GBM on a 75/25 split made with caret's `createDataPartition` (14,803 / 4,932 rows), using repeated 10-fold cross-validation. It used **no lagged appliance values and no persistence baseline**. GBM was best (test R² 0.57, or 0.58 without lights) and the **Random Forest scored test R² 0.54** ([Candanedo et al. 2017](https://orbi.umons.ac.be/bitstream/20.500.12907/23357/1/1-s2.0-S0378778816308970-main.pdf)). A later paper describes that split as random ([Suranata et al. 2021](https://telkomnika.uad.ac.id/index.php/TELKOMNIKA/article/download/17882/10502)). Another calls it caret's "maximum-dissimilarity" method ([Chammas et al. preprint](https://publiweb.femto-st.fr/tntnet/entries/15648/documents/author/data)). Either way, test rows sit between training rows from the same days. The team's identical 0.54 therefore comes from a harder chronological test *with* lag features, which is worth saying explicitly.

The closest prior work is a **2025 UCLA M.S. thesis that trains before 1 May 2016 and tests on May**. It reports Random Forest (no lights) R² 0.594 and RMSE 63.77 Wh, and XGBoost R² 0.586 ([Chen 2025, eScholarship](https://escholarship.org/content/qt3s97155q/qt3s97155q.pdf)). The thesis contradicts itself on whether those models used 1-h and 24-h lags. Even so, a no-lag-or-lightly-lagged RF on the team's exact split scored *higher* than the team's lagged RF. Expect this question from an examiner. Possible answers are differences in lag construction, hyperparameters, the lights feature, or simply noise from a single test month. The last one is why a confidence interval matters (see the next sections).

| Study | Split | Lagged use? | Persistence? | Best reported test score |
|---|---|---|---|---|
| [Candanedo 2017](https://orbi.umons.ac.be/bitstream/20.500.12907/23357/1/1-s2.0-S0378778816308970-main.pdf) | 75/25 caret (random by default) | No | No | GBM R² 0.58; RF R² 0.54 |
| [Adams et al. 2019](https://par.nsf.gov/servlets/purl/10144010) | Random | Not mentioned | No | RF R² 0.55 |
| [Chammas et al. 2019](https://publiweb.femto-st.fr/tntnet/entries/15648/documents/author/data) | Same as Candanedo | No | No | MLP R² 0.64 |
| [Suranata et al. 2021](https://telkomnika.uad.ac.id/index.php/TELKOMNIKA/article/download/17882/10502) | Chronological 60/20/20 | Yes (10/20-min, rolling stats) | No | LSTM RMSE 62.0 |
| [Pan et al. 2022](https://www.mdpi.com/1996-1073/15/17/6139) | Not reported | Yes | No | MAE 23.1 (used for anomaly detection) |
| [Gu & Wei 2023](https://eprints.whiterose.ac.uk/200865/10/s13369-023-08084-1.pdf) | 75/25, type not stated | Yes (t−1, t−2) | No | NARMAX prediction efficiency 0.56 |
| [Assadian & Assadian 2023](https://www.mdpi.com/1996-1073/16/22/7536) | Not stated | No | No | Extra Trees R² 0.66 |
| [Ge et al. 2024 (NeurIPS)](https://arxiv.org/pdf/2405.10302) | Jan–Feb train → May test | Not reported | Not reported | 95% intervals, coverage 0.95 |
| [Chen 2025](https://escholarship.org/content/qt3s97155q/qt3s97155q.pdf) | **Jan–Apr train → May test** | Unclear | No | RF R² 0.594 |
| [Tripathy et al. 2025 (preprint)](https://www.researchsquare.com/article/rs-6257198/v1) | Probably shuffled | LSTM reframed | No | LSTM R² 0.969 |
| [Neshat et al. (arXiv)](https://www.arxiv.org/pdf/2506.11864) | 80/10/10, type not stated; LOF outlier removal | Not reported | No | Correlation R 0.821 |
| [Manzoor & Alkhwaldi 2026](https://sciforum.net/paper/35045) | Chronological, rolling-origin | Yes, ablated | **Yes** | No numbers in abstract |

The table shows two patterns. First, **most scores cluster around R² 0.55–0.6**. That holds with lags (Gu & Wei's lag-based NARMAX, prediction efficiency 0.56) and without them (Chen's 0.594, Candanedo's 0.54–0.58), and under both random and chronological splits. The eye-catching numbers come from risky set-ups. Neshat et al. removed outliers with LOF before modelling ([arXiv](https://www.arxiv.org/pdf/2506.11864)). Tripathy et al.'s R² of 0.969 is a non-peer-reviewed preprint with a probably shuffled split and inconsistent metric scales ([Research Square](https://www.researchsquare.com/article/rs-6257198/v1)). The 10-minute appliance series is spiky, and much of its variance looks unexplainable from the sensors provided. Chasing a higher R² is therefore a poor use of the night before a presentation.

Second, the "activity, not weather" story is already the consensus:

- **Candanedo et al.** found time of day (seconds since midnight) the top predictor for RF, GBM and SVM. Dropping weather cost only about 0.04 R², while dropping the indoor sensors cost about 0.08 ([Candanedo et al. 2017](https://orbi.umons.ac.be/bitstream/20.500.12907/23357/1/1-s2.0-S0378778816308970-main.pdf)).
- **Adams et al.** ranked time of day and lights highest ([Adams et al. 2019](https://par.nsf.gov/servlets/purl/10144010)).
- **Gu & Wei's** model selected **no weather terms at all**. The single previous-10-minute value alone gave a 75.59% error-reduction ratio ([Gu & Wei 2023](https://eprints.whiterose.ac.uk/200865/10/s13369-023-08084-1.pdf)).
- **Manzoor & Alkhwaldi** found recent consumption history "the dominant source of predictive information", and persistence was "difficult to outperform on some error criteria" ([Sciforum](https://sciforum.net/paper/35045)).

No study measured activity directly. The dataset has no occupancy labels, so lags, time of day and lights are only proxies. Interpolated hourly airport weather is too coarse to show a 10-minute weather effect even if one existed.

## Persistence, grouped importance and money remain open

The literature leaves gaps in evaluation and translation, not in model choice. The table below ranks them by how easily a student team can claim them.

| Gap | Closest prior work | How open it is |
|---|---|---|
| Skill score against persistence and same-time-yesterday baselines | Only [Manzoor & Alkhwaldi 2026](https://sciforum.net/paper/35045), abstract only, no numbers | **Wide open in published numbers** |
| Size of the random-vs-chronological gap on this dataset | None quantified; a "Leakage-Aware Benchmarking" paper on [ResearchGate](https://www.researchgate.net/publication/409449316_Leakage-Aware_Benchmarking_of_Machine-Learning_Models_for_Residential_Appliance_Energy_Prediction_Using_a_Public_Smart-Home_Dataset) could not be read | Open, but may be partly taken |
| Grouped importance with numbers (time / indoor / weather / lags / lights / random) | Candanedo's coarse GBM subsets; Manzoor's SHAP without published figures | **Open in quantified form** |
| Whether weather's importance survives a chronological split | Untested; pressure ranked 2nd in Candanedo's random-split GBM ([PDF](https://orbi.umons.ac.be/bitstream/20.500.12907/23357/1/1-s2.0-S0378778816308970-main.pdf)) | **Open** |
| Anomaly flags with a calibrated false-alarm rate and an evaluation | [Pan et al. 2022](https://www.mdpi.com/1996-1073/15/17/6139) used actual > predicted + 3σ, with no labels and no precision/recall | **Open** |
| Calibrated intervals for a standard RF on the May hold-out | [Ge et al. 2024](https://arxiv.org/pdf/2405.10302) is a methods paper with one table row | Mostly open |
| Peak-period error analysis | Under-predicted peaks noted by [Gu & Wei](https://eprints.whiterose.ac.uk/200865/10/s13369-023-08084-1.pdf) and [Suranata](https://telkomnika.uad.ac.id/index.php/TELKOMNIKA/article/download/17882/10502) | Open as a focused analysis |
| Always-on (base) load and tariff-based cost translation | None of the studies above report bills or tariffs | **Open** |
| Transfer from this house to other houses | None found | Open (future work) |

Three caveats keep these novelty claims honest. The literature sample was checked study by study, but it is not a full citation census, and Kaggle notebooks were not surveyed. Some unreviewed GitHub projects advertise "leakage-safe chronological evaluation" and "prediction-interval calibration on the UCI Appliances Energy data" ([kanishk2705 repo](https://github.com/kanishk2705/Residential-Energy-Forecasting-Under-Changing-Conditions)), although these are not publications. Manzoor & Alkhwaldi's full paper may already contain persistence numbers and a lag ablation. The safe wording on a slide is therefore "not reported in the peer-reviewed studies we reviewed", never "first".

The weather-under-a-chronological-split gap is the most interesting scientific one. Under a random split, slowly varying pressure can act as a proxy for the calendar date, because the model sees neighbouring hours in training. That could explain why pressure ranked so high in 2017. This is a hypothesis no paper has tested, and the team can test it in minutes by rerunning one model with a shuffled split.

## Four analyses tonight turn a replication into a rigorous study

The time figures below are planning estimates for AI-assisted scikit-learn code on about 20,000 rows. They do not come from a published source.

| Priority | Analysis | Est. time | What it answers |
|---|---|---|---|
| 1 | Persistence and seasonal-naive baselines, plus skill score | 30 min | How much does the RF add beyond "use stays the same"? |
| 2 | Lag ablation and grouped permutation importance, with rv1/rv2 as noise floor | 1.5–2.5 h | Does "activity, not weather" hold with numbers? |
| 3 | Residual-based anomaly flag calibrated on April, tested on May, with injected anomalies | 2–3 h | Is the 5% flag rate real, and does it beat the top-5% rule? |
| 4 | Walk-forward weekly folds, or a bootstrap over May days | 1–2 h | Is 0.54 stable, or one lucky or unlucky month? |
| Optional | Always-on load estimate, plus a tariff cost sweep | 1 h each | What does the idle load cost, and what does shifting save? |

### Report a skill score before any R²

A skill score expresses the model's error relative to a reference forecast: **SS = 1 − RMSE_model / RMSE_reference**. Positive means better than the reference, zero means no better ([Nguyen & Müsgens, arXiv 2208.10536](https://arxiv.org/pdf/2208.10536)). Use two references. One is persistence, ŷ(t) = y(t−1). The other is "same time yesterday", ŷ(t) = y(t−144). A quick sanity check: for a stationary series with lag-1 autocorrelation ρ, persistence alone scores R² ≈ 2ρ − 1. If the appliance series has ρ near 0.75, persistence alone lands near R² 0.5, and an R² of 0.54 would be mostly free accuracy. That outcome is publishable as an honest finding, but it has to be shown, not hidden.

```python
y = df['Appliances']                       # full 10-min series, time-indexed
yt = y.loc[test_idx]
for name, base in [('persistence', y.shift(1)), ('same time yesterday', y.shift(144))]:
    b = base.loc[test_idx]
    print(name, 'RMSE', rmse(yt, b), 'RF skill', 1 - rmse(yt, rf_pred) / rmse(yt, b))
```

A 2026 forecasting study shows why this matters. There, XGBoost had positive skill (0.23–0.30) on a static split. Under rolling-origin evaluation its skill fell to −0.19, with 34 of 47 folds non-positive, and the paper concludes the static split "materially overstated" the model's usefulness ([García Crespi et al., arXiv 2603.20315](https://arxiv.org/pdf/2603.20315)). Weekly walk-forward folds (`TimeSeriesSplit` with 1,008-row test blocks) give a mean ± spread instead of one number. A bootstrap over May days gives a confidence interval that shows whether 0.54 really differs from Chen's 0.594.

### Test the activity claim with grouped importance, not impurity importance

First, retrain the same RF four ways: all features, no lags, no weather, and time + lights only. Report RMSE and skill for each. Second, compute permutation importance on May. Apply the **same row shuffle to every column in a group** (weather, indoor climate, time, lags, lights) so that correlated columns cannot cover for each other. Use rv1/rv2 as a noise-floor group. scikit-learn's documentation warns that impurity-based importance "is strongly biased" toward high-cardinality features. It also warns that correlated features make single-column permutation understate importance, and that a held-out set shows "which features contribute the most to the generalization power" ([scikit-learn 5.2](https://scikit-learn.org/stable/modules/permutation_importance.html)). Molnar et al. recommend grouped permutation for correlated features and evaluation on unseen test data ([arXiv 2007.04131](https://arxiv.org/pdf/2007.04131.pdf)).

Run the importance on the no-lag model too, because lags can absorb signal that weather or humidity would otherwise carry. Then rerun the weather group under a shuffled split to test the pressure-as-calendar hypothesis. One more test is worth adding. Kitchen, laundry and bathroom humidity may themselves be activity signals (cooking, washing, showers), so put those sensors in their own "wet-room" group. If that group matters, it is new, quantified support for the activity story. This is a hypothesis, not a published finding. The room-to-column mapping is on the [UCI page](https://archive.ics.uci.edu/dataset/374/appliances+energy+prediction).

Reword the headline claim to match what the evidence can carry: *"At 10-minute horizons, the model's accuracy comes mainly from recent use and time of day, and only marginally from outdoor weather. Weather here is hourly airport data, so this does not prove weather is physically irrelevant."*

### Replace "top 5% of readings" with "5% most surprising readings"

The top-5% rule flags every routine dinner peak. A residual rule flags readings that are high *given the time and context*. Train on January–March, compute residuals (actual − predicted) on April, and set the threshold at the residual exceeded by only 5% of April readings. Then flag May readings above prediction + threshold. This is split conformal prediction, a method with "explicit, non-asymptotic guarantees even without distributional assumptions" when data are exchangeable ([Angelopoulos & Bates, arXiv 2107.07511](https://arxiv.org/abs/2107.07511)). For time series, exchangeability "is hardly reasonable", which is why Xu & Xie's EnbPI slides the residual window forward as new data arrive ([Xu & Xie, arXiv 2010.09107](https://arxiv.org/pdf/2010.09107)). Checking whether May's flag rate stays near 5% is therefore itself a finding about drift from winter to spring.

Appliance load is skewed, so one fixed offset is too wide at night and too narrow at peaks. Quantile regression forests address this by estimating conditional quantiles from the same forest ([Meinshausen 2006, JMLR](https://www.jmlr.org/papers/v7/meinshausen06a.html)); per-hour-bucket thresholds are a simpler alternative. To close the evaluation gap Pan et al. left, inject synthetic spikes (for example +300 Wh blocks at random May times) and report precision and recall for both rules.

### Optional: price the always-on load

NRDC's study of 70,000 smart-metered California homes found always-on load averaged **nearly 23% of household electricity**. It was estimated from each home's recurring monthly minimum hourly power, discounted by 25% for cycling loads such as fridges ([NRDC issue paper](https://phius.org/sites/default/files/2022-04/home-idle-load-IP-NRDC.pdf)). Berkeley Lab's 1997 standby study found about **50 W, or 5% of home use** ([LBNL](https://www2.lbl.gov/Science-Articles/Archive/leaking-watts.html)). The two differ because they define the load differently. Compute the night-time 5th-percentile watts for this house, report its share of *appliance* energy (lights are a separate column), and convert it to euros per year.

## A tier-aware cost simulator beats another usage dashboard

### What the feedback evidence supports

Early reviews credited direct, real-time feedback with **5–15% savings** and billing feedback with 0–10% ([Darby 2006](https://www.e3tnw.org/research/energy/downloads/smart-metering-report.pdf)). Two later reviews found less. ACEEE's 57-study review averaged 4–12%, with "real-time plus" appliance-level feedback near 14% but resting on small studies ([ACEEE 2010](https://www.territoire-energie.com/wp-content/uploads/2017/03/aceee_etude_juin_2010_advanced_metering_initiatives.pdf)). The EU Joint Research Centre found 5–10%, with savings falling from 10.5% to 5.8% as studies ran longer ([Zangheri et al. 2019](https://www.mdpi.com/1996-1073/12/19/3788)). A more rigorous 2020 meta-analysis, covering 713,002 households, puts the realistic figure at **1.9–3.9%**. It also found that **cost-only feedback and generic tips were linked to relative *increases* in use**, while real-time feedback and personalised advice worked best ([Buckley 2020](https://ideas.repec.org/p/hal/journl/hal-02500507.html)). Comparing a household with its own past use appears more effective than comparing it with neighbours ([Darby 2006](https://www.e3tnw.org/research/energy/downloads/smart-metering-report.pdf)). A predicted personal baseline is a natural fit for that finding. The pitch should cite "about 2–4% realistic, more with real-time personalised feedback", not 15%.

### Where commercial products already are

Sense learns devices automatically, but it may never detect low-wattage electronics or variable-speed appliances ([Sense Help Center](https://help.sense.com/hc/en-us/articles/208495657-Can-Sense-detect-all-devices-)). Emporia already offers circuit-level monitoring, anomaly alerts, cost views, peak-demand management, time-of-use scheduling and an AI assistant ([Emporia](https://emporiaenergy.com/energy-monitors/)). Home Assistant's open-source dashboard tracks grid, solar, battery and individual devices ([Home Assistant docs](https://www.home-assistant.io/docs/energy/)). Its users ask in the forums for per-device cost, which suggests that feature is not built in ([community thread](https://community.home-assistant.io/t/energy-cost-for-the-individual-devices/334932)). Anomaly alerts and cost display are therefore not differentiators. What the product pages checked did not prominently show is a calibrated expected-vs-actual baseline, what-if bill simulation across real progressive tariffs, or a tool that works without buying hardware.

### The demo: predict, explain, price

The best demo replays the May test month through five screens:

1. **"Normal vs now"**: the RF's expected load band against actual use (own-history comparison).
2. **"Surprise alerts"**: the calibrated residual flags, each showing why it is unusual for that hour and what it cost.
3. **"Always-on" card**: idle watts converted to money per year.
4. **Month-end bill forecast**: projected monthly kWh with an interval, so the app can say "70% chance you cross the next tier".
5. **What-if simulator**: three country presets and an adjustable shift fraction.

Following Buckley's finding, every money figure should come with a specific action, never cost alone. For behaviour change in the simulator, use published response rather than guesses. Time-of-use pricing alone cut peak demand by **3–6% (mean 4%)**, and time-of-use with enabling automation by **21–30%** ([Faruqui & Sergici 2010](https://smartgrid.gov/files/documents/ssrn_id1134132.pdf)). The same survey warns that in one TOU pilot most customers ended up paying more. Show a range, not one savings figure.

| | Belgium (dataset house, 2016) | South Korea (residential low-voltage, 2026) | Bangladesh (residential, from June 2026 billing) |
|---|---|---|---|
| Structure | Flat; use **≈0.25 EUR/kWh** all-in, with 0.235–0.28 as bounds | 3 tiers: **120.0 / 214.6 / 307.3 KRW/kWh**; base 910 / 1,600 / 7,300 KRW | 7 slabs: **4.63** (lifeline 0–50), **5.26** (0–75), **8.50** (76–200), **9.10** (201–300), **9.62** (301–400), **15.01** (401–600), **17.35** (>600) BDT/kWh |
| Bands | n/a | ≤300 / 301–450 / >450 kWh in Jul–Aug; ≤200 / 201–400 / >400 other months | As above |
| Add-ons | Taxes included | +9 KRW/kWh climate, +5 KRW/kWh fuel adjustment, +10% VAT, +2.7% fund | Demand charge, meter rent, VAT not confirmed |
| Cliff to demo | None | **450 kWh → 85,740 KRW; 451 kWh → 92,530 KRW** (summer) | Marginal rate **+56%** above 400 kWh |
| Time-of-use | Not researched for 2016 | Opt-in in Jeju only; nationwide rollout under review, no date | None researched |
| Sources | [Brussels Times/Eurostat 2015](https://www.brusselstimes.com/37700/belgium-registers-second-highest-electricity-price-hike-in-eu), [Eurostat H1 2017](https://ec.europa.eu/newsroom/representations/redirection/item/608242/en/232) | [Asia Economy via Daum](https://v.daum.net/v/20260713160513612), [Herald Business](https://mbiz.heraldcorp.com/article/10823615), [Money Today](https://www.mt.co.kr/economy/2026/04/14/2026041415281687111) | [Financial Express](https://thefinancialexpress.com.bd/economy/electricity-prices-hiked-across-the-board), [bdnews24](https://bdnews24.com/bangladesh/e7c4b4a4b192), [TBS](https://www.tbsnews.net/bangladesh/power-division-urges-berc-revise-lifeline-electricity-tariff-over-burden-low-income) |

The Belgian figure is interpolated from Eurostat. Belgian household electricity cost 0.235 EUR/kWh in 2015 and 0.280 in H1 2017, a 10.0% rise on H1 2016, which implies about 0.255 for H1 2016 ([Eurostat](https://ec.europa.eu/newsroom/representations/redirection/item/608242/en/232)). The Korean rates come from two 2026 news reports, not the official KEPCO page, and the non-summer energy rates are assumed to equal the summer ones. The Bangladesh rates reflect BERC's 3 June 2026 hike and its 4 June rollback of the lifeline and first-slab increases ([bdnews24](https://bdnews24.com/bangladesh/e7c4b4a4b192)). Whether bills charge block by block or the whole bill at one slab rate is not confirmed.

The table changes what the app should do in each country. **Under Korean and Bangladeshi progressive tariffs, shifting load to another hour saves nothing**, because price depends only on the monthly total. There the useful features are the month-end forecast and the tier-cliff warning. The Korean cliff is the demo moment. The 451st kWh in summer raises the bill by about 6,790 KRW, mostly through the base-charge jump from 1,600 to 7,300 KRW ([Asia Economy via Daum](https://v.daum.net/v/20260713160513612)). Time-of-use logic belongs in the Belgian preset and in a hypothetical "TOU mode". Two presets cover it:

- **2× peak/off-peak** with a 4-hour peak, like Korea's 2019 general pilot (1.7–2.3×).
- **4×** with a 2-hour peak, like the concentrated pilot (2.7–4.3×) ([EKN](https://m.ekn.kr/view.php?key=454240)), or a cheap overnight window like UK Octopus Go (9.4p vs 37.90p/kWh) ([BestChargers](https://www.bestchargers.co.uk/ev-tariffs/octopus-go/)).

The app should be honest about what it still lacks:

- **It cannot name individual devices.** The dataset has only an aggregate "Appliances" channel plus lights, so it cannot find "the costliest device", the shiftable machines, or a per-appliance baseline. That needs smart plugs or disaggregation, and Sense's documented blind spots show disaggregation stays hard even for a funded product.
- **It replays 2016 data from one house**, not a live feed.
- **It infers activity instead of measuring it.** An occupancy sensor, such as a low-cost thermal people-detector, would turn "activity" from a proxy into a measured variable.
- **Its behavioural response is assumed** from the literature, not predicted.
- **It has no user study**, so it cannot claim savings of its own.

## IDEAL, REFIT and ENERTALK carry the work beyond one Belgian house

Nearly every limitation section in this literature names the same weakness: one house, one season. For a fair "does this transfer to other homes?" test, a dataset needs consistent sensors across homes and a resolution that can be resampled to 10 minutes.

| Dataset | Homes | Span | Resolution | Why use it |
|---|---|---|---|---|
| [IDEAL](https://www.nature.com/articles/s41597-021-00921-y) (UK) | 255 (39 with appliance and room sensors) | Avg. 286 days, to Jun 2018 | 1 s aggregate; room T/RH every 12 s; weather every 15 min | **Closest match to UCI's features** |
| [REFIT](https://pmc.ncbi.nlm.nih.gov/articles/PMC5315495) (UK) | 20 | About 2 years | 8 s, aggregate + 9 appliances | Leave-one-house-out over a full year |
| [UK-DALE](https://pmc.ncbi.nlm.nih.gov/articles/PMC4432654) (UK) | 5 | 39–786 days | 6 s appliance, 1 s whole-house | Deep appliance detail |
| [ENERTALK](https://pmc.ncbi.nlm.nih.gov/articles/PMC6783544) (Korea) | 22 | 29–122 days (Sep 2016–Apr 2017) | 15 Hz, whole house + 5–7 appliances | Korean cross-house test; no full year |
| [Goyang/AI Hub](https://www.data.go.kr/data/15145909/fileData.do) (Korea) | Many households | Not stated | Not stated | Free Korean appliance data; check span first |
| [London LCL](https://data.london.gov.uk/dataset/smartmeter-energy-consumption-data-in-london-households-vqm0d) (UK) | 5,567 | Nov 2011–Feb 2014 | 30 min | About 1,100 homes on real dynamic TOU prices in 2013 |
| [HUE](https://pmc.ncbi.nlm.nih.gov/articles/PMC6660473) (Canada) | 22 | About 3 years | Hourly, with weather | Multi-year, weather-linked |
| [Pecan Street](https://www.pecanstreet.org/2025/07/public-data/) (US) | Up to 75 free | Not stated for free tier | 1 min / 1 s, circuits | Free for students, non-commercial only |

IDEAL is the strongest next step because it pairs appliance data with room temperature and humidity and linked weather, so the grouped-importance analysis can be repeated on many homes. REFIT supports a clean leave-one-house-out design. LCL is a natural experiment the simulator could learn from: in 2013 about 1,100 of its homes paid **67.20p (high), 11.76p (normal) or 3.99p (low)** per kWh ([London Datastore](https://data.london.gov.uk/dataset/smartmeter-energy-consumption-data-in-london-households-vqm0d)). That turns the assumed shift fraction into a measured one. For Korea, ENERTALK allows a cross-house test, but at most 122 days per home and with no heating, cooling or lighting channels ([Shin et al. 2019](https://pmc.ncbi.nlm.nih.gov/articles/PMC6783544)). Weather would have to be joined from Korean Meteorological Administration data.

**Bangladesh has no public household-level interval data in the sources searched.** It has national hourly PGCB data from 2015 to 2026 ([Mendeley](https://data.mendeley.com/datasets/vpk8spw2mm/1)). It has daily zone demand for residential Mirpur and commercial Gulshan in Dhaka, 2024–2025 ([Mendeley](https://data.mendeley.com/datasets/3crvdfyvvp/1)). It also has Chattogram regional demand split into peak windows ([Mendeley](https://data.mendeley.com/datasets/djdg2d3rbz/1)). A Bangladeshi household study therefore needs the team's own measurements, such as smart plugs or a CT-clamp logger in a few homes, or a data agreement with DESCO or DPDC. That makes it a concrete contribution rather than a gap.

For related work, transfer learning helps but modestly. Pretraining a transformer on many homes cut MAE by about 15% on a new home with only days of data ([Gokhale et al. 2023](https://arxiv.org/abs/2310.19159v1)). An NREL study of 148 Austin homes gained 2.45–4.38% on average ([NREL 2025](https://research-hub.nrel.gov/en/publications/transfer-learning-trained-lstm-models-for-household-load-profile-/)). Both transfer from many homes to one. Transferring from one well-instrumented house to many is less studied and harder, which makes it a legitimate future-work framing.

## Conclusion

The project's contribution is not a better R² on this dataset. Honest evaluations cluster near 0.55–0.6 whatever the model, and much of the 10-minute variance is unpredictable switching. What is new is measuring how much of that R² is simply persistence, testing with grouped numbers whether weather's 2017 importance survives a chronological split, and replacing a percentile rule with anomaly flags that hold a stated false-alarm rate. The best one-line framing for tomorrow is a "leakage-safe, baseline-anchored re-evaluation with calibrated anomaly flags and tariff-aware cost translation". Every part of that line is defensible, and none of it claims to be first.

The tariff research also changes the product, not just the demo. For households in Korea and Bangladesh, a forecasting app's value lies in predicting the *monthly total* and warning before a tier cliff, not in hour-by-hour load shifting. Most commercial energy apps are built around real-time views and time-of-use scheduling. A forecaster that guards monthly tiers and works from existing meter data, without new hardware, is a gap aimed at exactly the markets these apps underserve. Proving it saves money would need appliance-level sensing, live data and a field trial with a control group.
