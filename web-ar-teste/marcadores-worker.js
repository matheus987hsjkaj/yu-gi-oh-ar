/* Worker da prova de conceito de rastreio por marcadores ArUco (marcadores.html).
 * Recebe quadros (ImageBitmap já no tamanho de processamento), detecta marcadores e devolve a pose do quadro.
 * Modo aprender: posiciona marcadores novos e faz o ajuste conjunto; modo rastrear: só pose. */
"use strict";
importScripts("lib/opencv-4.10.0.js", "marcadores-core.js" + self.location.search);

let det = null, L = null, learning = true, off = null, offCtx = null;
const WIN = [5, 15, 10];        // limiar adaptativo em 2 escalas (simulação: mesma precisão, ~35% mais rápido que 3)

function bitmapToGray(bmp) {
  if (!off || off.width !== bmp.width || off.height !== bmp.height) { off = new OffscreenCanvas(bmp.width, bmp.height); offCtx = off.getContext("2d", { willReadFrequently: true }); }
  offCtx.drawImage(bmp, 0, 0); bmp.close();
  const rgba = cv.matFromImageData(offCtx.getImageData(0, 0, off.width, off.height)), g = new cv.Mat();
  cv.cvtColor(rgba, g, cv.COLOR_RGBA2GRAY); rgba.delete();
  return g;
}
function camOf(w, h, hfov) { return { f: (w / 2) / Math.tan((hfov * Math.PI) / 360), cx: w / 2, cy: h / 2 }; }

async function init(msg) {
  if (cv instanceof Promise) self.cv = await cv; else if (!cv.Mat) await new Promise((r) => (cv.onRuntimeInitialized = r));
  det = MarkerCore.makeDetector(cv, { win: WIN });
  if (msg.layout) { L = MarkerCore.loadLayout(msg.layout); learning = false; } else { L = MarkerCore.newLayout(msg.size); learning = true; }
  return { learning, summary: MarkerCore.layoutSummary(L) };
}
function frame(msg) {
  const t0 = performance.now(), w = msg.bmp.width, h = msg.bmp.height, gray = bitmapToGray(msg.bmp);
  const tDet = performance.now();
  let dets = [];
  try { dets = MarkerCore.detect(cv, det, gray); } finally { gray.delete(); }
  const tPose = performance.now(), cam = camOf(w, h, msg.hfov);
  const r = learning ? MarkerCore.learn(cv, L, dets, cam) : MarkerCore.track(cv, L, dets, cam);
  const t1 = performance.now();
  const out = {
    seq: msg.seq, w, h, cam, dets, learning,
    pose: r ? { R: r.pose.R, t: r.pose.t } : null, H: r ? r.H : null, rms: r ? r.rms : null, used: r ? r.used : [],
    ms: { img: tDet - t0, det: tPose - tDet, pose: t1 - tPose, total: t1 - t0 },
  };
  if (learning) out.summary = MarkerCore.layoutSummary(L);
  // marcadores com posição (para desenhar), em mm
  out.layout = Object.fromEntries(Object.keys(L.m).filter((id) => L.m[id].c).map((id) => [id, { c: L.m[id].c, ok: MarkerCore.usable(L, +id) }]));
  return out;
}
function finishLearning(msg) {
  const t0 = performance.now(), b = MarkerCore.bundle(cv, L, msg.cam, 25);
  const saved = MarkerCore.saveLayout(L); L = MarkerCore.loadLayout(saved); learning = false;
  return { bundle: b, ms: performance.now() - t0, layout: saved, summary: MarkerCore.layoutSummary(L) };
}

const queue = []; let running = false;
async function pump() {
  if (running) return; running = true;
  while (queue.length) {
    const msg = queue.shift(); let out;
    try {
      if (msg.type === "init") out = await init(msg);
      else if (!det) out = { error: "visão carregando" };
      else if (msg.type === "frame") out = frame(msg);
      else if (msg.type === "finish") out = finishLearning(msg);
      else if (msg.type === "relearn") { L = MarkerCore.newLayout(msg.size); learning = true; out = {}; }
      else out = { error: "pedido desconhecido " + msg.type };
    } catch (e) { out = { error: e.message || String(e) }; if (msg.bmp && msg.bmp.close) try { msg.bmp.close(); } catch (_) {} }
    self.postMessage({ type: msg.type, seq: msg.seq, ...out });
  }
  running = false;
}
self.onmessage = (e) => { queue.push(e.data); pump(); };
