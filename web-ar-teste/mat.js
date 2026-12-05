/* Visão computacional do teste de AR no navegador.
 * Porte (para OpenCV.js) do protótipo Python em vision/prototype-py/register_mat.py e field_reader.py,
 * restrito à METADE DO JOGADOR (ADR 0021): as 2 fileiras de 7 zonas mais perto da câmera.
 * Sem cores: só geometria (retângulos com proporção de carta, fileiras pelo lado curto).
 */
"use strict";
const CARD_RATIO = 59 / 86;
const MIN_ROW_SIM = -1;           // filtro de semelhança DESLIGADO: no tapete HERO real as zonas de uma fileira não são iguais (Pêndulo nas pontas) — ver relatório
const ROLE_ROWS = [
  ["FIELD", "MONSTER_1", "MONSTER_2", "MONSTER_3", "MONSTER_4", "MONSTER_5", "GY"],
  ["EXTRA_DECK", "ST_1", "ST_2", "ST_3", "ST_4", "ST_5", "MAIN_DECK"],
];

// Zonas de Monstro Extra: ficam na fileira rr = −1 (acima das Zonas de Monstro), centradas nas colunas k = 2 e k = 4.
// Medido no cadastro do diagnóstico 19h04 (grade desenhada sobre a imagem): os cartões "Zona de Monstro Extra" do tapete
// estão em (k 2, rr −1) e (k 4, rr −1), um passo acima das casas de monstro 2 e 4. Não fazem parte da leitura do cadastro
// (que só acha as 2 fileiras do jogador): são derivadas da mesma homografia. `extra: true` = só valem quando inteiras na imagem.
const EXTRA_ZONES = [["EXTRA_MZ_1", 2, -1], ["EXTRA_MZ_2", 4, -1]];
function addExtraZones(zones, H) {
  for (const [key, k, rr] of EXTRA_ZONES) {
    const q = [[k - 0.5, rr - 0.5], [k + 0.5, rr - 0.5], [k + 0.5, rr + 0.5], [k - 0.5, rr + 0.5]].map(([x, y]) => applyH(H, x, y));
    zones[key] = { quad: q, center: applyH(H, k, rr), k, rr, extra: true };
  }
  return zones;
}

// ---------------------------------------------------------------- candidatos
function findCandidates(rgba, aminF = 0.0012, amaxF = 0.09) {
  const W = rgba.cols, H = rgba.rows, amin = aminF * W * H, amax = amaxF * W * H;
  const gray = new cv.Mat(), eq = new cv.Mat();
  cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
  const clahe = new cv.CLAHE(3.0, new cv.Size(8, 8));
  clahe.apply(gray, eq); clahe.delete();
  const views = [];
  for (const base of [gray, eq]) {
    const b = new cv.Mat(); cv.GaussianBlur(base, b, new cv.Size(3, 3), 0);
    for (const t of [50, 85, 120, 155, 190, 220]) {
      const m1 = new cv.Mat(), m2 = new cv.Mat();
      cv.threshold(b, m1, t, 255, cv.THRESH_BINARY); cv.threshold(b, m2, t, 255, cv.THRESH_BINARY_INV);
      views.push(m1, m2);
    }
    for (const bs of [31, 61]) {
      const a1 = new cv.Mat(), a2 = new cv.Mat();
      cv.adaptiveThreshold(b, a1, 255, cv.ADAPTIVE_THRESH_MEAN_C, cv.THRESH_BINARY, bs, -5);
      cv.adaptiveThreshold(b, a2, 255, cv.ADAPTIVE_THRESH_MEAN_C, cv.THRESH_BINARY_INV, bs, 5);
      views.push(a1, a2);
    }
    const e = new cv.Mat(); cv.Canny(b, e, 40, 120);
    for (const k of [3, 7]) {
      const c = new cv.Mat(), ker = cv.Mat.ones(k, k, cv.CV_8U);
      cv.morphologyEx(e, c, cv.MORPH_CLOSE, ker); ker.delete(); views.push(c);
    }
    e.delete(); b.delete();
  }
  // Molduras das zonas são coloridas (saturadas) sobre fundo cinza-escuro: a saturação as separa mesmo com reflexo.
  if (globalThis.FC_SAT !== false) {
    const hsv = new cv.Mat(), ch = new cv.MatVector(), sat = new cv.Mat();
    const rgb = new cv.Mat(); cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB); cv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV); rgb.delete();
    cv.split(hsv, ch); ch.get(1).copyTo(sat); hsv.delete(); ch.delete();
    cv.GaussianBlur(sat, sat, new cv.Size(3, 3), 0);
    for (const t of [70, 110]) { const m1 = new cv.Mat(); cv.threshold(sat, m1, t, 255, cv.THRESH_BINARY); views.push(m1); }
    const e = new cv.Mat(); cv.Canny(sat, e, 40, 120);
    for (const k of [3, 7]) { const c = new cv.Mat(), ker = cv.Mat.ones(k, k, cv.CV_8U); cv.morphologyEx(e, c, cv.MORPH_CLOSE, ker); ker.delete(); views.push(c); }
    e.delete(); sat.delete();
  }
  gray.delete(); eq.delete();
  const out = [];
  for (const v of views) {
    const cs = new cv.MatVector(), hier = new cv.Mat();
    cv.findContours(v, cs, hier, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
    for (let i = 0; i < cs.size(); i++) {
      const c = cs.get(i);
      if (c.rows >= 4) {
        const r = cv.minAreaRect(c);
        const rw = r.size.width, rh = r.size.height, area = rw * rh;
        if (area > amin && area < amax) {
          const hull = new cv.Mat(); cv.convexHull(c, hull, false, true);
          const ha = cv.contourArea(hull); hull.delete();
          const s = Math.min(rw, rh), l = Math.max(rw, rh);
          if (ha / (area + 1e-6) >= 0.8 && Math.abs(s / l - CARD_RATIO) <= 0.11) {
            const th = ((rw >= rh ? r.angle : r.angle + 90) * Math.PI) / 180;
            out.push([r.center.x, r.center.y, s, l, Math.cos(2 * th), Math.sin(2 * th)]);
          }
        }
      }
      c.delete();
    }
    cs.delete(); hier.delete(); v.delete();
  }
  return out;
}

function median(a) { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }

function clusterZones(c) {
  const order = c.map((_, i) => i).sort((a, b) => c[b][2] - c[a][2]);
  const groups = [];
  for (const i of order) {
    const [x, y, s] = c[i];
    const g = groups.find((g) => Math.hypot(g.x - x, g.y - y) < 0.35 * g.s);
    if (g) g.m.push(c[i]); else groups.push({ x, y, s, m: [c[i]] });
  }
  let zones = groups.map((g) => {
    const col = (k) => median(g.m.map((r) => r[k]));
    const th = 0.5 * Math.atan2(g.m.reduce((a, r) => a + r[5], 0), g.m.reduce((a, r) => a + r[4], 0));
    return { x: col(0), y: col(1), s: col(2), l: col(3), n: g.m.length, th };
  });
  const medN = median(zones.map((z) => z.n));
  const sTyp = median(zones.filter((z) => z.n >= medN).map((z) => z.s));
  return zones.filter((z) => z.s > 0.4 * sTyp && z.s < 2.6 * sTyp);
}

// ---------------------------------------------------------------- fileiras
function angDiff(a, b) { let d = (((a - b) % Math.PI) + Math.PI) % Math.PI; return Math.min(d, Math.PI - d); }

function findRows(Z, minCount = 3) {
  const n = Z.length, used = new Array(n).fill(false), rows = [];
  for (let it = 0; it < 10; it++) {
    let best = null;
    for (let i = 0; i < n; i++) {
      if (used[i]) continue;
      for (let j = 0; j < n; j++) {
        if (i === j || used[j]) continue;
        const vx = Z[j].x - Z[i].x, vy = Z[j].y - Z[i].y, dist = Math.hypot(vx, vy);
        const sLoc = 0.5 * (Z[i].s + Z[j].s);
        if (!(dist > 0.9 * sLoc && dist < 1.7 * sLoc)) continue;
        const dx = vx / dist, dy = vy / dist;
        if (angDiff(Math.atan2(dy, dx), Z[i].th + Math.PI / 2) > (20 * Math.PI) / 180) continue;
        const ok = [], ks = [];
        for (let m = 0; m < n; m++) {
          if (used[m]) continue;
          const rx = Z[m].x - Z[i].x, ry = Z[m].y - Z[i].y;
          const t = rx * dx + ry * dy, off = -rx * dy + ry * dx, k = Math.round(t / dist);
          if (Math.abs(off) < 0.25 * Z[i].s && Math.abs(t / dist - k) < 0.22 && angDiff(Z[m].th, Z[i].th) < (20 * Math.PI) / 180) { ok.push(m); ks.push(k); }
        }
        if (ok.length < minCount) continue;
        const kmin = Math.min(...ks), kmax = Math.max(...ks);
        let bw = kmin, bc = -1;
        for (let w0 = kmin; w0 <= kmax; w0++) { const c = ks.filter((k) => k >= w0 && k < w0 + 7).length; if (c > bc) { bc = c; bw = w0; } }
        const idx = ok.filter((_, q) => ks[q] >= bw && ks[q] < bw + 7), slots = ks.filter((k) => k >= bw && k < bw + 7).map((k) => k - bw);
        if (!best || idx.length > best.idx.length) best = { idx, slots, dir: [dx, dy] };
      }
    }
    if (!best || best.idx.length < minCount) break;
    best.idx.forEach((m) => (used[m] = true));
    const cx = best.idx.reduce((a, m) => a + Z[m].x, 0) / best.idx.length, cy = best.idx.reduce((a, m) => a + Z[m].y, 0) / best.idx.length;
    rows.push({ ...best, center: [cx, cy], count: best.idx.length, l: median(best.idx.map((m) => Z[m].l)) });
  }
  return rows;
}

// Semelhança interna de uma fileira: numa fileira de verdade as zonas são desenhadas IGUAIS entre si
// (vale para qualquer tapete, sem usar cor absoluta). A fileira do meio (EMZ + banidas + fundo) não.
function rowSimilarity(gray, Z, row) {
  const pts = row.idx.map((m) => Z[m]);
  const vecs = pts.map((z) => {
    const w = Math.max(4, Math.round(z.s * 0.8)), h = Math.max(6, Math.round(z.l * 0.8));
    const x = Math.round(z.x - w / 2), y = Math.round(z.y - h / 2);
    if (x < 0 || y < 0 || x + w > gray.cols || y + h > gray.rows) return null;
    const roi = gray.roi(new cv.Rect(x, y, w, h)), small = new cv.Mat();
    cv.resize(roi, small, new cv.Size(12, 18), 0, 0, cv.INTER_AREA); roi.delete();
    const v = Float32Array.from(small.data); small.delete();
    const mu = v.reduce((a, b) => a + b, 0) / v.length; let sd = 0;
    for (let i = 0; i < v.length; i++) { v[i] -= mu; sd += v[i] * v[i]; }
    sd = Math.sqrt(sd) || 1; for (let i = 0; i < v.length; i++) v[i] /= sd;
    return v;
  }).filter(Boolean);
  let sum = 0, n = 0;
  for (let i = 0; i < vecs.length; i++) for (let j = i + 1; j < vecs.length; j++) {
    let c = 0; for (let q = 0; q < vecs[i].length; q++) c += vecs[i][q] * vecs[j][q]; sum += c; n++;
  }
  return n ? sum / n : 0;
}

