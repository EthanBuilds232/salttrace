"""Can SaltTrace help someone who has four test strips and a stream with no sensor?

The Salt Watch program mails free kits with four strips. We take each of our seven streams in turn, pretend it has
no sensor, and train on the other six (winters through 2021). Each evening from January 2024 on, every plan below
decides whether to test that stream tomorrow. A plan gets four strips a winter and waits a week between tests.
The finish line is simple: how many strips found water over the limit?

"as planned" uses rules fixed before the first run. There, looking at the other sensors with no model did best. So
"tuned" asks again, more fairly: the line for each plan is picked on winters through 2021, then used once on the later ones.
"""
import json
import sys
import numpy as np
import pandas as pd
from .data import GAUGES, weather
from .forecast import HIGH, LIMIT, as_live, cached, columns, make

STRIPS, WAIT = 4, 7
SALTY = np.log(LIMIT)


def spend(go, winter):
    """Take the first days a plan says go, up to four a winter, at least a week apart."""
    picked, last, used = [], None, {}
    for day in go.index[go.to_numpy(bool)]:
        w = winter[day]
        if used.get(w, 0) < STRIPS and (last is None or (day - last).days >= WAIT):
            picked.append(day); used[w] = used.get(w, 0) + 1; last = day
    return picked


def plans(days, others, chance):
    """days has one row of forecast weather per day. Each plan says, the evening before, whether to go tomorrow."""
    cold = (days.snow >= .1) | (days.tmax <= 32)
    recent = cold.asfreq("D").fillna(False).astype(bool).rolling(3, min_periods=1).max().reindex(days.index) > 0
    tomorrow = days.index + pd.Timedelta(days=1)
    return {
        "SaltTrace: average chance at the other streams is 20% or more": chance >= HIGH,
        "Salt Watch advice: first warm or rainy day after snow or a freeze": recent & ((days.next_tmax >= 40) | (days.next_rain >= .1)),
        "The day after snow": days.snow >= .1,
        "No model: the other sensors average over the limit today": others > SALTY,
        "Third Saturday of the month": pd.Series((tomorrow.day_of_week == 5) & (tomorrow.day >= 15) & (tomorrow.day <= 21), days.index),
    }


def area(rows, chance):
    """One row per day: the average chance and the average salt at the streams we do have sensors on."""
    return rows.assign(p=chance).groupby(level=0).agg(p=("p", "mean"), salt=("log_peak", "mean"))


def score(days, picked):
    over = days.peak_next > LIMIT
    return np.array([len(picked), int(over[picked].sum()), int((days.mean_next[picked] > SALTY).sum())])


def early_chances(train, c):
    """Chances for the training winters, each block of winters scored by a model that never saw it."""
    p = np.zeros(len(train))
    for winters in np.array_split(np.sort(train.winter.unique()), 3):
        out = train.winter.isin(winters).to_numpy()
        p[out] = make().fit(train[c][~out], train.y[~out]).predict_proba(train[c][out])[:, 1]
    return p


LINES = {"p": np.arange(.1, .95, .1), "salt": np.log([100, 150, 200, 230, 300, 400, 500, 600])}


