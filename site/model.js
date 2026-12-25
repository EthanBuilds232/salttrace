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
  if (likely.length) return `Tomorrow is a good day to test ${likely.reduce((a, b) => (b.p > a.p ? b : a)).name}`;
  if (judged.length === rows.length) return "A salt spike is unlikely tomorrow";
  if (judged.length) return `A salt spike is unlikely tomorrow in the ${judged.length === 1 ? "one stream" : `${judged.length} streams`} we can read`;
  return known.length === rows.length ? "All streams are under the salt limit now" : `${known.length === 1 ? "The one stream" : `The ${known.length} streams`} we can read ${known.length === 1 ? "is" : "are"} under the salt limit now`;
}

/**
 * What to do with a test strip on a stream that has no sensor. Go when the highest readings of the last day, averaged
 * over the sensors (on a log scale, so one very salty stream can't decide alone), pass the limit. Checked in salt/strips.py.
 */
export function stripAdvice(peaks) {
  if (peaks.length < 5) return null;  // too few sensors to speak for the area
  const mean = Math.exp(peaks.reduce((s, v) => s + Math.log(v), 0) / peaks.length), n = Math.round(mean);
  return mean > LIMIT ? `Tomorrow is a good day to test. The sensors here averaged ${n} mg/L at their highest today, which is over the limit of ${LIMIT}.`
    : `Save your strip for a saltier day. The sensors here averaged ${n} mg/L at their highest today. Go when that passes ${LIMIT}.`;
}
