// Reads the two public feeds. Each reader is a plain function so it can be tested on saved copies.
export const day = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(d);
export const addDays = (iso, n) => new Date(Date.parse(iso + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const DAY = 864e5;
const REAL = { "00095": [10, 30000], "00060": [0, Infinity] };  // saved readings of these streams run from 16 to 13,400 µS/cm; anything far outside is a broken sensor

/** USGS 15-minute readings to one summary per stream. A stream with old salt readings is marked stale. */
export function readStreams(json, now = new Date()) {
  const out = {};
  for (const t of json.value.timeSeries) {
    const site = t.sourceInfo.siteCode[0].value, what = t.variable.variableCode[0].value;
    const v = t.values.flatMap((g) => g.value).map((r) => ({ at: new Date(r.dateTime), n: parseFloat(r.value) })).filter((r) => r.n >= REAL[what][0] && r.n <= REAL[what][1] && r.at <= now).sort((a, b) => a.at - b.at);
    if (!v.length) continue;
    const s = (out[site] ??= {}), last = v.at(-1), within = (days) => v.filter((r) => last.at - r.at <= days * DAY).map((r) => r.n).sort((a, b) => a - b);
    const recent = within(1), n = recent.length;  // the last 24 hours stand in for "today", so the page works just after midnight too
    if (what === "00095") Object.assign(s, { now: last.n, at: last.at, median: (recent[(n - 1) >> 1] + recent[n >> 1]) / 2, peak: recent.at(-1), peak3: within(3).at(-1) });
    else if (now - last.at <= DAY) s.flow = recent.reduce((a, b) => a + b, 0) / n;  // gauges can lose flow in ice while salt still reads
  }
  for (const s of Object.values(out)) s.stale = !(s.now >= 0) || now - s.at > DAY / 2;
  return { today: day(now), streams: out };
}

/** Open-Meteo's hourly forecast to the model's weather inputs. Hours are local, in Fahrenheit and inches. */
export function readWeather(json, today) {
  const days = {}, { time, temperature_2m: temp, precipitation: rain, snowfall: snow } = json.hourly;
  time.forEach((t, i) => {
    if (![temp[i], rain[i], snow[i]].every(Number.isFinite)) return;
    const d = (days[t.slice(0, 10)] ??= { hours: 0, tmin: Infinity, tmax: -Infinity, rain: 0, snow: 0 });
    d.hours++; d.tmin = Math.min(d.tmin, temp[i]); d.tmax = Math.max(d.tmax, temp[i]); d.rain += rain[i]; d.snow += snow[i];
  });
  const get = (n) => { const d = days[addDays(today, n)]; if (!d || d.hours < 20) throw new Error("The weather forecast is missing hours."); return { ...d, snow: d.snow >= .1 ? d.snow : 0 }; };
  const [before2, before1, now, next] = [-2, -1, 0, 1].map(get);
  return { tmin: now.tmin, tmax: now.tmax, snow: now.snow, snow3: before2.snow + before1.snow + now.snow, rain: now.rain,
    next_tmin: next.tmin, next_tmax: next.tmax, next_snow: next.snow, next_rain: next.rain };
}

/** Ask, and ask once more if that fails. The stream service is slow on some days, so it gets longer. */
async function get(url, seconds, tries = 2) {
  try { const r = await fetch(url, { signal: AbortSignal.timeout(seconds * 1000) }); if (!r.ok) throw new Error(`${r.status}`); return await r.json(); }
  catch (e) { if (tries > 1) return get(url, seconds, tries - 1); throw e; }
}
export const fetchStreams = (sites) => get(`https://waterservices.usgs.gov/nwis/iv/?format=json&sites=${sites.join()}&parameterCd=00095,00060&period=P4D`, 45);
export const fetchWeather = () => get("https://api.open-meteo.com/v1/forecast?latitude=38.93&longitude=-77.45&hourly=temperature_2m,precipitation,snowfall&past_days=2&forecast_days=2&temperature_unit=fahrenheit&precipitation_unit=inch&timezone=America%2FNew_York", 15);