// Escolhe o PAR de fileiras do jogador: vizinhas, distância plausível, uma forte (>=5),
// e o mais perto da parte de baixo da imagem (lado do jogador). Para a SUA metade as duas fileiras
// precisam ter >= 5 zonas: evita confundir com a fileira do meio (EMZ/banidas).
function pickNearPair(rows, minSim = -1) {
  if (rows.length < 2) return null;
  let d0 = rows[0].dir, nrm = [-d0[1], d0[0]]; if (nrm[1] < 0) nrm = [-nrm[0], -nrm[1]];
  for (const r of rows) r.perp = r.center[0] * nrm[0] + r.center[1] * nrm[1];
  const rs = [...rows].sort((a, b) => a.perp - b.perp);
  let best = null;
  for (let i = 0; i + 1 < rs.length; i++) {
    const a = rs[i], b = rs[i + 1], g = b.perp - a.perp, lp = 0.5 * (a.l + b.l);
    const similar = Math.max(a.l, b.l) / Math.min(a.l, b.l) < 1.9;
    if (g > 1.0 * lp && g < 1.8 * lp && similar && Math.max(a.count, b.count) >= 5 && Math.min(a.sim ?? 1, b.sim ?? 1) >= minSim) {   // as 2 fileiras da SUA metade precisam estar bem visíveis
      const score = a.count + b.count + 0.001 * b.perp;     // desempate: mais embaixo
      if (!best || b.perp > best.pair[1].perp || (b.perp === best.pair[1].perp && score > best.score)) best = { pair: [a, b], score };
    }
  }
  return best ? best.pair : null;
}

// Homografia (coluna 0..6, fileira 0=monstros/1=magias) -> imagem
function fitHalf(Z, pair) {
  const d = pair[0].dir, ks = [], anchors = [], pitches = [];
  for (const r of pair) {
    const sameDir = r.dir[0] * d[0] + r.dir[1] * d[1] > 0;
    const k = r.slots.map((s) => (sameDir ? s : 6 - s));
    const t = r.idx.map((m) => Z[m].x * d[0] + Z[m].y * d[1]);
    const o = k.map((_, q) => q).sort((a, b) => k[a] - k[b]);
    const ratios = [];
    for (let q = 1; q < o.length; q++) { const dk = k[o[q]] - k[o[q - 1]]; if (dk > 0) ratios.push((t[o[q]] - t[o[q - 1]]) / dk); }
    if (!ratios.length) return null;
    const p = median(ratios); pitches.push(p);
    ks.push(k); anchors.push(median(t.map((tt, q) => tt - k[q] * p)));
  }
  const pm = (pitches[0] + pitches[1]) / 2;
  const delta0 = Math.round((anchors[1] - anchors[0]) / pm);
  // Com o celular inclinado/girado, "delta" (quantas colunas a 2ª fileira está deslocada) pode errar por 1, e isso
  // vira uma grade torta (cisalhada) que encaixa nos pontos do mesmo jeito. O que desempata: o lado comprido de
  // cada zona achada aponta na direção das colunas. Fica o delta cuja grade concorda com essa direção.
  let best = null;
  for (const delta of [delta0, delta0 - 1, delta0 + 1]) for (const corners of [false, true]) {
    const h = fitWithDelta(Z, pair, ks, delta, d, corners);
    if (!h) continue;
    const errs = [];
    pair.forEach((r, rr) => r.idx.forEach((m) => {
      const z = Z[m], g = invPoint(h, z.x, z.y); if (!g) return;
      const a = applyH(h, g[0], g[1] - 0.5), b = applyH(h, g[0], g[1] + 0.5);
      errs.push(angDiff(Math.atan2(b[1] - a[1], b[0] - a[0]), z.th));
    }));
    const e = median(errs);
    if (globalThis.__DEBUG_SHIFT) console.log('  delta', delta, corners ? 'c/ cantos' : 'centros', 'erro de ângulo das colunas', (e * 57.3).toFixed(1) + '°');
    if (!best || e < best.e) best = { h, e };
  }
  return best ? best.h : null;
}
function invPoint(h, x, y) {
  const [a, b, c, d, e, f, g, i, j] = h, A = e * j - f * i, B = -(d * j - f * g), C = d * i - e * g, det = a * A + b * B + c * C;
  if (!det) return null;
  const m = [A, -(b * j - c * i), b * f - c * e, B, a * j - c * g, -(a * f - c * d), C, -(a * i - b * g), a * e - b * d];
  return applyH(m, x, y);
}
function fitWithDelta(Z, pair, ks0, delta, d, corners) {
  const ks = [ks0[0], ks0[1].map((k) => k + delta)];
  const all = ks[0].concat(ks[1]); let lo = Math.min(...all), hi = Math.max(...all);
  if (hi - lo > 6) return null;
  if (hi - lo < 6 && (lo < 0 || hi > 6)) lo = Math.max(0, hi - 6); else if (hi - lo < 6) lo = 0;
  const flip = d[0] < 0;   // garantir coluna 0 = esquerda do jogador
  const src = [], dst = [];
  pair.forEach((r, rr) => r.idx.forEach((m, q) => { let k = ks[rr][q] - lo; if (flip) k = 6 - k; src.push(k, rr); dst.push(Z[m].x, Z[m].y); }));
  if (src.length / 2 < 6) return null;
  // corners: os cantos de cada zona também entram. Com poucas zonas numa fileira, só os centros deixam a perspectiva
  // solta (a grade sai torta longe delas); mas os cantos vêm de retângulos aproximados e às vezes entortam a grade.
  // Quem chama testa os dois e fica com o que concorda com a direção das zonas.
  const kd = flip ? [-d[0], -d[1]] : d, rd = [-kd[1], kd[0]];          // direções de k e de rr na imagem
  const hk = ZONE_M[0] / FIELD_PITCH_M[0] / 2, hr = ZONE_M[1] / FIELD_PITCH_M[1] / 2;
  const n0 = corners ? src.length / 2 : 0;
  for (let i = 0; i < n0; i++) {
    const z = Z.find((z) => z.x === dst[2 * i] && z.y === dst[2 * i + 1]);
    let ul = [Math.cos(z.th), Math.sin(z.th)]; if (ul[0] * rd[0] + ul[1] * rd[1] < 0) ul = [-ul[0], -ul[1]];
    let us = [-ul[1], ul[0]]; if (us[0] * kd[0] + us[1] * kd[1] < 0) us = [-us[0], -us[1]];
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      src.push(src[2 * i] + a * hk, src[2 * i + 1] + b * hr);
      dst.push(z.x + (a * z.s * us[0] + b * z.l * ul[0]) / 2, z.y + (a * z.s * us[1] + b * z.l * ul[1]) / 2);
    }
  }
  const fit = (S, D, thr) => { const s = cv.matFromArray(S.length / 2, 1, cv.CV_32FC2, S), t = cv.matFromArray(D.length / 2, 1, cv.CV_32FC2, D);
    const H = cv.findHomography(s, t, cv.RANSAC, thr); s.delete(); t.delete(); if (H.empty()) { H.delete(); return null; } const h = Array.from(H.data64F); H.delete(); return h; };
  let h = fit(src, dst, 0.2 * median(Z.map((z) => z.s)));
  if (!h) return null;
  // 2ª passada: só os pontos que concordam bem (resíduo ≤ 2,5× a mediana). O RANSAC largo aceita como "casa" o topo de
  // um objeto ALTO (Deck/Deck Extra: 3 cm acima do tapete, deslocado na imagem pela perspectiva) e a grade inteira
  // entorta (banco com decks: cadastro 7,5 -> 9,5 mm).
  const res = []; for (let i = 0; i < src.length / 2; i++) { const p = applyH(h, src[2 * i], src[2 * i + 1]); res.push(Math.hypot(p[0] - dst[2 * i], p[1] - dst[2 * i + 1])); }
  const thr = Math.max(1.5, 2.5 * median(res)), S2 = [], D2 = [];
  res.forEach((e, i) => { if (e <= thr) { S2.push(src[2 * i], src[2 * i + 1]); D2.push(dst[2 * i], dst[2 * i + 1]); } });
  // só com o campo quase todo à vista (≥ 12 casas): de perto, com poucas casas, tirar pontos solta a perspectiva
  // (casos simulados a 27–31 cm pioravam até 49 px)
  const nZ = pair[0].idx.length + pair[1].idx.length;
  if (nZ >= 12 && S2.length / 2 >= 8 && S2.length < src.length) { const h2 = fit(S2, D2, thr); if (h2) h = h2; }
  return h;
}

function mul3(a, b) { const r = new Array(9).fill(0); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j]; return r; }
function applyH(h, x, y) { const w = h[6] * x + h[7] * y + h[8]; return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w]; }

// Checagem de sanidade: um resultado "OK" absurdo é pior que uma falha.
// Cada casa precisa ser convexa, as áreas parecidas e a grade bater com zonas realmente detectadas.
function polyArea(q) { let a = 0; for (let i = 0; i < 4; i++) { const [x1, y1] = q[i], [x2, y2] = q[(i + 1) % 4]; a += x1 * y2 - x2 * y1; } return a / 2; }
function convex(q) { let s = 0; for (let i = 0; i < 4; i++) { const [ax, ay] = q[i], [bx, by] = q[(i + 1) % 4], [cx, cy] = q[(i + 2) % 4]; const z = (bx - ax) * (cy - by) - (by - ay) * (cx - bx); if (z !== 0) { if (s && Math.sign(z) !== s) return false; s = Math.sign(z); } } return true; }
function sanity(zones, Z) {
  const qs = Object.values(zones).map((z) => z.quad);
  if (!qs.every(convex)) return "casas tortas";
  const areas = qs.map((q) => Math.abs(polyArea(q)));
  if (Math.max(...areas) / Math.min(...areas) > 3) return "casas de tamanhos muito diferentes";
  if (Math.sign(polyArea(qs[0])) !== Math.sign(polyArea(qs[qs.length - 1]))) return "grade espelhada";
  let hits = 0;
  for (const z of Object.values(zones)) {
    const tol = 0.3 * Math.sqrt(Math.abs(polyArea(z.quad)));
    if (Z.some((d) => Math.hypot(d.x - z.center[0], d.y - z.center[1]) < tol)) hits++;
  }
  if (hits < 8) return `só ${hits} de 14 casas batem com zonas detectadas`;
  return null;
}