def run():
    d, c = cached(), columns(True)
    d = d.assign(mean_next=d.groupby("site").log_cl.transform(lambda s: s.asfreq("D").shift(-1).reindex(s.index)))
    live, planned, tuned = as_live(d), {}, {}
    seen = {"days": 0, "days_over": 0}
    early, late = {k: np.zeros((len(v), 3)) for k, v in LINES.items()}, {k: np.zeros((len(v), 3)) for k, v in LINES.items()}
    for s in GAUGES:
        train = d[(d.winter <= 2021) & (d.site != s)]
        rest = live[live.site != s]
        days = live[live.site == s].join(area(rest, make().fit(train[c], train.y).predict_proba(rest[c])[:, 1]), how="inner").sort_index()
        before = d[(d.winter <= 2021) & (d.site == s)].join(area(train, early_chances(train, c)), how="inner").sort_index()
        seen["days"] += len(days); seen["days_over"] += int((days.peak_next > LIMIT).sum())
        for name, go in plans(days, days.salt, days.p).items():
            planned[name] = planned.get(name, 0) + score(days, spend(go, days.winter))
        for k, lines in LINES.items():
            for i, line in enumerate(lines):
                early[k][i] += score(before, spend(before[k] >= line, before.winter))
                late[k][i] += score(days, spend(days[k] >= line, days.winter))
    show = lambda v: dict(zip(("strips", "found_salty", "salty_all_day"), map(int, v)))
    for k, name in (("p", "SaltTrace: average chance at the other streams"), ("salt", "No model: average salt at the other streams")):
        i = int(np.argmax(early[k][:, 1]))
        line = float(LINES[k][i]) if k == "p" else float(np.exp(LINES[k][i]))
        tuned[name] = {"line": round(line, 2), "winters through 2021": show(early[k][i]), "since 2024": show(late[k][i])}
    return {**seen, "any_day": round(seen["days_over"] / seen["days"], 3), "as planned": {k: show(v) for k, v in planned.items()}, "tuned": tuned}


def timing():
    """How much does the answer depend on how we read Salt Watch's advice, on a few storms, or on when you look? No model here."""
    d = cached()
    d = d.assign(mean_next=d.groupby("site").log_cl.transform(lambda s: s.asfreq("D").shift(-1).reindex(s.index)))
    live, real, picks = as_live(d), weather(), {}
    for s in GAUGES:
        days = live[live.site == s].join(area(live[live.site != s], 0.), how="inner").sort_index()
        after = lambda cold, look, warm=40: (cold.asfreq("D").fillna(False).astype(bool).rolling(look, min_periods=1).max().reindex(days.index) > 0) & ((days.next_tmax >= warm) | (days.next_rain >= .1))
        ways = plans(days, days.salt, days.p)
        ways = {"sensors": ways["No model: the other sensors average over the limit today"],
                "sensors, readings a day older": days.salt.asfreq("D").shift(1).reindex(days.index) > SALTY,
                "Salt Watch, our reading": ways["Salt Watch advice: first warm or rainy day after snow or a freeze"],
                "Salt Watch, measured snow and ice": after((real.SNOW > 0) | real.ice | (real.TMAX <= 32), 3),
                "Salt Watch, an inch of snow": after(real.SNOW >= 1, 3),
                "Salt Watch, an inch of snow in the last week": after(real.SNOW >= 1, 7),
                "Salt Watch, an inch of snow in the last week, then 50 F": after(real.SNOW >= 1, 7, 50)}
        for name, go in ways.items():
            picks.setdefault(name, []).extend((day, int(days.peak_next[day] > LIMIT)) for day in spend(go, days.winter))
    rng, out = np.random.default_rng(0), {}
    for name, p in picks.items():
        out[name] = {"strips": len(p), "found_salty": sum(h for _, h in p), "separate_days": len({day for day, _ in p})}
    week = lambda name: pd.DataFrame(picks[name], columns=["day", "hit"]).assign(week=lambda t: t.day.dt.to_period("W")).groupby("week").hit.agg(["size", "sum"]).add_prefix(name)
    for name in ("Salt Watch, our reading", "Salt Watch, an inch of snow"):  # one storm fills many strips, so whole weeks are redrawn
        both = week("sensors").join(week(name), how="outer").fillna(0).to_numpy()
        n = both[rng.integers(0, len(both), (10000, len(both)))].sum(axis=1)
        n = n[(n[:, 0] > 0) & (n[:, 2] > 0)]
        out[name]["points_behind_the_sensors_95"] = [round(float(v) * 100) for v in np.quantile(n[:, 1] / n[:, 0] - n[:, 3] / n[:, 2], [.025, .975])]
    return out


if __name__ == "__main__":
    print(json.dumps(timing() if sys.argv[1:] == ["timing"] else run(), indent=1))
