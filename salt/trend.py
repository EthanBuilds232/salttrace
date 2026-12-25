"""After allowing for storm size, rain and cold: has salt per storm changed, and which streams get the most?"""
import json
import numpy as np
import pandas as pd
from .data import GAUGES, weather
from .study import run

RNG = np.random.default_rng(1)


def design(r):
    X = {"one": 1.0, "log_snow": np.log1p(r.snow), "log_liquid": np.log(r.liquid + .05), "tmin": r.tmin, "year": r.winter - 2017}
    for s in list(GAUGES)[1:]:
        X["site_" + s] = (r.site == s).astype(float)
    return pd.DataFrame(X, index=r.index)


def fit(r):
    X = design(r)
    return pd.Series(np.linalg.lstsq(X.to_numpy(float), np.log(r.lb_sqmi + 50).to_numpy(), rcond=None)[0], X.columns)


if __name__ == "__main__":
    _, _, _, r, _ = run()
    w = weather()
    r["tmin"] = [w.TMIN[d:d + pd.Timedelta(days=3)].mean() for d in r.start]
    r["winter"] = r.start.dt.year + (r.start.dt.month >= 11)
    r = r.dropna().reset_index(drop=True)
    b = fit(r)
    ids = r.start.unique()
    groups = {d: g.index.to_numpy() for d, g in r.groupby("start")}
    boots = pd.DataFrame([fit(r.loc[np.concatenate([groups[d] for d in RNG.choice(ids, len(ids))])]) for _ in range(400)])
    ci = lambda x: [round(float(v), 3) for v in np.quantile(x, [.025, .975])]
    pred = design(r) @ b
    y = np.log(r.lb_sqmi + 50)
    out = {"rows": len(r), "storms": len(ids), "r2": round(float(1 - ((y - pred) ** 2).sum() / ((y - y.mean()) ** 2).sum()), 3),
           "change_per_year_pct": round(float(np.expm1(b.year) * 100), 1),
           "change_per_year_pct_ci": [round(float(np.expm1(v) * 100), 1) for v in ci(boots.year)],
           "stream_vs_difficult_run_upper": {GAUGES[s]: [round(float(np.exp(b["site_" + s])), 2)] + [round(float(np.exp(v)), 2) for v in ci(boots["site_" + s])] for s in list(GAUGES)[1:]}}
    print(json.dumps(out, indent=1))