// Quanto as cores médias das casas de monstro (colunas 1–5, fileira 0) variam entre si. null se < 3 inteiras na imagem.
function monsterSpread(rgba, H) {
  const cols = [];
  for (let k = 1; k <= 5; k++) {
    const q = [[k - 0.35, -0.35], [k + 0.35, -0.35], [k + 0.35, 0.35], [k - 0.35, 0.35]].map(([x, y]) => applyH(H, x, y));
    if (q.some(([x, y]) => !(x >= 0 && y >= 0 && x < rgba.cols && y < rgba.rows))) continue;
    const p = zonePatch(rgba, q), m = [0, 0, 0];
    for (let i = 0; i < p.length; i += 4) for (let c = 0; c < 3; c++) m[c] += p[i + c];
    cols.push(m.map((v) => v / (p.length / 4)));
  }
  if (cols.length < 3) return null;
  const med = [0, 1, 2].map((c) => median(cols.map((v) => v[c])));
  return Math.max(...cols.map((v) => Math.hypot(v[0] - med[0], v[1] - med[1], v[2] - med[2])));
}
// Cadastro da metade do jogador a partir de um quadro RGBA (cv.Mat).
function registerNearHalf(rgba) {
  const cands = findCandidates(rgba);
  if (cands.length < 8) return { ok: false, error: "poucos retângulos com formato de carta", cands: cands.length };
  const Z = clusterZones(cands);
  const rows = findRows(Z);
  const gray = new cv.Mat(); cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
  for (const r of rows) r.sim = rowSimilarity(gray, Z, r);
  gray.delete();
  const pair = pickNearPair(rows, MIN_ROW_SIM);
  if (!pair) return { ok: false, error: "não achei 2 fileiras de 7 zonas da sua metade", zones: Z.length, rows: rows.length };
  let H = fitHalf(Z, pair);
  if (!H) return { ok: false, error: "não consegui alinhar as colunas", zones: Z.length, rows: rows.length };
  // Coluna deslocada: as zonas são iguais lado a lado, então "quantas zonas a grade acerta" quase empata.
  // A pista que decide: ALÉM das pontas (antes do Campo/Deck Extra e depois do Cemitério/Deck) não há zona.
  // Nota = acertos nas 14 casas − 2 × zonas encontradas além das pontas. Casas fora da imagem (celular perto ou de
  // lado: Campo/Cemitério cortados) só desempatam, senão a grade "foge" uma coluna para caber na tela.
  const hitAt = (kk, rr) => {
    const [x, y] = applyH(H, kk, rr), [x2] = applyH(H, kk + 0.5, rr), tol = 0.7 * Math.abs(x2 - x);
    return { hit: Z.some((z) => Math.hypot(z.x - x, z.y - y) < tol), out: x < 0 || x > rgba.cols || y < 0 || y > rgba.rows };
  };
  const cand = [];
  for (const d of [0, -1, 1, -2, 2]) {
    let hits = 0, outside = 0, beyond = 0;
    for (let rr = 0; rr < 2; rr++) {
      for (let k = 0; k < 7; k++) { const h = hitAt(k + d, rr); hits += h.hit; outside += h.out; }
      for (const kk of [d - 1, d + 7]) {
        // perto da borda da imagem costuma haver "zonas" falsas (pedaços cortados): não contam como prova
        const [x, y] = applyH(H, kk, rr), [x2] = applyH(H, kk + 0.5, rr), m = Math.abs(x2 - x);
        const nearEdge = x < m || x > rgba.cols - m || y < m || y > rgba.rows - m;
        const h = hitAt(kk, rr); if (!h.out && !nearEdge) beyond += h.hit;
      }
    }
    const score = hits - 2 * beyond - 0.1 * outside;
    if (globalThis.__DEBUG_SHIFT) console.log('  deslocamento', d, 'acertos', hits, 'além das pontas', beyond, 'fora', outside, 'nota', score);
    cand.push({ d, score });
  }
  cand.sort((a, b) => b.score - a.score);
  let best = cand[0];
  // Empate (uma ponta fora da imagem e a outra cortada na borda): as 5 Zonas de Monstro são impressas IGUAIS entre si e
  // o Campo/Cemitério são diferentes. Fica a grade em que as casas de monstro têm a cor média mais parecida.
  const tied = cand.filter((c) => c.score >= best.score - 0.5);
  if (tied.length > 1) {
    for (const c of tied) c.spread = monsterSpread(rgba, mul3(H, [1, 0, c.d, 0, 1, 0, 0, 0, 1]));
    if (tied.every((c) => c.spread != null)) {
      tied.sort((a, b) => a.spread - b.spread);
      if (globalThis.__DEBUG_SHIFT) console.log('  empate:', tied.map((c) => `d${c.d} cor ${c.spread.toFixed(1)}`).join(', '));
      if (tied[0].spread < 0.6 * tied[1].spread) best = tied[0];
    }
  }
  if (best.d) { const T = [1, 0, best.d, 0, 1, 0, 0, 0, 1]; H = mul3(H, T); }
  const zones = {};
  for (let rr = 0; rr < 2; rr++) for (let k = 0; k < 7; k++) {
    const q = [[k - 0.5, rr - 0.5], [k + 0.5, rr - 0.5], [k + 0.5, rr + 0.5], [k - 0.5, rr + 0.5]].map(([x, y]) => applyH(H, x, y));
    zones[ROLE_ROWS[rr][k]] = { quad: q, center: applyH(H, k, rr), k, rr };
  }
  const bad = sanity(zones, Z);
  if (bad) return { ok: false, error: "resultado incoerente (" + bad + ")", zones: Z.length, rows: rows.length };
  addExtraZones(zones, H);          // depois da checagem: ela conta as 14 casas do cadastro
  const used = pair[0].idx.concat(pair[1].idx).map((m) => Z[m]);
  return { ok: true, H, zones, nZones: Z.length, nRows: rows.length, sPx: median(used.map((z) => z.s)), lPx: median(used.map((z) => z.l)) };
}

// ---------------------------------------------------------------- cadastro com o celular inclinado
// Com o celular baixo/perto, a perspectiva achata as casas (a carta parece quadrada ou "deitada") e o cadastro não
// acha as fileiras. Correção: girar o quadro como se a câmera olhasse de cima (homografia de rotação K·R·K⁻¹ em
// volta do eixo horizontal da câmera, pela inclinação "el" abaixo do horizonte), cadastrar nessa vista e voltar.
// Só precisa do campo de visão horizontal; a distância não importa para uma rotação pura.
function tiltRectifier(W, H, hfovDeg, elDeg) {
  const f = (W / 2) / Math.tan((hfovDeg * Math.PI) / 360), a = ((90 - elDeg) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const K = [f, 0, W / 2, 0, f, H / 2, 0, 0, 1], Ki = [1 / f, 0, -W / (2 * f), 0, 1 / f, -H / (2 * f), 0, 0, 1];
  const Hv = mul3(K, mul3([1, 0, 0, 0, c, -s, 0, s, c], Ki));
  // linhas muito perto do horizonte viram uma faixa enorme (lado do oponente): corta a partir de onde o raio
  // desce pelo menos ~14° abaixo do horizonte
  let y0 = 0;
  for (; y0 < H * 0.6; y0 += 2) { const dy = (y0 - H / 2) / f, n = Math.hypot(dy, 1); if ((s * dy + c) / n > 0.25) break; }
  const corners = [[0, y0], [W, y0], [W, H], [0, H]].map(([x, y]) => applyH(Hv, x, y));
  const xs = corners.map((p) => p[0]), ys = corners.map((p) => p[1]);
  const bw = Math.max(...xs) - Math.min(...xs), bh = Math.max(...ys) - Math.min(...ys);
  const k = Math.min(1.3, 1000 / bw, 900 / bh);
  const T = [k, 0, -k * Math.min(...xs), 0, k, -k * Math.min(...ys), 0, 0, 1];
  return { H: mul3(T, Hv), w: Math.round(bw * k), h: Math.round(bh * k) };
}
function inv3h(m) {
  const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C;
  return [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map((v) => v / det);
}
/** Cadastro tentando várias inclinações (a do sensor primeiro, se houver). Mesmo formato de registerNearHalf + tilt. */
function registerAuto(rgba, hfovDeg, sensorTilt) {
  const tilts = [];
  if (sensorTilt > 20 && sensorTilt < 88) tilts.push(Math.round(sensorTilt));
  for (const t of [90, 62, 52, 44, 37]) if (!tilts.some((x) => Math.abs(x - t) < 4)) tilts.push(t);
  let firstErr = null;
  for (const el of tilts) {
    let r;
    if (el >= 88) r = registerNearHalf(rgba);
    else {
      const R = tiltRectifier(rgba.cols, rgba.rows, hfovDeg, el), Mm = cv.matFromArray(3, 3, cv.CV_64F, R.H), out = new cv.Mat();
      cv.warpPerspective(rgba, out, Mm, new cv.Size(R.w, R.h), cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(0, 0, 0, 255));
      Mm.delete();
      try { r = registerNearHalf(out); } finally { out.delete(); }
      if (r.ok) {
        // volta para o quadro original. sPx/lPx: mantém a razão casa/passo medida na vista de cima
        const back = inv3h(R.H), H = mul3(back, r.H);
        const pitch = (h) => [Math.hypot(...[0, 1].map((i) => applyH(h, 4, 0.5)[i] - applyH(h, 2, 0.5)[i])) / 2, Math.hypot(...[0, 1].map((i) => applyH(h, 3, 1)[i] - applyH(h, 3, 0)[i]))];
        const pr = pitch(r.H), po = pitch(H);
        const zones = {};
        for (const [k, z] of Object.entries(r.zones)) zones[k] = { ...z, quad: z.quad.map(([x, y]) => applyH(back, x, y)), center: applyH(back, ...z.center) };
        r = { ...r, H, zones, sPx: (r.sPx / pr[0]) * po[0], lPx: (r.lPx / pr[1]) * po[1] };
      }
    }
    if (r.ok) return { ...r, tilt: el };
    if (!firstErr) firstErr = r.error;
  }
  return { ok: false, error: firstErr || "não achei o tapete" };
}

// ---------------------------------------------------------------- leitura das zonas
const PW = 36, PH = 50;     // amostra retificada de cada casa
function zonePatch(rgba, quad) {
  const src = cv.matFromArray(4, 1, cv.CV_32FC2, quad.flat()), dst = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, PW, 0, PW, PH, 0, PH]);
  const M = cv.getPerspectiveTransform(src, dst), out = new cv.Mat();
  cv.warpPerspective(rgba, out, M, new cv.Size(PW, PH), cv.INTER_AREA);
  src.delete(); dst.delete(); M.delete();
  const data = Float32Array.from(out.data); out.delete();
  return data;   // RGBA
}

// Quanto a casa mudou desde a leitura anterior (0–255). Carta parada ≈ pouco; mão em movimento ≈ muito.
function patchMotion(cur, prev) {
  if (!prev) return 255;
  let d = 0, n = 0;
  for (let i = 0; i < cur.length; i += 4) { d += Math.abs(cur[i] - prev[i]) + Math.abs(cur[i + 1] - prev[i + 1]) + Math.abs(cur[i + 2] - prev[i + 2]); n += 3; }
  return d / n;
}

