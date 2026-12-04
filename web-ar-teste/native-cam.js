/* Câmera do app Android (quando a página roda dentro dele): o app abre a lente pelo Camera2 — inclusive a 0,6x, que o
 * navegador não enxerga — e manda JPEGs por um canal de mensagens. Eles são desenhados num canvas, e o stream do canvas
 * entra no <video> como se fosse a câmera: o resto do app (visão, cadastro, identificação) não muda.
 * Fora do app: NativeCam.has() = false e nada aqui roda. */
"use strict";
const NativeCam = (() => {
  let port = null, canvas = null, ctx = null, busy = false, frames = 0;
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
  async function onFrame(ev) {
    if (busy || !ctx) return;                       // ainda desenhando o anterior: pula (sem fila, sem atraso acumulado)
    busy = true;
    try {
      const bmp = await createImageBitmap(new Blob([toBytes(ev.data)], { type: "image/jpeg" }));
      if (canvas.width !== bmp.width || canvas.height !== bmp.height) { canvas.width = bmp.width; canvas.height = bmp.height; }
      ctx.drawImage(bmp, 0, 0); bmp.close(); frames++;
    } catch (e) { /* quadro ruim: ignora */ }
    busy = false;
  }
  async function start() {
    canvas = document.createElement("canvas"); canvas.width = 1280; canvas.height = 960; ctx = canvas.getContext("2d");
    if (!port) await new Promise((res) => { waiters.push(res); YgoApp.requestPort(); setTimeout(res, 4000); });
    if (!port) throw new Error("sem canal com o app");
    const err = YgoApp.startCamera(); if (err) throw new Error(err);
    const s = canvas.captureStream(30);
    for (let i = 0; i < 100 && !frames; i++) await new Promise((r) => setTimeout(r, 50));
    if (!frames) throw new Error("sem quadros (" + YgoApp.cameraStatus() + ")");
    return s;
  }
  return { has, start, fov: () => YgoApp.cameraFov(), info: () => YgoApp.cameraStatus(), frames: () => frames };
})();
