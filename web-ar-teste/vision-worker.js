/* Visão em segundo plano (Web Worker): rastreio do tapete, leitura das casas e identificação das cartas.
 * Roda fora da linha da tela, então as animações não travam enquanto a câmera é analisada.
 * O app manda quadros (ImageBitmap) e pedidos; este worker guarda o estado da visão e devolve resultados simples.
 *
 * Rastreio por quadro, nesta ordem:
 *  1) fluxo óptico (Lucas-Kanade) dos cantos das molduras e cantos fortes do tapete desde o último quadro aceito,
 *     com a previsão do giroscópio como ponto de partida;
 *  2) a cada ~1 s (ou se o fluxo falhar), ORB contra o quadro do cadastro (posição absoluta: corrige a deriva);
 *  3) guarda de deformação.
 */
"use strict";
const VQ = self.location.search.replace(/[&?]papel=\w+/, "");    // versão (cache do celular); o papel ("id") não muda os arquivos
importScripts("lib/opencv-4.10.0.js", "mat.js" + VQ);

const WEAK_INLIERS = 40, HOLD_PX = 4, DEFORM_MAX = 0.6, DEFORM_CONFIRM = 5, MAX_SIMULTANEOUS = 6;
const ORB_EVERY = 15, ORB_FIX_INLIERS = 60, ORB_FIX_PX = 2.5, RELOC_INLIERS = 40;
const ID_MIN = 12, ID_ART_MIN = 10;
const DEF_WING_MIN = 0.6;
const END_UP_MIN = 0.45, END_RATIO = 1.2;
const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

let ready = false, cardIndex = null;
let reg = null, tracker = null, prevGray = null, lastLo = null, lastHtrack = null, lastHg = null;
let fixedCam = false, deformRun = null, frameN = 0;
let empty = {}, lastPatch = {}, regPts = [], prevRaw = {}, stableN = 0;
const STABLE_ACCEPT = 3;

// ---------------------------------------------------------------- utilidades
function inv3(m) {
  const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C;
  return [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map((v) => v / det);
}
const apH = (h, p) => applyH(h, p[0], p[1]);
let off = null, offCtx = null;
function bitmapToMat(bmp) {
  if (!off || off.width !== bmp.width || off.height !== bmp.height) { off = new OffscreenCanvas(bmp.width, bmp.height); offCtx = off.getContext("2d", { willReadFrequently: true }); }
  offCtx.drawImage(bmp, 0, 0); bmp.close();
  return cv.matFromImageData(offCtx.getImageData(0, 0, off.width, off.height));
}
function refCorners() { return [reg.zones.FIELD.quad[0], reg.zones.GY.quad[1], reg.zones.MAIN_DECK.quad[2], reg.zones.EXTRA_DECK.quad[3]]; }
function cornerMove(Ha, Hb) { return Math.max(...refCorners().map((p) => { const a = apH(Ha, p), b = apH(Hb, p); return Math.hypot(a[0] - b[0], a[1] - b[1]); })); }
let zoneActive = {}, lastObsOK = {};
// Zona visível = os 4 cantos dentro da imagem (tolerando um corte de até `cut` × o lado da casa nas comuns). Fora da imagem o recorte
// sai preto e lia "carta"/"vazia" a esmo: agora a casa fica SEM leitura (estado mantido), não vira remoção.
function quadInFrame(q, W, H, margin) { return q.every((p) => p[0] >= margin && p[1] >= margin && p[0] <= W - margin && p[1] <= H - margin); }
function zoneVisible(z, W, H) {
  if (z.extra) return quadInFrame(z.quad, W, H, 2);
  const side = Math.hypot(z.quad[1][0] - z.quad[0][0], z.quad[1][1] - z.quad[0][1]), cut = 0.25 * side;
  return z.quad.every((p) => p[0] >= -cut && p[1] >= -cut && p[0] <= W + cut && p[1] <= H + cut);
}
function zonesFor(H) { const zones = {}; for (const [k, z] of Object.entries(reg.zones)) zones[k] = { quad: z.quad.map((p) => apH(H, p)), extra: !!z.extra }; return zones; }
// Grade plausível? Um tapete plano visto por uma câmera dá H = K·[r1 r2 t]·escala: as duas primeiras colunas de
// K⁻¹·H (em mm) têm o mesmo tamanho e são perpendiculares, de QUALQUER ângulo. Grade torta/espelhada quebra isso.
// Compara com o próprio cadastro (absorve erro de FOV do aparelho). Antes a guarda comparava com o quadro anterior
// (área/proporção ≤ 15%) e travava a grade sempre que o celular aproximava, afastava ou girava rápido.
let HFOV_DEG = 68;                 // campo de visão da lente em uso (vem do app no cadastro)
function shapeOf(Htrack, W, Hh) {
  const f = W / 2 / Math.tan((HFOV_DEG * Math.PI) / 360), Ki = [1 / f, 0, -W / 2 / f, 0, 1 / f, -Hh / 2 / f, 0, 0, 1];
  const M = mul3(Ki, mul3(mul3(Htrack, reg.H), [1 / PITCH_MM[0], 0, 0, 0, 1 / PITCH_MM[1], 0, 0, 0, 1]));
  const c1 = [M[0], M[3], M[6]], c2 = [M[1], M[4], M[7]], n1 = Math.hypot(...c1), n2 = Math.hypot(...c2);
  return { ratio: n1 / n2, cos: (c1[0] * c2[0] + c1[1] * c2[1] + c1[2] * c2[2]) / (n1 * n2), front: M[8] * Math.sign(M[8] || 1) > 0 };
}
let shape0 = null;
function poseOk(Hnew) {
  if (!shape0) return true;
  const s = shapeOf(Hnew, shape0.W, shape0.H);
  return Math.abs(Math.log(s.ratio / shape0.ratio)) < 0.3 && Math.abs(s.cos - shape0.cos) < 0.3;
}
function deformOk(Hnew) {
  if (!poseOk(Hnew)) return false;
  const qn = refCorners().map((p) => apH(Hnew, p)), qo = refCorners().map((p) => apH(lastHtrack, p));
  if (quadDeform(qn, qo) <= DEFORM_MAX) { deformRun = null; return true; }
  deformRun = deformRun && quadDeform(qn, deformRun.q) <= DEFORM_MAX ? { q: qn, n: deformRun.n + 1 } : { q: qn, n: 1 };
  if (deformRun.n >= DEFORM_CONFIRM) { deformRun = null; return true; }
  return false;
}

// ---------------------------------------------------------------- rastreio
// Pontos do campo no quadro do cadastro: cantos e meios das bordas de cada casa.
function buildRegPts() {
  regPts = [];
  for (const z of Object.values(reg.zones)) {
    if (z.extra) continue;                          // o rastreio segue só as 14 casas do cadastro (comportamento já medido)
    const q = z.quad;
    for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4]; regPts.push(a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]); }
  }
}
function flowStep(gray, W, H, Hgyro) {
  if (!prevGray || !lastHtrack) return null;
  const inside = (p) => p[0] > 4 && p[1] > 4 && p[0] < W - 4 && p[1] < H - 4;
  // 1º só os cantos/meios das molduras (rápido, ~metade do tempo); se não der (campo virtual sem molduras, muita
  // coisa coberta), junta cantos fortes do tapete
  const run = (p0) => flowTrack(prevGray, gray, p0, Hgyro ? p0.map((p) => apH(Hgyro, p)) : null);
  let p0 = regPts.map((p) => apH(lastHtrack, p)).filter(inside);
  let f = reg.virtual ? null : run(p0);
  if (!f) {
    const field = refCorners().map((p) => apH(lastHtrack, p));
    try { p0 = p0.concat(goodCorners(prevGray, field, 80).filter(inside)); } catch (e) { /* campo fora da tela */ }
    f = run(p0);
  }
  // Reserva pelo CHÃO: o tapete está em cima do chão (mesmo plano). Sem pontos do tapete (celular apontando para outro lado, mão,
  // muito inclinado: 22h44_1, 2,7 s e 5 s com a pose congelada e a grade parada enquanto o celular andava), segue cantos de
  // QUALQUER parte da imagem e aplica o movimento do plano dominante à pose. A pose assim NÃO é confiável para ler casas
  // (inliers = 0, zone-logic pula) e o ORB continua a cada quadro até achar o tapete de novo (`floor`).
  if (!f && !reg.virtual) {
    try {
      const out = new cv.Mat(); cv.goodFeaturesToTrack(prevGray, out, 160, 0.01, 10);
      const pts = []; for (let i = 0; i < out.rows; i++) { const x = out.data32F[2 * i], y = out.data32F[2 * i + 1]; if (inside([x, y])) pts.push([x, y]); }
      out.delete();
      const g = flowTrack(prevGray, gray, pts, Hgyro ? pts.map((p) => apH(Hgyro, p)) : null, 0.4, 25);
      if (g) { T.floorN = (T.floorN || 0) + 1; return { H: mul3(g.H, lastHtrack), inliers: 0, flow: true, floor: true, pending: null }; }
    } catch (e) { console.error(e); }
  }
  if (!f) return null;
  return { H: mul3(f.H, lastHtrack), inliers: f.inliers, flow: true, pending: null };
}
// Contra a deriva (erros pequenos de quadro a quadro somando): a cada REF_EVERY leituras, o quadro do CADASTRO é
// entortado para a posição estimada agora e o fluxo óptico mede quanto ainda falta. Mesma perspectiva dos dois
// lados, então o fluxo acha bem; a correção é absoluta (não acumula).
let refGray = null, failN = 0, lastZn = null;
const CONSEC_MAX = 12, SUSPECT_FRAMES = 30, SUSPECT_INLIERS = 25; let consecRun = 0, suspectN = 0;
const REF_EVERY = 3, REF_MAX_PX = 60;
// Correlação (ZNCC) entre o cadastro entortado pela pose H e o quadro atual, em 1/4 do tamanho (barato).
// Medido no Poco (v1.14.2): pose certa 85–91%, grade no lugar errado 3%.
let refSmall = null;
const ZN_OK = 0.3;
function znOf(gray, Htrack) {
  if (!refSmall) return null;
  const W = gray.cols >> 2, H = gray.rows >> 2, S = [0.25, 0, 0, 0, 0.25, 0, 0, 0, 1], Si = [4, 0, 0, 0, 4, 0, 0, 0, 1];
  const Hs = cv.matFromArray(3, 3, cv.CV_64F, mul3(S, mul3(Htrack, Si))), a = new cv.Mat(), b = new cv.Mat(), r = new cv.Mat();
  let z = null;
  try {
    cv.warpPerspective(refSmall, a, Hs, new cv.Size(W, H), cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(0));
    cv.resize(gray, b, new cv.Size(W, H), 0, 0, cv.INTER_AREA);
    // por pedaços (4 × 3): mão/sombra cobre alguns pedaços, pose errada estraga todos -> 2º melhor terço (percentil 67)
    const tw = Math.floor(W / 4), th = Math.floor(H / 3), sc = [];
    for (let j = 0; j < 3; j++) for (let i = 0; i < 4; i++) {
      const R = new cv.Rect(i * tw, j * th, tw, th), pa = a.roi(R), pb = b.roi(R);
      const ms = new cv.Mat(), sd = new cv.Mat(); cv.meanStdDev(pa, ms, sd);
      if (sd.data64F[0] >= 6) { cv.matchTemplate(pa, pb, r, cv.TM_CCOEFF_NORMED); const v = r.data32F[0]; if (Number.isFinite(v)) sc.push(v); }
      [pa, pb, ms, sd].forEach((m) => m.delete());
    }
    if (sc.length >= 3) { sc.sort((x, y) => x - y); z = sc[Math.floor(0.67 * (sc.length - 1))]; }
  } catch (e) { z = null; }
  [Hs, a, b, r].forEach((m) => m.delete());
  return Number.isFinite(z) ? z : null;
}
function refAlign(gray, Htrack) {
  if (!refGray || reg.virtual) return null;
  const W = gray.cols, H = gray.rows, Hm = cv.matFromArray(3, 3, cv.CV_64F, Htrack), warped = new cv.Mat();
  cv.warpPerspective(refGray, warped, Hm, new cv.Size(W, H), cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(0)); Hm.delete();
  const p0 = regPts.map((p) => apH(Htrack, p)).filter((p) => p[0] > 8 && p[1] > 8 && p[0] < W - 8 && p[1] < H - 8);
  let f = null; try { f = flowTrack(warped, gray, p0, null); } catch (e) { console.error(e); }
  warped.delete();
  if (!f) return null;
  const Hn = mul3(f.H, Htrack);
  return cornerMove(Hn, Htrack) < REF_MAX_PX ? { H: Hn, inliers: f.inliers } : null;
}