// Ocupação: casa atual contra a casa vazia do cadastro. A comparação pixel a pixel (v1.15) lia como "mudada" 25–35% de
// toda casa VAZIA nas gravações do Poco (lente 0,6x, 15h09/15h10): a grade cai 3–4 px fora do desenho impresso e o
// contorno/texto vira "diferença"; com 98% das leituras acima do limite de 0,2, todo quadro era rejeitado e nenhuma
// carta nova era lida. Agora: imagens suavizadas (Gaussiana σ 3), a menor diferença entre deslocamentos de ±1 px da
// amostra, só o miolo da casa (6 px de borda fora). Mesmo limite (0,2): nas mesmas gravações, vazias lidas como
// ocupadas 98% → 3%, cartas reais não detectadas 0,4% (ajustado nessas 2 gravações, mesma cena: reconferir em outras).
const OCC_SIGMA = 3, OCC_SHIFT = 1, OCC_CROP = 6, OCC_DIFF = 60, OCC_FRAC = 0.2;
const OCC_KERNEL = (() => { const r = Math.round(OCC_SIGMA * 4), k = []; let s = 0; for (let i = -r; i <= r; i++) { const v = Math.exp(-(i * i) / (2 * OCC_SIGMA * OCC_SIGMA)); k.push(v); s += v; } return k.map((v) => v / s); })();
const reflect = (i, n) => (i < 0 ? -i : i >= n ? 2 * n - 2 - i : i);
/** Gaussiana separável (borda espelhada) nos 3 canais de uma amostra RGBA já multiplicada pelo ganho -> Float32Array RGB. */
function blurRGB(src, gain) {
  const R = (OCC_KERNEL.length - 1) / 2, tmp = new Float32Array(PW * PH * 3), out = new Float32Array(PW * PH * 3);
  for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) for (let c = 0; c < 3; c++) {
    let s = 0; for (let k = -R; k <= R; k++) s += OCC_KERNEL[k + R] * src[(y * PW + reflect(x + k, PW)) * 4 + c];
    tmp[(y * PW + x) * 3 + c] = s * gain[c];
  }
  for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) for (let c = 0; c < 3; c++) {
    let s = 0; for (let k = -R; k <= R; k++) s += OCC_KERNEL[k + R] * tmp[(reflect(y + k, PH) * PW + x) * 3 + c];
    out[(y * PW + x) * 3 + c] = s;
  }
  return out;
}
const emptyBlur = new WeakMap();          // casa vazia suavizada, guardada por objeto (casa nova = objeto novo = recalcula)
const ONES = [1, 1, 1];

// Compara a casa atual com a casa vazia (ganho de luz estimado nas faixas de cima/baixo).
// Ganho de luz da casa estimado nas faixas de cima/baixo (carta fora delas = só tapete).
function bandGain(cur, empty) {
  const band = 4, gain = [0, 0, 0], ref = [0, 0, 0];
  for (let y = 0; y < PH; y++) {
    if (y >= band && y < PH - band) continue;
    for (let x = 0; x < PW; x++) { const i = (y * PW + x) * 4; for (let c = 0; c < 3; c++) { gain[c] += cur[i + c] + 1; ref[c] += empty[i + c] + 1; } }
  }
  return gain.map((v, c) => ref[c] / v);
}
// Luz da MESA: mediana dos ganhos de todas as casas lidas (poucas têm carta nas faixas). Com a carta cobrindo as faixas da
// própria casa, o ganho da casa "normaliza a carta" e ela some (22h24: pilha Xyz vermelha em M3 lia 0,00–0,02 de diferença com
// o ganho próprio e 0,7–0,8 com o da mesa; cartas em M2/M3 ficaram "vazias" por segundos).
const GAIN_BAND = 0.15;
function tableGain(gains) {
  if (!gains.length) return null;
  return [0, 1, 2].map((c) => { const v = gains.map((g) => g[c]).sort((a, b) => a - b); return v[v.length >> 1]; });
}
function readZone(cur, empty, tableG) {
  let g = bandGain(cur, empty);
  if (tableG) g = g.map((v, c) => Math.max(tableG[c] * (1 - GAIN_BAND), Math.min(tableG[c] * (1 + GAIN_BAND), v)));
  let eb = emptyBlur.get(empty); if (!eb) { eb = blurRGB(empty, ONES); emptyBlur.set(empty, eb); }
  const cb = blurRGB(cur, g);
  let best = 1;
  for (let dy = -OCC_SHIFT; dy <= OCC_SHIFT; dy++) for (let dx = -OCC_SHIFT; dx <= OCC_SHIFT; dx++) {
    let n = 0;
    for (let y = OCC_CROP; y < PH - OCC_CROP; y++) for (let x = OCC_CROP; x < PW - OCC_CROP; x++) {
      const a = ((y - dy) * PW + (x - dx)) * 3, b = (y * PW + x) * 3;
      const d0 = cb[a] - eb[b], d1 = cb[a + 1] - eb[b + 1], d2 = cb[a + 2] - eb[b + 2];
      if (Math.sqrt(d0 * d0 + d1 * d1 + d2 * d2) > OCC_DIFF) n++;
    }
    const f = n / ((PH - 2 * OCC_CROP) * (PW - 2 * OCC_CROP)); if (f < best) best = f;
  }
  const frac = best;
  if (frac < OCC_FRAC) return { occupied: false, frac };

  // ATK/DEF: forma da região mudada (como antes, comparação pixel a pixel; não alterado nem verificado com DEF nos .json)
  let minX = PW, maxX = -1, minY = PH, maxY = -1;
  for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) {
    const i = (y * PW + x) * 4;
    let d = 0; for (let c = 0; c < 3; c++) { const v = cur[i + c] * g[c] - empty[i + c]; d += v * v; }
    if (Math.sqrt(d) > 40) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  }
  const hR = (maxY - minY + 1) / PH, wR = (maxX - minX + 1) / PW;
  return { occupied: true, frac, position: hR / Math.max(wR, 1e-3) < 0.75 ? "DEF" : "ATK" };
}

// ---------------------------------------------------------------- rastreamento do tapete
// O tapete não se mexe; quem se mexe é o celular. A cada quadro, achamos a homografia
// "quadro do cadastro -> quadro atual" pelos desenhos do próprio tapete (pontos ORB + RANSAC).
// Cartas e mãos viram "outliers" e são ignoradas pelo RANSAC.
function grayOf(rgba, w) {
  const g = new cv.Mat(); cv.cvtColor(rgba, g, cv.COLOR_RGBA2GRAY);
  if (w && g.cols !== w) { const s = new cv.Mat(); cv.resize(g, s, new cv.Size(w, Math.round((g.rows * w) / g.cols)), 0, 0, cv.INTER_AREA); g.delete(); return s; }
  return g;
}
let TRACK_W = 480, TRACK_FEATS = 700;   // leve o bastante para o celular (medido: ver relatório 12)
const MAX_KEYS = 6;

function describe(tr, rgba, mask) {
  const g = grayOf(rgba, TRACK_W), kp = new cv.KeyPointVector(), des = new cv.Mat(), none = mask || new cv.Mat();
  tr.orb.detectAndCompute(g, none, kp, des);
  const pts = []; for (let i = 0; i < kp.size(); i++) { const p = kp.get(i).pt; pts.push([p.x * tr.k, p.y * tr.k]); }
  g.delete(); if (!mask) none.delete(); kp.delete();
  return { des, pts };
}
function matchH(tr, a, b) {           // homografia a -> b (pixels de processamento) ou null
  if (a.des.rows < 20 || b.des.rows < 20) return null;
  const mv = new cv.DMatchVectorVector(); tr.matcher.knnMatch(b.des, a.des, mv, 2);
  const src = [], dst = [];
  for (let i = 0; i < mv.size(); i++) {
    const m = mv.get(i);
    if (m.size() === 2) { const x = m.get(0), y = m.get(1); if (x.distance < 0.8 * y.distance) { const p = a.pts[x.trainIdx], q = b.pts[x.queryIdx]; src.push(p[0], p[1]); dst.push(q[0], q[1]); } }
    m.delete();
  }
  mv.delete();
  if (src.length < 40) return null;
  const sM = cv.matFromArray(src.length / 2, 1, cv.CV_32FC2, src), dM = cv.matFromArray(dst.length / 2, 1, cv.CV_32FC2, dst), mask = new cv.Mat();
  const Hm = cv.findHomography(sM, dM, cv.RANSAC, 4 * tr.k, mask);
  let inl = 0; for (let i = 0; i < mask.rows; i++) inl += mask.data[i] ? 1 : 0;
  const H = !Hm.empty() && inl >= 25 ? Array.from(Hm.data64F) : null;
  Hm.delete(); sM.delete(); dM.delete(); mask.delete();
  return H ? { H, inliers: inl } : null;
}

/** Rastreador: o quadro do cadastro + "quadros-chave" de outros ângulos, cada um com a sua homografia
 *  conhecida em relação ao cadastro. Olhando de lado, o quadro atual casa com o quadro-chave mais parecido. */
