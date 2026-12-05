/* Desenho síncrono (v1.17): a tela mostra um quadro ANTIGO do vídeo junto com a pose medida (ou estimada) para ele.
 *
 * Por que: a visão devolve poucas leituras (Poco, lente 0,6x: mediana 231 ms entre leituras, p90 425 ms) e cada uma descreve
 * um quadro de ~100–200 ms atrás. Vídeo ao vivo + pose atrasada = grade "nadando". Mostrando o quadro de "agora − D" com
 * a pose dele, grade e imagem andam juntas. O preço é D ms de atraso na imagem.
 *
 * v1.16: só interpolava entre duas leituras que cercam o quadro => D ≈ latência + intervalo inteiro (400–600 ms no Poco).
 * v1.17: o quadro mostrado pode passar um pouco da última leitura; a pose ali é EXTRAPOLADA pela velocidade das duas
 *   últimas leituras (ganho 0,75), com teto de horizonte. Medido no diagnóstico 19h04 (poses de referência SIFT, erro médio nos
 *   centros das 5 casas de monstro, 800 px de largura; casa ≈ 80 px): segurar a última pose = 6,8 px (até 150 ms) / 12,3 px
 *   (150–250) / 12,6 (250–350) / 16,0 (350–500); extrapolar com ganho 0,75 = 4,5 / 6,4 / 6,1 / 11,9. Interpolar = 0 (mas custa
 *   o intervalo inteiro de atraso). Por isso o horizonte é limitado a hcap (350 ms) e o atraso D cai de "latência + intervalo"
 *   para "latência + o que passar de hmax do intervalo".
 * Quando chega uma leitura nova, a diferença entre a pose que já estava na tela e a pose nova some em ~TAU ms (sem salto;
 *   TAU = 100 ms é escolha de projeto, não medida).
 * Sem tapete cadastrado, sem poses recentes (> 1,5 s) ou no modo óculos, o vídeo ao vivo continua sendo mostrado.
 * Modos (botão do menu, para testar no aparelho): "estável" = v1.16 (só interpola), "equilibrado" (padrão), "rápido". */
