/* Decisão de "carta apareceu / carta saiu" por casa, com confiança e histerese (v1.18). Função pura: sem DOM, sem worker.
 * - Pose duvidosa (não medida / poucos pontos): as casas NÃO são lidas; nada muda (perder o campo não é tirar a carta).
 * - Aparecer: 2 leituras paradas e 0,25 s. Sumir (casa com monstro lendo vazia): 4 leituras paradas e 0,8 s.
 * - Várias casas COM MONSTRO lendo vazia no mesmo quadro (≥ 3 e ≥ 60%) = visão perdida/coberta: não conta como retirada. */
"use strict";
var ZoneLogic = (function () {
  const P = { STILL_MAX: 14, APPEAR_MS: 250, APPEAR_READS: 2, REMOVE_MS: 800, REMOVE_READS: 4, TRUST_INLIERS: 20 };
  const poseTrusted = (m) => !m.held && (m.inliers == null || m.inliers >= P.TRUST_INLIERS);
  /** track: {k: {state, pend, n, pendT, mot, emptyN, goneN}}; obs/mot: leituras do quadro (casa ausente = sem leitura);
   *  summon(k): casa que recebe monstro. Devolve { skipped, massEmpty, changes: [{k, old, now}] }. */
  function step(track, m, now, summon, st) {
    if (!poseTrusted(m)) { st.bad = true; return { skipped: true, massEmpty: false, changes: [] }; }
    if (st.bad) { st.bad = false; for (const t of Object.values(track)) { t.pend = null; t.n = 0; t.emptyN = 0; t.goneN = 0; } }
    // Só casas COM MONSTRO entram na proteção "várias vazias juntas = visão perdida": casa marcada ocupada sem monstro (carta não
    // reconhecida, leitura antiga) não tem o que preservar, e contá-la travava a limpeza (21h54_1: 7 casas presas).
    const occK = Object.keys(m.obs).filter((k) => track[k] && track[k].state && track[k].monster && summon(k)), emptyK = occK.filter((k) => m.obs[k] == null);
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
  /** Mesma carta física lida em duas casas (pilha de Xyz / cartas sobrepostas: o recorte de uma casa pega a arte da vizinha).
   *  live: {k: {card:{passcode}, fx:[gk,gr]|null}}; zpos(k) -> [coluna, fileira] da casa. Devolve a casa que já tem essa carta, ou null.
   *  Com a carta achada NA casa (byCard) só é duplicata se for o MESMO lugar (< 0,6 casa): duas cópias lado a lado continuam valendo. */
  function duplicateOf(live, k, best, found, byCard, zpos) {
    const [ck, cr] = zpos(k);
    for (const [j, t] of Object.entries(live)) {
      if (j === k || !t || !t.card || t.card.passcode !== best.passcode) continue;
      const [jk, jr] = zpos(j);
      if (Math.hypot(ck - jk, cr - jr) > 1.9) continue;
      if (!byCard || !found) return j;
      if (t.fx && Math.hypot(found.gk - t.fx[0], found.gr - t.fx[1]) < 0.6) return j;
    }
    return null;
  }
  /** Carta trocada/empilhada sobre uma casa que continua ocupada: mão/cartas mexendo (mot alto) e depois parado de novo = identifica outra vez. */
  function reidStep(t, now, still, STILL_MAX) {
    if (t.mot >= 1.6 * STILL_MAX) { t.handSeen = now; return false; }   // 1,6× (era 3×): pôr uma carta em cima (Xyz) dá movimento 30–37 < 42 e nunca disparava (22h08: Crystal Shark ficou no lugar do Xyz)
    if (t.handSeen && t.mot < STILL_MAX) {
      const dt = now - t.handSeen; if (dt > 5000) { t.handSeen = 0; return false; }
      if (dt >= 400 && still) { t.handSeen = 0; return true; }
    }
    return false;
  }
  /** Material Xyz: a carta da casa k saiu e uma casa vizinha (<= 1,9 casas) ocupada acabou de mudar, tem pilha ou está com a mão
   *  em cima (carta posta/empilhada agora). Devolve essa casa ou null. */
  function absorbedBy(track, k, now, zpos, summon) {
    const [ck, cr] = zpos(k);
    for (const [j, t] of Object.entries(track)) {
      if (j === k || !t || !t.state || !summon(j)) continue;
      const [jk, jr] = zpos(j);
      if (Math.hypot(ck - jk, cr - jr) > 1.9) continue;
      if (t.pile || (t.since && now - t.since < 2500) || (t.handSeen && now - t.handSeen < 3000)) return j;
    }
    return null;
  }
  /** ATK/DEF de uma casa com monstro, a partir de uma leitura da carta (f: {def, ambiguous} | null). Leitura ambígua ou sem carta
   *  não conta nem zera. Muda com leituras seguidas iguais que cubram >= POS.MS: ATK->DEF 2 (4 em pilha Xyz: os materiais de lado
   *  parecem carta deitada); DEF->ATK 3. Atualiza t.pos e devolve a posição nova, ou null. */
  const POS = { MS: 300, TTL_MS: 1500, DEF_READS: 2, DEF_PILE_READS: 4, ATK_READS: 3 };
  function posStep(t, f, now) {
    if (!f || f.ambiguous) return null;
    const p = f.def ? "DEF" : "ATK";
    if (p === t.pos) { t.posPend = null; t.posN = 0; return null; }
    if (p !== t.posPend || now - t.posT > POS.TTL_MS) { t.posPend = p; t.posN = 0; t.posT0 = now; }
    t.posN++; t.posT = now;
    const need = p === "ATK" ? POS.ATK_READS : t.pile ? POS.DEF_PILE_READS : POS.DEF_READS;
    if (t.posN < need || now - t.posT0 < POS.MS) return null;
    t.pos = p; t.posPend = null; t.posN = 0;
    return p;
  }
  /** Próxima casa a conferir. Casa "quente" (mão acabou de passar ou há mudança por confirmar) vai na frente, 2 vezes em 3.
   *  Devolve { k, hot } ou null. turn: contador de chamadas. */
  function posPick(track, ks, now, turn) {
    const hot = ks.filter((k) => { const t = track[k]; return (t.posPend && now - t.posT < POS.TTL_MS) || (t.posHand && now - t.posHand < 2500); });
    if (!ks.length) return null;
    if (hot.length && turn % 3 !== 2) return { k: hot[(turn - Math.floor(turn / 3)) % hot.length], hot: true };
    return { k: ks[(hot.length ? Math.floor(turn / 3) : turn) % ks.length], hot: hot.length > 0 };
  }
  /** Carta levantada para virar: a casa lê vazia e logo volta ocupada. mem: {card, at} guardado na retirada. Vale por BACK_MS e
   *  só se a mesma carta não estiver viva em outra casa (foi movida). */
  const BACK_MS = 3000;
  function cameBack(mem, live, k, now) {
    if (!mem || now - mem.at > BACK_MS) return null;
    return Object.entries(live).some(([j, t]) => j !== k && t.card && t.card.passcode === mem.card.passcode) ? null : mem.card;
  }
  return { BACK_MS, cameBack, P, POS, step, poseTrusted, duplicateOf, reidStep, absorbedBy, posStep, posPick };
})();
if (typeof module !== "undefined") module.exports = ZoneLogic;