// Vistas SINTÉTICAS do cadastro: o ORB não casa o quadro atual com o cadastro quando a câmera muda muito de ângulo/
// distância de uma vez (levantar o celular, girar rápido) e o rastreio fica perdido. O cadastro é entortado por giros
// de câmera (yaw/pitch/zoom) em volta do centro do campo; cada vista vira uma chave permanente com a homografia
// conhecida (cadastro -> vista). Só são usadas quando perdido (ver trackFrame).
const SYN_VIEWS = [[-35, 0, 1], [35, 0, 1], [0, -20, 1], [0, 20, 1], [-25, -15, 0.75], [25, -15, 0.75], [-25, 15, 0.75], [25, 15, 0.75], [0, 0, 0.6]];
function makeSynthKeys(tr, rgba, hfovDeg, center) {
  const W = rgba.cols, Hh = rgba.rows, D = Math.PI / 180, f = (W / 2) / Math.tan((hfovDeg * D) / 2), cx = W / 2, cy = Hh / 2;
  const K = [f, 0, cx, 0, f, cy, 0, 0, 1], Ki = [1 / f, 0, -cx / f, 0, 1 / f, -cy / f, 0, 0, 1];
  const white = new cv.Mat(Hh, W, cv.CV_8UC1, new cv.Scalar(255));
  tr.syn = []; tr.synIdx = 0;
  for (const [yaw, pitch, zoom] of SYN_VIEWS) {
    const a = yaw * D, b = pitch * D, cA = Math.cos(a), sA = Math.sin(a), cB = Math.cos(b), sB = Math.sin(b);
    const Ry = [cA, 0, sA, 0, 1, 0, -sA, 0, cA], Rx = [1, 0, 0, 0, cB, -sB, 0, sB, cB];
    const T = [1, 0, cx - center[0], 0, 1, cy - center[1], 0, 0, 1], Z = [zoom, 0, cx * (1 - zoom), 0, zoom, cy * (1 - zoom), 0, 0, 1];
    const G = mul3(Z, mul3(K, mul3(mul3(Rx, Ry), mul3(Ki, T))));        // pixel do cadastro -> pixel da vista
    const Gm = cv.matFromArray(3, 3, cv.CV_64F, G), img = new cv.Mat(), msk = new cv.Mat(), msk2 = new cv.Mat();
    cv.warpPerspective(rgba, img, Gm, new cv.Size(W, Hh), cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(0, 0, 0, 255));
    cv.warpPerspective(white, msk, Gm, new cv.Size(W, Hh), cv.INTER_NEAREST, cv.BORDER_CONSTANT, new cv.Scalar(0));
    cv.resize(msk, msk2, new cv.Size(TRACK_W, Math.round((Hh * TRACK_W) / W)), 0, 0, cv.INTER_NEAREST);
    cv.erode(msk2, msk2, cv.Mat.ones(9, 9, cv.CV_8U));
    const d = describe(tr, img, msk2);
    if (d.des.rows >= 40) tr.syn.push({ ...d, H: G, syn: true }); else d.des.delete();
    [Gm, img, msk, msk2].forEach((m) => m.delete());
  }
  white.delete();
}
function makeTracker(rgba, opts) {
  const tr = { orb: new cv.ORB(TRACK_FEATS), k: rgba.cols / TRACK_W, matcher: new cv.BFMatcher(cv.NORM_HAMMING, false), keys: [], syn: [], synIdx: 0 };
  const d = describe(tr, rgba);
  tr.ref = { ...d, H: [1, 0, 0, 0, 1, 0, 0, 0, 1] };
  tr.refCount = d.pts.length;
  tr.des = d.des;                      // compatibilidade (liberação de memória no app)
  if (opts && opts.center) { try { makeSynthKeys(tr, rgba, opts.hfov || 68, opts.center); } catch (e) { console.error("vistas sintéticas", e); } }
  return tr;
}
// Quadro anterior (só descritores) para casar QUADRO COM QUADRO quando perdido: a vista quase não muda entre dois quadros seguidos
// mesmo num giro de 50° em meio segundo, e o ORB casa isso fácil (casar com o cadastro, de outro ângulo, não: 6–27 pontos
// bons mesmo com SIFT, 22h44_1). Devolve em tr.consec { H (anterior -> atual, pixels), inliers } ou null.
function trackFrame(tr, rgba, maxSyn) {
  const cur = describe(tr, rgba);
  tr.consec = null;
  if (maxSyn && tr.last) { try { const r = matchH(tr, tr.last, cur); if (r && r.inliers >= 30) tr.consec = r; } catch (e) { console.error(e); } }
  if (tr.last) { tr.last.des.delete(); tr.last = null; }
  if (maxSyn) tr.last = { des: cur.des.clone(), pts: cur.pts };
  let best = null;
  const tryKey = (key) => {
    const r = matchH(tr, key, cur); if (!r) return;
    const H = mul3(r.H, key.H);        // cadastro -> chave -> atual
    if (!best || r.inliers > best.inliers) best = { H, inliers: r.inliers, key };
  };
  tryKey(tr.ref);
  // perdido (maxSyn > 0): só as 2 chaves mais novas (cada comparação custa ~60 ms no celular; v1.14.2 tentava todas +
  // 3 sintéticas por quadro = 650 ms e 0,9 leituras/s medidos no Poco)
  const kMin = maxSyn ? Math.max(0, tr.keys.length - 2) : 0;
  if (!best || best.inliers < 80) for (let i = tr.keys.length - 1; i >= kMin && (!best || best.inliers < 80); i--) tryKey(tr.keys[i]);
  // perdido (nada casou): tenta as vistas sintéticas, algumas por quadro em rodízio (cada comparação custa no celular)
  if ((!best || best.inliers < 40) && maxSyn && tr.syn && tr.syn.length) {
    for (let n = 0; n < maxSyn && (!best || best.inliers < 60); n++) tryKey(tr.syn[tr.synIdx++ % tr.syn.length]);
  }
  // Quadro-chave candidato: só vira chave depois que o app CONFERIR que a posição está certa (acceptKey).
  const wantKey = best && best.inliers < 80 && best.inliers >= 40;
  if (!best) { cur.des.delete(); return null; }
  return { H: best.H, inliers: best.inliers, keys: tr.keys.length, pending: wantKey ? cur : (cur.des.delete(), null) };
}
/** Confirma (ok=true) ou descarta o quadro-chave candidato de uma leitura. */
function acceptKey(tr, res, ok) {
  if (!res || !res.pending) return;
  if (ok) { tr.keys.push({ des: res.pending.des, pts: res.pending.pts, H: res.H }); if (tr.keys.length > MAX_KEYS) tr.keys.shift().des.delete(); }
  else res.pending.des.delete();
  res.pending = null;
}
function freeTracker(tr) { if (tr.last) tr.last.des.delete(); tr.ref.des.delete(); for (const k of tr.keys) k.des.delete(); for (const k of tr.syn || []) k.des.delete(); tr.orb.delete(); tr.matcher.delete(); }

// ---------------------------------------------------------------- rastreio por fluxo óptico (Lucas-Kanade)
// Segue de um quadro para o seguinte os pontos dados (cantos das molduras + cantos fortes do tapete). p1init: onde
// eles devem estar (previsão do giroscópio), para giros rápidos. Conferência ida e volta: só ficam os pontos que,
// seguidos de volta, caem a menos de 1 px de onde saíram. Devolve { H (anterior -> atual), inliers, usados } ou null.
function flowTrack(prevGray, gray, p0, p1init, minFrac, minInl) {
  const n = p0.length; if (n < 8) return null;
  const a = cv.matFromArray(n, 1, cv.CV_32FC2, p0.flat()), b = cv.matFromArray(n, 1, cv.CV_32FC2, (p1init || p0).flat());
  const back = cv.matFromArray(n, 1, cv.CV_32FC2, p0.flat());
  const st = new cv.Mat(), err = new cv.Mat(), st2 = new cv.Mat(), err2 = new cv.Mat();
  const win = new cv.Size(21, 21), crit = new cv.TermCriteria(3, 20, 0.03);   // 3 = COUNT | EPS (nomes das constantes variam no OpenCV.js)
  cv.calcOpticalFlowPyrLK(prevGray, gray, a, b, st, err, win, 3, crit, cv.OPTFLOW_USE_INITIAL_FLOW);
  cv.calcOpticalFlowPyrLK(gray, prevGray, b, back, st2, err2, win, 3, crit, cv.OPTFLOW_USE_INITIAL_FLOW);
  const src = [], dst = [];
  for (let i = 0; i < n; i++) {
    if (!st.data[i] || !st2.data[i]) continue;
    const x0 = a.data32F[2 * i], y0 = a.data32F[2 * i + 1];
    if (Math.hypot(back.data32F[2 * i] - x0, back.data32F[2 * i + 1] - y0) > 1) continue;
    src.push(x0, y0); dst.push(b.data32F[2 * i], b.data32F[2 * i + 1]);
  }
  [a, b, back, st, err, st2, err2].forEach((m) => m.delete());
  const m = src.length / 2; if (m < 12) return null;
  const S = cv.matFromArray(m, 1, cv.CV_32FC2, src), Dm = cv.matFromArray(m, 1, cv.CV_32FC2, dst), mask = new cv.Mat();
  const Hm = cv.findHomography(S, Dm, cv.RANSAC, 2.5, mask);
  let inl = 0; for (let i = 0; i < mask.rows; i++) inl += mask.data[i] ? 1 : 0;
  const H = Hm.empty() ? null : Array.from(Hm.data64F);
  [S, Dm, mask, Hm].forEach((x) => x.delete());
  // grade torta aceita é pior que nenhuma: exige muitos pontos concordando (≥ 20 e ≥ 60% dos que sobraram)
  return H && inl >= (minInl || 20) && inl >= (minFrac || 0.6) * m ? { H, inliers: inl, used: m } : null;
}
/** Cantos fortes (cinza) dentro de um polígono (pixels), para o fluxo óptico. */
function goodCorners(gray, poly, max) {
  const mask = cv.Mat.zeros(gray.rows, gray.cols, cv.CV_8UC1), pts = cv.matFromArray(poly.length, 1, cv.CV_32SC2, poly.flat().map(Math.round));
  const v = new cv.MatVector(); v.push_back(pts); cv.fillPoly(mask, v, new cv.Scalar(255));
  const out = new cv.Mat(); cv.goodFeaturesToTrack(gray, out, max, 0.01, 8, mask, 5);
  const r = []; for (let i = 0; i < out.rows; i++) r.push([out.data32F[2 * i], out.data32F[2 * i + 1]]);
  [mask, pts, out].forEach((m) => m.delete()); v.delete();
  return r;
}

