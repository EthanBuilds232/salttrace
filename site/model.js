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
  const peak = chloride(stream.peak, model.chloride), peak3 = chloride(stream.peak3, model.chloride);
  const out = { log_cl: Math.log(chloride(stream.typical, model.chloride)), log_peak: Math.log(peak), log_peak3: Math.log(peak3),
    log_flow: Math.log(Math.max(.01, stream.flow)), ...weather };
  for (const s of Object.keys(model.gauges)) out["at_" + s] = s === site ? 1 : 0;
  return out;
}
