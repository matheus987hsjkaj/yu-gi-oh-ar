/* Prova de conceito: rastreio por marcadores ArUco impressos em volta do tapete + desenho SÍNCRONO.
 * Desenho síncrono: a tela mostra exatamente o quadro que a visão mediu, com a pose dele. A grade não pode "nadar"
 * em relação à imagem (no app atual o vídeo corre ao vivo e a pose chega ~120 ms depois, a ~8,5 leituras/s).
 * O preço é a imagem da tela ter o atraso da visão (medido e mostrado no status).
 * Câmera: dentro do app Android, a do Camera2 (lente escolhida em "Câmeras", com o FOV real); fora dele, getUserMedia. */
"use strict";
(() => {
  const VER = "0.1", MARKER_MM = 60, REC_MS = 15000;
  const $ = (id) => document.getElementById(id), view = $("view"), g = view.getContext("2d");
  const store = { get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* sem armazenamento */ } } };
  const params = new URLSearchParams(location.search);
  let PROC = +(store.get("mkProc") || 960), hfov = +(params.get("fov") || 68), source = null;
  let worker = null, busy = false, seq = 0, pending = new Map(), last = null, learning = true;
  const stat = { shown: [], lat: [] };
  let rec = null;

  function setStatus(t, cls = "") { $("status").textContent = t; $("status").className = cls; }
  function resize() { const d = window.devicePixelRatio || 1; view.width = Math.round(innerWidth * d); view.height = Math.round(innerHeight * d); }
  addEventListener("resize", resize); resize();

  // ------------------------------------------------------------ fontes de quadros
  const inApp = () => { try { return !!(window.YgoApp && YgoApp.hasNativeCamera && YgoApp.hasNativeCamera()); } catch (e) { return false; } };
  function toBytes(d) { if (typeof d !== "string") return d; const b = atob(d), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
  async function startAppCamera() {
    let port = null;
    await new Promise((res) => {
      addEventListener("message", function h(e) { if (e.data === "ygo-cam" && e.ports && e.ports[0]) { port = e.ports[0]; removeEventListener("message", h); res(); } });
      YgoApp.requestPort(); setTimeout(res, 4000);
    });
    if (!port) throw new Error("sem canal com o app");
    let decoding = false;
    port.onmessage = async (ev) => {
      if (busy || decoding) return;                   // visão ocupada: descarta (sem fila = sem atraso acumulado)
      decoding = true;
      try { const t = performance.now(), bmp = await createImageBitmap(new Blob([toBytes(ev.data)], { type: "image/jpeg" })); onSourceFrame(bmp, t); }
      catch (e) { /* quadro ruim */ }
      decoding = false;
    };
    const err = YgoApp.startCamera(); if (err) throw new Error(err);
    hfov = +YgoApp.cameraFov() || hfov;
    return "app: " + YgoApp.cameraStatus();
  }
  async function startWebCamera() {
    const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false });
    const v = document.createElement("video"); v.playsInline = true; v.muted = true; v.srcObject = s; await v.play();
    const tick = async () => {
      if (!busy && v.readyState >= 2) { try { const t = performance.now(); onSourceFrame(await createImageBitmap(v), t); } catch (e) { /* sem quadro */ } }
      if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(tick); else requestAnimationFrame(tick);
    };
    tick();
    return `navegador ${v.videoWidth}×${v.videoHeight} (FOV suposto ${hfov}°; use ?fov=N)`;
  }

  // ------------------------------------------------------------ quadro -> visão -> tela
  async function onSourceFrame(full, t) {
    if (busy || !worker) { full.close(); return; }
    busy = true;
    const ph = Math.round((full.height * PROC) / full.width);
    let small;
    try { small = await createImageBitmap(full, { resizeWidth: PROC, resizeHeight: ph, resizeQuality: "medium" }); }
    catch (e) { full.close(); busy = false; return; }
    const s = ++seq; pending.set(s, { full, t });
    worker.postMessage({ type: "frame", seq: s, bmp: small, hfov }, [small]);
  }
  function onResult(m) {
    const p = pending.get(m.seq); pending.delete(m.seq);
    for (const [k, v] of pending) if (k < m.seq) { v.full.close(); pending.delete(k); }
    busy = false;
    if (m.error) { setStatus("Erro na visão: " + m.error, "bad"); if (p) p.full.close(); return; }
    if (!p) return;
    learning = m.learning; last = m;
    draw(p.full, m);
    const now = performance.now(); stat.shown.push(now); stat.lat.push(now - p.t);
    while (stat.shown.length && now - stat.shown[0] > 2000) { stat.shown.shift(); stat.lat.shift(); }
    if (rec) record(p.full, m, now - p.t);
    p.full.close();
    showStatus(m);
  }

  // ------------------------------------------------------------ desenho
  function draw(full, m) {
    const W = view.width, H = view.height, s = Math.max(W / full.width, H / full.height);
    const ox = (W - full.width * s) / 2, oy = (H - full.height * s) / 2, k = (full.width / m.w) * s;
    const toScr = (p) => [p[0] * k + ox, p[1] * k + oy];
    g.drawImage(full, ox, oy, full.width * s, full.height * s);
    const dpr = window.devicePixelRatio || 1;
    g.lineWidth = 2 * dpr; g.font = `${12 * dpr}px system-ui`;
    // marcadores detectados (imagem)
    for (const d of m.dets) {
      const known = m.layout[d.id] && m.layout[d.id].ok, usedNow = m.used.includes(d.id);
      g.strokeStyle = usedNow ? "#3ddc84" : known ? "#ff7b7b" : "#ffd166";
      g.beginPath(); d.c.map(toScr).forEach((q, i) => (i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]))); g.closePath(); g.stroke();
      const c = toScr(d.c[0]); g.fillStyle = g.strokeStyle; g.fillText(String(d.id), c[0] + 3 * dpr, c[1] - 3 * dpr);
    }
    if (!m.H) return;
    const H3 = m.H, ap = (p) => { const w = H3[6] * p[0] + H3[7] * p[1] + H3[8]; return w > 0 ? toScr([(H3[0] * p[0] + H3[1] * p[1] + H3[2]) / w, (H3[3] * p[0] + H3[4] * p[1] + H3[5]) / w]) : null; };
    const weak = m.used.length < 2;
    g.setLineDash(weak ? [8 * dpr, 6 * dpr] : []);
    // grade do plano da mesa (50 mm) sobre a área dos marcadores
    let box = null;
    for (const e of Object.values(m.layout)) if (e.ok) for (const p of e.c) box = box ? [Math.min(box[0], p[0]), Math.min(box[1], p[1]), Math.max(box[2], p[0]), Math.max(box[3], p[1])] : [p[0], p[1], p[0], p[1]];
    if (box) {
      const x0 = Math.floor(box[0] / 50) * 50 - 50, y0 = Math.floor(box[1] / 50) * 50 - 50, x1 = Math.ceil(box[2] / 50) * 50 + 50, y1 = Math.ceil(box[3] / 50) * 50 + 50;
      g.strokeStyle = "#4fb3ffaa"; g.lineWidth = 1 * dpr; g.beginPath();
      for (let x = x0; x <= x1; x += 50) { const a = ap([x, y0]), b = ap([x, y1]); if (a && b) { g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); } }
      for (let y = y0; y <= y1; y += 50) { const a = ap([x0, y]), b = ap([x1, y]); if (a && b) { g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); } }
      g.stroke();
      // cubo de 80 mm no meio da área (mostra a pose 3D, não só o plano)
      const cx = (box[0] + box[2]) / 2, cy = (box[1] + box[3]) / 2, a = 40, pose = m.pose;
      const V = [[-a, -a, 0], [a, -a, 0], [a, a, 0], [-a, a, 0], [-a, -a, -2 * a], [a, -a, -2 * a], [a, a, -2 * a], [-a, a, -2 * a]].map(([x, y, z]) => [cx + x, cy + y, z]);
      const P = V.map((X) => { const q = MarkerCore.project(pose, m.cam, X); return q && toScr(q); });
      g.strokeStyle = "#ff9f43"; g.lineWidth = 3 * dpr; g.beginPath();
      for (const [i, j] of [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]]) if (P[i] && P[j]) { g.moveTo(P[i][0], P[i][1]); g.lineTo(P[j][0], P[j][1]); }
      g.stroke();
    }
    // posição aprendida de cada marcador (mm -> tela): deve cair em cima do marcador real
    g.lineWidth = 1 * dpr; g.strokeStyle = "#ffffffaa";
    for (const e of Object.values(m.layout)) { const q = e.c.map(ap); if (q.every(Boolean)) { g.beginPath(); q.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath(); g.stroke(); } }
    g.setLineDash([]);
  }
  function showStatus(m) {
    const n = stat.shown.length, fps = n > 1 ? ((n - 1) * 1000) / (stat.shown[n - 1] - stat.shown[0]) : 0;
    const lat = stat.lat.length ? stat.lat.reduce((a, b) => a + b, 0) / stat.lat.length : 0;
    const lines = [`v${VER} · ${fps.toFixed(1)} quadros/s · visão ${m.ms.total.toFixed(0)} ms (detecção ${m.ms.det.toFixed(0)}) · atraso da tela ${lat.toFixed(0)} ms · ${m.w}×${m.h} · FOV ${hfov.toFixed(1)}°`];
    lines.push(`marcadores na imagem ${m.dets.length}, usados na pose ${m.used.length}` + (m.rms != null ? ` · erro ${m.rms.toFixed(2)} px` : " · SEM POSE") + (m.H && m.used.length < 2 ? " · só 1 marcador: pouca confiança" : ""));
    if (m.learning) lines.push("APRENDENDO: " + (m.summary || []).map((s) => `${s.id}:${s.n}${s.ok ? "✓" : ""}`).join(" ") + " — ande devagar em volta até todos terem ✓, depois \"Terminar aprendizado\".");
    if (rec) lines.push(`gravando… ${((REC_MS - (performance.now() - rec.t0)) / 1000).toFixed(0)} s`);
    setStatus(lines.join("\n"), m.H ? "" : "warn");
  }

  // ------------------------------------------------------------ gravação (para reproduzir no Node)
  let recCanvas = null;
  function record(full, m, lat) {
    const f = { t: Math.round(performance.now() - rec.t0), seq: m.seq, lat: Math.round(lat), ms: m.ms, dets: m.dets, used: m.used, H: m.H, rms: m.rms };
    if (rec.frames.length % 3 === 0) {                 // 1 de cada 3 quadros com imagem (tamanho de processamento)
      recCanvas = recCanvas || document.createElement("canvas"); recCanvas.width = m.w; recCanvas.height = m.h;
      recCanvas.getContext("2d").drawImage(full, 0, 0, m.w, m.h); f.jpg = recCanvas.toDataURL("image/jpeg", 0.85);
    }
    rec.frames.push(f);
    if (performance.now() - rec.t0 > REC_MS) saveRec();
  }
  function saveRec() {
    const data = { v: "marcadores " + VER, ua: navigator.userAgent, fov: hfov, proc: PROC, marcadorMM: MARKER_MM, fonte: source, layout: last && last.layout, frames: rec.frames };
    rec = null; $("b-rec").classList.remove("on");
    const name = `marcadores-${new Date().toISOString().slice(11, 19).replace(/:/g, "")}.json`, text = JSON.stringify(data);
    if (window.YgoApp && YgoApp.saveText) setStatus(YgoApp.saveText(name, text) ? `Gravação salva em Downloads/${name}` : "Falha ao salvar.", "warn");
    else { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "application/json" })); a.download = name; a.click(); }
  }

  // ------------------------------------------------------------ botões
  function startWorker() {
    worker = new Worker("marcadores-worker.js?v=" + VER);
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === "frame") onResult(m);
      else if (m.type === "init") { learning = m.learning; $("b-finish").disabled = !learning; $("b-relearn").disabled = false; $("b-rec").disabled = false; }
      else if (m.type === "finish") {
        busy = false;
        if (m.error) { setStatus("Falha ao terminar: " + m.error, "bad"); return; }
        store.set("mkLayout", JSON.stringify(m.layout)); learning = false; $("b-finish").disabled = true;
        setStatus(`Layout salvo: ${Object.keys(m.layout.m).length} marcadores · ajuste conjunto ${m.bundle ? m.bundle.rms0.toFixed(2) + " → " + m.bundle.rms.toFixed(2) + " px em " + m.bundle.frames + " quadros" : "sem quadros"} (${m.ms.toFixed(0)} ms).`);
      }
    };
    let saved = null; try { saved = JSON.parse(store.get("mkLayout") || "null"); } catch (e) { saved = null; }
    worker.postMessage({ type: "init", size: MARKER_MM, layout: saved });
  }
  $("b-start").onclick = async () => {
    $("b-start").disabled = true; setStatus("Abrindo a câmera…");
    try { startWorker(); source = inApp() ? await startAppCamera() : await startWebCamera(); setStatus("Câmera: " + source); }
    catch (e) { setStatus("Câmera falhou: " + e.message, "bad"); $("b-start").disabled = false; }
  };
  $("b-finish").onclick = () => {
    if (!last) return;
    busy = true;                                        // pausa os quadros durante o ajuste
    worker.postMessage({ type: "finish", cam: last.cam });
    setStatus("Ajustando o layout…");
  };
  $("b-relearn").onclick = () => { store.set("mkLayout", ""); worker.postMessage({ type: "relearn", size: MARKER_MM }); learning = true; $("b-finish").disabled = false; };
  $("b-res").onclick = () => { PROC = PROC === 960 ? 720 : 960; store.set("mkProc", String(PROC)); $("b-res").textContent = "Resolução " + PROC; };
  $("b-res").textContent = "Resolução " + PROC;
  $("b-rec").onclick = () => { if (rec) { saveRec(); return; } rec = { t0: performance.now(), frames: [] }; $("b-rec").classList.add("on"); };
})();