// Correção por BLOCOS contra a deriva (diagnóstico 22h09: a grade ficou 25–60 px fora do tapete com zn 0,8–0,9 e 100+ pontos de
// fluxo; a correlação mediana de blocos do cadastro com o quadro era 0,02–0,2 e passa a 0,84–0,94 depois desta correção).
// O quadro atual é entortado de volta para o espaço do cadastro; blocos com textura do cadastro são procurados (ZNCC) em volta
// da posição atual; uma homografia RANSAC dos deslocamentos corrige a pose. Só vale se a correlação mediana dos blocos sobe.
const BLK_EVERY = 6, BLK_EVERY_OK = 15, BLK_OK = 0.85, BLK_MIN_INL = 10, BLK_GAIN = 0.03, BLK_MAX_PX = 100;
let blkRef = null, blkNext = 0;                                   // { W, H, B, S, blocks: [{ x, y, t: Mat }] } (blocos do cadastro, já suavizados)
function freeBlocks() { freeBlocksQ(); if (blkRef) { for (const b of blkRef.blocks) b.t.delete(); blkRef = null; } }
// Tudo em METADE da resolução (custo ~1/3; a correção só precisa de 1–2 px do quadro inteiro, a grade tem ~60 px por casa).
const BLK_S = [0.5, 0, 0, 0, 0.5, 0, 0, 0, 1], BLK_SI = [2, 0, 0, 0, 2, 0, 0, 0, 1];
function buildBlocks() {
  freeBlocks(); consecRun = 0; suspectN = 0; if (!refGray) return;
  const sm = new cv.Mat(); cv.resize(refGray, sm, new cv.Size(refGray.cols >> 1, refGray.rows >> 1), 0, 0, cv.INTER_AREA);
  const W = sm.cols, H = sm.rows, B = (Math.round(W * 0.08) >> 1) << 1, S = Math.round(W * 0.07), step = Math.round(W * 0.10);
  const blur = new cv.Mat(); cv.GaussianBlur(sm, blur, new cv.Size(0, 0), 1.0, 1.0); sm.delete();
  const blocks = [];
  for (let y = S + B / 2; y < H - S - B / 2; y += step) for (let x = S + B / 2; x < W - S - B / 2; x += step) {
    const roi = blur.roi(new cv.Rect(x - B / 2, y - B / 2, B, B)), ms = new cv.Mat(), sd = new cv.Mat(); cv.meanStdDev(roi, ms, sd);
    if (sd.data64F[0] >= 6) blocks.push({ x, y, t: roi.clone() });
    roi.delete(); ms.delete(); sd.delete();
  }
  blur.delete(); blkRef = { W, H, B, S, blocks, fullW: refGray.cols, fullH: refGray.rows };
}
/** Encaixe da pose no cadastro: correlação mediana dos blocos, sem procurar deslocamento. Sensível a poucos px (o znOf não é). */
function blockScore(gray, Htrack) {
  if (!refGray || reg.virtual) return null;
  if (!blkRef || blkRef.fullW !== refGray.cols || blkRef.fullH !== refGray.rows) buildBlocks();
  if (!blkRef || blkRef.blocks.length < 8 || gray.cols !== blkRef.fullW || gray.rows !== blkRef.fullH) return null;
  const { W, H, B, blocks } = blkRef, half = new cv.Mat(), blur = new cv.Mat(), wf = new cv.Mat(), res = new cv.Mat(), z = [];
  const Hi = cv.matFromArray(3, 3, cv.CV_64F, inv3(mul3(BLK_S, mul3(Htrack, BLK_SI))));
  try {
    cv.resize(gray, half, new cv.Size(W, H), 0, 0, cv.INTER_AREA); cv.GaussianBlur(half, blur, new cv.Size(0, 0), 1.0, 1.0);
    cv.warpPerspective(blur, wf, Hi, new cv.Size(W, H), cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(0));
    for (const b of blocks) {
      const w = wf.roi(new cv.Rect(b.x - B / 2, b.y - B / 2, B, B)), m = new cv.Mat(), sd = new cv.Mat(); cv.meanStdDev(w, m, sd);
      if (sd.data64F[0] >= 3) { cv.matchTemplate(w, b.t, res, cv.TM_CCOEFF_NORMED); const v = res.data32F[0]; if (Number.isFinite(v)) z.push(v); }
      w.delete(); m.delete(); sd.delete();
    }
  } catch (e) { console.error(e); return null; } finally { half.delete(); blur.delete(); wf.delete(); res.delete(); Hi.delete(); }
  if (z.length < 8) return null;
  z.sort((x, y) => x - y); return z[z.length >> 1];
}
function fitsBetter(gray, Hnew, Hold, margin) {
  const a = blockScore(gray, Hnew), b = blockScore(gray, Hold);
  if (a == null || b == null) return true;                          // sem medida: como antes
  if (a >= b + margin) return true;
  T.vetoN = (T.vetoN || 0) + 1; return false;
}
function blockRefine(gray, Htrack) {
  if (!refGray || reg.virtual) return null;
  if (!blkRef || blkRef.fullW !== refGray.cols || blkRef.fullH !== refGray.rows) buildBlocks();
  if (!blkRef || blkRef.blocks.length < 8 || gray.cols !== blkRef.fullW || gray.rows !== blkRef.fullH) return null;
  const { W, H, B, S, blocks } = blkRef, half = new cv.Mat(), blur = new cv.Mat(), wf = new cv.Mat(), res = new cv.Mat();
  const median = (a) => { const b = a.slice().sort((p, q) => p - q); return b.length ? b[b.length >> 1] : -1; };
  const warpBack = (Hc) => { const Hi = cv.matFromArray(3, 3, cv.CV_64F, inv3(Hc)); cv.warpPerspective(blur, wf, Hi, new cv.Size(W, H), cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(0)); Hi.delete(); };
  const stdOf = (m) => { const a = new cv.Mat(), b = new cv.Mat(); cv.meanStdDev(m, a, b); const v = b.data64F[0]; a.delete(); b.delete(); return v; };
  const H0 = mul3(BLK_S, mul3(Htrack, BLK_SI));                         // pose em coordenadas de meia resolução
  let Hc = H0, s0 = null, inl = 0;
  try {
    cv.resize(gray, half, new cv.Size(W, H), 0, 0, cv.INTER_AREA); cv.GaussianBlur(half, blur, new cv.Size(0, 0), 1.0, 1.0);
    for (let it = 0; it < 2; it++) {
      warpBack(Hc);
      const src = [], dst = [], zero = [];
      for (const b of blocks) {
        const w = wf.roi(new cv.Rect(b.x - B / 2 - S, b.y - B / 2 - S, B + 2 * S, B + 2 * S));
        if (stdOf(w) >= 3) {
          cv.matchTemplate(w, b.t, res, cv.TM_CCOEFF_NORMED);
          const mm = cv.minMaxLoc(res), z = res.data32F[S * res.cols + S];
          if (Number.isFinite(z)) zero.push(z);
          if (mm.maxVal >= 0.55) { src.push(b.x, b.y); dst.push(b.x + mm.maxLoc.x - S, b.y + mm.maxLoc.y - S); }
        }
        w.delete();
      }
      if (it === 0) { s0 = median(zero); if (s0 >= BLK_OK) return { aligned: true, s0 }; }   // já alinhada: nada a corrigir (e só 1 passada de custo)
      if (src.length < 12) break;
      const sM = cv.matFromArray(src.length / 2, 1, cv.CV_32FC2, src), dM = cv.matFromArray(dst.length / 2, 1, cv.CV_32FC2, dst), mask = new cv.Mat();
      const Wm = cv.findHomography(sM, dM, cv.RANSAC, 1.5, mask);
      inl = 0; for (let i = 0; i < mask.rows; i++) inl += mask.data[i] ? 1 : 0;
      const ok = !Wm.empty(); const Wh = ok ? Array.from(Wm.data64F) : null;
      Wm.delete(); sM.delete(); dM.delete(); mask.delete();
      if (!ok || inl < BLK_MIN_INL) break;
      Hc = mul3(Hc, Wh);
    }
    if (Hc === H0 || inl < BLK_MIN_INL) return null;
    // confere: correlação mediana dos blocos na posição nova (deslocamento zero) tem de ser maior que na antiga
    warpBack(Hc);
    const z1 = [];
    for (const b of blocks) {
      const w = wf.roi(new cv.Rect(b.x - B / 2, b.y - B / 2, B, B));
      if (stdOf(w) >= 3) { cv.matchTemplate(w, b.t, res, cv.TM_CCOEFF_NORMED); const z = res.data32F[0]; if (Number.isFinite(z)) z1.push(z); }
      w.delete();
    }
    const s1 = median(z1), Hfull = mul3(BLK_SI, mul3(Hc, BLK_S));
    if (!(s1 > s0 + BLK_GAIN) || cornerMove(Hfull, Htrack) > BLK_MAX_PX || !poseOk(Hfull)) return null;
    return { H: Hfull, inliers: inl, s0, s1 };
  } catch (e) { console.error(e); return null; } finally { half.delete(); blur.delete(); wf.delete(); res.delete(); }
}

