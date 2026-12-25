"""Can we tell today whether a stream will pass the 230 mg/L chloride limit tomorrow? Tested on later winters only."""
import json
import sys
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, brier_score_loss
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from .data import GAUGES, MEDIAN, conductivity, flow, weather
from .study import calibration, to_chloride

LIMIT = 230
HIGH = .2  # the web page calls this chance or more a warning
CACHE = Path(__file__).resolve().parents[1] / "data" / "table.pkl"
TODAY = ["log_cl", "log_peak", "log_peak3", "log_flow", "tmin", "tmax", "snow", "snow3", "rain"]
TOMORROW = ["next_tmin", "next_tmax", "next_snow", "next_rain"]


def table():
    beta, _ = calibration()
    w = weather()
    wx = pd.DataFrame({"tmin": w.TMIN, "tmax": w.TMAX, "snow": w.SNOW.fillna(0), "snow3": w.SNOW.fillna(0).rolling(3).sum(),
                       "rain": w.PRCP.fillna(0), "ice": w.ice.astype(float)}).asfreq("D")  # only the simple rule uses ice
    for c in ["tmin", "tmax", "snow", "rain"]:
        wx["next_" + c] = wx[c].shift(-1)
    out = []
    for s in GAUGES:
        c, q = conductivity(s, MEDIAN).asfreq("D"), flow(s)
        cl, peak = to_chloride(c.sc.clip(lower=60), beta), to_chloride(c.sc_max.clip(lower=60), beta)
        d = pd.DataFrame({"log_cl": np.log(cl), "log_peak": np.log(peak), "log_peak3": np.log(peak.rolling(3, min_periods=1).max()),
                          "log_flow": np.log(q.reindex(c.index).clip(lower=.01)), "peak_today": peak, "peak_next": peak.shift(-1)})
        d = d.join(wx)
        d["site"] = s
        out.append(d[d.index.month.isin([11, 12, 1, 2, 3])])
    d = pd.concat(out).dropna(subset=TODAY + TOMORROW + ["peak_next"])
    d["winter"] = d.index.year + (d.index.month >= 11)
    d["y"] = (d.peak_next > LIMIT).astype(int)
    for s in GAUGES:
        d["at_" + s] = (d.site == s).astype(float)
    return d


def cached():
    if not CACHE.exists():
        table().to_pickle(CACHE)
    return pd.read_pickle(CACHE)


def columns(weather_known=True):
    return TODAY + (TOMORROW if weather_known else []) + ["at_" + s for s in GAUGES]


def make():
    return HistGradientBoostingClassifier(max_iter=150, learning_rate=.05, max_leaf_nodes=12, min_samples_leaf=40,
                                          l2_regularization=1, random_state=0)


def straight_line():
    """A plain logistic regression on the same facts, to check that the trees earn their place."""
    return make_pipeline(StandardScaler(), LogisticRegression(max_iter=2000))


def training_cutoff(train, c, share):
    """The chance that would have warned on this share of fine days, using training winters only.

    Each block of winters is scored by a model that never saw it.
    """
    p = np.zeros(len(train))
    for winters in np.array_split(np.sort(train.winter.unique()), 5):
        out = train.winter.isin(winters).to_numpy()
        p[out] = make().fit(train[c][~out], train.y[~out]).predict_proba(train[c][out])[:, 1]
    return float(np.quantile(p[(train.peak_today <= LIMIT).to_numpy()], 1 - share))


def winter_weather(t):
    """The rule to beat: expect salt when there is snow or ice today, or snow tomorrow."""
    return ((t.snow > 0) | (t.ice > 0) | (t.next_snow > 0)).to_numpy()


def day_ahead():
    """What the weather service's forecast said about each day, one day before. Saved from Open-Meteo's archive."""
    raw = Path(__file__).resolve().parents[1] / "data" / "raw"
    h = pd.concat([pd.DataFrame(json.loads(f.read_text())["hourly"]) for f in sorted(raw.glob("forecast_*.json"))])
    h.index = pd.to_datetime(h.pop("time"))
    h.columns = ["temp", "rain", "snow"]
    g = h.dropna().groupby(h.dropna().index.normalize())
    f = pd.DataFrame({"next_tmin": g.temp.min(), "next_tmax": g.temp.max(), "next_snow": g.snow.sum(), "next_rain": g.rain.sum()})[g.size() >= 20]
    f.index = f.index - pd.Timedelta(days=1)  # the forecast for tomorrow sits on today's row
    return f


def as_live(d):
    """Winters after 2021, with every weather input taken from the forecast service, the way the live page gets it.

    Today's weather here is yesterday's forecast for today. The stream readings run to midnight, so this is what the
    page would say late in the evening. See early() for a page opened sooner.
    """
    f = day_ahead()
    f["next_snow"] = f.next_snow.where(f.next_snow >= .1, 0)  # the weather station also ignores traces
    t = f.copy()
    t.index = t.index + pd.Timedelta(days=1)
    t = t.asfreq("D").rename(columns={"next_tmin": "tmin", "next_tmax": "tmax", "next_snow": "snow", "next_rain": "rain"})
    t["snow3"] = t.snow.fillna(0).rolling(3, min_periods=1).sum()
    return d[d.winter >= 2022].drop(columns=TOMORROW + list(t)).join(f.join(t, how="inner").dropna(), how="inner")


def quiet_days(t, y, p):
    """Days when no stream was over the limit and none had a chance of 20% or more: how many were followed by a spike?"""
    g = pd.DataFrame({"y": y, "p": p}, t.index).groupby(level=0).agg(y=("y", "max"), p=("p", "max"), n=("y", "size"))
    every = cached().groupby(level=0).peak_today.max()
    g = g[(g.p < HIGH) & (every.reindex(g.index) <= LIMIT)]
    return {"days": len(g), "followed_by_a_spike": int(g.y.sum())}


