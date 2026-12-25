import { chance, chloride, facts } from "./model.js";
import { fetchForecast, fetchRecord, fetchStreams, readForecast, readRecord, readStreams, weatherFacts } from "./feeds.js";
const $ = (s) => document.querySelector(s), LIMIT = 230;
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const niceDate = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
const [model, storms, past] = await Promise.all(["model.json", "storms.json", "replay.json"].map((f) => fetch(f).then((r) => r.json())));

async function live() {
  const sites = Object.keys(model.gauges), body = $("#streams tbody");
  let data;
  try { data = readStreams(await fetchStreams(sites)); }
  catch { $("#answer").textContent = "The stream sensors can't be reached right now"; $("#status").textContent = "Try again in a few minutes. The storm history below still works."; $("#streams").hidden = true; return; }
  let weather = null;
  try { const [grid, rec] = await Promise.all([fetchForecast(), fetchRecord(data.today)]); weather = weatherFacts(readRecord(rec), (d) => readForecast(grid, d), data.today); }
  catch { $("#status").textContent = "The weather forecast can't be reached, so there are no chances for tomorrow yet."; }
  const rows = sites.map((s) => {
    const r = data.streams[s]; if (!r || r.stale) return { s, name: model.gauges[s] };
    const cl = chloride(r.now, model.chloride);
    return { s, name: model.gauges[s], cl, at: r.at, over: cl > LIMIT, p: weather ? chance(model, facts(model, s, r, weather)) : null };
  }).sort((a, b) => (b.p ?? -1) - (a.p ?? -1) || (b.cl ?? -1) - (a.cl ?? -1));
  body.replaceChildren(...rows.map((r) => {
    const now = el("td"), next = el("td");
    if (r.cl == null) { now.textContent = "No recent reading"; next.textContent = "Unknown"; }
    else {
      const m = el("div", { className: "meter" }), i = el("i"), b = el("b"); i.style.width = Math.min(100, r.cl / 460 * 100) + "%"; b.style.left = "50%"; m.append(i, b); m.setAttribute("aria-hidden", "true");
      now.append(`${Math.round(r.cl)} mg/L`, ...(r.over ? [" ", el("span", { className: "over", textContent: "over the limit" })] : []), m);
      next.textContent = r.p == null ? "Unknown" : r.p < .01 ? "Under 1%" : `${Math.round(r.p * 100)}%`;
    }
    return el("tr", {}, el("th", { scope: "row", textContent: r.name }), now, next);
  }));
  const known = rows.filter((r) => r.cl != null), over = known.filter((r) => r.over), likely = known.filter((r) => r.p >= .2);
  $("#answer").textContent = !known.length ? "No stream has sent a reading in the last 12 hours"
    : over.length ? `${over.length} of ${known.length} streams ${over.length === 1 ? "is" : "are"} over the salt limit now`
    : likely.length ? `Tomorrow is a good day to test ${likely[0].name}` : weather ? "No salt spikes expected tomorrow" : "All streams are under the salt limit now";
  if (known.length && weather) $("#status").textContent = `Last reading ${new Date(Math.max(...known.map((r) => +r.at))).toLocaleString("en-US", { weekday: "long", hour: "numeric", minute: "2-digit" })}.`;
}

const days = Object.keys(past), names = Object.values(model.gauges);
function show(day) {
  const i = days.indexOf(day), v = $("#verdict"); $("#replay").hidden = i < 0; $("#back").disabled = i === 0; $("#next").disabled = i === days.length - 1;
  if (i < 0) { v.textContent = "There is no saved day for that date. The replay covers November to March, from January 2024."; return; }
  $("#day").value = day;
  const cell = (x) => el("td", x > LIMIT ? { className: "over", textContent: `${x} mg/L, over` } : { textContent: `${x} mg/L` });
  const rows = [...past[day]].sort((a, b) => b[2] - a[2]);
  $("#replay tbody").replaceChildren(...rows.map(([s, now, p, then]) => el("tr", {}, el("th", { scope: "row", textContent: names[s] }), cell(now), el("td", { textContent: p < .01 ? "Under 1%" : `${Math.round(p * 100)}%` }), cell(then))));
  const fine = rows.filter((r) => r[1] <= LIMIT), went = fine.filter((r) => r[3] > LIMIT), warned = went.filter((r) => r[2] >= .2), wrong = fine.filter((r) => r[2] >= .2 && r[3] <= LIMIT);
  const n = (k) => `${k} ${k === 1 ? "stream" : "streams"}`;
  v.textContent = !fine.length ? "Every stream was already over the limit."
    : went.length ? `${n(went.length)} went over the limit the next day. SaltTrace gave ${warned.length === went.length ? "all of them" : warned.length || "none of them"} a chance of 20% or more.`
    : wrong.length ? `False alarm. It gave ${n(wrong.length)} a chance of 20% or more, and none went over.` : "No new stream went over the limit the next day, and it gave none a high chance.";
}
$("#day").min = days[0]; $("#day").max = days.at(-1);
$("#day").onchange = (e) => show(e.target.value);
$("#back").onclick = () => show(days[Math.max(0, days.indexOf($("#day").value) - 1)]);
$("#next").onclick = () => show(days[Math.min(days.length - 1, days.indexOf($("#day").value) + 1)]);
// open on the day with the most new spikes, whether or not they were predicted
show(days.reduce((b, d) => { const k = (x) => past[x].filter((r) => r[1] <= LIMIT && r[3] > LIMIT).length; return k(d) > k(b) ? d : b; }, days[0]));

