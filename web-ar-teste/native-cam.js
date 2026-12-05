/* Câmera do app Android (quando a página roda dentro dele): o app abre a lente pelo Camera2 — inclusive a 0,6x, que o
 * navegador não enxerga — e manda JPEGs por um canal de mensagens. Eles são desenhados num canvas, e o stream do canvas
 * entra no <video> como se fosse a câmera: o resto do app (visão, cadastro, identificação) não muda.
 * Fora do app: NativeCam.has() = false e nada aqui roda. */
"use strict";
const NativeCam = (() => {
  let waiting1 = null;                               // 1 quadro de reserva: chegou enquanto o anterior ainda era desenhado
  let pose = null, hook = null, port = null, canvas = null, ctx = null, busy = false, frames = 0, dropped = 0, track = null, decMs = 0, tLast = 0, gapMs = 0, capT = 0, ageMs = -1;
  const waiters = [];
  const has = () => { try { return !!(window.YgoApp && YgoApp.hasNativeCamera && YgoApp.hasNativeCamera()); } catch (e) { return false; } };
  window.addEventListener("message", (e) => {
    if (e.data !== "ygo-cam" || !e.ports || !e.ports[0]) return;
    port = e.ports[0]; port.onmessage = onFrame;
    waiters.splice(0).forEach((f) => f());
  });
  function toBytes(d) {
    if (typeof d !== "string") return d;
    const bin = atob(d), u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  }
  // Teto de quadros DECODIFICADOS por segundo (o app manda até 20). Cada quadro custa decodificar + desenhar 1280×960 na thread
  // principal (16–24 ms medidos no Poco = ~40% dela a 20/s); em 23h29_1 o intervalo entre leituras da visão dobrou (133 → 266 ms)
  // com o worker gastando só ~110 ms. v1.41: padrão 20 de novo (12h59 a 15/s: tela 60 fps, nenhuma tarefa longa, imagem a 14,7 fps = "parece 20 fps").
  // Em 11h02, a 20/s, houve 30 tarefas longas (2,2 s em 19 s): se voltar a travar, ?camfps=15 na URL.
  // v1.42: teto 30. O app 0.6 só manda o próximo quando a página responde "k" (sem fila); até o 0.5 o app mandava ~15/s de
  // qualquer jeito (limite de 50 ms numa câmera de 33 ms = 1 a cada 2), então o teto de 20 da v1.41 não mudava nada nele.
  const q = /[?&]camfps=(\d+)/.exec(location.search), MAX_FPS = q ? Math.max(5, Math.min(30, +q[1])) : 30, PERIOD = 1000 / MAX_FPS;
  let nextOk = 0;                                    // ritmo por crédito: 20/s de entrada com teto 15 dá 3 de cada 4 (um intervalo mínimo fixo daria 10/s)
  const ack = () => { try { port.postMessage("k"); } catch (e) { /* canal fechado */ } };
  /** Rodapé do app 0.6 depois do JPEG: "YGT1" + idade do quadro em ms (float32), do sensor até o envio. */
  function splitFrame(d) {
    const u = d instanceof Uint8Array ? d : new Uint8Array(d), n = u.length;
    if (n < 12 || u[n - 8] !== 89 || u[n - 7] !== 71 || u[n - 6] !== 84 || u[n - 5] !== 49) return { jpg: u, age: -1 };
    return { jpg: u.subarray(0, n - 8), age: new DataView(u.buffer, u.byteOffset + n - 4, 4).getFloat32(0, true) };
  }
  /** Bloco do app 0.7 (rastreio nativo) entre o JPEG e o rodapé: "YGP1", id, estado, pontos, época (int32) e H 3×3 (float32).
   *  H = quadro de referência -> este quadro, em px do quadro de 800 de largura. estado: 0 sem referência, 1 perdido, 2 medido. */
  const POSE_BYTES = 56;
  function splitPose(u) {
    const o = u.length - POSE_BYTES;
    if (o < 0 || u[o] !== 89 || u[o + 1] !== 71 || u[o + 2] !== 80 || u[o + 3] !== 49) return { jpg: u, pose: null };
    const v = new DataView(u.buffer, u.byteOffset + o, POSE_BYTES), H = [];
    for (let i = 0; i < 9; i++) H.push(v.getFloat32(20 + 4 * i, true));
    let state = v.getInt32(8, true);
    if (state === 2 && !(H.every(Number.isFinite) && Math.abs(H[8]) > 1e-9)) state = 1;
    return { jpg: u.subarray(0, o), pose: { id: v.getInt32(4, true), state, inliers: v.getInt32(12, true), epoch: v.getInt32(16, true), H } };
  }
  // ---------- vídeo no app (v0.8) ----------
  // O app desenha o vídeo atrás da página transparente. Cada mensagem traz a pose de um quadro (64 bytes); a página desenha grade e
  // monstros e responde "s<id>", e o app mostra aquele quadro. O JPEG só vem quando a página pede ("f"), para a visão (~6/s).
  const VIS_MS = 150;
  let direct = false, visTimer = 0, visAsked = 0, visLast = 0, decoding = false, shows = 0, showGap = 0, showLast = 0;
  const canDirect = () => { try { return has() && !!(YgoApp.hasDirectVideo && YgoApp.hasDirectVideo()); } catch (e) { return false; } };
  const post = (m) => { try { port.postMessage(m); } catch (e) { /* canal fechado */ } };
  function setDirect(on) {
    on = !!on && canDirect() && !!port;
    if (on === direct) return direct;
    direct = on; visAsked = 0; visLast = 0; waiting1 = null;
    YgoApp.videoDirect(on);
    if (!on) ack();                                    // volta ao JPEG em todo quadro: destrava o ritmo do app
    document.documentElement.classList.toggle("direct", on);
    clearInterval(visTimer);
    if (on) visTimer = setInterval(() => {
      const t = performance.now();
      if (decoding || (visAsked ? t - visAsked < 800 : t - visLast < VIS_MS)) return;
      visAsked = visLast = t; post("f");
    }, 30);
    return direct;
  }
  function onDirect(data, tn) {
    const fr = splitFrame(toBytes(data)), ps = splitPose(fr.jpg);
    if (ps.pose) {
      const id = ps.pose.id;
      if (hook) try { hook(ps.pose, "show"); } catch (e) { console.error("rastreio nativo", e); }
      requestAnimationFrame(() => post("s" + id));     // depois do desenho deste quadro (o 3D desenha na chegada da pose)
      shows++; if (showLast) showGap = showGap ? 0.9 * showGap + 0.1 * (tn - showLast) : tn - showLast; showLast = tn;
      if (fr.age >= 0 && fr.age < 2000) ageMs = ageMs < 0 ? fr.age : 0.9 * ageMs + 0.1 * fr.age;
    }
    if (ps.jpg.length) vision(ps, fr, tn);
  }
  /** Quadro com imagem: vai para o canvas (visão, cadastro, identificação) junto com a pose dele. */
  async function vision(ps, fr, tn) {
    visAsked = 0;
    if (decoding) return;
    decoding = true;
    const t0 = performance.now();
    try {
      const bmp = await createImageBitmap(new Blob([ps.jpg], { type: "image/jpeg" }));
      if (canvas.width !== bmp.width || canvas.height !== bmp.height) { canvas.width = bmp.width; canvas.height = bmp.height; }
      ctx.drawImage(bmp, 0, 0); bmp.close(); frames++;
      capT = fr.age >= 0 && fr.age < 2000 ? tn - fr.age : 0;
      if (track) track.requestFrame();
      pose = ps.pose; if (pose && hook) hook(pose, "vision");
      decMs = decMs ? 0.9 * decMs + 0.1 * (performance.now() - t0) : performance.now() - t0;
    } catch (e) { console.warn("quadro da visão", e); }
    decoding = false;
  }
  // ---------- tremor ----------
  /** Homografia que leva 4 pontos a em 4 pontos b (eliminação de Gauss). null se degenerada. */
  function homography4(a, b) {
    const M = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = a[i], [u, v] = b[i];
      M.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
    }
    for (let c = 0; c < 8; c++) {
      let p = c; for (let r = c + 1; r < 8; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      if (Math.abs(M[p][c]) < 1e-9) return null;
      [M[c], M[p]] = [M[p], M[c]];
      for (let r = 0; r < 8; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k < 9; k++) M[r][k] -= f * M[c][k]; }
    }
    return [...M.map((row, i) => row[8] / row[i]), 1];
  }
  /** Filtro do tremor: segura o ruído de ~1 px com o celular parado; a partir de ~2,2 px de movimento a pose passa inteira
   *  (sem atraso). state = {} guardado por quem chama; ref = 4 pontos no quadro de referência; H = pose medida. */
  function steady(state, ref, H) {
    const m = ref.map(([x, y]) => { const w = H[6] * x + H[7] * y + H[8]; return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w]; });
    if (!state.pts) { state.pts = m; return H; }
    const move = m.reduce((s, p, i) => s + Math.hypot(p[0] - state.pts[i][0], p[1] - state.pts[i][1]), 0) / m.length;
    const k = Math.max(0.22, Math.min(1, (move - 0.7) / 1.5));
    state.pts = state.pts.map((p, i) => [p[0] + k * (m[i][0] - p[0]), p[1] + k * (m[i][1] - p[1])]);
    if (k >= 1) return H;
    return homography4(ref, state.pts) || H;
  }
  async function onFrame(ev) {
    const tn = performance.now();
    if (direct) { try { onDirect(ev.data, tn); } catch (e) { console.warn("quadro", e); } return; }
    if (!ctx) { dropped++; ack(); return; }
    // ocupada: guarda só o mais novo, sem responder (o app não manda outro até este começar a ser desenhado)
    if (busy) { if (waiting1) dropped++; waiting1 = { data: ev.data, tn }; return; }
    if (tn < nextOk - 5) { dropped++; ack(); return; }         // acima do teto
    nextOk = tn - nextOk > PERIOD ? tn + PERIOD : nextOk + PERIOD;
    draw(ev.data, tn);
  }
  /** Responde "k" ao COMEÇAR o quadro: o app já mede e comprime o próximo enquanto a página desenha este. Até a v1.47 a resposta
   *  vinha no fim e as duas etapas somavam (19h57: rastreio 36 + JPEG 9 + página 53 ms = 106 ms por quadro). */
  async function draw(data, tn) {
    busy = true; ack();
    const t0 = performance.now();
    try {
      const fr = splitFrame(toBytes(data)), ps = splitPose(fr.jpg), cap = fr.age >= 0 && fr.age < 2000 ? tn - fr.age : 0;
      const bmp = await createImageBitmap(new Blob([ps.jpg], { type: "image/jpeg" }));
      if (canvas.width !== bmp.width || canvas.height !== bmp.height) { canvas.width = bmp.width; canvas.height = bmp.height; }
      ctx.drawImage(bmp, 0, 0); bmp.close(); frames++;
      capT = cap; if (cap) { const a = performance.now() - cap; ageMs = ageMs < 0 ? a : 0.9 * ageMs + 0.1 * a; }
      if (track) track.requestFrame();               // stream manual: 1 quadro de vídeo por JPEG recebido (antes 30/s fixos = duplicatas)
      // na MESMA tarefa do drawImage: quadro e pose vão juntos para a tela
      pose = ps.pose; if (pose && hook) try { hook(pose); } catch (e) { console.error("rastreio nativo", e); }
      const t1 = performance.now(); decMs = decMs ? 0.9 * decMs + 0.1 * (t1 - t0) : t1 - t0; if (tLast) gapMs = gapMs ? 0.9 * gapMs + 0.1 * (t1 - tLast) : t1 - tLast; tLast = t1;
    } catch (e) { /* quadro ruim: ignora */ }
    busy = false;
    const w = waiting1; waiting1 = null;
    if (w) setTimeout(() => { if (busy) { if (waiting1) dropped++; else waiting1 = w; } else draw(w.data, w.tn); }, 0);   // deixa a tela pintar o quadro atual antes
  }
  async function start() {
    canvas = document.createElement("canvas"); canvas.width = 1280; canvas.height = 960; ctx = canvas.getContext("2d");
    if (!port) await new Promise((res) => { waiters.push(res); YgoApp.requestPort(); setTimeout(res, 4000); });
    if (!port) throw new Error("sem canal com o app");
    const err = YgoApp.startCamera(); if (err) throw new Error(err);
    // captureStream(0) + requestFrame(): só gera quadro de vídeo quando chega JPEG novo. Com captureStream(30) o WebView repetia o último
    // quadro até 30×/s: quadros duplicados iam para a visão, para o desenho síncrono e para a composição.
    let s = canvas.captureStream(0); track = s.getVideoTracks()[0];
    if (!track || typeof track.requestFrame !== "function") { s = canvas.captureStream(30); track = null; }
    for (let i = 0; i < 100 && !frames; i++) await new Promise((r) => setTimeout(r, 50));
    if (!frames) throw new Error("sem quadros (" + YgoApp.cameraStatus() + ")");
    return s;
  }
  const canTrack = () => { try { return has() && !!(YgoApp.hasNativeTrack && YgoApp.hasNativeTrack()); } catch (e) { return false; } };
  return { has, canTrack, canDirect, setDirect, direct: () => direct, steady, _homography4: homography4, canvas: () => canvas, pose: () => pose, onPose: (f) => { hook = f; }, _splitPose: splitPose, start, fov: () => YgoApp.cameraFov(), frames: () => frames, captureT: () => capT, _split: splitFrame,
    info: () => YgoApp.cameraStatus() + (direct ? ` · modo vídeo no app: ${shows} poses, intervalo ${showGap.toFixed(0)} ms, imagem p/ visão ${decMs.toFixed(1)} ms` : "") + (ageMs >= 0 ? ` · sensor→desenho na página ${ageMs.toFixed(0)} ms` : "") + ` · página: ${frames} desenhados, ${dropped} pulados, decodificar+desenhar ${decMs.toFixed(1)} ms, intervalo ${gapMs.toFixed(0)} ms, stream ${track ? "manual" : "30 fps"}, teto ${MAX_FPS}/s` };
})();