// ---------------------------------------------------------------- identificação da carta (pela arte)
// Índice: pontos ORB das artes do deck (cartas-indice.json). A zona é recortada em ALTA resolução
// (quadro original da câmera), e a arte é procurada ali: ORB é invariante a rotação, então serve
// para ataque e defesa. Vence a arte com mais correspondências geometricamente consistentes.
// Busca do descritor mais parecido (Hamming) por "multi-index hashing": 256 bits em 16 pedaços de 16 bits, e cada pedaço
// também com 1 bit trocado. Medido: ~24 ms contra ~540 ms da força bruta (BFMatcher), achando 96% dos mesmos pares.
function pop32(x) { x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); x = (x + (x >>> 4)) & 0x0f0f0f0f; return Math.imul(x, 0x01010101) >>> 24; }
function buildLSH(bytes, total, probe) {
  const words = new Uint32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + total * 32));
  const NC = 16, start = new Int32Array(NC * 65537), list = new Int32Array(NC * total);
  const key = (w, o, c) => (w[o + (c >> 1)] >>> ((c & 1) * 16)) & 0xffff;
  for (let t = 0; t < total; t++) for (let c = 0; c < NC; c++) start[c * 65537 + key(words, t * 8, c) + 1]++;
  for (let c = 0; c < NC; c++) for (let v = 0; v < 65536; v++) start[c * 65537 + v + 1] += start[c * 65537 + v];
  const fill = Int32Array.from(start);
  for (let t = 0; t < total; t++) for (let c = 0; c < NC; c++) { const p = c * 65537 + key(words, t * 8, c); list[c * total + fill[p]++] = t; }
  return { words, start, list, total, NC, key, stamp: new Int32Array(total), st: 0, probe };
}
/** q: Uint8Array n×32. Devolve [{trainIdx, distance}] (1 por descritor, ou distance 999). */
function lshMatch(L, qbytes, n) {
  const q = new Uint32Array(Uint8Array.from(qbytes.subarray(0, n * 32)).buffer), out = [];
  const { words, start, list, total, NC, key, stamp } = L;
  for (let i = 0; i < n; i++) {
    const st = ++L.st, o = i * 8; let best = 999, bi = -1;
    for (let c = 0; c < NC; c++) {
      const k0 = key(q, o, c);
      for (let f = -1; f < (L.probe ? 16 : 0); f++) {
        const k = f < 0 ? k0 : k0 ^ (1 << f), b = start[c * 65537 + k], e = start[c * 65537 + k + 1];
        for (let j = b; j < e; j++) {
          const t = list[c * total + j]; if (stamp[t] === st) continue; stamp[t] = st;
          const p = t * 8; let d = 0;
          for (let w = 0; w < 8; w++) d += pop32(q[o + w] ^ words[p + w]);
          if (d < best) { best = d; bi = t; }
        }
      }
    }
    out.push({ queryIdx: i, trainIdx: bi, distance: best });
  }
  return out;
}
function loadCardIndex(json) {
  // Todas as artes num só bloco de descritores: uma única busca por quadro (bem mais rápido).
  const cards = [], owner = [], pts = [];
  let total = 0; const chunks = [];
  json.cards.forEach((c, ci) => {
    const bytes = typeof Buffer !== "undefined" ? Buffer.from(c.des, "base64") : Uint8Array.from(atob(c.des), (ch) => ch.charCodeAt(0));
    chunks.push(bytes); total += c.n;
    for (let i = 0; i < c.n; i++) { owner.push(ci); pts.push([c.pts[2 * i], c.pts[2 * i + 1]]); }
    cards.push({ passcode: c.passcode, name: c.name });
  });
  const all = new Uint8Array(total * 32); let off = 0; for (const b of chunks) { all.set(b, off); off += b.length; }
  const des = cv.matFromArray(total, 32, cv.CV_8U, Array.from(all));
  return { cards, owner, pts, des, lsh: buildLSH(all, total, true), orb: new cv.ORB(800) };
}
const ID_W = 360;
const MAX_HAMMING = 55;
// A arte encontrada precisa ter forma de arte de carta dentro da casa: quadrilátero convexo,
// área entre 8% e 70% da casa e lados não muito desiguais. Coincidências aleatórias não passam.
function plausibleArt(H, w, h) {
  const q = [[0, 0], [320, 0], [320, 320], [0, 320]].map(([x, y]) => applyH(H, x, y));
  if (!convex(q)) return false;
  const a = Math.abs(polyArea(q)) / (w * h);
  if (a < 0.08 || a > 0.7) return false;
  const L = q.map((p, i) => Math.hypot(q[(i + 1) % 4][0] - p[0], q[(i + 1) % 4][1] - p[1]));
  return Math.max(...L) / Math.min(...L) < 2.2;
}
/** rgbaHi: quadro em alta resolução; quad: casa da zona nesse quadro. Devolve {best, second, ranking}. */
function identifyCard(idx, rgbaHi, quad) {
  const w = ID_W, h = Math.round(ID_W * 1.35);
  const src = cv.matFromArray(4, 1, cv.CV_32FC2, quad.flat()), dst = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, w, 0, w, h, 0, h]);
  const M = cv.getPerspectiveTransform(src, dst), cell = new cv.Mat(), g = new cv.Mat();
  cv.warpPerspective(rgbaHi, cell, M, new cv.Size(w, h), cv.INTER_LINEAR);
  cv.cvtColor(cell, g, cv.COLOR_RGBA2GRAY);
  const kp = new cv.KeyPointVector(), des = new cv.Mat(), none = new cv.Mat();
  idx.orb.detectAndCompute(g, none, kp, des);
  const qpts = []; for (let i = 0; i < kp.size(); i++) { const p = kp.get(i).pt; qpts.push([p.x, p.y]); }
  // 1 busca contra todas as artes; agrupa as correspondências por carta; RANSAC só nas 6 melhores.
  const groups = new Map();
  if (des.rows >= 10) {
    for (const a of lshMatch(idx.lsh, des.data, des.rows)) {
      // com milhares de descritores juntos o teste de razão descarta demais: usa distância absoluta
      // (ORB: < ~55 de 256 bits) e deixa a verificação geométrica separar o certo do acaso
      if (a.distance < MAX_HAMMING) {
        const ci = idx.owner[a.trainIdx];
        if (!groups.has(ci)) groups.set(ci, { s: [], d: [] });
        const gr = groups.get(ci); gr.s.push(...idx.pts[a.trainIdx]); gr.d.push(...qpts[a.queryIdx]);
      }
    }
  }
  const ranking = [];
  const top = [...groups.entries()].sort((x, y) => y[1].s.length - x[1].s.length).slice(0, 6);
  for (const [ci, gr] of top) {
    let inl = 0;
    if (gr.s.length >= 16) {
      const sM = cv.matFromArray(gr.s.length / 2, 1, cv.CV_32FC2, gr.s), dM = cv.matFromArray(gr.d.length / 2, 1, cv.CV_32FC2, gr.d), mask = new cv.Mat();
      const H = cv.findHomography(sM, dM, cv.RANSAC, 5, mask);
      if (!H.empty() && plausibleArt(Array.from(H.data64F), w, h)) for (let i = 0; i < mask.rows; i++) inl += mask.data[i] ? 1 : 0;
      H.delete(); sM.delete(); dM.delete(); mask.delete();
    }
    ranking.push({ passcode: idx.cards[ci].passcode, name: idx.cards[ci].name, score: inl });
  }
  if (!ranking.length) ranking.push({ passcode: null, name: "—", score: 0 });
  [src, dst, M, cell, g, kp, des, none].forEach((m) => m.delete());
  ranking.sort((a, b) => b.score - a.score);
  // mesma carta pode ter várias artes: o 2º lugar é a melhor carta DIFERENTE
  const best = ranking[0], second = ranking.find((r) => r.passcode !== (best && best.passcode)) || { name: "—", score: 0 };
  return { best, second, ranking };
}

// Identificação pela ARTE recortada da carta já achada (cantos da carta: TL, TR, BR, BL). A arte fica numa posição
// fixa dentro da carta; recortada direto para 320×320 ela fica na MESMA escala e (quase) posição das artes do índice,
// então só contam correspondências que concordam num mesmo deslocamento pequeno. Funciona com a carta pequena no quadro (celular
// longe), em que o recorte da carta inteira dá poucos pontos e o RANSAC monta artes tortas. Testa 0° e 180°
// (a carta pode estar de cabeça para baixo; deitada ou em pé já vem resolvido pelos eixos da carta).
const ART_BOX = [0.12, 0.18, 0.88, 0.73];       // arte dentro da carta (frações), medido numa foto real
function identifyCardArt(idx, rgbaHi, card) {
  const Hc = (() => { const a = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, 1, 0, 1, 1, 0, 1]), b = cv.matFromArray(4, 1, cv.CV_32FC2, card.flat()); const m = cv.getPerspectiveTransform(a, b); const h = Array.from(m.data64F); a.delete(); b.delete(); m.delete(); return h; })();
  const score = new Map();
  for (const rot of [0, 1]) {
    // de cabeça para baixo: a caixa da arte vira junto (ela não fica no meio da carta na vertical)
    const [u0, v0, u1, v1] = rot ? [1 - ART_BOX[2], 1 - ART_BOX[3], 1 - ART_BOX[0], 1 - ART_BOX[1]] : ART_BOX;
    let q = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(([u, v]) => applyH(Hc, u, v));
    if (rot) q = [q[2], q[3], q[0], q[1]];
    const src = cv.matFromArray(4, 1, cv.CV_32FC2, q.flat()), dst = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, 320, 0, 320, 320, 0, 320]);
    const M = cv.getPerspectiveTransform(src, dst), art = new cv.Mat(), g = new cv.Mat();
    cv.warpPerspective(rgbaHi, art, M, new cv.Size(320, 320), cv.INTER_LINEAR); cv.cvtColor(art, g, cv.COLOR_RGBA2GRAY);
    const kp = new cv.KeyPointVector(), des = new cv.Mat(), none = new cv.Mat();
    idx.orb.detectAndCompute(g, none, kp, des);
    // O recorte pode sair alguns mm fora do lugar (medida da carta torta): os pontos da carta certa se deslocam TODOS
    // juntos. Por carta: guarda os deslocamentos (até 70 px) e a nota é o maior grupo que concorda (±20 px).
    const disp = new Map();
    if (des.rows >= 10) for (const m of lshMatch(idx.lsh, des.data, des.rows)) {
      if (m.trainIdx < 0 || m.distance >= 60) continue;
      const p = idx.pts[m.trainIdx], k = kp.get(m.queryIdx).pt, dx = k.x - p[0], dy = k.y - p[1];
      if (Math.hypot(dx, dy) >= 70) continue;
      const ci = idx.owner[m.trainIdx];
      if (!disp.has(ci)) disp.set(ci, []);
      disp.get(ci).push([dx, dy]);
    }
    for (const [ci, d] of disp) {
      let n = 0;
      for (const [x, y] of d) { let c = 0; for (const [u, v] of d) if (Math.abs(u - x) < 20 && Math.abs(v - y) < 20) c++; if (c > n) n = c; }
      score.set(ci + ":" + rot, n);
    }
    [src, dst, M, art, g, kp, des, none].forEach((x) => x.delete());
  }
  const best = new Map();                         // por carta: a melhor das 2 orientações
  for (const [key, n] of score) { const ci = Number(key.split(":")[0]); if (n > (best.get(ci) || 0)) best.set(ci, n); }
  const ranking = [...best.entries()].map(([ci, n]) => ({ passcode: idx.cards[ci].passcode, name: idx.cards[ci].name, score: n })).sort((a, b) => b.score - a.score);
  if (!ranking.length) ranking.push({ passcode: null, name: "—", score: 0 });
  const b0 = ranking[0], second = ranking.find((r) => r.passcode !== b0.passcode) || { name: "—", score: 0 };
  return { best: b0, second, ranking, byArt: true };
}

// ---------------------------------------------------------------- campo a partir de uma homografia conhecida
// Usado pelo CAMPO VIRTUAL: a grade (coluna k, fileira rr) -> imagem vem da posição que o jogador ajustou.
// Medidas padrão de um campo: zona 62 × 89 mm (carta com sleeve), passo 72 × 102 mm.
const FIELD_PITCH_M = [0.072, 0.102], ZONE_M = [0.062, 0.089];
function registerFromH(H) {
  const zones = {};
  for (let rr = 0; rr < 2; rr++) for (let k = 0; k < 7; k++) {
    const q = [[k - 0.5, rr - 0.5], [k + 0.5, rr - 0.5], [k + 0.5, rr + 0.5], [k - 0.5, rr + 0.5]].map(([x, y]) => applyH(H, x, y));
    zones[ROLE_ROWS[rr][k]] = { quad: q, center: applyH(H, k, rr), k, rr };
  }
  addExtraZones(zones, H);
  const pitchX = Math.hypot(...[0, 1].map((i) => applyH(H, 4, 0.5)[i] - applyH(H, 2, 0.5)[i])) / 2;
  const pitchZ = Math.hypot(...[0, 1].map((i) => applyH(H, 3, 1)[i] - applyH(H, 3, 0)[i]));
  return { ok: true, virtual: true, H, zones, sPx: pitchX * ZONE_M[0] / FIELD_PITCH_M[0], lPx: pitchZ * ZONE_M[1] / FIELD_PITCH_M[1] };
}