// Busca AMPLA (1/4 da resolução, janela ±22% da largura = ~170 px) para pose suspeita: depois de um trecho só-pelo-chão o fluxo
// seguia 150–180 px fora do tapete e nem refAlign (60 px) nem os blocos finos (56 px) alcançavam. Mesmo método dos blocos, mais
// grosso; devolve a pose só se a correlação mediana (deslocamento zero) subir muito. A correção fina continua depois.
let blkQ = null;
function freeBlocksQ() { if (blkQ) { for (const b of blkQ.blocks) b.t.delete(); blkQ = null; } }
function blockWide(gray, Htrack) {
  if (!refGray || reg.virtual) return null;
  if (!blkRef || blkRef.fullW !== refGray.cols) buildBlocks();
  if (!blkRef || blkRef.blocks.length < 8 || gray.cols !== blkRef.fullW || gray.rows !== blkRef.fullH) return null;
  if (!blkQ || blkQ.src !== blkRef) {
    freeBlocksQ(); const Bq = blkRef.B >> 1, blocks = [];
    for (const b of blkRef.blocks) { const t = new cv.Mat(); cv.resize(b.t, t, new cv.Size(Bq, Bq), 0, 0, cv.INTER_AREA); blocks.push({ x: b.x >> 1, y: b.y >> 1, t }); }
    blkQ = { src: blkRef, Bq, Wq: blkRef.W >> 1, Hq: blkRef.H >> 1, blocks };
  }
  const { Bq, Wq, Hq, blocks } = blkQ, Sq = Math.round(Wq * 0.22);
  const SQ = [0.25, 0, 0, 0, 0.25, 0, 0, 0, 1], SQi = [4, 0, 0, 0, 4, 0, 0, 0, 1];
  const q = new cv.Mat(), blur = new cv.Mat(), wf = new cv.Mat(), pad = new cv.Mat(), res = new cv.Mat();
  const median = (a) => { const b = a.slice().sort((x, y) => x - y); return b.length ? b[b.length >> 1] : -1; };
  const warpBack = (Hc) => { const Hi = cv.matFromArray(3, 3, cv.CV_64F, inv3(Hc)); cv.warpPerspective(blur, wf, Hi, new cv.Size(Wq, Hq), cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(0)); Hi.delete(); };
  const zeroMed = () => { const z = []; for (const b of blocks) { const w = wf.roi(new cv.Rect(b.x - Bq / 2, b.y - Bq / 2, Bq, Bq)); cv.matchTemplate(w, b.t, res, cv.TM_CCOEFF_NORMED); const v = res.data32F[0]; if (Number.isFinite(v)) z.push(v); w.delete(); } return median(z); };
  try {
    cv.resize(gray, q, new cv.Size(Wq, Hq), 0, 0, cv.INTER_AREA); cv.GaussianBlur(q, blur, new cv.Size(0, 0), 0.8, 0.8);
    const H0 = mul3(SQ, mul3(Htrack, SQi)); warpBack(H0);
    const s0 = zeroMed();
    cv.copyMakeBorder(wf, pad, Sq, Sq, Sq, Sq, cv.BORDER_CONSTANT, new cv.Scalar(0));
    const src = [], dst = [];
    for (const b of blocks) {
      const w = pad.roi(new cv.Rect(b.x - Bq / 2, b.y - Bq / 2, Bq + 2 * Sq, Bq + 2 * Sq));
      cv.matchTemplate(w, b.t, res, cv.TM_CCOEFF_NORMED); const mm = cv.minMaxLoc(res);
      if (mm.maxVal >= 0.5) { src.push(b.x, b.y); dst.push(b.x + mm.maxLoc.x - Sq, b.y + mm.maxLoc.y - Sq); }
      w.delete();
    }
    if (src.length < 16) return null;
    const sM = cv.matFromArray(src.length / 2, 1, cv.CV_32FC2, src), dM = cv.matFromArray(dst.length / 2, 1, cv.CV_32FC2, dst), mask = new cv.Mat();
    const Wm = cv.findHomography(sM, dM, cv.RANSAC, 2.0, mask); let inl = 0; for (let i = 0; i < mask.rows; i++) inl += mask.data[i] ? 1 : 0;
    const Wh = !Wm.empty() ? Array.from(Wm.data64F) : null; Wm.delete(); sM.delete(); dM.delete(); mask.delete();
    if (!Wh || inl < 10) return null;
    const Hc = mul3(H0, Wh); warpBack(Hc); const s1 = zeroMed();
    const Hfull = mul3(SQi, mul3(Hc, SQ));
    if (!(s1 > s0 + 0.08) || !poseOk(Hfull)) return null;
    return { H: Hfull, inliers: inl, s0, s1 };
  } catch (e) { console.error(e); return null; } finally { q.delete(); blur.delete(); wf.delete(); pad.delete(); res.delete(); }
}
// Correção grande de uma vez (refAlign/ORB/blocos achando 30–60 px de erro acumulado) fazia a grade "pular" (22h25: salto de 55 px
// em um quadro). Aproxima da correção em passos de no máximo CORR_STEP_PX por aplicação; as próximas rodadas continuam de onde parou.
const CORR_STEP_PX = 30;
let corrRaw = 0, corrUsed = 0;                      // só diagnóstico: maior correção pedida / aplicada neste quadro (px)
function stepToward(Hfrom, Hto) {
  const d = cornerMove(Hfrom, Hto); corrRaw = Math.max(corrRaw, d); corrUsed = Math.max(corrUsed, Math.min(d, CORR_STEP_PX));
  if (!(d > CORR_STEP_PX)) return Hto;
  const w = CORR_STEP_PX / d, a = Hfrom.map((v) => v / Hfrom[8]), b = Hto.map((v) => v / Hto[8]);
  return a.map((v, i) => v + (b[i] - v) * w);
}
function proposeTracking(m, gray, Hgyro, ext) {
  if (fixedCam) {
    const Ht = lastHtrack || I3;
    return { r: { H: Ht, Htrack: Ht, inliers: 0, held: true, pending: null } };
  }
  // pose medida pelo app (rastreio nativo): não rastreia aqui, só confere se é um tapete plausível. null = app perdido.
  if (ext !== undefined) {
    const good = !!ext && (reg.virtual || poseOk(ext.H));
    const H = good ? ext.H : lastHtrack || I3;
    failN = good ? 0 : failN + 1;
    return { r: { H, Htrack: H, inliers: good ? ext.inliers : 0, flow: good, held: !good, pending: null } };
  }
  frameN++; corrRaw = 0; corrUsed = 0;
  let t0 = performance.now();
  let r = flowStep(gray, m.cols, m.rows, Hgyro);
  // sem fluxo: tenta direto contra o quadro do cadastro (a partir da última pose, movida pelo giroscópio se houver)
  if ((!r || frameN % REF_EVERY === 0) && (r || lastHtrack)) {
    const a = refAlign(gray, r ? r.H : Hgyro ? mul3(Hgyro, lastHtrack) : lastHtrack);
    if (a && (!r || r.floor || suspectN > 0 || fitsBetter(gray, a.H, r.H, -0.005))) { r = { H: r ? stepToward(r.H, a.H) : a.H, inliers: a.inliers, flow: true, pending: null }; T.ref = (T.ref || 0) + 1; }
  }
  if (r && !reg.virtual && frameN >= blkNext) {
    const t1 = performance.now(), b = blockRefine(gray, r.H);
    T.blkMs = performance.now() - t1; T.blkN = (T.blkN || 0) + 1;
    blkNext = frameN + (b && b.aligned ? BLK_EVERY_OK : BLK_EVERY);
    if (b && !b.aligned) { r = { ...r, H: stepToward(r.H, b.H) }; T.blk = (T.blk || 0) + 1; T.blkS = [b.s0, b.s1]; }
  }
  // Ajuste (correlação com o cadastro) a cada REF_EVERY quadros: só medido/mostrado. Usá-lo para descartar a pose do
  // fluxo piorou a oclusão no banco (mão cobrindo = ajuste baixo com a pose certa: erro máx 19 -> 52 mm); ele só
  // decide na RELOCALIZAÇÃO (abaixo), onde a pose candidata não tem histórico.
  if (r && !reg.virtual && frameN % REF_EVERY === 0) lastZn = znOf(gray, r.H);
  T.flow = performance.now() - t0; T.orb = 0; t0 = performance.now();
  if (r && !r.floor) failN = 0; else failN++;
  // Suspeito (fluxo seguindo uma partida duvidosa): alinha direto com o cadastro todo quadro e fica com o que correlaciona mais.
  if (suspectN > 0 && r && !r.floor && !reg.virtual) {
    const a = refAlign(gray, r.H);
    if (a && a.inliers >= SUSPECT_INLIERS) {
      const za = znOf(gray, a.H), zr = znOf(gray, r.H);
      if (za != null && zr != null && za > zr + 0.08) { r = { H: a.H, inliers: a.inliers, flow: true, pending: null }; T.suspectRef = (T.suspectRef || 0) + 1; suspectN = 0; }
    }
    if (suspectN > 0 && suspectN % 2 === 0) {
      const t1 = performance.now(), w = blockWide(gray, r.H); T.wideMs = performance.now() - t1;
      if (w) { r = { H: w.H, inliers: Math.max(w.inliers, SUSPECT_INLIERS), flow: true, pending: null }; T.suspectWide = (T.suspectWide || 0) + 1; suspectN = 0; blkNext = frameN; }
    }
  }
  // ORB é caro no celular: a cada ORB_EVERY quadros, ou a cada 4 enquanto estiver perdido
  let reloc = false;
  if (!r || r.floor || suspectN > 0 || frameN % ORB_EVERY === 0) {      // perdido (ou só pelo chão): ORB em TODO quadro (antes 1 a cada 4 + 5 confirmações = 4 s com a grade no lugar errado)
    const o = trackFrame(tracker, m, failN > 0 ? 1 : 0);
    // v1.43: com o fluxo bom, o ORB só troca a pose se encaixar MELHOR no cadastro. Antes bastava ter 60 pontos: em 15h33 (109,6 s)
    // ele trocou uma pose com 0,2 px de erro por uma com 3,5 px, e o campo ficou deslocado 2 s.
    if (o && !(suspectN > 0 && r && !r.floor) && (!r || (r.floor && o.inliers >= RELOC_INLIERS) || (o.inliers >= ORB_FIX_INLIERS && cornerMove(o.H, r.H) > ORB_FIX_PX && fitsBetter(gray, o.H, r.H, 0.01)))) { reloc = !r || r.floor; r = reloc ? o : { ...o, H: stepToward(r.H, o.H) }; }   // posição absoluta corrige a deriva (aos poucos)
    else if (o && suspectN > 0 && r && !r.floor && o.inliers >= SUSPECT_INLIERS && poseOk(o.H)) {
      // Pose do fluxo DEPOIS de um trecho só-pelo-chão/quadro-a-quadro: o ponto de partida era duvidoso e o fluxo segue qualquer
      // erro (23h14: 155 px por 4 s). Escolhe pela correlação com o cadastro: ORB melhor = SALTA (a pose antiga não vale);
      // concordou = volta a confiar.
      const zo = znOf(gray, o.H), zr = znOf(gray, r.H);
      if (zo != null && zr != null && zo > zr + 0.08) { r = o; reloc = true; T.suspectFix = (T.suspectFix || 0) + 1; suspectN = 0; }
      else if (cornerMove(o.H, r.H) < 20) suspectN = 0;
    }
    else if (o) acceptKey(tracker, o, false);
    T.orb = performance.now() - t0;
  }
  if (r && lastHtrack && !r.flow && r.inliers < WEAK_INLIERS && cornerMove(r.H, lastHtrack) < HOLD_PX) { acceptKey(tracker, r, false); r = null; }
  // Perdido e sem casar com o cadastro: acompanha o movimento QUADRO A QUADRO (ORB entre dois quadros seguidos, plano dominante).
  // A pose anda com o celular em vez de ficar congelada (22h44_1: 2,7 s e 5 s parada com a grade no lugar errado). Pose NÃO
  // confiável (inliers 0): as casas não são lidas; o ORB com o cadastro continua tentando a cada quadro.
  // Limite de 12 quadros seguidos: o plano dominante entre dois quadros pode ser cadeira/parede e o erro soma (80046 saiu do tapete).
  const hadReal = !!r && !r.floor;
  if (!r && lastHtrack && tracker && tracker.consec && consecRun < CONSEC_MAX) {
    const Hc = mul3(tracker.consec.H, lastHtrack);
    if (poseOk(Hc)) { r = { H: Hc, inliers: 0, flow: true, floor: true, pending: null }; T.consecN = (T.consecN || 0) + 1; consecRun++; }
  }
  if (hadReal) consecRun = 0;
  if (r && r.floor) suspectN = SUSPECT_FRAMES; else if (suspectN > 0) { suspectN--; if (r && !r.held) r.suspect = true; }
  // Posição ABSOLUTA (ORB contra o cadastro/quadros-chave) de quem estava perdido vale sozinha, sem a comparação com a
  // pose antiga (que já não vale nada): basta ser um tapete plausível (poseOk) e ter pontos suficientes.
  if (r && reloc && !reg.virtual) { const z = znOf(gray, r.H); if (z != null) lastZn = z; if (z != null && z < ZN_OK) { acceptKey(tracker, r, false); r = null; reloc = false; } }
  if (r && reloc && r.inliers >= RELOC_INLIERS && poseOk(r.H)) deformRun = null;
  else if (r && lastHtrack && !deformOk(r.H)) { acceptKey(tracker, r, false); r = null; }
  if (!r) { if (!lastHtrack) return null; r = { H: lastHtrack, inliers: 0, held: true, pending: null }; }
  r.Htrack = r.H;
  // As cartas NUNCA movem a grade. Até a v1.36 cada carta reconhecida era um "marco fixo" (gOff): pegar/mover a carta
  // arrastava o campo inteiro ~1,5 cm e ele não voltava (11h33: 0,4 px de erro até mexer na carta, depois ~14 px).
  T.corrRaw = Math.round(corrRaw); T.corrUsed = Math.round(corrUsed);
  return { r };
}

