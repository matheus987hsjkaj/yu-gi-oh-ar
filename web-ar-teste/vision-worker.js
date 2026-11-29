/* Visão em segundo plano (Web Worker): rastreio do tapete, leitura das casas e identificação das cartas.
 * Roda fora da linha da tela, então as animações não travam enquanto a câmera é analisada.
 * O app manda quadros (ImageBitmap) e pedidos; este worker guarda o estado da visão e devolve resultados simples.
 *
 * Rastreio por quadro, nesta ordem:
 *  1) fluxo óptico (Lucas-Kanade) dos cantos das molduras e cantos fortes do tapete desde o último quadro aceito,
 *     com a previsão do giroscópio como ponto de partida;
 *  2) a cada ~1 s (ou se o fluxo falhar), ORB contra o quadro do cadastro (posição absoluta: corrige a deriva);
 *  3) cartas reconhecidas como marcos fixos (gOff); guarda de deformação (15%).
 */
"use strict";
importScripts("lib/opencv-4.10.0.js", "mat.js?v=1.9");

const WEAK_INLIERS = 40, HOLD_PX = 4, DEFORM_MAX = 0.15, DEFORM_CONFIRM = 5, MAX_SIMULTANEOUS = 6;
const ORB_EVERY = 15, ORB_FIX_INLIERS = 60, ORB_FIX_PX = 2.5;
const ID_MIN = 12, ID_ART_MIN = 10;
const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

let ready = false, cardIndex = null;
let reg = null, tracker = null, prevGray = null, lastLo = null, lastHtrack = null, lastHg = null;
let gOff = [0, 0], fixedCam = false, deformRun = null, frameN = 0;
let empty = {}, lastPatch = {}, regPts = [];
const cards = {}, lastFound = {};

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
function corrected(Htrack) { return mul3(Htrack, mul3(reg.H, mul3([1, 0, gOff[0], 0, 1, gOff[1], 0, 0, 1], inv3(reg.H)))); }
function zonesFor(H) { const zones = {}; for (const [k, z] of Object.entries(reg.zones)) zones[k] = { quad: z.quad.map((p) => apH(H, p)) }; return zones; }
function deformOk(Hnew) {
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
  if (!f) return null;
  return { H: mul3(f.H, lastHtrack), inliers: f.inliers, flow: true, pending: null };
}
function proposeTracking(m, gray, Hgyro) {
  if (fixedCam) {
    const Ht = lastHtrack || I3;
    return { r: { H: corrected(Ht), Htrack: Ht, inliers: 0, held: true, pending: null } };
  }
  frameN++;
  let t0 = performance.now();
  let r = flowStep(gray, m.cols, m.rows, Hgyro);
  T.flow = performance.now() - t0; T.orb = 0; t0 = performance.now();
  if (!r || frameN % ORB_EVERY === 0) {
    const o = trackFrame(tracker, m);
    if (o && (!r || (o.inliers >= ORB_FIX_INLIERS && cornerMove(o.H, r.H) > ORB_FIX_PX))) r = o;   // posição absoluta corrige a deriva
    else if (o) acceptKey(tracker, o, false);
    T.orb = performance.now() - t0;
  }
  if (r && lastHtrack && !r.flow && r.inliers < WEAK_INLIERS && cornerMove(r.H, lastHtrack) < HOLD_PX) { acceptKey(tracker, r, false); r = null; }
  if (r && lastHtrack && !deformOk(r.H)) { acceptKey(tracker, r, false); r = null; }
  if (!r) { if (!lastHtrack) return null; r = { H: lastHtrack, inliers: 0, held: true, pending: null }; }
  r.Htrack = r.H;
  const list = Object.values(cards);                // cartas reconhecidas = marcos fixos na mesa
  if (list.length) {
    const Hg = mul3(corrected(r.Htrack), reg.H);
    let dk = 0, dr = 0, n = 0;
    for (const c of list) {
      const t = trackCard(m, Hg, c.fk, c.fr, c.tpl);
      if (t.score >= 0.6) { dk += t.gk - c.fk; dr += t.gr - c.fr; n++; }
    }
    if (n) { const lim = (v) => Math.max(-0.25, Math.min(0.25, v)); gOff = [gOff[0] + 0.7 * lim(dk / n), gOff[1] + 0.7 * lim(dr / n)]; }
  }
  r.H = corrected(r.Htrack);
  return { r };
}

