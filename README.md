# SaltTrace

SaltTrace predicts which Fairfax County streams will get too salty tomorrow. Road salt washes off roads and parking lots after winter storms, and stream animals can't live with much of it.

The page has four parts:

1. **Now and tomorrow.** Live readings from seven U.S. Geological Survey (USGS) stream sensors, and the chance that each stream passes the limit tomorrow.
2. **Replay.** Pick any winter day since January 2024. See what the model would have said that day, then what really happened.
3. **Storms.** 131 storms since 2007, and whether each one left more salt than you'd expect for its weather.
4. **Can you trust it?** The test results, including what it gets wrong.

It is for people who test streams or look after them. Salt spikes are short, so the hard part is knowing which day to go out.

## Run it

You need Python 3 to serve the page. Nothing else has to be installed.

```
python3 -m http.server 8124 --directory site
```

Open http://localhost:8124

## How it works

1. **Conductivity to chloride.** The sensors measure how well water conducts electricity. A curve fitted to real USGS lab samples turns that into chloride, the part of salt that harms stream life.
2. **Facts about today.** For each stream: today's chloride and flow, today's weather, and the forecast for tomorrow.
3. **The model.** 150 small decision trees (gradient boosting), trained on past winters. The trees are saved in `site/model.json` and run in your browser. There is no server and no chatbot.
4. **The limit.** 230 mg/L of chloride, the EPA level for long exposure.

## How well it works

We trained on winters up to 2021. We tested on January 2024 to December 2026, using only the weather forecast made the day before. We counted only days when a stream was still under the limit. It went over the next day 71 times.

| Method | Warnings | Spikes caught, out of 71 |
|---|---|---|
| SaltTrace | 185 | **51** |
| Logistic regression on the same facts | 185 | 39 |
| Rule: snow or ice today, or snow tomorrow | 185 | 32 |

Each method got the same number of warnings, so none could win by warning more often. Two stricter checks:

- **At the 20% line used on the page:** 123 warnings, 42 caught. That is fewer warnings than the rule and more spikes caught.
- **With the cutoff chosen from the training winters only:** 323 warnings, 60 caught. The model warns more often than planned when the cutoff is set this way.

The weather forecast matters. With no weather for tomorrow, the model catches 66 of 111 spikes and the rule 61, which is too close to call. (That test covers more winters, so it has more spikes.)

## What it can't do

- Most warnings are false alarms. At the 20% line, about one in three comes true.
- When it says 50% or more, the stream goes over 45% of the time.
- It can't say who spread the salt.
- It covers seven streams and one weather station, at Dulles.
- Chloride is an estimate. On six streams it is usually within 5% to 16% of the lab result. On Flatlick Branch the usual error is 38%, though it drops to 7% when the water is salty.
- The live feeds don't report sleet, so the page guesses from rain and cold. That guess has not been tested.
- A salty stream does not mean tap water is unsafe.

## Test it

```
sh scripts/test.sh
```

Needs Node 20 or newer. It checks that the browser gives the same answers as Python on 200 real days, and that the page handles old, missing and broken readings.

## Rebuild every number

All the data is saved in `data/raw`, so this works offline once Python is set up.

```
sh scripts/install.sh
sh scripts/rebuild.sh
```

## Layout

- `site/` the web page and the saved model
- `salt/` the Python that builds and tests the model
- `data/raw/` the saved public data
- `results/` every test number, written by `rebuild.sh`
- `tests/` checks for the web page
- `scripts/` install, rebuild and test

## Credits

- Data: USGS Water Data, NOAA daily weather for Dulles, the National Weather Service, the Regional Climate Centers (ACIS), and the Open-Meteo archive of past forecasts.
- Tools: Python, NumPy, pandas, scikit-learn, plain JavaScript.
- **AI help:** Claude (Anthropic) wrote most of the code and ran the tests.

## What others did first

Predicting salt in streams is not a new idea.

- A 2023 study forecast chloride six hours ahead in the Credit River in Ontario with a neural network ([Oliveira Santos and others](https://doi.org/10.20944/preprints202308.0450.v1)).
- A USGS team estimated daily stream salinity across the Delaware River Basin with machine learning ([USGS page](https://pubs.usgs.gov/publication/70259587)).
- Chanat and Custer simulated ten years of daily chloride in a small Fairfax County watershed ([Water, 2025](https://doi.org/10.3390/w18010043)).

What SaltTrace adds is a next-day warning for seven Fairfax streams, tested against simpler methods on real past forecasts, on a page anyone can open and replay. We did not find another tool that does this, but we can't be sure there isn't one.
