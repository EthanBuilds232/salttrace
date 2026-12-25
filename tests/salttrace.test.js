import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { HIGH, LIMIT, chance, chanceFrom, chloride, facts, headline, inSeason, stripAdvice } from "../site/model.js";
import { addDays, fetchWeather, readStreams, readWeather } from "../site/feeds.js";
const text = (p) => readFileSync(new URL(p, import.meta.url), "utf8"), load = (p) => JSON.parse(text(p));
const model = load("../site/model.json"), storms = load("../site/storms.json"), usgs = load("./usgs.json"), sky = load("./weather.json"), score = load("../results/forecast.json"), strips = load("../results/strips.json");
const near = (a, b, by = 1e-9) => assert.ok(Math.abs(a - b) < by, `${a} is not ${b}`);

// A made-up feed with answers worked out by hand: readings every 6 hours for four days, one reading rising to 900 and falling back.
const at = (h) => new Date(Date.UTC(2027, 0, 10, 12) - h * 36e5).toISOString();
const series = (site, code, list) => ({ sourceInfo: { siteCode: [{ value: site }] }, variable: { variableCode: [{ value: code }] }, values: [{ value: list.map(([h, v]) => ({ dateTime: at(h), value: String(v) })) }] });
const feed = { value: { timeSeries: [series("01654000", "00095", [[60, 1500], [30, 1000], [18, 400], [12, 900], [6, 500], [0, 450]]), series("01654000", "00060", [[30, 99], [18, 10], [12, 20], [6, 30], [0, 40]])] } };
const now = new Date(Date.parse(at(0)) + 6e4);
const hours = (days) => { const h = { time: [], temperature_2m: [], precipitation: [], snowfall: [] }; for (const [d, lo, hi, rain, snow] of days) for (let i = 0; i < 24; i++) { h.time.push(`${d}T${String(i).padStart(2, "0")}:00`); h.temperature_2m.push(i === 5 ? lo : i === 15 ? hi : (lo + hi) / 2); h.precipitation.push(rain / 24); h.snowfall.push(snow / 24); } return { hourly: h }; };
const week = [["2027-01-08", 20, 30, 0, 1.2], ["2027-01-09", 21, 31, 0, .05], ["2027-01-10", 22, 32, .24, 2.4], ["2027-01-11", 15, 50, .48, 4.8]];