// ---------------------------------------------------------------- quadro
const T = {};                       // tempos da última leitura (ms), para o status
function onFrame(msg) {
  let t0 = performance.now();
  const m = bitmapToMat(msg.bmp), gray = new cv.Mat(); cv.cvtColor(m, gray, cv.COLOR_RGBA2GRAY);
  T.img = performance.now() - t0; t0 = performance.now();
  const prop = proposeTracking(m, gray, msg.Hgyro);
  T.track = performance.now() - t0; t0 = performance.now();
  if (!prop) { m.delete(); gray.delete(); return { ok: false }; }
  const zones = zonesFor(prop.r.H), obs = {}, mot = {}, patches = {};
  for (const [k, z] of Object.entries(zones)) {
    const patch = zonePatch(m, z.quad), o = readZone(patch, empty[k]);
    obs[k] = o.occupied ? o.position : null; patches[k] = patch;
  }
  const changing = Object.keys(obs).filter((k) => obs[k] !== (msg.states[k] || null)).length;
  if (changing > MAX_SIMULTANEOUS) { acceptKey(tracker, prop.r, false); m.delete(); gray.delete(); return { ok: true, rejected: true }; }
  acceptKey(tracker, prop.r, true);
  for (const k of Object.keys(obs)) { mot[k] = patchMotion(patches[k], lastPatch[k]); lastPatch[k] = patches[k]; }
  T.zones = performance.now() - t0;
  lastHtrack = prop.r.Htrack; lastHg = mul3(prop.r.H, reg.H);
  if (lastLo) lastLo.delete(); lastLo = m;
  if (prevGray) prevGray.delete(); prevGray = gray;
  return { ok: true, H: prop.r.H, Hg: lastHg, obs, mot, held: !!prop.r.held, flow: !!prop.r.flow, inliers: prop.r.inliers, T: { ...T } };
}

// ---------------------------------------------------------------- cartas
function findCardAt(k) {
  if (!lastLo || !lastHg) return null;
  const z = reg.zones[k]; let f = null;
  try { f = findCardNear(lastLo, lastHg, z.k, z.rr); } catch (e) { console.error(e); }
  if (f && Math.hypot((f.gk - z.k) * PITCH_MM[0], (f.gr - z.rr) * PITCH_MM[1]) > 55) f = null;
  if (f) lastFound[k] = f;
  return f;
}
function dropCard(k) { const c = cards[k]; if (!c) return; c.tpl.delete(); delete cards[k]; }
function anchorCard(k, f) {
  dropCard(k);
  cards[k] = { fk: f.gk, fr: f.gr, tpl: cardTemplate(lastLo, lastHg, f) };
}
function identify(msg) {
  const k = msg.k, found = findCardAt(k);
  const hi = bitmapToMat(msg.bmp), s = hi.cols / lastLo.cols;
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
    if (!byCardNow) { const r2 = idBy(zonesFor(mul3(lastHg, inv3(reg.H)))[k].quad); if (!r || (r2 && r2.best.score > r.best.score)) r = r2; }
  }
  hi.delete();
  const byCard = !!found && (goodArt(r) || good(r));
  if (byCard) anchorCard(k, found);
  const ok = byCard || good(r);
  return { k, ok, byCard, best: r && r.best ? { passcode: r.best.passcode, name: r.best.name, score: r.best.score } : null,
    found: found ? { gk: found.gk, gr: found.gr, def: found.def } : null };
}

// ---------------------------------------------------------------- mensagens
async function init() {
  if (cv instanceof Promise) self.cv = await cv; else if (!cv.Mat) await new Promise((r) => (cv.onRuntimeInitialized = r));
  try { cardIndex = loadCardIndex(await (await fetch("cartas-indice.json")).json()); } catch (e) { cardIndex = null; }
  ready = true;
  return { hasIndex: !!cardIndex };
}
function register(msg) {
  const m = bitmapToMat(msg.bmp);
  reg = msg.reg; setPitchMM(msg.pitch);
  for (const k of Object.keys(cards)) dropCard(k);
  gOff = [0, 0]; deformRun = null; frameN = 0; lastHtrack = I3; lastHg = mul3(I3, reg.H);
  empty = {}; for (const k in lastPatch) delete lastPatch[k];
  for (const [k, z] of Object.entries(reg.zones)) empty[k] = zonePatch(m, z.quad);
  if (tracker) freeTracker(tracker);
  tracker = makeTracker(m);
  buildRegPts();
  if (prevGray) prevGray.delete(); prevGray = new cv.Mat(); cv.cvtColor(m, prevGray, cv.COLOR_RGBA2GRAY);
  if (lastLo) lastLo.delete(); lastLo = m;
  return {};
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
      else if (msg.type === "register") out = register(msg);
      else if (!reg) out = { error: "sem cadastro" };
      else if (msg.type === "frame") out = onFrame(msg);
      else if (msg.type === "identify") out = identify(msg);
      else if (msg.type === "findCard") { const f = findCardAt(msg.k); out = { k: msg.k, found: f ? { gk: f.gk, gr: f.gr, def: f.def } : null }; }
      else if (msg.type === "reanchor") { const f = lastFound[msg.k]; if (f && cards[msg.k]) anchorCard(msg.k, f); out = { k: msg.k }; }
      else if (msg.type === "dropCard") { dropCard(msg.k); out = { k: msg.k }; }
      else if (msg.type === "fixedCam") { fixedCam = msg.on; deformRun = null; out = {}; }
      else out = { error: "pedido desconhecido " + msg.type };
    } catch (e) { out = { error: e.message, stack: e.stack }; if (msg.bmp && msg.bmp.close) try { msg.bmp.close(); } catch (_) {} }
    self.postMessage({ type: msg.type, id: msg.id, ...out });
  }
  running = false;
}
self.onmessage = (e) => { queue.push(e.data); pump(); };
