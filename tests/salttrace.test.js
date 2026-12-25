import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { HIGH, LIMIT, chance, chanceFrom, chloride, facts, headline, inSeason, live, percent, stripAdvice } from "../site/model.js";
import { addDays, fetchStreams, fetchWeather, readStreams, readWeather } from "../site/feeds.js";
const text = (p) => readFileSync(new URL(p, import.meta.url), "utf8"), load = (p) => JSON.parse(text(p));
const model = load("../site/model.json"), storms = load("../site/storms.json"), usgs = load("./usgs.json"), sky = load("./weather.json"), score = load("../results/forecast.json"), strips = load("../results/strips.json"), timing = load("../results/timing.json"), early = load("../results/early.json"), unknown = load("../results/unknown.json");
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
/** Runs `work` with a stand-in for the network. `answers` is one entry per request: an error to throw, or the reply. */
async function pretend(answers, work) {
  const real = globalThis.fetch, asked = []; globalThis.fetch = async (u) => { const a = answers[asked.push(new URL(u)) - 1]; if (a instanceof Error) throw a; return a; };
  try { return { value: await work(), asked }; } catch (error) { return { error, asked }; } finally { globalThis.fetch = real; }
}
const good = { ok: true, json: async () => ({ fine: 1 }) };
test("the feeds are asked for the right place, days and measurements", async () => {
  const w = (await pretend([good], fetchWeather)).asked[0].searchParams, saved = load("../data/raw/forecast_2025.json"); near(+w.get("latitude"), saved.latitude, .02); near(+w.get("longitude"), saved.longitude, .02);
  assert.deepEqual(["temperature_unit", "precipitation_unit", "timezone", "past_days", "forecast_days", "hourly"].map((k) => w.get(k)), ["fahrenheit", "inch", "America/New_York", "2", "2", "temperature_2m,precipitation,snowfall"]);
  const s = (await pretend([good], () => fetchStreams(["1", "2"]))).asked[0].searchParams; assert.deepEqual(["sites", "parameterCd", "period"].map((k) => s.get(k)), ["1,2", "00095,00060", "P4D"]); // three days back from a reading up to 12 hours old
});
test("a failed request is tried once more, then reported", async () => {
  const bad = new Error("timeout"), down = { ok: false, status: 503 };
  for (const first of [bad, down]) { const r = await pretend([first, good], fetchWeather); assert.deepEqual(r.value, { fine: 1 }); assert.equal(r.asked.length, 2); }
  const r = await pretend([bad, down, good], () => fetchStreams(["1"])); assert.match(r.error.message, /503/); assert.equal(r.asked.length, 2);
});
test("old readings are stale, and lost flow only hides the chance", () => {
  assert.ok(readStreams(feed, new Date(+now + 13 * 36e5)).streams["01654000"].stale); assert.ok(!readStreams(feed, new Date(+now + 11 * 36e5)).streams["01654000"].stale);
  const iced = structuredClone(feed); iced.value.timeSeries[1].values[0].value.forEach((v) => (v.value = "-999999")); const s = readStreams(iced, now).streams["01654000"]; assert.equal(s.stale, false); assert.equal(s.flow, undefined);
  const bad = structuredClone(feed); bad.value.timeSeries[0].values[0].value.push({ dateTime: at(0), value: "-999999" }); assert.equal(readStreams(bad, now).streams["01654000"].now, 450);
});
test("the headline never says more than the readings support, and never tells you to test", () => {
  const ok = { name: "A", cl: 20, p: .01 }, high = { name: "B", cl: 90, p: .4 }, higher = { name: "C", cl: 90, p: .6 }, none = { name: "D", cl: null, p: null }, noChance = { name: "E", cl: 20, p: null }, over = { name: "F", cl: 231, p: .9 };
  assert.equal(headline([ok, ok]), "A salt spike is unlikely tomorrow"); assert.match(headline([ok, none]), /in the one stream we can read/); assert.match(headline([ok, ok, none]), /in the 2 streams we can read/);
  for (const rows of [[ok, high], [high, ok]]) assert.equal(headline(rows), "B may go over the salt limit tomorrow"); assert.equal(headline([ok, high, higher]), "2 streams may go over the salt limit tomorrow"); assert.match(headline([ok, over]), /1 of 2 streams is over/); assert.match(headline([none]), /No stream/);
  assert.equal(headline([noChance, noChance]), "All streams are under the salt limit now"); assert.match(headline([noChance, none]), /The one stream we can read/);
  for (const rows of [[ok], [high], [ok, higher], [over], [none], [noChance]]) assert.doesNotMatch(headline(rows), /test|strip/); // only the strip section gives that advice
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
test("blank and impossible readings are dropped, not shown as clean water", () => {
  for (const value of ["", null, "  ", "0", "8", "99999", "-999999", "Ice"]) {
    const f = structuredClone(feed); f.value.timeSeries[0].values[0].value.push({ dateTime: at(0), value }); const s = readStreams(f, now).streams["01654000"]; assert.deepEqual([s.now, s.peak, s.peak3], [450, 900, 1500], JSON.stringify(value));
  }
  const blank = structuredClone(feed); blank.value.timeSeries[1].values[0].value.forEach((v) => (v.value = "")); assert.equal(readStreams(blank, now).streams["01654000"].flow, undefined);
});
test("flow from an earlier day is not used", () => { const f = structuredClone(feed); f.value.timeSeries[1].values[0].value = [{ dateTime: at(25), value: "30" }]; assert.equal(readStreams(f, now).streams["01654000"].flow, undefined); });
test("the top of the page uses fresh streams only, and today's peak for the strips", () => {
  const names = Object.keys(model.gauges), sc = (mgl) => { let v = 100; while (chloride(v, model.chloride) < mgl) v += 1; return v; }, w = readWeather(hours(week), "2027-01-10");
  const calm = { now: sc(50), median: sc(50), peak: sc(300), peak3: sc(300), flow: 10, at: now, stale: false }, old = { ...calm, now: sc(2000), peak: sc(5000), stale: true };
  const data = { today: "2027-01-10", streams: Object.fromEntries(names.map((s, i) => [s, i < 5 ? calm : i === 5 ? old : undefined])) }, r = live(model, data, w);
  assert.equal(r.rows.length, 7); assert.equal(r.rows.filter((x) => x.cl == null && x.p == null).length, 2); assert.ok(r.rows.every((x) => x.cl == null || Math.abs(x.cl - 50) < 1)); assert.match(r.advice, /good day to use a strip.*averaged 30[01] mg/);
  assert.match(live(model, { ...data, streams: { ...data.streams, [names[0]]: old } }, w).advice, /Fewer than five/);
  const spring = live(model, { ...data, today: "2027-04-10" }, w); assert.ok(spring.rows.every((x) => x.p == null)); assert.equal(spring.advice, null); assert.equal(spring.season, false);
  const noSky = live(model, data, null); assert.ok(noSky.rows.every((x) => x.p == null)); assert.match(noSky.advice, /good day/); assert.equal(noSky.rows.filter((x) => x.cl != null).length, 5);
  const wet = Object.fromEntries(names.map((s) => [s, { ...calm, now: sc(150), median: sc(150), peak: sc(190), peak3: sc(190) }])), soon = live(model, { ...data, streams: wet }, { ...w, snow: 0, next_snow: 4, next_tmin: 25, next_tmax: 33 }); assert.match(soon.headline, /may go over/); assert.match(soon.advice, /A spike may be coming, but/);
  const p = r.rows.map((x) => x.p ?? -1); assert.deepEqual(p, [...p].sort((a, b) => b - a));
});
test("chances are printed as they are", () => assert.deepEqual([null, 0, .009, .01, .204, .5, .99, .996].map(percent), ["Unknown", "Under 1%", "Under 1%", "1%", "20%", "50%", "99%", "Over 99%"]));
test("the browser's chloride matches Python's on every day of the replay", () => {
  const past = load("../site/replay.json"), names = Object.keys(model.gauges); let seen = 0;
  names.forEach((s, k) => {
    const lines = text(`../data/raw/usgs_${s}_00095.rdb`).split("\n").filter((l) => l && !l.startsWith("#")).map((l) => l.split("\t")), day = lines[0].indexOf("datetime"), high = lines[0].findIndex((c) => c.endsWith("_00095_00001")), peak = new Map(lines.slice(2).map((l) => [l[day], parseFloat(l[high])]));
    for (const [d, rows] of Object.entries(past)) { const r = rows.find((x) => x[0] === k); if (r) { seen++; near(Math.round(chloride(peak.get(d), model.chloride)), r[1], 1.01); } }
  });
  assert.ok(seen > 2500, `${seen}`);
});
test("the replay gives the published score", () => {
  // the replay stores whole numbers, so a reading right at the limit can land on the other side
  const rows = Object.values(load("../site/replay.json")).flat().filter((r) => r[1] <= LIMIT), hit = rows.filter((r) => r[3] > LIMIT), warned = rows.filter((r) => r[2] >= HIGH);
  assert.ok(Math.abs(hit.length - score.spikes) <= 2, `${hit.length}`); assert.ok(Math.abs(warned.length - score.at_20_percent.alarms) <= 2, `${warned.length}`); assert.ok(Math.abs(warned.filter((r) => r[3] > LIMIT).length - score.at_20_percent.caught) <= 2);
  const top = [...rows].sort((a, b) => b[2] - a[2]).slice(0, score.alarms_each); assert.ok(Math.abs(top.filter((r) => r[3] > LIMIT).length - score.model_caught) <= 2);
});
test("the scores printed on the page and in the README are the measured ones", () => {
  const n = score.alarms_each, all = score.spikes, kit = (k) => { const v = Object.entries(strips["as planned"]).find(([name]) => name.startsWith(k))[1]; return [`${v.found_salty} of ${v.strips}`, `${v.salty_all_day} of ${v.strips}`]; }, when = (k) => `${timing[k].found_salty} of ${timing[k].strips}`;
  const [sensors, sensorsLong] = kit("No model"), [usual, usualLong] = kit("Salt Watch"), inch = when("Salt Watch, an inch of snow"), rows = [["SaltTrace", score.model_caught], ["ogistic regression", score.logistic_caught], ["level alone", score.saltiest_today_caught], ["snow tomorrow", score.rule_caught]];
  const said = Math.round(score.honest_chances.at(-1).happened * 100), [low, high] = timing["Salt Watch, our reading"].points_behind_the_sensors_95, tuned = strips.tuned["SaltTrace: average chance at the other streams"], late = early["readings a day older"].caught, other = Object.entries(timing).filter(([k]) => k.startsWith("Salt Watch")).map(([k, v]) => [v.found_salty / v.strips, when(k)]).sort((a, b) => a[0] - b[0]);
  assert.deepEqual([early["late evening"].caught, when("sensors"), when("Salt Watch, our reading")], [score.model_caught, sensors, usual]); assert.ok(timing["Salt Watch, an inch of snow"].points_behind_the_sensors_95[0] < 0);
  const page = text("../site/index.html").replace(/<[^>]+>/g, " ").replace(/\s+/g, " "), me = text("../README.md").replace(/\*\*/g, "").replace(/\s+/g, " "), has = (t, list) => { for (const s of list) assert.ok(t.includes(s), `missing "${s}"`); };
  has(page, [`out of ${all}`, `over the limit at some point on ${sensors.replace(" of ", " of the ")} days it picked. On ${sensorsLong.split(" ")[0]} of them`, `${usual} days were over`, `inch of snow first got ${inch}`, `SaltTrace gave ${score.at_20_percent.alarms} warnings and caught ${score.at_20_percent.caught}.`, `caught ${late} instead of ${score.model_caught}`, `over ${said}% of the time`, `On ${score.unlikely_days.days} days it would have said a spike was unlikely everywhere, and ${score.unlikely_days.followed_by_a_spike} of those`]);
  has(me, [`out of ${all}`, `${score.at_20_percent.alarms} warnings, ${score.at_20_percent.caught} caught`, `${score.cutoff_from_training.alarms} warnings, ${score.cutoff_from_training.caught} caught`, `on ${score.unlikely_days.days} days it would have said a spike was unlikely everywhere. On ${score.unlikely_days.followed_by_a_spike} of them`, `catches ${unknown.model_caught} of ${unknown.spikes} spikes and the rule ${unknown.rule_caught}`, `catches ${late} of ${all} instead of ${score.model_caught}`,
    `over the limit | ${sensors} |`, `20% or more | ${kit("SaltTrace")[0]} |`, `earlier winters (${tuned.line * 100}%) | ${tuned["since 2024"].found_salty} of ${tuned["since 2024"].strips} |`, `Salt Watch's advice | ${usual} |`, `an inch of snow | ${inch} |`, `Third Saturday of the month | ${kit("Third Saturday")[0]} |`, `first plan found ${sensorsLong} and the Salt Watch timing ${usualLong}`, `from ${other[0][1]} to ${other.at(-1)[1]}`,
    `The ${strips["as planned"]["No model: the other sensors average over the limit today"].strips} strips fall on ${timing.sensors.separate_days} separate days, and the ${timing["Salt Watch, our reading"].strips} on ${timing["Salt Watch, our reading"].separate_days}`, `from ${low} to ${high} points`, `first plan finds ${when("sensors, readings a day older")}`, `goes over ${said}% of the time`, `${storms.length} storms since 2007`]);
  const cells = (t, name) => t.match(new RegExp(`${name}[^\\d]*(\\d+)[ |]+(\\d+)`))?.slice(1).map(Number), table = (t) => t.slice(t.indexOf("Spikes caught, out of") < 0 ? t.indexOf("spikes caught, out of") : t.indexOf("Spikes caught, out of")).replace(/out of \d+/, "");
  for (const t of [page, me]) for (const [name, caught] of rows) assert.deepEqual(cells(table(t), name), [n, caught], name);
});
test("storm scores are complete and in range", () => { assert.equal(storms.length, 131); assert.ok(storms.every((s) => s.rank > 0 && s.rank <= 1 && s.salt >= 0 && s.streams >= 1)); assert.equal(addDays("2026-12-31", 1), "2027-01-01"); });
test("strip advice follows the rule that was checked, and needs at least five sensors", () => {
  assert.match(stripAdvice([231, 231, 231, 231, 231]), /good day to use a strip/); assert.match(stripAdvice([229, 229, 229, 229, 229]), /Save your strip for now.*Go when this passes 230/); assert.match(stripAdvice([90, 90, 90, 90, 90], true), /A spike may be coming, but .*waiting until this passed 230/);
  const kit = (k) => { const v = Object.entries(strips["as planned"]).find(([name]) => name.startsWith(k))[1]; return v.found_salty / v.strips; }; assert.ok(kit("No model") > kit("SaltTrace")); // what that sentence claims
  assert.match(stripAdvice([5000, 40, 40, 40, 40, 40]), /averaged 89 mg/); for (const few of [[900, 900, 900, 900], []]) assert.match(stripAdvice(few), /no advice/);
});
