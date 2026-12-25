export const LIMIT = 230;  // mg/L of chloride, the EPA level for long exposure
export const HIGH = .2;    // a chance this big or bigger counts as a warning

// Turns conductivity into chloride, and today's facts into a chance for tomorrow. Same math as salt/forecast.py.

export function chloride(sc, curve) {
  const x = Math.log(Math.max(60, sc));
  return Math.exp(curve[0] + curve[1] * x + curve[2] * x * x);
}

export function chance(model, facts) {
  const x = model.columns.map((c) => { const v = facts[c]; if (!Number.isFinite(v)) throw new Error(`missing ${c}`); return v; });
  return chanceFrom(model, x);
}

export function chanceFrom(model, x) {
  let sum = model.start;
  for (const tree of model.trees) {
    let n = tree[0];
    while (!n[0]) n = tree[x[n[1]] <= n[2] ? n[3] : n[4]];
    sum += n[1];
  }
  return 1 / (1 + Math.exp(-sum));
}

/** Everything the model needs about one stream today. */
export function facts(model, site, stream, weather) {
  const mgl = (sc) => Math.log(chloride(sc, model.chloride));
  const out = { log_cl: mgl(stream.median), log_peak: mgl(stream.peak), log_peak3: mgl(stream.peak3), log_flow: Math.log(Math.max(.01, stream.flow)), ...weather };
  for (const s of Object.keys(model.gauges)) out["at_" + s] = s === site ? 1 : 0;
  return out;
}

/** The model learned from November to March only. */
export const inSeason = (iso) => [11, 12, 1, 2, 3].includes(Number(iso.slice(5, 7)));

/** The one-line answer at the top of the page. It never says more than the readings support. */
export function headline(rows) {
  const known = rows.filter((r) => r.cl != null), over = known.filter((r) => r.cl > LIMIT), likely = known.filter((r) => r.p >= HIGH), judged = known.filter((r) => r.p != null);
  if (!known.length) return "No stream has sent a reading in the last 12 hours";
  if (over.length) return `${over.length} of ${known.length} streams ${over.length === 1 ? "is" : "are"} over the salt limit now`;
  if (likely.length) return `${likely.length === 1 ? likely[0].name : `${likely.length} streams`} may go over the salt limit tomorrow`;
  if (judged.length === rows.length) return "A salt spike is unlikely tomorrow";
  if (judged.length) return `A salt spike is unlikely tomorrow in the ${judged.length === 1 ? "one stream" : `${judged.length} streams`} we can read`;
  return known.length === rows.length ? "All streams are under the salt limit now" : `${known.length === 1 ? "The one stream" : `The ${known.length} streams`} we can read ${known.length === 1 ? "is" : "are"} under the salt limit now`;
}

/**
 * What to do with a test strip on a stream that has no sensor. Go when the highest readings of the last day, averaged
 * over the sensors (on a log scale, so one very salty stream can't decide alone), pass the limit. Checked in salt/strips.py. `coming`: a chance at the top of the page is high, so say why waiting is still better.
 */
export function stripAdvice(peaks, coming = false) {
  if (peaks.length < 5) return "Fewer than five sensors have a recent reading, so there is no advice on test strips today.";
  const mean = Math.exp(peaks.reduce((s, v) => s + Math.log(v), 0) / peaks.length), n = Math.round(mean);
  return mean > LIMIT ? `Tomorrow is a good day to use a strip. The sensors here averaged ${n} mg/L at their highest in the last day, which is over the limit of ${LIMIT}.`
    : `Save your strip for now. The sensors here averaged ${n} mg/L at their highest in the last day. ${coming ? `A spike may be coming, but on past winters, waiting until this passed ${LIMIT} found salt more often.` : `Go when this passes ${LIMIT}.`}`;
}

export const percent = (p) => (p == null ? "Unknown" : p < .01 ? "Under 1%" : p > .99 ? "Over 99%" : `${Math.round(p * 100)}%`);

/** Everything the top of the page says, worked out from the two feeds. A stream with old readings shows none and counts for nothing. */
export function live(model, data, weather) {
  const sites = Object.keys(model.gauges), season = inSeason(data.today), fresh = (s) => (data.streams[s] && !data.streams[s].stale ? data.streams[s] : null);
  const rows = sites.map((s) => {
    const r = fresh(s), name = model.gauges[s]; if (!r) return { name, cl: null, p: null };
    return { name, cl: chloride(r.now, model.chloride), at: r.at, p: season && weather && r.flow >= 0 ? chance(model, facts(model, s, r, weather)) : null };
  }).sort((a, b) => (b.p ?? -1) - (a.p ?? -1) || (b.cl ?? -1) - (a.cl ?? -1));
  return { season, rows, headline: headline(rows), advice: season ? stripAdvice(sites.map(fresh).filter(Boolean).map((r) => chloride(r.peak, model.chloride)), rows.some((r) => r.p >= HIGH)) : null };
}