test("the browser gives the same chances as Python on 200 real days", () => { for (const { x, p } of load("./parity.json")) near(chanceFrom(model, x), p, 1e-4); });
test("one stream's readings become the right facts", () => {
  const s = readStreams(feed, now).streams["01654000"];
  assert.deepEqual({ now: s.now, median: s.median, peak: s.peak, peak3: s.peak3, flow: s.flow, stale: s.stale }, { now: 450, median: 475, peak: 900, peak3: 1500, flow: 25, stale: false });
  const w = readWeather(hours(week), "2027-01-10"), f = facts(model, "01654000", s, w), c = (sc) => Math.log(chloride(sc, model.chloride));
  near(f.log_cl, c(475)); near(f.log_peak, c(900)); near(f.log_peak3, c(1500)); near(f.log_flow, Math.log(25));
  assert.deepEqual(Object.keys(f).filter((k) => k.startsWith("at_") && f[k]), ["at_01654000"]);
  assert.deepEqual(Object.keys(f).sort(), [...model.columns].sort());
});
test("weather becomes the right facts, with today and tomorrow kept apart", () => {
  const w = readWeather(hours(week), "2027-01-10");
  const want = { tmin: 22, tmax: 32, rain: .24, snow: 2.4, snow3: 3.6, next_tmin: 15, next_tmax: 50, next_rain: .48, next_snow: 4.8 };
  assert.deepEqual(Object.keys(w).sort(), Object.keys(want).sort()); for (const k in want) near(w[k], want[k], 1e-6);
});
test("missing weather is an error, never a guess", () => {
  const gap = hours(week); for (let i = 72; i < 80; i++) gap.hourly.temperature_2m[i] = null; assert.throws(() => readWeather(gap, "2027-01-10"), /missing hours/);
  assert.throws(() => readWeather(hours(week), "2027-01-11"), /missing hours/); assert.throws(() => chance(model, {}), /missing/);
});
test("the saved real feeds are read in full", () => {
  const last = Math.max(...usgs.value.timeSeries.flatMap((t) => t.values.flatMap((g) => g.value.map((v) => Date.parse(v.dateTime))))), { streams } = readStreams(usgs, new Date(last + 6e4)), w = readWeather(sky, sky.hourly.time[48].slice(0, 10));
  for (const s of Object.keys(model.gauges)) { const p = chance(model, facts(model, s, streams[s], w)); assert.ok(p >= 0 && p <= 1, s); }
});
test("the weather is asked for at the place the model was tested on", async () => {
  let url; const real = globalThis.fetch; globalThis.fetch = async (u) => { url = new URL(u); return { ok: true, json: async () => ({}) }; }; await fetchWeather(); globalThis.fetch = real;
  const saved = load("../data/raw/forecast_2025.json"), q = url.searchParams; near(+q.get("latitude"), saved.latitude, .02); near(+q.get("longitude"), saved.longitude, .02);
  assert.equal(q.get("temperature_unit"), "fahrenheit"); assert.equal(q.get("precipitation_unit"), "inch"); assert.equal(q.get("timezone"), "America/New_York");
});
test("old readings are stale, and lost flow only hides the chance", () => {
  assert.ok(readStreams(feed, new Date(+now + 13 * 36e5)).streams["01654000"].stale); assert.ok(!readStreams(feed, new Date(+now + 11 * 36e5)).streams["01654000"].stale);
  const iced = structuredClone(feed); iced.value.timeSeries[1].values[0].value.forEach((v) => (v.value = "-999999")); const s = readStreams(iced, now).streams["01654000"]; assert.equal(s.stale, false); assert.equal(s.flow, undefined);
  const bad = structuredClone(feed); bad.value.timeSeries[0].values[0].value.push({ dateTime: at(0), value: "-999999" }); assert.equal(readStreams(bad, now).streams["01654000"].now, 450);
});
test("the headline never says more than the readings support", () => {
  const ok = { name: "A", cl: 20, p: .01 }, high = { name: "B", cl: 90, p: .4 }, higher = { name: "C", cl: 90, p: .6 }, none = { name: "D", cl: null, p: null }, noChance = { name: "E", cl: 20, p: null }, over = { name: "F", cl: 231, p: .9 };
  assert.equal(headline([ok, ok]), "A salt spike is unlikely tomorrow"); assert.match(headline([ok, none]), /in the one stream we can read/); assert.match(headline([ok, ok, none]), /in the 2 streams we can read/);
  assert.match(headline([ok, high, higher]), /test C/); assert.match(headline([ok, over]), /1 of 2 streams is over/); assert.match(headline([none]), /No stream/);
  assert.equal(headline([noChance, noChance]), "All streams are under the salt limit now"); assert.match(headline([noChance, none]), /The one stream we can read/);
  assert.equal(LIMIT, 230); assert.equal(HIGH, .2);
});
test("chances are only given in the months the model learned from", () => { assert.deepEqual([1, 2, 3, 4, 10, 11, 12].map((m) => inSeason(`2027-${String(m).padStart(2, "0")}-15`)), [true, true, true, false, false, true, true]); });
test("chloride curve rises with conductivity and is close to a lab sample", () => {
  let last = 0; for (let sc = 100; sc < 13000; sc *= 1.3) { const c = chloride(sc, model.chloride); assert.ok(c > last); last = c; }
  assert.ok(Math.abs(chloride(6550, model.chloride) / 2180 - 1) < .15);
});
test("snow tomorrow raises the chance for a stream that is already salty", () => {
  const s = { median: 350, peak: 420, peak3: 420, flow: 20 }, p = (w) => chance(model, facts(model, "01654000", s, { tmin: 28, tmax: 40, snow: 0, snow3: 0, rain: 0, next_tmin: 30, next_tmax: 45, next_snow: 0, next_rain: 0, ...w }));
  assert.ok(p({ next_snow: 3, next_tmin: 25, next_tmax: 33, next_rain: .3 }) > 3 * p({}));
});
test("the replay gives the published score", () => {
  // the replay stores whole numbers, so a reading right at the limit can land on the other side
  const rows = Object.values(load("../site/replay.json")).flat().filter((r) => r[1] <= LIMIT), hit = rows.filter((r) => r[3] > LIMIT), warned = rows.filter((r) => r[2] >= HIGH);
  assert.ok(Math.abs(hit.length - score.spikes) <= 2, `${hit.length}`); assert.ok(Math.abs(warned.length - score.at_20_percent.alarms) <= 2, `${warned.length}`); assert.ok(Math.abs(warned.filter((r) => r[3] > LIMIT).length - score.at_20_percent.caught) <= 2);
  const top = [...rows].sort((a, b) => b[2] - a[2]).slice(0, score.alarms_each); assert.ok(Math.abs(top.filter((r) => r[3] > LIMIT).length - score.model_caught) <= 2);
});
test("every score printed on the page and in the README is the measured one", () => {
  const cells = (html, name) => [...html.matchAll(new RegExp(`${name}[^\\n]*?<td>(\\d+)</td><td>(?:<b>)?(\\d+)`, "g"))].map((m) => [+m[1], +m[2]])[0], page = text("../site/index.html").replaceAll("</tr>", "</tr>\n"), me = text("../README.md"), n = score.alarms_each;
  assert.deepEqual(cells(page, "SaltTrace</th>"), [n, score.model_caught]); assert.deepEqual(cells(page, "logistic regression\\)</th>"), [n, score.logistic_caught]); assert.deepEqual(cells(page, "snow tomorrow</th>"), [n, score.rule_caught]); assert.deepEqual(cells(page, "Today's salt level alone</th>"), [n, score.saltiest_today_caught]);
  const kit = (name) => Object.entries(strips["as planned"]).find(([k]) => k.startsWith(name))[1], sensors = kit("No model"), usual = kit("Salt Watch");
  for (const t of [page, me]) for (const s of [`${sensors.found_salty} of ${sensors.strips}`, `${usual.found_salty} of ${usual.strips}`, `out of ${score.spikes}`, `${score.at_20_percent.alarms} warnings`, `${Math.round(score.honest_chances.at(-1).happened * 100)}% of the time`, `${score.unlikely_days.days} days`]) assert.ok(t.includes(s), `missing "${s}"`);
  assert.ok(me.includes(`| SaltTrace | ${n} | **${score.model_caught}** |`)); assert.ok(me.includes(`| ${n} | ${score.rule_caught} |`));
});
test("storm scores are complete and in range", () => { assert.equal(storms.length, 131); assert.ok(storms.every((s) => s.rank > 0 && s.rank <= 1 && s.salt >= 0 && s.streams >= 1)); assert.equal(addDays("2026-12-31", 1), "2027-01-01"); });
test("strip advice follows the rule that was checked, and needs at least five sensors", () => {
  assert.match(stripAdvice([231, 231, 231, 231, 231]), /good day to test/); assert.match(stripAdvice([229, 229, 229, 229, 229]), /Save your strip/);
  assert.match(stripAdvice([5000, 40, 40, 40, 40, 40]), /averaged 89 mg/); assert.equal(stripAdvice([900, 900, 900, 900]), null); assert.equal(stripAdvice([]), null);
});
