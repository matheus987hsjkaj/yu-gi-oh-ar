/* Desenho síncrono (v1.16): a tela mostra um quadro ANTIGO do vídeo junto com a pose medida para ele.
 *
 * Antes (v1.15): o vídeo corria ao vivo e a grade usava a última leitura da visão (que descreve um quadro de ~120–250 ms
 * atrás, a ~8,5 leituras/s) mais o giroscópio. No Poco o giroscópio ficou desligado (calibração 105%), então a grade
 * ficava atrás do vídeo e "nadava" em movimento (entre duas leituras o celular andava até 10 mm no p90, 31 mm no máx).
 *
 * Agora: guardamos os últimos quadros do vídeo e as poses medidas. A cada quadro da tela mostramos o quadro de
 * "agora − D" e a pose INTERPOLADA entre as duas leituras que o cercam (nunca extrapolada). D se ajusta sozinho ao
 * atraso real da visão (≈ latência + intervalo entre leituras). O preço é a imagem mostrada ter D ms de atraso.
 * Sem tapete cadastrado, sem poses recentes (> 1,5 s) ou no modo óculos, o vídeo ao vivo continua sendo mostrado. */
"use strict";
var SyncView = (function () {
  const MAX_FRAMES = 24, SHOW_W = 1024, D_MIN = 120, D_MAX = 700, POSE_STALE_MS = 1500, MARGIN_MS = 40;
  let video = null, canvas = null, g = null, enabled = false, wanted = false;
  let ring = [], poses = [], pending = false, D = 250, Td = 0, shown = null, samples = [], lastArrive = 0;
  const stats = { pushed: 0, shownFrames: 0, starved: 0 };

  function init(videoEl) {
    video = videoEl;
    canvas = document.createElement("canvas"); canvas.id = "shown"; canvas.hidden = true;
    canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;object-fit:cover;";
    video.insertAdjacentElement("afterend", canvas); g = canvas.getContext("2d");
  }
  const clearRing = () => { for (const f of ring) f.bmp.close(); ring = []; shown = null; };
  function reset() { clearRing(); poses = []; samples = []; Td = 0; lastArrive = 0; apply(false); }
  function apply(on) {
    if (!canvas) return;
    canvas.hidden = !on; video.style.visibility = on ? "hidden" : "";
  }
  /** Liga/desliga (botão do menu). */
  function setEnabled(on) { enabled = !!on; if (!enabled) reset(); }
  const isEnabled = () => enabled;
  /** O app chama quando há tapete cadastrado (true) ou não (false). */
  function setWanted(on) { on = !!on; if (on === wanted) return; wanted = on; if (!wanted) reset(); }
  const active = () => !!(enabled && wanted && shown && poses.length >= 1 && performance.now() - lastArrive < POSE_STALE_MS);

  /** Chamado a cada quadro novo do vídeo (requestVideoFrameCallback) com o horário de captura dele. */
  function pushFrame(t) {
    if (!enabled || !wanted || pending || !video.videoWidth) return;
    pending = true;
    const w = Math.min(SHOW_W, video.videoWidth), h = Math.round((w * video.videoHeight) / video.videoWidth);
    createImageBitmap(video, { resizeWidth: w, resizeHeight: h, resizeQuality: "low" }).then((bmp) => {
      pending = false;
      if (!enabled || !wanted) { bmp.close(); return; }
      ring.push({ t, bmp }); stats.pushed++;
      while (ring.length > MAX_FRAMES) ring.shift().bmp.close();
    }, () => { pending = false; });
  }

  /** Chamado quando a visão devolve a pose de um quadro: tf = horário de captura do quadro, H = reg -> quadro (px). */
  function pushPose(tf, H) {
    const now = performance.now(), prev = poses.length ? poses[poses.length - 1] : null;
    poses.push({ t: tf, H }); if (poses.length > 40) poses.shift();
    if (prev && tf > prev.t) {
      samples.push(now - tf + (tf - prev.t)); if (samples.length > 24) samples.shift();       // latência + intervalo
      const s = [...samples].sort((a, b) => a - b), target = Math.min(D_MAX, Math.max(D_MIN, s[Math.min(s.length - 1, Math.floor(0.9 * s.length))] + MARGIN_MS));
      D = target > D ? target : D + 0.05 * (target - D);                                         // sobe rápido, desce devagar
    }
    lastArrive = now;
  }

  /** Antes de desenhar cada quadro da tela: escolhe o quadro a mostrar. Devolve o horário dele (ou null = vídeo ao vivo). */
  function step() {
    if (!enabled || !wanted) { if (canvas && !canvas.hidden) apply(false); return null; }
    if (!poses.length || !ring.length || performance.now() - lastArrive > POSE_STALE_MS) { apply(false); return null; }
    const tLast = poses[poses.length - 1].t, now = performance.now();
    // tempo mostrado: só avança (nunca "volta") e nunca passa da última pose medida (sem extrapolar)
    Td = Math.max(Td, now - D);
    if (Td > tLast) { Td = tLast; stats.starved++; }
    let pick = null; for (const f of ring) if (f.t <= Td) pick = f; else break;
    if (!pick) pick = ring[0];
    if (pick !== shown) {
      if (canvas.width !== pick.bmp.width || canvas.height !== pick.bmp.height) { canvas.width = pick.bmp.width; canvas.height = pick.bmp.height; }
      g.drawImage(pick.bmp, 0, 0); shown = pick; stats.shownFrames++;
    }
    while (ring.length > 2 && ring[1].t <= Td) ring.shift().bmp.close();                         // já passou
    apply(true);
    return shown.t;
  }

  /** Pose interpolada no horário t: { A, B, a } (H de antes, H de depois, fração). */
  function bracket(t) {
    let i = poses.length - 1; while (i > 0 && poses[i].t > t) i--;
    const A = poses[i], B = poses[i + 1];
    if (!B || t <= A.t) return { A: A.H, B: null, a: 0 };
    return { A: A.H, B: B.H, a: Math.min(1, (t - A.t) / (B.t - A.t)) };
  }
  const info = () => ({ D: Math.round(D), frames: ring.length, poses: poses.length, ...stats });
  return { init, setEnabled, isEnabled, setWanted, pushFrame, pushPose, step, bracket, active, reset, info };
})();
