// Filling a text's placeholders ({pm}, {gov}, {opp}, {paper}, {owner}, and any extras) from the
// game state, for one outlet. How the government is named comes from the world's [phrases].

/** The government as a phrase: "the Commonweal government", "the Steadfast–Hearth coalition". */
export function govName(W, st) {
  const g = st.gov;
  if (g.kind === 'junta') return W.junta.name;
  if (g.kind === 'coalition') return W.phrases.coalition.replace('{parties}', g.parties.map((p) => W.parties[p].name).join(W.phrases.joiner));
  return W.phrases.government.replace('{party}', W.parties[g.parties[0]].name);
}

/** The prime minister's surname (or the general's). */
export function pmName(W, st) {
  return st.gov.kind === 'junta' ? W.junta.pm : W.parties[st.gov.parties[0]].pm;
}

/** The largest party outside the government, by the last vote. */
export function oppName(W, st) {
  let best = null;
  for (const [p, share] of Object.entries(st.votes || {})) {
    if (st.gov.kind !== 'junta' && st.gov.parties.includes(p)) continue;
    if (!best || share > best[1]) best = [p, share];
  }
  return best ? W.parties[best[0]].name : W.phrases.opposition;
}

export function placeholders(W, st, desk) {
  return {
    pm: pmName(W, st),
    gov: govName(W, st),
    opp: oppName(W, st),
    paper: desk ? W.papers[desk.paper].name : '',
    owner: desk ? W.owners[desk.owner.id].name : '',
  };
}

const titleRe = new Map();
function pmTitle(W) {
  if (!titleRe.has(W.phrases.pmTitle)) {
    const words = W.phrases.pmTitle.split(/\s+/).map((w) => `[${w[0].toUpperCase()}${w[0].toLowerCase()}]${w.slice(1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
    titleRe.set(W.phrases.pmTitle, new RegExp(`\\b${words.join(' ')} \\{pm\\}`, 'g'));
  }
  return titleRe.get(W.phrases.pmTitle);
}

/** A text with its placeholders filled; a phrase that starts a sentence gets a capital. */
export function fill(W, st, desk, text, extra = {}) {
  if (typeof text !== 'string') return '';
  const vals = { ...placeholders(W, st, desk), ...extra };
  if (st.gov.kind === 'junta') text = text.replace(pmTitle(W), `${W.phrases.juntaTitle} {pm}`);
  return text.replace(/\{(\w+)\}/g, (m, k, at, whole) => {
    if (!(k in vals)) return m;
    const v = String(vals[k]);
    const before = whole.slice(0, at).trimEnd();
    return before === '' || /[.!?:"“]$/.test(before) ? v.charAt(0).toUpperCase() + v.slice(1) : v;
  });
}
