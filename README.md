# SaltTrace

SaltTrace gives the chance that each of seven Fairfax County streams gets too salty tomorrow, so people who test streams can pick a better day. Road salt washes off roads and parking lots after winter storms, and stream animals can't live with much of it.

Volunteers often test streams with paper strips. A free [Salt Watch](https://iwla.org/frequently-asked-questions-salt-watch/) kit has four. Salt spikes are short, so the day matters.

The page has five parts:

1. **Now and tomorrow.** Live readings from seven U.S. Geological Survey (USGS) stream sensors, and the chance that each stream passes the limit tomorrow.
2. **Test strips.** For a stream with no sensor, whether to use a strip tomorrow or save it.
3. **Replay.** Pick any winter day since January 2024. See what the model would have said that day, then what really happened.
4. **Storms.** 131 storms since 2007, and whether each one left more salt than you'd expect for its weather.
5. **Can you trust it?** The test results, including what it gets wrong.

## Run it

You need Python 3 to serve the page. Nothing else has to be installed.

```
python3 -m http.server 8124 --directory site
```

Open http://localhost:8124

## How it works

1. **Conductivity to chloride.** The sensors measure how well water conducts electricity. A curve fitted to real USGS lab samples turns that into chloride, the part of salt that harms stream life.
2. **Facts about today.** For each stream: today's chloride and flow, today's weather, and the forecast for tomorrow.
3. **The model.** 150 small decision trees (gradient boosting), trained on past winters. The trees are saved in `site/model.json` and run in your browser. There is no server and no chatbot. The tests below use a model trained only on winters up to 2021. The live page uses the same method, trained again on every winter we have.
4. **The limit.** 230 mg/L of chloride, the EPA level for long exposure. The EPA averages it over four days. SaltTrace counts any reading above 230 as over.

## How well it works

We trained on winters up to 2021. We tested on January 2024 to December 2026, using only weather forecasts made the day before. We counted only days when a stream was still under the limit. It went over the next day 71 times.

| Method | Warnings | Spikes caught, out of 71 |
|---|---|---|
| SaltTrace | 184 | **51** |
| Logistic regression on the same facts | 184 | 35 |
| Today's salt level alone | 184 | 32 |
| Rule: snow or ice today, or snow tomorrow | 184 | 32 |

Each method got the same number of warnings, so none could win by warning more often. More checks:

- **At the 20% line used on the page:** 101 warnings, 37 caught. That is fewer warnings than the rule and more spikes caught.
- **With the cutoff chosen from the training winters only:** 309 warnings, 58 caught. Set this way, it warns more often than planned.
- **When it stays calm:** on 220 days it would have said a spike was unlikely everywhere. On 5 of them, one came.
- **With no forecast for tomorrow:** the model catches 65 of 111 spikes and the rule 61, which is too close to call. So the forecast matters. (That test covers more winters.)
- **If you look early in the day:** the test uses stream readings up to midnight, so it matches a page opened late in the evening. With readings a day older, SaltTrace catches 43 of 71 instead of 51. That still beats the rule.

### Which day should you use a test strip?

We pretended each stream had no sensor and gave every plan four strips a winter, at least a week apart.

| Plan | Strips that found water over the limit |
|---|---|
| Go when the other sensors average over the limit | **59 of 77** |
| Go when SaltTrace's average chance is 20% or more | 46 of 84 |
| The same, with the best line from earlier winters (40%) | 56 of 77 |
| First warm or rainy day after snow or a freeze, our reading of Salt Watch's advice | 31 of 69 |
| The same, but only after an inch of snow | 23 of 34 |
| Third Saturday of the month | 21 of 77 |

The simple look at the sensors did best, so that is what the page uses. **The model is not needed for this part.** It helps with the other question: which stream is about to go over.

How far to trust this:

- **A strip counts if the stream was over at any time that day.** You dip once, so you could miss it. Counting only days when the typical reading was over, the first plan found 50 of 77 and the Salt Watch timing 26 of 69.
- **The Salt Watch result depends on how you read the advice.** Other fair readings scored from 20 of 69 to 24 of 28. Waiting for an inch of snow did about as well for each strip, but used fewer than half as many. Salt Watch also suggests testing at other times, such as before a storm.
- **It rests on few storms.** The 77 strips fall on 25 separate days, and the 69 on 10. The first plan's lead over the Salt Watch timing could be anywhere from 8 to 54 points. Against the inch-of-snow plan there is no clear winner.
- **Look late in the day.** With readings a day older, the first plan finds 52 of 77.
- "Average" here means an average on a log scale, so one very salty stream can't decide alone.

## What it can't do

- Most warnings are false alarms. At the 20% line, a bit more than one in three comes true.
- When it says 50% or more, the stream goes over 48% of the time.
- It can't say who spread the salt.
- It covers seven streams and uses the weather at one place, Dulles.
- Chloride is an estimate. On six streams it is usually within 5% to 16% of the lab result. On Flatlick Branch the usual error is 38%, though it drops to 7% when the water is salty.
- It doesn't know about sleet, because the live weather feed doesn't report it.
- The curve that turns conductivity into chloride used every lab sample, including some from the test years.
- A salty stream does not mean tap water is unsafe.

## Test it

```
sh scripts/test.sh
```

Needs Node 20 or newer. It checks that the browser gives the same answers as Python on 200 real days, and that the page handles old, missing, blank and broken readings. It also checks the test scores printed here and on the page against `results/`.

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

- Data: USGS Water Data and NOAA daily weather for Dulles.
- Weather forecasts, live and saved, are by [Open-Meteo](https://open-meteo.com/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). We turned the hourly numbers into daily ones.
- Tools: Python, NumPy, pandas, scikit-learn, plain JavaScript.
- **AI help:** Claude (Anthropic) wrote most of the code and ran the tests.

## What others did first

Predicting salt in streams is not a new idea.

- A 2023 study forecast chloride six hours ahead in the Credit River in Ontario with a neural network ([Oliveira Santos and others](https://doi.org/10.20944/preprints202308.0450.v1)).
- A USGS team estimated daily stream salinity across the Delaware River Basin with machine learning ([USGS page](https://pubs.usgs.gov/publication/70259587)).
- Chanat and Custer simulated ten years of daily chloride in a small Fairfax County watershed ([Water, 2025](https://doi.org/10.3390/w18010043)).
- The USGS runs the [Fairfax County monitoring network](https://www.usgs.gov/science/fairfax-county-water-resources-monitoring-network) that these sensors belong to, and offers a dashboard for exploring its data. That is the closest thing to our live table. The dashboard would not open for us on December 25, 2026, so we can't say everything it shows.

What SaltTrace adds is a next-day warning for seven Fairfax streams, tested against simpler methods on real past forecasts, on a page anyone can open and replay. We did not find another tool that does this, but we can't be sure there isn't one.