// ---------------------------------------------------------------- quadro
const T = {};                       // tempos da última leitura (ms), para o status
// pedidos "idPrep" que vieram junto do quadro: respondidos aqui, depois da pose
function runPreps(list) {
  for (const p of list || []) {
    let out;
    try { out = { k: p.k, seq: p.seq, job: idPrep(p) }; } catch (e) { out = { k: p.k, seq: p.seq, error: e.message }; }
    self.postMessage({ type: "idPrep", ...out });
  }
}
function onFrame(msg) {
  let t0 = performance.now();
  const m = bitmapToMat(msg.bmp), gray = new cv.Mat(); cv.cvtColor(m, gray, cv.COLOR_RGBA2GRAY);
  T.img = performance.now() - t0; t0 = performance.now();
  const prop = proposeTracking(m, gray, msg.Hgyro, msg.ext);
  T.track = performance.now() - t0; t0 = performance.now();
  if (!prop) { m.delete(); gray.delete(); runPreps(msg.preps); return { ok: false }; }
  // v1.40: a pose sai assim que é medida; casas e preparo de identificação vêm depois e não entram na latência dela
  self.postMessage({ type: "pose", tf: msg.tf, H: prop.r.H });
  const zones = zonesFor(prop.r.H), obs = {}, mot = {}, patches = {};
  const gains = [], untrusted = !!(prop.r.held || prop.r.floor || prop.r.suspect);   // pose não medida (parada) ou só pelo chão: as casas não são lidas e nada do histórico muda
  if (!untrusted) for (const [k, z] of Object.entries(zones)) {
    if (!zoneActive[k] || !zoneVisible(z, m.cols, m.rows)) continue;         // fora da imagem / Zona Extra sem referência: sem leitura (o app mantém o estado)
    patches[k] = zonePatch(m, z.quad); gains.push(bandGain(patches[k], empty[k]));
  }
  const tG = gains.length >= 6 ? tableGain(gains) : null;                      // poucas casas visíveis: ganho da própria casa, como antes
  if (tG) lastTG = tG;
  for (const k of Object.keys(patches)) { const o = readZone(patches[k], empty[k], tG); obs[k] = o.occupied ? o.position : null; }
  // Comparado com a última leitura ACEITA (não com o estado do app): borrão muda muitas casas de um quadro para o outro; estado
  // velho do app não. Antes, com > 6 casas do estado erradas, todo quadro era rejeitado e o estado nunca se corrigia
  // (diagnóstico 21h54_1: 73 de 117 quadros rejeitados, 7 casas "ocupadas" vazias na imagem).
  const base = (k) => (k in lastObsOK ? lastObsOK[k] : msg.states[k] || null);
  const changing = Object.keys(obs).filter((k) => obs[k] !== base(k)).length;
  // Muitas casas "mudando" ao mesmo tempo = imagem borrada/escura, não cartas: as CASAS desse quadro não valem,
  // mas a POSE vale (antes o quadro inteiro era jogado fora e a grade ficava parada enquanto o celular andava).
  // Muitas casas diferentes que ficam IGUAIS em quadros seguidos não são borrão (borrão muda de um quadro para o outro): são a mesa
  // de verdade (cartas postas de uma vez, luz mudando). Sem isto, mais de 6 casas novas de uma vez nunca eram aceitas.
  const diffPrev = Object.keys(obs).filter((k) => obs[k] !== (k in prevRaw ? prevRaw[k] : undefined)).length;
  if (!untrusted) { stableN = diffPrev <= 2 ? stableN + 1 : 0; prevRaw = { ...obs }; }
  const rejected = !untrusted && changing > MAX_SIMULTANEOUS && stableN < STABLE_ACCEPT;
  acceptKey(tracker, prop.r, !rejected);
  if (!rejected) Object.assign(lastObsOK, obs);
  if (!rejected) for (const k of Object.keys(obs)) { mot[k] = patchMotion(patches[k], lastPatch[k]); lastPatch[k] = patches[k]; }
  if (!untrusted) for (const k of Object.keys(lastPatch)) if (!(k in obs)) delete lastPatch[k];   // casa que saiu da imagem: volta sem "movimento" antigo
  T.zones = performance.now() - t0;
  lastHtrack = prop.r.Htrack; lastHg = mul3(prop.r.H, reg.H);
  if (lastLo) lastLo.delete(); lastLo = m;
  // Só troca o quadro de partida do fluxo quando a pose dele foi medida. Se a grade ficou "parada" (rastreio falhou),
  // o quadro novo não combina com a pose antiga e o fluxo seguinte partiria de pontos errados (grade deslocada de vez).
  if (prop.r.held && !fixedCam) gray.delete(); else { if (prevGray) prevGray.delete(); prevGray = gray; }
  t0 = performance.now(); runPreps(msg.preps); T.prep = performance.now() - t0;
  return { ok: true, rejected, trusted: !untrusted, tg: lastTG, obsOK: { ...lastObsOK }, H: prop.r.H, Hg: lastHg, obs: rejected ? {} : obs, mot, held: !!prop.r.held, lostN: failN, zn: lastZn, flow: !!prop.r.flow, inliers: prop.r.inliers, T: { ...T } };
}

