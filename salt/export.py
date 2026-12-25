"""Write what the web page needs: the chloride curve, the model's trees, and a score for every past storm."""
import json
import sys
from pathlib import Path
import numpy as np
import pandas as pd
from .data import GAUGES, weather
from .forecast import LIMIT, TOMORROW, cached, columns, day_ahead, make
from .study import AREA_SQMI, calibration, run
from .trend import design, fit

CHLORIDE_TO_SALT = 1.648  # sodium chloride is 61% chloride by weight
SITE = Path(__file__).resolve().parents[1] / "site"


def model():
    d = cached()
    c = columns(True)
    m = make().fit(d[c], d.y)  # every winter; the published test scores come from the earlier split
    trees = []
    for (t,) in m._predictors:
        n = t.nodes
        trees.append([[1, round(float(r["value"]), 6)] if r["is_leaf"] else
                      [0, int(r["feature_idx"]), float(r["num_threshold"]), int(r["left"]), int(r["right"])] for r in n])
    pick = d.sample(200, random_state=0)
    check = [{"x": [float(v) for v in x], "p": float(p)} for x, p in zip(pick[c].to_numpy(float), m.predict_proba(pick[c])[:, 1])]
    return {"columns": c, "start": float(np.ravel(m._baseline_prediction)[0]), "trees": trees}, check


def storms():
    """Salt compared with what the weather would lead you to expect, each winter judged by the other winters."""
    _, _, _, r, _ = run()
    w = weather()
    r["tmin"] = [w.TMIN[d:d + pd.Timedelta(days=3)].mean() for d in r.start]
    r["winter"] = r.start.dt.year + (r.start.dt.month >= 11)
    r = r.dropna().reset_index(drop=True)
    r["gap"] = np.nan
    for k in r.winter.unique():
        out = r.winter == k
        b = fit(r[~out])
        r.loc[out, "gap"] = np.log(r.lb_sqmi[out] + 50) - design(r[out])[b.index] @ b
    rows = []
    for s, g in r.groupby("start"):
        rows.append({"date": s.date().isoformat(), "snow": round(float(g.snow.iloc[0]), 1), "wet": round(float(g.liquid.iloc[0]), 2),
                     "cold": round(float(g.tmin.iloc[0])), "salt": round(float(g.lb_sqmi.median()) * CHLORIDE_TO_SALT, -1), "gap": float(g.gap.median()), "streams": len(g)})
    q = pd.Series([x["gap"] for x in rows]).rank(pct=True)
    for x, v in zip(rows, q):
        x["rank"] = round(float(v), 2); del x["gap"]
    return rows


def replay():
    """What the tested model (trained through 2021) would have said each day since 2024, and what happened next."""
    d, c = cached(), columns(True)
    m = make().fit(d[d.winter <= 2021][c], d[d.winter <= 2021].y)
    t = d[d.winter >= 2022].drop(columns=TOMORROW).join(day_ahead(), how="inner")
    t["next_snow"] = t.next_snow.where(t.next_snow >= .1, 0)
    t["p"] = m.predict_proba(t[c])[:, 1]
    sites, out = list(GAUGES), {}
    for day, g in t.groupby(level=0):
        out[day.date().isoformat()] = [[sites.index(r.site), round(r.peak_today), round(r.p, 3), round(r.peak_next)] for r in g.itertuples()]
    return out


def write(name, value, folder=SITE):
    folder.mkdir(exist_ok=True)
    (folder / name).write_text(json.dumps(value, separators=(",", ":")))
    print(name, (folder / name).stat().st_size, "bytes")


def part(name):
    if name == "model":
        m, check = model()
        write("model.json", {**m, "chloride": [float(v) for v in calibration()[0]], "gauges": GAUGES, "area": AREA_SQMI})
        write("parity.json", check, SITE.parent / "tests")
    elif name == "storms":
        write("storms.json", storms())
    elif name == "replay":
        write("replay.json", replay())


if __name__ == "__main__":
    for name in sys.argv[1:] or ["model", "storms", "replay"]:
        part(name)
