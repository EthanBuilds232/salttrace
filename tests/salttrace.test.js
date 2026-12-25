import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chance, chanceFrom, chloride, facts } from "../site/model.js";
import { addDays, readForecast, readRecord, readStreams, weatherFacts } from "../site/feeds.js";
const load = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const model = load("../site/model.json"), storms = load("../site/storms.json"), usgs = load("./usgs.json"), grid = load("./grid.json");

test("the browser gives the same chances as Python on 200 real days", () => {
  for (const { x, p } of load("./parity.json")) assert.ok(Math.abs(chanceFrom(model, x) - p) < 1e-4);
});
test("chloride curve rises with conductivity and is close to lab samples", () => {
  let last = 0; for (let sc = 100; sc < 13000; sc *= 1.3) { const c = chloride(sc, model.chloride); assert.ok(c > last); last = c; }
  assert.ok(Math.abs(chloride(6550, model.chloride) / 2180 - 1) < .15);
});
test("every stream in the saved USGS reply is read", () => {
  const lastAt = Math.max(...usgs.value.timeSeries.flatMap((t) => t.values.flatMap((g) => g.value.map((v) => Date.parse(v.dateTime)))));
  const { streams } = readStreams(usgs, new Date(lastAt + 6e4));
  for (const s of Object.keys(model.gauges)) { assert.ok(streams[s]?.now > 0, s); assert.ok(streams[s].peak3 >= streams[s].peak); assert.ok(streams[s].peak >= streams[s].typical); }
});
test("old readings are marked stale instead of shown as live", () => {
  const { streams } = readStreams(usgs, new Date("2027-02-01T12:00:00Z"));
  assert.ok(Object.values(streams).every((s) => s.stale));
});
test("a bad sensor value is ignored", () => {
  const one = structuredClone(usgs); one.value.timeSeries = one.value.timeSeries.slice(0, 1); const v = one.value.timeSeries[0].values[0].value; v.push({ ...v.at(-1), value: "-999999" });
  const s = Object.values(readStreams(one, new Date("2027-01-01")).streams)[0]; assert.ok((s.now ?? s.flow) >= 0);
});
test("forecast is split by local day and converted", () => {
  const f = readForecast({ properties: { temperature: { values: [{ validTime: "2027-01-10T05:00:00+00:00/PT24H", value: 0 }] }, quantitativePrecipitation: { values: [{ validTime: "2027-01-10T17:00:00+00:00/PT6H", value: 25.4 }] }, snowfallAmount: { values: [{ validTime: "2027-01-11T02:00:00+00:00/PT6H", value: 60.96 }] } } }, "2027-01-10");
  assert.equal(f.tmin, 32); assert.ok(Math.abs(f.rain - 1) < 1e-9); assert.ok(Math.abs(f.snow - 1.2) < 1e-9); // 3 of the 6 snow hours fall before midnight
  assert.equal(readForecast(grid, "2031-01-01"), null);
});
test("record handles trace and missing", () => {
  const r = readRecord({ data: [["2027-01-01", "20", "30", "T", "M", "0"]] })["2027-01-01"]; assert.equal(r.snow, 0); assert.ok(Number.isNaN(r.rain));
});
test("snow tomorrow after a salty day raises the chance", () => {
  const wx = { tmin: 28, tmax: 40, snow: 0, snow3: 0, rain: 0, depth: 0, ice: 0, next_tmin: 30, next_tmax: 45, next_snow: 0, next_rain: 0 };
  const s = { typical: 350, peak: 420, peak3: 420, flow: 20 }, p = (w) => chance(model, facts(model, "01654000", s, { ...wx, ...w }));
  assert.ok(p({ next_snow: 3, next_tmin: 25, next_tmax: 33, next_rain: .3 }) > 3 * p({}));
});
test("missing facts throw instead of guessing", () => { assert.throws(() => chance(model, {}), /missing/); });
test("weather inputs line up with what the model expects", () => {
  const w = weatherFacts({ "2027-01-09": { snow: 2, depth: 1 } }, (d) => ({ tmin: 20, tmax: 30, rain: 0, snow: d === "2027-01-10" ? 1 : 0 }), "2027-01-10");
  assert.equal(w.snow3, 3); assert.equal(w.depth, 1); assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  for (const c of model.columns.filter((c) => !c.startsWith("at_") && !c.startsWith("log_"))) assert.ok(Number.isFinite(w[c]), c);
});
test("storm scores are complete and in range", () => { assert.equal(storms.length, 131); assert.ok(storms.every((s) => s.rank > 0 && s.rank <= 1 && s.salt >= 0 && s.streams >= 1)); });

test("the replay matches the published score: 71 spikes on days that were still fine", () => {
  const rows = Object.values(load("../site/replay.json")).flat().filter((r) => r[1] <= 230), spikes = rows.filter((r) => r[3] > 230).length;
  assert.ok(Math.abs(spikes - 71) <= 1, `${spikes}`); // whole-number rounding can move one reading across the line
});