"use strict";
var SyncView = (function () {
  const MAX_FRAMES = 24, SHOW_W = 1024, POSE_STALE_MS = 1500, D_INIT = 250, D_MIN = 60, D_MAX = 700, TAU = 100;
  // gain: ganho da extrapolação; hmax: horizonte que o atraso tenta respeitar; hcap: teto duro; lat: percentil da latência
  // v1.33: equilibrado hmax 250→100 e gain 0,75→0,6 (diagnóstico 10h31 simulado: tremor da grade 0,52→0,29 px/tela; D 360→468 ms)
  const MODES = {
    estavel: { label: "estável", gain: 0, hmax: 0, hcap: 0, lat: 0.9, margin: 40 },
    equilibrado: { label: "equilibrado", gain: 0.6, hmax: 100, hcap: 350, lat: 0.75, margin: 20 },
    rapido: { label: "rápido", gain: 0.75, hmax: 400, hcap: 500, lat: 0.5, margin: 0 },
  };
  const MODE_ORDER = ["equilibrado", "rapido", "estavel"];
  let video = null, canvas = null, g = null, enabled = false, wanted = false, mode = "equilibrado";
  let ring = [], poses = [], pending = false, D = D_INIT, Td = 0, shown = null, lastArrive = 0, seq = 0;
  let lat = [], itv = [], horizons = [], plog = [], seenSeq = 0, corr = null, lastStepT = 0, before = null;
  const stats = { pushed: 0, shownFrames: 0, capped: 0 };

  function init(videoEl) {
    video = videoEl;
    canvas = document.createElement("canvas"); canvas.id = "shown"; canvas.hidden = true;
    canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;object-fit:cover;";
    video.insertAdjacentElement("afterend", canvas); g = canvas.getContext("2d");
  }
  const clearRing = () => { for (const f of ring) f.bmp.close(); ring = []; shown = null; };
  function reset() { clearRing(); poses = []; lat = []; itv = []; horizons = []; Td = 0; lastArrive = 0; corr = null; before = null; apply(false); }
  function apply(on) { if (!canvas) return; canvas.hidden = !on; video.style.visibility = on ? "hidden" : ""; }
  const pct = (a, p) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };

  function setEnabled(on) { enabled = !!on; if (!enabled) reset(); }
  const isEnabled = () => enabled;
  function setMode(m) { if (MODES[m]) { mode = m; D = D_INIT; Td = 0; lat = []; itv = []; corr = null; } }
  const getMode = () => mode;
  const modeLabel = () => MODES[mode].label;
  function nextMode() { setMode(MODE_ORDER[(MODE_ORDER.indexOf(mode) + 1) % MODE_ORDER.length]); return mode; }
  function setWanted(on) { on = !!on; if (on === wanted) return; wanted = on; if (!wanted) reset(); }
  const active = () => !!(enabled && wanted && shown && poses.length >= 1 && performance.now() - lastArrive < POSE_STALE_MS);

  /** Chamado a cada quadro novo do vídeo (requestVideoFrameCallback) com o horário dele. */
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

  /** Chamado quando a visão devolve a pose de um quadro: tf = horário do quadro, H = cadastro -> quadro (px). */
  function pushPose(tf, H) {
    const now = performance.now(), prev = poses.length ? poses[poses.length - 1] : null;
    if (prev && tf <= prev.t) return;
    if (!before) before = poses.slice();                           // poses que a tela já usava (para a suavização)
    poses.push({ t: tf, H }); if (poses.length > 40) poses.shift(); seq++;
    lat.push(now - tf); if (lat.length > 40) lat.shift();
    if (prev) { itv.push(tf - prev.t); if (itv.length > 40) itv.shift(); }
    plog.push([Math.round(tf), Math.round(now), Math.round(now - tf)]); if (plog.length > 400) plog.shift();
    lastArrive = now;
    // D: latência típica (percentil do modo) + o que passar de hmax do intervalo típico (p75); sobe rápido, desce devagar
    if (lat.length >= 4) {
      const M = MODES[mode];
      let target = mode === "estavel" ? pct(lat.map((l, i) => l + (itv[i - 1] || 0)), M.lat) + M.margin
        : pct(lat, M.lat) + Math.max(0, pct(itv, 0.75) - M.hmax) + M.margin;
      target = Math.min(D_MAX, Math.max(D_MIN, target));
      D = target > D ? target : D + 0.05 * (target - D);
    }
  }

  /** Antes de desenhar cada quadro da tela: escolhe o quadro a mostrar. Devolve o horário dele (ou null = vídeo ao vivo). */
  function step() {
    const now = performance.now();
    if (!enabled || !wanted) { if (canvas && !canvas.hidden) apply(false); return null; }
    if (!poses.length || !ring.length || now - lastArrive > POSE_STALE_MS) { apply(false); return null; }
    const M = MODES[mode], tLast = poses[poses.length - 1].t;
    Td = Math.max(Td, now - D);                                       // só avança
    const limit = tLast + M.hcap;                                     // estável: hcap 0 = nunca passa da última pose
    if (Td > limit) { Td = limit; stats.capped++; }
    let pick = null; for (const f of ring) if (f.t <= Td) pick = f; else break;
    if (!pick) pick = ring[0];
    if (pick !== shown) {
      if (canvas.width !== pick.bmp.width || canvas.height !== pick.bmp.height) { canvas.width = pick.bmp.width; canvas.height = pick.bmp.height; }
      g.drawImage(pick.bmp, 0, 0); shown = pick; stats.shownFrames++;
    }
    while (ring.length > 2 && ring[1].t <= Td) ring.shift().bmp.close();
    apply(true);
    horizons.push(Td - tLast); if (horizons.length > 300) horizons.shift();
    return shown.t;
  }

  /** Pontos de referência na pose do horário t: interpola entre as duas leituras que cercam t; depois da última,
   *  extrapola pela velocidade das duas últimas (ganho do modo). apH(H, p) aplica uma homografia a um ponto. */
  function rawAt(list, t, ref, apH) {
    const M = MODES[mode], n = list.length;
    let i = n - 1; while (i > 0 && list[i].t > t) i--;
    const A = list[i], B = list[i + 1], pa = ref.map((p) => apH(A.H, p));
    if (B && t <= B.t) {
      const a = Math.min(1, Math.max(0, (t - A.t) / (B.t - A.t))), pb = ref.map((p) => apH(B.H, p));
      return pa.map((p, k) => [p[0] + a * (pb[k][0] - p[0]), p[1] + a * (pb[k][1] - p[1])]);
    }
    if (M.gain > 0 && i > 0 && A.t - list[i - 1].t <= 800) {
      const Pv = list[i - 1], pp = ref.map((p) => apH(Pv.H, p)), dtp = A.t - Pv.t, h = Math.max(0, t - A.t);
      return pa.map((p, k) => [p[0] + M.gain * ((p[0] - pp[k][0]) / dtp) * h, p[1] + M.gain * ((p[1] - pp[k][1]) / dtp) * h]);
    }
    return pa;
  }
  function points(t, ref, apH) {
    const raw = rawAt(poses, t, ref, apH);
    // chegou pose nova: a diferença entre o que as poses ANTIGAS diziam para ESTE quadro e o que as novas dizem some em ~TAU ms.
    // (Até a v1.41 comparava com o ponto mostrado no quadro anterior, o que somava o movimento real à correção: com uma pose por
    // quadro — rastreador rápido — a grade andaria sempre ~TAU atrás da imagem.)
    const now = performance.now(), dtf = lastStepT ? Math.min(100, now - lastStepT) : 16; lastStepT = now;
    if (corr) {
      const f = Math.exp(-dtf / TAU); corr = corr.map((c) => [c[0] * f, c[1] * f]);
      if (corr.every((c) => Math.abs(c[0]) < 0.05 && Math.abs(c[1]) < 0.05)) corr = null;
    }
    if (seq !== seenSeq) {
      seenSeq = seq;
      if (before && before.length && mode !== "estavel") {
        const old = rawAt(before, t, ref, apH);
        corr = old.map((p, k) => [p[0] + (corr ? corr[k][0] : 0) - raw[k][0], p[1] + (corr ? corr[k][1] : 0) - raw[k][1]]);
      }
      before = null;
    }
    return corr ? raw.map((p, k) => [p[0] + corr[k][0], p[1] + corr[k][1]]) : raw;
  }

  const info = () => ({ mode, D: Math.round(D), ring: ring.length, poses: poses.length, ...stats,
    latP50: Math.round(pct(lat, 0.5)), latP75: Math.round(pct(lat, 0.75)), latP90: Math.round(pct(lat, 0.9)),
    itvP50: Math.round(pct(itv, 0.5)), itvP75: Math.round(pct(itv, 0.75)), itvP90: Math.round(pct(itv, 0.9)),
    horP50: Math.round(pct(horizons, 0.5)), horP90: Math.round(pct(horizons, 0.9)) });
  /** Para o JSON de diagnóstico: o que a gravação antiga não tinha (chegada de cada leitura e latência). */
  const dump = () => ({ info: info(), poseLog: plog.slice() });
  return { init, setEnabled, isEnabled, setMode, getMode, modeLabel, nextMode, setWanted, pushFrame, pushPose, step, points, active, reset, info, dump };
})();