// ---------------------------------------------------------------- carta como âncora
// A mesa é "achatada" (vista de cima, em mm) a partir da homografia grade->imagem. Assim a carta volta a ter
// a proporção real (59 × 86) mesmo com o celular bem inclinado, e pode ser achada e seguida com precisão.
let PITCH_MM = [72, 102];          // passo das casas em mm; o cadastro do tapete mede o real (setPitchMM)
// Retângulo que o cadastro detecta em cada casa do tapete do responsável: ~55 × 79 mm (medido em 2026-11-28 usando
// uma carta deitada de 59 × 86 mm como régua). Com ele, a razão moldura/passo do cadastro dá o passo real em mm
// (~80 × 90 mm nesse tapete; um campo padrão tem 72 × 102).
const FRAME_MM = [55, 79];
/** Passo das casas em mm a partir de um cadastro (virtual: medidas padrão). */
function fieldPitchMM(reg) {
  if (!reg || reg.virtual) return [72, 102];
  const at = (k, rr) => applyH(reg.H, k, rr);
  const pX = Math.hypot(...[0, 1].map((i) => at(4, 0.5)[i] - at(2, 0.5)[i])) / 2, pZ = Math.hypot(...[0, 1].map((i) => at(3, 1)[i] - at(3, 0)[i]));
  const px = FRAME_MM[0] / (reg.sPx / pX), pz = FRAME_MM[1] / (reg.lPx / pZ);
  return px > 60 && px < 130 && pz > 85 && pz < 160 ? [px, pz] : [72, 102];
}
function setPitchMM(p) { PITCH_MM = p; }
/** Vista de cima ao redor do ponto (gk, gr) da grade. ppm = pixels por mm. */
function rectify(rgba, Hg, gk, gr, halfK, halfR, ppm) {
  const W = Math.round(2 * halfK * PITCH_MM[0] * ppm), H = Math.round(2 * halfR * PITCH_MM[1] * ppm);
  const G = [1 / (ppm * PITCH_MM[0]), 0, gk - halfK, 0, 1 / (ppm * PITCH_MM[1]), gr - halfR, 0, 0, 1];
  const M = mul3(Hg, G);                                   // pixel da vista de cima -> pixel da imagem
  const Mm = cv.matFromArray(3, 3, cv.CV_64F, M), out = new cv.Mat();
  cv.warpPerspective(rgba, out, Mm, new cv.Size(W, H), cv.INTER_LINEAR | cv.WARP_INVERSE_MAP, cv.BORDER_REPLICATE);
  Mm.delete();
  return { img: out, W, H, toGrid: (u, v) => [gk - halfK + u / (ppm * PITCH_MM[0]), gr - halfR + v / (ppm * PITCH_MM[1])] };
}
/** Procura uma carta perto do ponto (gk, gr). Devolve { gk, gr, th, s, l } (centro na grade; ângulo; lados em mm) ou null. */
function findCardNear(rgba, Hg, gk, gr) {
  const ppm = 2, R = rectify(rgba, Hg, gk, gr, 1.1, 0.8, ppm);
  const c = findCandidates(R.img, 0.05, 0.5); R.img.delete();
  // carta 59 × 86 mm. A moldura impressa da casa (~55 × 79) tem quase a mesma proporção: separa pela área (carta ≈ 5100 mm²)
  const ok = c.filter(([, , s, l]) => s / ppm > 52 && s / ppm < 67 && l / ppm > 79 && l / ppm < 95 && (s / ppm) * (l / ppm) > 4700);
  // agrupa candidatos iguais (vários limiares acham a mesma carta) e escolhe o grupo mais forte e mais central
  const groups = [];
  for (const r of ok) {
    const g = groups.find((g) => Math.hypot(g.x - r[0], g.y - r[1]) < 0.3 * g.s);
    if (g) g.m.push(r); else groups.push({ x: r[0], y: r[1], s: r[2], m: [r] });
  }
  let best = null;
  for (const g of groups) {
    const md = (i) => median(g.m.map((r) => r[i]));
    const x = md(0), y = md(1), d = Math.hypot(x - R.W / 2, y - R.H / 2) / (ppm * 60);
    const score = g.m.length / (1 + d * d);
    if (!best || score > best.score) {
      const th = 0.5 * Math.atan2(g.m.reduce((a, r) => a + r[5], 0), g.m.reduce((a, r) => a + r[4], 0));
      best = { score, x, y, th, s: md(2) / ppm, l: md(3) / ppm };
    }
  }
  if (!best) return null;
  const [k, r] = R.toGrid(best.x, best.y);
  // vista de cima em mm iguais nos 2 eixos: lado longo mais perto da horizontal (eixo das colunas) = carta deitada
  return { gk: k, gr: r, th: best.th, s: best.s, l: best.l, def: Math.abs(Math.cos(best.th)) > Math.abs(Math.sin(best.th)) };
}
// Plano B quando findCardNear não acha (cartas encostadas, borda fraca, passo em mm errado): compara a vista de
// cima atual com a do cadastro (casa vazia). O que mudou e tem tamanho de carta é a carta; a direção do lado
// longo diz ATK/DEF. Tolerante a tamanho (só a direção importa aqui).
function findCardByDiff(rgba, Hg, gk, gr, ref, tol = 1) {
  const ppm = 2, R = rectify(rgba, Hg, gk, gr, 1.1, 0.8, ppm);
  const d = new cv.Mat(), g = new cv.Mat(), bw = new cv.Mat();
  cv.absdiff(R.img, ref, d); R.img.delete();
  cv.cvtColor(d, g, cv.COLOR_RGBA2GRAY); d.delete();
  cv.threshold(g, bw, 40, 255, cv.THRESH_BINARY); g.delete();
  const k7 = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(7, 7)), k15 = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(15, 15));
  cv.morphologyEx(bw, bw, cv.MORPH_OPEN, k7);            // tira linhas finas (grade um pouco fora do lugar)
  cv.morphologyEx(bw, bw, cv.MORPH_CLOSE, k15);          // junta a carta (arte e texto mudam em partes)
  k7.delete(); k15.delete();
  const cs = new cv.MatVector(), hi = new cv.Mat();
  cv.findContours(bw, cs, hi, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE); bw.delete(); hi.delete();
  // mancha com cara de carta (lados 42–72 × 62–105 mm, proporção 1,15–2,1) mais perto do centro da casa (≤ 45 mm)
  let best = null;
  for (let i = 0; i < cs.size(); i++) {
    const c = cs.get(i), a = cv.contourArea(c);
    if (a > 1500 * ppm * ppm) {
      const m = cv.moments(c), rr = cv.minAreaRect(c);
      const l = Math.max(rr.size.width, rr.size.height) / ppm, s = Math.min(rr.size.width, rr.size.height) / ppm;
      const x = m.m10 / m.m00, y = m.m01 / m.m00, d = Math.hypot(x - R.W / 2, y - R.H / 2) / ppm;
      if (s > 42 && s < 72 * tol && l > 62 && l < 105 * tol && l / s > 1.15 / tol && l / s < 2.1 && d < 45 * tol && (!best || d < best.d))
        best = { d, x, y, th: 0.5 * Math.atan2(2 * m.mu11, m.mu20 - m.mu02), s, l };
    }
    c.delete();
  }
  cs.delete();
  if (!best) return null;
  const [k, r] = R.toGrid(best.x, best.y);
  return { gk: k, gr: r, th: best.th, s: best.s, l: best.l, def: Math.abs(Math.cos(best.th)) > Math.abs(Math.sin(best.th)), byDiff: true };
}
/** Carta DEITADA numa casa: as pontas dela (86 mm) saem pelos DOIS lados da moldura (55 mm), onde o cadastro tem só o vão escuro.
 * m = menor das 2 frações de pixels mudados nas faixas |x| 31–39 mm (melhor deslocamento ±8 mm). Medido (800 px): deitadas
 * 0,66–0,96 (11h03, M2/M4); cartas em pé ≤ 0,52 (10h54_1, M1–M4). Mão na casa também sobe: quem usa exige leituras repetidas. */
function wingScore(rgba, Hg, gk, gr, ref) {
  const ppm = 2, R = rectify(rgba, Hg, gk, gr, 1.1, 0.8, ppm), a = new cv.Mat(), b = new cv.Mat();
  cv.cvtColor(R.img, a, cv.COLOR_RGBA2GRAY); cv.cvtColor(ref, b, cv.COLOR_RGBA2GRAY); R.img.delete();
  cv.GaussianBlur(a, a, new cv.Size(7, 7), 2); cv.GaussianBlur(b, b, new cv.Size(7, 7), 2);
  const A = a.data, B = b.data, W = a.cols, H = a.rows;
  let sa = 0, sb = 0; for (let i = 0; i < A.length; i++) { sa += A[i]; sb += B[i]; }
  const g = sb / Math.max(sa, 1);
  const frac = (x0, x1) => { let n = 0, c = 0; for (let y = -22; y <= 22; y += 1) for (let x = x0; x <= x1; x += 1) {
    const u = Math.round(W / 2 + x * ppm), v = Math.round(H / 2 + y * ppm); if (u < 0 || v < 0 || u >= W || v >= H) continue; const i = v * W + u; n++; if (Math.abs(A[i] * g - B[i]) > 25) c++; } return n ? c / n : 0; };
  let best = null;
  for (let sh = -8; sh <= 8; sh += 2) { const l = frac(sh - 39, sh - 31), r = frac(sh + 31, sh + 39); const m = Math.min(l, r); if (!best || m > best.m) best = { m, M: Math.max(l, r), sh }; }
  a.delete(); b.delete(); return best;
}
/** Cantos da carta na imagem (para recortar e identificar), ampliados por "grow". */
// Variações da carta achada para recortar a arte: a medida pode sair inflada por borda clara, sombra ou reflexo de um
// lado; aí a carta real (59 × 86 mm) encosta num lado do retângulo medido. Devolve: medida, nominal no centro e
// nominal encostada em cada lado que sobrou mais de 2 mm.
function cardVariants(card) {
  const ul = [Math.cos(card.th), Math.sin(card.th)], us = [ul[1], -ul[0]], out = [card, { ...card, s: 59, l: 86 }];
  const at = (a, b) => ({ ...card, s: 59, l: 86, gk: card.gk + (a * us[0] + b * ul[0]) / PITCH_MM[0], gr: card.gr + (a * us[1] + b * ul[1]) / PITCH_MM[1] });
  const ds = (card.s - 59) / 2, dl = (card.l - 86) / 2;
  if (ds > 2) out.push(at(ds, 0), at(-ds, 0));
  if (dl > 2) out.push(at(0, dl), at(0, -dl));
  return out;
}
function cardQuad(Hg, card, grow) {
  const ul = [Math.cos(card.th), Math.sin(card.th)], us = [ul[1], -ul[0]]   /* sentido horário: senão o recorte sai espelhado e a arte não é reconhecida */, s = (card.s * grow) / 2, l = (card.l * grow) / 2;
  return [[-s, -l], [s, -l], [s, l], [-s, l]].map(([a, b]) => {
    const dx = a * us[0] + b * ul[0], dz = a * us[1] + b * ul[1];
    return applyH(Hg, card.gk + dx / PITCH_MM[0], card.gr + dz / PITCH_MM[1]);
  });
}
// Miniatura de cor: plano B para arte que o ORB não pega na câmera (Drake Shark: 0 pontos). Compara a cor (32 × 32, normalizada)
// do recorte da arte na carta nominal (59 × 86) no centro da casa, nas 4 orientações e com pequenos deslocamentos.
const THUMB = 32, THUMB_SHIFTS = [-6, -3, 0, 3, 6];
function thumbNorm(rgb) { const n = rgb.length / 3, v = new Float32Array(rgb.length); for (let c = 0; c < 3; c++) { let m = 0; for (let i = 0; i < n; i++) m += rgb[i * 3 + c]; m /= n; for (let i = 0; i < n; i++) v[i * 3 + c] = rgb[i * 3 + c] - m; } let s = 0; for (const x of v) s += x * x; s = Math.sqrt(s) || 1; for (let i = 0; i < v.length; i++) v[i] /= s; return v; }
/** thumbs: [{passcode, name, v}] → melhor { c (correlação -1..1), t, card } */
function thumbMatch(thumbs, rgbaHi, Hg, gk, gr, s) {
  let best = null;
  const o = new cv.Mat(), t = new cv.Mat(), dst = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, 96, 0, 96, 96, 0, 96]);
  for (const th of [Math.PI / 2, -Math.PI / 2, 0, Math.PI]) for (const dx of THUMB_SHIFTS) for (const dy of THUMB_SHIFTS) {
    const card = { gk: gk + dx / PITCH_MM[0], gr: gr + dy / PITCH_MM[1], th, s: 59, l: 86, def: Math.abs(Math.cos(th)) > 0.5 };
    const Q = cardQuad(Hg, card, 1.0).map(([u, v]) => [u * s, v * s]);
    const u = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, 1, 0, 1, 1, 0, 1]), q = cv.matFromArray(4, 1, cv.CV_32FC2, Q.flat()), m = cv.getPerspectiveTransform(u, q), h = Array.from(m.data64F);
    const art = [[ART_BOX[0], ART_BOX[1]], [ART_BOX[2], ART_BOX[1]], [ART_BOX[2], ART_BOX[3]], [ART_BOX[0], ART_BOX[3]]].map(([x, y]) => applyH(h, x, y));
    const a = cv.matFromArray(4, 1, cv.CV_32FC2, art.flat()), M = cv.getPerspectiveTransform(a, dst);
    cv.warpPerspective(rgbaHi, o, M, new cv.Size(96, 96), cv.INTER_LINEAR); cv.resize(o, t, new cv.Size(THUMB, THUMB), 0, 0, cv.INTER_AREA);
    const rgb = new Float32Array(THUMB * THUMB * 3); for (let i = 0; i < THUMB * THUMB; i++) for (let c = 0; c < 3; c++) rgb[i * 3 + c] = t.data[i * 4 + c];
    [u, q, m, a, M].forEach((x) => x.delete());
    const v = thumbNorm(rgb);
    for (const th_ of thumbs) { let c = 0; for (let j = 0; j < v.length; j++) c += v[j] * th_.v[j]; if (!best || c > best.c) best = { c, t: th_, card }; }
  }
  [o, t, dst].forEach((x) => x.delete());
  return best;
}
const TRK_PPM = 1;
/** Guarda a aparência da carta (vista de cima) para segui-la nos próximos quadros. */
function cardTemplate(rgba, Hg, card) {
  const bw = Math.abs(card.s * Math.cos(card.th)) + Math.abs(card.l * Math.sin(card.th));   // caixa da carta em mm
  const bh = Math.abs(card.s * Math.sin(card.th)) + Math.abs(card.l * Math.cos(card.th));
  const R = rectify(rgba, Hg, card.gk, card.gr, (bw / 2) / PITCH_MM[0], (bh / 2) / PITCH_MM[1], TRK_PPM);
  const g = new cv.Mat(); cv.cvtColor(R.img, g, cv.COLOR_RGBA2GRAY); R.img.delete();
  return g;
}
/** Acha a carta de novo perto de onde ela estava (gk, gr). Devolve { gk, gr, score }. */
function trackCard(rgba, Hg, gk, gr, tpl) {
  const R = rectify(rgba, Hg, gk, gr, 0.62 + tpl.cols / 2 / PITCH_MM[0], 0.45 + tpl.rows / 2 / PITCH_MM[1], TRK_PPM);
  const g = new cv.Mat(), res = new cv.Mat(); cv.cvtColor(R.img, g, cv.COLOR_RGBA2GRAY); R.img.delete();
  cv.matchTemplate(g, tpl, res, cv.TM_CCOEFF_NORMED);
  const mm = cv.minMaxLoc(res); g.delete(); res.delete();
  const [k, r] = R.toGrid(mm.maxLoc.x + tpl.cols / 2, mm.maxLoc.y + tpl.rows / 2);
  return { gk: k, gr: r, score: mm.maxVal };
}

