"""How much road salt reaches Fairfax streams after each winter event, and does storm size explain it?"""
import json
from pathlib import Path
import numpy as np
import pandas as pd
from .data import CFS_MGL_TO_KG_DAY, GAUGES, conductivity, flow, pairs, weather

AREA_SQMI = {"01645704": 5.49, "01645762": 2.71, "01646000": 57.8, "01646305": 2.05,
             "01654000": 23.9, "01654500": 3.72, "01656903": 4.20}
WINDOW = 10           # days after an event starts that we count salt for
CHRONIC, ACUTE = 230, 860  # EPA chloride criteria, mg/L
RNG = np.random.default_rng(0)


def features(sc):
    x = np.log(np.asarray(sc, float))
    return np.column_stack([np.ones_like(x), x, x**2])


def fit_chloride(p):
    return np.linalg.lstsq(features(p.sc), np.log(p.cl), rcond=None)[0]


def to_chloride(sc, beta):
    return pd.Series(np.exp(features(sc) @ beta), index=sc.index)


def usable_pairs():
    p = pairs()
    p = p[(p.sc >= 150) & (p.date >= "2007-10-01")]
    return p[p.cl / p.sc < 0.6]   # drops entry errors: chloride can't be most of the reading


def calibration():
    """Leave one stream out: predict its lab chloride from the other streams."""
    p, rows = usable_pairs(), []
    for s in sorted(p.site.unique()):
        t = p[p.site == s]
        e = np.abs(np.exp(features(t.sc) @ fit_chloride(p[p.site != s])) / t.cl - 1)
        hi = t.sc >= 800
        rows.append({"site": s, "n": len(t), "median_err": float(e.median()),
                     "n_salty": int(hi.sum()), "median_err_salty": float(e[hi].median()) if hi.any() else None})
    return fit_chloride(p), rows


def events(w):
    """Runs of snow, sleet or freezing-rain days, joined when less than three days apart."""
    hit = w.index[(w.SNOW > 0) | (w.ice & (w.TMIN <= 34))]
    hit = hit[hit.month.isin([11, 12, 1, 2, 3, 4])]
    out, start, last = [], None, None
    for d in hit:
        if last is None or (d - last).days > 2:
            if start is not None:
                out.append((start, last))
            start = d
        last = d
    out.append((start, last))
    return pd.DataFrame([{"start": a, "end": b, "snow": float(w.SNOW[a:b].sum()),
                          "liquid": float(w.PRCP[a:b + pd.Timedelta(days=1)].sum())} for a, b in out])


def excess(cl, q, start, stop):
    """Salt above the stream's own level in the two weeks before, in kg of chloride."""
    before = cl[start - pd.Timedelta(days=14):start - pd.Timedelta(days=1)].dropna()
    c, f = cl[start:stop], q.reindex(cl[start:stop].index)
    ok = c.notna() & f.notna()
    if len(before) < 7 or ok.sum() < 0.8 * ((stop - start).days + 1):
        return np.nan
    return float(((c - before.median()).clip(lower=0) * f * CFS_MGL_TO_KG_DAY)[ok].sum())


def boot(x, stat=np.median, n=4000):
    x = np.asarray(x, float)
    if len(x) < 5:
        return None
    d = stat(RNG.choice(x, (n, len(x))), axis=1)
    return [float(stat(x)), float(np.quantile(d, .025)), float(np.quantile(d, .975))]


def run():
    beta, cal = calibration()
    w = weather()
    ev = events(w)
    ev["next"] = ev.start.shift(-1)
    rows, days = [], []
    for s in GAUGES:
        c, q = conductivity(s), flow(s)
        cl = to_chloride(c.sc.where(c.sc >= 100), beta)
        peak = to_chloride(c.sc_max.where(c.sc_max >= 100), beta)
        for e in ev.itertuples():
            stop = e.start + pd.Timedelta(days=WINDOW - 1)
            if pd.notna(e.next):
                stop = min(stop, e.next - pd.Timedelta(days=1))
            if (stop - e.start).days < 4:
                continue  # another storm came too soon to tell them apart
            kg = excess(cl, q, e.start, stop)
            rows.append({"site": s, "start": e.start, "snow": e.snow, "liquid": e.liquid,
                         "lb_sqmi": kg * 2.20462 / AREA_SQMI[s], "peak": peak[e.start:stop].max()})
        # calm winter windows, same sums, no winter weather within 12 days before or during
        calm = pd.date_range("2007-12-01", "2026-03-20", freq="11D")
        calm = [d for d in calm if d.month in (12, 1, 2, 3)
                and not ((ev.end >= d - pd.Timedelta(days=12)) & (ev.start <= d + pd.Timedelta(days=WINDOW - 1))).any()]
        for d in calm:
            days.append({"site": s, "lb_sqmi": excess(cl, q, d, d + pd.Timedelta(days=WINDOW - 1)) * 2.20462 / AREA_SQMI[s]})
    r = pd.DataFrame(rows).dropna(subset=["lb_sqmi"])
    calm = pd.DataFrame(days).dropna()
    r["size"] = pd.cut(r.snow, [-1, .999, 3.999, 99], labels=["under 1 in", "1 to 4 in", "over 4 in"])
    return beta, cal, ev, r, calm


if __name__ == "__main__":
    beta, cal, ev, r, calm = run()
    per_event = r.groupby(["start", "snow", "size"], observed=True).lb_sqmi.median().reset_index()
    out = {"calibration": cal, "events": len(ev), "events_scored": len(per_event),
           "calm_windows_lb_sqmi": boot(calm.lb_sqmi)}
    out["by_size"] = {k: {"events": len(g), "median_lb_sqmi": boot(g.lb_sqmi), "median_snow_in": float(g.snow.median()),
                          "sum_lb_sqmi": float(g.lb_sqmi.sum()), "sum_snow": float(g.snow.sum())}
                      for k, g in per_event.groupby("size", observed=True)}
    out["rank_corr_snow_vs_salt"] = float(per_event[["snow", "lb_sqmi"]].corr("spearman").iloc[0, 1])
    out["peak_over_acute_share"] = {k: float((g.peak > ACUTE).mean()) for k, g in r.groupby("size", observed=True)}
    print(json.dumps(out, indent=1))