def evaluate(mode):
    """Fit through winter 2021, test on every winter after. Same number of alarms for the rule and the model.

    mode "forecast": every weather input is a forecast made the day before (from January 2024). This is the published test.
    mode "known": the real weather for today and tomorrow. mode "unknown": the real weather for today, nothing for tomorrow.
    """
    d = cached()
    train, test = d[d.winter <= 2021], d[d.winter >= 2022]
    weather_known = mode != "unknown"
    c = columns(weather_known)
    rule_view = test  # the rule always sees the real weather for today
    if mode == "forecast":
        real, test = test, as_live(d)
        rule_view = test.assign(**{k: real.set_index("site", append=True)[k].reindex(test.set_index("site", append=True).index).to_numpy() for k in ("snow", "ice")})
    p = make().fit(train[c], train.y).predict_proba(test[c])[:, 1]
    fine = (test.peak_today <= LIMIT).to_numpy()
    y, p, w, rule = test.y.to_numpy()[fine], p[fine], test.winter.to_numpy()[fine], winter_weather(rule_view)[fine]
    n = int(rule.sum())
    pick = np.zeros(len(p), bool)
    pick[np.argsort(-p, kind="stable")[:n]] = True
    line = straight_line().fit(train[c], train.y).predict_proba(test[c])[:, 1][fine]
    line_pick = np.zeros(len(p), bool)
    line_pick[np.argsort(-line, kind="stable")[:n]] = True
    salt_pick = np.zeros(len(p), bool)
    salt_pick[np.argsort(-test.log_peak.to_numpy()[fine], kind="stable")[:n]] = True
    cut = training_cutoff(train, c, winter_weather(train)[(train.peak_today <= LIMIT).to_numpy()].mean())
    rng, days = np.random.default_rng(0), test.index[fine]
    ids, code = np.unique(days, return_inverse=True)
    diffs = []
    for _ in range(1000):  # resample whole days, since one storm hits every stream at once
        k = np.bincount(rng.integers(0, len(ids), len(ids)), minlength=len(ids))[code]
        diffs.append(((pick & (y == 1)) * k).sum() / max(1, (y * k).sum()) - ((rule & (y == 1)) * k).sum() / max(1, (y * k).sum()))
    return {"mode": mode, "fine_days": int(fine.sum()), "spikes": int(y.sum()), "alarms_each": n,
            "rule_caught": int((rule & (y == 1)).sum()), "model_caught": int((pick & (y == 1)).sum()),
            "logistic_caught": int((line_pick & (y == 1)).sum()),
            "saltiest_today_caught": int((salt_pick & (y == 1)).sum()),
            "at_20_percent": {"alarms": int((p >= HIGH).sum()), "caught": int(y[p >= HIGH].sum())},
            "cutoff_from_training": {"cutoff": round(cut, 3), "alarms": int((p > cut).sum()), "caught": int(y[p > cut].sum())},
            "extra_share_caught_95": [round(float(v), 3) for v in np.quantile(diffs, [.025, .975])],
            "average_precision": {"rule": round(float(average_precision_score(y, rule)), 3), "logistic": round(float(average_precision_score(y, line)), 3), "model": round(float(average_precision_score(y, p)), 3)},
            "brier": {"always guess the average": round(float(np.mean((y - train.y[train.peak_today <= LIMIT].mean()) ** 2)), 4), "logistic": round(float(brier_score_loss(y, line)), 4), "model": round(float(brier_score_loss(y, p)), 4)},
            "unlikely_days": quiet_days(test[fine], y, p),
            "by_winter": {int(k): {"spikes": int(y[w == k].sum()), "rule": int((rule & (y == 1))[w == k].sum()), "model": int((pick & (y == 1))[w == k].sum())} for k in sorted(set(w))},
            "honest_chances": [{"said": f"{int(a*100)}-{int(b*100)}%", "days": int(((p >= a) & (p < b)).sum()), "happened": round(float(y[(p >= a) & (p < b)].mean()), 2) if ((p >= a) & (p < b)).any() else None}
                               for a, b in [(0, .05), (.05, .2), (.2, .5), (.5, 1.01)]]}


def early():
    """The published test again, but the stream readings stop a day sooner, like a page opened just after midnight."""
    d, c = cached(), columns(True)
    train, stream = d[d.winter <= 2021], ["log_cl", "log_peak", "log_peak3", "log_flow"]
    m, n = make().fit(train[c], train.y), json.loads((CACHE.parents[1] / "results" / "forecast.json").read_text())["alarms_each"]
    older = d.assign(**{k: d.groupby("site")[k].transform(lambda s: s.asfreq("D").shift(1).reindex(s.index)) for k in stream})
    out = {"alarms_each": n}
    for name, rows in (("late evening", d), ("readings a day older", older)):
        t = as_live(rows)
        p, y, fine = m.predict_proba(t[c])[:, 1], t.y.to_numpy(), (t.peak_today <= LIMIT).to_numpy()
        top = np.argsort(-p[fine], kind="stable")[:n]
        out[name] = {"fine_days": int(fine.sum()), "spikes": int(y[fine].sum()), "caught": int(y[fine][top].sum()), "no_reading": int(t.log_cl.isna().sum())}
    return out


if __name__ == "__main__":
    print(json.dumps(early() if sys.argv[1] == "early" else evaluate(sys.argv[1]), indent=1))