// ---------------------------------------------------------------- cartas
const refTop = {}, refFrame = {};
const EXTRA_SIZE_TOL = 1.35;
const EXTRA_MAX_OFF = 0.22; // deslocamento máximo (em casas) de uma mancha "em pé" na Zona Extra
const EXTRA_MAX_S = 76;   // lado menor máximo de uma leitura pela diferença na Zona Extra (medido: carta deitada até 68 mm)
const PILE_BUDGET_MS = 300;   // busca da carta de cima de uma pilha: tempo máximo extra por identificação (roda no worker "id": não para o rastreio)   // medido: carta deitada na Zona Extra = 68×76 mm pela diferença (20h46); ver findCardAt
let thumbs = [];
let lastTG = null;                   // ganho de luz da mesa da última leitura (ver wingScore)
const THUMB_OK = 0.55, THUMB_VOTE = 0.52, ID_VOTE_MIN_W = 8;   // 8 = ID_VOTE_MIN do app.js
const UP_WING_MAX = 0.5;
const UP_L_MIN = 76, UP_L_MAX = 90, UP_RATIO = 1.25;   // borda de carta em pé que veta o wing (12h59: 59–65 × 84–86 mm)
const DEF_EXTRA_WING = 0.35;   // Zona Extra: carta deitada sai 57–65 × 63–85 mm pela diferença (parece quadrada), wing 0,37–0,67; em pé wing <= 0,02 (12h00)
// fast: conferência de ATK/DEF e de carta retirada. A busca por bordas custa ~50 ms (Node, 800 px) contra ~7 ms da diferença
// e ~10 ms do wing, e rodava a cada 250 ms no worker do rastreio: só entra quando os dois baratos não respondem.
function findCardAt(k, fast, forPos) {
  if (!lastLo || !lastHg) return null;
  const z = reg.zones[k]; let f = null;
  // Bordas (forma exata da carta) quando não é o verso impresso do tapete (mesmo lugar/direção do cadastro = verso);
  // senão a diferença com a casa vazia do cadastro (acha carta onde a borda falha, mas o contorno sai menos exato).
  let b = null, d = null, w = null, edge = null;   // edge: borda como achada, antes do filtro do verso impresso
  if (fast && refTop[k]) try {
    d = findCardByDiff(lastLo, lastHg, z.k, z.rr, refTop[k]);
    // v1.44: Zona Extra sem mancha com forma de carta: tenta com a luz da mesa compensada; só troca se melhorar
    if (/^EXTRA_MZ_/.test(k) && lastTG && !(d && d.l / d.s >= 1.32)) { const x = findCardByDiff(lastLo, lastHg, z.k, z.rr, refTop[k], 1, lastTG); if (x && (!d || x.l / x.s >= 1.32)) d = x; }
    if (/^MONSTER_/.test(k)) w = wingScore(lastLo, lastHg, z.k, z.rr, refTop[k], lastTG);
  } catch (e) { console.error(e); }
  let endsUp = false;
  if (w && w.e >= END_UP_MIN) { endsUp = true; w.m = 0; }
  // v1.41: o wing diz deitada e a diferença não confirma -> a borda desempata (12h59: M3 em pé dava wing 0,6–0,8 e o monstro ia para
  // DEF). Borda de carta inteira em pé = em pé; se ela coincide com o verso impresso do tapete, só vale junto com a diferença em pé
  // (sozinha, a moldura impressa aparecia em volta de carta deitada: 12h00_1; e em casa vazia: 11h19).
  if (w && w.m >= DEF_WING_MIN && !(d && d.def)) try {
    const up = (x) => !!x && !x.def && x.s >= 54 && x.l >= UP_L_MIN && x.l <= UP_L_MAX && x.l / x.s >= UP_RATIO && Math.abs(x.gk - z.k) <= 0.25 && Math.abs(x.gr - z.rr) <= 0.2;
    const e = findCardNear(lastLo, lastHg, z.k, z.rr), p = refFrame[k];
    const printed = !!(e && p && e.def === p.def && Math.hypot((e.gk - p.gk) * PITCH_MM[0], (e.gr - p.gr) * PITCH_MM[1]) < 12);
    if (up(e) && (!printed || up(d))) return { ...(printed ? d : e), own: true, ambiguous: false };
    if (up(e) && !d) return { ...e, own: true, ambiguous: true };      // só a moldura/borda em pé, sem diferença: leitura neutra
  } catch (err) { console.error(err); }
  const cheap = fast && ((d && d.l / d.s >= 1.32) || (w && w.m >= DEF_WING_MIN) || (/^EXTRA_MZ_/.test(k) && d));
  if (!cheap) try {
    b = edge = findCardNear(lastLo, lastHg, z.k, z.rr);
    const p = refFrame[k];
    if (b && p && b.def === p.def && Math.hypot((b.gk - p.gk) * PITCH_MM[0], (b.gr - p.gr) * PITCH_MM[1]) < 12) b = null;
  } catch (e) { console.error(e); }
  if (!b && !d && refTop[k]) try { d = findCardByDiff(lastLo, lastHg, z.k, z.rr, refTop[k], 1, /^EXTRA_MZ_/.test(k) ? lastTG : null); } catch (e) { console.error(e); }
  f = b || d;
  // v1.41 (só conferência ATK/DEF): carta em pé exatamente sobre o verso impresso era descartada com ele e, sem diferença, não havia
  // leitura nenhuma: o monstro ficava em defesa (12h59: M1, 129–135 s). Pontas escuras dos dois lados (wing baixo) = não está deitada.
  if (!f && forPos && lastObsOK[k] && w && w.m < UP_WING_MAX && edge && !edge.def && edge.l >= UP_L_MIN && edge.l <= UP_L_MAX && edge.l / edge.s >= (endsUp ? END_RATIO : UP_RATIO)) f = edge;
  // v1.43: Zona Extra, carta em pé em cima da moldura impressa: descartada como "verso" e sem diferença = nenhuma leitura, e o
  // monstro ficava em defesa (15h32: E1 sem voltar a ATK). Casa lida ocupada e pontas escuras só de um lado ou nenhum = vale a borda.
  if (!f && forPos && /^EXTRA_MZ_/.test(k) && lastObsOK[k] && edge && !edge.def && edge.l >= UP_L_MIN && edge.l <= 92 && edge.l / edge.s >= UP_RATIO && Math.abs(edge.gk - z.k) <= 0.2 && Math.abs(edge.gr - z.rr) <= 0.2) {
    let x = null; try { x = wingScore(lastLo, lastHg, z.k, z.rr, refTop[k], lastTG); } catch (e) { console.error(e); }
    if (x && x.m < UP_WING_MAX) f = edge;
  }
  // Zona Extra: a moldura impressa é um retângulo azul vertical do tamanho de uma carta, com mais contraste que a carta. Com a
  // carta DEITADA por cima, a borda achava a moldura (ATK) — e lá a vista de cima sai ~1,1–1,3× maior que nas fileiras
  // medidas (carta deitada 75×96 mm no diagnóstico 20h46), então a carta real não passava no filtro de tamanho. A diferença com
  // a casa vazia não vê a moldura (ela não mudou): com tolerância de tamanho, decide a posição quando discorda da borda.
  if (/^EXTRA_MZ_/.test(k) && refTop[k]) {
    let x = null; try { x = findCardByDiff(lastLo, lastHg, z.k, z.rr, refTop[k], EXTRA_SIZE_TOL); } catch (e) { console.error(e); }
    if (x && (!f || f.def !== x.def) && x.s <= EXTRA_MAX_S) f = x;   // v1.43: mancha 87 × 106 mm (mão) não é carta deitada (15h32, 81,3 s)
  }
  if (f && Math.hypot((f.gk - z.k) * PITCH_MM[0], (f.gr - z.rr) * PITCH_MM[1]) > 55) f = null;
  // Deitada que a borda/diferença não acha ou lê errado (11h03: M4 sem carta em quase todos os quadros): ver wingScore.
  // v1.43: "ambígua" só era calculada DEPOIS daqui, então a mancha deitada quase quadrada (58 × 75 mm) não passava pelo wing e
  // ficava ambígua por segundos (15h32: M4 virada em 68,9 s só trocou em 72,4 s).
  if (/^MONSTER_/.test(k) && refTop[k] && (!f || !f.def || f.l / f.s < 1.32)) {
    if (!w) try { w = wingScore(lastLo, lastHg, z.k, z.rr, refTop[k], lastTG); } catch (e) { console.error(e); }
    if (w && w.e >= END_UP_MIN) { endsUp = true; w.m = 0; }
    if (w && w.m >= DEF_WING_MIN) f = { gk: z.k + w.sh / PITCH_MM[0], gr: z.rr, th: 0, s: 59, l: 86, def: true };
  }
  // Carta "da casa" = centro mais perto desta casa que da vizinha. Com a grade um pouco deslocada, a busca de uma casa
  // achava a carta da vizinha e a MESMA carta virava 2 monstros (print do Poco: 2 Big Jaws). A carta vizinha ainda conta
  // como "casa ocupada" (não tira monstro), mas não identifica/invoca aqui.
  if (f) f.own = Math.abs(f.gk - z.k) <= 0.5 && Math.abs(f.gr - z.rr) <= 0.5;
  // Pilha (Xyz: carta de cima + materiais de lado) ou mancha da diferença: quase quadrada (> 1,32 de lado longo/curto não é carta sozinha
  // 86/59 = 1,46), então a direção do lado longo — e o ATK/DEF dela — não vale. O topo da pilha é lido na identificação.
  if (f) f.ambiguous = f.l / f.s < 1.32 && !(endsUp && !f.def && f.l >= 80 && f.l / f.s >= END_RATIO);
  // v1.43: na Zona Extra, "em pé" pela diferença com mancha comprida demais ou fora do centro não decide (11h03: carta DEITADA lida
  // como em pé por manchas 53 × 101 e 54 × 83 deslocadas 0,29 casa, e o monstro voltava a ATK 3 s antes da carta).
  if (f && f.byDiff && !f.def && /^EXTRA_MZ_/.test(k) && (f.l > 92 || Math.abs(f.gk - z.k) > EXTRA_MAX_OFF || Math.abs(f.gr - z.rr) > EXTRA_MAX_OFF)) f.ambiguous = true;
  if (f && f.ambiguous && f.def && f.s >= 55 && /^EXTRA_MZ_/.test(k) && refTop[k]) try {
    const x = wingScore(lastLo, lastHg, z.k, z.rr, refTop[k], lastTG);
    if (x && x.m >= DEF_EXTRA_WING) f.ambiguous = false;
  } catch (e) { console.error(e); }
  return f;
}
// Identificação em 2 partes. A comparação de arte é cara (0,2–1 s no celular) e, feita aqui, parava o rastreio: o campo
// congelava a cada identificação (diagnósticos 21h43/21h44: pausas de pose de 1–4,4 s, todas durante uma identificação).
//  - idPrep (este worker, rápido): acha a carta na casa e congela a pose do momento;
//  - identifyRun (2º worker "id", mesmo arquivo): compara a arte. O rastreio continua enquanto isso.
function idPrep(msg) {
  const tPrep0 = performance.now(), k = msg.k, f0 = findCardAt(k), found = f0 && f0.own ? f0 : null, z = reg.zones[k];
  let c0 = null;
  if (msg.pile && /^(MONSTER_|EXTRA_MZ_)/.test(k)) {
    c0 = found && { gk: found.gk, gr: found.gr, th: found.th };
    if (!c0 && refTop[k]) try { const d = findCardByDiff(lastLo, lastHg, z.k, z.rr, refTop[k], /^EXTRA_MZ_/.test(k) ? EXTRA_SIZE_TOL : 1); if (d && Math.hypot((d.gk - z.k) * PITCH_MM[0], (d.gr - z.rr) * PITCH_MM[1]) < 40) c0 = { gk: d.gk, gr: d.gr, th: d.th }; } catch (e) { console.error(e); }
    if (!c0) c0 = { gk: z.k, gr: z.rr, th: 0 };
  }
  return { k, prepMs: Math.round(performance.now() - tPrep0), zone: [z.k, z.rr], Hg: lastHg.slice(), loW: lastLo.cols, pitch: PITCH_MM.slice(), f0, found, c0, pile: !!msg.pile, dbg: !!msg.dbg,
    zoneQuad: zonesFor(mul3(lastHg, inv3(reg.H)))[k].quad };
}
function identifyRun(job, hi) {
  const tRun0 = performance.now();
  let topScores = null;
  const k = job.k, f0 = job.f0, found = job.found, lastHg = job.Hg, s = hi.cols / job.loW;
  setPitchMM(job.pitch);
  const good = (x) => x && x.best && x.best.score >= ID_MIN && x.second.score <= x.best.score / 2;
  const goodArt = (x) => x && x.byArt && x.best.score >= ID_ART_MIN && x.second.score <= x.best.score / 3;
  const idBy = (quad) => { try { return identifyCard(cardIndex, hi, quad.map(([x, y]) => [x * s, y * s])); } catch (e) { console.error(e); return null; } };
  let r = null;
  if (cardIndex) {
    if (found) {
      for (const c of cardVariants(found)) {
        let x = null;
        try { x = identifyCardArt(cardIndex, hi, cardQuad(lastHg, c, 1.0).map(([u, v]) => [u * s, v * s])); } catch (e) { console.error(e); }
        if (x && (!r || x.best.score > r.best.score)) r = x;
        if (goodArt(r)) break;
      }
      if (!goodArt(r)) r = idBy(cardQuad(lastHg, found, 1.1));
    }
    const byCardNow = goodArt(r) || good(r);
    if (!byCardNow) { const r2 = idBy(job.zoneQuad); if (!r || (r2 && r2.best.score > r.best.score)) r = r2; }
  }
  // Carta deitada (DEF): de que lado está o TOPO dela? A arte só casa com o recorte na orientação certa; testa o recorte
  // como está (topo = −ul) e girado 180° (topo = +ul). Só acrescenta: o recorte normal continua o mesmo de antes, e o girado
  // só vira a identificação se o normal não identificou (carta deitada para o outro lado ficava sem nome).
  // PILHA (Xyz: só a carta de CIMA importa; os materiais ficam de lado/por baixo e alargam a mancha): a borda e a mancha da
  // diferença não dão a carta de cima. Procura a arte da carta nominal (59 × 86) em volta do centro da mancha, em pé (ATK) e
  // deitada nos dois sentidos (DEF), com pequenos deslocamentos; a primeira que o índice reconhece é a carta de cima.
  let pile = null;
  // Só em casa de monstro, só a partir da 2ª tentativa (job.c0) e com orçamento de tempo PILE_BUDGET_MS (atraso da identificação).
  const tPile = performance.now(), inBudget = () => performance.now() - tPile < PILE_BUDGET_MS;
  if (cardIndex && !(goodArt(r) || good(r)) && job.c0) {
    const c0 = job.c0;
    const th0 = c0.th || 0, shifts = [[0, 0], [7, 0], [-7, 0], [0, 7], [0, -7]];
    let bestP = null;
    search: for (const ori of [Math.PI / 2, th0, th0 + Math.PI]) for (const [a, b] of shifts) {
      const card = { gk: c0.gk + a / PITCH_MM[0], gr: c0.gr + b / PITCH_MM[1], th: ori, s: 59, l: 86, def: Math.abs(Math.cos(ori)) > Math.abs(Math.sin(ori)), pile: true };
      let x = null; try { x = identifyCardArt(cardIndex, hi, cardQuad(lastHg, card, 1.0).map(([u, v]) => [u * s, v * s])); } catch (e) { console.error(e); }
      if (x && (!bestP || x.best.score > bestP.x.best.score)) bestP = { x, card };
      if (goodArt(x) || !inBudget()) break search;
    }
    if (bestP && goodArt(bestP.x)) { pile = bestP.card; r = bestP.x; }
  }
  // Mancha "deitada" mas a carta de CIMA está em pé (pilha Xyz com materiais de lado alarga a mancha): se a arte da MESMA carta
  // também casa em pé em volta do centro, é ATK. Uma carta realmente deitada só casa em pé com ~0 pontos.
  if (cardIndex && found && found.def && !pile && (goodArt(r) || good(r)) && r.best) {
    for (const [a, b] of [[0, 0], [7, 0], [-7, 0], [0, 7], [0, -7]]) {
      const card = { gk: found.gk + a / PITCH_MM[0], gr: found.gr + b / PITCH_MM[1], th: Math.PI / 2, s: 59, l: 86, def: false, pile: true };
      let x = null; try { x = identifyCardArt(cardIndex, hi, cardQuad(lastHg, card, 1.0).map(([u, v]) => [u * s, v * s])); } catch (e) { console.error(e); }
      if (goodArt(x) && x.best.passcode === r.best.passcode) { pile = card; r = x; break; }
      if (!inBudget()) break;
    }
  }
  // Carta deitada não reconhecida: tenta o recorte girado 180° (o topo pode estar para o outro lado). Antes isto rodava SEMPRE
  // (para virar o monstro para o topo da carta, removido na v1.21) e dobrava o custo da identificação de carta deitada.
  let topDir = null;
  if (cardIndex && found && found.def && !pile && !(goodArt(r) || good(r))) {
    let b = null;
    for (const c of cardVariants({ ...found, th: found.th + Math.PI })) {
      let x = null;
      try { x = identifyCardArt(cardIndex, hi, cardQuad(lastHg, c, 1.0).map(([u, v]) => [u * s, v * s])); } catch (e) { console.error(e); }
      if (x && (!b || x.best.score > b.best.score)) b = x;
      if (goodArt(b)) break;
    }
    if (goodArt(b)) { r = b; topScores = { sF: Math.round(b.best.score) }; }
  }
  // Arte que o ORB não pega: miniatura de cor (ver thumbMatch). >= THUMB_OK reconhece; >= THUMB_VOTE vale como voto (2 seguidos).
  // Medido nas gravações de 05/12: Drake Shark 0,48–0,86; qualquer outra casa ≤ 0,46.
  let byThumb = null, thumbC = null;
  if (thumbs.length && /^(MONSTER_|EXTRA_MZ_)/.test(k) && !(goodArt(r) || good(r))) {
    const z = job.zone; let x = null;
    try { x = thumbMatch(thumbs, hi, lastHg, z[0], z[1], s); } catch (e) { console.error(e); }
    if (x) thumbC = Math.round(x.c * 100) / 100;
    if (x && x.c >= THUMB_VOTE) {
      const sure = x.c >= THUMB_OK;
      r = { best: { passcode: x.t.passcode, name: x.t.name, score: sure ? ID_ART_MIN : ID_VOTE_MIN_W }, second: { score: 0 } };
      byThumb = { card: x.card, sure };   // carta completa (th, s, l): a âncora precisa dela
    }
  }
  // Só no diagnóstico: o que a identificação "viu" (recorte cinza da casa em alta resolução) e a carta achada, própria ou da vizinha.
  let dbg = null;
  if (job.dbg) try {
    const zq = job.zoneQuad.map(([x, y]) => [x * s, y * s]);
    const xs = zq.map((p) => p[0]), ys = zq.map((p) => p[1]);
    const x0 = Math.max(0, Math.floor(Math.min(...xs))), y0 = Math.max(0, Math.floor(Math.min(...ys)));
    const x1 = Math.min(hi.cols, Math.ceil(Math.max(...xs))), y1 = Math.min(hi.rows, Math.ceil(Math.max(...ys)));
    if (x1 - x0 > 8 && y1 - y0 > 8) {
      const roi = hi.roi(new cv.Rect(x0, y0, x1 - x0, y1 - y0)), g = new cv.Mat(), sm = new cv.Mat();
      cv.cvtColor(roi, g, cv.COLOR_RGBA2GRAY); const sc = 140 / g.cols; cv.resize(g, sm, new cv.Size(140, Math.max(8, Math.round(g.rows * sc))));
      let bin = ""; for (let i = 0; i < sm.data.length; i++) bin += String.fromCharCode(sm.data[i]);
      dbg = { w: sm.cols, h: sm.rows, box: [x0, y0, x1, y1], hiW: hi.cols, gray64: btoa(bin) };
      roi.delete(); g.delete(); sm.delete();
    }
  } catch (e) { console.error(e); }
  const foundOut = byThumb ? { ...byThumb.card, pile: true } : pile || found;
  const byCard = !!foundOut && (byThumb ? byThumb.sure : goodArt(r) || good(r));
  const ok = byCard || (!byThumb && good(r) && !f0);           // carta achada mas da vizinha: não identifica por aqui
  return { k, ms: { prep: job.prepMs, run: Math.round(performance.now() - tRun0) }, ok, byCard, best: r && r.best ? { passcode: r.best.passcode, name: r.best.name, score: r.best.score } : null,
    found: foundOut ? { gk: foundOut.gk, gr: foundOut.gr, def: foundOut.def, pile: !!pile, ambiguous: !pile && !byThumb && !!foundOut.ambiguous } : null, topDir, topScores, thumb: thumbC,
    near: f0 ? { gk: f0.gk, gr: f0.gr, own: !!f0.own, def: f0.def } : null, dbg };
}

