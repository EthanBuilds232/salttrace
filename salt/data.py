"""Load the saved USGS and NOAA files. Nothing here goes online."""
from pathlib import Path
import numpy as np
import pandas as pd

RAW = Path(__file__).resolve().parents[1] / "data" / "raw"
GAUGES = {
    "01645704": "Difficult Run above Fox Lake",
    "01645762": "S.F. Little Difficult Run",
    "01646000": "Difficult Run near Great Falls",
    "01646305": "Dead Run at McLean",
    "01654000": "Accotink Creek near Annandale",
    "01654500": "Long Branch near Annandale",
    "01656903": "Flatlick Branch at Chantilly",
}
CFS_MGL_TO_KG_DAY = 2.44658  # 1 cfs carrying 1 mg/L moves this many kg in a day


def _rdb(site, param):
    d = pd.read_csv(RAW / f"usgs_{site}_{param}.rdb", sep="\t", comment="#", dtype=str).iloc[1:]
    d.index = pd.to_datetime(d["datetime"])
    out = {}
    for c in d.columns:
        if c.endswith("_cd") or f"_{param}_" not in c:
            continue
        out[c.rsplit("_", 1)[1]] = pd.to_numeric(d[c], errors="coerce")
    return pd.DataFrame(out)


MEAN, MEDIAN = "00003", "00008"


def conductivity(site, prefer=MEAN):
    """Daily typical and maximum conductivity, uS/cm.

    Typical is the mean or the median, whichever is preferred, else the other one, else the geometric middle of the
    day's low and high. Adding up salt needs means. The forecast prefers medians, because three streams have no means.
    """
    d = _rdb(site, "00095")
    first, second = (d.get(k, pd.Series(np.nan, d.index)) for k in ((MEAN, MEDIAN) if prefer == MEAN else (MEDIAN, MEAN)))
    typical = first.fillna(second).fillna(np.sqrt(d["00001"] * d["00002"]))
    return pd.DataFrame({"sc": typical, "sc_max": d["00001"]})


def flow(site):
    return _rdb(site, "00060")["00003"].rename("cfs")


def weather():
    d = pd.read_csv(RAW / "noaa_dulles_daily.csv", dtype=str)
    d.index = pd.to_datetime(d["DATE"])
    num = d[["PRCP", "SNOW", "SNWD", "TMAX", "TMIN"]].apply(pd.to_numeric, errors="coerce")
    num["ice"] = d[["WT04", "WT06", "WT17"]].notna().any(axis=1)  # sleet, glaze, freezing rain
    return num


def pairs():
    """Lab chloride and conductivity measured on the same water sample."""
    d = pd.read_csv(RAW / "usgs_lab_samples.csv", dtype={"Location_Identifier": str}, low_memory=False)
    d = d[(d["Activity_Media"] == "Water") & ~d["Activity_TypeCode"].str.contains("Quality Control")]
    d["site"] = d["Location_Identifier"].str.replace("USGS-", "")
    v = d.pivot_table(index=["site", "Activity_ActivityIdentifier", "Activity_StartDate"],
                      columns="Result_Characteristic", values="Result_Measure", aggfunc="mean").dropna()
    v = v.reset_index().rename(columns={"Chloride": "cl", "Specific conductance": "sc", "Activity_StartDate": "date"})
    v["date"] = pd.to_datetime(v["date"])
    return v[(v.cl > 0) & (v.sc > 0)]
