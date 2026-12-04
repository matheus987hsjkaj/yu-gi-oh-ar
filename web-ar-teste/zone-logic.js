/* Decisão de "carta apareceu / carta saiu" por casa, com confiança e histerese (v1.18). Função pura: sem DOM, sem worker.
 * - Pose duvidosa (não medida / poucos pontos): as casas NÃO são lidas; nada muda (perder o campo não é tirar a carta).
 * - Aparecer: 2 leituras paradas e 0,25 s. Sumir (casa com monstro lendo vazia): 4 leituras paradas e 0,8 s.
 * - Várias casas ocupadas lendo vazia no mesmo quadro (≥ 3 e ≥ 60%) = visão perdida/coberta: não conta como retirada. */
"use strict";
var ZoneLogic = (function () {
  const P = { STILL_MAX: 14, APPEAR_MS: 250, APPEAR_READS: 2, REMOVE_MS: 800, REMOVE_READS: 4, TRUST_INLIERS: 20 };
  const poseTrusted = (m) => !m.held && (m.inliers == null || m.inliers >= P.TRUST_INLIERS);
  /** track: {k: {state, pend, n, pendT, mot, emptyN, goneN}}; obs/mot: leituras do quadro (casa ausente = sem leitura);
   *  summon(k): casa que recebe monstro. Devolve { skipped, massEmpty, changes: [{k, old, now}] }. */
  function step(track, m, now, summon, st) {
    if (!poseTrusted(m)) { st.bad = true; return { skipped: true, massEmpty: false, changes: [] }; }
    if (st.bad) { st.bad = false; for (const t of Object.values(track)) { t.pend = null; t.n = 0; t.emptyN = 0; t.goneN = 0; } }
    const occK = Object.keys(m.obs).filter((k) => track[k] && track[k].state && summon(k)), emptyK = occK.filter((k) => m.obs[k] == null);
    const massEmpty = occK.length >= 3 && emptyK.length >= 3 && emptyK.length >= 0.6 * occK.length;
    const changes = [];
    for (const [k, key] of Object.entries(m.obs)) {
      const t = track[k]; if (!t) continue;
      t.mot = m.mot[k];
      if (key === t.state) { t.pend = null; t.n = 0; continue; }
      if (massEmpty && key == null && t.state) continue;
      if (key !== t.pend) { t.pend = key; t.n = 0; t.pendT = now; }
      if (t.mot >= P.STILL_MAX) continue;
      t.n++;
      const leaving = key == null && t.state && summon(k);
      const need = leaving ? P.REMOVE_MS : P.APPEAR_MS, nMin = leaving ? P.REMOVE_READS : P.APPEAR_READS;
      if (t.n >= nMin && now - t.pendT >= need) { changes.push({ k, old: t.state, now: key }); t.state = key; t.since = now; t.pend = null; t.n = 0; }
    }
    return { skipped: false, massEmpty, changes };
  }
  return { P, step, poseTrusted };
})();
if (typeof module !== "undefined") module.exports = ZoneLogic;