/** Caminho num só worker (teste/compatibilidade): prepara, compara e ancora. */
function identify(msg) {
  const job = idPrep(msg), hi = bitmapToMat(msg.bmp);
  let out; try { out = identifyRun(job, hi); } finally { hi.delete(); }
  return out;
}
// ---------------------------------------------------------------- mensagens
async function init() {
  if (cv instanceof Promise) self.cv = await cv; else if (!cv.Mat) await new Promise((r) => (cv.onRuntimeInitialized = r));
  try { cardIndex = loadCardIndex(await (await fetch("cartas-indice.json" + VQ)).json()); } catch (e) { cardIndex = null; }
  try {
    const j = await (await fetch("cartas-miniaturas.json" + VQ)).json();
    thumbs = j.cards.map((c) => ({ passcode: c.passcode, name: c.name, v: thumbNorm(Float32Array.from(atob(c.rgb), (ch) => ch.charCodeAt(0))) }));
  } catch (e) { thumbs = []; console.error("miniaturas", e); }
  ready = true;
  return { hasIndex: !!cardIndex };
}
function register(msg) {
  const m = bitmapToMat(msg.bmp);
  reg = msg.reg; setPitchMM(msg.pitch); if (msg.hfov > 20 && msg.hfov < 130) HFOV_DEG = msg.hfov;
  deformRun = null; frameN = 0; lastHtrack = I3; lastHg = mul3(I3, reg.H);
  empty = {}; for (const k in lastPatch) delete lastPatch[k]; lastObsOK = {}; prevRaw = {}; stableN = 0;
  for (const [k, z] of Object.entries(reg.zones)) empty[k] = zonePatch(m, z.quad);
  zoneActive = {}; for (const [k, z] of Object.entries(reg.zones)) zoneActive[k] = !z.extra || quadInFrame(z.quad, m.cols, m.rows, 2);   // Zona Extra só vale se estava INTEIRA na imagem do cadastro (senão a referência de vazio é preta)
  // vista de cima de cada casa de monstro/pêndulo vazia, para achar a carta pela diferença
  for (const k of Object.keys(refTop)) { refTop[k].delete(); delete refTop[k]; }
  for (const [k, z] of Object.entries(reg.zones)) if (/^MONSTER_|^EXTRA_MZ_|^ST_[15]$/.test(k)) {
    const R = rectify(m, reg.H, z.k, z.rr, 1.1, 0.8, 2); refTop[k] = R.img;
    try { refFrame[k] = findCardNear(m, reg.H, z.k, z.rr); } catch (e) { refFrame[k] = null; }
  }
  if (tracker) freeTracker(tracker);
  tracker = makeTracker(m, reg.virtual ? null : { center: apH(reg.H, [3, 0.5]), hfov: HFOV_DEG });
  buildRegPts();
  if (prevGray) prevGray.delete(); prevGray = new cv.Mat(); cv.cvtColor(m, prevGray, cv.COLOR_RGBA2GRAY);
  if (refGray) refGray.delete(); refGray = prevGray.clone();
  freeBlocks(); consecRun = 0; suspectN = 0;
  if (refSmall) refSmall.delete(); refSmall = new cv.Mat(); cv.resize(refGray, refSmall, new cv.Size(refGray.cols >> 2, refGray.rows >> 2), 0, 0, cv.INTER_AREA);
  shape0 = null; if (!reg.virtual) { const s = shapeOf([1, 0, 0, 0, 1, 0, 0, 0, 1], m.cols, m.rows); shape0 = { ...s, W: m.cols, H: m.rows }; }
  if (lastLo) lastLo.delete(); lastLo = m;
  return {};
}
// Cartas JÁ na mesa no "Analisar tapete": a carta entrava na referência de casa vazia (empty/refTop) e a borda dela
// virava o "verso impresso" (refFrame) -> a casa nunca era vista como ocupada e o monstro nunca aparecia (reproduzido:
// cadastro com Bahamut e C101 na mesa = nenhum monstro). Aqui, logo após o cadastro, com um quadro em alta resolução:
// em cada Zona de Monstro, borda de carta + arte reconhecida (mesmo critério da identificação) = carta de verdade.
// A referência de vazio dessa casa passa a vir de outra Zona de Monstro vazia (mesmo desenho impresso).
function scanInit(msg) {
  const hi = bitmapToMat(msg.bmp), s = hi.cols / lastLo.cols, occ = [], dbg = [];
  const goodArt = (x) => x && x.best && x.best.score >= ID_ART_MIN && x.second.score <= x.best.score / 3;
  try {
    if (cardIndex && !reg.virtual) for (const [k, z] of Object.entries(reg.zones)) {
      if (!/^(MONSTER_|EXTRA_MZ_)/.test(k) || !zoneActive[k]) continue;
      let f = null; try { f = findCardNear(lastLo, lastHg, z.k, z.rr); } catch (e) { /* sem borda */ }
      // sem borda (pouco contraste, reflexo): tenta a carta no tamanho nominal no centro da casa; a arte decide
      // (casas vazias dão no máximo 7 pontos nas fotos medidas; o aceite exige 10 e 3× o 2º)
      if (!f) f = { gk: z.k, gr: z.rr, th: Math.PI / 2, s: 59, l: 86, def: false, nominal: true };
      if (Math.abs(f.gk - z.k) > 0.5 || Math.abs(f.gr - z.rr) > 0.5) { dbg.push(k + ':carta da vizinha'); continue; }
      if (Math.hypot((f.gk - z.k) * PITCH_MM[0], (f.gr - z.rr) * PITCH_MM[1]) > 55) { dbg.push(k + ':longe'); continue; }
      let r = null;
      for (const c of cardVariants(f)) {
        let x = null; try { x = identifyCardArt(cardIndex, hi, cardQuad(lastHg, c, 1.0).map(([u, v]) => [u * s, v * s])); } catch (e) { console.error(e); }
        if (x && (!r || x.best.score > r.best.score)) r = x;
        if (goodArt(r)) break;
      }
      dbg.push(k + ':' + (r ? r.best.name + ' ' + r.best.score + '/' + r.second.score : '-'));
      if (goodArt(r)) occ.push({ k, f, best: { passcode: r.best.passcode, name: r.best.name, score: r.best.score } });
    }
  } finally { hi.delete(); }
  const fam = (k) => (/^EXTRA_MZ_/.test(k) ? 'E' : 'M');     // tapete: Zona Extra é azul, Zona de Monstro é laranja
  const freeK = Object.keys(reg.zones).filter((k) => /^(MONSTER_|EXTRA_MZ_)/.test(k) && zoneActive[k] && !occ.some((o) => o.k === k));
  for (const o of occ) {
    const z = reg.zones[o.k];
    // casa vazia mais próxima (luz mais parecida)
    const src = freeK.filter((a) => fam(a) === fam(o.k)).sort((a, b) => Math.abs(reg.zones[a].k - z.k) - Math.abs(reg.zones[b].k - z.k))[0];
    if (!src) { o.semRef = true; continue; }
    const zs = reg.zones[src];
    if (refTop[o.k]) refTop[o.k].delete();
    refTop[o.k] = refTop[src].clone();
    empty[o.k] = Float32Array.from(empty[src]);
    const pf = refFrame[src];
    refFrame[o.k] = pf ? { ...pf, gk: pf.gk + (z.k - zs.k), gr: pf.gr + (z.rr - zs.rr) } : null;
  }
  return { dbg: dbg.join(' '), cards: occ.filter((o) => !o.semRef).map((o) => ({ k: o.k, def: !!o.f.def, best: o.best })) };
}

