// Reads the three public feeds. Each parser is a plain function so it can be tested on saved copies.
const DULLES_GRID = "https://api.weather.gov/gridpoints/LWX/82,71";
const day = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(d);
export const addDays = (iso, n) => new Date(Date.parse(iso + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);

/** USGS 15-minute readings to one summary per stream. */
export function readStreams(json, now = new Date()) {
  const out = {}, today = day(now);
  for (const t of json.value.timeSeries) {
    const site = t.sourceInfo.siteCode[0].value, what = t.variable.variableCode[0].value;
    const v = t.values.flatMap((g) => g.value).map((r) => ({ at: new Date(r.dateTime), n: Number(r.value) })).filter((r) => r.n >= 0 && r.at <= now);
    if (!v.length) continue;
    v.sort((a, b) => a.at - b.at);
    const s = (out[site] ??= {}), last = v[v.length - 1];
    // the last 24 hours stand in for "today", so the page works just after midnight too
    const recent = v.filter((r) => last.at - r.at <= 864e5).map((r) => r.n).sort((a, b) => a - b);
    if (what === "00095") Object.assign(s, { now: last.n, at: last.at, typical: recent[recent.length >> 1], peak: recent[recent.length - 1], peak3: Math.max(...v.filter((r) => last.at - r.at <= 3 * 864e5).map((r) => r.n)) });
    else s.flow = recent.reduce((a, b) => a + b, 0) / recent.length;
  }
  for (const [k, s] of Object.entries(out)) if (!(s.now >= 0 && s.flow >= 0) || now - s.at > 12 * 36e5) out[k] = { ...s, stale: true };
  return { today, streams: out };
}

function span(validTime) {
  const [from, len] = validTime.split("/"), m = len.match(/P(?:(\d+)D)?(?:T(?:(\d+)H)?)?/);
  return [new Date(from), Number(m[1] || 0) * 24 + Number(m[2] || 0) || 1];
}

/** Weather Service grid to low, high, rain and snow for one local day (Fahrenheit and inches). */
export function readForecast(json, date) {
  const p = json.properties, temps = []; let rain = 0, snow = 0;
  const each = (series, f) => { for (const v of series.values) { if (v.value == null) continue; const [from, hours] = span(v.validTime); for (let h = 0; h < hours; h++) if (day(new Date(+from + h * 36e5)) === date) f(v.value, hours); } };
  each(p.temperature, (c) => temps.push(c * 9 / 5 + 32));
  each(p.quantitativePrecipitation, (mm, h) => { rain += mm / h / 25.4; });
  each(p.snowfallAmount, (mm, h) => { snow += mm / h / 25.4; });
  return temps.length ? { tmin: Math.min(...temps), tmax: Math.max(...temps), rain, snow: snow >= .1 ? snow : 0 } : null;
}

/** Dulles daily record. "T" is a trace, "M" is missing. */
export function readRecord(json) {
  const n = (v) => (v === "T" ? 0 : v === "M" ? NaN : parseFloat(v)), out = {};
  for (const [date, lo, hi, snow, rain, depth] of json.data) out[date] = { tmin: n(lo), tmax: n(hi), snow: n(snow), rain: n(rain), depth: n(depth) };
  return out;
}

/** Combine record and forecast into the model's weather inputs. */
export function weatherFacts(record, forecast, today) {
  const now = forecast(today) ?? record[today], next = forecast(addDays(today, 1));
  if (!now || !next) throw new Error("The weather forecast is missing.");
  const past = [1, 2].map((n) => record[addDays(today, -n)]).filter(Boolean);
  const snow3 = now.snow + past.reduce((s, d) => s + (d.snow || 0), 0);
  const depth = [0, 1, 2].map((n) => record[addDays(today, -n)]?.depth).find(Number.isFinite) ?? 0;
  const ice = now.rain > .01 && now.tmin <= 32 && !now.snow ? 1 : 0;  // the live feeds have no sleet flag, so this is a stand-in
  return { tmin: now.tmin, tmax: now.tmax, snow: now.snow, snow3, rain: now.rain, depth: Math.max(depth, 0), ice,
    next_tmin: next.tmin, next_tmax: next.tmax, next_snow: next.snow, next_rain: next.rain };
}

const get = async (url) => { const r = await fetch(url, { signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error(`${r.status}`); return r.json(); };
export const fetchStreams = (sites) => get(`https://waterservices.usgs.gov/nwis/iv/?format=json&sites=${sites.join()}&parameterCd=00095,00060&period=P4D`);
export const fetchForecast = () => get(DULLES_GRID);
export const fetchRecord = (today) => get("https://data.rcc-acis.org/StnData?params=" + encodeURIComponent(JSON.stringify({ sid: "IAD", sdate: addDays(today, -4), edate: today, elems: "mint,maxt,snow,pcpn,snwd" })));