// on a phone the drawing is narrower, so the same text size stays readable
const small = matchMedia("(max-width:560px)").matches, W = small ? 360 : 720, H = small ? 330 : 380, M = { l: 62, r: 16, t: 34, b: 46 }, maxX = Math.ceil(Math.max(...storms.map((s) => s.snow)) / 5) * 5, maxY = Math.ceil(Math.max(...storms.map((s) => s.salt)) / 1e4) * 1e4;
const X = (v) => M.l + Math.sqrt(v / maxX) * (W - M.l - M.r), Y = (v) => H - M.b - (v / maxY) * (H - M.t - M.b);
const ns = (t, a, text) => { const n = document.createElementNS("http://www.w3.org/2000/svg", t); for (const k in a) n.setAttribute(k, a[k]); if (text != null) n.textContent = text; return n; };
function chart() {
  const svg = $("#chart"), step = maxY / 3; svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  for (let v = 0; v <= maxY; v += step) svg.append(ns("line", { class: "grid", x1: M.l, x2: W - M.r, y1: Y(v), y2: Y(v) }), ns("text", { x: M.l - 8, y: Y(v) + 4, "text-anchor": "end" }, v.toLocaleString()));
  for (const v of (small ? [0, 1, 5, 10, 30] : [0, 1, 3, 5, 10, 20, 30]).filter((v) => v <= maxX)) svg.append(ns("text", { x: X(v), y: H - M.b + 19, "text-anchor": "middle" }, v));
  svg.append(ns("text", { x: (M.l + W) / 2, y: H - 6, "text-anchor": "middle" }, "Snow at Dulles, inches"), ns("text", { x: 0, y: 14 }, "Salt washed off, lb per square mile"));
  const dots = storms.map((s, i) => svg.appendChild(ns("circle", { class: "dot", cx: X(s.snow), cy: Y(s.salt), r: 5, id: "d" + i })));
  storms.forEach((s, i) => { const h = ns("circle", { class: "hit", cx: X(s.snow), cy: Y(s.salt), r: 12 }); h.onpointerenter = () => tip(i); h.onpointerleave = () => ($("#tip").hidden = true); h.onclick = () => choose(i); svg.append(h); });
  return dots;
}
function tip(i) { const s = storms[i], t = $("#tip"), k = $("#chart").getBoundingClientRect().width / W; t.textContent = `${niceDate(s.date)}: ${s.salt.toLocaleString()} lb, ${s.snow} in of snow`; t.hidden = false; t.style.left = Math.max(130, Math.min(W * k - 130, X(s.snow) * k)) + "px"; t.style.top = Y(s.salt) * k + "px"; }
const dots = chart();
function choose(i) {
  dots.forEach((d, j) => d.classList.toggle("on", i === j)); dots[i].setAttribute("r", 8); dots.forEach((d, j) => j !== i && d.setAttribute("r", 5));
  const s = storms[i], share = Math.round(s.rank * 100), more = s.rank >= .67 ? "more salt than usual" : s.rank <= .33 ? "less salt than usual" : "about the usual amount of salt";
  $("#pick").value = i; $("#storm").textContent = `The storm that began ${niceDate(s.date)} brought ${s.snow} inches of snow and left about ${s.salt.toLocaleString()} pounds of salt per square mile. That is ${more} for its weather (above ${share}% of storms).`;
}
$("#pick").append(...storms.map((s, i) => el("option", { value: i, textContent: `${niceDate(s.date)}, ${s.snow} in` })).reverse());
$("#pick").onchange = (e) => choose(+e.target.value);
$("#all tbody").append(...storms.map((s) => el("tr", {}, el("td", { textContent: niceDate(s.date) }), el("td", { textContent: s.snow }), el("td", { textContent: s.salt.toLocaleString() }), el("td", { textContent: `${Math.round(s.rank * 100)}%` }))).reverse());
choose(storms.reduce((b, s, i) => (s.salt > storms[b].salt ? i : b), 0));
live();