const queue = [];
let running = false;
async function pump() {
  if (running) return; running = true;
  while (queue.length) {
    const msg = queue.shift();
    let out;
    try {
      if (msg.type === "init") out = await init();
      else if (!ready) out = { error: "visão ainda carregando" };
      else if (msg.type === "idRun") { const hi = bitmapToMat(msg.bmp); try { out = identifyRun(msg.job, hi); out.seq = msg.job.seq; } finally { hi.delete(); } }
      else if (msg.type === "register") out = register(msg);
      else if (!reg) out = { error: "sem cadastro" };
      else if (msg.type === "frame") out = onFrame(msg);
      else if (msg.type === "identify") { out = identify(msg); out.seq = msg.seq; }
      else if (msg.type === "idPrep") out = { k: msg.k, seq: msg.seq, job: idPrep(msg) };
      else if (msg.type === "scanInit") out = scanInit(msg);
      else if (msg.type === "findCard") { const f = findCardAt(msg.k, true, msg.purpose === "pos"); out = { k: msg.k, purpose: msg.purpose, found: f ? { gk: f.gk, gr: f.gr, def: f.def, byDiff: !!f.byDiff, ambiguous: !!f.ambiguous } : null }; }
      else if (msg.type === "posAll") {
        // worker "pos": todas as casas no mesmo quadro, com a pose e a luz medidas pelo worker da visão; cada leitura sai na hora
        const m = bitmapToMat(msg.bmp); if (lastLo) lastLo.delete(); lastLo = m; lastHg = msg.Hg; lastTG = msg.tg; lastObsOK = msg.obsOK;
        for (const k of msg.ks) { const f = findCardAt(k, true, true); self.postMessage({ type: "findCard", k, purpose: "pos", found: f ? { gk: f.gk, gr: f.gr, def: f.def, byDiff: !!f.byDiff, ambiguous: !!f.ambiguous } : null }); }
        out = {};
      }
      else if (msg.type === "fixedCam") { fixedCam = msg.on; deformRun = null; out = {}; }
      else out = { error: "pedido desconhecido " + msg.type };
    } catch (e) { out = { k: msg.k, error: e.message, stack: e.stack }; if (msg.bmp && msg.bmp.close) try { msg.bmp.close(); } catch (_) {} }
    self.postMessage({ type: msg.type, id: msg.id, ...out });
  }
  running = false;
}
self.onmessage = (e) => { queue.push(e.data); pump(); };