// ---------------------------------------------------------------- encaixar a grade nas molduras do tapete
// Parte de uma grade aproximada (campo virtual ajustado à mão, ou análise automática meio torta) e a encaixa nas
// molduras das 14 casas: numa vista de cima as casas viram retângulos de tamanho conhecido. 1) busca global de
// deslocamento/giro/escala que põe as bordas das 14 molduras sobre bordas fortes da imagem; 2) cada casa se ajusta
// sozinha (±12 mm); 3) homografia nova pelos 14 centros. Repete 2×.
const SNAP_PPM = 1.5;
function edgeMap(rgba) {
  const g = new cv.Mat(), gx = new cv.Mat(), gy = new cv.Mat(), mag = new cv.Mat();
  cv.cvtColor(rgba, g, cv.COLOR_RGBA2GRAY); cv.GaussianBlur(g, g, new cv.Size(3, 3), 0);
  cv.Sobel(g, gx, cv.CV_32F, 1, 0); cv.Sobel(g, gy, cv.CV_32F, 0, 1);
  // separados: borda vertical da moldura só conta |gx|, horizontal só |gy| (redemoinhos e texto pesam menos)
  const out = { w: gx.cols, h: gx.rows, dx: Float32Array.from(gx.data32F).map(Math.abs), dy: Float32Array.from(gy.data32F).map(Math.abs) };
  [g, gx, gy, mag].forEach((m) => m.delete());
  return out;
}
function zoneOutline(stepMm) {          // pontos (mm, em volta do centro da casa) da borda de uma moldura
  const [w, h] = [ZONE_M[0] * 1000, ZONE_M[1] * 1000], pts = [];
  for (let x = -w / 2; x <= w / 2; x += stepMm) pts.push([x, -h / 2, 1], [x, h / 2, 1]);      // 1: borda horizontal
  for (let y = -h / 2; y <= h / 2; y += stepMm) pts.push([-w / 2, y, 0], [w / 2, y, 0]);
  return pts;
}
function snapGrid(rgba, H0) {
  let H = H0.slice();
  const P = [FIELD_PITCH_M[0] * 1000, FIELD_PITCH_M[1] * 1000], ol = zoneOutline(4);
  const cells = []; for (let rr = 0; rr < 2; rr++) for (let k = 0; k < 7; k++) cells.push([k, rr]);
  let lastScore = 0;
  for (let it = 0; it < 2; it++) {
    const R = rectify(rgba, H, 3, 0.5, 4.2, 1.6, SNAP_PPM), E = edgeMap(R.img); R.img.delete();
    // mm da vista de cima (origem no centro da grade k=3, rr=0.5) -> pixel
    const ox = 4.2 * P[0] * SNAP_PPM, oy = 1.6 * P[1] * SNAP_PPM;
    const sample = (x, y, hz) => { const u = Math.round(ox + x * SNAP_PPM), v = Math.round(oy + y * SNAP_PPM); return u >= 0 && v >= 0 && u < E.w && v < E.h ? (hz ? E.dy : E.dx)[v * E.w + u] : 0; };
    const centers = cells.map(([k, rr]) => [(k - 3) * P[0], (rr - 0.5) * P[1]]);
    const scoreAt = (tx, ty, a, s, list) => {
      const c = Math.cos(a) * s, sn = Math.sin(a) * s; let sum = 0;
      for (const [cx, cy] of list) { const X = c * cx - sn * cy + tx, Y = sn * cx + c * cy + ty; for (const [px, py, hz] of ol) sum += sample(X + c * px - sn * py, Y + sn * px + c * py, hz); }
      return sum;
    };
    // 1) busca global, grossa e depois fina
    let best = { tx: 0, ty: 0, a: 0, s: 1, v: -1 };
    const span = it === 0 ? 1 : 0.4;
    for (const [st, ang, sc] of [[6 * span, 0.035 * span, 0.04 * span], [2 * span, 0.012 * span, 0.015 * span]]) {
      const b0 = { ...best };
      for (let tx = b0.tx - 6 * st; tx <= b0.tx + 6 * st; tx += st) for (let ty = b0.ty - 6 * st; ty <= b0.ty + 6 * st; ty += st)
        for (let a = b0.a - 3 * ang; a <= b0.a + 3 * ang + 1e-9; a += ang) for (let s = b0.s - 3 * sc; s <= b0.s + 3 * sc + 1e-9; s += sc) {
          const v = scoreAt(tx, ty, a, s, centers); if (v > best.v) best = { tx, ty, a, s, v };
        }
    }
    // 2) cada casa se ajusta sozinha
    const c = Math.cos(best.a) * best.s, sn = Math.sin(best.a) * best.s;
    const src = [], dst = [];
    for (let i = 0; i < cells.length; i++) {
      const [cx, cy] = centers[i]; let X = c * cx - sn * cy + best.tx, Y = sn * cx + c * cy + best.ty, bv = -1, bx = X, by = Y;
      for (let dx = -12; dx <= 12; dx += 2) for (let dy = -12; dy <= 12; dy += 2) { const v = scoreAt(X + dx, Y + dy, best.a, best.s, [[0, 0]]); if (v > bv) { bv = v; bx = X + dx; by = Y + dy; } }
      src.push(cells[i][0], cells[i][1]); dst.push(...applyH(mul3(H, [1 / P[0], 0, 3, 0, 1 / P[1], 0.5, 0, 0, 1]), bx, by));
    }
    const sM = cv.matFromArray(14, 1, cv.CV_32FC2, src), dM = cv.matFromArray(14, 1, cv.CV_32FC2, dst);
    const Hn = cv.findHomography(sM, dM, cv.RANSAC, 0.15 * Math.hypot(dst[2] - dst[0], dst[3] - dst[1]));
    sM.delete(); dM.delete();
    if (!Hn.empty()) H = Array.from(Hn.data64F);
    Hn.delete();
    lastScore = best.v / (14 * ol.length);
  }
  return { H, score: lastScore };
}

// ---------------------------------------------------------------- guarda de deformação do rastreio
// Quanto o contorno do campo (4 cantos na imagem) mudou de área e de proporção entre duas posições.
// Devolve a maior variação relativa (0,15 = 15%). Pura: testável sem câmera.
function quadDeform(qa, qb) {
  const len = (q, i) => Math.hypot(q[(i + 1) % 4][0] - q[i][0], q[(i + 1) % 4][1] - q[i][1]);
  const ratio = (q) => (len(q, 0) + len(q, 2)) / Math.max(1e-6, len(q, 1) + len(q, 3));
  const aa = Math.abs(polyArea(qa)), ab = Math.abs(polyArea(qb));
  if (!(aa > 0) || !(ab > 0) || !convex(qa)) return Infinity;
  return Math.max(Math.abs(aa / ab - 1), Math.abs(ratio(qa) / ratio(qb) - 1));
}

if (typeof module !== "undefined") module.exports = { wingScore, findCardByDiff, flowTrack, goodCorners, cardVariants, identifyCardArt, fieldPitchMM, setPitchMM, getPitchMM: () => PITCH_MM, registerAuto, tiltRectifier, quadDeform, snapGrid, rectify, findCardNear, cardQuad, cardTemplate, trackCard, registerFromH, loadCardIndex, identifyCard, acceptKey, patchMotion, freeTracker, makeTracker, trackFrame, mul3, rowSimilarity, findCandidates, clusterZones, findRows, pickNearPair, registerNearHalf, zonePatch, readZone, applyH, ROLE_ROWS, thumbNorm, thumbMatch };
